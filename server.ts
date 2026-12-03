import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { MODEL_VERSION } from './server/ai/gbdtFusionEngine.ts';
import { analyzeCapturedComponentImage } from './server/ai/visionInspector.ts';
import {
  createComponentRecord,
  db,
  getAllBleBeacons,
  getAllTotes,
  getExceptions,
  getHardwareConfig,
  getInspections,
  getRecentAnomalies,
  getRecentIrEvents,
  getRecentPredictions,
  getRecentRfidObservations,
  initSchema,
  insertInspectionRecord,
  logOperatorAction,
  logSystemEvent,
  saveHardwareConfig,
} from './server/db.ts';
import { bleAdapter, irAdapter, probeLiveHardwareDevices, rfidAdapter } from './server/hardware/adapters.ts';
import { telemetryEngine } from './server/simulation/engine.ts';
import type {
  GatewayId,
  HardwareConfig,
  InspectionResultStatus,
  PassageDirection,
  ToteRecord,
} from './src/types/telemetry.ts';

const PORT = Number(process.env.PORT) || 3000;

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

async function startServer(): Promise<void> {
  initSchema();
  telemetryEngine.initialize();

  const app = express();
  app.use(express.json({ limit: '8mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcastSnapshot = (snapshot: ReturnType<typeof telemetryEngine.getSnapshot>) => {
    const payload = JSON.stringify({ type: 'snapshot', data: snapshot });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  };

  telemetryEngine.setBroadcaster(broadcastSnapshot);

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'snapshot', data: telemetryEngine.getSnapshot() }));
    ws.on('error', (err) => {
      logSystemEvent('WARN', 'WebSocket', `Client socket error: ${err.message}`);
    });
  });

  // Health & snapshot
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, modelVersion: MODEL_VERSION, timestamp: new Date().toISOString() });
  });

  app.get('/api/snapshot', (_req, res) => {
    res.json(telemetryEngine.getSnapshot());
  });

  // Operating mode switch
  app.post('/api/mode', async (req, res) => {
    const mode = req.body?.operatingMode;
    if (mode !== 'SIMULATION' && mode !== 'LIVE_HARDWARE') {
      res.status(400).json({ error: 'operatingMode must be SIMULATION or LIVE_HARDWARE' });
      return;
    }
    await telemetryEngine.switchOperatingMode(mode);
    res.json({ ok: true, snapshot: telemetryEngine.getSnapshot() });
  });

  // Demo simulation controls
  app.post('/api/demo/action', (req, res) => {
    const { action, direction, speedMps, toteId, angleDeg, gatewayId, enabled, deltaC, peakG } = req.body ?? {};
    const cfg = getHardwareConfig();
    if (cfg.operatingMode !== 'SIMULATION' && action !== 'reset') {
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

  app.post('/api/gateway/refresh', async (_req, res) => {
    await telemetryEngine.syncGatewayAll(false);
    res.json({ ok: true, snapshot: telemetryEngine.getSnapshot() });
  });

  // Hardware configuration & probe
  app.put('/api/hardware/config', (req, res) => {
    const incoming = req.body as Partial<HardwareConfig>;
    const current = getHardwareConfig();
    const numOr = (val: unknown, fallback: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    const nextApis = { ...current.gatewayApis, ...(incoming.gatewayApis ?? {}) };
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
    nextSys.rfNoiseFloorDbm = numOr(nextSys.rfNoiseFloorDbm, current.systemSettings.rfNoiseFloorDbm, -110, -30);

    const updated: HardwareConfig = {
      operatingMode: incoming.operatingMode ?? current.operatingMode,
      rfidReader: { ...current.rfidReader, ...(incoming.rfidReader ?? {}) },
      bleGateways: incoming.bleGateways ?? current.bleGateways,
      irSensors: { ...current.irSensors, ...(incoming.irSensors ?? {}) },
      gatewayApis: nextApis,
      systemSettings: nextSys,
    };
    saveHardwareConfig(updated);
    logOperatorAction('UPDATE_CONFIG', 'HARDWARE_SETTINGS', 'Saved hardware adapter & threshold configuration');
    broadcastSnapshot(telemetryEngine.getSnapshot());
    res.json({ ok: true, config: updated });
  });

  app.post('/api/hardware/probe', async (_req, res) => {
    const devices = await probeLiveHardwareDevices();
    await telemetryEngine.syncGatewayAll(false);
    broadcastSnapshot(telemetryEngine.getSnapshot());
    res.json({ ok: true, devices, snapshot: telemetryEngine.getSnapshot() });
  });

  // Live hardware ingestion endpoints
  app.post('/api/ingest/rfid', (req, res) => {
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

  app.post('/api/ingest/ble', (req, res) => {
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

  app.post('/api/ingest/ir', (req, res) => {
    const validation = irAdapter.validateIncomingPayload(req.body ?? {});
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({ error: validation.error });
      return;
    }
    res.json(telemetryEngine.ingestLiveIr(validation.normalized));
  });

  // Exception & anomaly resolution
  app.post('/api/exceptions/:id/resolve', (req, res) => {
    const { action } = req.body ?? {};
    if (!['VERIFIED_CROSSING', 'CONFIRMED_STRAY', 'RESCAN_DISPATCHED'].includes(action)) {
      res.status(400).json({ error: 'Invalid exception resolution action' });
      return;
    }
    telemetryEngine.resolveException(req.params.id, action);
    res.json({ ok: true, snapshot: telemetryEngine.getSnapshot() });
  });

  app.post('/api/anomalies/:id/ack', (req, res) => {
    telemetryEngine.acknowledgeAnomaly(req.params.id);
    res.json({ ok: true, snapshot: telemetryEngine.getSnapshot() });
  });

  // Register a new aerospace component into SQLite
  app.post('/api/components', (req, res) => {
    const body = req.body ?? {};
    const componentId = String(body.componentId ?? '').trim();
    const componentName = String(body.componentName ?? '').trim();
    const epc = String(body.epc ?? '').trim().toUpperCase();
    const barcodeQr = String(body.barcodeQr ?? '').trim() || `QR-${componentId}`;
    const bleDeviceId = String(body.bleDeviceId ?? '').trim() || `BLE-${componentId}`;
    const validLocations: Array<ToteRecord['currentLocation']> = [
      'PORTAL_TRANSIT',
      'DOCK_STAGING',
      'AISLE_OUTBOUND',
      'STEEL_RACK_2_5M',
    ];
    const location: ToteRecord['currentLocation'] = validLocations.includes(body.location)
      ? body.location
      : 'DOCK_STAGING';

    if (!componentId || !componentName || !epc) {
      res.status(400).json({ error: 'Component ID, Component Name, and RFID Tag EPC are required.' });
      return;
    }

    const activeSource = getHardwareConfig().operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
    try {
      createComponentRecord({
        componentId,
        componentName,
        epc,
        barcodeQr,
        bleDeviceId,
        location,
        sourceMode: activeSource,
      });
      logOperatorAction('ADD_COMPONENT', componentId, `Registered aerospace component ${componentName} (${epc})`);
      const snapshot = telemetryEngine.getSnapshot();
      broadcastSnapshot(snapshot);
      res.json({ ok: true, snapshot });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create component';
      res.status(409).json({ error: msg.includes('UNIQUE') ? 'Component ID or RFID EPC already exists.' : msg });
    }
  });

  // Record or analyze an AI inspection event
  app.get('/api/inspections', (_req, res) => {
    const activeSource = getHardwareConfig().operatingMode === 'SIMULATION' ? 'SIMULATED' : 'LIVE_HARDWARE';
    res.json({ inspections: getInspections(120, activeSource) });
  });

  app.post('/api/inspections', async (req, res) => {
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

  // CSV & JSON Exports with timestamps, date/time filtering, and historical gateway batches
  app.get('/api/export', (req, res) => {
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
            modelVersion: MODEL_VERSION,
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
          modelVersion: MODEL_VERSION,
          exportedAt,
        }))
        .filter((r) => inRange(String(r.receivedAt)));
    } else if (dataset === 'rfid') {
      rows = getRecentRfidObservations(500, activeSource)
        .filter((r) => inRange(r.timestamp))
        .map((r) => ({ ...r, modelVersion: MODEL_VERSION, exportedAt }));
    } else if (dataset === 'totes') {
      rows = getAllTotes(activeSource).map((t) => ({ ...t, modelVersion: MODEL_VERSION, exportedAt }));
    } else if (dataset === 'ble') {
      rows = getAllBleBeacons(activeSource).map((b) => ({ ...b, modelVersion: MODEL_VERSION, exportedAt }));
    } else if (dataset === 'ir') {
      rows = getRecentIrEvents(200, activeSource)
        .filter((ev) => inRange(ev.timestamp))
        .map((ev) => ({ ...ev, modelVersion: MODEL_VERSION, exportedAt }));
    } else if (dataset === 'anomalies') {
      rows = getRecentAnomalies(200, activeSource)
        .filter((a) => inRange(a.timestamp))
        .map((a) => ({ ...a, modelVersion: MODEL_VERSION, exportedAt }));
    } else if (dataset === 'exceptions') {
      rows = getExceptions(200, activeSource)
        .filter((e) => inRange(e.timestamp))
        .map((e) => ({ ...e, modelVersion: MODEL_VERSION, exportedAt }));
    } else {
      rows = getRecentPredictions(500, activeSource)
        .filter((p) => inRange(p.timestamp))
        .map((p) => ({
          id: p.id,
          timestamp: p.timestamp,
          modelVersion: p.modelVersion,
          toteId: p.toteId,
          epc: p.epc,
          bleDeviceId: p.bleDeviceId,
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
            modelVersion: MODEL_VERSION,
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

  // Catch unknown /api routes cleanly in both development and production modes
  app.use('/api', (req, res) => {
    res.status(404).json({ error: `Unknown API route: ${req.originalUrl}` });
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

startServer().catch((err) => {
  console.error('Failed to start Demo 5 server:', err);
  process.exit(1);
});
