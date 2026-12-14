import { apertureGatewayClient } from '../hardware/gatewayClient.ts';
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
} from '../../src/types/telemetry.ts';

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
  private seenLiveRfidKeys = new Set<string>();
  private liveEpcIndex = new Map<string, number>();
  private lastAnomalyKeyTimes = new Map<string, number>();
  private onBroadcast: ((snapshot: DashboardSnapshot) => void) | null = null;

  setBroadcaster(fn: (snapshot: DashboardSnapshot) => void): void {
    this.onBroadcast = fn;
  }

  initialize(): void {
    seedInitialInventory(false);
    const simPredCount = (
      db.prepare("SELECT COUNT(*) as c FROM fusion_predictions WHERE source_mode = 'SIMULATED'").get() as { c: number }
    ).c;
    if (simPredCount === 0) {
      this.bootstrapRealisticHistory();
    }
    const cfg = getHardwareConfig();
    if (cfg.operatingMode === 'LIVE_HARDWARE') {
      this.simState.running = false;
      this.hydrateLiveIndexFromDb();
    }
    this.startLoop();
    void this.syncGatewayAll(true);
  }

  private hydrateLiveIndexFromDb(): void {
    const liveTotes = getAllTotes('LIVE_HARDWARE');
    liveTotes.forEach((t, idx) => {
      this.liveEpcIndex.set(t.epc.toUpperCase(), idx + 1);
    });
    const recentLiveRfid = getRecentRfidObservations(250, 'LIVE_HARDWARE');
    for (const r of recentLiveRfid) {
      this.seenLiveRfidKeys.add(`${r.readerId}|${r.epc}|${r.antennaId}|${r.timestamp}`);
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
          this.lastHistoryPollAtMs = now;
          void this.syncGatewayHistory();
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
      if (cfg.operatingMode === 'LIVE_HARDWARE') {
        const liveRfidCount = (
          db.prepare("SELECT COUNT(*) as c FROM rfid_observations WHERE source_mode = 'LIVE_HARDWARE'").get() as {
            c: number;
          }
        ).c;
        if (initial || liveRfidCount === 0) {
          this.processLiveGatewayBatch({
            rfidRecords: history.rfidHistoryRecords.slice(0, 120),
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
      if (cfg.operatingMode === 'LIVE_HARDWARE') {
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

  async syncGatewayHistory(): Promise<void> {
    if (this.isSyncingHistory) return;
    this.isSyncingHistory = true;
    try {
      const cfg = getHardwareConfig();
      if (!cfg.gatewayApis?.enabled) return;
      const history = await apertureGatewayClient.fetchHistory(cfg.gatewayApis);
      if (cfg.operatingMode === 'LIVE_HARDWARE' && (history.rfidOk || history.bleOk)) {
        this.processLiveGatewayBatch({
          rfidRecords: history.rfidHistoryRecords.slice(0, 80),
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
      if (rfidOk) {
        db.prepare(`
          UPDATE hardware_devices
          SET ip_address = ?, port = NULL, protocol = 'HTTP_REST', status = 'CONNECTED',
              last_heartbeat_at = ?, data_freshness_sec = 0.5, last_error = NULL,
              packet_count = packet_count + ?, source_mode = 'LIVE_HARDWARE'
          WHERE device_id = 'RDR-PORTAL-01'
        `).run(
          `gateway.apertureventurestudio.com (${rfidSerialno ?? 'UHF'})`,
          nowIso,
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
        db.prepare(`
          UPDATE hardware_devices
          SET ip_address = ?, port = NULL, protocol = 'HTTP_REST', status = 'CONNECTED',
              last_heartbeat_at = ?, data_freshness_sec = 0.5, last_error = NULL,
              packet_count = packet_count + ?, source_mode = 'LIVE_HARDWARE'
          WHERE device_id = 'GW-BLE-01'
        `).run(
          `gateway.apertureventurestudio.com (${bleGmac ?? 'BLE'})`,
          nowIso,
          bleBeacons.length
        );
        db.prepare(`
          UPDATE hardware_devices
          SET status = 'CONNECTED', last_heartbeat_at = ?, data_freshness_sec = 0.5, last_error = NULL,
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
    for (const b of bleBeacons) {
      const prev = beaconByDmac.get(b.dmac);
      if (!prev || (b.hasImu && !prev.hasImu) || (b.hasTemp && !prev.hasTemp)) {
        beaconByDmac.set(b.dmac, b);
      }
    }

    const sensorBeacons = Array.from(beaconByDmac.values()).filter((b) => b.hasImu || b.hasTemp);
    const ksensorImuBeacons = sensorBeacons.filter((b) => b.hasImu);
    const activeSensorPool = ksensorImuBeacons.length > 0 ? ksensorImuBeacons : sensorBeacons;

    // 3. Collect deduplicated live UHF RFID records without mutating seenLiveRfidKeys until DB commit succeeds
    const pendingKeys: string[] = [];
    const newRfidByEpc = new Map<string, LiveRfidRecord[]>();
    for (const r of rfidRecords) {
      const epc = r.epc.toUpperCase();
      const dedupeKey = `${r.serialno}|${epc}|${r.antennaId}|${r.timestamp}`;
      if (this.seenLiveRfidKeys.has(dedupeKey)) continue;
      pendingKeys.push(dedupeKey);
      const list = newRfidByEpc.get(epc) ?? [];
      list.push(r);
      newRfidByEpc.set(epc, list);
    }

    db.exec('BEGIN');
    try {
      // Step A: Ensure parent tote records exist for every newly observed UHF EPC FIRST (before ble_beacons FK inserts)
      const existingLiveTotes = getAllTotes('LIVE_HARDWARE');
      const epcToToteMap = new Map(existingLiveTotes.map((t) => [t.epc.toUpperCase(), t]));

      for (const epc of newRfidByEpc.keys()) {
        let idx = this.liveEpcIndex.get(epc);
        if (!idx) {
          idx = this.liveEpcIndex.size + 1;
          this.liveEpcIndex.set(epc, idx);
        }
        if (!epcToToteMap.has(epc)) {
          const pairedSensor =
            activeSensorPool.length > 0 ? activeSensorPool[(idx - 1) % activeSensorPool.length] : undefined;
          const bleId = pairedSensor?.dmac ?? `BLE-UNPAIRED-${epc.slice(-4)}`;
          const toteId = `LIVE-${String(idx).padStart(2, '0')}-${epc.slice(-4)}`;
          upsertLiveTote({
            toteId,
            epc,
            bleDeviceId: bleId,
            skuSummary: `Live UHF Tag (${epc.slice(-6)})`,
            criticalityWeight: 0.72,
            zoneRole: (pairedSensor?.motionEnergy ?? 0) >= 0.25 ? 'MOVING_CART' : 'STATIONARY_RACK',
            currentLocation: (pairedSensor?.motionEnergy ?? 0) >= 0.25 ? 'PORTAL_TRANSIT' : 'DOCK_STAGING',
            supportsTempHumidity: Boolean(pairedSensor?.hasTemp),
          });
        }
      }

      // Step B: Reload totes and upsert live sensor BLE beacons (creating a parent tote first if not yet paired)
      const allLiveTotesAfterUhf = getAllTotes('LIVE_HARDWARE');
      const toteByBleMap = new Map<string, (typeof allLiveTotesAfterUhf)[number]>();
      const toteByIdMap = new Map<string, (typeof allLiveTotesAfterUhf)[number]>();
      const toteByEpcMap = new Map<string, (typeof allLiveTotesAfterUhf)[number]>();
      for (const t of allLiveTotesAfterUhf) {
        if (!toteByBleMap.has(t.bleDeviceId)) toteByBleMap.set(t.bleDeviceId, t);
        toteByIdMap.set(t.toteId, t);
        toteByEpcMap.set(t.epc.toUpperCase(), t);
      }
      const existingBeaconById = new Map(
        getAllBleBeacons('LIVE_HARDWARE').map((x) => [x.bleDeviceId, x])
      );

      const beaconsToPersist = Array.from(beaconByDmac.values()).filter(
        (b, i) =>
          (b.hasImu || b.hasTemp)
            ? i < 40 || existingBeaconById.has(b.dmac) || toteByBleMap.has(b.dmac)
            : existingBeaconById.has(b.dmac) || toteByBleMap.has(b.dmac)
      );

      for (const b of beaconsToPersist) {
        const existingBeacon = existingBeaconById.get(b.dmac);
        let targetTote =
          toteByBleMap.get(b.dmac) ??
          (existingBeacon ? toteByIdMap.get(existingBeacon.toteId) : undefined) ??
          toteByIdMap.get(`LIVE-TAG-${b.dmac.slice(-4)}`);

        if (!targetTote) {
          const fallbackToteId = `LIVE-TAG-${b.dmac.slice(-4)}`;
          const fallbackEpc = `BLE-${b.dmac}`;
          upsertLiveTote({
            toteId: fallbackToteId,
            epc: fallbackEpc,
            bleDeviceId: b.dmac,
            skuSummary: `Live BLE KSensor (${b.dmac.slice(-4)})`,
            criticalityWeight: 0.65,
            zoneRole: (b.motionEnergy ?? 0) >= 0.25 ? 'MOVING_CART' : 'STATIONARY_RACK',
            currentLocation: (b.motionEnergy ?? 0) >= 0.25 ? 'PORTAL_TRANSIT' : 'DOCK_STAGING',
            supportsTempHumidity: b.hasTemp,
          });
          targetTote = {
            toteId: fallbackToteId,
            componentName: `BLE Sensor Node (${b.dmac.slice(-4)})`,
            barcodeQr: `QR-${fallbackToteId}-${b.dmac.slice(-4)}`,
            epc: fallbackEpc,
            bleDeviceId: b.dmac,
            skuSummary: `Live BLE KSensor (${b.dmac.slice(-4)})`,
            criticalityWeight: 0.65,
            zoneRole: (b.motionEnergy ?? 0) >= 0.25 ? 'MOVING_CART' : 'STATIONARY_RACK',
            currentLocation: (b.motionEnergy ?? 0) >= 0.25 ? 'PORTAL_TRANSIT' : 'DOCK_STAGING',
            tagOrientationDeg: 0,
            supportsTempHumidity: b.hasTemp,
            lastVerifiedCrossingAt: null,
            lastDirection: 'NONE',
            crossingCount: 0,
            strayReadCount: 0,
            reliabilityScore: 0.9,
            readQualityRisk: 'LOW',
            anomalyScore: 0,
            inspectionStatus: 'PENDING',
            handlingStatus: (b.motionEnergy ?? 0) >= 0.25 ? 'IN_TRANSIT' : 'STATIONARY',
            updatedAt: nowIso,
            sourceMode: 'LIVE_HARDWARE',
          };
          toteByBleMap.set(b.dmac, targetTote);
          toteByIdMap.set(fallbackToteId, targetTote);
          toteByEpcMap.set(fallbackEpc, targetTote);
        }

        const parsedTs = Date.parse(b.time);
        const packetIso = Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString() : b.receivedAt;
        const freshnessSec = Number.isFinite(parsedTs)
          ? Math.max(0, Math.min(999, Number(((Date.now() - parsedTs) / 1000).toFixed(1))))
          : 999;
        const bleConnStatus: 'CONNECTED' | 'STALE' | 'DISCONNECTED' =
          freshnessSec > cfg.systemSettings.bleMissingThresholdSec
            ? 'DISCONNECTED'
            : freshnessSec > cfg.systemSettings.bleStaleThresholdSec
              ? 'STALE'
              : 'CONNECTED';

        upsertLiveBleBeacon({
          bleDeviceId: b.dmac,
          epc: targetTote.epc,
          toteId: targetTote.toteId,
          accelX: b.accelX ?? 0,
          accelY: b.accelY ?? 0,
          accelZ: b.accelZ ?? 0,
          motionEnergy: b.hasImu && b.motionEnergy !== null ? b.motionEnergy : 0,
          hasImu: b.hasImu,
          gatewayId: 'GW-BLE-01',
          rssiDbm: b.rssiDbm,
          lastPacketAt: packetIso,
          packetFreshnessSec: freshnessSec,
          connectionStatus: bleConnStatus,
          supportsTempHumidity: b.hasTemp,
          externalTempC: b.tempC,
          externalHumidityPct: b.humidityPct,
          tempBaselineC: b.tempC !== null ? Number(b.tempC.toFixed(1)) : null,
          tempGradientCPerMin: b.hasTemp ? 0.01 : null,
          shockPeakG: b.hasImu && b.magG !== null ? b.magG : 0,
        });
      }

      // Step C: Run GBDT fusion on each new live EPC burst
      const liveBeacons = getAllBleBeacons('LIVE_HARDWARE');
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

        const idx = this.liveEpcIndex.get(epc) ?? 1;
        const explicitBeacon = beaconById.get(tote.bleDeviceId);
        const bleMappingSource: 'REGISTERED' | 'CORRELATED' | 'UNPAIRED' =
          explicitBeacon
            ? tote.skuSummary.startsWith('Live UHF Tag')
              ? 'CORRELATED'
              : 'REGISTERED'
            : 'UNPAIRED';
        const obsList: RfidObservation[] = records
          .filter((r) => r.rssiDbm !== null)
          .map((r, rIdx) => {
            const parsedMs = Date.parse(r.timestamp);
            const parsedIso = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : nowIso;
            return {
              id: `GW-RFID-${Date.now()}-${idx}-${rIdx}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp: parsedIso,
              epc: r.epc,
              toteId: tote.toteId,
              readerId: r.serialno,
              antennaId: r.antennaId,
              rssiDbm: r.rssiDbm as number,
              readCount: r.count ?? 1,
              readFrequencyHz: Number((records.length * 1.5).toFixed(1)),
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

        const recentSameTote = getRecentRfidObservations(12, 'LIVE_HARDWARE').filter((o) => o.epc === epc);
        const windowObs = [...recentSameTote.slice(0, 4).reverse(), ...obsList];

        const pred = classifyFusionEvent({
          tote,
          bleBeacon: explicitBeacon,
          observations: windowObs,
          irEvent: null,
          irAvailable: false,
          gatewayConnected: bleOk,
          config: cfg,
          groundTruthLabel: 'UNKNOWN',
          sourceMode: 'LIVE_HARDWARE',
          bleMappingSource,
          gatewayFetchLatencyMs: measuredGatewayFetchMs,
        });

        for (const o of obsList) {
          o.classification = pred.predictedClass;
          o.isSuspectedStray = pred.predictedClass !== 'GENUINE_CROSSING';
          insertRfidObservation(o);
        }
        insertFusionPrediction(pred);

        // Capture real hardware observation for AI dataset management (missing BLE/IR strictly kept null)
        const sortedTimestamps = obsList.map((o) => o.timestamp).sort();
        const firstSeenAt = sortedTimestamps[0] ?? pred.timestamp;
        const lastSeenAt = sortedTimestamps[sortedTimestamps.length - 1] ?? pred.timestamp;
        const bleAvailableForEvent =
          bleOk &&
          explicitBeacon !== undefined &&
          explicitBeacon.hasImu !== false &&
          explicitBeacon.connectionStatus !== 'MISSING' &&
          explicitBeacon.connectionStatus !== 'DISCONNECTED';
        const deterministicEventId = `LIVE-EVT-${epc.slice(-8)}-${lastSeenAt.replace(/[^0-9A-Za-z]/g, '')}`;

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

        if (pred.disposition === 'REVIEW_REQUIRED' && !params.isHistoryHydration) {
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

      for (const dedupeKey of pendingKeys) {
        this.seenLiveRfidKeys.add(dedupeKey);
        if (this.seenLiveRfidKeys.size > 4000) {
          const first = this.seenLiveRfidKeys.values().next().value;
          if (first) this.seenLiveRfidKeys.delete(first);
        }
      }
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
      const ageSec = lastMs > 0 ? Number(((nowMs - lastMs) / 1000).toFixed(1)) : 999;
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
      const dir: PassageDirection = this.simState.cycleCount % 6 === 0 ? 'OUTBOUND' : 'INBOUND';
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
        id: `IR-${nowMs}-${Math.random().toString(36).slice(2, 5)}`,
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
      SET current_location = ?, last_verified_crossing_at = ?, last_direction = ?,
          crossing_count = crossing_count + ?, reliability_score = ?, read_quality_risk = ?
      WHERE tote_id = ?
    `);

    for (let i = 0; i < totes.length; i++) {
      const tote = totes[i];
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
          id: `RFID-${nowMs}-${i}-${step}-${Math.random().toString(36).slice(2, 5)}`,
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
      const crossingInc = pred.disposition === 'ACCEPTED' ? 1 : 0;
      const riskLevel = rotDeg >= 45 || this.simState.cartSpeedMps > 1.7 ? 'HIGH' : rotDeg >= 20 ? 'MEDIUM' : 'LOW';
      updateToteStmt.run(
        nextLoc,
        crossingInc ? pred.timestamp : tote.lastVerifiedCrossingAt,
        crossingInc ? direction : tote.lastDirection,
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
      this.simState.lastActionLabel = `Moved 6 cart totes through portal (${direction} @ ${this.simState.cartSpeedMps.toFixed(1)} m/s)`;
      logOperatorAction('DEMO_CROSSING', 'CART-6-TOTES', this.simState.lastActionLabel);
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

    // Sample 5-9 stationary rack totes experiencing stray UHF multipath reflections
    const count = internal ? 4 : rackTotes.length;
    for (let i = 0; i < count; i++) {
      const tote = rackTotes[(i + this.simState.cycleCount) % rackTotes.length];
      const beacon = beacons.find((b) => b.toteId === tote.toteId);
      const ant: AntennaId = i % 2 === 0 ? 'ANT-2' : 'ANT-4';

      const obs: RfidObservation = {
        id: `RFID-STR-${nowMs}-${i}-${Math.random().toString(36).slice(2, 5)}`,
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
      this.simState.lastActionLabel = 'Generated stray UHF RFID burst from 9 stationary rack totes (2.5m standoff)';
      logOperatorAction('DEMO_RACK_STRAY', 'RACK-9-TOTES', this.simState.lastActionLabel);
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
    logOperatorAction('DEMO_RESET', 'ALL', 'Reset database and re-seeded 15 totes baseline');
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

  async switchOperatingMode(mode: 'SIMULATION' | 'LIVE_HARDWARE'): Promise<void> {
    const cfg = getHardwareConfig();
    cfg.operatingMode = mode;
    saveHardwareConfig(cfg);

    if (mode === 'LIVE_HARDWARE') {
      this.simState.running = false;
      this.hydrateLiveIndexFromDb();
      db.prepare(`
        UPDATE hardware_devices
        SET status = 'DISCONNECTED', data_freshness_sec = NULL, last_error = 'Polling live Aperture Gateway APIs...',
            source_mode = 'LIVE_HARDWARE'
        WHERE device_id != 'EDGE-PC-01'
      `).run();
      logSystemEvent('INFO', 'ModeSwitch', 'Switched to LIVE mode — syncing Aperture Gateway UHF RFID + BLE APIs');
      await this.syncGatewayAll(true);
    } else {
      this.simState.running = true;
      const simPredCount = (
        db.prepare("SELECT COUNT(*) as c FROM fusion_predictions WHERE source_mode = 'SIMULATED'").get() as {
          c: number;
        }
      ).c;
      if (simPredCount === 0) {
        this.bootstrapRealisticHistory();
      } else {
        this.updateSimulatedBleHeartbeat();
      }
      logSystemEvent('INFO', 'ModeSwitch', 'Switched to DEMO mode');
    }

    logOperatorAction('SWITCH_MODE', mode, `Operating mode switched to ${mode}`);
    this.emitSnapshot();
  }

  // Real hardware telemetry ingestion handlers (LIVE_HARDWARE mode)
  ingestLiveRfid(obs: Omit<RfidObservation, 'id' | 'classification' | 'isSuspectedStray' | 'sourceMode' | 'toteId' | 'antennaProgression'>): {
    ok: boolean;
    error?: string;
    predictionId?: string;
  } {
    const cfg = getHardwareConfig();
    const totes = getAllTotes('LIVE_HARDWARE');
    const tote = totes.find((t) => t.epc.toUpperCase() === obs.epc.toUpperCase());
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
      id: `LIVE-RFID-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      toteId: tote.toteId,
      antennaProgression: `${obs.antennaId} (Live Packet)`,
      classification: 'UNCERTAIN',
      isSuspectedStray: false,
      sourceMode: 'LIVE_HARDWARE',
    };

    const recentSameTote = getRecentRfidObservations(20, 'LIVE_HARDWARE').filter(
      (r) => r.toteId === tote.toteId && Date.now() - Date.parse(r.timestamp) < 4000
    );
    const windowObs = [...recentSameTote.slice(0, 4), record];

    const recentIr = getRecentIrEvents(5, 'LIVE_HARDWARE').find((ev) => Date.now() - Date.parse(ev.timestamp) < 5000) ?? null;
    const beacon = getAllBleBeacons('LIVE_HARDWARE').find((b) => b.toteId === tote.toteId);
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
    const beacon = beacons.find((b) => b.bleDeviceId === pkt.bleDeviceId);
    if (!beacon) {
      return { ok: false, error: `Unknown BLE device ID ${pkt.bleDeviceId}` };
    }

    const nowIso = new Date().toISOString();
    const mag = Math.sqrt(pkt.accelX ** 2 + pkt.accelY ** 2 + pkt.accelZ ** 2);
    const motionEnergy = Number(Math.abs(mag - 1.0).toFixed(3));

    db.prepare(`
      UPDATE ble_beacons
      SET accel_x = ?, accel_y = ?, accel_z = ?, motion_energy = ?, gateway_id = ?,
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
      pkt.bleDeviceId
    );

    db.prepare(`
      UPDATE hardware_devices
      SET status = 'CONNECTED', last_heartbeat_at = ?, data_freshness_sec = 0.1, last_error = NULL,
          packet_count = packet_count + 1, source_mode = 'LIVE_HARDWARE'
      WHERE device_id = ?
    `).run(nowIso, pkt.gatewayId);

    const cfg = getHardwareConfig();
    const anomalies = evaluateTempAndShockAnomalies({
      bleBeacons: getAllBleBeacons('LIVE_HARDWARE').filter((b) => b.bleDeviceId === pkt.bleDeviceId),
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
    const decisionActivity = getDecisionActivity(activeSource, startOfDay, generatedAt);

    const totes = getAllTotes(activeSource);
    const bleBeacons = getAllBleBeacons(activeSource);
    const rfidObservations = getRecentRfidObservations(140, activeSource);
    const irEvents = getRecentIrEvents(50, activeSource);
    const predictions = getRecentPredictions(160, activeSource);
    const anomalies = getRecentAnomalies(50, activeSource);
    const exceptions = getExceptions(80, activeSource);
    const inspections = getInspections(120, activeSource);
    const hardwareDevices = getHardwareDevices();
    const operatorActions = getOperatorActions(40);
    const systemLogs = getSystemLogs(50);

    const totalRfidReads = (
      db
        .prepare('SELECT COALESCE(SUM(read_count), 0) as s FROM rfid_observations WHERE source_mode = ?')
        .get(activeSource) as { s: number }
    ).s;
    const verifiedPortalCrossings = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM fusion_predictions WHERE source_mode = ? AND predicted_class = 'GENUINE_CROSSING' AND disposition = 'ACCEPTED'"
        )
        .get(activeSource) as {
        c: number;
      }
    ).c;
    const rejectedRfidEvents = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM fusion_predictions WHERE source_mode = ? AND predicted_class = 'STATIONARY_STRAY'"
        )
        .get(activeSource) as { c: number }
    ).c;
    const suspectedFalseReads = (
      db
        .prepare('SELECT COUNT(*) as c FROM rfid_observations WHERE source_mode = ? AND is_suspected_stray = 1')
        .get(activeSource) as { c: number }
    ).c;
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

    const readQualityForecasts = buildReadQualityForecasts({
      totes,
      observations: rfidObservations,
      cartSpeedMps: this.simState.cartSpeedMps,
    });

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

    const antennaDistribution: DashboardSnapshot['antennaDistribution'] = (['ANT-1', 'ANT-2', 'ANT-3', 'ANT-4'] as AntennaId[]).map(
      (ant) => {
        const antObs = rfidObservations.filter((o) => o.antennaId === ant);
        const movingReads = antObs.filter((o) => !o.isSuspectedStray).reduce((s, o) => s + o.readCount, 0);
        const stationaryStrayReads = antObs.filter((o) => o.isSuspectedStray).reduce((s, o) => s + o.readCount, 0);
        const avgRssi =
          antObs.length > 0 ? Number((antObs.reduce((s, o) => s + o.rssiDbm, 0) / antObs.length).toFixed(1)) : null;
        return {
          antennaId: ant,
          label: antLabels[ant],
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
        if (config.operatingMode === 'LIVE_HARDWARE' && (systemStatus === 'OFFLINE' || systemStatus === 'DEGRADED')) {
          measuredValue = systemStatus === 'OFFLINE' ? 2 : 1;
          title = `Live Gateway ${systemStatus}`;
          message = `Hardware connectivity is ${systemStatus} (RFID: ${liveGateway.rfidServiceStatus}, BLE: ${liveGateway.bleServiceStatus}).`;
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
          id: `NOTIF-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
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
        totalRegisteredTotes: totes.length,
        movingTotes: totes.filter((t) => t.zoneRole === 'MOVING_CART').length,
        stationaryTotes: totes.filter((t) => t.zoneRole === 'STATIONARY_RACK').length,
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
      inventoryChanges: getInventoryChanges(activeSource, generatedAt),
      bleBeacons,
      rfidObservations,
      irEvents,
      predictions,
      decisionActivity,
      readQualityForecasts,
      anomalies,
      exceptions,
      inspections,
      hardwareDevices,
      hardwareConfig: config,
      simulationState: { ...this.simState },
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
