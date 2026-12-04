import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { reloadDeployedModel } from '../ai/gbdtFusionEngine.ts';
import { db, logOperatorAction, logSystemEvent } from '../db.ts';
import {
  completeTrainingRunSuccess,
  createTrainingRun,
  deployModelVersion,
  failTrainingRun,
  FEATURE_NAMES,
  getTrainingOverview,
  prepareLeakageFreeDataset,
  resolveSafeModelPath,
  undeployToBaseline,
} from './trainingDb.ts';
import type {
  GroundTruthClassLabel,
  ModelDeploymentRecord,
  ModelEvaluationMetrics,
  TrainingHyperparameters,
  TrainingRunRecord,
} from '../../src/types/telemetry.ts';

interface PythonTrainSummary {
  ok: boolean;
  modelVersion: string;
  artifactPath: string;
  algorithm: string;
  selectedHyperparameters: TrainingHyperparameters;
  validationMetrics: Omit<ModelEvaluationMetrics, 'id'>;
  testMetrics: Omit<ModelEvaluationMetrics, 'id'>;
}

function runPythonTrainer(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    const scriptPath = path.resolve(process.cwd(), 'edge_python', 'train_gbdt_pipeline.py');
    const child = spawn('python3', [scriptPath, ...args], {
      shell: false,
      cwd: process.cwd(),
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      resolve({ stdout, stderr: err.message, code: 1 });
    });
    child.on('close', (code) => {
      resolve({ stdout, stderr, code: code ?? 1 });
    });
  });
}

