import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';

const app = express();
const hosted = process.env.VERCEL === '1' && process.env.VERCEL_ENV !== 'development';
const hostedDisabled = process.env.WAREHOUSE_DISABLE_HOSTED === '1';
let warehouseApi: Promise<express.Express> | undefined;

async function createService() {
  // Choose the SQLite location before importing the modules that open it.
  process.env.DATA_DIR =
    process.env.DATA_DIR ||
    (hosted ? mkdtempSync(path.join(tmpdir(), 'd5-warehouse-')) : path.resolve('.vercel', 'warehouse-dev'));
  const { createWarehouseApi } = await import('../server.ts');
  const { db, getHardwareConfig, initSchema, saveHardwareConfig } = await import('./db.ts');
  const { initTrainingSchema } = await import('./ml/trainingDb.ts');
  const { ensureBundledDefaultModelDeployed } = await import('./ml/trainingService.ts');
  const { telemetryEngine } = await import('./simulation/engine.ts');

  initSchema();
  initTrainingSchema();
  ensureBundledDefaultModelDeployed();
  if (!db.prepare('SELECT 1 FROM hardware_config WHERE id = 1').get()) {
    const config = getHardwareConfig();
    saveHardwareConfig({
      ...config,
      operatingMode: 'SIMULATION',
      gatewayApis: { ...config.gatewayApis, enabled: true },
    });
  }
  telemetryEngine.initialize({ requestPolling: true });
  return createWarehouseApi();
}

app.use((req, res, next) => {
  if (hosted && hostedDisabled) {
    res.status(503).json({ error: 'Hosted warehouse API is disabled via WAREHOUSE_DISABLE_HOSTED=1.' });
    return;
  }
  warehouseApi ??= createService().catch((error) => {
    warehouseApi = undefined;
    throw error;
  });
  void warehouseApi.then((api) => api(req, res, next), next);
});

app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 400 || status === 413) {
    res.status(status).json({ error: status === 413 ? 'The request is too large.' : 'The request is invalid.' });
    return;
  }
  console.error('Warehouse API request failed:', error);
  res.status(500).json({ error: 'The warehouse API could not complete this request.' });
});

export default app;
