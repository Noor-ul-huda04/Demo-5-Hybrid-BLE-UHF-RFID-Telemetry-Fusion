import { randomUUID } from 'node:crypto';
import { apertureGatewayClient } from '../hardware/gatewayClient.ts';
import { visibleToteId } from '../../src/lib/liveRfid.ts';
import { buildWarehouseMonitoring, recordMotionSample, recordTemperatureSample } from '../ai/warehouseMonitoring.ts';
import {
  buildReadQualityForecasts,
  classifyFusionEvent,
  computeAnalyticsSummary,
  createExceptionFromPrediction,
  evaluateTempAndShockAnomalies,
  getActiveModelInfo,
} from '../ai/gbdtFusionEngine.ts';
import {
  computeBusinessErrorMetrics,
  computeDriftAndOverrideSummary,
  recordSensorObservation,
} from '../ml/trainingDb.ts';
import {
  acknowledgeTriggeredNotification,
  db,
  getAllBleBeacons,
  getAllTotes,
  getDecisionActivity,
  getExceptions,
  getHardwareConfig,
  getHardwareDevices,
  getInspections,
  getInventoryChanges,
  getNotificationRules,
  getOperatorActions,
  getObservedLiveEpcs,
  getRecentAnomalies,
  getRecentIrEvents,
  getRecentPredictions,
  getRecentRfidObservations,
  getSystemLogs,
  getTriggeredNotifications,
  insertAnomaly,
  insertException,
  insertFusionPrediction,
  insertIrEvent,
  insertOperatorOverride,
  insertRfidObservation,
  insertTriggeredNotification,
  logOperatorAction,
  logSystemEvent,
  saveHardwareConfig,
  seedInitialInventory,
  upsertLiveBleBeacon,
  upsertLiveTote,
} from '../db.ts';
import type {
  AntennaId,
  BleBeaconState,
  DashboardSnapshot,
  GatewayId,
  IrGateEvent,
  LiveBleBeaconRecord,
  LiveRfidRecord,
  PassageDirection,
  RfidObservation,
  SimulationControlsState,
  SourceTag,
  SystemConnectivityStatus,
  ToteRecord,
} from '../../src/types/telemetry.ts';

function totesByEpc(totes: ToteRecord[]): Map<string, ToteRecord> {
  return new Map(totes.flatMap((tote) => {
    const epcs = tote.packages?.map(({ epc }) => epc) ?? [tote.epc];
    return epcs.map((epc) => [epc.toUpperCase(), epc === tote.epc ? tote : { ...tote, epc }] as const);
  }));
}

export class TelemetryEngine {
  private simState: SimulationControlsState = {
    running: true,
    cartSpeedMps: 1.15,
    gw1Connected: true,
    gw2Connected: true,
    irSensorsOperational: true,
    missingBleTotes: [],
    rotatedTagTotes: {},
    tempExcursionToteId: null,
    tempExcursionDeltaC: 0,
    activeCartProgressPct: 0,
    lastActionLabel: 'Initial Demo 5 baseline loaded',
    cycleCount: 0,
  };

  private intervalHandle: NodeJS.Timeout | null = null;
  private gatewayLatestHandle: NodeJS.Timeout | null = null;
  private isSyncingLatest = false;
  private isSyncingHistory = false;
  private lastLatestPollAtMs = 0;
  private lastHistoryPollAtMs = 0;
  private lastAnomalyKeyTimes = new Map<string, number>();
  private onBroadcast: ((snapshot: DashboardSnapshot) => void) | null = null;
  private usesRequestPolling = false;
  private lastSimulationRequestAt = 0;

  setBroadcaster(fn: (snapshot: DashboardSnapshot) => void): void {
    this.onBroadcast = fn;
  }

  initialize({ requestPolling = false } = {}): void {
    this.usesRequestPolling = requestPolling;
    const cfg = getHardwareConfig();
    seedInitialInventory(false, cfg.operatingMode === 'SIMULATION');
    if (cfg.operatingMode === 'LIVE_HARDWARE') {
      this.simState.running = false;
    } else if (!db.prepare("SELECT 1 FROM fusion_predictions WHERE source_mode = 'SIMULATED' LIMIT 1").get()) {
      this.bootstrapRealisticHistory();
    }
    if (!requestPolling) {
      this.startLoop();
      void this.syncGatewayAll(true);
    }
  }

  async refreshForSnapshotRequest(requestedMode?: 'SIMULATION' | 'LIVE_HARDWARE'): Promise<void> {
    if (!this.usesRequestPolling) return;
    let cfg = getHardwareConfig();
    if (requestedMode && requestedMode !== cfg.operatingMode) {
      this.switchOperatingMode(requestedMode);
      cfg = getHardwareConfig();
    }
    const now = Date.now();
    if (cfg.operatingMode === 'SIMULATION') {
      if (this.simState.running && now - this.lastSimulationRequestAt >= 2800) {
        this.lastSimulationRequestAt = now;
        this.tickSimulation();
      }
      return;
    }
    if (!cfg.gatewayApis?.enabled) return;
    const latestDue = now - this.lastLatestPollAtMs >= cfg.gatewayApis.pollIntervalMs;
    const historyDue = now - this.lastHistoryPollAtMs >= cfg.gatewayApis.historyPollIntervalMs;
    // Publish the first latest readings without waiting for the larger history responses.
    if (this.lastLatestPollAtMs === 0 && !this.isSyncingLatest) {
      this.lastLatestPollAtMs = now;
      await this.syncGatewayLatest();
    } else if (this.lastHistoryPollAtMs === 0 && !this.isSyncingHistory) {
      this.lastHistoryPollAtMs = now;
      await this.syncGatewayHistory(true);
    } else if (historyDue) {
      await this.syncGatewayAll();
    } else if (latestDue && !this.isSyncingLatest) {
      this.lastLatestPollAtMs = now;
      await this.syncGatewayLatest();
    }
  }

  private bootstrapRealisticHistory(): void {
    logSystemEvent('INFO', 'SimulationEngine', 'Generating initial Demo 5 baseline telemetry dataset (15 totes: 6 cart, 9 rack)');
    // Generate 1 inbound crossing of 6 cart totes and 2 stationary rack stray waves
    this.triggerStationaryRackBurst(true);
    this.triggerPortalCrossingWave('INBOUND', true);
    this.triggerStationaryRackBurst(true);
  }

  startLoop(): void {
    if (!this.intervalHandle) {
      this.intervalHandle = setInterval(() => {
        const cfg = getHardwareConfig();
        if (cfg.operatingMode === 'SIMULATION' && this.simState.running) {
          this.tickSimulation();
        }
      }, 2800);
    }

    if (!this.gatewayLatestHandle) {
      this.gatewayLatestHandle = setInterval(() => {
        const cfg = getHardwareConfig();
        if (cfg.operatingMode !== 'LIVE_HARDWARE' || !cfg.gatewayApis?.enabled) return;
        const now = Date.now();
        const latestInterval = Math.max(2000, cfg.gatewayApis.pollIntervalMs || 3000);
        const historyInterval = Math.max(5000, cfg.gatewayApis.historyPollIntervalMs || 15000);
        if (now - this.lastLatestPollAtMs >= latestInterval) {
          this.lastLatestPollAtMs = now;
          void this.syncGatewayLatest();
        }
        if (now - this.lastHistoryPollAtMs >= historyInterval) {
          const initial = this.lastHistoryPollAtMs === 0;
          this.lastHistoryPollAtMs = now;
          void this.syncGatewayHistory(initial);
        }
      }, 1000);
    }
  }