export function normalizeHyperparameters(raw: Partial<TrainingHyperparameters> | undefined): TrainingHyperparameters {
  const num = (v: unknown, def: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const int = (v: unknown, def: number, min: number, max: number) => Math.round(num(v, def, min, max));

  const trainRatio = num(raw?.trainRatio, 0.6, 0.4, 0.8);
  const valRatio = num(raw?.valRatio, 0.2, 0.1, 0.35);
  const testRatio = num(raw?.testRatio, 0.2, 0.1, 0.35);

  return {
    nEstimators: int(raw?.nEstimators, 24, 4, 80),
    learningRate: Number(num(raw?.learningRate, 0.14, 0.02, 0.5).toFixed(3)),
    maxDepth: int(raw?.maxDepth, 3, 1, 6),
    l2Regularization: Number(num(raw?.l2Regularization, 1.2, 0.1, 20).toFixed(2)),
    minSamplesLeaf: int(raw?.minSamplesLeaf, 2, 1, 10),
    trainRatio: Number(trainRatio.toFixed(2)),
    valRatio: Number(valRatio.toFixed(2)),
    testRatio: Number(testRatio.toFixed(2)),
    tuneHyperparameters: raw?.tuneHyperparameters !== undefined ? Boolean(raw.tuneHyperparameters) : true,
  };
}

let activeTrainingInFlight = false;

export async function executeModelTrainingPipeline(params: {
  modelName?: string;
  triggeredBy: string;
  hyperparameters?: Partial<TrainingHyperparameters>;
  notes?: string;
}): Promise<{
  run: TrainingRunRecord;
  modelVersion: string;
  validationMetrics: Omit<ModelEvaluationMetrics, 'id'>;
  testMetrics: Omit<ModelEvaluationMetrics, 'id'>;
}> {
  if (activeTrainingInFlight) {
    throw new Error('A model training run is already in progress. Wait for completion before starting another.');
  }

  activeTrainingInFlight = true;
  const hyper = normalizeHyperparameters(params.hyperparameters);
  const modelName = params.modelName?.trim() || 'D5 Cross-Modal GBDT Fusion';
  const notes = params.notes?.trim() || 'Real warehouse sensor fusion training run';

  let runId = '';
  try {
    // Prepare leakage-free grouped Train / Validation / Test splits strictly from LIVE_HARDWARE labelled data
    const prepared = prepareLeakageFreeDataset({
      createdBy: params.triggeredBy,
      trainRatio: hyper.trainRatio,
      valRatio: hyper.valRatio,
      testRatio: hyper.testRatio,
      notes: `Dataset snapshot prepared for training (${notes})`,
    });

    const seqRow = db.prepare('SELECT COUNT(*) as c FROM model_versions').get() as { c: number };
    const nextPatch = seqRow.c + 1;
    const timestampSlug = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(2, 12);
    const modelVersion = `gbdt-fusion-v2.${nextPatch}.${timestampSlug}`;
    const safeModelPath = resolveSafeModelPath(`${modelVersion}.json`);
    runId = `RUN-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    createTrainingRun({
      runId,
      datasetVersionId: prepared.manifest.datasetVersionId,
      modelName,
      triggeredBy: params.triggeredBy,
      hyperparameters: hyper,
      trainCount: prepared.manifest.trainCount,
      valCount: prepared.manifest.validationCount,
      testCount: prepared.manifest.testCount,
      notes,
    });

    const pyArgs = [
      '--dataset',
      prepared.datasetJsonPath,
      '--output-model',
      safeModelPath,
      '--model-version',
      modelVersion,
      '--model-name',
      modelName,
      '--run-id',
      runId,
      '--n-estimators',
      String(hyper.nEstimators),
      '--learning-rate',
      String(hyper.learningRate),
      '--max-depth',
      String(hyper.maxDepth),
      '--l2-reg',
      String(hyper.l2Regularization),
      '--min-samples-leaf',
      String(hyper.minSamplesLeaf),
    ];
    if (hyper.tuneHyperparameters) {
      pyArgs.push('--tune');
    }

    logSystemEvent('INFO', 'MLTrainingPipeline', `Started Python GBDT training run ${runId} (${modelVersion})`);
    const result = await runPythonTrainer(pyArgs);

    if (result.code !== 0) {
      let errMsg = result.stderr.trim() || result.stdout.trim() || `Python trainer exited with code ${result.code}`;
      try {
        const parsedErr = JSON.parse(errMsg) as { error?: string };
        if (parsedErr.error) errMsg = parsedErr.error;
      } catch {
        // Use raw stderr string
      }
      failTrainingRun(runId, errMsg);
      logSystemEvent('ERROR', 'MLTrainingPipeline', `Training run ${runId} failed: ${errMsg}`);
      throw new Error(errMsg);
    }

    const summary = JSON.parse(result.stdout.trim()) as PythonTrainSummary;
    const classLabels: GroundTruthClassLabel[] = ['GENUINE_CROSSING', 'STATIONARY_STRAY', 'UNCERTAIN'];

    completeTrainingRunSuccess({
      runId,
      modelVersion: summary.modelVersion,
      modelName,
      datasetVersionId: prepared.manifest.datasetVersionId,
      algorithm: summary.algorithm,
      artifactPath: summary.artifactPath,
      trainedBy: params.triggeredBy,
      featureNames: [...FEATURE_NAMES],
      classLabels,
      hyperparameters: { ...hyper, ...summary.selectedHyperparameters },
      validationMetrics: summary.validationMetrics,
      testMetrics: summary.testMetrics,
    });

    logOperatorAction(
      'ML_TRAIN_MODEL',
      summary.modelVersion,
      `Trained ${summary.modelVersion} (Val Acc ${(summary.validationMetrics.accuracy * 100).toFixed(1)}%, Test Acc ${(summary.testMetrics.accuracy * 100).toFixed(1)}%, Test F1 ${(summary.testMetrics.macroF1 * 100).toFixed(1)}%). Awaiting manual approval to deploy.`,
      params.triggeredBy
    );
    logSystemEvent(
      'INFO',
      'MLTrainingPipeline',
      `Completed training ${summary.modelVersion} (Val Acc ${(summary.validationMetrics.accuracy * 100).toFixed(1)}%, Test Acc ${(summary.testMetrics.accuracy * 100).toFixed(1)}%)`
    );

    const overview = getTrainingOverview();
    const run = overview.runs.find((r) => r.runId === runId)!;

    return {
      run,
      modelVersion: summary.modelVersion,
      validationMetrics: summary.validationMetrics,
      testMetrics: summary.testMetrics,
    };
  } catch (err) {
    if (runId) {
      const existing = db.prepare('SELECT status FROM training_runs WHERE run_id = ?').get(runId) as
        | { status: string }
        | undefined;
      if (existing?.status === 'TRAINING') {
        failTrainingRun(runId, err instanceof Error ? err.message : String(err));
      }
    }
    throw err;
  } finally {
    activeTrainingInFlight = false;
  }
}

export function approveAndDeployModel(params: {
  modelVersion: string;
  deployedBy: string;
  reason: string;
  action?: 'DEPLOY' | 'ROLLBACK';
}): ModelDeploymentRecord {
  const dep = deployModelVersion(params);
  reloadDeployedModel();
  logOperatorAction(
    params.action === 'ROLLBACK' ? 'ML_ROLLBACK_MODEL' : 'ML_DEPLOY_MODEL',
    params.modelVersion,
    `${params.action === 'ROLLBACK' ? 'Rolled back to' : 'Deployed'} ${params.modelVersion}: ${params.reason}`,
    params.deployedBy
  );
  logSystemEvent('INFO', 'MLDeployment', `Active inference model switched to ${params.modelVersion}`);
  return dep;
}

export function revertToBaselineEngine(params: {
  deployedBy: string;
  reason: string;
}): ModelDeploymentRecord {
  const dep = undeployToBaseline(params);
  reloadDeployedModel();
  logOperatorAction(
    'ML_UNDEPLOY_BASELINE',
    'gbdt-fusion-v1.4.0',
    `Reverted inference engine to baseline gbdt-fusion-v1.4.0: ${params.reason}`,
    params.deployedBy
  );
  logSystemEvent('INFO', 'MLDeployment', 'Reverted active inference model to baseline gbdt-fusion-v1.4.0');
  return dep;
}
