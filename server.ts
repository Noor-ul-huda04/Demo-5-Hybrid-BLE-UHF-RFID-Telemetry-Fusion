import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { getActiveModelInfo } from './server/ai/gbdtFusionEngine.ts';
import { analyzeCapturedComponentImage } from './server/ai/visionInspector.ts';
import { ApertureGatewayClient, apertureGatewayClient } from './server/hardware/gatewayClient.ts';
import { gatewayObservedBleIds, gatewayObservedEpcs, gatewayRfidDetections, registeredPackagesByEpc, visibleToteId } from './src/lib/liveRfid.ts';
import {
  createComponentRecord,
  assignPackageToTote,
  updateComponentRecord,
  db,
  getAllBleBeacons,
  getAllTotes,
  getExceptions,
  getHardwareConfig,
  getInspections,
  getNotificationRules,
  getRecentAnomalies,
  getRecentIrEvents,
  getRecentPredictions,
  getRecentRfidObservations,
  initSchema,
  insertInspectionRecord,
  logOperatorAction,
  logSystemEvent,
  saveHardwareConfig,
  updateNotificationRule,
} from './server/db.ts';
import { bleAdapter, irAdapter, probeLiveHardwareDevices, rfidAdapter } from './server/hardware/adapters.ts';
import {
  assignGroundTruthLabel,
  authenticateBearerToken,
  computeDriftAndOverrideSummary,
  createLocalOperatorSession,
  exportObservationsToCsv,
  generateWeeklyModelCard,
  getLabelAuditHistory,
  getTrainingOverview,
  hasLocalOperatorsConfigured,
  importDatasetCsv,
  initTrainingSchema,
  listMlOperators,
  prepareLeakageFreeDataset,
  querySensorObservations,
  recordSensorObservation,
  revokeLocalSession,
  updateMlOperatorRole,
  VALID_GROUND_TRUTH_LABELS,
} from './server/ml/trainingDb.ts';
import {
  approveAndDeployModel,
  ensureBackendModelTrainedAndDeployed,
  executeModelTrainingPipeline,
  retrainAndDeployActiveModel,
  revertToBaselineEngine,
} from './server/ml/trainingService.ts';
import { telemetryEngine } from './server/simulation/engine.ts';
import type {
  GatewayId,
  GroundTruthClassLabel,
  HardwareConfig,
  InspectionResultStatus,
  MlAuthSessionInfo,
  MlOperatorRole,
  PassageDirection,
  ToteRecord,
  TotePackage,
} from './src/types/telemetry.ts';

const PORT = Number(process.env.PORT) || 3000;
const toteLocations: ToteRecord['currentLocation'][] = ['PORTAL_TRANSIT', 'DOCK_STAGING', 'AISLE_OUTBOUND', 'STEEL_RACK_2_5M'];

function readTotePackages(value: unknown, epc: string, componentName: string): TotePackage[] {
  const inputs: unknown = value ?? [{ epc, name: componentName }];
  if (!Array.isArray(inputs) || inputs.length === 0) throw new Error('Add at least one package to the tote.');
  const packages = inputs.map((item: unknown) => {
    const pkg = item as Partial<TotePackage> | null;
    const epc = typeof pkg?.epc === 'string' ? pkg.epc.trim().toUpperCase() : '';
    const name = typeof pkg?.name === 'string' ? pkg.name.trim() : '';
    if (!epc || !name) throw new Error('Enter a name and RFID EPC for each package.');
    return { epc, name };
  });
  if (new Set(packages.map((pkg) => pkg.epc)).size !== packages.length) {
    throw new Error('Each package must have a different RFID EPC.');
  }
  return packages;
}

async function requireAuthSession(
  req: express.Request,
  res: express.Response,
  requiredCapability?: 'canLabel' | 'canManage' | 'canTrain' | 'canDeploy'
): Promise<MlAuthSessionInfo | null> {
  const session = await authenticateBearerToken(req.headers.authorization);
  if (!session.authenticated) {
    res.status(401).json({ error: 'Authentication required. Sign in to perform this action.' });
    return null;
  }
  if (requiredCapability && !session[requiredCapability]) {
    res.status(403).json({
      error: `Insufficient permissions for role ${session.role} (${requiredCapability} required).`,
    });
    return null;
  }
  return session;
}

async function requireIngestAccess(req: express.Request, res: express.Response): Promise<boolean> {
  const expectedKey = process.env.INGEST_API_KEY?.trim() || '';
  const providedKey = typeof req.headers['x-ingest-key'] === 'string' ? req.headers['x-ingest-key'].trim() : '';
  if (expectedKey && providedKey) {
    const a = crypto.createHash('sha256').update(expectedKey).digest();
    const b = crypto.createHash('sha256').update(providedKey).digest();
    if (crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  const session = await authenticateBearerToken(req.headers.authorization);
  if (session.authenticated && session.canLabel) {
    return true;
  }
  res.status(401).json({
    error: 'Unauthorized ingest request. Provide valid x-ingest-key header or signed-in Bearer token.',
  });
  return false;
}

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const escape = (val: unknown) => {
    const str = val === null || val === undefined ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => escape(r[h])).join(','))].join('\n');
}

