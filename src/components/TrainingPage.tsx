import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import type { DashboardSnapshot, TrainingOverviewSnapshot } from '../types/telemetry.ts';

export const TrainingPage: React.FC<{
  snapshot: DashboardSnapshot;
  onRefreshSnapshot: () => Promise<void>;
}> = ({ snapshot, onRefreshSnapshot }) => {
  const { session, authFetch, openAuthModal } = useAuth();
  const [overview, setOverview] = useState<TrainingOverviewSnapshot | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Training hyperparameters form
  const [modelName, setModelName] = useState('D5 Cross-Modal GBDT Fusion (Random Forest / XGBoost)');
  const [nEstimators, setNEstimators] = useState(32);
  const [learningRate, setLearningRate] = useState(0.12);
  const [maxDepth, setMaxDepth] = useState(3);
  const [l2Reg, setL2Reg] = useState(1.2);
  const [tuneHyp, setTuneHyp] = useState(true);

  // CSV Import state
  const [csvText, setCsvText] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const res = await fetch('/api/training/overview');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as TrainingOverviewSnapshot;
      setOverview(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load training overview');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handlePrepareDataset = async () => {
    if (!session.authenticated || !session.canTrain) {
      openAuthModal();
      return;
    }
    setBusyAction(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/training/datasets/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trainRatio: 0.6, valRatio: 0.2, testRatio: 0.2, notes: 'User initiated dataset preparation with grouped splits' }),
      });
      const data = (await res.json()) as { error?: string; overview?: TrainingOverviewSnapshot };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.overview) setOverview(data.overview);
      setSuccessMsg('Successfully prepared leakage-free grouped training, validation, and testing dataset splits.');
      await onRefreshSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Dataset preparation failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleStartTraining = async () => {
    if (!session.authenticated || !session.canTrain) {
      openAuthModal();
      return;
    }
    setBusyAction(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/training/train', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName,
          hyperparameters: {
            nEstimators,
            learningRate,
            maxDepth,
            l2Regularization: l2Reg,
            minSamplesLeaf: 2,
            tuneHyperparameters: tuneHyp,
          },
          notes: 'Trained via AI Model Training UI workbench',
        }),
      });
      const data = (await res.json()) as { error?: string; modelVersion?: string; overview?: TrainingOverviewSnapshot };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.overview) setOverview(data.overview);
      setSuccessMsg(`Successfully trained model version ${data.modelVersion ?? 'new'}. Review evaluation metrics and deploy when ready.`);
      await onRefreshSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Model training execution failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeployModel = async (modelVersion: string) => {
    if (!session.authenticated || !session.canDeploy) {
      openAuthModal();
      return;
    }
    setBusyAction(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch(`/api/training/models/${encodeURIComponent(modelVersion)}/deploy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Operator approved validated model for production inference deployment' }),
      });
      const data = (await res.json()) as { error?: string; overview?: TrainingOverviewSnapshot };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.overview) setOverview(data.overview);
      setSuccessMsg(`Model version ${modelVersion} successfully deployed to production inference engine.`);
      await onRefreshSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Model deployment failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleImportCsvSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session.authenticated || !session.canLabel) {
      openAuthModal();
      return;
    }
    if (!csvText.trim()) return;
    setImportingCsv(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/training/datasets/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvText }),
      });
      const data = (await res.json()) as { error?: string; importedCount?: number; overview?: TrainingOverviewSnapshot };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.overview) setOverview(data.overview);
      setSuccessMsg(`Successfully imported ${data.importedCount ?? 0} labelled ground-truth records.`);
      setCsvText('');
      await onRefreshSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'CSV import failed');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleExportDataset = () => {
    window.open('/api/training/datasets/export', '_blank');
  };

  const counts = overview?.counts ?? {
    totalRealRecords: 0,
    labelledRealRecords: 0,
    unlabelledRealRecords: 0,
    simulatedIsolatedCount: 0,
    trainSize: 0,
    validationSize: 0,
    testSize: 0,
    missingBleCount: 0,
    missingIrCount: 0,
  };

  const readiness = overview?.readiness ?? {
    minRequiredLabelled: 12,
    minRequiredClasses: 2,
    distinctClassesPresent: [],
    classCounts: { GENUINE_CROSSING: 0, STATIONARY_STRAY: 0, UNCERTAIN: 0 },
    canPrepareDataset: false,
    canTrainModel: false,
    blockers: ['Loading dataset readiness state...'],
  };

  return (
    <div className="space-y-6 text-xs text-slate-900">
      {/* Top Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <BrainCircuit className="w-5 h-5 text-[#1D6FE8]" />
            <h2 className="text-base font-bold text-slate-900">AI Model Training &amp; Dataset Workspace</h2>
          </div>
          <p className="text-slate-600">
            Curate ground-truth labeled telemetry datasets, train Random Forest / GBDT fusion models, evaluate unseen test splits, and manage model version deployments.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={loadingOverview}
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
            Refresh Overview
          </button>
          <button
            type="button"
            onClick={handleExportDataset}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" /> Export Dataset (CSV)
          </button>
        </div>
      </div>

      {successMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Grid: Status Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 shadow-xs">
          <div className="text-slate-500">Active Model Version</div>
          <div className="font-mono font-bold text-slate-900 text-sm truncate">
            {overview?.currentModelVersion ?? snapshot.modelVersion}
          </div>
          <div className="text-[11px] text-slate-500 truncate">{overview?.currentModelName ?? 'D5 Fusion'}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 shadow-xs">
          <div className="text-slate-500">Dataset Records (Live HW)</div>
          <div className="font-mono font-bold text-slate-900 text-sm">
            {counts.totalRealRecords} <span className="text-xs font-normal text-slate-500">({counts.labelledRealRecords} labelled)</span>
          </div>
          <div className="text-[11px] text-slate-500">{counts.unlabelledRealRecords} records awaiting operator ground-truth</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 shadow-xs">
          <div className="text-slate-500">Grouped Dataset Splits</div>
          <div className="font-mono font-bold text-slate-900 text-sm">
            Tr: {counts.trainSize} · Val: {counts.validationSize} · Test: {counts.testSize}
          </div>
          <div className="text-[11px] text-slate-500">Leakage-free grouped by test run ID</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 shadow-xs">
          <div className="text-slate-500">Model Status</div>
          <div className="flex items-center gap-2 mt-0.5">
            <span
              className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold border ${
                overview?.modelStatus === 'TRAINED'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : overview?.modelStatus === 'TRAINING'
                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                    : 'bg-amber-50 text-amber-900 border-amber-200'
              }`}
            >
              {overview?.modelStatus ?? 'NOT_TRAINED'}
            </span>
            <span className="font-mono text-[11px] text-slate-500">
              {overview?.evaluationStatus ?? 'NOT_EVALUATED'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 truncate">
            {overview?.lastTrainingDate ? `Trained ${new Date(overview.lastTrainingDate).toLocaleDateString()}` : 'Awaiting training run'}
          </div>
        </div>
      </div>

      {/* Step-by-Step Workflow & Blockers */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#1D6FE8]" />
          <span>Step-by-Step GBDT / Random Forest Training Workflow</span>
        </h3>

        {readiness.blockers.length > 0 ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-2 text-amber-900">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <span>Training Blockers Detected:</span>
            </div>
            <ul className="list-disc pl-5 space-y-1 font-mono text-[11px]">
              {readiness.blockers.map((b, idx) => (
                <li key={idx}>{b}</li>
              ))}
            </ul>
            <div className="text-[11px] text-amber-800 pt-1">
              Note: At least {readiness.minRequiredLabelled} labelled real hardware observations across {readiness.minRequiredClasses} distinct classes are required before training. Use CSV import below or capture test observations from the Devices / Events pages.
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Dataset requirements satisfied! Ready to prepare splits, train classifier, and evaluate model performance.</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          {/* Step 1: Dataset Preparation */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50">
            <div className="font-semibold text-slate-900">Step 1 – Prepare Grouped Splits</div>
            <p className="text-slate-600">
              Isolate records by independent test run ID to prevent data leakage across training, validation, and test sets.
            </p>
            <button
              type="button"
              disabled={busyAction || !readiness.canPrepareDataset}
              onClick={() => void handlePrepareDataset()}
              className="w-full py-2 px-3 rounded-lg bg-[#0D2144] text-white font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              {busyAction ? 'Preparing...' : 'Prepare Leakage-Free Dataset'}
            </button>
          </div>

          {/* Step 2: Configure & Train */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50">
            <div className="font-semibold text-slate-900">Step 2 – Train Classifier</div>
            <p className="text-slate-600">
              Run Python GBDT / Random Forest training pipeline with validation hyperparameter tuning and unseen test evaluation.
            </p>
            <button
              type="button"
              disabled={busyAction || !readiness.canTrainModel}
              onClick={() => void handleStartTraining()}
              className="w-full py-2 px-3 rounded-lg bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0] disabled:opacity-50"
            >
              {busyAction ? 'Training in Python...' : 'Run Training Pipeline'}
            </button>
          </div>

          {/* Step 3: Approve & Deploy */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50">
            <div className="font-semibold text-slate-900">Step 3 – Deploy Model</div>
            <p className="text-slate-600">
              Review trained version metrics and promote to active production inference engine (with rollback support).
            </p>
            <div className="text-xs font-mono text-slate-600 pt-1">
              {overview?.models.find((m) => m.status === 'TRAINED') ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    const trained = overview.models.find((m) => m.status === 'TRAINED');
                    if (trained) void handleDeployModel(trained.modelVersion);
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700 disabled:opacity-50"
                >
                  Deploy Latest Trained Model
                </button>
              ) : (
                <span className="text-slate-500">Train a model version first to enable deployment.</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* CSV Dataset Import */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <FileSpreadsheet className="w-4 h-4 text-[#1D6FE8]" />
          <span>Import Labelled CSV Dataset (Excel / CSV support)</span>
        </h3>
        <p className="text-slate-600">
          Paste CSV rows with headers (`event_id`, `tote_id`, `assigned_label`, `rssi_mean_dbm`, `read_count`, `ble_motion_energy`, `ir_passage_confirmed`, etc.) to ingest ground-truth records.
        </p>
        <form onSubmit={handleImportCsvSubmit} className="space-y-3">
          <textarea
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="event_id,tote_id,assigned_label,rssi_mean_dbm,read_count,ble_motion_energy,ir_passage_confirmed&#10;EVT-01,TOTE-01,GENUINE_CROSSING,-55.2,8,0.68,true"
            className="w-full font-mono text-[11px] border border-slate-300 rounded-lg p-3 bg-slate-50"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={importingCsv || !csvText.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0] disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              {importingCsv ? 'Validating & Importing...' : 'Import Dataset CSV'}
            </button>
          </div>
        </form>
      </div>

      {/* Training History Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <Layers className="w-4 h-4 text-slate-700" />
          <span>Training Run History &amp; Model Versions</span>
        </h3>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="py-2.5 px-3">Model Version / Run</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Splits (Tr / Val / Test)</th>
                <th className="py-2.5 px-3">Trained At</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
              {overview?.models.map((m) => (
                <tr key={m.modelVersion} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-slate-900">{m.modelVersion}</div>
                    <div className="text-slate-500 text-[10px]">{m.modelName} ({m.algorithm})</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                        m.status === 'DEPLOYED'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : m.status === 'TRAINED'
                            ? 'bg-blue-50 text-blue-800 border-blue-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {m.status}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700">
                    {m.validationMetrics ? `${m.validationMetrics.sampleCount} val / ${m.testMetrics?.sampleCount ?? 0} test` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-slate-500">
                    {new Date(m.trainedAt).toLocaleString('en-US', { hour12: false })}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {m.status !== 'DEPLOYED' && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleDeployModel(m.modelVersion)}
                        className="px-2.5 py-1 rounded bg-[#1D6FE8] text-white font-sans text-[11px] font-medium hover:bg-[#175AC0]"
                      >
                        Deploy
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {overview?.models.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500 font-sans">
                    No training runs or model versions recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
