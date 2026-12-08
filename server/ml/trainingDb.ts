import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.ts';
import type {
  AbstentionPoint,
  BaselineComparisonMetric,
  BusinessErrorMetrics,
  ClassMetricBreakdown,
  DriftAndOverrideSummary,
  FusionClassification,
  FusionPrediction,
  GroundTruthClassLabel,
  GroundTruthLabelRecord,
  LabelAuditRecord,
  MlAuthSessionInfo,
  MlOperatorRole,
  ModelDeploymentRecord,
  ModelEvaluationMetrics,
  ModelLifecycleStatus,
  ModelVersionRecord,
  RobustnessScenarioMetric,
  SensorObservationFeatures,
  SensorObservationRecord,
  SourceTag,
  TrainingDatasetManifest,
  TrainingHyperparameters,
  TrainingOverviewSnapshot,
  TrainingRunRecord,
  UserRole,
  ValidationStatus,
  WeeklyModelCard,
  WilsonConfidenceInterval,
} from '../../src/types/telemetry.ts';

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');

export const MODELS_DIR = path.join(DATA_DIR, 'models');
export const DATASETS_DIR = path.join(MODELS_DIR, 'datasets');

export function ensureModelDirectories(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(MODELS_DIR)) fs.mkdirSync(MODELS_DIR, { recursive: true });
  if (!fs.existsSync(DATASETS_DIR)) fs.mkdirSync(DATASETS_DIR, { recursive: true });
}

export function resolveSafeModelPath(fileName: string): string {
  ensureModelDirectories();
  const safeBase = path.basename(fileName);
  const resolved = path.resolve(MODELS_DIR, safeBase);
  if (!resolved.startsWith(MODELS_DIR + path.sep)) {
    throw new Error('Invalid model artifact path');
  }
  return resolved;
}

export function resolveSafeDatasetPath(fileName: string): string {
  ensureModelDirectories();
  const safeBase = path.basename(fileName);
  const resolved = path.resolve(DATASETS_DIR, safeBase);
  if (!resolved.startsWith(DATASETS_DIR + path.sep)) {
    throw new Error('Invalid dataset artifact path');
  }
  return resolved;
}

export const VALID_GROUND_TRUTH_LABELS: GroundTruthClassLabel[] = [
  'GENUINE_CROSSING',
  'STATIONARY_STRAY',
  'UNCERTAIN',
];

export const FEATURE_NAMES: Array<keyof SensorObservationFeatures> = [
  'rssiMeanDbm',
  'rssiMaxDbm',
  'rssiTimeSlopeDbmPerSec',
  'readCount',
  'antennaDiversity',
  'antennaProgressionScore',
  'bleMotionEnergy',
  'blePacketFreshnessSec',
  'epcBleMappingConfidence',
  'irGateConfirmed',
  'irDirectionScore',
  'phaseDeltaRad',
  'dopplerHz',
];

export const MIN_REQUIRED_LABELLED = 12;
export const MIN_REQUIRED_CLASSES = 2;

export function initTrainingSchema(): void {
  ensureModelDirectories();
  db.exec(`
    CREATE TABLE IF NOT EXISTS sensor_observations (
      dataset_id TEXT PRIMARY KEY,
      event_id TEXT UNIQUE NOT NULL,
      tote_id TEXT NOT NULL,
      source_mode TEXT NOT NULL,
      data_source TEXT NOT NULL,
      collection_date TEXT NOT NULL,
      test_run_id TEXT,
      validation_status TEXT NOT NULL,
      missing_fields_json TEXT NOT NULL,
      rfid_epc TEXT NOT NULL,
      rfid_rssi_mean_dbm REAL,
      rfid_rssi_max_dbm REAL,
      rfid_read_count INTEGER,
      rfid_antenna_id TEXT,
      rfid_antenna_sequence TEXT,
      rfid_reader_id TEXT,
      rfid_first_seen_at TEXT,
      rfid_last_seen_at TEXT,
      ble_device_id TEXT,
      ble_paired_tote_id TEXT,
      ble_accel_x REAL,
      ble_accel_y REAL,
      ble_accel_z REAL,
      ble_motion_energy REAL,
      ble_motion_event_at TEXT,
      ble_packet_freshness_sec REAL,
      ble_connection_status TEXT,
      ir_gate1_triggered INTEGER,
      ir_gate2_triggered INTEGER,
      ir_gate_sequence TEXT,
      ir_direction TEXT,
      ir_gate1_timestamp TEXT,
      ir_gate2_timestamp TEXT,
      ir_passage_confirmed INTEGER,
      epc_ble_mapping_confidence REAL,
      sensor_sync_status TEXT NOT NULL,
      features_json TEXT NOT NULL,
      ai_reference_prediction TEXT,
      ai_reference_confidence REAL,
      ai_reference_model_version TEXT,
      split_assignment TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ground_truth_labels (
      id TEXT PRIMARY KEY,
      event_id TEXT UNIQUE NOT NULL,
      tote_id TEXT NOT NULL,
      verified_physical_condition TEXT NOT NULL,
      assigned_label TEXT NOT NULL,
      operator_id TEXT NOT NULL,
      operator_name TEXT NOT NULL,
      label_timestamp TEXT NOT NULL,
      supporting_evidence TEXT NOT NULL,
      review_notes TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (event_id) REFERENCES sensor_observations(event_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS label_audit_history (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      previous_label TEXT,
      new_label TEXT NOT NULL,
      previous_condition TEXT,
      new_condition TEXT NOT NULL,
      operator_id TEXT NOT NULL,
      operator_name TEXT NOT NULL,
      changed_at TEXT NOT NULL,
      reason TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS training_datasets (
      dataset_version_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL,
      source_filter TEXT NOT NULL,
      total_eligible_records INTEGER NOT NULL,
      train_count INTEGER NOT NULL,
      validation_count INTEGER NOT NULL,
      test_count INTEGER NOT NULL,
      class_distribution_json TEXT NOT NULL,
      group_split_by TEXT NOT NULL,
      leakage_verified INTEGER NOT NULL,
      notes TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS training_runs (
      run_id TEXT PRIMARY KEY,
      dataset_version_id TEXT NOT NULL,
      model_name TEXT NOT NULL,
      model_version TEXT,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      triggered_by TEXT NOT NULL,
      hyperparameters_json TEXT NOT NULL,
      train_count INTEGER NOT NULL,
      val_count INTEGER NOT NULL,
      test_count INTEGER NOT NULL,
      error_message TEXT,
      validation_accuracy REAL,
      test_accuracy REAL,
      test_macro_f1 REAL,
      notes TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_versions (
      model_version TEXT PRIMARY KEY,
      model_name TEXT NOT NULL,
      run_id TEXT NOT NULL,
      dataset_version_id TEXT NOT NULL,
      algorithm TEXT NOT NULL,
      artifact_path TEXT NOT NULL,
      trained_at TEXT NOT NULL,
      trained_by TEXT NOT NULL,
      status TEXT NOT NULL,
      feature_names_json TEXT NOT NULL,
      class_labels_json TEXT NOT NULL,
      hyperparameters_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_evaluations (
      id TEXT PRIMARY KEY,
      model_version TEXT NOT NULL,
      run_id TEXT NOT NULL,
      split_name TEXT NOT NULL,
      sample_count INTEGER NOT NULL,
      accuracy REAL NOT NULL,
      macro_precision REAL NOT NULL,
      macro_recall REAL NOT NULL,
      macro_f1 REAL NOT NULL,
      false_acceptance_rate REAL NOT NULL,
      false_rejection_rate REAL NOT NULL,
      confusion_matrix_json TEXT NOT NULL,
      per_class_json TEXT NOT NULL,
      evaluated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_deployments (
      id TEXT PRIMARY KEY,
      model_version TEXT NOT NULL,
      action TEXT NOT NULL,
      previous_model_version TEXT,
      deployed_by TEXT NOT NULL,
      deployed_at TEXT NOT NULL,
      reason TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ml_operators (
      operator_id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      operator_name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ml_sessions (
      token_hash TEXT PRIMARY KEY,
      operator_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (operator_id) REFERENCES ml_operators(operator_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_obs_source_date ON sensor_observations(source_mode, collection_date DESC);
    CREATE INDEX IF NOT EXISTS idx_obs_tote ON sensor_observations(tote_id);
    CREATE INDEX IF NOT EXISTS idx_gt_label ON ground_truth_labels(assigned_label);
    CREATE INDEX IF NOT EXISTS idx_audit_event ON label_audit_history(event_id, changed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_started ON training_runs(started_at DESC);
  `);

  try {
    db.exec('ALTER TABLE model_evaluations ADD COLUMN extended_eval_json TEXT;');
  } catch {
    // Column already exists
  }

  // Bootstrap default project owner email as ADMIN for Firebase sign-in
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT OR IGNORE INTO ml_operators (operator_id, email, operator_name, role, password_hash, created_at, updated_at)
    VALUES (?, ?, ?, 'ADMIN', NULL, ?, ?)
  `).run('OP-FIREBASE-OWNER', 'hudazahoor09@gmail.com', 'Project Lead Admin', nowIso, nowIso);
}

// ---------- Password Hashing & Server-Side RBAC Auth ----------

const FIREBASE_PROJECT_ID = 'compelling-superstate-fxctm';
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAtMs = 0;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < certsExpiresAtMs && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase x509 certs (${resp.status})`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAtMs = now + Math.max(60, maxAgeSec) * 1000;
  return cachedCerts;
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function verifyFirebaseIdToken(
  token: string
): Promise<{ uid: string; email: string | null; name: string | null; emailVerified: boolean } | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await getFirebasePublicCerts();
    const certPem = certs[header.kid];
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const sigBuf = base64UrlDecode(parts[2]);
    if (!verifier.verify(certPem, sigBuf)) return null;

    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      name?: string;
      email_verified?: boolean;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (!payload.sub || typeof payload.sub !== 'string') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
      name: typeof payload.name === 'string' ? payload.name : null,
      emailVerified: Boolean(payload.email_verified),
    };
  } catch {
    return null;
  }
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function effectiveUserRole(role: MlOperatorRole): UserRole {
  if (role === 'ADMIN' || role === 'ML_ENGINEER') return 'ADMIN';
  if (role === 'MANAGER') return 'MANAGER';
  return 'OPERATOR';
}

function rolePermissions(
  role: MlOperatorRole
): Pick<MlAuthSessionInfo, 'effectiveViewRole' | 'canLabel' | 'canManage' | 'canTrain' | 'canDeploy'> {
  const viewRole = effectiveUserRole(role);
  return {
    effectiveViewRole: viewRole,
    canLabel: role === 'ADMIN' || role === 'ML_ENGINEER' || role === 'MANAGER' || role === 'OPERATOR',
    canManage: role === 'ADMIN' || role === 'ML_ENGINEER' || role === 'MANAGER',
    canTrain: role === 'ADMIN' || role === 'ML_ENGINEER',
    canDeploy: role === 'ADMIN' || role === 'ML_ENGINEER',
  };
}

export function hasLocalOperatorsConfigured(): boolean {
  const row = db
    .prepare('SELECT COUNT(*) as c FROM ml_operators WHERE password_hash IS NOT NULL')
    .get() as { c: number };
  return row.c > 0;
}

