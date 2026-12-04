import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileCheck2,
  GitBranch,
  History,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Tag,
  Upload,
  XCircle,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import type {
  DashboardSnapshot,
  GroundTruthClassLabel,
  LabelAuditRecord,
  MlAuthSessionInfo,
  MlOperatorRole,
  ModelEvaluationMetrics,
  ModelVersionRecord,
  SensorObservationRecord,
  TrainingHyperparameters,
  TrainingOverviewSnapshot,
} from '../types/telemetry.ts';

type TrainingTab = 'dataset' | 'labelling' | 'train' | 'evaluation';

const LABEL_OPTIONS: GroundTruthClassLabel[] = ['GENUINE_CROSSING', 'STATIONARY_STRAY', 'UNCERTAIN'];

function fmtDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-US', { hour12: false });
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

function labelBadgeClass(label: string | null | undefined): string {
  if (label === 'GENUINE_CROSSING') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (label === 'STATIONARY_STRAY') return 'bg-slate-100 text-slate-700 border-slate-300';
  if (label === 'UNCERTAIN') return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-slate-50 text-slate-500 border-slate-200';
}

function statusBadgeClass(status: string): string {
  if (status === 'TRAINED' || status === 'DEPLOYED' || status === 'EVALUATED' || status === 'VALID') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (status === 'TRAINING') return 'bg-blue-50 text-[#1D6FE8] border-blue-200';
  if (status === 'FAILED' || status === 'INVALID') return 'bg-red-50 text-red-700 border-red-200';
  if (status === 'INCOMPLETE_SENSORS' || status === 'ARCHIVED') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

const ConfusionMatrixCard: React.FC<{ metrics: ModelEvaluationMetrics; title: string }> = ({ metrics, title }) => {
  const { labels, matrix } = metrics.confusionMatrix;
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
          <p className="text-xs text-slate-500 font-mono">
            n = {metrics.sampleCount} · Evaluated {fmtDateTime(metrics.evaluatedAt)}
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-md bg-blue-50 border border-blue-200 text-xs font-mono font-semibold text-[#1D6FE8]">
          Acc {fmtPct(metrics.accuracy)} · F1 {fmtPct(metrics.macroF1)}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[11px] text-slate-500">Macro Precision</div>
          <div className="font-mono font-semibold text-slate-900 mt-0.5">{fmtPct(metrics.macroPrecision)}</div>
        </div>
        <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[11px] text-slate-500">Macro Recall</div>
          <div className="font-mono font-semibold text-slate-900 mt-0.5">{fmtPct(metrics.macroRecall)}</div>
        </div>
        <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[11px] text-slate-500">False Accept (FAR)</div>
          <div className="font-mono font-semibold text-slate-900 mt-0.5">{fmtPct(metrics.falseAcceptanceRate)}</div>
        </div>
        <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[11px] text-slate-500">False Reject (FRR)</div>
          <div className="font-mono font-semibold text-slate-900 mt-0.5">{fmtPct(metrics.falseRejectionRate)}</div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="py-1.5 px-2 text-left font-medium">Actual \ Predicted</th>
              {labels.map((lbl) => (
                <th key={lbl} className="py-1.5 px-2 text-center font-mono text-[11px]">
                  {lbl.replace('_', ' ')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((rowLbl, rIdx) => (
              <tr key={rowLbl} className="border-b border-slate-100">
                <td className="py-1.5 px-2 font-mono text-[11px] font-medium text-slate-800">{rowLbl}</td>
                {labels.map((colLbl, cIdx) => {
                  const val = matrix[rIdx]?.[cIdx] ?? 0;
                  const isDiag = rIdx === cIdx;
                  return (
                    <td
                      key={colLbl}
                      className={`py-1.5 px-2 text-center font-mono font-semibold ${
                        isDiag ? 'bg-emerald-50/70 text-emerald-800' : val > 0 ? 'bg-amber-50/70 text-amber-800' : 'text-slate-400'
                      }`}
                    >
                      {val}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="py-1 px-2 text-left font-medium">Class</th>
              <th className="py-1 px-2 text-right font-medium">Support</th>
              <th className="py-1 px-2 text-right font-medium">Precision</th>
              <th className="py-1 px-2 text-right font-medium">Recall</th>
              <th className="py-1 px-2 text-right font-medium">F1 Score</th>
            </tr>
          </thead>
          <tbody>
            {metrics.perClass.map((pc) => (
              <tr key={pc.label} className="border-b border-slate-100">
                <td className="py-1 px-2 font-mono text-[11px] text-slate-800">{pc.label}</td>
                <td className="py-1 px-2 text-right font-mono">{pc.support}</td>
                <td className="py-1 px-2 text-right font-mono">{fmtPct(pc.precision)}</td>
                <td className="py-1 px-2 text-right font-mono">{fmtPct(pc.recall)}</td>
                <td className="py-1 px-2 text-right font-mono font-semibold">{fmtPct(pc.f1Score)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const TrainingPage: React.FC<{
  snapshot: DashboardSnapshot;
  firebaseUser: FirebaseUser | null;
  onSignInGoogle: () => Promise<void>;
  onRefreshSnapshot: () => Promise<void>;
}> = ({ snapshot, firebaseUser, onSignInGoogle, onRefreshSnapshot }) => {
  const [activeTab, setActiveTab] = useState<TrainingTab>('dataset');
  const [overview, setOverview] = useState<TrainingOverviewSnapshot | null>(null);
  const [observations, setObservations] = useState<SensorObservationRecord[]>([]);
  const [auditHistory, setAuditHistory] = useState<LabelAuditRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Auth & RBAC state (in-memory Bearer token for local operator auth, or Firebase ID token)
  const [localBearerToken, setLocalBearerToken] = useState<string | null>(null);
  const [hasLocalOperators, setHasLocalOperators] = useState(false);
  const [authSession, setAuthSession] = useState<MlAuthSessionInfo>({
    authenticated: false,
    operatorId: null,
    operatorName: null,
    email: null,
    role: 'VIEWER',
    authProvider: 'ANONYMOUS',
    canLabel: false,
    canTrain: false,
    canDeploy: false,
  });
  const [showAuthPanel, setShowAuthPanel] = useState(false);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [operatorsList, setOperatorsList] = useState<
    Array<{ operatorId: string; email: string | null; operatorName: string; role: MlOperatorRole; createdAt: string }>
  >([]);
  const [showRoleManager, setShowRoleManager] = useState(false);

  // Dataset filters
  const [filterToteId, setFilterToteId] = useState('');
  const [filterEventId, setFilterEventId] = useState('');
  const [filterLabel, setFilterLabel] = useState('ALL');
  const [filterDate, setFilterDate] = useState('');
  const [filterSensorAvail, setFilterSensorAvail] = useState('ALL');
  const [filterLabelStatus, setFilterLabelStatus] = useState('ALL');

  // Capture physical observation modal
  const [showCaptureForm, setShowCaptureForm] = useState(false);
  const [capToteId, setCapToteId] = useState('TOTE-LIVE-01');
  const [capEpc, setCapEpc] = useState('');
  const [capRssiMax, setCapRssiMax] = useState('-56');
  const [capReadCount, setCapReadCount] = useState('5');
  const [capAntSeq, setCapAntSeq] = useState('ANT-1 -> ANT-3');
  const [capBleId, setCapBleId] = useState('');
  const [capBleMotion, setCapBleMotion] = useState('');
  const [capBleFresh, setCapBleFresh] = useState('');
  const [capMapConf, setCapMapConf] = useState('');
  const [capIrConfirmed, setCapIrConfirmed] = useState<'MISSING' | 'true' | 'false'>('MISSING');
  const [capIrDir, setCapIrDir] = useState('INBOUND');
  const [capTestRunId, setCapTestRunId] = useState('TEST-SESSION-01');

  // CSV Import modal
  const [showImportForm, setShowImportForm] = useState(false);
  const [importCsvText, setImportCsvText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Ground-Truth Labelling form
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [gtLabel, setGtLabel] = useState<GroundTruthClassLabel>('GENUINE_CROSSING');
  const [gtCondition, setGtCondition] = useState('');
  const [gtEvidence, setGtEvidence] = useState('');
  const [gtNotes, setGtNotes] = useState('');
  const [gtCorrectionReason, setGtCorrectionReason] = useState('');

  // Training Config & Hyperparameters
  const [modelName, setModelName] = useState('D5 Cross-Modal GBDT Fusion');
  const [trainNotes, setTrainNotes] = useState('Real warehouse dock-door sensor fusion dataset');
  const [hyperparams, setHyperparams] = useState<TrainingHyperparameters>({
    nEstimators: 24,
    learningRate: 0.14,
    maxDepth: 3,
    l2Regularization: 1.2,
    minSamplesLeaf: 2,
    trainRatio: 0.6,
    valRatio: 0.2,
    testRatio: 0.2,
    tuneHyperparameters: true,
  });

  // Model Inspection & Deployment Approval
  const [selectedModelVer, setSelectedModelVer] = useState<string>('');
  const [deployReason, setDeployReason] = useState('Reviewed validation and unseen test evaluation metrics; approved for production portal fusion');

  const resolveBearerHeader = useCallback(async (): Promise<Record<string, string>> => {
    if (localBearerToken) {
      return { Authorization: `Bearer ${localBearerToken}` };
    }
    if (firebaseUser) {
      const idToken = await firebaseUser.getIdToken();
      return { Authorization: `Bearer ${idToken}` };
    }
    return {};
  }, [localBearerToken, firebaseUser]);

  const loadAuthMe = useCallback(async () => {
    try {
      const headers = await resolveBearerHeader();
      const res = await fetch('/api/training/auth/me', { headers });
      if (!res.ok) return;
      const data = (await res.json()) as { session: MlAuthSessionInfo; hasLocalOperators: boolean };
      setAuthSession(data.session);
      setHasLocalOperators(data.hasLocalOperators);
    } catch {
      // Ignore auth check errors
    }
  }, [resolveBearerHeader]);

  const loadAll = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (filterToteId.trim()) qs.set('toteId', filterToteId.trim());
      if (filterEventId.trim()) qs.set('eventId', filterEventId.trim());
      if (filterLabel !== 'ALL') qs.set('label', filterLabel);
      if (filterDate.trim()) qs.set('collectionDate', filterDate.trim());
      if (filterSensorAvail !== 'ALL') qs.set('sensorAvailability', filterSensorAvail);
      if (filterLabelStatus !== 'ALL') qs.set('labelStatus', filterLabelStatus);

      const [ovRes, obsRes, audRes] = await Promise.all([
        fetch('/api/training/overview'),
        fetch(`/api/training/observations?${qs.toString()}`),
        fetch('/api/training/labels/audit?limit=80'),
      ]);

      if (ovRes.ok) {
        const ovData = (await ovRes.json()) as TrainingOverviewSnapshot;
        setOverview(ovData);
        if (!selectedModelVer && ovData.models.length > 0) {
          setSelectedModelVer(ovData.deployedModelVersion ?? ovData.models[0].modelVersion);
        }
      }
      if (obsRes.ok) {
        const obsData = (await obsRes.json()) as { observations: SensorObservationRecord[] };
        setObservations(obsData.observations);
      }
      if (audRes.ok) {
        const audData = (await audRes.json()) as { auditHistory: LabelAuditRecord[] };
        setAuditHistory(audData.auditHistory);
      }
    } finally {
      setLoading(false);
    }
  }, [filterToteId, filterEventId, filterLabel, filterDate, filterSensorAvail, filterLabelStatus, selectedModelVer]);

  useEffect(() => {
    void loadAuthMe();
  }, [loadAuthMe]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const authRequest = async (url: string, options: RequestInit = {}) => {
    const authHeaders = await resolveBearerHeader();
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
        ...(options.headers || {}),
      },
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(String(data.error || `Request failed (${res.status})`));
    }
    return data;
  };

  const handleLocalSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('auth');
    setNotice(null);
    try {
      const res = await fetch('/api/training/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: authEmail,
          password: authPassword,
          operatorName: authName || undefined,
        }),
      });
      const data = (await res.json()) as { token?: string; session?: MlAuthSessionInfo; error?: string };
      if (!res.ok || !data.token || !data.session) {
        throw new Error(data.error || 'Operator sign-in failed');
      }
      setLocalBearerToken(data.token);
      setAuthSession(data.session);
      setHasLocalOperators(true);
      setAuthPassword('');
      setShowAuthPanel(false);
      setNotice({ kind: 'ok', text: `Signed in as ${data.session.operatorName} (${data.session.role}).` });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Sign-in failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleLocalSignOut = async () => {
    if (localBearerToken) {
      try {
        await fetch('/api/training/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${localBearerToken}` },
        });
      } catch {
        // Ignore logout failure
      }
      setLocalBearerToken(null);
      await loadAuthMe();
    }
  };

  const handleLoadOperators = async () => {
    try {
      const data = (await authRequest('/api/training/auth/operators')) as {
        operators: typeof operatorsList;
      };
      setOperatorsList(data.operators);
      setShowRoleManager((v) => !v);
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to load operators' });
    }
  };

  const handleChangeOperatorRole = async (operatorId: string, role: MlOperatorRole) => {
    try {
      const data = (await authRequest(`/api/training/auth/operators/${encodeURIComponent(operatorId)}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role }),
      })) as { operators: typeof operatorsList };
      setOperatorsList(data.operators);
      await loadAuthMe();
      setNotice({ kind: 'ok', text: `Updated operator role to ${role}.` });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Role update failed' });
    }
  };

  const handleCaptureObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('capture');
    setNotice(null);
    try {
      await authRequest('/api/training/observations/capture', {
        method: 'POST',
        body: JSON.stringify({
          toteId: capToteId,
          rfidEpc: capEpc,
          rfidRssiMaxDbm: capRssiMax ? Number(capRssiMax) : null,
          rfidReadCount: capReadCount ? Number(capReadCount) : null,
          rfidAntennaSequence: capAntSeq || null,
          bleDeviceId: capBleId || null,
          bleMotionEnergy: capBleMotion !== '' ? Number(capBleMotion) : null,
          blePacketFreshnessSec: capBleFresh !== '' ? Number(capBleFresh) : null,
          epcBleMappingConfidence: capMapConf !== '' ? Number(capMapConf) : null,
          irPassageConfirmed: capIrConfirmed === 'MISSING' ? null : capIrConfirmed === 'true',
          irGateSequence:
            capIrConfirmed === 'true'
              ? capIrDir === 'OUTBOUND'
                ? 'IR-GATE-2 -> IR-GATE-1'
                : 'IR-GATE-1 -> IR-GATE-2'
              : null,
          irDirection: capIrConfirmed === 'MISSING' ? null : capIrDir,
          testRunId: capTestRunId || null,
          dataSource: 'WAREHOUSE_PHYSICAL_TEST',
        }),
      });
      setShowCaptureForm(false);
      setCapEpc('');
      await loadAll();
      setNotice({ kind: 'ok', text: 'Real hardware test observation saved (missing BLE/IR preserved as null).' });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Capture failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('import');
    setNotice(null);
    try {
      const data = (await authRequest('/api/training/datasets/import', {
        method: 'POST',
        body: JSON.stringify({ csvText: importCsvText }),
      })) as { importedCount: number; skippedDuplicates: number; errors: string[] };
      setShowImportForm(false);
      setImportCsvText('');
      await loadAll();
      const errSummary = data.errors.length > 0 ? ` (${data.errors.length} row notices: ${data.errors[0]})` : '';
      setNotice({
        kind: 'ok',
        text: `Imported ${data.importedCount} records, skipped ${data.skippedDuplicates} duplicates.${errSummary}`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'CSV import failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCsvFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportCsvText(text);
    setShowImportForm(true);
  };

  const handleExportCsv = () => {
    const qs = new URLSearchParams();
    if (filterToteId.trim()) qs.set('toteId', filterToteId.trim());
    if (filterEventId.trim()) qs.set('eventId', filterEventId.trim());
    if (filterLabel !== 'ALL') qs.set('label', filterLabel);
    if (filterDate.trim()) qs.set('collectionDate', filterDate.trim());
    qs.set('labelStatus', filterLabelStatus === 'ALL' ? 'ALL' : 'LABELLED');
    window.location.assign(`/api/training/datasets/export?${qs.toString()}`);
  };

  const selectedObs = useMemo(
    () => observations.find((o) => o.eventId === selectedEventId) ?? observations[0] ?? null,
    [observations, selectedEventId]
  );

  useEffect(() => {
    if (!selectedObs) return;
    if (selectedObs.groundTruth) {
      setGtLabel(selectedObs.groundTruth.assignedLabel);
      setGtCondition(selectedObs.groundTruth.verifiedPhysicalCondition);
      setGtEvidence(selectedObs.groundTruth.supportingEvidence);
      setGtNotes(selectedObs.groundTruth.reviewNotes);
    } else {
      setGtCondition('');
      setGtEvidence('');
      setGtNotes('');
      setGtCorrectionReason('');
    }
  }, [selectedObs]);

  const handleAssignLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedObs) return;
    setBusyAction('label');
    setNotice(null);
    try {
      await authRequest('/api/training/labels', {
        method: 'POST',
        body: JSON.stringify({
          eventId: selectedObs.eventId,
          assignedLabel: gtLabel,
          verifiedPhysicalCondition: gtCondition,
          supportingEvidence: gtEvidence,
          reviewNotes: gtNotes,
          correctionReason: gtCorrectionReason || undefined,
        }),
      });
      await loadAll();
      setNotice({ kind: 'ok', text: `Ground-truth label ${gtLabel} recorded with audit trail for ${selectedObs.eventId}.` });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Labelling failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrepareDataset = async () => {
    setBusyAction('prepare');
    setNotice(null);
    try {
      const data = (await authRequest('/api/training/datasets/prepare', {
        method: 'POST',
        body: JSON.stringify({
          trainRatio: hyperparams.trainRatio,
          valRatio: hyperparams.valRatio,
          testRatio: hyperparams.testRatio,
          notes: trainNotes,
        }),
      })) as { manifest: { datasetVersionId: string; trainCount: number; validationCount: number; testCount: number } };
      await loadAll();
      setNotice({
        kind: 'ok',
        text: `Prepared leakage-free dataset ${data.manifest.datasetVersionId} (Train ${data.manifest.trainCount} / Val ${data.manifest.validationCount} / Test ${data.manifest.testCount}).`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Dataset preparation failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTrainModel = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('train');
    setNotice(null);
    try {
      const data = (await authRequest('/api/training/train', {
        method: 'POST',
        body: JSON.stringify({
          modelName,
          hyperparameters: hyperparams,
          notes: trainNotes,
        }),
      })) as { modelVersion: string; validationMetrics: ModelEvaluationMetrics; testMetrics: ModelEvaluationMetrics };
      setSelectedModelVer(data.modelVersion);
      await loadAll();
      setActiveTab('evaluation');
      setNotice({
        kind: 'ok',
        text: `Trained ${data.modelVersion} (Val Acc ${fmtPct(data.validationMetrics.accuracy)}, Test Acc ${fmtPct(data.testMetrics.accuracy)}). Review metrics before manual deployment.`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Model training failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeployOrRollback = async (version: string, mode: 'deploy' | 'rollback') => {
    setBusyAction('deploy');
    setNotice(null);
    try {
      await authRequest(`/api/training/models/${encodeURIComponent(version)}/${mode}`, {
        method: 'POST',
        body: JSON.stringify({ reason: deployReason }),
      });
      await Promise.all([loadAll(), onRefreshSnapshot()]);
      setNotice({
        kind: 'ok',
        text: `${mode === 'rollback' ? 'Rolled back' : 'Deployed'} model ${version} to live D5 inference engine.`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : `${mode} failed` });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevertBaseline = async () => {
    setBusyAction('undeploy');
    setNotice(null);
    try {
      await authRequest('/api/training/models/undeploy', {
        method: 'POST',
        body: JSON.stringify({ reason: deployReason || 'Reverted to baseline reference model' }),
      });
      await Promise.all([loadAll(), onRefreshSnapshot()]);
      setNotice({ kind: 'ok', text: 'Reverted active fusion engine to baseline gbdt-fusion-v1.4.0.' });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Revert failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const selectedModel: ModelVersionRecord | null = useMemo(() => {
    if (!overview || overview.models.length === 0) return null;
    return overview.models.find((m) => m.modelVersion === selectedModelVer) ?? overview.models[0];
  }, [overview, selectedModelVer]);

  const workflowSteps = useMemo(() => {
    const c = overview?.counts;
    const hasObs = (c?.totalRealRecords ?? 0) > 0;
    const hasReadyLabels = overview?.readiness.canPrepareDataset ?? false;
    const hasSplits = (c?.trainSize ?? 0) > 0 && (c?.validationSize ?? 0) > 0 && (c?.testSize ?? 0) > 0;
    const hasTrained = (overview?.models.length ?? 0) > 0;
    const hasEval = overview?.evaluationStatus === 'EVALUATED';
    const hasDeployed = Boolean(overview?.deployedModelVersion);

    return [
      { step: 1, title: 'Collect Sensor Data', done: hasObs, tab: 'dataset' as TrainingTab },
      { step: 2, title: 'Review & Label Events', done: hasReadyLabels, tab: 'labelling' as TrainingTab },
      { step: 3, title: 'Prepare Dataset', done: hasSplits, tab: 'train' as TrainingTab },
      { step: 4, title: 'Configure Training', done: hasTrained, tab: 'train' as TrainingTab },
      { step: 5, title: 'Train Model', done: hasTrained, tab: 'train' as TrainingTab },
      { step: 6, title: 'Evaluate Model', done: hasEval, tab: 'evaluation' as TrainingTab },
      { step: 7, title: 'Approve & Deploy', done: hasDeployed, tab: 'evaluation' as TrainingTab },
    ];
  }, [overview]);

  if (loading && !overview) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
        Loading AI Model Training &amp; Sensor Dataset Management workspace...
      </div>
    );
  }

  const ov = overview!;

  return (
    <div className="space-y-5">
      {/* 1. RBAC & Operator Access Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#0D2144] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  {authSession.authenticated
                    ? authSession.operatorName || authSession.email
                    : 'Read-Only Viewer Mode'}
                </span>
                <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-100 text-[11px] font-mono font-semibold text-slate-800">
                  Role: {authSession.role}
                </span>
                {authSession.authenticated && (
                  <span className="text-[11px] font-mono text-slate-500">
                    via {authSession.authProvider}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Permissions: Label ({authSession.canLabel ? 'Allowed' : 'Blocked'}) · Train (
                {authSession.canTrain ? 'Allowed' : 'Blocked'}) · Deploy (
                {authSession.canDeploy ? 'Allowed' : 'Blocked'})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {authSession.role === 'ADMIN' && (
              <button
                type="button"
                onClick={() => void handleLoadOperators()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Manage Operator Roles
              </button>
            )}
            {!firebaseUser && (
              <button
                type="button"
                onClick={() => void onSignInGoogle()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Sign in with Google
              </button>
            )}
            {localBearerToken ? (
              <button
                type="button"
                onClick={() => void handleLocalSignOut()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Sign Out Local Session
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowAuthPanel((v) => !v)}
                className="px-3 py-1.5 rounded-lg bg-[#1D6FE8] text-white text-xs font-medium hover:bg-[#175AC0]"
              >
                {hasLocalOperators ? 'Operator Sign In' : 'Claim Admin / Operator Access'}
              </button>
            )}
          </div>
        </div>

        {showAuthPanel && (
          <form onSubmit={handleLocalSignIn} className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
            <input
              type="email"
              required
              placeholder="Operator email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Password (min 6 chars)"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
            />
            <input
              type="text"
              placeholder={hasLocalOperators ? 'Display name (if new)' : 'Admin name (first-run setup)'}
              value={authName}
              onChange={(e) => setAuthName(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
            />
            <button
              type="submit"
              disabled={busyAction === 'auth'}
              className="px-3 py-1.5 rounded-lg bg-[#0D2144] text-white font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              {busyAction === 'auth' ? 'Verifying...' : hasLocalOperators ? 'Authenticate Operator' : 'Create Admin Session'}
            </button>
          </form>
        )}

        {showRoleManager && operatorsList.length > 0 && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="text-xs font-semibold text-slate-800">Registered ML Pipeline Operators</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
              {operatorsList.map((op) => (
                <div key={op.operatorId} className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{op.operatorName}</div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">{op.email || op.operatorId}</div>
                  </div>
                  <select
                    value={op.role}
                    onChange={(e) => void handleChangeOperatorRole(op.operatorId, e.target.value as MlOperatorRole)}
                    className="px-2 py-1 rounded border border-slate-300 bg-white font-mono text-[11px]"
                  >
                    <option value="ADMIN">ADMIN</option>
                    <option value="ML_ENGINEER">ML_ENGINEER</option>
                    <option value="OPERATOR">OPERATOR</option>
                    <option value="VIEWER">VIEWER</option>
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
            notice.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      {/* 2. AI Model Training Dashboard Overview Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Active Model &amp; Version</span>
            <span className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${statusBadgeClass(ov.modelStatus)}`}>
              {ov.modelStatus === 'NOT_TRAINED'
                ? 'Not Trained'
                : ov.modelStatus === 'TRAINING'
                  ? 'Training'
                  : ov.modelStatus === 'TRAINED'
                    ? 'Trained'
                    : 'Failed'}
            </span>
          </div>
          <div className="text-sm font-bold text-slate-900">{ov.currentModelName}</div>
          <div className="text-xs font-mono text-[#1D6FE8]">{ov.currentModelVersion}</div>
          <div className="text-[11px] text-slate-500">
            Deployed: <span className="font-mono text-slate-700">{ov.deployedModelVersion ?? 'None (Baseline Rules)'}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Real Warehouse Dataset</span>
            <Database className="w-4 h-4 text-slate-400" />
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-1.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-base font-bold font-mono text-slate-900">{ov.counts.totalRealRecords}</div>
              <div className="text-[10px] text-slate-500">Total</div>
            </div>
            <div className="p-1.5 rounded bg-emerald-50/70 border border-emerald-200">
              <div className="text-base font-bold font-mono text-emerald-700">{ov.counts.labelledRealRecords}</div>
              <div className="text-[10px] text-emerald-700">Labelled</div>
            </div>
            <div className="p-1.5 rounded bg-amber-50/70 border border-amber-200">
              <div className="text-base font-bold font-mono text-amber-800">{ov.counts.unlabelledRealRecords}</div>
              <div className="text-[10px] text-amber-800">Unlabelled</div>
            </div>
          </div>
          <div className="text-[11px] text-slate-500 font-mono">
            Missing BLE: {ov.counts.missingBleCount} · Missing IR: {ov.counts.missingIrCount}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Dataset Split Sizes</span>
            <GitBranch className="w-4 h-4 text-slate-400" />
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-1.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-base font-bold font-mono text-slate-900">{ov.counts.trainSize}</div>
              <div className="text-[10px] text-slate-500">Train</div>
            </div>
            <div className="p-1.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-base font-bold font-mono text-slate-900">{ov.counts.validationSize}</div>
              <div className="text-[10px] text-slate-500">Validation</div>
            </div>
            <div className="p-1.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-base font-bold font-mono text-slate-900">{ov.counts.testSize}</div>
              <div className="text-[10px] text-slate-500">Test</div>
            </div>
          </div>
          <div className="text-[11px] text-slate-500">
            {ov.latestDatasetManifest
              ? `Split by ${ov.latestDatasetManifest.groupSplitBy}`
              : 'No dataset split prepared yet'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Evaluation &amp; Last Training</span>
            <span className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${statusBadgeClass(ov.evaluationStatus)}`}>
              {ov.evaluationStatus === 'EVALUATED'
                ? 'Evaluated'
                : ov.evaluationStatus === 'FAILED'
                  ? 'Failed'
                  : 'Not Evaluated'}
            </span>
          </div>
          <div className="text-xs font-mono text-slate-900">
            Last Run: {ov.lastTrainingDate ? fmtDateTime(ov.lastTrainingDate) : 'No training run completed'}
          </div>
          <div className="text-[11px] text-slate-600 font-mono">
            {ov.models[0]?.testMetrics
              ? `Latest Test Acc: ${fmtPct(ov.models[0].testMetrics.accuracy)} · F1: ${fmtPct(ov.models[0].testMetrics.macroF1)}`
              : 'Accuracy unavailable until real model training succeeds'}
          </div>
          <div className="text-[11px] text-slate-500">
            Active Stream Mode: <span className="font-mono">{snapshot.operatingMode}</span>
          </div>
        </div>
      </div>

      {/* Data Integrity & Missing Data / Incomplete Training Banner */}
      {ov.readiness.blockers.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-950 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-amber-900">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Model Training Incomplete — Real Labelled Warehouse Data Required</span>
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-amber-900">
            {ov.readiness.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <p className="text-[11px] text-amber-800">
            Demo simulation events are strictly isolated from this dataset. Real observations with unavailable BLE or IR keep missing fields explicitly null.
          </p>
        </div>
      )}

      {/* 3. Step-by-Step Guided Workflow (Steps 1–7) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            D5 Real AI Training Workflow
          </h3>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 text-xs text-[#1D6FE8] font-medium hover:underline"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh State
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {workflowSteps.map((s) => (
            <button
              key={s.step}
              type="button"
              onClick={() => setActiveTab(s.tab)}
              className={`text-left p-2.5 rounded-lg border transition-colors ${
                s.done
                  ? 'border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50'
                  : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-mono">
                <span className="text-slate-500">STEP {s.step}</span>
                {s.done ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <span className="w-2 h-2 rounded-full bg-slate-300" />
                )}
              </div>
              <div className="text-xs font-semibold text-slate-900 mt-1">{s.title}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {(
          [
            { id: 'dataset', label: `Dataset & Collection (${ov.counts.totalRealRecords})` },
            { id: 'labelling', label: `Ground-Truth Labelling (${ov.counts.labelledRealRecords}/${ov.counts.totalRealRecords})` },
            { id: 'train', label: `Prepare & Train (${ov.runs.length} runs)` },
            { id: 'evaluation', label: `Evaluation & Versions (${ov.models.length} models)` },
          ] as Array<{ id: TrainingTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === tab.id
                ? 'bg-[#0D2144] text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: DATASET & COLLECTION */}
      {activeTab === 'dataset' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Filter Tote ID..."
                  value={filterToteId}
                  onChange={(e) => setFilterToteId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs w-36"
                />
                <input
                  type="text"
                  placeholder="Filter Event ID..."
                  value={filterEventId}
                  onChange={(e) => setFilterEventId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs w-40"
                />
                <input
                  type="date"
                  value={filterDate}
                  onChange={(e) => setFilterDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
                <select
                  value={filterLabel}
                  onChange={(e) => setFilterLabel(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="ALL">All Labels</option>
                  {LABEL_OPTIONS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
                <select
                  value={filterSensorAvail}
                  onChange={(e) => setFilterSensorAvail(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="ALL">All Sensors</option>
                  <option value="FULL_MULTIMODAL">Full (RFID+BLE+IR)</option>
                  <option value="MISSING_BLE">Missing BLE</option>
                  <option value="MISSING_IR">Missing IR</option>
                  <option value="RFID_ONLY">RFID Only</option>
                </select>
                <select
                  value={filterLabelStatus}
                  onChange={(e) => setFilterLabelStatus(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="ALL">All Label Status</option>
                  <option value="LABELLED">Labelled Only</option>
                  <option value="UNLABELLED">Unlabelled Only</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => void handleCsvFileUpload(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={!authSession.canLabel}
                  onClick={() => setShowCaptureForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D6FE8] text-white text-xs font-medium hover:bg-[#175AC0] disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Record Test Observation
                </button>
                <button
                  type="button"
                  disabled={!authSession.canLabel}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </div>
            </div>

            {showCaptureForm && (
              <form onSubmit={handleCaptureObservation} className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/40 space-y-3 text-xs">
                <div className="font-semibold text-slate-900">
                  Capture Real Warehouse Test Observation (Leave unavailable BLE or IR blank — never fabricated)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-slate-600">Tote ID *</span>
                    <input required value={capToteId} onChange={(e) => setCapToteId(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">UHF EPC *</span>
                    <input required placeholder="E280..." value={capEpc} onChange={(e) => setCapEpc(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">RSSI Max (dBm)</span>
                    <input type="number" step="0.1" value={capRssiMax} onChange={(e) => setCapRssiMax(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">Read Count</span>
                    <input type="number" value={capReadCount} onChange={(e) => setCapReadCount(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">Antenna Sequence</span>
                    <input value={capAntSeq} onChange={(e) => setCapAntSeq(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">Test Session / Run ID</span>
                    <input value={capTestRunId} onChange={(e) => setCapTestRunId(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">BLE Device ID (blank if missing)</span>
                    <input placeholder="MAC / ID" value={capBleId} onChange={(e) => setCapBleId(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">BLE Motion Energy g (blank if missing)</span>
                    <input type="number" step="0.001" value={capBleMotion} onChange={(e) => setCapBleMotion(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">BLE Freshness sec</span>
                    <input type="number" step="0.1" value={capBleFresh} onChange={(e) => setCapBleFresh(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">EPC-BLE Mapping Conf (0-1)</span>
                    <input type="number" step="0.01" min="0" max="1" value={capMapConf} onChange={(e) => setCapMapConf(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">IR Passage Confirmed</span>
                    <select value={capIrConfirmed} onChange={(e) => setCapIrConfirmed(e.target.value as 'MISSING' | 'true' | 'false')} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white">
                      <option value="MISSING">Missing / Not Attached</option>
                      <option value="true">Confirmed (True)</option>
                      <option value="false">Not Triggered (False)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">IR Direction</span>
                    <select disabled={capIrConfirmed === 'MISSING'} value={capIrDir} onChange={(e) => setCapIrDir(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white disabled:opacity-50">
                      <option value="INBOUND">INBOUND</option>
                      <option value="OUTBOUND">OUTBOUND</option>
                      <option value="NONE">NONE</option>
                    </select>
                  </label>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button type="button" onClick={() => setShowCaptureForm(false)} className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700">
                    Cancel
                  </button>
                  <button type="submit" disabled={busyAction === 'capture'} className="px-3 py-1.5 rounded bg-[#1D6FE8] text-white font-medium">
                    {busyAction === 'capture' ? 'Saving...' : 'Save Observation'}
                  </button>
                </div>
              </form>
            )}

            {showImportForm && (
              <form onSubmit={handleImportCsv} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">
                    Validated CSV Dataset Import (Required columns: event_id, tote_id, rfid_epc)
                  </span>
                  <button type="button" onClick={() => setShowImportForm(false)} className="text-slate-500 hover:text-slate-800">
                    Close
                  </button>
                </div>
                <textarea
                  rows={5}
                  required
                  value={importCsvText}
                  onChange={(e) => setImportCsvText(e.target.value)}
                  placeholder="Paste CSV content or choose a .csv file above..."
                  className="w-full p-2.5 rounded-lg border border-slate-300 bg-white font-mono text-[11px]"
                />
                <div className="flex justify-end gap-2">
                  <button type="submit" disabled={busyAction === 'import'} className="px-3 py-1.5 rounded bg-[#0D2144] text-white font-medium">
                    {busyAction === 'import' ? 'Validating & Importing...' : 'Validate & Import CSV'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 text-left font-semibold">Dataset / Event</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Tote ID</th>
                    <th className="py-2.5 px-3 text-left font-semibold">RFID Features</th>
                    <th className="py-2.5 px-3 text-left font-semibold">BLE Features</th>
                    <th className="py-2.5 px-3 text-left font-semibold">IR Features</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Ground Truth</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Date / Source</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Validation</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {observations.map((obs) => (
                    <tr key={obs.eventId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono text-[11px]">
                        <div className="font-semibold text-slate-900">{obs.datasetId}</div>
                        <div className="text-slate-500">{obs.eventId}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">{obs.toteId}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                        <div>RSSI: {obs.rfidRssiMaxDbm ?? '—'} dBm · Reads: {obs.rfidReadCount ?? '—'}</div>
                        <div className="text-slate-500">{obs.rfidAntennaSequence || obs.rfidAntennaId || '—'}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">
                        {obs.bleMotionEnergy !== null ? (
                          <div>
                            <div className="text-slate-800">{obs.bleMotionEnergy.toFixed(3)} g</div>
                            <div className="text-slate-500">{obs.bleDeviceId}</div>
                          </div>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800">
                            Missing BLE
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">
                        {obs.irPassageConfirmed !== null ? (
                          <div>
                            <div className="text-slate-800">{obs.irPassageConfirmed ? 'Confirmed' : 'No Gate'}</div>
                            <div className="text-slate-500">{obs.irDirection || obs.irGateSequence || '—'}</div>
                          </div>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600">
                            Missing IR
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${labelBadgeClass(obs.groundTruth?.assignedLabel)}`}>
                          {obs.groundTruth?.assignedLabel ?? 'UNLABELLED'}
                        </span>
                        {obs.splitAssignment && (
                          <div className="text-[10px] font-mono text-slate-500 mt-0.5">Split: {obs.splitAssignment}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        <div className="font-mono text-slate-800">{obs.collectionDate}</div>
                        <div className="text-slate-500">{obs.dataSource}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-mono ${statusBadgeClass(obs.validationStatus)}`}>
                          {obs.validationStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedEventId(obs.eventId);
                            setActiveTab('labelling');
                          }}
                          className="px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          {obs.groundTruth ? 'Review / Edit' : 'Label'}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {observations.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-500">
                        No real warehouse sensor observations match current filters. Switch to Live API mode to collect gateway observations, capture a warehouse test observation, or import a validated CSV dataset.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: GROUND-TRUTH LABELLING & AUDIT HISTORY */}
      {activeTab === 'labelling' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Collected Events for Operator Review</h3>
              <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {observations.map((obs) => {
                  const active = selectedObs?.eventId === obs.eventId;
                  return (
                    <button
                      key={obs.eventId}
                      type="button"
                      onClick={() => setSelectedEventId(obs.eventId)}
                      className={`w-full text-left p-2.5 text-xs transition-colors ${
                        active ? 'bg-blue-50/80 border-l-2 border-l-[#1D6FE8]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">{obs.toteId}</span>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${labelBadgeClass(obs.groundTruth?.assignedLabel)}`}>
                          {obs.groundTruth?.assignedLabel ?? 'UNLABELLED'}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 truncate mt-0.5">{obs.eventId}</div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        RSSI {obs.rfidRssiMaxDbm ?? '—'} dBm · BLE {obs.bleMotionEnergy !== null ? `${obs.bleMotionEnergy.toFixed(2)}g` : 'Missing'} · IR{' '}
                        {obs.irPassageConfirmed !== null ? (obs.irPassageConfirmed ? 'Confirmed' : 'False') : 'Missing'}
                      </div>
                    </button>
                  );
                })}
                {observations.length === 0 && (
                  <div className="p-6 text-center text-xs text-slate-500">No observations available for labelling yet.</div>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 space-y-4">
              {selectedObs ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Manual Ground-Truth Verification — {selectedObs.toteId}
                      </h3>
                      <p className="text-xs font-mono text-slate-500">{selectedObs.eventId}</p>
                    </div>
                    {selectedObs.aiReferencePrediction && (
                      <div className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                        AI Reference Only (not auto-assigned):{' '}
                        <span className="font-mono font-semibold text-slate-900">{selectedObs.aiReferencePrediction}</span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-0.5">
                      <div className="font-semibold text-slate-700">UHF RFID Evidence</div>
                      <div className="font-mono text-[11px]">EPC: {selectedObs.rfidEpc}</div>
                      <div className="font-mono text-[11px]">
                        RSSI Max/Mean: {selectedObs.rfidRssiMaxDbm ?? '—'} / {selectedObs.rfidRssiMeanDbm ?? '—'} dBm
                      </div>
                      <div className="font-mono text-[11px]">
                        Reads: {selectedObs.rfidReadCount ?? '—'} · {selectedObs.rfidAntennaSequence || '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-0.5">
                      <div className="font-semibold text-slate-700">BLE Motion Evidence</div>
                      <div className="font-mono text-[11px]">Device: {selectedObs.bleDeviceId || 'Missing'}</div>
                      <div className="font-mono text-[11px]">
                        Motion: {selectedObs.bleMotionEnergy !== null ? `${selectedObs.bleMotionEnergy.toFixed(3)} g` : 'Explicitly Missing'}
                      </div>
                      <div className="font-mono text-[11px]">
                        Status: {selectedObs.bleConnectionStatus || 'Unavailable'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-0.5">
                      <div className="font-semibold text-slate-700">IR Optical Gate Evidence</div>
                      <div className="font-mono text-[11px]">
                        Passage: {selectedObs.irPassageConfirmed !== null ? String(selectedObs.irPassageConfirmed) : 'Explicitly Missing'}
                      </div>
                      <div className="font-mono text-[11px]">Seq: {selectedObs.irGateSequence || '—'}</div>
                      <div className="font-mono text-[11px]">
                        Mapping Conf: {selectedObs.epcBleMappingConfidence ?? '—'}
                      </div>
                    </div>
                  </div>

                  <form onSubmit={handleAssignLabel} className="space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="font-medium text-slate-700">Operator Assigned Ground-Truth Label *</span>
                        <select
                          value={gtLabel}
                          onChange={(e) => setGtLabel(e.target.value as GroundTruthClassLabel)}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                        >
                          {LABEL_OPTIONS.map((l) => (
                            <option key={l} value={l}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="font-medium text-slate-700">Verified Physical Test Condition *</span>
                        <input
                          required
                          placeholder="e.g. Cart rolled through Dock Door 1 at 1.1 m/s"
                          value={gtCondition}
                          onChange={(e) => setGtCondition(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
                        />
                      </label>
                    </div>

                    <label className="block space-y-1">
                      <span className="font-medium text-slate-700">Supporting Evidence *</span>
                      <input
                        required
                        placeholder="e.g. CCTV clip #14 / operator visual log / IR log confirmed crossing"
                        value={gtEvidence}
                        onChange={(e) => setGtEvidence(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
                      />
                    </label>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="font-medium text-slate-700">Review Notes</span>
                        <input
                          placeholder="Optional operator review comments"
                          value={gtNotes}
                          onChange={(e) => setGtNotes(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
                        />
                      </label>
                      {selectedObs.groundTruth && (
                        <label className="space-y-1">
                          <span className="font-medium text-slate-700">Audit Correction Reason</span>
                          <input
                            placeholder="Reason for updating existing label"
                            value={gtCorrectionReason}
                            onChange={(e) => setGtCorrectionReason(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
                          />
                        </label>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      {!authSession.canLabel ? (
                        <span className="inline-flex items-center gap-1 text-amber-800">
                          <Lock className="w-3.5 h-3.5" />
                          Sign in with Operator, ML Engineer, or Admin role to save ground truth.
                        </span>
                      ) : (
                        <span className="text-slate-500">
                          Recorded under operator: <span className="font-mono">{authSession.operatorName}</span>
                        </span>
                      )}
                      <button
                        type="submit"
                        disabled={!authSession.canLabel || busyAction === 'label'}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0] disabled:opacity-40"
                      >
                        <Tag className="w-3.5 h-3.5" />
                        {busyAction === 'label'
                          ? 'Saving...'
                          : selectedObs.groundTruth
                            ? 'Update Ground-Truth Label'
                            : 'Verify & Save Label'}
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <div className="py-12 text-center text-xs text-slate-500">
                  Select an observation on the left to inspect sensor evidence and assign ground truth.
                </div>
              )}
            </div>
          </div>

          {/* Label Audit History */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <History className="w-4 h-4 text-slate-500" />
              <span>Ground-Truth Label Audit History</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 text-left font-medium">Timestamp</th>
                    <th className="py-2 px-2 text-left font-medium">Event ID</th>
                    <th className="py-2 px-2 text-left font-medium">Label Change</th>
                    <th className="py-2 px-2 text-left font-medium">Physical Condition</th>
                    <th className="py-2 px-2 text-left font-medium">Operator</th>
                    <th className="py-2 px-2 text-left font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditHistory.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2 px-2 font-mono text-[11px]">{fmtDateTime(a.changedAt)}</td>
                      <td className="py-2 px-2 font-mono text-[11px]">{a.eventId}</td>
                      <td className="py-2 px-2 font-mono text-[11px]">
                        {a.previousLabel ? `${a.previousLabel} -> ` : ''}
                        <span className="font-semibold text-slate-900">{a.newLabel}</span>
                      </td>
                      <td className="py-2 px-2 text-slate-700">{a.newCondition}</td>
                      <td className="py-2 px-2 font-mono text-[11px]">{a.operatorName}</td>
                      <td className="py-2 px-2 text-slate-600">{a.reason}</td>
                    </tr>
                  ))}
                  {auditHistory.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No ground-truth label audit events recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PREPARE DATASET & TRAIN MODEL */}
      {activeTab === 'train' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Step 3: Leakage-Free Dataset Preparation */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Step 3 · Leakage-Free Dataset Preparation</h3>
                <FileCheck2 className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-slate-600">
                Groups labelled real warehouse events by physical <code className="font-mono">test_run_id</code> / session hour before splitting into Train, Validation, and unseen Test sets so correlated reads never leak across splits. Missing BLE and IR values stay null.
              </p>
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-600">Train Ratio</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.4"
                    max="0.8"
                    value={hyperparams.trainRatio}
                    onChange={(e) => setHyperparams((p) => ({ ...p, trainRatio: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Validation Ratio</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.1"
                    max="0.35"
                    value={hyperparams.valRatio}
                    onChange={(e) => setHyperparams((p) => ({ ...p, valRatio: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Test Ratio</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.1"
                    max="0.35"
                    value={hyperparams.testRatio}
                    onChange={(e) => setHyperparams((p) => ({ ...p, testRatio: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                {LABEL_OPTIONS.map((lbl) => (
                  <div key={lbl} className="p-2 rounded bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-mono text-slate-500">{lbl}</div>
                    <div className="text-sm font-bold font-mono text-slate-900">{ov.readiness.classCounts[lbl]}</div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={!authSession.canTrain || !ov.readiness.canPrepareDataset || busyAction === 'prepare'}
                onClick={() => void handlePrepareDataset()}
                className="w-full py-2 px-3 rounded-lg border border-[#1D6FE8] text-[#1D6FE8] font-semibold hover:bg-blue-50 disabled:opacity-40"
              >
                {busyAction === 'prepare' ? 'Preparing Splits...' : 'Prepare Leakage-Free Train / Val / Test Splits'}
              </button>
            </div>

            {/* Steps 4 & 5: Configure & Run Real Python GBDT Training */}
            <form onSubmit={handleTrainModel} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Steps 4–5 · Train Python GBDT Model</h3>
                <Play className="w-4 h-4 text-[#1D6FE8]" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-slate-600">Model Name</span>
                  <input
                    required
                    value={modelName}
                    onChange={(e) => setModelName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Training Run Notes</span>
                  <input
                    value={trainNotes}
                    onChange={(e) => setTrainNotes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Boosting Trees (n_estimators)</span>
                  <input
                    type="number"
                    min="4"
                    max="80"
                    value={hyperparams.nEstimators}
                    onChange={(e) => setHyperparams((p) => ({ ...p, nEstimators: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Learning Rate</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.02"
                    max="0.5"
                    value={hyperparams.learningRate}
                    onChange={(e) => setHyperparams((p) => ({ ...p, learningRate: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Max Tree Depth</span>
                  <input
                    type="number"
                    min="1"
                    max="6"
                    value={hyperparams.maxDepth}
                    onChange={(e) => setHyperparams((p) => ({ ...p, maxDepth: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">L2 Regularization</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="20"
                    value={hyperparams.l2Regularization}
                    onChange={(e) => setHyperparams((p) => ({ ...p, l2Regularization: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={hyperparams.tuneHyperparameters}
                  onChange={(e) => setHyperparams((p) => ({ ...p, tuneHyperparameters: e.target.checked }))}
                />
                <span>Run validation-set hyperparameter tuning before unseen test evaluation</span>
              </label>
              <button
                type="submit"
                disabled={!authSession.canTrain || !ov.readiness.canTrainModel || busyAction === 'train'}
                className="w-full py-2 px-3 rounded-lg bg-[#1D6FE8] text-white font-semibold hover:bg-[#175AC0] disabled:opacity-40"
              >
                {busyAction === 'train' ? 'Training Python GBDT Pipeline...' : 'Train New GBDT Model Version'}
              </button>
              {!authSession.canTrain && (
                <div className="text-[11px] text-amber-800">
                  ML_ENGINEER or ADMIN role required to trigger dataset splits or model training.
                </div>
              )}
            </form>
          </div>

          {/* Training History Table */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Training Run History</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 text-left font-medium">Run ID</th>
                    <th className="py-2 px-2 text-left font-medium">Model Version</th>
                    <th className="py-2 px-2 text-left font-medium">Status</th>
                    <th className="py-2 px-2 text-left font-medium">Splits (Tr/Va/Te)</th>
                    <th className="py-2 px-2 text-right font-medium">Val Acc</th>
                    <th className="py-2 px-2 text-right font-medium">Test Acc</th>
                    <th className="py-2 px-2 text-right font-medium">Test Macro-F1</th>
                    <th className="py-2 px-2 text-left font-medium">Triggered By</th>
                    <th className="py-2 px-2 text-left font-medium">Completed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ov.runs.map((r) => (
                    <tr key={r.runId}>
                      <td className="py-2 px-2 font-mono text-[11px]">{r.runId}</td>
                      <td className="py-2 px-2 font-mono text-[11px] text-[#1D6FE8]">{r.modelVersion ?? '—'}</td>
                      <td className="py-2 px-2">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${statusBadgeClass(r.status)}`}>
                          {r.status}
                        </span>
                        {r.errorMessage && (
                          <div className="text-[11px] text-red-700 mt-0.5">{r.errorMessage}</div>
                        )}
                      </td>
                      <td className="py-2 px-2 font-mono text-[11px]">
                        {r.trainCount} / {r.valCount} / {r.testCount}
                      </td>
                      <td className="py-2 px-2 text-right font-mono">{fmtPct(r.validationAccuracy)}</td>
                      <td className="py-2 px-2 text-right font-mono font-semibold">{fmtPct(r.testAccuracy)}</td>
                      <td className="py-2 px-2 text-right font-mono">{fmtPct(r.testMacroF1)}</td>
                      <td className="py-2 px-2 font-mono text-[11px]">{r.triggeredBy}</td>
                      <td className="py-2 px-2 font-mono text-[11px]">{fmtDateTime(r.completedAt)}</td>
                    </tr>
                  ))}
                  {ov.runs.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-6 text-center text-slate-500">
                        No training runs executed yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: EVALUATION, CONFUSION MATRIX & DEPLOYMENT */}
      {activeTab === 'evaluation' && (
        <div className="space-y-4">
          {selectedModel ? (
            <>
              {/* Model Version Selector & Approval Bar */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <label className="font-semibold text-slate-700">Inspect Model Version:</label>
                    <select
                      value={selectedModel.modelVersion}
                      onChange={(e) => setSelectedModelVer(e.target.value)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                    >
                      {ov.models.map((m) => (
                        <option key={m.modelVersion} value={m.modelVersion}>
                          {m.modelVersion} ({m.status})
                        </option>
                      ))}
                    </select>
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${statusBadgeClass(selectedModel.status)}`}>
                      {selectedModel.status}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    Trained {fmtDateTime(selectedModel.trainedAt)} · By {selectedModel.trainedBy}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
                  <input
                    type="text"
                    placeholder="Deployment / Rollback approval note..."
                    value={deployReason}
                    onChange={(e) => setDeployReason(e.target.value)}
                    className="sm:col-span-2 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {selectedModel.status !== 'DEPLOYED' && (
                      <button
                        type="button"
                        disabled={!authSession.canDeploy || busyAction === 'deploy'}
                        onClick={() =>
                          void handleDeployOrRollback(
                            selectedModel.modelVersion,
                            selectedModel.status === 'ARCHIVED' ? 'rollback' : 'deploy'
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-40"
                      >
                        {selectedModel.status === 'ARCHIVED' ? (
                          <RotateCcw className="w-3.5 h-3.5" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        {selectedModel.status === 'ARCHIVED' ? 'Rollback to Version' : 'Approve & Deploy'}
                      </button>
                    )}
                    {ov.deployedModelVersion && (
                      <button
                        type="button"
                        disabled={!authSession.canDeploy || busyAction === 'undeploy'}
                        onClick={() => void handleRevertBaseline()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-50 disabled:opacity-40"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Revert to Baseline
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Validation vs Test Evaluation Matrices */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {selectedModel.validationMetrics && (
                  <ConfusionMatrixCard
                    metrics={selectedModel.validationMetrics}
                    title="Validation Split Evaluation"
                  />
                )}
                {selectedModel.testMetrics && (
                  <ConfusionMatrixCard
                    metrics={selectedModel.testMetrics}
                    title="Unseen Test Split Evaluation"
                  />
                )}
              </div>
            </>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900">Not Evaluated — No Trained Model Yet</div>
              <p className="text-xs text-slate-500 max-w-xl mx-auto">
                D5 does not fabricate model accuracy or evaluation scores. Collect real warehouse observations, assign manual ground-truth labels, and execute a real Python GBDT training run to inspect validation metrics, test metrics, and confusion matrices.
              </p>
            </div>
          )}

          {/* Deployment Audit History */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Model Deployment &amp; Rollback History</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 text-left font-medium">Timestamp</th>
                    <th className="py-2 px-2 text-left font-medium">Action</th>
                    <th className="py-2 px-2 text-left font-medium">Target Version</th>
                    <th className="py-2 px-2 text-left font-medium">Previous Version</th>
                    <th className="py-2 px-2 text-left font-medium">Approved By</th>
                    <th className="py-2 px-2 text-left font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ov.deployments.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2 px-2 font-mono text-[11px]">{fmtDateTime(d.deployedAt)}</td>
                      <td className="py-2 px-2 font-mono font-semibold text-slate-800">{d.action}</td>
                      <td className="py-2 px-2 font-mono text-[#1D6FE8]">{d.modelVersion}</td>
                      <td className="py-2 px-2 font-mono text-slate-500">{d.previousModelVersion ?? 'Baseline'}</td>
                      <td className="py-2 px-2 font-mono">{d.deployedBy}</td>
                      <td className="py-2 px-2 text-slate-700">{d.reason}</td>
                    </tr>
                  ))}
                  {ov.deployments.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No manual model deployments recorded yet (currently using baseline engine {ov.currentModelVersion}).
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