  stopLoop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
    if (this.gatewayLatestHandle) {
      clearInterval(this.gatewayLatestHandle);
      this.gatewayLatestHandle = null;
    }
  }

  private emitSnapshot(snapshot?: DashboardSnapshot): void {
    if (this.onBroadcast) {
      this.onBroadcast(snapshot ?? this.getSnapshot());
    }
  }

  async syncGatewayAll(initial = false): Promise<void> {
    if (this.isSyncingLatest || this.isSyncingHistory) return;
    const cfg = getHardwareConfig();
    if (!cfg.gatewayApis?.enabled) return;
    this.isSyncingLatest = true;
    this.isSyncingHistory = true;
    this.lastLatestPollAtMs = Date.now();
    this.lastHistoryPollAtMs = Date.now();
    try {
      const { latest, history } = await apertureGatewayClient.fetchAll(cfg.gatewayApis);
      if (getHardwareConfig().operatingMode === 'LIVE_HARDWARE') {
        const liveRfidCount = (
          db.prepare("SELECT COUNT(*) as c FROM rfid_observations WHERE source_mode = 'LIVE_HARDWARE'").get() as {
            c: number;
          }
        ).c;
        if (initial || liveRfidCount === 0 || history.bleHistoryBeacons.length > 0) {
          this.processLiveGatewayBatch({
            rfidRecords: initial || liveRfidCount === 0 ? history.rfidHistoryRecords.slice(0, 120) : [],
            bleBeacons: history.bleHistoryBeacons,
            rfidOk: history.rfidOk,
            bleOk: history.bleOk,
            rfidSerialno: latest.rfidSerialno,
            bleGmac: latest.bleGmac,
            rfidError: latest.rfidError,
            bleError: latest.bleError,
            isHistoryHydration: true,
          });
        }
        this.processLiveGatewayBatch({
          rfidRecords: latest.rfidRecords,
          bleBeacons: latest.bleBeacons,
          rfidOk: latest.rfidOk,
          bleOk: latest.bleOk,
          rfidSerialno: latest.rfidSerialno,
          bleGmac: latest.bleGmac,
          rfidError: latest.rfidError,
          bleError: latest.bleError,
          isHistoryHydration: false,
        });
      }
      this.emitSnapshot();
    } catch (err) {
      logSystemEvent('WARN', 'GatewayPoller', `Gateway sync error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.isSyncingLatest = false;
      this.isSyncingHistory = false;
    }
  }

  async syncGatewayLatest(): Promise<void> {
    if (this.isSyncingLatest) return;
    this.isSyncingLatest = true;
    try {
      const cfg = getHardwareConfig();
      if (!cfg.gatewayApis?.enabled) return;
      const latest = await apertureGatewayClient.fetchLatest(cfg.gatewayApis);
      if (getHardwareConfig().operatingMode === 'LIVE_HARDWARE') {
        this.refreshLiveFreshness(false);
        this.processLiveGatewayBatch({
          rfidRecords: latest.rfidRecords,
          bleBeacons: latest.bleBeacons,
          rfidOk: latest.rfidOk,
          bleOk: latest.bleOk,
          rfidSerialno: latest.rfidSerialno,
          bleGmac: latest.bleGmac,
          rfidError: latest.rfidError,
          bleError: latest.bleError,
          isHistoryHydration: false,
        });
      }
      this.emitSnapshot();
    } catch (err) {
      logSystemEvent('WARN', 'GatewayPoller', `Latest gateway poll failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.isSyncingLatest = false;
    }
  }

  async syncGatewayHistory(initial = false): Promise<void> {
    if (this.isSyncingHistory) return;
    this.isSyncingHistory = true;
    try {
      const cfg = getHardwareConfig();
      if (!cfg.gatewayApis?.enabled) return;
      const history = await apertureGatewayClient.fetchHistory(cfg.gatewayApis);
      if (getHardwareConfig().operatingMode === 'LIVE_HARDWARE' && (history.rfidOk || history.bleOk)) {
        this.processLiveGatewayBatch({
          rfidRecords: history.rfidHistoryRecords.slice(0, initial ? 120 : 80),
          bleBeacons: history.bleHistoryBeacons,
          rfidOk: history.rfidOk,
          bleOk: history.bleOk,
          rfidSerialno: null,
          bleGmac: null,
          isHistoryHydration: true,
        });
      }
      this.emitSnapshot();
    } catch (err) {
      logSystemEvent('WARN', 'GatewayPoller', `History gateway poll failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.isSyncingHistory = false;
    }
  }

  private processLiveGatewayBatch(params: {
    rfidRecords: LiveRfidRecord[];
    bleBeacons: LiveBleBeaconRecord[];
    rfidOk: boolean;
    bleOk: boolean;
    rfidSerialno: string | null;
    bleGmac: string | null;
    rfidError?: string | null;
    bleError?: string | null;
    isHistoryHydration: boolean;
  }): void {
    const cfg = getHardwareConfig();
    const nowIso = new Date().toISOString();
    const { rfidRecords, bleBeacons, rfidOk, bleOk, rfidSerialno, bleGmac, rfidError, bleError } = params;

    // 1. Update hardware device statuses honestly from live latest API responses (never let history hydration mask a live disconnect)
    if (!params.isHistoryHydration) {
      const { endpoints } = apertureGatewayClient.getState();
      if (rfidOk) {
        const reading = endpoints.find((entry) => entry.key === 'rfid_latest');
        db.prepare(`
          UPDATE hardware_devices
          SET ip_address = ?, port = NULL, protocol = 'HTTP_REST', status = ?,
              last_heartbeat_at = ?, data_freshness_sec = ?, last_error = NULL,
              packet_count = packet_count + ?, source_mode = 'LIVE_HARDWARE'
          WHERE device_id = 'RDR-PORTAL-01'
        `).run(
          rfidSerialno ?? cfg.gatewayApis.rfidLatestUrl,
          reading?.serviceStatus === 'CONNECTED' ? 'CONNECTED' : 'DISCONNECTED',
          reading?.receivedAt ?? null,
          reading?.freshnessSec ?? null,
          rfidRecords.length
        );
      } else {
        db.prepare(`
          UPDATE hardware_devices
          SET status = 'DISCONNECTED', last_error = ?, source_mode = 'LIVE_HARDWARE'
          WHERE device_id = 'RDR-PORTAL-01'
        `).run(rfidError ?? 'UHF RFID gateway API unavailable');
      }

      if (bleOk) {
        const reading = endpoints.find((entry) => entry.key === 'ble_latest');
        db.prepare(`
          UPDATE hardware_devices
          SET ip_address = ?, port = NULL, protocol = 'HTTP_REST', status = ?,
              last_heartbeat_at = ?, data_freshness_sec = ?, last_error = NULL,
              packet_count = packet_count + ?, source_mode = 'LIVE_HARDWARE'
          WHERE device_id = 'GW-BLE-01'
        `).run(
          bleGmac ?? cfg.gatewayApis.bleLatestUrl,
          reading?.serviceStatus === 'CONNECTED' ? 'CONNECTED' : 'DISCONNECTED',
          reading?.receivedAt ?? null,
          reading?.freshnessSec ?? null,
          bleBeacons.length
        );
        db.prepare(`
          UPDATE hardware_devices
          SET status = 'CONNECTED', last_heartbeat_at = ?, data_freshness_sec = NULL, last_error = NULL,
              source_mode = 'LIVE_HARDWARE'
          WHERE device_id = 'EDGE-PC-01'
        `).run(nowIso);
      } else {
        db.prepare(`
          UPDATE hardware_devices
          SET status = 'DISCONNECTED', last_error = ?, source_mode = 'LIVE_HARDWARE'
          WHERE device_id = 'GW-BLE-01'
        `).run(bleError ?? 'BLE gateway API unavailable');
        db.prepare(`
          UPDATE ble_beacons
          SET connection_status = 'DISCONNECTED'
          WHERE source_mode = 'LIVE_HARDWARE'
        `).run();
      }
    }

    // 2. Deduplicate and upsert live BLE beacons (prioritizing KSensor IMU + Type 8 Env beacons)
    const beaconByDmac = new Map<string, LiveBleBeaconRecord>();
    const temperatureByDmac = new Map<string, LiveBleBeaconRecord>();
    for (const b of bleBeacons) {
      const prev = beaconByDmac.get(b.dmac);
      const priority = b.hasImu ? 2 : b.hasTemp ? 1 : 0;
      const previousPriority = prev?.hasImu ? 2 : prev?.hasTemp ? 1 : 0;
      if (!prev || priority > previousPriority ||
          (priority === previousPriority && Date.parse(b.time) > Date.parse(prev.time))) {
        beaconByDmac.set(b.dmac, b);
      }
      if (b.hasTemp && b.tempC !== null && Number.isFinite(b.tempC) && Number.isFinite(Date.parse(b.time))) {
        const previous = temperatureByDmac.get(b.dmac);
        if (!previous || Date.parse(b.time) > Date.parse(previous.time)) temperatureByDmac.set(b.dmac, b);
      }
    }

    // A gateway can replay the same batch across polls and server restarts.
    const pendingKeys = new Set<string>();
    const newRfidByEpc = new Map<string, Array<LiveRfidRecord & { antennaId: AntennaId; rssiDbm: number; count: number }>>();
    const storedRead = db.prepare(`
      SELECT 1 FROM rfid_observations
      WHERE source_mode = 'LIVE_HARDWARE' AND timestamp = ? AND epc = ?
        AND reader_id = ? AND antenna_id = ?
      LIMIT 1
    `);
    for (const r of rfidRecords) {
      const epc = r.epc.toUpperCase();
      const observedAt = Date.parse(r.timestamp);
      if (!Number.isFinite(observedAt) || !r.antennaId || r.rssiDbm === null || r.count === null) continue;
      const timestamp = new Date(observedAt).toISOString();
      const dedupeKey = JSON.stringify([timestamp, epc, r.serialno, r.antennaId]);
      if (pendingKeys.has(dedupeKey) || storedRead.get(timestamp, epc, r.serialno, r.antennaId)) continue;
      pendingKeys.add(dedupeKey);
      const list = newRfidByEpc.get(epc) ?? [];
      list.push({ ...r, epc, timestamp, antennaId: r.antennaId, rssiDbm: r.rssiDbm, count: r.count });
      newRfidByEpc.set(epc, list);
    }

    db.exec('BEGIN');
    try {
      // A registered or previously observed EPC keeps its saved tote ID.
      const existingLiveTotes = getAllTotes('LIVE_HARDWARE');
      const epcToToteMap = totesByEpc(existingLiveTotes);

      for (const epc of newRfidByEpc.keys()) {
        if (!epcToToteMap.has(epc)) {
          upsertLiveTote({
            toteId: randomUUID(),
            epc,
            bleDeviceId: '',
            skuSummary: 'Unregistered RFID tag',
            criticalityWeight: 0.72,
            zoneRole: 'STATIONARY_RACK',
            currentLocation: 'DOCK_STAGING',
            supportsTempHumidity: false,
          });
        }
      }

      // Unpaired BLE devices are visible in the raw gateway feed, without creating inventory records.
      const allLiveTotesAfterUhf = getAllTotes('LIVE_HARDWARE');
      const toteByBleMap = new Map<string, (typeof allLiveTotesAfterUhf)[number]>();
      const toteByEpcMap = totesByEpc(allLiveTotesAfterUhf);
      for (const t of allLiveTotesAfterUhf) {
        if (t.bleDeviceId) toteByBleMap.set(t.bleDeviceId.toUpperCase(), t);
      }
      for (const reading of bleBeacons) {
        const tote = toteByBleMap.get(reading.dmac);
        if (!tote) continue;
        if (reading.hasTemp) recordTemperatureSample('LIVE_HARDWARE', tote.bleDeviceId, reading.time, reading.tempC);
        if (reading.hasImu) recordMotionSample('LIVE_HARDWARE', tote.bleDeviceId, reading.time, reading.motionEnergy);
      }
      const existingBeaconByDmac = new Map(
        getAllBleBeacons('LIVE_HARDWARE').map((beacon) => [beacon.bleDeviceId.toUpperCase(), beacon]),
      );
      const latestMotionByBeacon = new Map<string, { timestamp: string; motionEnergy: number }>();
      const motionRows = db.prepare(`
        SELECT m.ble_device_id, m.timestamp, m.motion_energy
        FROM motion_samples m
        INNER JOIN (
          SELECT ble_device_id, MAX(timestamp) AS max_ts
          FROM motion_samples
          WHERE source_mode = 'LIVE_HARDWARE'
          GROUP BY ble_device_id
        ) latest ON latest.ble_device_id = m.ble_device_id AND latest.max_ts = m.timestamp
        WHERE m.source_mode = 'LIVE_HARDWARE'
      `).all() as Array<{ ble_device_id: string; timestamp: string; motion_energy: number }>;
      for (const row of motionRows) {
        latestMotionByBeacon.set(row.ble_device_id.toUpperCase(), {
          timestamp: row.timestamp,
          motionEnergy: Number(row.motion_energy),
        });
      }

      for (const b of beaconByDmac.values()) {
        const targetTote = toteByBleMap.get(b.dmac);
        if (!targetTote) continue;

        const parsedTs = Date.parse(b.time);
        if (!Number.isFinite(parsedTs)) continue;
        const packetIso = new Date(parsedTs).toISOString();
        const existing = existingBeaconByDmac.get(b.dmac);
        const existingTs = existing?.lastPacketAt ? Date.parse(existing.lastPacketAt) : 0;
        const isOlderPacket = Boolean(existing?.lastPacketAt && Number.isFinite(existingTs) && parsedTs < existingTs);
        const temperatureReading = temperatureByDmac.get(b.dmac);
        const latestMotion = latestMotionByBeacon.get(targetTote.bleDeviceId.toUpperCase());
        const latestMotionTs = latestMotion ? Date.parse(latestMotion.timestamp) : 0;
        const missingWindowMs = cfg.systemSettings.bleMissingThresholdSec * 1000;

        // Do not regress a newer beacon timestamp with older history packets; only backfill recent missing IMU slot
        if (isOlderPacket) {
          const backfillImu =
            b.hasImu &&
            !existing?.hasImu &&
            existingTs - parsedTs <= missingWindowMs &&
            b.accelX !== null &&
            b.accelY !== null &&
            b.accelZ !== null &&
            b.motionEnergy !== null;
          if (backfillImu) {
            const freshnessSec = Math.max(0, Number(((Date.now() - existingTs) / 1000).toFixed(1)));
            const bleConnStatus: 'CONNECTED' | 'STALE' | 'DISCONNECTED' =
              freshnessSec > cfg.systemSettings.bleMissingThresholdSec
                ? 'DISCONNECTED'
                : freshnessSec > cfg.systemSettings.bleStaleThresholdSec
                  ? 'STALE'
                  : 'CONNECTED';
            upsertLiveBleBeacon({
              bleDeviceId: targetTote.bleDeviceId,
              epc: targetTote.epc,
              toteId: targetTote.toteId,
              accelX: b.accelX!,
              accelY: b.accelY!,
              accelZ: b.accelZ!,
              motionEnergy: b.motionEnergy!,
              hasImu: true,
              gatewayId: 'GW-BLE-01',
              rssiDbm: existing?.rssiDbm ?? b.rssiDbm,
              lastPacketAt: existing!.lastPacketAt!,
              packetFreshnessSec: freshnessSec,
              connectionStatus: bleConnStatus,
              supportsTempHumidity: Boolean(existing?.supportsTempHumidity || temperatureReading),
              externalTempC: existing?.externalTempC ?? temperatureReading?.tempC ?? null,
              externalHumidityPct: existing?.externalHumidityPct ?? temperatureReading?.humidityPct ?? null,
              tempBaselineC: existing?.tempBaselineC ?? temperatureReading?.tempC ?? null,
              tempGradientCPerMin: existing?.tempGradientCPerMin ?? null,
              shockPeakG: b.magG ?? existing?.shockPeakG ?? 0,
            });
          }
          continue;
        }

        // Preserve recent IMU readings when a multi-slot beacon emits a non-IMU frame (type 4/8/env-only)
        const preserveExistingImu =
          !b.hasImu &&
          Boolean(existing?.lastPacketAt && existing?.hasImu) &&
          Number.isFinite(latestMotionTs) &&
          parsedTs - latestMotionTs <= Math.max(missingWindowMs, 30_000);

        const freshnessSec = Math.max(0, Number(((Date.now() - parsedTs) / 1000).toFixed(1)));
        const bleConnStatus: 'CONNECTED' | 'STALE' | 'DISCONNECTED' =
          freshnessSec > cfg.systemSettings.bleMissingThresholdSec
            ? 'DISCONNECTED'
            : freshnessSec > cfg.systemSettings.bleStaleThresholdSec
              ? 'STALE'
              : 'CONNECTED';

        upsertLiveBleBeacon({
          bleDeviceId: targetTote.bleDeviceId,
          epc: targetTote.epc,
          toteId: targetTote.toteId,
          accelX: b.hasImu ? (b.accelX ?? 0) : preserveExistingImu ? existing!.accelX : 0,
          accelY: b.hasImu ? (b.accelY ?? 0) : preserveExistingImu ? existing!.accelY : 0,
          accelZ: b.hasImu ? (b.accelZ ?? 0) : preserveExistingImu ? existing!.accelZ : 0,
          motionEnergy: b.hasImu && b.motionEnergy !== null ? b.motionEnergy : preserveExistingImu ? existing!.motionEnergy : 0,
          hasImu: b.hasImu || preserveExistingImu,
          gatewayId: 'GW-BLE-01',
          rssiDbm: b.rssiDbm,
          lastPacketAt: packetIso,
          packetFreshnessSec: freshnessSec,
          connectionStatus: bleConnStatus,
          supportsTempHumidity: Boolean(temperatureReading || existing?.supportsTempHumidity),
          externalTempC: temperatureReading?.tempC ?? null,
          externalHumidityPct: temperatureReading?.humidityPct ?? null,
          tempBaselineC: temperatureReading?.tempC ?? null,
          tempGradientCPerMin: null,
          shockPeakG: b.hasImu && b.magG !== null ? b.magG : preserveExistingImu ? existing!.shockPeakG : 0,
        });
      }

      // Step C: Run GBDT fusion on each new live EPC burst
      const liveBeacons = getAllBleBeacons('LIVE_HARDWARE').filter(
        (beacon) => toteByBleMap.get(beacon.bleDeviceId.toUpperCase())?.toteId === beacon.toteId
      );
      const beaconById = new Map(liveBeacons.map((b) => [b.bleDeviceId, b]));
      const updateToteStmt = db.prepare(`
        UPDATE totes
        SET current_location = ?, last_verified_crossing_at = ?, last_direction = ?,
            crossing_count = crossing_count + ?, stray_read_count = stray_read_count + ?,
            reliability_score = ?, read_quality_risk = ?
        WHERE tote_id = ?
      `);

      const gwEndpoints = apertureGatewayClient.getState().endpoints;
      const rfidLat = gwEndpoints.find((e) => e.key === 'rfid_latest')?.latencyMs ?? null;
      const bleLat = gwEndpoints.find((e) => e.key === 'ble_latest')?.latencyMs ?? null;
      const measuredGatewayFetchMs =
        !params.isHistoryHydration && (rfidLat !== null || bleLat !== null)
          ? Math.max(rfidLat ?? 0, bleLat ?? 0)
          : null;

      const existingExCount = getExceptions(200, 'LIVE_HARDWARE').length;
      let exOffset = 0;

      for (const [epc, records] of newRfidByEpc.entries()) {
        const tote = toteByEpcMap.get(epc);
        if (!tote) continue;

        const beacon = beaconById.get(tote.bleDeviceId);
        const explicitBeacon = beacon?.toteId === tote.toteId ? beacon : undefined;
        const sampleTimes = records.map(({ timestamp }) => Date.parse(timestamp));
        const sampleDurationSec = (Math.max(...sampleTimes) - Math.min(...sampleTimes)) / 1000;
        const sampleReadCount = records.reduce((sum, record) => sum + record.count, 0);
        const obsList: RfidObservation[] = records.map((r) => {
            return {
              id: randomUUID(),
              timestamp: r.timestamp,
              epc: r.epc,
              toteId: tote.toteId,
              readerId: r.serialno,
              antennaId: r.antennaId,
              rssiDbm: r.rssiDbm,
              readCount: r.count,
              readFrequencyHz: sampleDurationSec > 0 ? sampleReadCount / sampleDurationSec : 0,
              antennaProgression:
                records.length > 1
                  ? Array.from(new Set(records.map((x) => x.antennaId))).join(' -> ')
                  : `${r.antennaId} (Live Gateway)`,
              rfPhaseRad: null,
              dopplerHz: null,
              classification: 'UNCERTAIN',
              isSuspectedStray: false,
              sourceMode: 'LIVE_HARDWARE',
            };
          });

        if (obsList.length === 0) continue;

        obsList.sort((first, second) => first.timestamp.localeCompare(second.timestamp));
        const firstSeenAt = obsList[0].timestamp;
        const lastSeenAt = obsList[obsList.length - 1].timestamp;

        const pred = classifyFusionEvent({
          tote,
          bleBeacon: explicitBeacon,
          observations: obsList,
          irEvent: null,
          irAvailable: false,
          gatewayConnected: bleOk,
          config: cfg,
          groundTruthLabel: 'UNKNOWN',
          sourceMode: 'LIVE_HARDWARE',
          bleMappingSource: explicitBeacon ? 'REGISTERED' : 'UNPAIRED',
          gatewayFetchLatencyMs: measuredGatewayFetchMs,
        });
        pred.timestamp = lastSeenAt;

        for (const o of obsList) {
          o.classification = pred.predictedClass;
          o.isSuspectedStray = pred.predictedClass !== 'GENUINE_CROSSING';
          insertRfidObservation(o);
        }
        insertFusionPrediction(pred);

        // Capture real hardware observation for AI dataset management (missing BLE/IR strictly kept null)
        const bleAvailableForEvent =
          bleOk &&
          explicitBeacon !== undefined &&
          explicitBeacon.hasImu !== false &&
          explicitBeacon.connectionStatus !== 'MISSING' &&
          explicitBeacon.connectionStatus !== 'DISCONNECTED';
        const deterministicEventId = `LIVE-EVT-${epc}-${lastSeenAt}`;

        recordSensorObservation({
          eventId: deterministicEventId,
          toteId: tote.toteId,
          sourceMode: 'LIVE_HARDWARE',
          dataSource: params.isHistoryHydration ? 'APERTURE_GATEWAY_HISTORY' : 'APERTURE_GATEWAY_LIVE',
          collectionDate: lastSeenAt.slice(0, 10),
          testRunId: `GW-${lastSeenAt.slice(0, 13)}`,
          rfidEpc: epc,
          rfidRssiMeanDbm: pred.features.rssiMeanDbm,
          rfidRssiMaxDbm: pred.features.rssiMaxDbm,
          rfidReadCount: pred.features.readCount,
          rfidAntennaId: obsList[obsList.length - 1]?.antennaId ?? null,
          rfidAntennaSequence: Array.from(new Set(obsList.map((o) => o.antennaId))).join(' -> '),
          rfidReaderId: obsList[0]?.readerId ?? null,
          rfidFirstSeenAt: firstSeenAt,
          rfidLastSeenAt: lastSeenAt,
          bleDeviceId: explicitBeacon?.bleDeviceId ?? null,
          blePairedToteId: explicitBeacon?.toteId ?? null,
          bleAccelX: bleAvailableForEvent ? explicitBeacon!.accelX : null,
          bleAccelY: bleAvailableForEvent ? explicitBeacon!.accelY : null,
          bleAccelZ: bleAvailableForEvent ? explicitBeacon!.accelZ : null,
          bleMotionEnergy: bleAvailableForEvent ? explicitBeacon!.motionEnergy : null,
          bleMotionEventAt: bleAvailableForEvent ? explicitBeacon!.lastPacketAt : null,
          blePacketFreshnessSec:
            bleOk && explicitBeacon ? explicitBeacon.packetFreshnessSec : null,
          bleConnectionStatus: bleOk
            ? explicitBeacon?.connectionStatus ?? 'UNPAIRED'
            : 'DISCONNECTED',
          irGate1Triggered: null,
          irGate2Triggered: null,
          irGateSequence: null,
          irDirection: null,
          irGate1Timestamp: null,
          irGate2Timestamp: null,
          irPassageConfirmed: null,
          epcBleMappingConfidence: explicitBeacon ? pred.features.epcBleMappingConfidence : null,
          sensorSyncStatus: bleAvailableForEvent
            ? 'RFID_BLE_SYNCED_NO_IR'
            : 'RFID_ONLY_BLE_UNAVAILABLE',
          features: {
            rssiMeanDbm: pred.features.rssiMeanDbm,
            rssiMaxDbm: pred.features.rssiMaxDbm,
            rssiTimeSlopeDbmPerSec: obsList.length >= 2 ? pred.features.rssiTimeSlopeDbmPerSec : null,
            readCount: pred.features.readCount,
            antennaDiversity: pred.features.antennaDiversity,
            antennaProgressionScore: pred.features.antennaProgressionScore,
            bleMotionEnergy: bleAvailableForEvent ? explicitBeacon!.motionEnergy : null,
            blePacketFreshnessSec: bleOk && explicitBeacon ? explicitBeacon.packetFreshnessSec : null,
            epcBleMappingConfidence: explicitBeacon ? pred.features.epcBleMappingConfidence : null,
            irGateConfirmed: null,
            irDirectionScore: null,
            phaseDeltaRad: pred.features.phaseDeltaRad,
            dopplerHz: pred.features.dopplerHz,
          },
          aiReferencePrediction: pred.predictedClass,
          aiReferenceConfidence: pred.calibratedConfidence,
          aiReferenceModelVersion: pred.modelVersion,
        });

        if (pred.disposition === 'REVIEW_REQUIRED' && !params.isHistoryHydration &&
          Date.now() - Date.parse(lastSeenAt) <= cfg.gatewayApis.historyPollIntervalMs) {
          insertException(
            createExceptionFromPrediction({
              pred,
              tote,
              existingCount: existingExCount + exOffset++,
            })
          );
        }

        const crossingInc = pred.predictedClass === 'GENUINE_CROSSING' && pred.disposition === 'ACCEPTED' ? 1 : 0;
        const strayInc = pred.predictedClass === 'STATIONARY_STRAY' ? 1 : 0;
        const avgRssi = obsList.reduce((s, o) => s + o.rssiDbm, 0) / Math.max(1, obsList.length);
        const riskLevel = avgRssi < -82 ? 'HIGH' : avgRssi < -74 ? 'MEDIUM' : 'LOW';
        updateToteStmt.run(
          crossingInc ? 'PORTAL_TRANSIT' : tote.currentLocation,
          crossingInc ? pred.timestamp : tote.lastVerifiedCrossingAt,
          crossingInc ? pred.direction : tote.lastDirection,
          crossingInc,
          strayInc,
          pred.reliability.overallScore,
          riskLevel,
          tote.toteId
        );
      }

      // Step D: Evaluate temp/shock anomalies on live BLE beacons (rate-limited per beacon+type)
      const freshAnoms = evaluateTempAndShockAnomalies({
        bleBeacons: liveBeacons,
        config: cfg,
        sourceMode: 'LIVE_HARDWARE',
      });
      const nowMs = Date.now();
      for (const a of freshAnoms) {
        const aKey = `${a.bleDeviceId}|${a.anomalyType}`;
        const lastAt = this.lastAnomalyKeyTimes.get(aKey) ?? 0;
        if (nowMs - lastAt > 60_000) {
          this.lastAnomalyKeyTimes.set(aKey, nowMs);
          insertAnomaly(a);
        }
      }

      db.exec('COMMIT');

    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  private refreshLiveFreshness(broadcast = false): void {
    const beacons = getAllBleBeacons('LIVE_HARDWARE');
    const cfg = getHardwareConfig();
    const nowMs = Date.now();
    const updateBle = db.prepare(`
      UPDATE ble_beacons SET packet_freshness_sec = ?, connection_status = ? WHERE ble_device_id = ?
    `);
    for (const b of beacons) {
      const lastMs = b.lastPacketAt ? Date.parse(b.lastPacketAt) : 0;
      const ageSec = lastMs > 0 ? Math.max(0, Number(((nowMs - lastMs) / 1000).toFixed(1))) : 999;
      let status = b.connectionStatus;
      if (!b.lastPacketAt || ageSec > cfg.systemSettings.bleMissingThresholdSec) {
        status = 'DISCONNECTED';
      } else if (ageSec > cfg.systemSettings.bleStaleThresholdSec) {
        status = 'STALE';
      } else {
        status = 'CONNECTED';
      }
      updateBle.run(Math.min(999, ageSec), status, b.bleDeviceId);
    }
    if (broadcast) {
      this.emitSnapshot();
    }
  }

  private tickSimulation(): void {
    this.simState.cycleCount += 1;
    this.updateSimulatedBleHeartbeat();

    // Every tick generates rack stray RF reads; every 3rd tick runs a 6-tote cart portal crossing
    if (this.simState.cycleCount % 3 === 0) {
      const dir: PassageDirection = Math.random() < 0.5 ? 'INBOUND' : 'OUTBOUND';
      this.simState.activeCartProgressPct = 100;
      this.triggerPortalCrossingWave(dir, true);
    } else {
      this.simState.activeCartProgressPct = (this.simState.cycleCount % 3) * 35;
      this.triggerStationaryRackBurst(true);
    }

    this.emitSnapshot();
  }

  private updateSimulatedBleHeartbeat(): void {
    const beacons = getAllBleBeacons('SIMULATED');
    const totes = getAllTotes('SIMULATED');
    const nowIso = new Date().toISOString();
    const cfg = getHardwareConfig();

    const updateBle = db.prepare(`
      UPDATE ble_beacons
      SET accel_x = ?, accel_y = ?, accel_z = ?, motion_energy = ?, gateway_id = ?,
          rssi_dbm = ?, last_packet_at = ?, packet_freshness_sec = ?, connection_status = ?,
          external_temp_c = ?, temp_gradient_c_per_min = ?, shock_peak_g = ?,
          missing_packet_streak = ?, source_mode = 'SIMULATED'
      WHERE ble_device_id = ?
    `);

    const updateHw = db.prepare(`
      UPDATE hardware_devices
      SET status = ?, last_heartbeat_at = ?, data_freshness_sec = ?, last_error = ?,
          packet_count = packet_count + ?, source_mode = 'SIMULATED'
      WHERE device_id = ?
    `);

    updateHw.run('SIMULATED', nowIso, 0.3, null, 4, 'RDR-PORTAL-01');
    updateHw.run(
      this.simState.gw1Connected ? 'SIMULATED' : 'DISCONNECTED',
      this.simState.gw1Connected ? nowIso : null,
      this.simState.gw1Connected ? 0.4 : 30.0,
      this.simState.gw1Connected ? null : 'Simulated GAO BLE Gateway 1 outage',
      this.simState.gw1Connected ? 6 : 0,
      'GW-BLE-01'
    );
    updateHw.run(
      this.simState.gw2Connected ? 'SIMULATED' : 'DISCONNECTED',
      this.simState.gw2Connected ? nowIso : null,
      this.simState.gw2Connected ? 0.5 : 30.0,
      this.simState.gw2Connected ? null : 'Simulated GAO BLE Gateway 2 outage',
      this.simState.gw2Connected ? 9 : 0,
      'GW-BLE-02'
    );
    updateHw.run(
      this.simState.irSensorsOperational ? 'SIMULATED' : 'ERROR',
      this.simState.irSensorsOperational ? nowIso : null,
      this.simState.irSensorsOperational ? 0.2 : 25.0,
      this.simState.irSensorsOperational ? null : 'Simulated IR optical gate occlusion/fault',
      this.simState.irSensorsOperational ? 2 : 0,
      'IR-OPTICAL-PAIR'
    );

    for (const b of beacons) {
      const tote = totes.find((t) => t.toteId === b.toteId);
      const isMoving = tote?.zoneRole === 'MOVING_CART';
      const assignedGw: GatewayId = isMoving ? 'GW-BLE-01' : 'GW-BLE-02';
      const gwOnline = assignedGw === 'GW-BLE-01' ? this.simState.gw1Connected : this.simState.gw2Connected;
      const isMissing = this.simState.missingBleTotes.includes(b.toteId);

      if (!gwOnline || isMissing) {
        const nextStreak = b.missingPacketStreak + 1;
        const freshness = Number((b.packetFreshnessSec + 2.8).toFixed(1));
        const status = !gwOnline ? 'DISCONNECTED' : freshness > cfg.systemSettings.bleMissingThresholdSec ? 'MISSING' : 'STALE';
        updateBle.run(
          b.accelX,
          b.accelY,
          b.accelZ,
          b.motionEnergy,
          assignedGw,
          null,
          b.lastPacketAt,
          freshness,
          status,
          b.externalTempC,
          b.tempGradientCPerMin,
          1.0,
          nextStreak,
          b.bleDeviceId
        );
        continue;
      }

      // Active simulated IMU packet
      const speedFactor = this.simState.cartSpeedMps / 1.15;
      const ax = isMoving ? Number(((Math.random() - 0.5) * 0.65 * speedFactor).toFixed(3)) : Number(((Math.random() - 0.5) * 0.03).toFixed(3));
      const ay = isMoving ? Number(((Math.random() - 0.5) * 0.55 * speedFactor).toFixed(3)) : Number(((Math.random() - 0.5) * 0.03).toFixed(3));
      const az = isMoving ? Number((0.98 + (Math.random() - 0.5) * 0.28 * speedFactor).toFixed(3)) : Number((0.99 + (Math.random() - 0.5) * 0.02).toFixed(3));
      const motionEnergy = Number(Math.max(0.01, Math.abs(Math.sqrt(ax * ax + ay * ay + az * az) - 1.0) + (isMoving ? 0.42 * speedFactor : 0.015)).toFixed(3));

      let nextTemp = b.externalTempC;
      let tempGrad = b.tempGradientCPerMin;
      if (b.supportsTempHumidity && b.tempBaselineC !== null) {
        if (this.simState.tempExcursionToteId === b.toteId) {
          nextTemp = Number((b.tempBaselineC + this.simState.tempExcursionDeltaC).toFixed(1));
          tempGrad = Number((this.simState.tempExcursionDeltaC / 2.5).toFixed(2));
        } else {
          nextTemp = Number((b.tempBaselineC + (Math.random() - 0.5) * 0.4).toFixed(1));
          tempGrad = 0.02;
        }
      }

      const rssi = isMoving ? Math.round(-53 - Math.random() * 7) : Math.round(-63 - Math.random() * 8);
      const peakG = Number(Math.sqrt(ax * ax + ay * ay + az * az).toFixed(2));

      updateBle.run(
        ax,
        ay,
        az,
        motionEnergy,
        assignedGw,
        rssi,
        nowIso,
        0.3,
        'CONNECTED',
        nextTemp,
        tempGrad,
        peakG,
        0,
        b.bleDeviceId
      );
      if (b.supportsTempHumidity) recordTemperatureSample('SIMULATED', b.bleDeviceId, nowIso, nextTemp);
      recordMotionSample('SIMULATED', b.bleDeviceId, nowIso, motionEnergy);
    }
  }

  triggerPortalCrossingWave(direction: PassageDirection = 'INBOUND', internal = false): void {
    const cfg = getHardwareConfig();
    if (cfg.operatingMode !== 'SIMULATION') return;

    this.updateSimulatedBleHeartbeat();
    const totes = getAllTotes('SIMULATED').filter((t) => t.zoneRole === 'MOVING_CART');
    const beacons = getAllBleBeacons('SIMULATED');
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const gateSeq = direction === 'INBOUND' ? 'IR-GATE-1 -> IR-GATE-2' : 'IR-GATE-2 -> IR-GATE-1';
    const transitDurationMs = Math.round((2000 / Math.max(0.4, this.simState.cartSpeedMps)) * 0.9);

    let irEvent: IrGateEvent | null = null;
    if (this.simState.irSensorsOperational) {
      irEvent = {
        id: `IR-${nowMs}-${randomUUID().slice(0, 12)}`,
        timestamp: nowIso,
        gate1TriggeredAt: direction === 'INBOUND' ? new Date(nowMs - transitDurationMs).toISOString() : nowIso,
        gate2TriggeredAt: direction === 'INBOUND' ? nowIso : new Date(nowMs - transitDurationMs).toISOString(),
        gateSequence: gateSeq,
        direction,
        passageConfirmed: true,
        durationMs: transitDurationMs,
        matchedToteIds: totes.map((t) => t.toteId),
        sensorHealth: 'NOMINAL',
        sourceMode: 'SIMULATED',
      };
      insertIrEvent(irEvent);
    }

    const entryAnts: AntennaId[] = direction === 'INBOUND' ? ['ANT-1', 'ANT-2'] : ['ANT-3', 'ANT-4'];
    const exitAnts: AntennaId[] = direction === 'INBOUND' ? ['ANT-3', 'ANT-4'] : ['ANT-1', 'ANT-2'];
    const existingExCount = getExceptions(200).length;

    const updateToteStmt = db.prepare(`
      UPDATE totes
      SET current_location = ?, last_verified_crossing_at = COALESCE(?, last_verified_crossing_at),
          last_direction = COALESCE(?, last_direction),
          crossing_count = crossing_count + ?, reliability_score = ?, read_quality_risk = ?
      WHERE tote_id = ?
    `);

    const scannedTotes = [...totesByEpc(totes).values()];
    const verifiedToteIds = new Set<string>();
    for (let i = 0; i < scannedTotes.length; i++) {
      const tote = scannedTotes[i];
      const beacon = beacons.find((b) => b.toteId === tote.toteId);
      const rotDeg = this.simState.rotatedTagTotes[tote.toteId] ?? tote.tagOrientationDeg;
      const rotLossDb = Math.round(Math.abs(Math.sin((rotDeg * Math.PI) / 180)) * 13);
      const speedReadDrop = this.simState.cartSpeedMps > 1.7 ? 2 : 0;

      const obsWindow: RfidObservation[] = [];
      const antSequence: AntennaId[] = [entryAnts[i % 2], exitAnts[i % 2], exitAnts[(i + 1) % 2]];

      for (let step = 0; step < antSequence.length; step++) {
        const ant = antSequence[step];
        const rssi = Math.round(-56 + step * 3.5 - rotLossDb - Math.random() * 3.5);
        const rc = Math.max(1, Math.round(5 - rotLossDb / 3 - speedReadDrop + Math.random() * 2));
        const obs: RfidObservation = {
          id: `RFID-${nowMs}-${i}-${step}-${randomUUID().slice(0, 8)}`,
          timestamp: new Date(nowMs + step * 180).toISOString(),
          epc: tote.epc,
          toteId: tote.toteId,
          readerId: cfg.rfidReader.readerId,
          antennaId: ant,
          rssiDbm: rssi,
          readCount: rc,
          readFrequencyHz: Number((6.5 + Math.random() * 3).toFixed(1)),
          antennaProgression: `${antSequence[0]} -> ${antSequence[1]} -> ${antSequence[2]}`,
          rfPhaseRad: cfg.rfidReader.supportsPhaseDoppler ? Number((step * 0.95).toFixed(2)) : null,
          dopplerHz: cfg.rfidReader.supportsPhaseDoppler ? Number((6.2 * this.simState.cartSpeedMps).toFixed(1)) : null,
          classification: 'GENUINE_CROSSING',
          isSuspectedStray: false,
          sourceMode: 'SIMULATED',
        };
        obsWindow.push(obs);
      }

      const gwOnline = this.simState.gw1Connected;
      const pred = classifyFusionEvent({
        tote,
        bleBeacon: beacon,
        observations: obsWindow,
        irEvent,
        irAvailable: this.simState.irSensorsOperational,
        gatewayConnected: gwOnline,
        config: cfg,
        groundTruthLabel: 'CROSSING',
        sourceMode: 'SIMULATED',
      });

      for (const o of obsWindow) {
        o.classification = pred.predictedClass;
        o.isSuspectedStray = pred.predictedClass !== 'GENUINE_CROSSING';
        insertRfidObservation(o);
      }

      insertFusionPrediction(pred);

      if (pred.disposition === 'REVIEW_REQUIRED' || pred.predictedClass === 'UNCERTAIN') {
        insertException(
          createExceptionFromPrediction({
            pred,
            tote,
            existingCount: existingExCount + i,
          })
        );
      }

      const nextLoc = direction === 'INBOUND' ? 'DOCK_STAGING' : 'AISLE_OUTBOUND';
      const accepted = pred.disposition === 'ACCEPTED';
      const crossingInc = accepted && !verifiedToteIds.has(tote.toteId) ? 1 : 0;
      if (accepted) verifiedToteIds.add(tote.toteId);
      const riskLevel = rotDeg >= 45 || this.simState.cartSpeedMps > 1.7 ? 'HIGH' : rotDeg >= 20 ? 'MEDIUM' : 'LOW';
      updateToteStmt.run(
        nextLoc,
        accepted ? pred.timestamp : null,
        accepted ? direction : null,
        crossingInc,
        pred.reliability.overallScore,
        riskLevel,
        tote.toteId
      );
    }

    // Check temp/shock anomalies across beacons
    const freshAnoms = evaluateTempAndShockAnomalies({
      bleBeacons: getAllBleBeacons('SIMULATED'),
      config: cfg,
      sourceMode: 'SIMULATED',
    });
    for (const a of freshAnoms) {
      insertAnomaly(a);
      db.prepare('UPDATE totes SET anomaly_score = ? WHERE tote_id = ?').run(a.anomalyScore, a.toteId);
    }

    if (!internal) {
      this.simState.lastActionLabel = `Moved ${totes.length} cart totes through the portal (${direction} @ ${this.simState.cartSpeedMps.toFixed(1)} m/s)`;
      logOperatorAction('DEMO_CROSSING', 'CART', this.simState.lastActionLabel);
      this.emitSnapshot();
    }
  }

  triggerStationaryRackBurst(internal = false): void {
    const cfg = getHardwareConfig();
    if (cfg.operatingMode !== 'SIMULATION') return;

    this.updateSimulatedBleHeartbeat();
    const rackTotes = getAllTotes('SIMULATED').filter((t) => t.zoneRole === 'STATIONARY_RACK');
    const beacons = getAllBleBeacons('SIMULATED');
    const nowMs = Date.now();
    const existingExCount = getExceptions(200).length;

    const updateToteStmt = db.prepare(`
      UPDATE totes SET stray_read_count = stray_read_count + ?, reliability_score = ? WHERE tote_id = ?
    `);

    const rackSample = rackTotes.map((_, index) => rackTotes[(index + this.simState.cycleCount) % rackTotes.length])
      .slice(0, internal ? 4 : rackTotes.length);
    const scannedTotes = [...totesByEpc(rackSample).values()];
    for (let i = 0; i < scannedTotes.length; i++) {
      const tote = scannedTotes[i];
      const beacon = beacons.find((b) => b.toteId === tote.toteId);
      const ant: AntennaId = i % 2 === 0 ? 'ANT-2' : 'ANT-4';

      const obs: RfidObservation = {
        id: `RFID-STR-${nowMs}-${i}-${randomUUID().slice(0, 8)}`,
        timestamp: new Date(nowMs + i * 75).toISOString(),
        epc: tote.epc,
        toteId: tote.toteId,
        readerId: cfg.rfidReader.readerId,
        antennaId: ant,
        rssiDbm: Math.round(-66 - Math.random() * 9),
        readCount: Math.round(1 + Math.random() * 2),
        readFrequencyHz: Number((1.2 + Math.random() * 1.4).toFixed(1)),
        antennaProgression: `${ant} (Static Rack Reflection)`,
        rfPhaseRad: cfg.rfidReader.supportsPhaseDoppler ? Number((0.08 * Math.random()).toFixed(3)) : null,
        dopplerHz: cfg.rfidReader.supportsPhaseDoppler ? Number((0.15 * Math.random()).toFixed(2)) : null,
        classification: 'STATIONARY_STRAY',
        isSuspectedStray: true,
        sourceMode: 'SIMULATED',
      };

      const pred = classifyFusionEvent({
        tote,
        bleBeacon: beacon,
        observations: [obs],
        irEvent: null,
        irAvailable: this.simState.irSensorsOperational,
        gatewayConnected: this.simState.gw2Connected,
        config: cfg,
        groundTruthLabel: 'STATIONARY',
        sourceMode: 'SIMULATED',
      });

      obs.classification = pred.predictedClass;
      obs.isSuspectedStray = pred.predictedClass !== 'GENUINE_CROSSING';
      insertRfidObservation(obs);
      insertFusionPrediction(pred);

      if (pred.predictedClass === 'UNCERTAIN' || pred.disposition === 'REVIEW_REQUIRED') {
        insertException(
          createExceptionFromPrediction({
            pred,
            tote,
            existingCount: existingExCount + i,
          })
        );
      }

      updateToteStmt.run(1, pred.reliability.overallScore, tote.toteId);
    }

    if (!internal) {
      this.simState.lastActionLabel = `Generated stray RFID reads from ${rackTotes.length} stationary rack totes`;
      logOperatorAction('DEMO_RACK_STRAY', 'RACK', this.simState.lastActionLabel);
      this.emitSnapshot();
    }
  }

  // Operator demo actions
  setSimulationRunning(running: boolean): void {
    this.simState.running = running;
    this.simState.lastActionLabel = running ? 'Continuous Demo 5 simulation started' : 'Simulation paused';
    logOperatorAction(running ? 'SIM_START' : 'SIM_STOP', 'SIMULATION_ENGINE', this.simState.lastActionLabel);
    this.emitSnapshot();
  }

  resetDemo(): void {
    this.simState = {
      running: true,
      cartSpeedMps: 1.15,
      gw1Connected: true,
      gw2Connected: true,
      irSensorsOperational: true,
      missingBleTotes: [],
      rotatedTagTotes: {},
      tempExcursionToteId: null,
      tempExcursionDeltaC: 0,
      activeCartProgressPct: 0,
      lastActionLabel: 'Demonstration reset to baseline (15 totes)',
      cycleCount: 0,
    };
    seedInitialInventory(true);
    this.bootstrapRealisticHistory();
    logOperatorAction('DEMO_RESET', 'SIMULATED', 'Reset demo readings and restored demo inventory');
    this.emitSnapshot();
  }

  setCartSpeed(speedMps: number): void {
    this.simState.cartSpeedMps = Number(Math.max(0.4, Math.min(2.4, speedMps)).toFixed(2));
    this.simState.lastActionLabel = `Cart movement speed set to ${this.simState.cartSpeedMps} m/s`;
    logOperatorAction('SET_CART_SPEED', 'ROLLING_CART', this.simState.lastActionLabel);
    this.emitSnapshot();
  }

  rotateToteTag(toteId: string, angleDeg: number): void {
    const cleanAngle = Math.max(0, Math.min(90, Math.round(angleDeg)));
    this.simState.rotatedTagTotes[toteId] = cleanAngle;
    db.prepare('UPDATE totes SET tag_orientation_deg = ? WHERE tote_id = ?').run(cleanAngle, toteId);
    this.simState.lastActionLabel = `Rotated ${toteId} UHF tag orientation to ${cleanAngle}°`;
    logOperatorAction('ROTATE_TAG', toteId, this.simState.lastActionLabel);
    // Run an immediate crossing or read check so UI reflects impact
    this.triggerPortalCrossingWave('INBOUND', true);
    this.emitSnapshot();
  }

  toggleGatewayConnection(gatewayId: GatewayId, connected: boolean): void {
    if (gatewayId === 'GW-BLE-01') this.simState.gw1Connected = connected;
    else this.simState.gw2Connected = connected;

    this.simState.lastActionLabel = `${gatewayId} ${connected ? 'reconnected' : 'disconnected (reliability degraded)'}`;
    logOperatorAction('TOGGLE_GATEWAY', gatewayId, this.simState.lastActionLabel);
    logSystemEvent(connected ? 'INFO' : 'WARN', gatewayId, this.simState.lastActionLabel);
    this.updateSimulatedBleHeartbeat();

    // Immediately trigger affected zone evaluation so confidence drop & warnings appear live
    if (gatewayId === 'GW-BLE-01') {
      this.triggerPortalCrossingWave('INBOUND', true);
    } else {
      this.triggerStationaryRackBurst(true);
    }
    this.emitSnapshot();
  }

  toggleMissingBle(toteId: string, missing: boolean): void {
    const set = new Set(this.simState.missingBleTotes);
    if (missing) set.add(toteId);
    else set.delete(toteId);
    this.simState.missingBleTotes = Array.from(set);

    this.simState.lastActionLabel = missing
      ? `Simulated missing BLE advertisements on ${toteId}`
      : `Restored BLE advertisements on ${toteId}`;
    logOperatorAction('TOGGLE_MISSING_BLE', toteId, this.simState.lastActionLabel);
    this.updateSimulatedBleHeartbeat();

    const tote = getAllTotes('SIMULATED').find((t) => t.toteId === toteId);
    if (tote?.zoneRole === 'MOVING_CART') this.triggerPortalCrossingWave('INBOUND', true);
    else this.triggerStationaryRackBurst(true);

    this.emitSnapshot();
  }

  toggleIrSensors(operational: boolean): void {
    this.simState.irSensorsOperational = operational;
    this.simState.lastActionLabel = operational
      ? 'IR Optical Gate pair restored to nominal'
      : 'Simulated IR Optical Gate sensor outage';
    logOperatorAction('TOGGLE_IR_SENSORS', 'IR-OPTICAL-PAIR', this.simState.lastActionLabel);
    logSystemEvent(operational ? 'INFO' : 'ERROR', 'IR-OPTICAL-PAIR', this.simState.lastActionLabel);
    this.triggerPortalCrossingWave('INBOUND', true);
    this.emitSnapshot();
  }

  injectTemperatureExcursion(toteId: string, deltaC = 6.2): void {
    this.simState.tempExcursionToteId = toteId;
    this.simState.tempExcursionDeltaC = deltaC;
    this.updateSimulatedBleHeartbeat();
    const cfg = getHardwareConfig();
    const anomalies = evaluateTempAndShockAnomalies({
      bleBeacons: getAllBleBeacons('SIMULATED'),
      config: cfg,
      sourceMode: 'SIMULATED',
    });
    for (const a of anomalies) {
      insertAnomaly(a);
      db.prepare('UPDATE totes SET anomaly_score = ? WHERE tote_id = ?').run(a.anomalyScore, a.toteId);
    }
    this.simState.lastActionLabel = `Simulated external temperature excursion (+${deltaC.toFixed(1)}°C) on ${toteId}`;
    logOperatorAction('SIM_TEMP_EXCURSION', toteId, this.simState.lastActionLabel);
    this.emitSnapshot();
  }

  injectShockEvent(toteId: string, peakG = 3.45): void {
    const cfg = getHardwareConfig();
    const beacon = getAllBleBeacons('SIMULATED').find((b) => b.toteId === toteId);
    if (!beacon) return;

    db.prepare(`
      UPDATE ble_beacons
      SET accel_x = ?, accel_y = ?, accel_z = ?, motion_energy = ?, shock_peak_g = ?, last_packet_at = ?, packet_freshness_sec = 0.1
      WHERE tote_id = ?
    `).run(1.85, -1.62, Number((peakG * 0.72).toFixed(2)), Number((peakG - 1.0).toFixed(3)), peakG, new Date().toISOString(), toteId);

    const anomalies = evaluateTempAndShockAnomalies({
      bleBeacons: getAllBleBeacons('SIMULATED').filter((b) => b.toteId === toteId),
      config: cfg,
      sourceMode: 'SIMULATED',
    });
    for (const a of anomalies) {
      insertAnomaly(a);
      db.prepare('UPDATE totes SET anomaly_score = ? WHERE tote_id = ?').run(a.anomalyScore, a.toteId);
    }
    this.simState.lastActionLabel = `Simulated handling shock test (${peakG.toFixed(2)} g) on ${toteId}`;
    logOperatorAction('SIM_SHOCK_EVENT', toteId, this.simState.lastActionLabel);
    this.emitSnapshot();
  }

  resolveException(
    exceptionId: string,
    action: 'VERIFIED_CROSSING' | 'CONFIRMED_STRAY' | 'RESCAN_DISPATCHED',
    operatorName = 'Control Room Operator'
  ): void {
    const nowIso = new Date().toISOString();
    const excRow = db
      .prepare('SELECT tote_id, prediction_id, source_mode FROM exceptions WHERE id = ?')
      .get(exceptionId) as { tote_id: string; prediction_id: string; source_mode: SourceTag } | undefined;

    if (excRow) {
      const predRow = db
        .prepare('SELECT predicted_class, calibrated_confidence FROM fusion_predictions WHERE id = ?')
        .get(excRow.prediction_id) as { predicted_class: string; calibrated_confidence: number } | undefined;
      const aiClass = predRow?.predicted_class ?? 'UNCERTAIN';
      const aiConf = Number(predRow?.calibrated_confidence ?? 0);
      const isDisagreement =
        (action === 'VERIFIED_CROSSING' && aiClass !== 'GENUINE_CROSSING') ||
        (action === 'CONFIRMED_STRAY' && aiClass !== 'STATIONARY_STRAY');

      insertOperatorOverride({
        predictionId: excRow.prediction_id,
        exceptionId,
        toteId: excRow.tote_id,
        aiPredictedClass: aiClass,
        aiConfidence: aiConf,
        operatorDecision: action,
        isDisagreement,
        operatorName,
        sourceMode: excRow.source_mode,
      });
    }

    db.prepare('UPDATE exceptions SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?').run(
      action,
      operatorName,
      nowIso,
      exceptionId
    );
    logOperatorAction('RESOLVE_EXCEPTION', exceptionId, `Marked exception as ${action}`, operatorName);
    this.emitSnapshot();
  }

  acknowledgeAnomaly(anomalyId: string, operatorName = 'Operator'): DashboardSnapshot | null {
    const result = db.prepare('UPDATE anomalies SET acknowledged = 1 WHERE id = ? AND acknowledged = 0').run(anomalyId);
    if (!result.changes && !db.prepare('SELECT 1 FROM anomalies WHERE id = ?').get(anomalyId)) return null;
    if (result.changes) logOperatorAction('ACK_ANOMALY', anomalyId, 'Operator acknowledged temperature/shock anomaly', operatorName);
    const snapshot = this.getSnapshot();
    if (result.changes) this.emitSnapshot(snapshot);
    return snapshot;
  }

  acknowledgeNotification(notificationId: string, operatorName = 'Operator'): DashboardSnapshot | null {
    const changed = acknowledgeTriggeredNotification(notificationId, operatorName);
    if (changed === null) return null;
    if (changed) logOperatorAction('ACK_NOTIFICATION', notificationId, 'Acknowledged triggered notification alert', operatorName);
    const snapshot = this.getSnapshot();
    if (changed) this.emitSnapshot(snapshot);
    return snapshot;
  }

  switchOperatingMode(mode: 'SIMULATION' | 'LIVE_HARDWARE', operatorName = 'Operator'): void {
    const cfg = getHardwareConfig();
    if (cfg.operatingMode === mode) return;
    const isLive = mode === 'LIVE_HARDWARE';
    cfg.operatingMode = mode;
    if (isLive && this.usesRequestPolling && cfg.gatewayApis && !cfg.gatewayApis.enabled) {
      cfg.gatewayApis = { ...cfg.gatewayApis, enabled: true };
    }

    // Commit the mode, device state, and Demo heartbeat together. Individual
    // heartbeat writes would otherwise each wait for a SQLite disk sync.
    db.exec('BEGIN IMMEDIATE');
    try {
      saveHardwareConfig(cfg);
      if (isLive) {
        db.prepare(`
          UPDATE hardware_devices
          SET status = 'DISCONNECTED', data_freshness_sec = NULL, last_error = 'Polling live Aperture Gateway APIs...',
              last_heartbeat_at = CASE WHEN source_mode = 'SIMULATED' THEN NULL ELSE last_heartbeat_at END,
              packet_count = CASE WHEN source_mode = 'SIMULATED' THEN 0 ELSE packet_count END,
              source_mode = 'LIVE_HARDWARE'
          WHERE device_id != 'EDGE-PC-01'
        `).run();
        logSystemEvent('INFO', 'ModeSwitch', 'Switched to Live mode. Waiting for the next gateway update.');
      } else {
        seedInitialInventory();
        if (!db.prepare("SELECT 1 FROM fusion_predictions WHERE source_mode = 'SIMULATED' LIMIT 1").get()) {
          this.bootstrapRealisticHistory();
        } else {
          this.updateSimulatedBleHeartbeat();
        }
        logSystemEvent('INFO', 'ModeSwitch', 'Switched to Demo mode.');
      }
      logOperatorAction('SWITCH_MODE', mode, `Operating mode switched to ${mode}`, operatorName);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    this.simState.running = !isLive;
    if (isLive) {
      this.lastLatestPollAtMs = 0;
      this.lastHistoryPollAtMs = 0;
    }
  }

  // Real hardware telemetry ingestion handlers (LIVE_HARDWARE mode)
  ingestLiveRfid(obs: Omit<RfidObservation, 'id' | 'classification' | 'isSuspectedStray' | 'sourceMode' | 'toteId' | 'antennaProgression'>): {
    ok: boolean;
    error?: string;
    predictionId?: string;
  } {
    const cfg = getHardwareConfig();
    const tote = totesByEpc(getAllTotes('LIVE_HARDWARE')).get(obs.epc.toUpperCase());
    if (!tote) {
      logSystemEvent('WARN', 'LiveRfidIngest', `Unregistered EPC ${obs.epc} rejected`);
      return { ok: false, error: `Unregistered EPC ${obs.epc}` };
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE hardware_devices
      SET status = 'CONNECTED', last_heartbeat_at = ?, data_freshness_sec = 0.1, last_error = NULL,
          packet_count = packet_count + 1, source_mode = 'LIVE_HARDWARE'
      WHERE device_id = 'RDR-PORTAL-01'
    `).run(nowIso);

    const record: RfidObservation = {
      ...obs,
      id: `LIVE-RFID-${Date.now()}-${randomUUID().slice(0, 12)}`,
      toteId: tote.toteId,
      antennaProgression: `${obs.antennaId} (Live Packet)`,
      classification: 'UNCERTAIN',
      isSuspectedStray: false,
      sourceMode: 'LIVE_HARDWARE',
    };

    const recentSameTote = getRecentRfidObservations(20, 'LIVE_HARDWARE').filter(
      (r) => r.toteId === tote.toteId && r.epc.toUpperCase() === tote.epc.toUpperCase() &&
        Date.now() - Date.parse(r.timestamp) < 4000
    );
    const windowObs = [...recentSameTote.slice(0, 4), record];

    const recentIr = getRecentIrEvents(5, 'LIVE_HARDWARE').find((ev) => Date.now() - Date.parse(ev.timestamp) < 5000) ?? null;
    const beacon = getAllBleBeacons('LIVE_HARDWARE').find(
      (b) => b.toteId === tote.toteId && b.bleDeviceId === tote.bleDeviceId
    );
    const gwDevice = getHardwareDevices().find((d) => d.deviceId === (beacon?.gatewayId ?? 'GW-BLE-01'));
    const irDevice = getHardwareDevices().find((d) => d.deviceId === 'IR-OPTICAL-PAIR');

    const pred = classifyFusionEvent({
      tote,
      bleBeacon: beacon,
      observations: windowObs,
      irEvent: recentIr,
      irAvailable: irDevice?.status === 'CONNECTED',
      gatewayConnected: gwDevice?.status === 'CONNECTED',
      config: cfg,
      groundTruthLabel: 'UNKNOWN',
      sourceMode: 'LIVE_HARDWARE',
    });

    pred.timestamp = record.timestamp;
    record.classification = pred.predictedClass;
    record.isSuspectedStray = pred.predictedClass !== 'GENUINE_CROSSING';
    insertRfidObservation(record);
    insertFusionPrediction(pred);

    const bleAvailDirect =
      gwDevice?.status === 'CONNECTED' &&
      beacon !== undefined &&
      beacon.hasImu !== false &&
      beacon.connectionStatus !== 'MISSING' &&
      beacon.connectionStatus !== 'DISCONNECTED';
    const irAvailDirect = irDevice?.status === 'CONNECTED' && recentIr !== null;

    recordSensorObservation({
      eventId: pred.id,
      toteId: tote.toteId,
      sourceMode: 'LIVE_HARDWARE',
      dataSource: 'DIRECT_HARDWARE_INGEST',
      collectionDate: pred.timestamp.slice(0, 10),
      testRunId: `HW-${pred.timestamp.slice(0, 13)}`,
      rfidEpc: tote.epc,
      rfidRssiMeanDbm: pred.features.rssiMeanDbm,
      rfidRssiMaxDbm: pred.features.rssiMaxDbm,
      rfidReadCount: pred.features.readCount,
      rfidAntennaId: record.antennaId,
      rfidAntennaSequence: record.antennaProgression,
      rfidReaderId: record.readerId,
      rfidFirstSeenAt: windowObs[0]?.timestamp ?? record.timestamp,
      rfidLastSeenAt: record.timestamp,
      bleDeviceId: beacon?.bleDeviceId ?? null,
      blePairedToteId: beacon?.toteId ?? null,
      bleAccelX: bleAvailDirect ? beacon!.accelX : null,
      bleAccelY: bleAvailDirect ? beacon!.accelY : null,
      bleAccelZ: bleAvailDirect ? beacon!.accelZ : null,
      bleMotionEnergy: bleAvailDirect ? beacon!.motionEnergy : null,
      bleMotionEventAt: bleAvailDirect ? beacon!.lastPacketAt : null,
      blePacketFreshnessSec: gwDevice?.status === 'CONNECTED' && beacon ? beacon.packetFreshnessSec : null,
      bleConnectionStatus: gwDevice?.status === 'CONNECTED' ? beacon?.connectionStatus ?? 'UNPAIRED' : 'DISCONNECTED',
      irGate1Triggered: irAvailDirect ? Boolean(recentIr!.gate1TriggeredAt) : null,
      irGate2Triggered: irAvailDirect ? Boolean(recentIr!.gate2TriggeredAt) : null,
      irGateSequence: irAvailDirect ? recentIr!.gateSequence : null,
      irDirection: irAvailDirect ? recentIr!.direction : null,
      irGate1Timestamp: irAvailDirect ? recentIr!.gate1TriggeredAt : null,
      irGate2Timestamp: irAvailDirect ? recentIr!.gate2TriggeredAt : null,
      irPassageConfirmed: irAvailDirect ? recentIr!.passageConfirmed : null,
      epcBleMappingConfidence: beacon ? pred.features.epcBleMappingConfidence : null,
      sensorSyncStatus:
        bleAvailDirect && irAvailDirect
          ? 'FULL_MULTIMODAL_SYNCED'
          : bleAvailDirect
            ? 'RFID_BLE_SYNCED_NO_IR'
            : 'RFID_ONLY_BLE_UNAVAILABLE',
      features: {
        rssiMeanDbm: pred.features.rssiMeanDbm,
        rssiMaxDbm: pred.features.rssiMaxDbm,
        rssiTimeSlopeDbmPerSec: windowObs.length >= 2 ? pred.features.rssiTimeSlopeDbmPerSec : null,
        readCount: pred.features.readCount,
        antennaDiversity: pred.features.antennaDiversity,
        antennaProgressionScore: pred.features.antennaProgressionScore,
        bleMotionEnergy: bleAvailDirect ? beacon!.motionEnergy : null,
        blePacketFreshnessSec: gwDevice?.status === 'CONNECTED' && beacon ? beacon.packetFreshnessSec : null,
        epcBleMappingConfidence: beacon ? pred.features.epcBleMappingConfidence : null,
        irGateConfirmed: irAvailDirect ? (recentIr!.passageConfirmed ? 1 : 0) : null,
        irDirectionScore:
          irAvailDirect
            ? recentIr!.direction === 'INBOUND' || recentIr!.direction === 'OUTBOUND'
              ? 1
              : 0
            : null,
        phaseDeltaRad: pred.features.phaseDeltaRad,
        dopplerHz: pred.features.dopplerHz,
      },
      aiReferencePrediction: pred.predictedClass,
      aiReferenceConfidence: pred.calibratedConfidence,
      aiReferenceModelVersion: pred.modelVersion,
    });

    if (pred.disposition === 'REVIEW_REQUIRED') {
      insertException(createExceptionFromPrediction({ pred, tote, existingCount: getExceptions(200, 'LIVE_HARDWARE').length }));
    }

    this.emitSnapshot();
    return { ok: true, predictionId: pred.id };
  }

  ingestLiveBle(pkt: {
    bleDeviceId: string;
    gatewayId: GatewayId;
    accelX: number;
    accelY: number;
    accelZ: number;
    rssiDbm: number | null;
    externalTempC: number | null;
    externalHumidityPct: number | null;
    timestamp: string;
  }): { ok: boolean; error?: string } {
    const beacons = getAllBleBeacons('LIVE_HARDWARE');
    const bleId = pkt.bleDeviceId.trim().toUpperCase();
    const registeredTotes = getAllTotes('LIVE_HARDWARE');
    const beacon = beacons.find((b) =>
      b.bleDeviceId.toUpperCase() === bleId &&
      registeredTotes.some((tote) => tote.toteId === b.toteId && tote.bleDeviceId === b.bleDeviceId)
    );
    if (!beacon) {
      return { ok: false, error: `Unknown BLE device ID ${pkt.bleDeviceId}` };
    }

    const nowIso = new Date().toISOString();
    const mag = Math.sqrt(pkt.accelX ** 2 + pkt.accelY ** 2 + pkt.accelZ ** 2);
    const motionEnergy = Number(Math.abs(mag - 1.0).toFixed(3));

    db.prepare(`
      UPDATE ble_beacons
      SET accel_x = ?, accel_y = ?, accel_z = ?, motion_energy = ?, has_imu = 1, gateway_id = ?,
          rssi_dbm = ?, last_packet_at = ?, packet_freshness_sec = 0.1, connection_status = 'CONNECTED',
          external_temp_c = COALESCE(?, external_temp_c),
          external_humidity_pct = COALESCE(?, external_humidity_pct),
          shock_peak_g = ?, missing_packet_streak = 0, source_mode = 'LIVE_HARDWARE'
      WHERE ble_device_id = ?
    `).run(
      pkt.accelX,
      pkt.accelY,
      pkt.accelZ,
      motionEnergy,
      pkt.gatewayId,
      pkt.rssiDbm,
      nowIso,
      pkt.externalTempC,
      pkt.externalHumidityPct,
      Number(mag.toFixed(2)),
      beacon.bleDeviceId
    );
    recordTemperatureSample('LIVE_HARDWARE', beacon.bleDeviceId, pkt.timestamp, pkt.externalTempC);
    recordMotionSample('LIVE_HARDWARE', beacon.bleDeviceId, pkt.timestamp, motionEnergy);

    db.prepare(`
      UPDATE hardware_devices
      SET status = 'CONNECTED', last_heartbeat_at = ?, data_freshness_sec = 0.1, last_error = NULL,
          packet_count = packet_count + 1, source_mode = 'LIVE_HARDWARE'
      WHERE device_id = ?
    `).run(nowIso, pkt.gatewayId);

    const cfg = getHardwareConfig();
    const anomalies = evaluateTempAndShockAnomalies({
      bleBeacons: getAllBleBeacons('LIVE_HARDWARE').filter((b) => b.bleDeviceId === beacon.bleDeviceId),
      config: cfg,
      sourceMode: 'LIVE_HARDWARE',
    });
    for (const a of anomalies) insertAnomaly(a);

    this.emitSnapshot();
    return { ok: true };
  }

  ingestLiveIr(ev: {
    gateSequence: string;
    direction: PassageDirection;
    passageConfirmed: boolean;
    durationMs: number | null;
    timestamp: string;
  }): { ok: boolean } {
    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE hardware_devices
      SET status = 'CONNECTED', last_heartbeat_at = ?, data_freshness_sec = 0.1, last_error = NULL,
          packet_count = packet_count + 1, source_mode = 'LIVE_HARDWARE'
      WHERE device_id = 'IR-OPTICAL-PAIR'
    `).run(nowIso);

    insertIrEvent({
      id: `LIVE-IR-${Date.now()}`,
      timestamp: ev.timestamp,
      gate1TriggeredAt: ev.timestamp,
      gate2TriggeredAt: ev.timestamp,
      gateSequence: ev.gateSequence,
      direction: ev.direction,
      passageConfirmed: ev.passageConfirmed,
      durationMs: ev.durationMs,
      matchedToteIds: [],
      sensorHealth: 'NOMINAL',
      sourceMode: 'LIVE_HARDWARE',
    });

    this.emitSnapshot();
    return { ok: true };
  }

  getSnapshot(): DashboardSnapshot {
    const config = getHardwareConfig();
    const activeSource: SourceTag = config.operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
    const generatedAt = new Date();
    const startOfDay = new Date(generatedAt);
    startOfDay.setHours(0, 0, 0, 0);
    const decisionActivity = getDecisionActivity(activeSource, activeSource === 'LIVE_HARDWARE' ? undefined : startOfDay, generatedAt);

    const totes = getAllTotes(activeSource);
    const registeredTotes = activeSource === 'LIVE_HARDWARE' ? totes.filter(visibleToteId) : totes;
    const toteBleIds = new Map(totes.map((tote) => [tote.toteId, tote.bleDeviceId]));
    const rawBeacons = getAllBleBeacons(activeSource).filter(
      (beacon) => activeSource === 'SIMULATED' || toteBleIds.get(beacon.toteId) === beacon.bleDeviceId
    );
    let bleBeacons = rawBeacons;
    if (activeSource === 'LIVE_HARDWARE') {
      const latestMotion = db.prepare(`
        SELECT timestamp, motion_energy
        FROM motion_samples
        WHERE source_mode = 'LIVE_HARDWARE' AND ble_device_id = ?
        ORDER BY timestamp DESC LIMIT 1
      `);
      const nowMs = generatedAt.getTime();
      bleBeacons = rawBeacons.map((beacon) => {
        const motion = latestMotion.get(beacon.bleDeviceId) as { timestamp: string; motion_energy: number } | undefined;
        const lastMotionAt = motion?.timestamp ?? null;
        const lastMotionEnergy = motion?.motion_energy ?? null;
        if (!beacon.lastPacketAt) {
          return {
            ...beacon,
            lastMotionAt,
            lastMotionEnergy,
            packetFreshnessSec: 999,
            connectionStatus: 'DISCONNECTED' as const,
          };
        }
        const parsedMs = Date.parse(beacon.lastPacketAt);
        const rawAgeSec = Number.isFinite(parsedMs) ? (nowMs - parsedMs) / 1000 : NaN;
        const packetFreshnessSec =
          !Number.isFinite(rawAgeSec) || rawAgeSec < -30
            ? 999
            : Math.min(999, Math.max(0, Number(rawAgeSec.toFixed(1))));
        const connectionStatus: BleBeaconState['connectionStatus'] =
          packetFreshnessSec > config.systemSettings.bleMissingThresholdSec
            ? 'DISCONNECTED'
            : packetFreshnessSec > config.systemSettings.bleStaleThresholdSec
              ? 'STALE'
              : 'CONNECTED';
        return {
          ...beacon,
          lastMotionAt,
          lastMotionEnergy,
          packetFreshnessSec,
          connectionStatus,
        };
      });
    }
    const rfidObservations = getRecentRfidObservations(140, activeSource);
    const irEvents = getRecentIrEvents(50, activeSource);
    const predictions = getRecentPredictions(160, activeSource);
    const hardwareDevices = getHardwareDevices().filter((device) => device.sourceMode === activeSource);
    const monitoring = buildWarehouseMonitoring({
      sourceMode: activeSource, now: generatedAt.getTime(), config, totes, beacons: bleBeacons,
      observations: rfidObservations, predictions, devices: hardwareDevices,
    });
    const anomalies = getRecentAnomalies(50, activeSource);
    const exceptions = getExceptions(80, activeSource);
    const inspections = getInspections(120, activeSource);
    const operatorActions = getOperatorActions(40);
    const systemLogs = getSystemLogs(50);

    const { reads: totalRfidReads, stray: suspectedFalseReads } = activeSource === 'LIVE_HARDWARE'
      ? db.prepare(`
          SELECT COALESCE(SUM(read_count), 0) AS reads, COALESCE(SUM(stray_reads), 0) AS stray
          FROM (
            SELECT MAX(read_count) AS read_count, MAX(CASE WHEN is_suspected_stray = 1 THEN read_count ELSE 0 END) AS stray_reads
            FROM rfid_observations
            WHERE source_mode = 'LIVE_HARDWARE'
            GROUP BY timestamp, epc, reader_id, antenna_id
          )
        `).get() as { reads: number; stray: number }
      : db.prepare(`
          SELECT COALESCE(SUM(read_count), 0) AS reads, COALESCE(SUM(is_suspected_stray = 1), 0) AS stray
          FROM rfid_observations WHERE source_mode = ?
        `).get(activeSource) as { reads: number; stray: number };
    const { accepted: verifiedPortalCrossings, stray: rejectedRfidEvents } = db.prepare(`
      SELECT
        COALESCE(SUM(predicted_class = 'GENUINE_CROSSING' AND disposition = 'ACCEPTED'), 0) AS accepted,
        COALESCE(SUM(predicted_class = 'STATIONARY_STRAY'), 0) AS stray
      FROM fusion_predictions WHERE source_mode = ?
    `).get(activeSource) as { accepted: number; stray: number };
    const activeAnomalies = (
      db
        .prepare('SELECT COUNT(*) as c FROM anomalies WHERE source_mode = ? AND acknowledged = 0')
        .get(activeSource) as { c: number }
    ).c;
    const openExceptions = exceptions.filter((e) => e.status === 'OPEN').length;

    const avgConf =
      predictions.length > 0
        ? Number((predictions.slice(0, 30).reduce((s, p) => s + p.calibratedConfidence, 0) / Math.min(30, predictions.length)).toFixed(3))
        : 0;

    const gw1 = hardwareDevices.find((d) => d.deviceId === 'GW-BLE-01');
    const gw2 = hardwareDevices.find((d) => d.deviceId === 'GW-BLE-02');
    const rdr = hardwareDevices.find((d) => d.deviceId === 'RDR-PORTAL-01');
    const ir = hardwareDevices.find((d) => d.deviceId === 'IR-OPTICAL-PAIR');

    const gwConnectedCount = [gw1, gw2].filter((g) => g && (g.status === 'CONNECTED' || g.status === 'SIMULATED')).length;
    const bleGatewayStatus =
      config.operatingMode === 'SIMULATION'
        ? gwConnectedCount === 2
          ? '2/2 Simulated Online'
          : `${gwConnectedCount}/2 Degraded`
        : gwConnectedCount >= 1
          ? `${gwConnectedCount}/2 Live Gateway API`
          : 'Disconnected (Live)';

    const rfidReaderStatus =
      config.operatingMode === 'SIMULATION'
        ? 'Simulated (4 Antennas)'
        : rdr?.status === 'CONNECTED'
          ? 'Live Connected (API)'
          : 'Disconnected';

    const irSensorStatus =
      config.operatingMode === 'SIMULATION'
        ? this.simState.irSensorsOperational
          ? 'Simulated Nominal (2 Gates)'
          : 'Simulated Fault'
        : ir?.status === 'CONNECTED'
          ? 'Live Connected'
          : 'Not Attached (RF+BLE Mode)';

    const readQualityForecasts = activeSource === 'SIMULATED' ? buildReadQualityForecasts({
      totes,
      observations: rfidObservations,
      cartSpeedMps: this.simState.cartSpeedMps,
    }) : [];

    const analytics = computeAnalyticsSummary(predictions, anomalies, activeSource);

    // Timeline buckets (last groups of predictions, plus historical timestamps)
    const reversedPreds = [...predictions].reverse();
    const bucketSize = Math.max(1, Math.ceil(reversedPreds.length / 8));
    const timelineSeries: DashboardSnapshot['timelineSeries'] = [];
    for (let i = 0; i < reversedPreds.length; i += bucketSize) {
      const slice = reversedPreds.slice(i, i + bucketSize);
      const lastTs = slice[slice.length - 1]?.timestamp;
      const label = lastTs ? new Date(lastTs).toLocaleTimeString('en-US', { hour12: false, minute: '2-digit', second: '2-digit' }) : `W${i}`;
      timelineSeries.push({
        bucketLabel: label,
        timestampIso: lastTs,
        verifiedCrossings: slice.filter((p) => p.predictedClass === 'GENUINE_CROSSING').length,
        rejectedStrays: slice.filter((p) => p.predictedClass === 'STATIONARY_STRAY').length,
        uncertainEvents: slice.filter((p) => p.predictedClass === 'UNCERTAIN').length,
        rawRfidReads: slice.reduce((s, p) => s + p.features.readCount, 0),
      });
    }

    const antLabels: Record<AntennaId, string> = {
      'ANT-1': 'ANT-1 Entry Left',
      'ANT-2': 'ANT-2 Entry Right',
      'ANT-3': 'ANT-3 Exit Left',
      'ANT-4': 'ANT-4 Exit Right',
    };

    const antennaIds = activeSource === 'LIVE_HARDWARE'
      ? [...new Set(rfidObservations.map(({ antennaId }) => antennaId))].sort()
      : config.rfidReader.antennasEnabled;
    const antennaDistribution: DashboardSnapshot['antennaDistribution'] = antennaIds.map(
      (ant) => {
        const antObs = rfidObservations.filter((o) => o.antennaId === ant);
        const movingReads = antObs.filter((o) => !o.isSuspectedStray).reduce((s, o) => s + o.readCount, 0);
        const stationaryStrayReads = antObs.filter((o) => o.isSuspectedStray).reduce((s, o) => s + o.readCount, 0);
        const avgRssi =
          antObs.length > 0 ? Number((antObs.reduce((s, o) => s + o.rssiDbm, 0) / antObs.length).toFixed(1)) : null;
        return {
          antennaId: ant,
          label: activeSource === 'LIVE_HARDWARE' ? ant : antLabels[ant],
          movingReads,
          stationaryStrayReads,
          avgRssiDbm: avgRssi,
        };
      }
    );

    const activeModelInfo = getActiveModelInfo();
    const liveGateway = apertureGatewayClient.getState();

    let systemStatus: SystemConnectivityStatus = 'SIMULATED';
    if (config.operatingMode === 'LIVE_HARDWARE') {
      const rfidOk = liveGateway.rfidServiceStatus === 'CONNECTED' && !liveGateway.liveUnavailable;
      const bleOk = liveGateway.bleServiceStatus === 'CONNECTED' && !liveGateway.liveUnavailable;
      if (rfidOk && bleOk) systemStatus = 'LIVE';
      else if (rfidOk || bleOk || liveGateway.rfidServiceStatus === 'EMPTY' || liveGateway.bleServiceStatus === 'EMPTY') {
        systemStatus = 'DEGRADED';
      } else {
        systemStatus = 'OFFLINE';
      }
    }

    const businessMetrics = computeBusinessErrorMetrics(predictions, activeSource);
    const driftSummary = computeDriftAndOverrideSummary({
      baselineModelVersion: activeModelInfo.isTrainedModel ? activeModelInfo.modelVersion : null,
      rssiBaseline: activeModelInfo.rssiStats,
      sourceMode: activeSource,
    });

    const notificationRules = getNotificationRules();
    const existingNotifications = getTriggeredNotifications(50, activeSource);
    const nowMs = Date.now();
    for (const rule of notificationRules) {
      if (!rule.enabled) continue;
      const windowMs = Math.max(1, rule.windowMinutes) * 60 * 1000;
      const recentlyFired = existingNotifications.some(
        (n) => n.ruleId === rule.ruleId && nowMs - Date.parse(n.createdAt) < Math.max(windowMs, 120000)
      );
      if (recentlyFired) continue;

      let measuredValue: number | null = null;
      let title = '';
      let message = '';

      if (rule.ruleType === 'UNCERTAIN_BURST') {
        const recentUnc = predictions.filter(
          (p) =>
            (p.predictedClass === 'UNCERTAIN' || p.disposition === 'REVIEW_REQUIRED') &&
            nowMs - Date.parse(p.timestamp) <= windowMs
        ).length;
        if (recentUnc >= rule.thresholdValue) {
          measuredValue = recentUnc;
          title = `${rule.label} (${recentUnc} events)`;
          message = `${recentUnc} events queued for review in the past ${rule.windowMinutes}m (threshold ${rule.thresholdValue}).`;
        }
      } else if (rule.ruleType === 'STRAY_SPIKE') {
        const recentStrays = predictions.filter(
          (p) => p.predictedClass === 'STATIONARY_STRAY' && nowMs - Date.parse(p.timestamp) <= windowMs
        ).length;
        if (recentStrays >= rule.thresholdValue) {
          measuredValue = recentStrays;
          title = `${rule.label} (${recentStrays} reads)`;
          message = `${recentStrays} stationary rack stray bursts detected in ${rule.windowMinutes}m (threshold ${rule.thresholdValue}).`;
        }
      } else if (rule.ruleType === 'RSSI_DRIFT') {
        if (driftSummary.rssiDrift.psi !== null && driftSummary.rssiDrift.psi >= rule.thresholdValue) {
          measuredValue = driftSummary.rssiDrift.psi;
          title = `${rule.label} (PSI ${driftSummary.rssiDrift.psi})`;
          message = `Live UHF RSSI distribution shifted (PSI ${driftSummary.rssiDrift.psi} >= ${rule.thresholdValue}, shift ${driftSummary.rssiDrift.shiftDbm ?? 0} dBm).`;
        }
      } else if (rule.ruleType === 'GATEWAY_OFFLINE') {
        const missing = monitoring.sensors?.filter((sensor) => sensor.status === 'MISSING') ?? [];
        if (missing.length > 0 && missing.length >= rule.thresholdValue) {
          measuredValue = missing.length;
          title = missing.length === 1 ? `${missing[0].name} stopped reporting` : `${missing.length} devices stopped reporting`;
          message = `Check the connection for ${missing.map(({ name }) => name).join(', ')}.`;
        }
      } else if (rule.ruleType === 'OVERRIDE_RATE_HIGH') {
        if (
          driftSummary.overrides.totalResolutions >= 3 &&
          driftSummary.overrides.overrideRatePct !== null &&
          driftSummary.overrides.overrideRatePct >= rule.thresholdValue
        ) {
          measuredValue = driftSummary.overrides.overrideRatePct;
          title = `${rule.label} (${measuredValue}%)`;
          message = `Operator override rate reached ${measuredValue}% across ${driftSummary.overrides.totalResolutions} resolved exceptions.`;
        }
      } else if (rule.ruleType === 'SHOCK_IMPACT') {
        const maxShock = bleBeacons
          .filter((b) => b.hasImu !== false && b.connectionStatus === 'CONNECTED')
          .reduce((mx, b) => Math.max(mx, b.shockPeakG), 0);
        if (maxShock >= rule.thresholdValue) {
          measuredValue = Number(maxShock.toFixed(2));
          title = `${rule.label} (${measuredValue} g)`;
          message = `Beacon impact impulse ${measuredValue} g exceeded rule threshold ${rule.thresholdValue} g.`;
        }
      }

      if (measuredValue !== null) {
        insertTriggeredNotification({
          id: `NOTIF-${Date.now()}-${randomUUID().slice(0, 12).toUpperCase()}`,
          ruleId: rule.ruleId,
          ruleType: rule.ruleType,
          severity: rule.severity,
          title,
          message,
          measuredValue,
          thresholdValue: rule.thresholdValue,
          sourceMode: activeSource,
          acknowledged: false,
          acknowledgedBy: null,
          createdAt: new Date().toISOString(),
        });
      }
    }
    const notifications = getTriggeredNotifications(50, activeSource);

    return {
      operatingMode: config.operatingMode,
      updateTransport: this.usesRequestPolling ? 'polling' : undefined,
      systemStatus,
      modelVersion: activeModelInfo.modelVersion,
      activeModelStatus: {
        modelVersion: activeModelInfo.modelVersion,
        modelName: activeModelInfo.modelName,
        isTrainedModel: activeModelInfo.isTrainedModel,
        algorithm: activeModelInfo.algorithm,
        trainedAt: activeModelInfo.trainedAt,
        warning: activeModelInfo.warning,
      },
      generatedAt: generatedAt.toISOString(),
      kpis: {
        totalRegisteredTotes: registeredTotes.length,
        movingTotes: registeredTotes.filter((t) => t.zoneRole === 'MOVING_CART').length,
        stationaryTotes: registeredTotes.filter((t) => t.zoneRole === 'STATIONARY_RACK').length,
        totalRfidReads,
        verifiedPortalCrossings,
        rejectedRfidEvents,
        suspectedFalseReads,
        bleGatewayStatus,
        rfidReaderStatus,
        irSensorStatus,
        activeAnomalies,
        aiClassificationConfidence: avgConf,
        openExceptions,
      },
      totes,
      liveObservedEpcs: activeSource === 'LIVE_HARDWARE' ? getObservedLiveEpcs() : undefined,
      inventoryChanges: getInventoryChanges(activeSource, generatedAt),
      bleBeacons,
      rfidObservations,
      irEvents,
      predictions,
      decisionActivity,
      monitoring,
      readQualityForecasts,
      anomalies,
      exceptions,
      inspections,
      hardwareDevices,
      hardwareConfig: config,
      simulationState: activeSource === 'SIMULATED' ? { ...this.simState } : null,
      analytics,
      businessMetrics,
      driftSummary,
      notificationRules,
      notifications,
      timelineSeries,
      antennaDistribution,
      operatorActions,
      systemLogs,
      liveGateway,
    };
  }
}

export const telemetryEngine = new TelemetryEngine();