export function createLocalOperatorSession(params: {
  email: string;
  password: string;
  operatorName?: string;
  role?: MlOperatorRole;
}): { token: string; session: MlAuthSessionInfo } {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!cleanEmail || !params.password || params.password.length < 6) {
    throw new Error('Valid email and password (min 6 chars) are required.');
  }

  const nowIso = new Date().toISOString();
  const existing = db
    .prepare('SELECT * FROM ml_operators WHERE email = ?')
    .get(cleanEmail) as Record<string, unknown> | undefined;

  let operatorId: string;
  let operatorName: string;
  let role: MlOperatorRole;

  if (!existing) {
    // Only allow self-registration as ADMIN if no password-based operator exists yet (first-run bootstrap);
    // subsequent new local accounts default to OPERATOR unless promoted by ADMIN.
    const anyExistingLocal = hasLocalOperatorsConfigured();
    operatorId = `OP-LOC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    operatorName = params.operatorName?.trim() || cleanEmail.split('@')[0] || 'ML Operator';
    role = !anyExistingLocal ? 'ADMIN' : params.role && params.role !== 'ADMIN' ? params.role : 'OPERATOR';
    db.prepare(`
      INSERT INTO ml_operators (operator_id, email, operator_name, role, password_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(operatorId, cleanEmail, operatorName, role, hashPasswordScrypt(params.password), nowIso, nowIso);
  } else {
    const storedHash = existing.password_hash ? String(existing.password_hash) : null;
    if (!storedHash) {
      // Claim pre-provisioned account on first local password setup only if no other local password is set
      if (hasLocalOperatorsConfigured()) {
        throw new Error('This account uses Google Sign-In. Sign in with Google or contact an Admin.');
      }
      db.prepare('UPDATE ml_operators SET password_hash = ?, updated_at = ? WHERE operator_id = ?').run(
        hashPasswordScrypt(params.password),
        nowIso,
        String(existing.operator_id)
      );
    } else if (!verifyPasswordScrypt(params.password, storedHash)) {
      throw new Error('Invalid operator credentials.');
    }
    operatorId = String(existing.operator_id);
    operatorName = String(existing.operator_name);
    role = existing.role as MlOperatorRole;
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const expiresIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  db.prepare(`
    INSERT INTO ml_sessions (token_hash, operator_id, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(hashSessionToken(rawToken), operatorId, nowIso, expiresIso);

  return {
    token: rawToken,
    session: {
      authenticated: true,
      operatorId,
      operatorName,
      email: cleanEmail,
      role,
      authProvider: 'LOCAL_OPERATOR',
      ...rolePermissions(role),
    },
  };
}

export function revokeLocalSession(bearerToken: string): void {
  db.prepare('DELETE FROM ml_sessions WHERE token_hash = ?').run(hashSessionToken(bearerToken));
}

export async function authenticateBearerToken(authHeader: string | undefined): Promise<MlAuthSessionInfo> {
  const anonymous: MlAuthSessionInfo = {
    authenticated: false,
    operatorId: null,
    operatorName: null,
    email: null,
    role: 'VIEWER',
    effectiveViewRole: 'OPERATOR',
    authProvider: 'ANONYMOUS',
    canLabel: false,
    canManage: false,
    canTrain: false,
    canDeploy: false,
  };

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return anonymous;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return anonymous;

  // 1. Check local scrypt-authenticated session token
  const sessionRow = db
    .prepare(
      `
      SELECT s.expires_at, o.operator_id, o.email, o.operator_name, o.role
      FROM ml_sessions s
      JOIN ml_operators o ON o.operator_id = s.operator_id
      WHERE s.token_hash = ?
    `
    )
    .get(hashSessionToken(token)) as Record<string, unknown> | undefined;

  if (sessionRow) {
    const expMs = Date.parse(String(sessionRow.expires_at));
    if (Number.isFinite(expMs) && expMs > Date.now()) {
      const role = sessionRow.role as MlOperatorRole;
      return {
        authenticated: true,
        operatorId: String(sessionRow.operator_id),
        operatorName: String(sessionRow.operator_name),
        email: sessionRow.email ? String(sessionRow.email) : null,
        role,
        authProvider: 'LOCAL_OPERATOR',
        ...rolePermissions(role),
      };
    }
    db.prepare('DELETE FROM ml_sessions WHERE token_hash = ?').run(hashSessionToken(token));
    return anonymous;
  }

  // 2. Check Firebase ID token (verified RS256 against Google public certs)
  if (token.includes('.')) {
    const fb = await verifyFirebaseIdToken(token);
    if (!fb) return anonymous;
    const nowIso = new Date().toISOString();
    let opRow = fb.email
      ? (db.prepare('SELECT * FROM ml_operators WHERE email = ?').get(fb.email) as Record<string, unknown> | undefined)
      : undefined;

    if (!opRow) {
      const countRow = db
        .prepare("SELECT COUNT(*) as c FROM ml_operators WHERE role = 'ADMIN'")
        .get() as { c: number };
      const assignedRole: MlOperatorRole = countRow.c === 0 ? 'ADMIN' : 'OPERATOR';
      const newOpId = `OP-FB-${fb.uid.slice(0, 12)}`;
      const opName = fb.name || fb.email || `Firebase User ${fb.uid.slice(0, 6)}`;
      db.prepare(`
        INSERT OR IGNORE INTO ml_operators (operator_id, email, operator_name, role, password_hash, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, ?, ?)
      `).run(newOpId, fb.email, opName, assignedRole, nowIso, nowIso);
      opRow = db
        .prepare('SELECT * FROM ml_operators WHERE operator_id = ? OR email = ?')
        .get(newOpId, fb.email) as Record<string, unknown> | undefined;
    }

    if (opRow) {
      const role = opRow.role as MlOperatorRole;
      return {
        authenticated: true,
        operatorId: String(opRow.operator_id),
        operatorName: fb.name || String(opRow.operator_name),
        email: fb.email || (opRow.email ? String(opRow.email) : null),
        role,
        authProvider: 'FIREBASE',
        ...rolePermissions(role),
      };
    }
  }

  return anonymous;
}

export function listMlOperators(): Array<{
  operatorId: string;
  email: string | null;
  operatorName: string;
  role: MlOperatorRole;
  createdAt: string;
}> {
  const rows = db
    .prepare('SELECT operator_id, email, operator_name, role, created_at FROM ml_operators ORDER BY created_at ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    operatorId: String(r.operator_id),
    email: r.email ? String(r.email) : null,
    operatorName: String(r.operator_name),
    role: r.role as MlOperatorRole,
    createdAt: String(r.created_at),
  }));
}

export function updateMlOperatorRole(operatorId: string, role: MlOperatorRole): void {
  const res = db
    .prepare('UPDATE ml_operators SET role = ?, updated_at = ? WHERE operator_id = ?')
    .run(role, new Date().toISOString(), operatorId);
  if (res.changes === 0) {
    throw new Error(`Operator ${operatorId} not found.`);
  }
}

// ---------- Sensor Observations Collection & Validation ----------

export interface CaptureObservationInput {
  eventId: string;
  toteId: string;
  sourceMode: SourceTag;
  dataSource: string;
  collectionDate?: string;
  testRunId?: string | null;
  rfidEpc: string;
  rfidRssiMeanDbm: number | null;
  rfidRssiMaxDbm: number | null;
  rfidReadCount: number | null;
  rfidAntennaId: string | null;
  rfidAntennaSequence: string | null;
  rfidReaderId: string | null;
  rfidFirstSeenAt: string | null;
  rfidLastSeenAt: string | null;
  bleDeviceId: string | null;
  blePairedToteId: string | null;
  bleAccelX: number | null;
  bleAccelY: number | null;
  bleAccelZ: number | null;
  bleMotionEnergy: number | null;
  bleMotionEventAt: string | null;
  blePacketFreshnessSec: number | null;
  bleConnectionStatus: string | null;
  irGate1Triggered: boolean | null;
  irGate2Triggered: boolean | null;
  irGateSequence: string | null;
  irDirection: string | null;
  irGate1Timestamp: string | null;
  irGate2Timestamp: string | null;
  irPassageConfirmed: boolean | null;
  epcBleMappingConfidence: number | null;
  sensorSyncStatus: string;
  features: SensorObservationFeatures;
  aiReferencePrediction: FusionClassification | null;
  aiReferenceConfidence: number | null;
  aiReferenceModelVersion: string | null;
}

function computeMissingAndValidation(input: CaptureObservationInput): {
  missingFields: string[];
  validationStatus: ValidationStatus;
} {
  const missing: string[] = [];
  if (!input.rfidEpc) missing.push('rfid_epc');
  if (input.rfidRssiMaxDbm === null) missing.push('rfid_rssi_max_dbm');
  if (input.rfidReadCount === null) missing.push('rfid_read_count');

  const bleMissing =
    input.bleDeviceId === null ||
    input.bleMotionEnergy === null ||
    input.blePacketFreshnessSec === null ||
    input.bleConnectionStatus === 'DISCONNECTED' ||
    input.bleConnectionStatus === 'MISSING' ||
    input.bleConnectionStatus === 'UNAVAILABLE';
  if (bleMissing) {
    if (input.bleMotionEnergy === null) missing.push('ble_motion_energy');
    if (input.bleAccelX === null) missing.push('ble_accel_xyz');
    if (input.blePacketFreshnessSec === null) missing.push('ble_packet_freshness_sec');
  }

  if (input.irPassageConfirmed === null) {
    missing.push('ir_passage_confirmed');
  }
  if (input.irGateSequence === null) {
    missing.push('ir_gate_sequence');
  }

  let validationStatus: ValidationStatus = 'VALID';
  if (!input.rfidEpc || !input.eventId || !input.toteId) {
    validationStatus = 'INVALID';
  } else if (missing.length > 0) {
    validationStatus = 'INCOMPLETE_SENSORS';
  }
  return { missingFields: missing, validationStatus };
}

export function recordSensorObservation(input: CaptureObservationInput): {
  inserted: boolean;
  datasetId: string;
  eventId: string;
} {
  const collectionDate =
    input.collectionDate ??
    (input.rfidLastSeenAt || input.rfidFirstSeenAt || new Date().toISOString()).slice(0, 10);
  const { missingFields, validationStatus } = computeMissingAndValidation(input);
  const datasetId = `DS-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const createdAt = new Date().toISOString();

  // Strictly keep missing BLE/IR as NULL in DB — never substitute fabricated values
  const res = db
    .prepare(
      `
      INSERT OR IGNORE INTO sensor_observations (
        dataset_id, event_id, tote_id, source_mode, data_source, collection_date, test_run_id,
        validation_status, missing_fields_json,
        rfid_epc, rfid_rssi_mean_dbm, rfid_rssi_max_dbm, rfid_read_count, rfid_antenna_id,
        rfid_antenna_sequence, rfid_reader_id, rfid_first_seen_at, rfid_last_seen_at,
        ble_device_id, ble_paired_tote_id, ble_accel_x, ble_accel_y, ble_accel_z,
        ble_motion_energy, ble_motion_event_at, ble_packet_freshness_sec, ble_connection_status,
        ir_gate1_triggered, ir_gate2_triggered, ir_gate_sequence, ir_direction,
        ir_gate1_timestamp, ir_gate2_timestamp, ir_passage_confirmed,
        epc_ble_mapping_confidence, sensor_sync_status, features_json,
        ai_reference_prediction, ai_reference_confidence, ai_reference_model_version,
        split_assignment, created_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, NULL, ?
      )
    `
    )
    .run(
      datasetId,
      input.eventId,
      input.toteId,
      input.sourceMode,
      input.dataSource,
      collectionDate,
      input.testRunId ?? null,
      validationStatus,
      JSON.stringify(missingFields),
      input.rfidEpc,
      input.rfidRssiMeanDbm,
      input.rfidRssiMaxDbm,
      input.rfidReadCount,
      input.rfidAntennaId,
      input.rfidAntennaSequence,
      input.rfidReaderId,
      input.rfidFirstSeenAt,
      input.rfidLastSeenAt,
      input.bleDeviceId,
      input.blePairedToteId,
      input.bleAccelX,
      input.bleAccelY,
      input.bleAccelZ,
      input.bleMotionEnergy,
      input.bleMotionEventAt,
      input.blePacketFreshnessSec,
      input.bleConnectionStatus,
      input.irGate1Triggered === null ? null : input.irGate1Triggered ? 1 : 0,
      input.irGate2Triggered === null ? null : input.irGate2Triggered ? 1 : 0,
      input.irGateSequence,
      input.irDirection,
      input.irGate1Timestamp,
      input.irGate2Timestamp,
      input.irPassageConfirmed === null ? null : input.irPassageConfirmed ? 1 : 0,
      input.epcBleMappingConfidence,
      input.sensorSyncStatus,
      JSON.stringify(input.features),
      input.aiReferencePrediction,
      input.aiReferenceConfidence,
      input.aiReferenceModelVersion,
      createdAt
    );

  return {
    inserted: res.changes > 0,
    datasetId,
    eventId: input.eventId,
  };
}

function mapObservationRow(r: Record<string, unknown>): SensorObservationRecord {
  const numOrNull = (v: unknown) => (v !== null && v !== undefined ? Number(v) : null);
  const strOrNull = (v: unknown) => (v !== null && v !== undefined ? String(v) : null);
  const boolOrNull = (v: unknown) => (v !== null && v !== undefined ? Boolean(Number(v)) : null);

  let groundTruth: GroundTruthLabelRecord | null = null;
  if (r.gt_id) {
    groundTruth = {
      id: String(r.gt_id),
      eventId: String(r.event_id),
      toteId: String(r.tote_id),
      verifiedPhysicalCondition: String(r.gt_condition),
      assignedLabel: String(r.gt_label) as GroundTruthClassLabel,
      operatorId: String(r.gt_operator_id),
      operatorName: String(r.gt_operator_name),
      labelTimestamp: String(r.gt_label_ts),
      supportingEvidence: String(r.gt_evidence),
      reviewNotes: String(r.gt_notes),
      updatedAt: String(r.gt_updated_at),
    };
  }

  return {
    datasetId: String(r.dataset_id),
    eventId: String(r.event_id),
    toteId: String(r.tote_id),
    sourceMode: String(r.source_mode) as SourceTag,
    dataSource: String(r.data_source),
    collectionDate: String(r.collection_date),
    testRunId: strOrNull(r.test_run_id),
    validationStatus: String(r.validation_status) as ValidationStatus,
    missingFields: JSON.parse(String(r.missing_fields_json || '[]')) as string[],
    rfidEpc: String(r.rfid_epc),
    rfidRssiMeanDbm: numOrNull(r.rfid_rssi_mean_dbm),
    rfidRssiMaxDbm: numOrNull(r.rfid_rssi_max_dbm),
    rfidReadCount: numOrNull(r.rfid_read_count),
    rfidAntennaId: strOrNull(r.rfid_antenna_id),
    rfidAntennaSequence: strOrNull(r.rfid_antenna_sequence),
    rfidReaderId: strOrNull(r.rfid_reader_id),
    rfidFirstSeenAt: strOrNull(r.rfid_first_seen_at),
    rfidLastSeenAt: strOrNull(r.rfid_last_seen_at),
    bleDeviceId: strOrNull(r.ble_device_id),
    blePairedToteId: strOrNull(r.ble_paired_tote_id),
    bleAccelX: numOrNull(r.ble_accel_x),
    bleAccelY: numOrNull(r.ble_accel_y),
    bleAccelZ: numOrNull(r.ble_accel_z),
    bleMotionEnergy: numOrNull(r.ble_motion_energy),
    bleMotionEventAt: strOrNull(r.ble_motion_event_at),
    blePacketFreshnessSec: numOrNull(r.ble_packet_freshness_sec),
    bleConnectionStatus: strOrNull(r.ble_connection_status),
    irGate1Triggered: boolOrNull(r.ir_gate1_triggered),
    irGate2Triggered: boolOrNull(r.ir_gate2_triggered),
    irGateSequence: strOrNull(r.ir_gate_sequence),
    irDirection: strOrNull(r.ir_direction),
    irGate1Timestamp: strOrNull(r.ir_gate1_timestamp),
    irGate2Timestamp: strOrNull(r.ir_gate2_timestamp),
    irPassageConfirmed: boolOrNull(r.ir_passage_confirmed),
    epcBleMappingConfidence: numOrNull(r.epc_ble_mapping_confidence),
    sensorSyncStatus: String(r.sensor_sync_status),
    features: JSON.parse(String(r.features_json)) as SensorObservationFeatures,
    aiReferencePrediction: r.ai_reference_prediction
      ? (String(r.ai_reference_prediction) as FusionClassification)
      : null,
    aiReferenceConfidence: numOrNull(r.ai_reference_confidence),
    aiReferenceModelVersion: strOrNull(r.ai_reference_model_version),
    groundTruth,
    splitAssignment: r.split_assignment
      ? (String(r.split_assignment) as 'TRAIN' | 'VALIDATION' | 'TEST')
      : null,
    createdAt: String(r.created_at),
  };
}

export interface ObservationQueryFilters {
  toteId?: string;
  eventId?: string;
  label?: string;
  collectionDate?: string;
  sensorAvailability?: 'ALL' | 'FULL_MULTIMODAL' | 'MISSING_BLE' | 'MISSING_IR' | 'RFID_ONLY';
  labelStatus?: 'ALL' | 'LABELLED' | 'UNLABELLED';
  sourceMode?: 'LIVE_HARDWARE' | 'SIMULATED' | 'ALL';
  limit?: number;
}

export function querySensorObservations(filters: ObservationQueryFilters = {}): SensorObservationRecord[] {
  const where: string[] = [];
  const params: Array<string | number> = [];

  const source = filters.sourceMode ?? 'LIVE_HARDWARE';
  if (source !== 'ALL') {
    where.push('so.source_mode = ?');
    params.push(source);
  }
  if (filters.toteId && filters.toteId.trim()) {
    where.push('UPPER(so.tote_id) LIKE ?');
    params.push(`%${filters.toteId.trim().toUpperCase()}%`);
  }
  if (filters.eventId && filters.eventId.trim()) {
    where.push('UPPER(so.event_id) LIKE ?');
    params.push(`%${filters.eventId.trim().toUpperCase()}%`);
  }
  if (filters.collectionDate && filters.collectionDate.trim()) {
    where.push('so.collection_date = ?');
    params.push(filters.collectionDate.trim());
  }
  if (filters.label && filters.label !== 'ALL') {
    where.push('gt.assigned_label = ?');
    params.push(filters.label);
  }
  if (filters.labelStatus === 'LABELLED') {
    where.push('gt.assigned_label IS NOT NULL');
  } else if (filters.labelStatus === 'UNLABELLED') {
    where.push('gt.assigned_label IS NULL');
  }

  if (filters.sensorAvailability === 'FULL_MULTIMODAL') {
    where.push('so.ble_motion_energy IS NOT NULL AND so.ir_passage_confirmed IS NOT NULL');
  } else if (filters.sensorAvailability === 'MISSING_BLE') {
    where.push('so.ble_motion_energy IS NULL');
  } else if (filters.sensorAvailability === 'MISSING_IR') {
    where.push('so.ir_passage_confirmed IS NULL');
  } else if (filters.sensorAvailability === 'RFID_ONLY') {
    where.push('so.ble_motion_energy IS NULL AND so.ir_passage_confirmed IS NULL');
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(2000, Math.max(1, Number(filters.limit ?? 300)));
  params.push(limit);

  const sql = `
    SELECT
      so.*,
      gt.id AS gt_id,
      gt.verified_physical_condition AS gt_condition,
      gt.assigned_label AS gt_label,
      gt.operator_id AS gt_operator_id,
      gt.operator_name AS gt_operator_name,
      gt.label_timestamp AS gt_label_ts,
      gt.supporting_evidence AS gt_evidence,
      gt.review_notes AS gt_notes,
      gt.updated_at AS gt_updated_at
    FROM sensor_observations so
    LEFT JOIN ground_truth_labels gt ON gt.event_id = so.event_id
    ${whereClause}
    ORDER BY so.created_at DESC
    LIMIT ?
  `;

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map(mapObservationRow);
}

// ---------- Ground-Truth Labelling & Immutable Audit History ----------

export function assignGroundTruthLabel(params: {
  eventId: string;
  assignedLabel: GroundTruthClassLabel;
  verifiedPhysicalCondition: string;
  supportingEvidence: string;
  reviewNotes: string;
  operatorId: string;
  operatorName: string;
  correctionReason?: string;
}): { label: GroundTruthLabelRecord; audit: LabelAuditRecord } {
  if (!VALID_GROUND_TRUTH_LABELS.includes(params.assignedLabel)) {
    throw new Error(`Invalid ground-truth label: ${params.assignedLabel}`);
  }
  const condition = params.verifiedPhysicalCondition.trim();
  if (condition.length < 3) {
    throw new Error('Verified physical test condition is required (e.g. "Cart pushed across portal at 1.1 m/s").');
  }
  const evidence = params.supportingEvidence.trim();
  if (evidence.length < 3) {
    throw new Error('Supporting evidence description is required for ground-truth verification.');
  }

  const obs = db
    .prepare('SELECT event_id, tote_id, source_mode FROM sensor_observations WHERE event_id = ?')
    .get(params.eventId) as { event_id: string; tote_id: string; source_mode: SourceTag } | undefined;

  if (!obs) {
    throw new Error(`Observation event ${params.eventId} does not exist.`);
  }
  if (obs.source_mode !== 'LIVE_HARDWARE') {
    throw new Error(
      `Event ${params.eventId} is SIMULATED demo data and cannot be assigned warehouse ground-truth labels.`
    );
  }

  const nowIso = new Date().toISOString();
  const existing = db
    .prepare('SELECT * FROM ground_truth_labels WHERE event_id = ?')
    .get(params.eventId) as Record<string, unknown> | undefined;

  const previousLabel = existing ? (String(existing.assigned_label) as GroundTruthClassLabel) : null;
  const previousCondition = existing ? String(existing.verified_physical_condition) : null;
  const labelId = existing ? String(existing.id) : `GT-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const auditId = `AUD-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const auditReason =
    params.correctionReason?.trim() ||
    (existing ? 'Operator corrected ground-truth label' : 'Initial operator ground-truth verification');

  db.exec('BEGIN');
  try {
    db.prepare(
      `
      INSERT INTO ground_truth_labels (
        id, event_id, tote_id, verified_physical_condition, assigned_label,
        operator_id, operator_name, label_timestamp, supporting_evidence, review_notes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(event_id) DO UPDATE SET
        verified_physical_condition = excluded.verified_physical_condition,
        assigned_label = excluded.assigned_label,
        operator_id = excluded.operator_id,
        operator_name = excluded.operator_name,
        supporting_evidence = excluded.supporting_evidence,
        review_notes = excluded.review_notes,
        updated_at = excluded.updated_at
    `
    ).run(
      labelId,
      obs.event_id,
      obs.tote_id,
      condition,
      params.assignedLabel,
      params.operatorId,
      params.operatorName,
      existing ? String(existing.label_timestamp) : nowIso,
      evidence,
      params.reviewNotes.trim(),
      nowIso
    );

    db.prepare(
      `
      INSERT INTO label_audit_history (
        id, event_id, previous_label, new_label, previous_condition, new_condition,
        operator_id, operator_name, changed_at, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      auditId,
      obs.event_id,
      previousLabel,
      params.assignedLabel,
      previousCondition,
      condition,
      params.operatorId,
      params.operatorName,
      nowIso,
      auditReason
    );

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }

  return {
    label: {
      id: labelId,
      eventId: obs.event_id,
      toteId: obs.tote_id,
      verifiedPhysicalCondition: condition,
      assignedLabel: params.assignedLabel,
      operatorId: params.operatorId,
      operatorName: params.operatorName,
      labelTimestamp: existing ? String(existing.label_timestamp) : nowIso,
      supportingEvidence: evidence,
      reviewNotes: params.reviewNotes.trim(),
      updatedAt: nowIso,
    },
    audit: {
      id: auditId,
      eventId: obs.event_id,
      previousLabel,
      newLabel: params.assignedLabel,
      previousCondition,
      newCondition: condition,
      operatorId: params.operatorId,
      operatorName: params.operatorName,
      changedAt: nowIso,
      reason: auditReason,
    },
  };
}

export function getLabelAuditHistory(eventId?: string, limit = 100): LabelAuditRecord[] {
  const rows = eventId
    ? (db
        .prepare('SELECT * FROM label_audit_history WHERE event_id = ? ORDER BY changed_at DESC LIMIT ?')
        .all(eventId, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM label_audit_history ORDER BY changed_at DESC LIMIT ?')
        .all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    eventId: String(r.event_id),
    previousLabel: r.previous_label ? (String(r.previous_label) as GroundTruthClassLabel) : null,
    newLabel: String(r.new_label) as GroundTruthClassLabel,
    previousCondition: r.previous_condition ? String(r.previous_condition) : null,
    newCondition: String(r.new_condition),
    operatorId: String(r.operator_id),
    operatorName: String(r.operator_name),
    changedAt: String(r.changed_at),
    reason: String(r.reason),
  }));
}

// ---------- CSV Export & Validated CSV Import ----------

const CSV_COLUMNS = [
  'event_id',
  'tote_id',
  'collection_date',
  'test_run_id',
  'data_source',
  'rfid_epc',
  'rfid_rssi_mean_dbm',
  'rfid_rssi_max_dbm',
  'rfid_read_count',
  'rfid_antenna_id',
  'rfid_antenna_sequence',
  'rfid_reader_id',
  'rfid_first_seen_at',
  'rfid_last_seen_at',
  'ble_device_id',
  'ble_paired_tote_id',
  'ble_accel_x',
  'ble_accel_y',
  'ble_accel_z',
  'ble_motion_energy',
  'ble_motion_event_at',
  'ble_packet_freshness_sec',
  'ble_connection_status',
  'ir_gate1_triggered',
  'ir_gate2_triggered',
  'ir_gate_sequence',
  'ir_direction',
  'ir_gate1_timestamp',
  'ir_gate2_timestamp',
  'ir_passage_confirmed',
  'epc_ble_mapping_confidence',
  'sensor_sync_status',
  'rssi_time_slope_dbm_per_sec',
  'antenna_diversity',
  'antenna_progression_score',
  'ground_truth_label',
  'verified_physical_condition',
  'supporting_evidence',
  'review_notes',
] as const;

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportObservationsToCsv(filters: ObservationQueryFilters): { csv: string; count: number } {
  const rows = querySensorObservations({
    ...filters,
    sourceMode: 'LIVE_HARDWARE',
    limit: 2000,
  });

  const lines = [CSV_COLUMNS.join(',')];
  for (const r of rows) {
    const vals: unknown[] = [
      r.eventId,
      r.toteId,
      r.collectionDate,
      r.testRunId,
      r.dataSource,
      r.rfidEpc,
      r.rfidRssiMeanDbm,
      r.rfidRssiMaxDbm,
      r.rfidReadCount,
      r.rfidAntennaId,
      r.rfidAntennaSequence,
      r.rfidReaderId,
      r.rfidFirstSeenAt,
      r.rfidLastSeenAt,
      r.bleDeviceId,
      r.blePairedToteId,
      r.bleAccelX,
      r.bleAccelY,
      r.bleAccelZ,
      r.bleMotionEnergy,
      r.bleMotionEventAt,
      r.blePacketFreshnessSec,
      r.bleConnectionStatus,
      r.irGate1Triggered === null ? '' : r.irGate1Triggered ? 'true' : 'false',
      r.irGate2Triggered === null ? '' : r.irGate2Triggered ? 'true' : 'false',
      r.irGateSequence,
      r.irDirection,
      r.irGate1Timestamp,
      r.irGate2Timestamp,
      r.irPassageConfirmed === null ? '' : r.irPassageConfirmed ? 'true' : 'false',
      r.epcBleMappingConfidence,
      r.sensorSyncStatus,
      r.features.rssiTimeSlopeDbmPerSec,
      r.features.antennaDiversity,
      r.features.antennaProgressionScore,
      r.groundTruth?.assignedLabel ?? '',
      r.groundTruth?.verifiedPhysicalCondition ?? '',
      r.groundTruth?.supportingEvidence ?? '',
      r.groundTruth?.reviewNotes ?? '',
    ];
    lines.push(vals.map(csvEscape).join(','));
  }

  return { csv: lines.join('\n'), count: rows.length };
}

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

export function importDatasetCsv(params: {
  csvText: string;
  operatorId: string;
  operatorName: string;
}): {
  importedCount: number;
  skippedDuplicates: number;
  errors: string[];
} {
  const parsed = parseCsvLines(params.csvText);
  if (parsed.length < 2) {
    throw new Error('CSV file must include a header row and at least one observation row.');
  }

  const headers = parsed[0].map((h) => h.trim().toLowerCase());
  const requiredHeaders = ['event_id', 'tote_id', 'rfid_epc'];
  for (const req of requiredHeaders) {
    if (!headers.includes(req)) {
      throw new Error(`Missing required CSV column: "${req}".`);
    }
  }

  const idxOf = (col: string) => headers.indexOf(col);
  const parseOptNum = (raw: string | undefined, colName: string, rowNum: number): number | null => {
    const s = (raw ?? '').trim();
    if (s === '' || s.toLowerCase() === 'null' || s === '—') return null;
    const n = Number(s);
    if (!Number.isFinite(n)) {
      throw new Error(`Row ${rowNum}: column "${colName}" must be numeric or empty (got "${s}").`);
    }
    return n;
  };
  const parseOptBool = (raw: string | undefined, colName: string, rowNum: number): boolean | null => {
    const s = (raw ?? '').trim().toLowerCase();
    if (s === '' || s === 'null' || s === '—') return null;
    if (s === 'true' || s === '1' || s === 'yes') return true;
    if (s === 'false' || s === '0' || s === 'no') return false;
    throw new Error(`Row ${rowNum}: column "${colName}" must be true/false/1/0 or empty (got "${raw}").`);
  };
  const optStr = (raw: string | undefined): string | null => {
    const s = (raw ?? '').trim();
    return s === '' || s.toLowerCase() === 'null' ? null : s;
  };

  let importedCount = 0;
  let skippedDuplicates = 0;
  const errors: string[] = [];
  const seenInCsv = new Set<string>();

  for (let i = 1; i < parsed.length; i++) {
    const cells = parsed[i];
    const rowNum = i + 1;
    const get = (col: string) => {
      const idx = idxOf(col);
      return idx >= 0 ? cells[idx] : undefined;
    };

    try {
      const eventId = (get('event_id') ?? '').trim();
      const toteId = (get('tote_id') ?? '').trim();
      const rfidEpc = (get('rfid_epc') ?? '').trim().toUpperCase();
      if (!eventId || !toteId || !rfidEpc) {
        throw new Error(`Row ${rowNum}: event_id, tote_id, and rfid_epc cannot be empty.`);
      }
      if (seenInCsv.has(eventId)) {
        skippedDuplicates++;
        errors.push(`Row ${rowNum}: Duplicate event_id "${eventId}" within CSV skipped.`);
        continue;
      }
      seenInCsv.add(eventId);

      const exists = db.prepare('SELECT 1 FROM sensor_observations WHERE event_id = ?').get(eventId);
      if (exists) {
        skippedDuplicates++;
        errors.push(`Row ${rowNum}: Duplicate event_id "${eventId}" already exists in database.`);
        continue;
      }

      const rawLabel = (get('ground_truth_label') ?? '').trim();
      let validatedLabel: GroundTruthClassLabel | null = null;
      if (rawLabel) {
        if (!VALID_GROUND_TRUTH_LABELS.includes(rawLabel as GroundTruthClassLabel)) {
          throw new Error(
            `Row ${rowNum}: Invalid ground_truth_label "${rawLabel}". Allowed: GENUINE_CROSSING, STATIONARY_STRAY, UNCERTAIN.`
          );
        }
        validatedLabel = rawLabel as GroundTruthClassLabel;
      }

      const rssiMean = parseOptNum(get('rfid_rssi_mean_dbm'), 'rfid_rssi_mean_dbm', rowNum);
      const rssiMax = parseOptNum(get('rfid_rssi_max_dbm'), 'rfid_rssi_max_dbm', rowNum);
      const readCount = parseOptNum(get('rfid_read_count'), 'rfid_read_count', rowNum);
      const bleMotion = parseOptNum(get('ble_motion_energy'), 'ble_motion_energy', rowNum);
      const bleFreshness = parseOptNum(get('ble_packet_freshness_sec'), 'ble_packet_freshness_sec', rowNum);
      const mappingConf = parseOptNum(get('epc_ble_mapping_confidence'), 'epc_ble_mapping_confidence', rowNum);
      const rssiSlope = parseOptNum(get('rssi_time_slope_dbm_per_sec'), 'rssi_time_slope_dbm_per_sec', rowNum);
      const antDiv = parseOptNum(get('antenna_diversity'), 'antenna_diversity', rowNum);
      const antProg = parseOptNum(get('antenna_progression_score'), 'antenna_progression_score', rowNum);
      const irConfirmed = parseOptBool(get('ir_passage_confirmed'), 'ir_passage_confirmed', rowNum);
      const irG1 = parseOptBool(get('ir_gate1_triggered'), 'ir_gate1_triggered', rowNum);
      const irG2 = parseOptBool(get('ir_gate2_triggered'), 'ir_gate2_triggered', rowNum);
      const irDir = optStr(get('ir_direction'));

      const features: SensorObservationFeatures = {
        rssiMeanDbm: rssiMean,
        rssiMaxDbm: rssiMax,
        rssiTimeSlopeDbmPerSec: rssiSlope ?? 0,
        readCount: readCount ?? 1,
        antennaDiversity: antDiv ?? 1,
        antennaProgressionScore: antProg ?? 0.12,
        bleMotionEnergy: bleMotion,
        blePacketFreshnessSec: bleFreshness,
        epcBleMappingConfidence: mappingConf,
        irGateConfirmed: irConfirmed === null ? null : irConfirmed ? 1 : 0,
        irDirectionScore:
          irConfirmed === null ? null : irDir === 'INBOUND' || irDir === 'OUTBOUND' ? 1 : 0,
        phaseDeltaRad: null,
        dopplerHz: null,
      };

      recordSensorObservation({
        eventId,
        toteId,
        sourceMode: 'LIVE_HARDWARE',
        dataSource: optStr(get('data_source')) ?? 'CSV_IMPORT',
        collectionDate: optStr(get('collection_date')) ?? new Date().toISOString().slice(0, 10),
        testRunId: optStr(get('test_run_id')),
        rfidEpc,
        rfidRssiMeanDbm: rssiMean,
        rfidRssiMaxDbm: rssiMax,
        rfidReadCount: readCount,
        rfidAntennaId: optStr(get('rfid_antenna_id')),
        rfidAntennaSequence: optStr(get('rfid_antenna_sequence')),
        rfidReaderId: optStr(get('rfid_reader_id')),
        rfidFirstSeenAt: optStr(get('rfid_first_seen_at')),
        rfidLastSeenAt: optStr(get('rfid_last_seen_at')),
        bleDeviceId: optStr(get('ble_device_id')),
        blePairedToteId: optStr(get('ble_paired_tote_id')),
        bleAccelX: parseOptNum(get('ble_accel_x'), 'ble_accel_x', rowNum),
        bleAccelY: parseOptNum(get('ble_accel_y'), 'ble_accel_y', rowNum),
        bleAccelZ: parseOptNum(get('ble_accel_z'), 'ble_accel_z', rowNum),
        bleMotionEnergy: bleMotion,
        bleMotionEventAt: optStr(get('ble_motion_event_at')),
        blePacketFreshnessSec: bleFreshness,
        bleConnectionStatus: optStr(get('ble_connection_status')),
        irGate1Triggered: irG1,
        irGate2Triggered: irG2,
        irGateSequence: optStr(get('ir_gate_sequence')),
        irDirection: irDir,
        irGate1Timestamp: optStr(get('ir_gate1_timestamp')),
        irGate2Timestamp: optStr(get('ir_gate2_timestamp')),
        irPassageConfirmed: irConfirmed,
        epcBleMappingConfidence: mappingConf,
        sensorSyncStatus: optStr(get('sensor_sync_status')) ?? 'IMPORTED_VERIFIED',
        features,
        aiReferencePrediction: null,
        aiReferenceConfidence: null,
        aiReferenceModelVersion: null,
      });

      if (validatedLabel) {
        assignGroundTruthLabel({
          eventId,
          assignedLabel: validatedLabel,
          verifiedPhysicalCondition:
            optStr(get('verified_physical_condition')) ?? 'Verified via validated CSV import',
          supportingEvidence: optStr(get('supporting_evidence')) ?? 'CSV ground-truth import record',
          reviewNotes: optStr(get('review_notes')) ?? '',
          operatorId: params.operatorId,
          operatorName: params.operatorName,
          correctionReason: 'Imported from validated ground-truth CSV',
        });
      }
      importedCount++;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `Row ${rowNum}: invalid record`);
    }
  }

  return { importedCount, skippedDuplicates, errors };
}

// ---------- Dataset Preparation (Leakage-Free Group Splitting) ----------

export function prepareLeakageFreeDataset(params: {
  createdBy: string;
  trainRatio?: number;
  valRatio?: number;
  testRatio?: number;
  notes?: string;
}): {
  manifest: TrainingDatasetManifest;
  recordsForPython: Array<Record<string, unknown>>;
  datasetJsonPath: string;
} {
  const rows = db
    .prepare(
      `
      SELECT
        so.*,
        gt.assigned_label AS gt_label
      FROM sensor_observations so
      JOIN ground_truth_labels gt ON gt.event_id = so.event_id
      WHERE so.source_mode = 'LIVE_HARDWARE'
        AND so.validation_status != 'INVALID'
      ORDER BY so.created_at ASC
    `
    )
    .all() as Array<Record<string, unknown>>;

  const classCounts: Record<GroundTruthClassLabel, number> = {
    GENUINE_CROSSING: 0,
    STATIONARY_STRAY: 0,
    UNCERTAIN: 0,
  };
  for (const r of rows) {
    const lbl = String(r.gt_label) as GroundTruthClassLabel;
    if (lbl in classCounts) classCounts[lbl]++;
  }
  const distinctClasses = (Object.keys(classCounts) as GroundTruthClassLabel[]).filter((k) => classCounts[k] > 0);

  if (rows.length < MIN_REQUIRED_LABELLED) {
    throw new Error(
      `Cannot prepare dataset: ${rows.length} labelled real observations available, minimum ${MIN_REQUIRED_LABELLED} required.`
    );
  }
  if (distinctClasses.length < MIN_REQUIRED_CLASSES) {
    throw new Error(
      `Cannot prepare dataset: at least ${MIN_REQUIRED_CLASSES} distinct ground-truth classes are required (found ${distinctClasses.length}).`
    );
  }

  // Group records by test_run_id or (collection_date + hour window) to avoid data leakage across splits
  const groupKeyFor = (r: Record<string, unknown>): string => {
    if (r.test_run_id && String(r.test_run_id).trim()) {
      return `RUN:${String(r.test_run_id).trim()}`;
    }
    const ts = String(r.rfid_first_seen_at || r.created_at);
    return `DAYHOUR:${ts.slice(0, 13)}`;
  };

  const groupsMap = new Map<string, Array<Record<string, unknown>>>();
  for (const r of rows) {
    const key = groupKeyFor(r);
    const list = groupsMap.get(key) ?? [];
    list.push(r);
    groupsMap.set(key, list);
  }

  const groups = Array.from(groupsMap.entries()).map(([key, items]) => ({ key, items }));

  const trainRatio = params.trainRatio ?? 0.6;
  const valRatio = params.valRatio ?? 0.2;
  const testRatio = params.testRatio ?? 0.2;
  const totalRatio = Math.max(0.01, trainRatio + valRatio + testRatio);
  const normTrain = trainRatio / totalRatio;
  const normVal = valRatio / totalRatio;

  const assignments = new Map<string, 'TRAIN' | 'VALIDATION' | 'TEST'>();

  if (groups.length >= 3) {
    // Assign whole groups proportionally while protecting against empty splits
    const total = rows.length;
    const targetTrain = Math.max(4, Math.round(total * normTrain));
    const targetVal = Math.max(2, Math.round(total * normVal));
    let trainAcc = 0;
    let valAcc = 0;
    let testAcc = 0;

    // Sort larger groups first into train, alternate smaller into val/test
    const sortedGroups = [...groups].sort((a, b) => b.items.length - a.items.length);
    for (let i = 0; i < sortedGroups.length; i++) {
      const g = sortedGroups[i];
      let split: 'TRAIN' | 'VALIDATION' | 'TEST';
      if (testAcc === 0 && i === sortedGroups.length - 1) {
        split = 'TEST';
      } else if (valAcc === 0 && i === sortedGroups.length - 2) {
        split = 'VALIDATION';
      } else if (trainAcc < targetTrain) {
        split = 'TRAIN';
      } else if (valAcc < targetVal) {
        split = 'VALIDATION';
      } else {
        split = 'TEST';
      }
      if (split === 'TRAIN') trainAcc += g.items.length;
      else if (split === 'VALIDATION') valAcc += g.items.length;
      else testAcc += g.items.length;

      for (const item of g.items) {
        assignments.set(String(item.event_id), split);
      }
    }
  } else {
    // Chronological contiguous blocks per class so future observations are held out without leakage
    const perClass = new Map<string, Array<Record<string, unknown>>>();
    for (const r of rows) {
      const lbl = String(r.gt_label);
      const list = perClass.get(lbl) ?? [];
      list.push(r);
      perClass.set(lbl, list);
    }
    for (const list of perClass.values()) {
      const n = list.length;
      const nVal = Math.max(1, Math.round(n * normVal));
      const nTest = Math.max(1, Math.round(n * (1 - normTrain - normVal)));
      const nTrain = Math.max(1, n - nVal - nTest);
      for (let idx = 0; idx < n; idx++) {
        const split: 'TRAIN' | 'VALIDATION' | 'TEST' =
          idx < nTrain ? 'TRAIN' : idx < nTrain + nVal ? 'VALIDATION' : 'TEST';
        assignments.set(String(list[idx].event_id), split);
      }
    }
  }

  let trainCount = 0;
  let validationCount = 0;
  let testCount = 0;
  const recordsForPython: Array<Record<string, unknown>> = [];

  db.exec('BEGIN');
  try {
    db.prepare("UPDATE sensor_observations SET split_assignment = NULL WHERE source_mode = 'LIVE_HARDWARE'").run();
    const updateSplit = db.prepare('UPDATE sensor_observations SET split_assignment = ? WHERE event_id = ?');

    for (const r of rows) {
      const eventId = String(r.event_id);
      const split = assignments.get(eventId) ?? 'TRAIN';
      if (split === 'TRAIN') trainCount++;
      else if (split === 'VALIDATION') validationCount++;
      else testCount++;

      updateSplit.run(split, eventId);
      const features = JSON.parse(String(r.features_json)) as SensorObservationFeatures;
      recordsForPython.push({
        dataset_id: String(r.dataset_id),
        event_id: eventId,
        tote_id: String(r.tote_id),
        split,
        group_key: groupKeyFor(r),
        label: String(r.gt_label),
        features,
      });
    }

    const datasetVersionId = `DSV-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const createdAt = new Date().toISOString();
    const manifest: TrainingDatasetManifest = {
      datasetVersionId,
      createdAt,
      createdBy: params.createdBy,
      sourceFilter: 'LIVE_HARDWARE',
      totalEligibleRecords: rows.length,
      trainCount,
      validationCount,
      testCount,
      classDistribution: classCounts,
      groupSplitBy: groups.length >= 3 ? 'test_run_id / hourly_session_group' : 'chronological_per_class_block',
      leakageVerified: true,
      notes: params.notes?.trim() || 'Prepared leakage-free real hardware dataset',
    };

    db.prepare(
      `
      INSERT INTO training_datasets (
        dataset_version_id, created_at, created_by, source_filter,
        total_eligible_records, train_count, validation_count, test_count,
        class_distribution_json, group_split_by, leakage_verified, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      manifest.datasetVersionId,
      manifest.createdAt,
      manifest.createdBy,
      manifest.sourceFilter,
      manifest.totalEligibleRecords,
      manifest.trainCount,
      manifest.validationCount,
      manifest.testCount,
      JSON.stringify(manifest.classDistribution),
      manifest.groupSplitBy,
      1,
      manifest.notes
    );

    db.exec('COMMIT');

    const datasetJsonPath = resolveSafeDatasetPath(`${datasetVersionId}.json`);
    fs.writeFileSync(
      datasetJsonPath,
      JSON.stringify({ manifest, records: recordsForPython }, null, 2),
      'utf8'
    );

    return { manifest, recordsForPython, datasetJsonPath };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

// ---------- Training Runs, Model Versions, Evaluations & Deployments ----------

export function createTrainingRun(params: {
  runId: string;
  datasetVersionId: string;
  modelName: string;
  triggeredBy: string;
  hyperparameters: TrainingHyperparameters;
  trainCount: number;
  valCount: number;
  testCount: number;
  notes: string;
}): void {
  db.prepare(
    `
    INSERT INTO training_runs (
      run_id, dataset_version_id, model_name, model_version, status,
      started_at, completed_at, triggered_by, hyperparameters_json,
      train_count, val_count, test_count, error_message,
      validation_accuracy, test_accuracy, test_macro_f1, notes
    ) VALUES (?, ?, ?, NULL, 'TRAINING', ?, NULL, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?)
  `
  ).run(
    params.runId,
    params.datasetVersionId,
    params.modelName,
    new Date().toISOString(),
    params.triggeredBy,
    JSON.stringify(params.hyperparameters),
    params.trainCount,
    params.valCount,
    params.testCount,
    params.notes
  );
}

export function completeTrainingRunSuccess(params: {
  runId: string;
  modelVersion: string;
  modelName: string;
  datasetVersionId: string;
  algorithm: string;
  artifactPath: string;
  trainedBy: string;
  featureNames: string[];
  classLabels: GroundTruthClassLabel[];
  hyperparameters: TrainingHyperparameters;
  validationMetrics: Omit<ModelEvaluationMetrics, 'id'>;
  testMetrics: Omit<ModelEvaluationMetrics, 'id'>;
}): void {
  const nowIso = new Date().toISOString();
  const valId = `EVAL-VAL-${params.runId}`;
  const testId = `EVAL-TEST-${params.runId}`;

  db.exec('BEGIN');
  try {
    db.prepare(
      `
      UPDATE training_runs
      SET status = 'TRAINED',
          model_version = ?,
          completed_at = ?,
          validation_accuracy = ?,
          test_accuracy = ?,
          test_macro_f1 = ?,
          error_message = NULL
      WHERE run_id = ?
    `
    ).run(
      params.modelVersion,
      nowIso,
      params.validationMetrics.accuracy,
      params.testMetrics.accuracy,
      params.testMetrics.macroF1,
      params.runId
    );

    // IMPORTANT: Never auto-deploy after training! New model always starts as 'TRAINED'.
    db.prepare(
      `
      INSERT INTO model_versions (
        model_version, model_name, run_id, dataset_version_id, algorithm,
        artifact_path, trained_at, trained_by, status,
        feature_names_json, class_labels_json, hyperparameters_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'TRAINED', ?, ?, ?)
    `
    ).run(
      params.modelVersion,
      params.modelName,
      params.runId,
      params.datasetVersionId,
      params.algorithm,
      params.artifactPath,
      nowIso,
      params.trainedBy,
      JSON.stringify(params.featureNames),
      JSON.stringify(params.classLabels),
      JSON.stringify(params.hyperparameters)
    );

    const insertEval = db.prepare(
      `
      INSERT INTO model_evaluations (
        id, model_version, run_id, split_name, sample_count,
        accuracy, macro_precision, macro_recall, macro_f1,
        false_acceptance_rate, false_rejection_rate,
        confusion_matrix_json, per_class_json, extended_eval_json, evaluated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    );

    for (const [evalId, m] of [
      [valId, params.validationMetrics],
      [testId, params.testMetrics],
    ] as const) {
      const extendedPayload = {
        confidenceIntervals: m.confidenceIntervals ?? undefined,
        brierScore: m.brierScore ?? undefined,
        ece: m.ece ?? undefined,
        calibrationBins: m.calibrationBins ?? undefined,
        baselines: m.baselines ?? undefined,
        abstentionCurve: m.abstentionCurve ?? undefined,
        robustnessScenarios: m.robustnessScenarios ?? undefined,
      };
      insertEval.run(
        evalId,
        params.modelVersion,
        params.runId,
        m.splitName,
        m.sampleCount,
        m.accuracy,
        m.macroPrecision,
        m.macroRecall,
        m.macroF1,
        m.falseAcceptanceRate,
        m.falseRejectionRate,
        JSON.stringify(m.confusionMatrix),
        JSON.stringify(m.perClass),
        JSON.stringify(extendedPayload),
        m.evaluatedAt
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

export function failTrainingRun(runId: string, errorMessage: string): void {
  db.prepare(
    `
    UPDATE training_runs
    SET status = 'FAILED', completed_at = ?, error_message = ?
    WHERE run_id = ?
  `
  ).run(new Date().toISOString(), errorMessage, runId);
}

export function deployModelVersion(params: {
  modelVersion: string;
  deployedBy: string;
  reason: string;
  action?: 'DEPLOY' | 'ROLLBACK';
}): ModelDeploymentRecord {
  const target = db
    .prepare('SELECT * FROM model_versions WHERE model_version = ?')
    .get(params.modelVersion) as Record<string, unknown> | undefined;
  if (!target) {
    throw new Error(`Model version ${params.modelVersion} not found.`);
  }
  const safePath = resolveSafeModelPath(path.basename(String(target.artifact_path)));
  if (!fs.existsSync(safePath)) {
    throw new Error(`Model artifact file for ${params.modelVersion} is missing on disk.`);
  }

  const currentDeployed = db
    .prepare("SELECT model_version FROM model_versions WHERE status = 'DEPLOYED' LIMIT 1")
    .get() as { model_version: string } | undefined;

  const prevVersion = currentDeployed?.model_version ?? null;
  const nowIso = new Date().toISOString();
  const depId = `DEP-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const action = params.action ?? 'DEPLOY';

  db.exec('BEGIN');
  try {
    db.prepare("UPDATE model_versions SET status = 'ARCHIVED' WHERE status = 'DEPLOYED'").run();
    db.prepare("UPDATE model_versions SET status = 'DEPLOYED' WHERE model_version = ?").run(params.modelVersion);
    db.prepare(
      `
      INSERT INTO model_deployments (id, model_version, action, previous_model_version, deployed_by, deployed_at, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(depId, params.modelVersion, action, prevVersion, params.deployedBy, nowIso, params.reason);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }

  return {
    id: depId,
    modelVersion: params.modelVersion,
    action,
    previousModelVersion: prevVersion,
    deployedBy: params.deployedBy,
    deployedAt: nowIso,
    reason: params.reason,
  };
}

export function undeployToBaseline(params: { deployedBy: string; reason: string }): ModelDeploymentRecord {
  const currentDeployed = db
    .prepare("SELECT model_version FROM model_versions WHERE status = 'DEPLOYED' LIMIT 1")
    .get() as { model_version: string } | undefined;
  const prevVersion = currentDeployed?.model_version ?? null;
  const nowIso = new Date().toISOString();
  const depId = `DEP-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  db.exec('BEGIN');
  try {
    db.prepare("UPDATE model_versions SET status = 'TRAINED' WHERE status = 'DEPLOYED'").run();
    db.prepare(
      `
      INSERT INTO model_deployments (id, model_version, action, previous_model_version, deployed_by, deployed_at, reason)
      VALUES (?, 'untrained-abstain-safe', 'UNDEPLOY', ?, ?, ?, ?)
    `
    ).run(depId, prevVersion, params.deployedBy, nowIso, params.reason);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }

  return {
    id: depId,
    modelVersion: 'untrained-abstain-safe',
    action: 'UNDEPLOY',
    previousModelVersion: prevVersion,
    deployedBy: params.deployedBy,
    deployedAt: nowIso,
    reason: params.reason,
  };
}

export function getActiveDeployedModelRecord(): {
  modelVersion: string;
  modelName: string;
  artifactPath: string;
} | null {
  const row = db
    .prepare("SELECT model_version, model_name, artifact_path FROM model_versions WHERE status = 'DEPLOYED' LIMIT 1")
    .get() as { model_version: string; model_name: string; artifact_path: string } | undefined;
  if (!row) return null;
  try {
    const safePath = resolveSafeModelPath(path.basename(row.artifact_path));
    if (!fs.existsSync(safePath)) return null;
    return {
      modelVersion: row.model_version,
      modelName: row.model_name,
      artifactPath: safePath,
    };
  } catch {
    return null;
  }
}

function mapEvalRow(r: Record<string, unknown>): ModelEvaluationMetrics {
  let ext: Record<string, unknown> = {};
  if (r.extended_eval_json) {
    try {
      ext = JSON.parse(String(r.extended_eval_json)) as Record<string, unknown>;
    } catch {
      ext = {};
    }
  }
  return {
    id: String(r.id),
    modelVersion: String(r.model_version),
    runId: String(r.run_id),
    splitName: String(r.split_name) as 'VALIDATION' | 'TEST',
    sampleCount: Number(r.sample_count),
    accuracy: Number(r.accuracy),
    macroPrecision: Number(r.macro_precision),
    macroRecall: Number(r.macro_recall),
    macroF1: Number(r.macro_f1),
    falseAcceptanceRate: Number(r.false_acceptance_rate),
    falseRejectionRate: Number(r.false_rejection_rate),
    confusionMatrix: JSON.parse(String(r.confusion_matrix_json)) as {
      labels: GroundTruthClassLabel[];
      matrix: number[][];
    },
    perClass: JSON.parse(String(r.per_class_json)) as ClassMetricBreakdown[],
    confidenceIntervals: ext.confidenceIntervals as ModelEvaluationMetrics['confidenceIntervals'],
    brierScore: typeof ext.brierScore === 'number' ? ext.brierScore : undefined,
    ece: typeof ext.ece === 'number' ? ext.ece : undefined,
    calibrationBins: ext.calibrationBins as ModelEvaluationMetrics['calibrationBins'],
    baselines: ext.baselines as BaselineComparisonMetric[] | undefined,
    abstentionCurve: ext.abstentionCurve as AbstentionPoint[] | undefined,
    robustnessScenarios: ext.robustnessScenarios as RobustnessScenarioMetric[] | undefined,
    evaluatedAt: String(r.evaluated_at),
  };
}

export function getTrainingOverview(): TrainingOverviewSnapshot {
  const totalRealRecords = (
    db.prepare("SELECT COUNT(*) as c FROM sensor_observations WHERE source_mode = 'LIVE_HARDWARE'").get() as { c: number }
  ).c;
  const labelledRealRecords = (
    db
      .prepare(
        `
        SELECT COUNT(*) as c
        FROM sensor_observations so
        JOIN ground_truth_labels gt ON gt.event_id = so.event_id
        WHERE so.source_mode = 'LIVE_HARDWARE'
      `
      )
      .get() as { c: number }
  ).c;
  const unlabelledRealRecords = Math.max(0, totalRealRecords - labelledRealRecords);

  const simulatedIsolatedCount = (
    db.prepare("SELECT COUNT(*) as c FROM sensor_observations WHERE source_mode = 'SIMULATED'").get() as { c: number }
  ).c;
  const missingBleCount = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM sensor_observations WHERE source_mode = 'LIVE_HARDWARE' AND ble_motion_energy IS NULL"
      )
      .get() as { c: number }
  ).c;
  const missingIrCount = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM sensor_observations WHERE source_mode = 'LIVE_HARDWARE' AND ir_passage_confirmed IS NULL"
      )
      .get() as { c: number }
  ).c;

  const classRows = db
    .prepare(
      `
      SELECT gt.assigned_label AS lbl, COUNT(*) as c
      FROM sensor_observations so
      JOIN ground_truth_labels gt ON gt.event_id = so.event_id
      WHERE so.source_mode = 'LIVE_HARDWARE'
      GROUP BY gt.assigned_label
    `
    )
    .all() as Array<{ lbl: string; c: number }>;

  const classCounts: Record<GroundTruthClassLabel, number> = {
    GENUINE_CROSSING: 0,
    STATIONARY_STRAY: 0,
    UNCERTAIN: 0,
  };
  for (const row of classRows) {
    if (row.lbl in classCounts) {
      classCounts[row.lbl as GroundTruthClassLabel] = Number(row.c);
    }
  }
  const distinctClassesPresent = (Object.keys(classCounts) as GroundTruthClassLabel[]).filter(
    (k) => classCounts[k] > 0
  );

  const splitRows = db
    .prepare(
      "SELECT split_assignment, COUNT(*) as c FROM sensor_observations WHERE source_mode = 'LIVE_HARDWARE' AND split_assignment IS NOT NULL GROUP BY split_assignment"
    )
    .all() as Array<{ split_assignment: string; c: number }>;
  let trainSize = 0;
  let validationSize = 0;
  let testSize = 0;
  for (const r of splitRows) {
    if (r.split_assignment === 'TRAIN') trainSize = Number(r.c);
    else if (r.split_assignment === 'VALIDATION') validationSize = Number(r.c);
    else if (r.split_assignment === 'TEST') testSize = Number(r.c);
  }

  const blockers: string[] = [];
  if (totalRealRecords === 0) {
    blockers.push('No real warehouse sensor observations captured yet (Live Mode or CSV import required).');
  }
  if (labelledRealRecords < MIN_REQUIRED_LABELLED) {
    blockers.push(
      `Minimum ${MIN_REQUIRED_LABELLED} manually labelled real observations required (currently ${labelledRealRecords}).`
    );
  }
  if (distinctClassesPresent.length < MIN_REQUIRED_CLASSES) {
    blockers.push(
      `At least ${MIN_REQUIRED_CLASSES} distinct ground-truth classes are required before training (currently ${distinctClassesPresent.length}).`
    );
  }

  const runRows = db
    .prepare('SELECT * FROM training_runs ORDER BY started_at DESC LIMIT 30')
    .all() as Array<Record<string, unknown>>;
  const runs: TrainingRunRecord[] = runRows.map((r) => ({
    runId: String(r.run_id),
    datasetVersionId: String(r.dataset_version_id),
    modelName: String(r.model_name),
    modelVersion: r.model_version ? String(r.model_version) : null,
    status: String(r.status) as TrainingRunRecord['status'],
    startedAt: String(r.started_at),
    completedAt: r.completed_at ? String(r.completed_at) : null,
    triggeredBy: String(r.triggered_by),
    hyperparameters: JSON.parse(String(r.hyperparameters_json)) as TrainingHyperparameters,
    trainCount: Number(r.train_count),
    valCount: Number(r.val_count),
    testCount: Number(r.test_count),
    errorMessage: r.error_message ? String(r.error_message) : null,
    validationAccuracy: r.validation_accuracy !== null ? Number(r.validation_accuracy) : null,
    testAccuracy: r.test_accuracy !== null ? Number(r.test_accuracy) : null,
    testMacroF1: r.test_macro_f1 !== null ? Number(r.test_macro_f1) : null,
    notes: String(r.notes),
  }));

  const evalRows = db.prepare('SELECT * FROM model_evaluations').all() as Array<Record<string, unknown>>;
  const evalsByModel = new Map<string, { val: ModelEvaluationMetrics | null; test: ModelEvaluationMetrics | null }>();
  for (const er of evalRows) {
    const m = mapEvalRow(er);
    const entry = evalsByModel.get(m.modelVersion) ?? { val: null, test: null };
    if (m.splitName === 'VALIDATION') entry.val = m;
    else entry.test = m;
    evalsByModel.set(m.modelVersion, entry);
  }

  const modelRows = db
    .prepare('SELECT * FROM model_versions ORDER BY trained_at DESC LIMIT 30')
    .all() as Array<Record<string, unknown>>;
  const models: ModelVersionRecord[] = modelRows.map((r) => {
    const mv = String(r.model_version);
    const ev = evalsByModel.get(mv) ?? { val: null, test: null };
    return {
      modelVersion: mv,
      modelName: String(r.model_name),
      runId: String(r.run_id),
      datasetVersionId: String(r.dataset_version_id),
      algorithm: String(r.algorithm),
      artifactPath: String(r.artifact_path),
      trainedAt: String(r.trained_at),
      trainedBy: String(r.trained_by),
      status: String(r.status) as ModelVersionRecord['status'],
      featureNames: JSON.parse(String(r.feature_names_json)) as string[],
      classLabels: JSON.parse(String(r.class_labels_json)) as GroundTruthClassLabel[],
      hyperparameters: JSON.parse(String(r.hyperparameters_json)) as TrainingHyperparameters,
      validationMetrics: ev.val,
      testMetrics: ev.test,
    };
  });

  const depRows = db
    .prepare('SELECT * FROM model_deployments ORDER BY deployed_at DESC LIMIT 30')
    .all() as Array<Record<string, unknown>>;
  const deployments: ModelDeploymentRecord[] = depRows.map((r) => ({
    id: String(r.id),
    modelVersion: String(r.model_version),
    action: String(r.action) as ModelDeploymentRecord['action'],
    previousModelVersion: r.previous_model_version ? String(r.previous_model_version) : null,
    deployedBy: String(r.deployed_by),
    deployedAt: String(r.deployed_at),
    reason: String(r.reason),
  }));

  const dsRow = db
    .prepare('SELECT * FROM training_datasets ORDER BY created_at DESC LIMIT 1')
    .get() as Record<string, unknown> | undefined;
  const latestDatasetManifest: TrainingDatasetManifest | null = dsRow
    ? {
        datasetVersionId: String(dsRow.dataset_version_id),
        createdAt: String(dsRow.created_at),
        createdBy: String(dsRow.created_by),
        sourceFilter: 'LIVE_HARDWARE',
        totalEligibleRecords: Number(dsRow.total_eligible_records),
        trainCount: Number(dsRow.train_count),
        validationCount: Number(dsRow.validation_count),
        testCount: Number(dsRow.test_count),
        classDistribution: JSON.parse(String(dsRow.class_distribution_json)) as Record<GroundTruthClassLabel, number>,
        groupSplitBy: String(dsRow.group_split_by),
        leakageVerified: Boolean(dsRow.leakage_verified),
        notes: String(dsRow.notes),
      }
    : null;

  const latestRun = runs[0] ?? null;
  const latestSuccessRun = runs.find((r) => r.status === 'TRAINED') ?? null;
  const deployedModel = models.find((m) => m.status === 'DEPLOYED') ?? null;

  let modelStatus: ModelLifecycleStatus = 'NOT_TRAINED';
  if (latestRun?.status === 'TRAINING') modelStatus = 'TRAINING';
  else if (models.length > 0 && latestRun?.status === 'FAILED') modelStatus = 'FAILED';
  else if (models.length > 0) modelStatus = 'TRAINED';
  else if (latestRun?.status === 'FAILED') modelStatus = 'FAILED';

  const latestTrainedModel = models[0] ?? null;
  const evaluationStatus: TrainingOverviewSnapshot['evaluationStatus'] =
    latestTrainedModel?.testMetrics
      ? 'EVALUATED'
      : latestRun?.status === 'FAILED'
        ? 'FAILED'
        : 'NOT_EVALUATED';

  return {
    currentModelName: deployedModel?.modelName ?? latestTrainedModel?.modelName ?? 'No Trained GBDT Deployed',
    currentModelVersion: deployedModel?.modelVersion ?? 'untrained-abstain-safe',
    deployedModelVersion: deployedModel?.modelVersion ?? null,
    isBaselineModel: !deployedModel,
    modelStatus,
    evaluationStatus,
    lastTrainingDate: latestSuccessRun?.completedAt ?? null,
    counts: {
      totalRealRecords,
      labelledRealRecords,
      unlabelledRealRecords,
      simulatedIsolatedCount,
      trainSize,
      validationSize,
      testSize,
      missingBleCount,
      missingIrCount,
    },
    readiness: {
      minRequiredLabelled: MIN_REQUIRED_LABELLED,
      minRequiredClasses: MIN_REQUIRED_CLASSES,
      distinctClassesPresent,
      classCounts,
      canPrepareDataset: blockers.length === 0,
      canTrainModel: blockers.length === 0,
      blockers,
    },
    latestRun,
    latestDatasetManifest,
    models,
    runs,
    deployments,
  };
}

export function computeWilsonCi(successes: number, total: number, z = 1.96): WilsonConfidenceInterval {
  if (total <= 0) {
    return { estimate: 0, lower: 0, upper: 0, sampleCount: 0 };
  }
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total)) / denom;
  return {
    estimate: Number(p.toFixed(4)),
    lower: Number(Math.max(0, center - half).toFixed(4)),
    upper: Number(Math.min(1, center + half).toFixed(4)),
    sampleCount: total,
  };
}

export function computeBusinessErrorMetrics(
  predictions: FusionPrediction[],
  sourceMode: SourceTag | 'MIXED'
): BusinessErrorMetrics {
  const sampleCount = predictions.length;
  const reviewRequiredCount = predictions.filter((p) => p.disposition === 'REVIEW_REQUIRED').length;
  const labeled = predictions.filter((p) => p.groundTruthLabel !== 'UNKNOWN');
  const stationaryEvents = labeled.filter((p) => p.groundTruthLabel === 'STATIONARY');
  const crossingEvents = labeled.filter((p) => p.groundTruthLabel === 'CROSSING');

  const phantomCount = stationaryEvents.filter((p) => p.predictedClass === 'GENUINE_CROSSING').length;
  const missedCount = crossingEvents.filter((p) => p.predictedClass !== 'GENUINE_CROSSING').length;

  const phantomCrossingRate =
    stationaryEvents.length > 0 ? Number((phantomCount / stationaryEvents.length).toFixed(4)) : null;
  const missedCrossingRate =
    crossingEvents.length > 0 ? Number((missedCount / crossingEvents.length).toFixed(4)) : null;
  const reviewQueueBurdenPct =
    sampleCount > 0 ? Number(((reviewRequiredCount / sampleCount) * 100).toFixed(2)) : null;

  let strayLeakagePerStationaryHour: number | null = null;
  if (stationaryEvents.length > 0 && predictions.length >= 2) {
    const times = predictions.map((p) => Date.parse(p.timestamp)).filter((t) => Number.isFinite(t));
    const spanHours =
      times.length >= 2 ? Math.max(1 / 60, (Math.max(...times) - Math.min(...times)) / 3600000) : 1 / 60;
    strayLeakagePerStationaryHour = Number((phantomCount / spanHours).toFixed(2));
  }

  return {
    sampleCount,
    labelledCount: labeled.length,
    computedAt: new Date().toISOString(),
    sourceMode,
    phantomCrossingRate,
    missedCrossingRate,
    reviewQueueBurdenPct,
    strayLeakagePerStationaryHour,
    reviewRequiredCount,
    phantomCount,
    missedCount,
  };
}

export function computeDriftAndOverrideSummary(params: {
  baselineModelVersion: string | null;
  rssiBaseline: {
    count?: number;
    mean?: number | null;
    std?: number | null;
    bins?: Array<{ label: string; count: number; share: number }>;
  } | null;
  sourceMode: SourceTag;
}): DriftAndOverrideSummary {
  const { baselineModelVersion, rssiBaseline, sourceMode } = params;

  const rssiRows = db
    .prepare('SELECT rssi_dbm FROM rfid_observations WHERE source_mode = ? ORDER BY timestamp DESC LIMIT 400')
    .all(sourceMode) as Array<{ rssi_dbm: number }>;
  const rssiValues = rssiRows.map((r) => Number(r.rssi_dbm)).filter((v) => Number.isFinite(v));

  const liveSampleCount = rssiValues.length;
  const liveMeanDbm =
    liveSampleCount > 0 ? Number((rssiValues.reduce((a, b) => a + b, 0) / liveSampleCount).toFixed(2)) : null;

  const binLabels: Array<{ label: string; match: (v: number) => boolean }> = [
    { label: '<-72 dBm', match: (v) => v < -72 },
    { label: '-72..-65 dBm', match: (v) => v >= -72 && v < -65 },
    { label: '-65..-58 dBm', match: (v) => v >= -65 && v < -58 },
    { label: '>-58 dBm', match: (v) => v >= -58 },
  ];

  const trainMeanDbm =
    rssiBaseline?.mean !== undefined && rssiBaseline?.mean !== null ? Number(rssiBaseline.mean.toFixed(2)) : null;
  const trainStdDbm =
    rssiBaseline?.std !== undefined && rssiBaseline?.std !== null ? Number(rssiBaseline.std.toFixed(2)) : null;
  const shiftDbm =
    liveMeanDbm !== null && trainMeanDbm !== null ? Number((liveMeanDbm - trainMeanDbm).toFixed(2)) : null;
  const zScore =
    shiftDbm !== null && trainStdDbm !== null && trainStdDbm > 0.1
      ? Number((shiftDbm / trainStdDbm).toFixed(2))
      : null;

  let psi: number | null = null;
  const bins = binLabels.map((b, idx) => {
    const trainShare = rssiBaseline?.bins?.[idx]?.share ?? 0;
    const liveShare =
      liveSampleCount > 0 ? Number((rssiValues.filter(b.match).length / liveSampleCount).toFixed(4)) : 0;
    return { label: b.label, trainShare, liveShare };
  });

  if (rssiBaseline?.bins && rssiBaseline.bins.length === binLabels.length && liveSampleCount >= 8) {
    let psiAcc = 0;
    for (const bin of bins) {
      const pTrain = Math.max(0.01, bin.trainShare);
      const pLive = Math.max(0.01, bin.liveShare);
      psiAcc += (pLive - pTrain) * Math.log(pLive / pTrain);
    }
    psi = Number(psiAcc.toFixed(4));
  }

  let status: DriftAndOverrideSummary['rssiDrift']['status'] = 'NO_BASELINE';
  if (baselineModelVersion && rssiBaseline) {
    if (liveSampleCount < 8 || psi === null) {
      status = 'INSUFFICIENT_LIVE_DATA';
    } else if (psi >= 0.25) {
      status = 'SEVERE_DRIFT';
    } else if (psi >= 0.1) {
      status = 'MODERATE_SHIFT';
    } else {
      status = 'NOMINAL';
    }
  }

  const overrideRows = db
    .prepare('SELECT * FROM operator_overrides WHERE source_mode = ? ORDER BY timestamp DESC LIMIT 100')
    .all(sourceMode) as Array<Record<string, unknown>>;

  const totalResolutions = overrideRows.length;
  const disagreementCount = overrideRows.filter((r) => Boolean(r.is_disagreement)).length;
  const overrideRatePct =
    totalResolutions > 0 ? Number(((disagreementCount / totalResolutions) * 100).toFixed(1)) : null;
  const verifiedCrossingsByOperator = overrideRows.filter(
    (r) => String(r.operator_decision) === 'VERIFIED_CROSSING'
  ).length;
  const confirmedStraysByOperator = overrideRows.filter(
    (r) => String(r.operator_decision) === 'CONFIRMED_STRAY'
  ).length;
  const rescanDispatchedCount = overrideRows.filter(
    (r) => String(r.operator_decision) === 'RESCAN_DISPATCHED'
  ).length;

  return {
    computedAt: new Date().toISOString(),
    baselineModelVersion,
    rssiDrift: {
      liveSampleCount,
      liveMeanDbm,
      trainMeanDbm,
      trainStdDbm,
      shiftDbm,
      zScore,
      psi,
      status,
      bins,
    },
    overrides: {
      totalResolutions,
      disagreementCount,
      overrideRatePct,
      verifiedCrossingsByOperator,
      confirmedStraysByOperator,
      rescanDispatchedCount,
      recentOverrides: overrideRows.slice(0, 12).map((r) => ({
        id: String(r.id),
        timestamp: String(r.timestamp),
        toteId: String(r.tote_id),
        aiPredictedClass: String(r.ai_predicted_class),
        aiConfidence: Number(r.ai_confidence),
        operatorDecision: String(r.operator_decision),
        operatorName: String(r.operator_name),
      })),
    },
  };
}

export function generateWeeklyModelCard(driftSummary: DriftAndOverrideSummary): WeeklyModelCard {
  const overview = getTrainingOverview();
  const activeModel =
    overview.models.find((m) => m.status === 'DEPLOYED') ?? overview.models[0] ?? null;
  const test = activeModel?.testMetrics ?? null;
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const weekWindow = `${sevenDaysAgo.toISOString().slice(0, 10)} to ${now.toISOString().slice(0, 10)}`;

  const limitations: string[] = [];
  if (!activeModel) {
    limitations.push('No trained Python GBDT model artifact has been trained or deployed yet; safety abstention is active.');
  }
  if (overview.counts.missingBleCount > 0) {
    limitations.push(`${overview.counts.missingBleCount} real hardware records lacked BLE IMU telemetry.`);
  }
  if (overview.counts.missingIrCount > 0) {
    limitations.push(`${overview.counts.missingIrCount} real hardware records lacked IR optical gate confirmation.`);
  }
  if (driftSummary.rssiDrift.status === 'SEVERE_DRIFT' || driftSummary.rssiDrift.status === 'MODERATE_SHIFT') {
    limitations.push(`UHF RSSI drift status is ${driftSummary.rssiDrift.status} (PSI ${driftSummary.rssiDrift.psi ?? 'N/A'}).`);
  }
  if (limitations.length === 0) {
    limitations.push('Evaluated on leakage-free grouped test split with live drift and override telemetry monitored.');
  }

  const accStr = test ? `${(test.accuracy * 100).toFixed(1)}%` : 'N/A (No Model Evaluated)';
  const ciStr = test?.confidenceIntervals?.accuracy
    ? `[${(test.confidenceIntervals.accuracy.lower * 100).toFixed(1)}%, ${(test.confidenceIntervals.accuracy.upper * 100).toFixed(1)}%]`
    : 'N/A';

  const markdownLines = [
    `# D5 Hybrid BLE + UHF RFID Fusion — Weekly Model Card`,
    `- **Report Window:** ${weekWindow}`,
    `- **Generated At:** ${now.toISOString()}`,
    `- **Model Name:** ${activeModel?.modelName ?? overview.currentModelName}`,
    `- **Model Version:** ${activeModel?.modelVersion ?? 'None Deployed (Safety Abstention)'}`,
    `- **Lifecycle Status:** ${overview.modelStatus}`,
    `- **Evaluation Date:** ${test?.evaluatedAt ?? 'Not Evaluated'}`,
    `- **Unseen Test Sample Size:** n = ${test?.sampleCount ?? 0}`,
    `- **Grouped Split Strategy:** ${overview.latestDatasetManifest?.groupSplitBy ?? 'Pending Dataset Snapshot'}`,
    ``,
    `## Test Performance & Calibration`,
    `- **Accuracy (95% Wilson CI):** ${accStr} ${ciStr}`,
    `- **Macro F1:** ${test ? `${(test.macroF1 * 100).toFixed(1)}%` : 'N/A'}`,
    `- **False Acceptance Rate (Phantom Crossing):** ${test ? `${(test.falseAcceptanceRate * 100).toFixed(1)}%` : 'N/A'}`,
    `- **False Rejection Rate (Missed Crossing):** ${test ? `${(test.falseRejectionRate * 100).toFixed(1)}%` : 'N/A'}`,
    `- **ECE / Brier Score:** ${test?.ece ?? 'N/A'} / ${test?.brierScore ?? 'N/A'}`,
    ``,
    `## Baseline Comparisons`,
    ...(test?.baselines?.length
      ? test.baselines.map(
          (b) =>
            `- **${b.label}**: Acc ${(b.accuracy * 100).toFixed(1)}% [${(b.accuracyCi95.lower * 100).toFixed(1)}%, ${(b.accuracyCi95.upper * 100).toFixed(1)}%], Macro F1 ${(b.macroF1 * 100).toFixed(1)}% (n=${b.sampleCount})`
        )
      : ['- No baseline comparison available until a model is trained on real labelled data.']),
    ``,
    `## Drift & Operator Overrides`,
    `- **RSSI Drift Status:** ${driftSummary.rssiDrift.status} (Live mean ${driftSummary.rssiDrift.liveMeanDbm ?? 'N/A'} dBm vs Train mean ${driftSummary.rssiDrift.trainMeanDbm ?? 'N/A'} dBm, PSI ${driftSummary.rssiDrift.psi ?? 'N/A'}, live n=${driftSummary.rssiDrift.liveSampleCount})`,
    `- **Operator Resolutions / Disagreements:** ${driftSummary.overrides.totalResolutions} total, ${driftSummary.overrides.disagreementCount} overrides (${driftSummary.overrides.overrideRatePct ?? 0}%)`,
    ``,
    `## Known Limitations & Operational Notes`,
    ...limitations.map((l) => `- ${l}`),
  ];

  return {
    generatedAt: now.toISOString(),
    weekWindow,
    modelVersion: activeModel?.modelVersion ?? null,
    modelName: activeModel?.modelName ?? overview.currentModelName,
    modelStatus: overview.modelStatus,
    evaluationDate: test?.evaluatedAt ?? null,
    testSampleCount: test?.sampleCount ?? 0,
    datasetVersionId: overview.latestDatasetManifest?.datasetVersionId ?? null,
    groupSplitBy: overview.latestDatasetManifest?.groupSplitBy ?? null,
    metricsSummary: {
      accuracy: test?.accuracy ?? null,
      accuracyCi95: test?.confidenceIntervals?.accuracy ?? null,
      macroF1: test?.macroF1 ?? null,
      far: test?.falseAcceptanceRate ?? null,
      frr: test?.falseRejectionRate ?? null,
      ece: test?.ece ?? null,
      brierScore: test?.brierScore ?? null,
    },
    baselineSummary: test?.baselines ?? [],
    robustnessSummary: test?.robustnessScenarios ?? [],
    driftAndOverrides: driftSummary,
    limitationsAndNotes: limitations,
    markdownReport: markdownLines.join('\n'),
  };
}