export function createWarehouseApi(
  broadcastSnapshot: (snapshot: ReturnType<typeof telemetryEngine.getSnapshot>) => void = () => {},
) {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  // Health & snapshot
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storage: 'sqlite',
      modelVersion: getActiveModelInfo().modelVersion,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/snapshot', async (req, res, next) => {
    try {
      const requestedMode =
        req.query.mode === 'LIVE_HARDWARE' || req.query.mode === 'SIMULATION' ? req.query.mode : undefined;
      await telemetryEngine.refreshForSnapshotRequest(requestedMode);
      res.json(telemetryEngine.getSnapshot());
    } catch (error) {
      next(error);
    }
  });

  // Operating mode switch (Operator+)
  app.post('/api/mode', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canLabel');
    if (!session) return;
    const mode = req.body?.operatingMode;
    if (mode !== 'SIMULATION' && mode !== 'LIVE_HARDWARE') {
      res.status(400).json({ error: 'operatingMode must be SIMULATION or LIVE_HARDWARE' });
      return;
    }
    telemetryEngine.switchOperatingMode(mode, session.operatorName ?? session.operatorId ?? 'Operator');
    const snapshot = telemetryEngine.getSnapshot();
    res.json({ ok: true, snapshot });
    broadcastSnapshot(snapshot);
  });

  // Demo simulation controls (Operator+)
  app.post('/api/demo/action', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canLabel');
    if (!session) return;
    const { action, direction, speedMps, toteId, angleDeg, gatewayId, enabled, deltaC, peakG } = req.body ?? {};
    const cfg = getHardwareConfig();
    if (cfg.operatingMode !== 'SIMULATION') {
      res.status(409).json({
        error: 'Simulation actions require SIMULATION mode. Switch operating mode back to Simulation first.',
      });
      return;
    }

    switch (action) {
      case 'start':
        telemetryEngine.setSimulationRunning(true);
        break;
      case 'stop':
        telemetryEngine.setSimulationRunning(false);
        break;
      case 'reset':
        telemetryEngine.resetDemo();
        break;
      case 'move_cart':
        telemetryEngine.triggerPortalCrossingWave((direction as PassageDirection) ?? 'INBOUND', false);
        break;
      case 'rack_burst':
        telemetryEngine.triggerStationaryRackBurst(false);
        break;
      case 'set_speed':
        telemetryEngine.setCartSpeed(Number(speedMps ?? 1.15));
        break;
      case 'rotate_tag':
        telemetryEngine.rotateToteTag(String(toteId ?? 'TOTE-01'), Number(angleDeg ?? 45));
        break;
      case 'toggle_gateway':
        telemetryEngine.toggleGatewayConnection((gatewayId as GatewayId) ?? 'GW-BLE-01', Boolean(enabled));
        break;
      case 'toggle_missing_ble':
        telemetryEngine.toggleMissingBle(String(toteId ?? 'TOTE-02'), Boolean(enabled));
        break;
      case 'toggle_ir':
        telemetryEngine.toggleIrSensors(Boolean(enabled));
        break;
      case 'temp_excursion':
        telemetryEngine.injectTemperatureExcursion(String(toteId ?? 'TOTE-03'), Number(deltaC ?? 6.4));
        break;
      case 'shock_event':
        telemetryEngine.injectShockEvent(String(toteId ?? 'TOTE-04'), Number(peakG ?? 3.45));
        break;
      default:
        res.status(400).json({ error: `Unknown demo action: ${String(action)}` });
        return;
    }

    res.json({ ok: true, snapshot: telemetryEngine.getSnapshot() });
  });

  // Live Aperture Gateway APIs (UHF RFID & BLE latest + history)
  app.get('/api/gateway/live', (_req, res) => {
    res.json(telemetryEngine.getSnapshot().liveGateway);
  });

  app.post('/api/gateway/refresh', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canLabel');
    if (!session) return;
    await telemetryEngine.syncGatewayAll(false);
    res.json({ ok: true, snapshot: telemetryEngine.getSnapshot() });
  });

  app.post('/api/gateway/test', async (req, res, next) => {
    const session = await requireAuthSession(req, res, 'canDeploy');
    if (!session) return;
    const config = getHardwareConfig();
    if (config.operatingMode !== 'LIVE_HARDWARE' || !config.gatewayApis.enabled) {
      res.status(409).json({ error: 'Switch to Live mode and enable the gateway before testing.' });
      return;
    }

    try {
      const gateway = new ApertureGatewayClient();
      await gateway.fetchLatest(config.gatewayApis);
      const feeds = gateway.getState().endpoints
        .filter(({ key }) => key === 'rfid_latest' || key === 'ble_latest')
        .map(({ key, serviceStatus, receivedAt }) => ({ key, serviceStatus, receivedAt }));
      res.json({ checkedAt: new Date().toISOString(), feeds });
    } catch (error) {
      next(error);
    }
  });

  // Hardware configuration & probe (Admin)
  app.put('/api/hardware/config', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canDeploy');
    if (!session) return;
    const incoming = req.body as Partial<HardwareConfig>;
    const current = getHardwareConfig();
    const warehouseName = incoming.warehouseName;
    if (warehouseName !== undefined && (typeof warehouseName !== 'string' || !warehouseName.trim() || warehouseName.trim().length > 100)) {
      res.status(400).json({ error: 'Warehouse name must contain between 1 and 100 characters.' });
      return;
    }
    const numOr = (val: unknown, fallback: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    const nextApis = { ...current.gatewayApis, ...(incoming.gatewayApis ?? {}) };
    nextApis.enabled = typeof nextApis.enabled === 'boolean' ? nextApis.enabled : current.gatewayApis.enabled;
    const urlFields: Array<[keyof Pick<typeof nextApis, 'rfidLatestUrl' | 'rfidHistoryUrl' | 'bleLatestUrl' | 'bleHistoryUrl'>, string]> = [
      ['rfidLatestUrl', 'RFID latest URL'],
      ['rfidHistoryUrl', 'RFID history URL'],
      ['bleLatestUrl', 'BLE latest URL'],
      ['bleHistoryUrl', 'BLE history URL'],
    ];
    for (const [field, label] of urlFields) {
      const rawUrl = nextApis[field];
      if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
        res.status(400).json({ error: `${label} is required.` });
        return;
      }
      const trimmed = rawUrl.trim();
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          res.status(400).json({ error: `${label} must start with http:// or https://.` });
          return;
        }
      } catch {
        res.status(400).json({ error: `${label} must be a valid URL.` });
        return;
      }
      nextApis[field] = trimmed;
    }
    nextApis.pollIntervalMs = numOr(nextApis.pollIntervalMs, current.gatewayApis.pollIntervalMs, 2000, 60000);
    nextApis.historyPollIntervalMs = numOr(
      nextApis.historyPollIntervalMs,
      current.gatewayApis.historyPollIntervalMs,
      5000,
      300000
    );
    const nextSys = { ...current.systemSettings, ...(incoming.systemSettings ?? {}) };
    nextSys.confidenceAcceptThreshold = numOr(
      nextSys.confidenceAcceptThreshold,
      current.systemSettings.confidenceAcceptThreshold,
      0.5,
      0.99
    );
    nextSys.confidenceRejectThreshold = numOr(
      nextSys.confidenceRejectThreshold,
      current.systemSettings.confidenceRejectThreshold,
      0.5,
      0.99
    );
    nextSys.bleStaleThresholdSec = numOr(
      nextSys.bleStaleThresholdSec,
      current.systemSettings.bleStaleThresholdSec,
      1,
      120
    );
    nextSys.bleMissingThresholdSec = numOr(
      nextSys.bleMissingThresholdSec,
      current.systemSettings.bleMissingThresholdSec,
      2,
      300
    );
    nextSys.shockThresholdG = numOr(nextSys.shockThresholdG, current.systemSettings.shockThresholdG, 1.1, 16);
    nextSys.tempDeviationThresholdC = numOr(
      nextSys.tempDeviationThresholdC,
      current.systemSettings.tempDeviationThresholdC,
      0.5,
      50
    );
    const warningLimit = nextSys.temperatureWarningLimitC;
    nextSys.temperatureWarningLimitC = warningLimit == null ? null
      : typeof warningLimit === 'number' && Number.isFinite(warningLimit)
        ? Math.min(100, Math.max(-80, warningLimit))
        : current.systemSettings.temperatureWarningLimitC ?? null;
    nextSys.rfNoiseFloorDbm = numOr(nextSys.rfNoiseFloorDbm, current.systemSettings.rfNoiseFloorDbm, -110, -30);

    const updated: HardwareConfig = {
      warehouseName: warehouseName?.trim() ?? current.warehouseName,
      operatingMode: incoming.operatingMode ?? current.operatingMode,
      rfidReader: { ...current.rfidReader, ...(incoming.rfidReader ?? {}) },
      bleGateways: incoming.bleGateways ?? current.bleGateways,
      irSensors: { ...current.irSensors, ...(incoming.irSensors ?? {}) },
      gatewayApis: nextApis,
      systemSettings: nextSys,
    };
    saveHardwareConfig(updated);
    logOperatorAction(
      'UPDATE_CONFIG',
      'HARDWARE_SETTINGS',
      'Saved hardware adapter & threshold configuration',
      session.operatorName ?? 'Admin'
    );
    if (updated.operatingMode === 'LIVE_HARDWARE' && updated.gatewayApis.enabled) {
      await telemetryEngine.syncGatewayAll(false);
    }
    const snapshot = telemetryEngine.getSnapshot();
    broadcastSnapshot(snapshot);
    res.json({ ok: true, config: updated, snapshot });
  });

  app.post('/api/hardware/probe', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canDeploy');
    if (!session) return;
    const devices = await probeLiveHardwareDevices();
    await telemetryEngine.syncGatewayAll(false);
    broadcastSnapshot(telemetryEngine.getSnapshot());
    res.json({ ok: true, devices, snapshot: telemetryEngine.getSnapshot() });
  });

  // Live hardware ingestion endpoints (requires x-ingest-key OR authenticated Operator+ Bearer token)
  app.post('/api/ingest/rfid', async (req, res) => {
    if (!(await requireIngestAccess(req, res))) return;
    const cfg = getHardwareConfig();
    const validation = rfidAdapter.validateIncomingPayload(req.body ?? {}, cfg.rfidReader);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({ error: validation.error });
      return;
    }
    const result = telemetryEngine.ingestLiveRfid(validation.normalized);
    if (!result.ok) {
      res.status(422).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/ingest/ble', async (req, res) => {
    if (!(await requireIngestAccess(req, res))) return;
    const validation = bleAdapter.validateIncomingPayload(req.body ?? {});
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({ error: validation.error });
      return;
    }
    const result = telemetryEngine.ingestLiveBle(validation.normalized);
    if (!result.ok) {
      res.status(422).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/ingest/ir', async (req, res) => {
    if (!(await requireIngestAccess(req, res))) return;
    const validation = irAdapter.validateIncomingPayload(req.body ?? {});
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({ error: validation.error });
      return;
    }
    res.json(telemetryEngine.ingestLiveIr(validation.normalized));
  });

  // Exception, anomaly & notification resolution (Operator+)
  app.post('/api/exceptions/:id/resolve', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canLabel');
    if (!session) return;
    const { action } = req.body ?? {};
    if (!['VERIFIED_CROSSING', 'CONFIRMED_STRAY', 'RESCAN_DISPATCHED'].includes(action)) {
      res.status(400).json({ error: 'Invalid exception resolution action' });
      return;
    }
    telemetryEngine.resolveException(
      req.params.id,
      action,
      session.operatorName || session.email || session.operatorId || 'Operator'
    );
    res.json({ ok: true, snapshot: telemetryEngine.getSnapshot() });
  });

  app.post('/api/anomalies/:id/ack', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canLabel');
    if (!session) return;
    const snapshot = telemetryEngine.acknowledgeAnomaly(
      req.params.id,
      session.operatorName || session.email || session.operatorId || 'Operator'
    );
    if (!snapshot) {
      res.status(404).json({ error: 'This alert is no longer available.' });
      return;
    }
    res.json({ ok: true, snapshot });
  });

  app.get('/api/notifications/rules', (_req, res) => {
    res.json({ rules: getNotificationRules() });
  });

  app.put('/api/notifications/rules', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canDeploy');
    if (!session) return;
    const body = req.body ?? {};
    const ruleId = String(body.ruleId ?? '').trim();
    const severity = ['MEDIUM', 'HIGH', 'CRITICAL'].includes(body.severity) ? body.severity : 'HIGH';
    const thresholdValue = Number(body.thresholdValue);
    const windowMinutes = Number(body.windowMinutes ?? 15);
    if (!ruleId || !Number.isFinite(thresholdValue) || !Number.isFinite(windowMinutes)) {
      res.status(400).json({ error: 'ruleId, numeric thresholdValue, and windowMinutes are required.' });
      return;
    }
    try {
      const rules = updateNotificationRule({
        ruleId,
        enabled: Boolean(body.enabled),
        thresholdValue,
        windowMinutes,
        severity,
      });
      logOperatorAction(
        'UPDATE_NOTIFICATION_RULE',
        ruleId,
        `Updated alert trigger threshold=${thresholdValue}, enabled=${Boolean(body.enabled)}`,
        session.operatorName ?? 'Admin'
      );
      const snapshot = telemetryEngine.getSnapshot();
      broadcastSnapshot(snapshot);
      res.json({ ok: true, rules, snapshot });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Notification rule not found' });
    }
  });

  app.post('/api/notifications/:id/ack', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canLabel');
    if (!session) return;
    const snapshot = telemetryEngine.acknowledgeNotification(
      req.params.id,
      session.operatorName || session.email || session.operatorId || 'Operator'
    );
    if (!snapshot) {
      res.status(404).json({ error: 'This alert is no longer available.' });
      return;
    }
    res.json({ ok: true, snapshot });
  });

  app.post('/api/components/assign-detected', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canLabel');
    if (!session) return;
    try {
      const { epc, toteId, name, fromToteId, sourceMode = 'LIVE_HARDWARE' } = req.body ?? {};
      if (typeof epc !== 'string' || !epc.trim() || typeof toteId !== 'string' || !toteId.trim() || typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'Select a package EPC and destination tote, and enter a package name.' });
        return;
      }
      if (sourceMode !== 'LIVE_HARDWARE' && sourceMode !== 'SIMULATED') {
        res.status(400).json({ error: 'Select a valid inventory mode.' });
        return;
      }
      const gateway = sourceMode === 'LIVE_HARDWARE' ? apertureGatewayClient.getState() : undefined;
      const assignedToteId = assignPackageToTote(sourceMode, {
        epc, toteId, name, fromToteId: typeof fromToteId === 'string' ? fromToteId.trim() : undefined,
      }, gateway, session.operatorName ?? undefined);
      const snapshot = telemetryEngine.getSnapshot();
      broadcastSnapshot(snapshot);
      res.json({ ok: true, assignedToteId, snapshot });
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : 'Could not assign detected packages.' });
    }
  });

  // Register a new aerospace component into SQLite (Operator+)
  app.post('/api/components', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canLabel');
    if (!session) return;
    const body = req.body ?? {};
    const componentId = String(body.componentId ?? '').trim();
    const componentName = String(body.componentName ?? '').trim();
    const epc = String(body.epc ?? '').trim().toUpperCase();
    const barcodeQr = String(body.barcodeQr ?? '').trim() || `QR-${componentId}`;
    const activeSource = getHardwareConfig().operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
    if (body.sourceMode && body.sourceMode !== activeSource) {
      res.status(409).json({ error: 'The data mode changed. Reopen the tote form.' });
      return;
    }
    const enteredBleId = String(body.bleDeviceId ?? '').trim();
    const bleDeviceId = activeSource === 'LIVE_HARDWARE'
      ? enteredBleId.toUpperCase()
      : enteredBleId || `BLE-${componentId}`;
    const location: ToteRecord['currentLocation'] = toteLocations.includes(body.location)
      ? body.location
      : 'DOCK_STAGING';

    if (!componentId || !componentName || (activeSource === 'SIMULATED' && !epc && body.packages === undefined) ||
        (activeSource === 'LIVE_HARDWARE' && !toteLocations.includes(body.location))) {
      res.status(400).json({ error: activeSource === 'LIVE_HARDWARE'
        ? 'Enter a tote ID, product name, and location.'
        : 'Enter a tote ID, product name, and RFID EPC.' });
      return;
    }

    try {
      if (activeSource === 'LIVE_HARDWARE' || body.packages !== undefined) {
        if (!bleDeviceId) throw new Error('Select the BLE ID attached to the tote.');
        const packages = readTotePackages(body.packages, epc, componentName);
        const gateway = activeSource === 'LIVE_HARDWARE' ? apertureGatewayClient.getState() : undefined;
        const demoMove = body.demoMove;
        if (demoMove !== undefined && (typeof demoMove?.epc !== 'string' || typeof demoMove?.fromToteId !== 'string' || activeSource !== 'SIMULATED')) {
          throw new Error('Select an existing demo package before moving it.');
        }
        updateComponentRecord(null, {
          assignedToteId: componentId, componentName, epc: packages[0].epc, bleDeviceId, location,
          sourceMode: activeSource, packages,
        }, gateway ? { epcs: gatewayObservedEpcs(gateway), bleIds: gatewayObservedBleIds(gateway) } : undefined,
        demoMove ? { epc: demoMove.epc.trim().toUpperCase(), fromToteId: demoMove.fromToteId.trim() } : undefined);
      } else createComponentRecord({
        componentId,
        componentName,
        epc,
        barcodeQr,
        bleDeviceId,
        location,
        sourceMode: activeSource,
      });
      logOperatorAction(
        'ADD_COMPONENT',
        componentId,
        `Registered tote ${componentId}`,
        session.operatorName ?? 'Operator'
      );
      const snapshot = telemetryEngine.getSnapshot();
      broadcastSnapshot(snapshot);
      res.json({ ok: true, snapshot });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create component';
      res.status(409).json({ error: msg.includes('UNIQUE') ? 'Component ID or RFID EPC already exists.' : msg });
    }
  });

  app.put('/api/components/:id', async (req, res, next) => {
    try {
      const session = await requireAuthSession(req, res, 'canLabel');
      if (!session) return;
      const activeSource = getHardwareConfig().operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
      const body = req.body ?? {};
      if (body.sourceMode !== activeSource) {
        res.status(409).json({ error: 'The data mode changed. Reopen the tote before saving.' });
        return;
      }
      const assignedToteId = typeof body.assignedToteId === 'string' ? body.assignedToteId.trim() : '';
      const componentName = typeof body.componentName === 'string' ? body.componentName.trim() : '';
      const epc = typeof body.epc === 'string' ? body.epc.trim().toUpperCase() : '';
      const enteredBleId = typeof body.bleDeviceId === 'string' ? body.bleDeviceId.trim() : '';
      if (!assignedToteId || !componentName || (activeSource === 'SIMULATED' && !epc && body.packages === undefined) || !toteLocations.includes(body.location)) {
        res.status(400).json({ error: activeSource === 'LIVE_HARDWARE'
          ? 'Enter a tote ID, product name, and location.'
          : 'Enter a tote ID, product name, RFID EPC, and location.' });
        return;
      }
      try {
        const packages = activeSource === 'LIVE_HARDWARE' || body.packages !== undefined
          ? readTotePackages(body.packages, epc, componentName)
          : undefined;
        if (activeSource === 'LIVE_HARDWARE' && !enteredBleId) throw new Error('Select the BLE ID attached to the tote.');
        const gateway = activeSource === 'LIVE_HARDWARE' ? apertureGatewayClient.getState() : undefined;
        if (!updateComponentRecord(req.params.id, {
          assignedToteId, componentName, epc: packages?.[0].epc ?? epc, packages,
          bleDeviceId: activeSource === 'LIVE_HARDWARE' ? enteredBleId.toUpperCase() : enteredBleId,
          location: body.location,
          sourceMode: activeSource,
        }, gateway ? { epcs: gatewayObservedEpcs(gateway), bleIds: gatewayObservedBleIds(gateway) } : undefined)) {
          res.status(404).json({ error: 'The tote was not found in this mode.' });
          return;
        }
      } catch (error) {
        res.status(409).json({ error: error instanceof Error ? error.message : 'Could not save the tote.' });
        return;
      }
      logOperatorAction('UPDATE_COMPONENT', req.params.id, `Updated tote ${assignedToteId}`, session.operatorName ?? 'Operator');
      const snapshot = telemetryEngine.getSnapshot();
      broadcastSnapshot(snapshot);
      res.json({ ok: true, snapshot });
    } catch (error) {
      next(error);
    }
  });

  // Record or analyze an AI inspection event
  app.get('/api/inspections', (_req, res) => {
    const activeSource = getHardwareConfig().operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
    res.json({ inspections: getInspections(120, activeSource) });
  });

  app.post('/api/inspections', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canLabel');
    if (!session) return;
    const body = req.body ?? {};
    const componentId = String(body.componentId ?? '').trim();
    const runAiVision = Boolean(body.runAiVision);
    const imageDataUrl = typeof body.imageDataUrl === 'string' && body.imageDataUrl.startsWith('data:image/')
      ? body.imageDataUrl
      : null;
    const notes = String(body.notes ?? '').trim();
    const relatedHandlingEventId = body.relatedHandlingEventId ? String(body.relatedHandlingEventId) : null;

    if (!componentId) {
      res.status(400).json({ error: 'Select a registered component before recording an inspection.' });
      return;
    }

    const activeSource = getHardwareConfig().operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
    const comp = getAllTotes(activeSource).find((t) => t.toteId === componentId);
    if (!comp) {
      res.status(404).json({ error: `Component ${componentId} was not found in active mode.` });
      return;
    }

    let aiResult: InspectionResultStatus =
      body.manualResult === 'PASS' || body.manualResult === 'FLAGGED' || body.manualResult === 'REVIEW_REQUIRED'
        ? body.manualResult
        : 'REVIEW_REQUIRED';
    let confidence: number | null = null;
    let anomalyIndicators: string[] = [];
    let evidenceSummary = notes || 'Manual QC inspection logged';
    let evidenceType: 'USB_CAMERA' | 'SENSOR_FUSION' | 'MANUAL_QC' = imageDataUrl ? 'USB_CAMERA' : 'MANUAL_QC';

    if (runAiVision) {
      if (!imageDataUrl) {
        res.status(400).json({ error: 'Capture an image from a connected USB camera before running AI vision analysis.' });
        return;
      }
      try {
        const vision = await analyzeCapturedComponentImage({
          imageDataUrl,
          componentId: comp.toteId,
          componentName: comp.componentName,
        });
        aiResult = vision.aiResult;
        confidence = vision.confidence;
        anomalyIndicators = vision.anomalyIndicators;
        evidenceSummary = vision.summary;
        evidenceType = 'USB_CAMERA';
      } catch (err) {
        res.status(503).json({
          error: err instanceof Error ? err.message : 'AI Vision analysis failed.',
        });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    insertInspectionRecord({
      id: `INSP-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      componentId: comp.toteId,
      componentName: comp.componentName,
      rfidEpc: comp.epc,
      timestamp: nowIso,
      aiResult,
      inspectionStatus:
        aiResult === 'PASS' ? 'COMPLETED' : aiResult === 'FLAGGED' ? 'FLAGGED' : 'PENDING_REVIEW',
      confidence,
      anomalyIndicators,
      relatedHandlingEventId,
      evidenceSummary,
      evidenceType,
      imageDataUrl,
      notes,
      sourceMode: activeSource,
    });

    logOperatorAction('RECORD_INSPECTION', comp.toteId, `Inspection logged: ${aiResult} (${evidenceType})`);
    const snapshot = telemetryEngine.getSnapshot();
    broadcastSnapshot(snapshot);
    res.json({ ok: true, snapshot });
  });

  // CSV & JSON Exports (Manager or Admin required)
  app.get('/api/export', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canManage');
    if (!session) return;
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const dataset = String(req.query.dataset ?? 'predictions');
    const fromMs = typeof req.query.from === 'string' && req.query.from ? Date.parse(req.query.from) : NaN;
    const toMs = typeof req.query.to === 'string' && req.query.to ? Date.parse(req.query.to) : NaN;
    const exportedAt = new Date().toISOString();

    const inRange = (ts: string | undefined | null) => {
      if (!ts) return true;
      const ms = Date.parse(ts);
      if (!Number.isFinite(ms)) return true;
      if (Number.isFinite(fromMs) && ms < fromMs) return false;
      if (Number.isFinite(toMs) && ms > toMs) return false;
      return true;
    };

    const snap = telemetryEngine.getSnapshot();
    const activeSource = snap.operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
    let rows: Array<Record<string, unknown>> = [];
    const activeModelVer = getActiveModelInfo().modelVersion;
    if (dataset === 'rfid_history') {
      rows = snap.liveGateway.rfidHistory.batches
        .flatMap((b) =>
          b.records.map((r) => ({
            receivedAt: b.receivedAt,
            timestamp: r.timestamp,
            rawTimestamp: r.rawTimestamp ?? r.timestamp,
            epc: r.epc,
            antennaId: r.antennaId,
            rssiDbm: r.rssiDbm,
            count: r.count,
            serialno: r.serialno,
            modelVersion: activeModelVer,
            exportedAt,
          }))
        )
        .filter((r) => inRange(String(r.timestamp)));
    } else if (dataset === 'ble_history') {
      rows = snap.liveGateway.bleHistory.batches
        .map((b) => ({
          receivedAt: b.receivedAt,
          gmac: b.gmac,
          totalObjects: b.totalObjects,
          uniqueDmacs: b.uniqueDmacs,
          ksensorCount: b.ksensorCount,
          type8Count: b.type8Count,
          ibeaconCount: b.ibeaconCount,
          eddystoneCount: b.eddystoneCount,
          modelVersion: activeModelVer,
          exportedAt,
        }))
        .filter((r) => inRange(String(r.receivedAt)));
    } else if (dataset === 'rfid') {
      rows = getRecentRfidObservations(500, activeSource)
        .filter((r) => inRange(r.timestamp))
        .map((r) => ({ ...r, modelVersion: activeModelVer, exportedAt }));
    } else if (dataset === 'live_rfid_inventory') {
      if (activeSource !== 'LIVE_HARDWARE') {
        res.status(409).json({ error: 'Switch to Live mode to export RFID detections.' });
        return;
      }
      const assignments = new Map(snap.totes.filter(visibleToteId).flatMap((tote) =>
        (tote.packages ?? [{ epc: tote.epc, name: tote.componentName }]).map((pkg) => [pkg.epc.toUpperCase(), {
          toteId: visibleToteId(tote), packageName: pkg.name, assignedBleId: tote.bleDeviceId,
        }] as const)
      ));
      rows = [...gatewayRfidDetections(snap.liveGateway)].filter(([, read]) => inRange(read.timestamp)).map(([epc, read]) => ({
        epc,
        toteId: assignments.get(epc)?.toteId ?? '',
        packageName: assignments.get(epc)?.packageName ?? '',
        assignedBleId: assignments.get(epc)?.assignedBleId ?? '',
        readerId: read.serialno,
        antenna: read.antennaId ?? read.ant,
        timestamp: read.timestamp,
        receivedAt: read.receivedAt,
      }));
    } else if (dataset === 'totes') {
      rows = getAllTotes(activeSource).map((t) => ({
        ...t, toteId: t.assignedToteId ?? t.toteId, modelVersion: activeModelVer, exportedAt,
      }));
    } else if (dataset === 'ble') {
      rows = getAllBleBeacons(activeSource).map((b) => ({ ...b, modelVersion: activeModelVer, exportedAt }));
    } else if (dataset === 'ir') {
      rows = getRecentIrEvents(200, activeSource)
        .filter((ev) => inRange(ev.timestamp))
        .map((ev) => ({ ...ev, modelVersion: activeModelVer, exportedAt }));
    } else if (dataset === 'anomalies') {
      rows = getRecentAnomalies(200, activeSource)
        .filter((a) => inRange(a.timestamp))
        .map((a) => ({ ...a, modelVersion: activeModelVer, exportedAt }));
    } else if (dataset === 'exceptions') {
      rows = getExceptions(200, activeSource)
        .filter((e) => inRange(e.timestamp))
        .map((e) => ({ ...e, modelVersion: activeModelVer, exportedAt }));
    } else {
      const packages = activeSource === 'LIVE_HARDWARE' ? registeredPackagesByEpc(snap.totes) : undefined;
      rows = getRecentPredictions(500, activeSource)
        .filter((p) => inRange(p.timestamp))
        .map((p) => ({ p, assignment: packages?.get(p.epc.toUpperCase()) }))
        .map(({ p, assignment }) => ({
          id: p.id,
          timestamp: p.timestamp,
          modelVersion: p.modelVersion,
          toteId: assignment ? visibleToteId(assignment.tote) ?? '' : packages ? '' : p.toteId,
          ...(packages && { packageName: assignment?.name ?? '' }),
          epc: p.epc,
          bleDeviceId: p.bleDeviceId,
          predictionBasis: p.predictionBasis,
          modelClass: p.modelClass,
          predictedClass: p.predictedClass,
          calibratedConfidence: p.calibratedConfidence,
          disposition: p.disposition,
          direction: p.direction,
          inferenceLatencyMs: p.inferenceLatencyMs,
          endToEndLatencyMs: p.endToEndLatencyMs,
          reliabilityScore: p.reliability.overallScore,
          groundTruthLabel: p.groundTruthLabel,
          rawRfidBaselineDecision: p.rawRfidBaselineDecision,
          deterministicRuleDecision: p.deterministicRuleDecision,
          sourceMode: p.sourceMode,
          exportedAt,
        }));
    }

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="demo5_${dataset}_${Date.now()}.csv"`);
      res.send(toCsv(rows));
    } else {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="demo5_${dataset}_${Date.now()}.json"`);
      res.send(
        JSON.stringify(
          {
            exportedAt,
            modelVersion: getActiveModelInfo().modelVersion,
            dataset,
            operatingMode: getHardwareConfig().operatingMode,
            recordCount: rows.length,
            records: rows,
          },
          null,
          2
        )
      );
    }
  });

  // ============================================================================
  // Unified Auth, Model Performance, Weekly Cards & ML Training APIs
  // ============================================================================

  const handleAuthMe: express.RequestHandler = async (req, res) => {
    const session = await authenticateBearerToken(req.headers.authorization);
    res.json({
      session,
      hasLocalOperators: hasLocalOperatorsConfigured(),
    });
  };
  app.get('/api/auth/me', handleAuthMe);
  app.get('/api/training/auth/me', handleAuthMe);

  const handleAuthSession: express.RequestHandler = (req, res) => {
    try {
      const body = req.body ?? {};
      const result = createLocalOperatorSession({
        email: String(body.email ?? ''),
        password: String(body.password ?? ''),
        operatorName: body.operatorName ? String(body.operatorName) : undefined,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Authentication failed' });
    }
  };
  app.post('/api/auth/session', handleAuthSession);
  app.post('/api/training/auth/session', handleAuthSession);

  const handleAuthLogout: express.RequestHandler = (req, res) => {
    const authHdr = req.headers.authorization;
    if (authHdr && authHdr.startsWith('Bearer ')) {
      revokeLocalSession(authHdr.slice('Bearer '.length).trim());
    }
    res.json({ ok: true });
  };
  app.post('/api/auth/logout', handleAuthLogout);
  app.post('/api/training/auth/logout', handleAuthLogout);

  const handleListOperators: express.RequestHandler = async (req, res) => {
    const session = await requireAuthSession(req, res, 'canDeploy');
    if (!session) return;
    res.json({ operators: listMlOperators() });
  };
  app.get('/api/auth/operators', handleListOperators);
  app.get('/api/training/auth/operators', handleListOperators);

  const handleUpdateRole: express.RequestHandler = async (req, res) => {
    const session = await requireAuthSession(req, res, 'canDeploy');
    if (!session) return;
    const role = String(req.body?.role ?? '') as MlOperatorRole;
    if (!['ADMIN', 'MANAGER', 'OPERATOR', 'ML_ENGINEER', 'VIEWER'].includes(role)) {
      res.status(400).json({ error: 'Invalid role. Must be ADMIN, MANAGER, or OPERATOR.' });
      return;
    }
    try {
      updateMlOperatorRole(req.params.operatorId, role);
      res.json({ ok: true, operators: listMlOperators() });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Operator not found' });
    }
  };
  app.put('/api/auth/operators/:operatorId/role', handleUpdateRole);
  app.put('/api/training/auth/operators/:operatorId/role', handleUpdateRole);

  app.get('/api/models/performance', (_req, res) => {
    const overview = getTrainingOverview();
    const activeInfo = getActiveModelInfo();
    const activeSource = getHardwareConfig().operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
    const driftSummary = computeDriftAndOverrideSummary({
      baselineModelVersion: activeInfo.isTrainedModel ? activeInfo.modelVersion : null,
      rssiBaseline: activeInfo.rssiStats,
      sourceMode: activeSource,
    });
    res.json({ overview, driftSummary });
  });

  app.get('/api/models/weekly-card', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canManage');
    if (!session) return;
    const activeInfo = getActiveModelInfo();
    const activeSource = getHardwareConfig().operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
    const driftSummary = computeDriftAndOverrideSummary({
      baselineModelVersion: activeInfo.isTrainedModel ? activeInfo.modelVersion : null,
      rssiBaseline: activeInfo.rssiStats,
      sourceMode: activeSource,
    });
    const card = generateWeeklyModelCard(driftSummary);
    if (req.query.format === 'md') {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="d5_weekly_model_card_${Date.now()}.md"`);
      res.send(card.markdownReport);
      return;
    }
    res.json(card);
  });

  app.get('/api/training/overview', (_req, res) => {
    res.json(getTrainingOverview());
  });

  app.get('/api/training/observations', (req, res) => {
    const sensorAvailRaw = String(req.query.sensorAvailability ?? 'ALL');
    const sensorAvailability = (
      ['ALL', 'FULL_MULTIMODAL', 'MISSING_BLE', 'MISSING_IR', 'RFID_ONLY'].includes(sensorAvailRaw)
        ? sensorAvailRaw
        : 'ALL'
    ) as 'ALL' | 'FULL_MULTIMODAL' | 'MISSING_BLE' | 'MISSING_IR' | 'RFID_ONLY';

    const labelStatusRaw = String(req.query.labelStatus ?? 'ALL');
    const labelStatus = (
      ['ALL', 'LABELLED', 'UNLABELLED'].includes(labelStatusRaw) ? labelStatusRaw : 'ALL'
    ) as 'ALL' | 'LABELLED' | 'UNLABELLED';

    const records = querySensorObservations({
      toteId: typeof req.query.toteId === 'string' ? req.query.toteId : undefined,
      eventId: typeof req.query.eventId === 'string' ? req.query.eventId : undefined,
      label: typeof req.query.label === 'string' ? req.query.label : undefined,
      collectionDate: typeof req.query.collectionDate === 'string' ? req.query.collectionDate : undefined,
      sensorAvailability,
      labelStatus,
      sourceMode: 'LIVE_HARDWARE',
      limit: req.query.limit ? Number(req.query.limit) : 300,
    });
    res.json({ observations: records });
  });

  app.post('/api/training/observations/capture', async (req, res) => {
    const session = await authenticateBearerToken(req.headers.authorization);
    if (!session.authenticated) {
      res.status(401).json({ error: 'Sign in required to record warehouse sensor test observations.' });
      return;
    }
    if (!session.canLabel) {
      res.status(403).json({ error: `Role ${session.role} is not authorized to capture observations.` });
      return;
    }

    const body = req.body ?? {};
    if (body.sourceMode === 'SIMULATED') {
      res.status(400).json({ error: 'Simulated data cannot be captured into real warehouse training datasets.' });
      return;
    }

    const optNum = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const optStr = (v: unknown): string | null => {
      if (v === null || v === undefined) return null;
      const s = String(v).trim();
      return s ? s : null;
    };
    const optBool = (v: unknown): boolean | null => {
      if (v === null || v === undefined || v === '') return null;
      if (typeof v === 'boolean') return v;
      if (v === 'true' || v === '1' || v === 1) return true;
      if (v === 'false' || v === '0' || v === 0) return false;
      return null;
    };

    const eventId = optStr(body.eventId) ?? `TEST-EVT-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const toteId = optStr(body.toteId);
    const rfidEpc = optStr(body.rfidEpc)?.toUpperCase() ?? null;
    if (!toteId || !rfidEpc) {
      res.status(400).json({ error: 'toteId and rfidEpc are required.' });
      return;
    }

    const rssiMax = optNum(body.rfidRssiMaxDbm);
    const rssiMean = optNum(body.rfidRssiMeanDbm) ?? rssiMax;
    const readCount = optNum(body.rfidReadCount);
    const antSeq = optStr(body.rfidAntennaSequence);
    const antList = antSeq ? antSeq.split(/->|,/).map((s) => s.trim()).filter(Boolean) : [];
    const antDiv = optNum(body.antennaDiversity) ?? (antList.length > 0 ? new Set(antList).size : 1);
    const antProg =
      optNum(body.antennaProgressionScore) ??
      (antDiv >= 3 ? 0.92 : antDiv === 2 ? 0.56 : 0.12);

    const bleMotion = optNum(body.bleMotionEnergy);
    const bleFresh = optNum(body.blePacketFreshnessSec);
    const mapConf = optNum(body.epcBleMappingConfidence);
    const irConfirmed = optBool(body.irPassageConfirmed);
    const irDir = optStr(body.irDirection);

    const nowIso = new Date().toISOString();
    const resCapture = recordSensorObservation({
      eventId,
      toteId,
      sourceMode: 'LIVE_HARDWARE',
      dataSource: optStr(body.dataSource) ?? 'WAREHOUSE_PHYSICAL_TEST',
      collectionDate: optStr(body.collectionDate) ?? nowIso.slice(0, 10),
      testRunId: optStr(body.testRunId) ?? `SESSION-${nowIso.slice(0, 13)}`,
      rfidEpc,
      rfidRssiMeanDbm: rssiMean,
      rfidRssiMaxDbm: rssiMax,
      rfidReadCount: readCount,
      rfidAntennaId: optStr(body.rfidAntennaId) ?? antList[0] ?? null,
      rfidAntennaSequence: antSeq,
      rfidReaderId: optStr(body.rfidReaderId) ?? 'RDR-PORTAL-01',
      rfidFirstSeenAt: optStr(body.rfidFirstSeenAt) ?? nowIso,
      rfidLastSeenAt: optStr(body.rfidLastSeenAt) ?? nowIso,
      bleDeviceId: optStr(body.bleDeviceId),
      blePairedToteId: optStr(body.blePairedToteId) ?? (optStr(body.bleDeviceId) ? toteId : null),
      bleAccelX: optNum(body.bleAccelX),
      bleAccelY: optNum(body.bleAccelY),
      bleAccelZ: optNum(body.bleAccelZ),
      bleMotionEnergy: bleMotion,
      bleMotionEventAt: bleMotion !== null ? optStr(body.bleMotionEventAt) ?? nowIso : null,
      blePacketFreshnessSec: bleFresh,
      bleConnectionStatus: optStr(body.bleConnectionStatus) ?? (bleMotion !== null ? 'CONNECTED' : null),
      irGate1Triggered: optBool(body.irGate1Triggered),
      irGate2Triggered: optBool(body.irGate2Triggered),
      irGateSequence: optStr(body.irGateSequence),
      irDirection: irDir,
      irGate1Timestamp: optStr(body.irGate1Timestamp),
      irGate2Timestamp: optStr(body.irGate2Timestamp),
      irPassageConfirmed: irConfirmed,
      epcBleMappingConfidence: mapConf,
      sensorSyncStatus:
        bleMotion !== null && irConfirmed !== null
          ? 'FULL_MULTIMODAL_SYNCED'
          : bleMotion !== null
            ? 'RFID_BLE_SYNCED_NO_IR'
            : 'RFID_ONLY_MISSING_BLE_IR',
      features: {
        rssiMeanDbm: rssiMean,
        rssiMaxDbm: rssiMax,
        rssiTimeSlopeDbmPerSec: optNum(body.rssiTimeSlopeDbmPerSec),
        readCount: readCount ?? 1,
        antennaDiversity: antDiv,
        antennaProgressionScore: antProg,
        bleMotionEnergy: bleMotion,
        blePacketFreshnessSec: bleFresh,
        epcBleMappingConfidence: mapConf,
        irGateConfirmed: irConfirmed === null ? null : irConfirmed ? 1 : 0,
        irDirectionScore:
          irConfirmed === null ? null : irDir === 'INBOUND' || irDir === 'OUTBOUND' ? 1 : 0,
        phaseDeltaRad: optNum(body.phaseDeltaRad),
        dopplerHz: optNum(body.dopplerHz),
      },
      aiReferencePrediction: null,
      aiReferenceConfidence: null,
      aiReferenceModelVersion: null,
    });

    if (!resCapture.inserted) {
      res.status(409).json({ error: `Duplicate event_id "${eventId}" rejected.` });
      return;
    }

    logOperatorAction(
      'CAPTURE_TRAINING_OBS',
      eventId,
      `Captured real sensor observation for ${toteId} (${rfidEpc})`,
      session.operatorName ?? 'Operator'
    );
    res.json({ ok: true, ...resCapture, overview: getTrainingOverview() });
  });

  app.post('/api/training/labels', async (req, res) => {
    const session = await authenticateBearerToken(req.headers.authorization);
    if (!session.authenticated) {
      res.status(401).json({ error: 'Authentication required to assign ground-truth labels.' });
      return;
    }
    if (!session.canLabel) {
      res.status(403).json({ error: `Role ${session.role} is not authorized to label ground-truth events.` });
      return;
    }

    const body = req.body ?? {};
    const eventId = String(body.eventId ?? '').trim();
    const assignedLabel = String(body.assignedLabel ?? '').trim() as GroundTruthClassLabel;
    const verifiedPhysicalCondition = String(body.verifiedPhysicalCondition ?? '').trim();
    const supportingEvidence = String(body.supportingEvidence ?? '').trim();
    const reviewNotes = String(body.reviewNotes ?? '').trim();
    const correctionReason = body.correctionReason ? String(body.correctionReason).trim() : undefined;

    if (!eventId || !VALID_GROUND_TRUTH_LABELS.includes(assignedLabel)) {
      res.status(400).json({
        error: 'eventId and valid assignedLabel (GENUINE_CROSSING | STATIONARY_STRAY | UNCERTAIN) are required.',
      });
      return;
    }
    if (body.autoCopiedFromAi === true) {
      res.status(400).json({ error: 'AI predictions must never automatically become ground-truth labels.' });
      return;
    }

    try {
      const result = assignGroundTruthLabel({
        eventId,
        assignedLabel,
        verifiedPhysicalCondition,
        supportingEvidence,
        reviewNotes,
        operatorId: session.operatorId!,
        operatorName: session.operatorName || session.email || session.operatorId!,
        correctionReason,
      });
      logOperatorAction(
        'ASSIGN_GROUND_TRUTH',
        eventId,
        `Ground-truth set to ${assignedLabel} (${verifiedPhysicalCondition})`,
        session.operatorName || session.operatorId!
      );
      res.json({ ok: true, ...result, overview: getTrainingOverview() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to assign ground-truth label' });
    }
  });

  app.get('/api/training/labels/audit', (req, res) => {
    const eventId = typeof req.query.eventId === 'string' && req.query.eventId.trim() ? req.query.eventId.trim() : undefined;
    const limit = req.query.limit ? Math.min(300, Math.max(1, Number(req.query.limit))) : 100;
    res.json({ auditHistory: getLabelAuditHistory(eventId, limit) });
  });

  app.get('/api/training/datasets/export', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canManage');
    if (!session) return;
    const { csv } = exportObservationsToCsv({
      toteId: typeof req.query.toteId === 'string' ? req.query.toteId : undefined,
      eventId: typeof req.query.eventId === 'string' ? req.query.eventId : undefined,
      label: typeof req.query.label === 'string' ? req.query.label : undefined,
      collectionDate: typeof req.query.collectionDate === 'string' ? req.query.collectionDate : undefined,
      labelStatus: req.query.labelStatus === 'ALL' ? 'ALL' : 'LABELLED',
      sourceMode: 'LIVE_HARDWARE',
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="d5_training_dataset_${Date.now()}.csv"`);
    res.send(csv);
  });

  app.post('/api/training/datasets/import', async (req, res) => {
    const session = await authenticateBearerToken(req.headers.authorization);
    if (!session.authenticated) {
      res.status(401).json({ error: 'Authentication required to import CSV datasets.' });
      return;
    }
    if (!session.canLabel) {
      res.status(403).json({ error: `Role ${session.role} is not authorized to import datasets.` });
      return;
    }

    const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
    if (!csvText.trim()) {
      res.status(400).json({ error: 'Non-empty csvText payload is required.' });
      return;
    }

    try {
      const result = importDatasetCsv({
        csvText,
        operatorId: session.operatorId!,
        operatorName: session.operatorName || session.email || session.operatorId!,
      });
      logOperatorAction(
        'IMPORT_TRAINING_CSV',
        'DATASET_CSV',
        `Imported ${result.importedCount} records (${result.skippedDuplicates} duplicates skipped, ${result.errors.length} warnings)`,
        session.operatorName || session.operatorId!
      );
      res.json({ ok: true, ...result, overview: getTrainingOverview() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'CSV import validation failed' });
    }
  });

  app.post('/api/training/datasets/prepare', async (req, res) => {
    const session = await authenticateBearerToken(req.headers.authorization);
    if (!session.authenticated) {
      res.status(401).json({ error: 'Authentication required to prepare training datasets.' });
      return;
    }
    if (!session.canTrain) {
      res.status(403).json({ error: `ML_ENGINEER or ADMIN role required (current: ${session.role}).` });
      return;
    }

    try {
      const body = req.body ?? {};
      const prepared = prepareLeakageFreeDataset({
        createdBy: session.operatorName || session.email || session.operatorId!,
        trainRatio: body.trainRatio ? Number(body.trainRatio) : undefined,
        valRatio: body.valRatio ? Number(body.valRatio) : undefined,
        testRatio: body.testRatio ? Number(body.testRatio) : undefined,
        notes: body.notes ? String(body.notes) : undefined,
      });
      logOperatorAction(
        'PREPARE_ML_DATASET',
        prepared.manifest.datasetVersionId,
        `Prepared ${prepared.manifest.totalEligibleRecords} records (Train ${prepared.manifest.trainCount} / Val ${prepared.manifest.validationCount} / Test ${prepared.manifest.testCount})`,
        session.operatorName || session.operatorId!
      );
      res.json({ ok: true, manifest: prepared.manifest, overview: getTrainingOverview() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to prepare dataset' });
    }
  });

  app.post('/api/training/train', async (req, res) => {
    const session = await authenticateBearerToken(req.headers.authorization);
    if (!session.authenticated) {
      res.status(401).json({ error: 'Authentication required to train AI models.' });
      return;
    }
    if (!session.canTrain) {
      res.status(403).json({ error: `ML_ENGINEER or ADMIN role required to start training (current: ${session.role}).` });
      return;
    }

    try {
      const body = req.body ?? {};
      const result = await executeModelTrainingPipeline({
        modelName: body.modelName ? String(body.modelName) : undefined,
        triggeredBy: session.operatorName || session.email || session.operatorId!,
        hyperparameters: body.hyperparameters,
        notes: body.notes ? String(body.notes) : undefined,
      });
      res.json({ ok: true, ...result, overview: getTrainingOverview() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Model training failed' });
    }
  });

  app.post('/api/training/models/:version/deploy', async (req, res) => {
    const session = await authenticateBearerToken(req.headers.authorization);
    if (!session.authenticated) {
      res.status(401).json({ error: 'Authentication required to deploy models.' });
      return;
    }
    if (!session.canDeploy) {
      res.status(403).json({ error: `ADMIN or ML_ENGINEER role required to deploy models (current: ${session.role}).` });
      return;
    }

    try {
      const reason = String(req.body?.reason ?? 'Operator reviewed validation/test metrics and approved deployment').trim();
      const deployment = approveAndDeployModel({
        modelVersion: req.params.version,
        deployedBy: session.operatorName || session.email || session.operatorId!,
        reason,
        action: 'DEPLOY',
      });
      const snapshot = telemetryEngine.getSnapshot();
      broadcastSnapshot(snapshot);
      res.json({ ok: true, deployment, overview: getTrainingOverview(), snapshot });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Deployment failed' });
    }
  });

  app.post('/api/training/models/:version/rollback', async (req, res) => {
    const session = await authenticateBearerToken(req.headers.authorization);
    if (!session.authenticated) {
      res.status(401).json({ error: 'Authentication required to rollback models.' });
      return;
    }
    if (!session.canDeploy) {
      res.status(403).json({ error: `ADMIN or ML_ENGINEER role required to rollback models (current: ${session.role}).` });
      return;
    }

    try {
      const reason = String(req.body?.reason ?? 'Operator initiated model rollback').trim();
      const deployment = approveAndDeployModel({
        modelVersion: req.params.version,
        deployedBy: session.operatorName || session.email || session.operatorId!,
        reason,
        action: 'ROLLBACK',
      });
      const snapshot = telemetryEngine.getSnapshot();
      broadcastSnapshot(snapshot);
      res.json({ ok: true, deployment, overview: getTrainingOverview(), snapshot });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback failed' });
    }
  });

  app.post('/api/training/models/undeploy', async (req, res) => {
    const session = await authenticateBearerToken(req.headers.authorization);
    if (!session.authenticated) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!session.canDeploy) {
      res.status(403).json({ error: `ADMIN or ML_ENGINEER role required (current: ${session.role}).` });
      return;
    }

    const reason = String(req.body?.reason ?? 'Reverted to baseline D5 reference engine').trim();
    const deployment = revertToBaselineEngine({
      deployedBy: session.operatorName || session.email || session.operatorId!,
      reason,
    });
    const snapshot = telemetryEngine.getSnapshot();
    broadcastSnapshot(snapshot);
    res.json({ ok: true, deployment, overview: getTrainingOverview(), snapshot });
  });

  app.post('/api/settings/ai-retrain', async (req, res) => {
    const session = await requireAuthSession(req, res, 'canDeploy');
    if (!session) return;
    try {
      const result = await retrainAndDeployActiveModel(session.operatorName || session.email || session.operatorId!);
      const snapshot = telemetryEngine.getSnapshot();
      broadcastSnapshot(snapshot);
      res.json({ ok: true, ...result, overview: getTrainingOverview(), snapshot });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to retrain and deploy model' });
    }
  });

  // Catch unknown /api routes cleanly in both development and production modes
  app.use('/api', (req, res) => {
    res.status(404).json({ error: `Unknown API route: ${req.originalUrl}` });
  });

  return app;
}

export async function startServer({ useBundledModelOnStartup = false } = {}): Promise<void> {
  initSchema();
  initTrainingSchema();
  try {
    await ensureBackendModelTrainedAndDeployed({ useBundledModelOnStartup });
  } catch (err) {
    console.error('Startup GBDT auto-training check failed (falling back safely):', err);
  }
  telemetryEngine.initialize();

  const server = http.createServer();
  const wss = new WebSocketServer({ server, path: '/ws' });
  const broadcastSnapshot = (snapshot: ReturnType<typeof telemetryEngine.getSnapshot>) => {
    const payload = JSON.stringify({ type: 'snapshot', data: snapshot });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(payload);
    }
  };
  const app = createWarehouseApi(broadcastSnapshot);
  server.on('request', app);
  telemetryEngine.setBroadcaster(broadcastSnapshot);
  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'snapshot', data: telemetryEngine.getSnapshot() }));
    ws.on('error', (err) => {
      logSystemEvent('WARN', 'WebSocket', `Client socket error: ${err.message}`);
    });
  });

  // Vite middleware in dev, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    telemetryEngine.stopLoop();
    wss.close();
    server.close(() => {
      try {
        db.close();
      } catch {
        // Ignore DB close errors during shutdown
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Demo 5 Edge Fusion Server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().catch((err) => {
    console.error('Failed to start Demo 5 server:', err);
    process.exit(1);
  });
}
