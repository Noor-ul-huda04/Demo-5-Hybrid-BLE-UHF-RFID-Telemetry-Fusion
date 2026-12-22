import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gatewayObservedEpcs, MAX_LIVE_TOTE_PACKAGES, registeredPackagesByEpc, visibleToteId } from '../src/lib/liveRfid.ts';
import { DEFAULT_GATEWAY_APIS } from './hardware/gatewayClient.ts';
import type {
  AntennaId,
  BleBeaconState,
  DecisionActivity,
  DemoPackageMove,
  ExceptionItem,
  FusionPrediction,
  HandlingStatusType,
  HardwareConfig,
  HardwareDeviceStatus,
  InspectionRecord,
  InventoryChangeBucket,
  LiveGatewaySnapshot,
  InspectionResultStatus,
  IrGateEvent,
  NotificationRuleConfig,
  NotificationRuleType,
  OperatorActionLog,
  RfidObservation,
  SourceTag,
  SystemLogEntry,
  TempShockAnomaly,
  ToteRecord,
  TriggeredNotification,
  ToteEditInput,
  TotePackage,
} from '../src/types/telemetry.ts';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'demo5_telemetry.db');
const inventoryBucketSeconds = 10 * 60;

function removeCorruptDbFiles(): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const target = `${DB_PATH}${suffix}`;
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }
}

function openDatabase(): DatabaseSync {
  for (let attempt = 0; attempt < 2; attempt++) {
    let candidate: DatabaseSync | null = null;
    try {
      candidate = new DatabaseSync(DB_PATH);
      candidate.exec('PRAGMA busy_timeout = 5000;');
      candidate.exec('PRAGMA journal_mode = WAL;');
      candidate.exec('PRAGMA foreign_keys = ON;');
      const checkRow = candidate.prepare('PRAGMA quick_check(1);').get() as
        | { quick_check?: string }
        | undefined;
      if (checkRow?.quick_check !== 'ok') {
        throw new Error(`SQLite quick_check failed: ${checkRow?.quick_check ?? 'unknown'}`);
      }
      return candidate;
    } catch (err) {
      try {
        candidate?.close();
      } catch {
        // Ignore close errors during recovery
      }
      if (attempt === 0) {
        console.warn('[DB] Recovering from malformed SQLite database image:', err);
        removeCorruptDbFiles();
        continue;
      }
      throw err;
    }
  }
  throw new Error('Failed to initialize SQLite database');
}

export const db = openDatabase();

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS totes (
      tote_id TEXT PRIMARY KEY,
      epc TEXT UNIQUE,
      ble_device_id TEXT NOT NULL,
      sku_summary TEXT NOT NULL,
      criticality_weight REAL NOT NULL,
      zone_role TEXT NOT NULL,
      current_location TEXT NOT NULL,
      tag_orientation_deg REAL NOT NULL DEFAULT 0,
      supports_temp_humidity INTEGER NOT NULL DEFAULT 0,
      last_verified_crossing_at TEXT,
      last_direction TEXT NOT NULL DEFAULT 'NONE',
      crossing_count INTEGER NOT NULL DEFAULT 0,
      stray_read_count INTEGER NOT NULL DEFAULT 0,
      reliability_score REAL NOT NULL DEFAULT 0.95,
      read_quality_risk TEXT NOT NULL DEFAULT 'LOW',
      anomaly_score REAL NOT NULL DEFAULT 0,
      source_mode TEXT NOT NULL DEFAULT 'SIMULATED'
    );

    CREATE TABLE IF NOT EXISTS inventory_change_buckets (
      source_mode TEXT NOT NULL,
      bucket_start INTEGER NOT NULL,
      tote_id TEXT NOT NULL,
      added INTEGER NOT NULL DEFAULT 0,
      moved INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (source_mode, bucket_start, tote_id)
    );

    CREATE TRIGGER IF NOT EXISTS capture_inventory_addition
    AFTER INSERT ON totes
    BEGIN
      INSERT INTO inventory_change_buckets (source_mode, bucket_start, tote_id, added)
      VALUES (NEW.source_mode, unixepoch() / ${inventoryBucketSeconds} * ${inventoryBucketSeconds}, NEW.tote_id, 1)
      ON CONFLICT (source_mode, bucket_start, tote_id) DO UPDATE SET added = added + 1;
    END;

    CREATE TRIGGER IF NOT EXISTS capture_inventory_location_change
    AFTER UPDATE OF current_location, source_mode ON totes
    WHEN OLD.current_location <> NEW.current_location OR OLD.source_mode <> NEW.source_mode
    BEGIN
      INSERT INTO inventory_change_buckets (source_mode, bucket_start, tote_id, added, moved)
      VALUES (NEW.source_mode, unixepoch() / ${inventoryBucketSeconds} * ${inventoryBucketSeconds}, NEW.tote_id,
        OLD.source_mode <> NEW.source_mode, OLD.source_mode = NEW.source_mode)
      ON CONFLICT (source_mode, bucket_start, tote_id) DO UPDATE SET
        added = added + excluded.added, moved = moved + excluded.moved;
    END;

    CREATE TABLE IF NOT EXISTS ble_beacons (
      ble_device_id TEXT PRIMARY KEY,
      epc TEXT NOT NULL,
      tote_id TEXT NOT NULL,
      accel_x REAL NOT NULL,
      accel_y REAL NOT NULL,
      accel_z REAL NOT NULL,
      motion_energy REAL NOT NULL,
      gateway_id TEXT,
      rssi_dbm REAL,
      last_packet_at TEXT,
      packet_freshness_sec REAL NOT NULL,
      connection_status TEXT NOT NULL,
      supports_temp_humidity INTEGER NOT NULL DEFAULT 0,
      external_temp_c REAL,
      external_humidity_pct REAL,
      temp_baseline_c REAL,
      temp_gradient_c_per_min REAL,
      shock_peak_g REAL NOT NULL DEFAULT 1.0,
      missing_packet_streak INTEGER NOT NULL DEFAULT 0,
      source_mode TEXT NOT NULL DEFAULT 'SIMULATED',
      FOREIGN KEY (tote_id) REFERENCES totes(tote_id)
    );

    CREATE TABLE IF NOT EXISTS rfid_observations (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      epc TEXT NOT NULL,
      tote_id TEXT NOT NULL,
      reader_id TEXT NOT NULL,
      antenna_id TEXT NOT NULL,
      rssi_dbm REAL NOT NULL,
      read_count INTEGER NOT NULL,
      read_frequency_hz REAL NOT NULL,
      antenna_progression TEXT NOT NULL,
      rf_phase_rad REAL,
      doppler_hz REAL,
      classification TEXT NOT NULL,
      is_suspected_stray INTEGER NOT NULL,
      source_mode TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ble_telemetry_history (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      ble_device_id TEXT NOT NULL,
      tote_id TEXT NOT NULL,
      epc TEXT NOT NULL,
      gateway_id TEXT,
      accel_x REAL NOT NULL,
      accel_y REAL NOT NULL,
      accel_z REAL NOT NULL,
      motion_energy REAL NOT NULL,
      rssi_dbm REAL,
      external_temp_c REAL,
      external_humidity_pct REAL,
      source_mode TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS temperature_samples (
      source_mode TEXT NOT NULL,
      ble_device_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      temperature_c REAL NOT NULL,
      PRIMARY KEY (source_mode, ble_device_id, timestamp)
    );
    CREATE INDEX IF NOT EXISTS idx_temperature_samples_source_time
      ON temperature_samples(source_mode, timestamp DESC);
    CREATE TABLE IF NOT EXISTS motion_samples (
      source_mode TEXT NOT NULL,
      ble_device_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      motion_energy REAL NOT NULL,
      PRIMARY KEY (source_mode, ble_device_id, timestamp)
    );
    CREATE INDEX IF NOT EXISTS idx_motion_samples_source_time ON motion_samples(source_mode, timestamp DESC);

    CREATE TABLE IF NOT EXISTS ir_events (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      gate1_triggered_at TEXT,
      gate2_triggered_at TEXT,
      gate_sequence TEXT NOT NULL,
      direction TEXT NOT NULL,
      passage_confirmed INTEGER NOT NULL,
      duration_ms INTEGER,
      matched_tote_ids_json TEXT NOT NULL,
      sensor_health TEXT NOT NULL,
      source_mode TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fusion_predictions (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      model_version TEXT NOT NULL,
      tote_id TEXT NOT NULL,
      epc TEXT NOT NULL,
      ble_device_id TEXT NOT NULL,
      predicted_class TEXT NOT NULL,
      calibrated_confidence REAL NOT NULL,
      probabilities_json TEXT NOT NULL,
      disposition TEXT NOT NULL,
      direction TEXT NOT NULL,
      inference_latency_ms REAL NOT NULL,
      end_to_end_latency_ms REAL NOT NULL,
      features_json TEXT NOT NULL,
      reliability_json TEXT NOT NULL,
      supporting_evidence_json TEXT NOT NULL,
      explanation TEXT NOT NULL,
      ground_truth_label TEXT NOT NULL,
      raw_rfid_decision TEXT NOT NULL,
      deterministic_rule_decision TEXT NOT NULL,
      source_mode TEXT NOT NULL,
      decision_metadata_json TEXT
    );

    CREATE TABLE IF NOT EXISTS anomalies (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      tote_id TEXT NOT NULL,
      ble_device_id TEXT NOT NULL,
      anomaly_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      anomaly_score REAL NOT NULL,
      measured_value REAL NOT NULL,
      baseline_value REAL NOT NULL,
      unit TEXT NOT NULL,
      measurement_scope TEXT NOT NULL,
      description TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      source_mode TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exceptions (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      tote_id TEXT NOT NULL,
      epc TEXT NOT NULL,
      prediction_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      inventory_mismatch_risk REAL NOT NULL,
      affected_sku_count INTEGER NOT NULL,
      confidence_score REAL NOT NULL,
      expected_verification_minutes REAL NOT NULL,
      rescan_recommended INTEGER NOT NULL,
      ai_priority_score REAL NOT NULL,
      fifo_rank INTEGER NOT NULL,
      fixed_threshold_rank INTEGER NOT NULL,
      recommended_action TEXT NOT NULL,
      action_rationale TEXT NOT NULL,
      status TEXT NOT NULL,
      resolved_by TEXT,
      resolved_at TEXT,
      source_mode TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hardware_devices (
      device_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      port INTEGER,
      protocol TEXT NOT NULL,
      status TEXT NOT NULL,
      last_heartbeat_at TEXT,
      data_freshness_sec REAL,
      last_error TEXT,
      packet_count INTEGER NOT NULL DEFAULT 0,
      source_mode TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hardware_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      config_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS operator_actions (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details TEXT NOT NULL,
      operator_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_logs (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      level TEXT NOT NULL,
      component TEXT NOT NULL,
      message TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS components_meta (
      tote_id TEXT PRIMARY KEY,
      assigned_tote_id TEXT,
      component_name TEXT NOT NULL,
      barcode_qr TEXT NOT NULL,
      inspection_status TEXT NOT NULL DEFAULT 'PENDING',
      handling_status TEXT NOT NULL DEFAULT 'NORMAL',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inspections (
      id TEXT PRIMARY KEY,
      component_id TEXT NOT NULL,
      component_name TEXT NOT NULL,
      rfid_epc TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      ai_result TEXT NOT NULL,
      inspection_status TEXT NOT NULL,
      confidence REAL,
      anomaly_indicators_json TEXT NOT NULL,
      related_handling_event_id TEXT,
      evidence_summary TEXT NOT NULL,
      evidence_type TEXT NOT NULL,
      image_data_url TEXT,
      notes TEXT NOT NULL,
      source_mode TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notification_rules (
      rule_id TEXT PRIMARY KEY,
      rule_type TEXT UNIQUE NOT NULL,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      threshold_value REAL NOT NULL,
      window_minutes INTEGER NOT NULL DEFAULT 15,
      severity TEXT NOT NULL DEFAULT 'HIGH',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS triggered_notifications (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      rule_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      measured_value REAL NOT NULL,
      threshold_value REAL NOT NULL,
      source_mode TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      acknowledged_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS operator_overrides (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      prediction_id TEXT,
      exception_id TEXT,
      tote_id TEXT NOT NULL,
      ai_predicted_class TEXT NOT NULL,
      ai_confidence REAL NOT NULL,
      operator_decision TEXT NOT NULL,
      is_disagreement INTEGER NOT NULL,
      operator_name TEXT NOT NULL,
      source_mode TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rfid_ts ON rfid_observations(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_live_rfid_identity
      ON rfid_observations(timestamp DESC, epc, reader_id, antenna_id)
      WHERE source_mode = 'LIVE_HARDWARE';
    CREATE INDEX IF NOT EXISTS idx_live_rfid_epc ON rfid_observations(epc) WHERE source_mode = 'LIVE_HARDWARE';
    CREATE INDEX IF NOT EXISTS idx_pred_ts ON fusion_predictions(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_pred_source_ts ON fusion_predictions(source_mode, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_ble_hist_ts ON ble_telemetry_history(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_inspections_ts ON inspections(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_notif_ts ON triggered_notifications(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_override_ts ON operator_overrides(timestamp DESC);
  `);

  try {
    db.exec('ALTER TABLE ble_beacons ADD COLUMN has_imu INTEGER NOT NULL DEFAULT 1;');
  } catch {
    // Column already exists
  }

  if (!db.prepare("SELECT 1 FROM pragma_table_info('fusion_predictions') WHERE name = 'decision_metadata_json'").get()) {
    db.exec('ALTER TABLE fusion_predictions ADD COLUMN decision_metadata_json TEXT');
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('components_meta') WHERE name = 'assigned_tote_id'").get()) {
    db.exec('ALTER TABLE components_meta ADD COLUMN assigned_tote_id TEXT');
  }

  allowGroupedTotesWithoutAnchorEpc();
  db.exec(`
    CREATE TABLE IF NOT EXISTS tote_packages (
      epc TEXT PRIMARY KEY COLLATE NOCASE,
      tote_id TEXT NOT NULL REFERENCES totes(tote_id) ON DELETE CASCADE,
      package_name TEXT NOT NULL,
      position INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tote_packages_tote ON tote_packages(tote_id, position);
  `);

  seedDefaultNotificationRules();
}

function allowGroupedTotesWithoutAnchorEpc(): void {
  const required = db.prepare("SELECT 1 FROM pragma_table_info('totes') WHERE name = 'epc' AND [notnull] = 1").get();
  if (!required) return;
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'totes'").get() as { sql: string };
  const related = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'totes' AND type IN ('index', 'trigger') AND sql IS NOT NULL")
    .all() as { sql: string }[];
  const renamed = table.sql.replace(/^(CREATE TABLE\s+)totes\b/i, '$1totes_next');
  const replacement = renamed.replace(/\bepc\s+TEXT\s+UNIQUE\s+NOT NULL\b/i, 'epc TEXT UNIQUE');
  if (renamed === table.sql || replacement === renamed) {
    throw new Error('Could not migrate the tote inventory schema.');
  }
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(replacement);
    db.exec('INSERT INTO totes_next SELECT * FROM totes; DROP TABLE totes; ALTER TABLE totes_next RENAME TO totes;');
    for (const entry of related) db.exec(entry.sql);
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Tote inventory migration failed its relationship check.');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

export function seedDefaultNotificationRules(): void {
  const nowIso = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO notification_rules (
      rule_id, rule_type, label, description, enabled, threshold_value, window_minutes, severity, updated_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
  `);
  const defaults: Array<[string, NotificationRuleType, string, string, number, number, 'MEDIUM' | 'HIGH' | 'CRITICAL']> = [
    [
      'RULE-UNCERTAIN-BURST',
      'UNCERTAIN_BURST',
      'Uncertain Review Burst',
      'Trigger alert when UNCERTAIN / REVIEW_REQUIRED predictions within window reach threshold count.',
      3,
      15,
      'HIGH',
    ],
    [
      'RULE-STRAY-SPIKE',
      'STRAY_SPIKE',
      'Stationary Stray Surge',
      'Trigger alert when rejected stray RF bursts within window exceed threshold count.',
      8,
      15,
      'MEDIUM',
    ],
    [
      'RULE-RSSI-DRIFT',
      'RSSI_DRIFT',
      'UHF RSSI Drift (PSI)',
      'Trigger alert when live UHF RSSI Population Stability Index vs deployed model exceeds threshold.',
      0.25,
      60,
      'HIGH',
    ],
    [
      'RULE-GATEWAY-OFFLINE',
      'GATEWAY_OFFLINE',
      'Hardware Gateway Offline',
      'Alert when a reader, gateway, or dock gate stops reporting in the current mode.',
      1,
      5,
      'CRITICAL',
    ],
    [
      'RULE-OVERRIDE-RATE',
      'OVERRIDE_RATE_HIGH',
      'Operator Override Rate High (%)',
      'Trigger alert when operator exception disagreements vs AI predictions exceed threshold percentage.',
      20,
      1440,
      'HIGH',
    ],
    [
      'RULE-SHOCK-IMPACT',
      'SHOCK_IMPACT',
      'Handling Shock Excursion (g)',
      'Trigger critical alert when BLE IMU 3-axis impact peak exceeds configured g-force.',
      2.35,
      5,
      'CRITICAL',
    ],
  ];
  for (const d of defaults) {
    stmt.run(d[0], d[1], d[2], d[3], d[4], d[5], d[6], nowIso);
  }
  db.prepare(`
    UPDATE notification_rules SET description = ?
    WHERE rule_type = 'GATEWAY_OFFLINE' AND description = ?
  `).run('Alert when a reader, gateway, or dock gate stops reporting in the current mode.',
    'Trigger critical alert in Live Hardware mode when RFID reader or BLE gateway drops offline.');
}

export const DEFAULT_HARDWARE_CONFIG: HardwareConfig = {
  warehouseName: 'Warehouse A',
  operatingMode: 'LIVE_HARDWARE',
  rfidReader: {
    readerId: 'RDR-PORTAL-01',
    ipAddress: '192.168.10.50',
    port: 5084,
    protocol: 'HTTP_REST',
    antennasEnabled: ['ANT-1', 'ANT-2', 'ANT-3', 'ANT-4'],
    supportsPhaseDoppler: false,
    pollIntervalMs: 250,
  },
  bleGateways: [
    {
      gatewayId: 'GW-BLE-01',
      ipAddress: '192.168.10.61',
      port: 1883,
      protocol: 'HTTP_WEBHOOK',
      mqttTopic: 'demo5/ble/gw01/telemetry',
      zoneLabel: 'Portal Arch Zone (0.0m - 2.0m)',
      enabled: true,
    },
    {
      gatewayId: 'GW-BLE-02',
      ipAddress: '192.168.10.62',
      port: 1883,
      protocol: 'MQTT_JSON',
      mqttTopic: 'demo5/ble/gw02/telemetry',
      zoneLabel: 'Steel Rack & Aisle Zone (2.5m)',
      enabled: true,
    },
  ],
  irSensors: {
    interfaceType: 'HTTP_GPIO_BRIDGE',
    hostOrDevice: '192.168.10.70',
    port: 8080,
    gate1PinOrRegister: 'GPIO-17 (Entry Plane)',
    gate2PinOrRegister: 'GPIO-27 (Exit Plane)',
    maxSequenceWindowMs: 4500,
  },
  gatewayApis: { ...DEFAULT_GATEWAY_APIS },
  systemSettings: {
    confidenceAcceptThreshold: 0.78,
    confidenceRejectThreshold: 0.75,
    bleStaleThresholdSec: 5,
    bleMissingThresholdSec: 12,
    shockThresholdG: 2.35,
    tempDeviationThresholdC: 3.5,
    temperatureWarningLimitC: null,
    rfNoiseFloorDbm: -79,
  },
};

const INITIAL_SKUS = [
  'Turbine Blade Assembly · SN-TB101',
  'Titanium Actuator Housing · SN-TA102',
  'Avionics Bus Controller · SN-AB103',
  'Hydraulic Servo Manifold · SN-HS104',
  'Cryo Fuel Valve Body · SN-CF105',
  'Composite Wing Rib · SN-CW106',
  'Thermal Shield Relay · SN-TS107',
  'Gimbal Bearing Ring · SN-GB108',
  'Airframe Proximity Array · SN-AP109',
  'Flight Power Bus Unit · SN-FP110',
  'Flap Drive Gearbox · SN-FD111',
  'Bleed Air Sensor Pod · SN-BA112',
  'Landing Gear Interlock · SN-LG113',
  'ARINC Data Concentrator · SN-AD114',
  'Cockpit Harness Loom · SN-CH115',
];

export function seedInitialInventory(forceReset = false, includeDemoInventory = true): void {
  if (forceReset) {
    db.exec(`
      BEGIN;
      DELETE FROM inspections WHERE source_mode = 'SIMULATED';
      DELETE FROM components_meta WHERE tote_id IN (SELECT tote_id FROM totes WHERE source_mode = 'SIMULATED');
      DELETE FROM exceptions WHERE source_mode = 'SIMULATED';
      DELETE FROM anomalies WHERE source_mode = 'SIMULATED';
      DELETE FROM fusion_predictions WHERE source_mode = 'SIMULATED';
      DELETE FROM ir_events WHERE source_mode = 'SIMULATED';
      DELETE FROM rfid_observations WHERE source_mode = 'SIMULATED';
      DELETE FROM ble_telemetry_history WHERE source_mode = 'SIMULATED';
      DELETE FROM temperature_samples WHERE source_mode = 'SIMULATED';
      DELETE FROM motion_samples WHERE source_mode = 'SIMULATED';
      DELETE FROM ble_beacons WHERE source_mode = 'SIMULATED';
      DELETE FROM totes WHERE source_mode = 'SIMULATED';
      DELETE FROM inventory_change_buckets WHERE source_mode = 'SIMULATED';
      DELETE FROM triggered_notifications WHERE source_mode = 'SIMULATED';
      COMMIT;
    `);
  }

  const hasDemoInventory = db.prepare("SELECT 1 FROM totes WHERE source_mode = 'SIMULATED' LIMIT 1").get();
  if (includeDemoInventory && !hasDemoInventory) {
    const nowIso = new Date().toISOString();
    const insertTote = db.prepare(`
      INSERT OR IGNORE INTO totes (
        tote_id, epc, ble_device_id, sku_summary, criticality_weight, zone_role,
        current_location, tag_orientation_deg, supports_temp_humidity,
        last_verified_crossing_at, last_direction, crossing_count, stray_read_count,
        reliability_score, read_quality_risk, anomaly_score, source_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertBle = db.prepare(`
      INSERT OR IGNORE INTO ble_beacons (
        ble_device_id, epc, tote_id, accel_x, accel_y, accel_z, motion_energy,
        gateway_id, rssi_dbm, last_packet_at, packet_freshness_sec, connection_status,
        supports_temp_humidity, external_temp_c, external_humidity_pct, temp_baseline_c,
        temp_gradient_c_per_min, shock_peak_g, missing_packet_streak, source_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (let i = 1; i <= 15; i++) {
      const idxStr = String(i).padStart(2, '0');
      const toteId = `TOTE-${idxStr}`;
      const epc = `E280116060000205000001${idxStr}`;
      const bleId = `BLE-IMU-${idxStr}`;
      const isMoving = i <= 6;
      const supportsTemp = i <= 8 ? 1 : 0; // 8 beacons carry external ambient temp/humidity sensors; 7 are IMU-only
      const baseTemp = supportsTemp ? Number((21.4 + (i % 4) * 0.3).toFixed(1)) : null;
      const baseHum = supportsTemp ? Number((44.0 + (i % 5) * 1.4).toFixed(1)) : null;

      const result = insertTote.run(
        toteId,
        epc,
        bleId,
        INITIAL_SKUS[i - 1],
        isMoving ? Number((0.75 + (i % 3) * 0.08).toFixed(2)) : Number((0.45 + (i % 4) * 0.1).toFixed(2)),
        isMoving ? 'MOVING_CART' : 'STATIONARY_RACK',
        isMoving ? 'DOCK_STAGING' : 'STEEL_RACK_2_5M',
        0,
        supportsTemp,
        null,
        'NONE',
        0,
        0,
        0.96,
        'LOW',
        0,
        'SIMULATED'
      );

      if (result.changes === 0) continue;
      insertBle.run(
        bleId,
        epc,
        toteId,
        0.01,
        -0.01,
        0.99,
        0.02,
        isMoving ? 'GW-BLE-01' : 'GW-BLE-02',
        isMoving ? -58 : -64,
        nowIso,
        0.4,
        'CONNECTED',
        supportsTemp,
        baseTemp,
        baseHum,
        baseTemp,
        supportsTemp ? 0.0 : null,
        1.0,
        0,
        'SIMULATED'
      );
    }
  }

  if (includeDemoInventory) {
    const untouchedTote = db.prepare(`
      SELECT 1 FROM totes t
      WHERE t.tote_id = ? AND t.epc = ? AND t.sku_summary = ? AND t.source_mode = 'SIMULATED'
        AND NOT EXISTS (SELECT 1 FROM tote_packages p WHERE p.tote_id = t.tote_id)
    `);
    const insertPackage = db.prepare(`
      INSERT OR IGNORE INTO tote_packages (epc, tote_id, package_name, position)
      SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM totes WHERE epc = ? COLLATE NOCASE AND tote_id <> ?)
    `);
    for (const [index, sku] of INITIAL_SKUS.entries()) {
      const toteNumber = index + 1;
      const numberLabel = String(toteNumber).padStart(2, '0');
      const toteId = `TOTE-${numberLabel}`;
      const epc = `E280116060000205000001${numberLabel}`;
      if (!untouchedTote.get(toteId, epc, sku)) continue;
      const productName = sku.split(' · ')[0];
      const packageCount = 1 + (index % 3);
      for (let position = 0; position < packageCount; position++) {
        const packageEpc = position === 0 ? epc : `${epc.slice(0, -4)}${String(200 + toteNumber * 3 + position).padStart(4, '0')}`;
        const name = position === 0 ? productName : `${productName} package ${position + 1}`;
        insertPackage.run(packageEpc, toteId, name, position, packageEpc, toteId);
      }
    }
  }

  const hwCount = (db.prepare('SELECT COUNT(*) as c FROM hardware_devices').get() as { c: number }).c;
  if (hwCount === 0) {
    const nowIso = new Date().toISOString();
    const insertHw = db.prepare(`
      INSERT INTO hardware_devices (
        device_id, name, category, ip_address, port, protocol, status,
        last_heartbeat_at, data_freshness_sec, last_error, packet_count, source_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const devices: Array<[string, string, string, string, number | null, string, string]> = [
      ['RDR-PORTAL-01', '4-Port UHF RFID Fixed Reader', 'UHF_RFID_READER', '192.168.10.50', 5084, 'LLRP_TCP', 'SIMULATED'],
      ['GW-BLE-01', 'GAO BLE Gateway 1 (Portal Zone)', 'BLE_GATEWAY', '192.168.10.61', 1883, 'MQTT_JSON', 'SIMULATED'],
      ['GW-BLE-02', 'GAO BLE Gateway 2 (Rack Zone)', 'BLE_GATEWAY', '192.168.10.62', 1883, 'MQTT_JSON', 'SIMULATED'],
      ['IR-OPTICAL-PAIR', 'IR Optical Gate Pair (Gate 1 & Gate 2)', 'IR_OPTICAL_GATE', '192.168.10.70', 8080, 'HTTP_GPIO_BRIDGE', 'SIMULATED'],
      ['POE-SW-01', 'Industrial Managed PoE Switch', 'POE_SWITCH', '192.168.10.10', null, 'SNMP / ICMP', 'SIMULATED'],
      ['EDGE-PC-01', 'Edge Fusion Host PC', 'EDGE_PC', '127.0.0.1', 3000, 'HTTP / WebSocket', 'SIMULATED'],
    ];
    for (const [id, name, cat, ip, port, proto, st] of devices) {
      insertHw.run(id, name, cat, ip, port, proto, includeDemoInventory ? st : 'DISCONNECTED',
        includeDemoInventory ? nowIso : null, includeDemoInventory ? 0.2 : null,
        null, 0, includeDemoInventory ? 'SIMULATED' : 'LIVE_HARDWARE');
    }
  }

  const cfgRow = db.prepare('SELECT config_json FROM hardware_config WHERE id = 1').get() as { config_json: string } | undefined;
  if (!cfgRow) {
    db.prepare('INSERT INTO hardware_config (id, config_json, updated_at) VALUES (1, ?, ?)').run(
      JSON.stringify(DEFAULT_HARDWARE_CONFIG),
      new Date().toISOString()
    );
  }
}

export function getHardwareConfig(): HardwareConfig {
  const row = db.prepare('SELECT config_json FROM hardware_config WHERE id = 1').get() as { config_json: string } | undefined;
  if (!row) return DEFAULT_HARDWARE_CONFIG;
  try {
    const parsed = JSON.parse(row.config_json) as Partial<HardwareConfig>;
    if (!parsed.gatewayApis) {
      const migrated: HardwareConfig = {
        ...DEFAULT_HARDWARE_CONFIG,
        ...parsed,
        operatingMode: 'LIVE_HARDWARE',
        gatewayApis: { ...DEFAULT_GATEWAY_APIS },
        systemSettings: { ...DEFAULT_HARDWARE_CONFIG.systemSettings, ...(parsed.systemSettings ?? {}) },
      };
      saveHardwareConfig(migrated);
      return migrated;
    }
    return {
      ...DEFAULT_HARDWARE_CONFIG,
      ...parsed,
      gatewayApis: { ...DEFAULT_GATEWAY_APIS, ...parsed.gatewayApis },
      systemSettings: { ...DEFAULT_HARDWARE_CONFIG.systemSettings, ...(parsed.systemSettings ?? {}) },
    };
  } catch {
    return DEFAULT_HARDWARE_CONFIG;
  }
}

export function saveHardwareConfig(config: HardwareConfig): void {
  db.prepare('INSERT OR REPLACE INTO hardware_config (id, config_json, updated_at) VALUES (1, ?, ?)').run(
    JSON.stringify(config),
    new Date().toISOString()
  );
}

export function upsertLiveTote(tote: {
  toteId: string;
  epc: string;
  bleDeviceId: string;
  skuSummary: string;
  criticalityWeight: number;
  zoneRole: ToteRecord['zoneRole'];
  currentLocation: ToteRecord['currentLocation'];
  supportsTempHumidity: boolean;
}): void {
  db.prepare(`
    INSERT INTO totes (
      tote_id, epc, ble_device_id, sku_summary, criticality_weight, zone_role,
      current_location, tag_orientation_deg, supports_temp_humidity,
      last_verified_crossing_at, last_direction, crossing_count, stray_read_count,
      reliability_score, read_quality_risk, anomaly_score, source_mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, 'NONE', 0, 0, 0.9, 'LOW', 0, 'LIVE_HARDWARE')
    ON CONFLICT DO NOTHING
  `).run(
    tote.toteId,
    tote.epc,
    tote.bleDeviceId,
    tote.skuSummary,
    tote.criticalityWeight,
    tote.zoneRole,
    tote.currentLocation,
    tote.supportsTempHumidity ? 1 : 0
  );
}

export function upsertLiveBleBeacon(b: {
  bleDeviceId: string;
  epc: string;
  toteId: string;
  accelX: number;
  accelY: number;
  accelZ: number;
  motionEnergy: number;
  hasImu: boolean;
  gatewayId: BleBeaconState['gatewayId'];
  rssiDbm: number | null;
  lastPacketAt: string;
  packetFreshnessSec: number;
  connectionStatus: BleBeaconState['connectionStatus'];
  supportsTempHumidity: boolean;
  externalTempC: number | null;
  externalHumidityPct: number | null;
  tempBaselineC: number | null;
  tempGradientCPerMin: number | null;
  shockPeakG: number;
}): void {
  db.prepare(`
    INSERT INTO ble_beacons (
      ble_device_id, epc, tote_id, accel_x, accel_y, accel_z, motion_energy,
      has_imu, gateway_id, rssi_dbm, last_packet_at, packet_freshness_sec, connection_status,
      supports_temp_humidity, external_temp_c, external_humidity_pct, temp_baseline_c,
      temp_gradient_c_per_min, shock_peak_g, missing_packet_streak, source_mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'LIVE_HARDWARE')
    ON CONFLICT(ble_device_id) DO UPDATE SET
      epc = excluded.epc,
      tote_id = excluded.tote_id,
      accel_x = excluded.accel_x,
      accel_y = excluded.accel_y,
      accel_z = excluded.accel_z,
      motion_energy = excluded.motion_energy,
      has_imu = excluded.has_imu,
      gateway_id = excluded.gateway_id,
      rssi_dbm = excluded.rssi_dbm,
      last_packet_at = excluded.last_packet_at,
      packet_freshness_sec = excluded.packet_freshness_sec,
      connection_status = excluded.connection_status,
      supports_temp_humidity = excluded.supports_temp_humidity,
      external_temp_c = COALESCE(excluded.external_temp_c, ble_beacons.external_temp_c),
      external_humidity_pct = COALESCE(excluded.external_humidity_pct, ble_beacons.external_humidity_pct),
      temp_baseline_c = COALESCE(ble_beacons.temp_baseline_c, excluded.temp_baseline_c),
      temp_gradient_c_per_min = COALESCE(excluded.temp_gradient_c_per_min, ble_beacons.temp_gradient_c_per_min),
      shock_peak_g = excluded.shock_peak_g,
      missing_packet_streak = 0,
      source_mode = 'LIVE_HARDWARE'
  `).run(
    b.bleDeviceId,
    b.epc,
    b.toteId,
    b.accelX,
    b.accelY,
    b.accelZ,
    b.motionEnergy,
    b.hasImu ? 1 : 0,
    b.gatewayId,
    b.rssiDbm,
    b.lastPacketAt,
    b.packetFreshnessSec,
    b.connectionStatus,
    b.supportsTempHumidity ? 1 : 0,
    b.externalTempC,
    b.externalHumidityPct,
    b.tempBaselineC,
    b.tempGradientCPerMin,
    b.shockPeakG
  );
}

export function getAllTotes(sourceMode?: ToteRecord['sourceMode']): ToteRecord[] {
  const baseQuery = `
    SELECT t.*, m.assigned_tote_id, m.component_name, m.barcode_qr, m.inspection_status, m.handling_status, m.updated_at
    FROM totes t
    LEFT JOIN components_meta m ON m.tote_id = t.tote_id
  `;
  const rows = sourceMode
    ? (db.prepare(`${baseQuery} WHERE t.source_mode = ? ORDER BY t.tote_id ASC`).all(sourceMode) as Array<
        Record<string, unknown>
      >)
    : (db.prepare(`${baseQuery} ORDER BY t.tote_id ASC`).all() as Array<Record<string, unknown>>);
  const nowIso = new Date().toISOString();
  const packagesByTote = new Map<string, TotePackage[]>();
  const ownedEpcs = new Set<string>();
  const packageRows = db.prepare(`
    SELECT p.tote_id, p.epc, p.package_name, t.source_mode FROM tote_packages p
    JOIN totes t ON t.tote_id = p.tote_id ORDER BY p.tote_id, p.position
  `).all() as Array<{ tote_id: string; epc: string; package_name: string; source_mode: SourceTag }>;
  for (const row of packageRows) {
    if (sourceMode && row.source_mode !== sourceMode) continue;
    const packages = packagesByTote.get(row.tote_id) ?? [];
    packages.push({ epc: row.epc, name: row.package_name });
    packagesByTote.set(row.tote_id, packages);
    if (row.source_mode === 'LIVE_HARDWARE') ownedEpcs.add(row.epc.toUpperCase());
  }
  return rows.filter((r) =>
    r.source_mode !== 'LIVE_HARDWARE' || (
      !String(r.sku_summary).startsWith('Live BLE KSensor (') &&
      (!ownedEpcs.has(String(r.epc).toUpperCase()) || packagesByTote.has(String(r.tote_id)))
    )
  ).map((r) => {
    const toteId = String(r.tote_id);
    const packages = packagesByTote.get(toteId);
    const epc = packages?.[0]?.epc ?? String(r.epc ?? '');
    const skuSummary = String(r.sku_summary);
    const hasLegacyGuessedPairing = r.source_mode === 'LIVE_HARDWARE' && !packages &&
      skuSummary.startsWith('Live UHF Tag (') && !skuSummary.endsWith(' · Registered');
    const anomalyScore = Number(r.anomaly_score);
    const zoneRole = r.zone_role as ToteRecord['zoneRole'];
    const lastCrossing = r.last_verified_crossing_at ? String(r.last_verified_crossing_at) : null;
    const defaultName = skuSummary.split('·')[0].trim() || `Component ${toteId}`;
    const defaultQr = `QR-${toteId}-${epc.slice(-4)}`;
    const defaultHandling: HandlingStatusType =
      anomalyScore >= 0.7
        ? 'IMPACT_ALERT'
        : zoneRole === 'MOVING_CART'
          ? 'IN_TRANSIT'
          : lastCrossing
            ? 'NORMAL'
            : 'STATIONARY';
    const defaultInspection: InspectionResultStatus | 'PENDING' =
      anomalyScore >= 0.7 ? 'FLAGGED' : 'PENDING';

    return {
      toteId,
      assignedToteId: r.assigned_tote_id ? String(r.assigned_tote_id) : undefined,
      packages: packages ?? (r.source_mode === 'SIMULATED' && epc
        ? [{ epc, name: r.component_name ? String(r.component_name) : defaultName }]
        : undefined),
      componentName: r.component_name ? String(r.component_name) : defaultName,
      barcodeQr: r.barcode_qr ? String(r.barcode_qr) : defaultQr,
      epc,
      bleDeviceId: hasLegacyGuessedPairing ? '' : String(r.ble_device_id),
      skuSummary,
      criticalityWeight: Number(r.criticality_weight),
      zoneRole,
      currentLocation: r.current_location as ToteRecord['currentLocation'],
      tagOrientationDeg: Number(r.tag_orientation_deg),
      supportsTempHumidity: !hasLegacyGuessedPairing && Boolean(r.supports_temp_humidity),
      lastVerifiedCrossingAt: lastCrossing,
      lastDirection: r.last_direction as ToteRecord['lastDirection'],
      crossingCount: Number(r.crossing_count),
      strayReadCount: Number(r.stray_read_count),
      reliabilityScore: Number(r.reliability_score),
      readQualityRisk: r.read_quality_risk as ToteRecord['readQualityRisk'],
      anomalyScore,
      inspectionStatus: (r.inspection_status
        ? String(r.inspection_status)
        : defaultInspection) as ToteRecord['inspectionStatus'],
      handlingStatus: (r.handling_status
        ? String(r.handling_status)
        : defaultHandling) as ToteRecord['handlingStatus'],
      updatedAt: r.updated_at ? String(r.updated_at) : (lastCrossing ?? nowIso),
      sourceMode: r.source_mode as ToteRecord['sourceMode'],
    };
  });
}

function ensureToteIdAvailable(assignedToteId: string, sourceMode: SourceTag, exceptToteId?: string): void {
  const existing = db.prepare(`
    SELECT 1 FROM totes t LEFT JOIN components_meta m ON m.tote_id = t.tote_id
    WHERE t.source_mode = ? AND t.tote_id <> ?
      AND COALESCE(m.assigned_tote_id, t.tote_id) = ? COLLATE NOCASE
  `).get(sourceMode, exceptToteId ?? '', assignedToteId);
  if (existing) throw new Error('That tote ID is already in use.');
}

function initializeComponentBeacon(toteId: string, epc: string, bleDeviceId: string, sourceMode: SourceTag): void {
  if (!bleDeviceId) return;
  db.prepare(`
    INSERT OR IGNORE INTO ble_beacons (
      ble_device_id, epc, tote_id, accel_x, accel_y, accel_z, motion_energy,
      has_imu, gateway_id, rssi_dbm, last_packet_at, packet_freshness_sec, connection_status,
      supports_temp_humidity, external_temp_c, external_humidity_pct, temp_baseline_c,
      temp_gradient_c_per_min, shock_peak_g, missing_packet_streak, source_mode
    ) VALUES (?, ?, ?, 0, 0, 0, 0, 0, NULL, NULL, NULL, 999, 'DISCONNECTED', 0, NULL, NULL, NULL, NULL, 0, 0, ?)
  `).run(bleDeviceId, epc, toteId, sourceMode);
}

export function createComponentRecord(input: {
  componentId: string;
  componentName: string;
  epc: string;
  barcodeQr: string;
  bleDeviceId: string;
  location: ToteRecord['currentLocation'];
  sourceMode: ToteRecord['sourceMode'];
}): void {
  const nowIso = new Date().toISOString();
  const zoneRole: ToteRecord['zoneRole'] =
    input.location === 'PORTAL_TRANSIT' || input.location === 'DOCK_STAGING'
      ? 'MOVING_CART'
      : 'STATIONARY_RACK';

  db.exec('BEGIN IMMEDIATE');
  try {
    ensureToteIdAvailable(input.componentId, input.sourceMode);
    if (db.prepare('SELECT 1 FROM tote_packages WHERE epc = ?').get(input.epc)) {
      throw new Error('That RFID EPC is already assigned to another record.');
    }
    db.prepare(`
      INSERT INTO totes (
        tote_id, epc, ble_device_id, sku_summary, criticality_weight, zone_role,
        current_location, tag_orientation_deg, supports_temp_humidity,
        last_verified_crossing_at, last_direction, crossing_count, stray_read_count,
        reliability_score, read_quality_risk, anomaly_score, source_mode
      ) VALUES (?, ?, ?, ?, 0.85, ?, ?, 0, 1, NULL, 'NONE', 0, 0, 0.95, 'LOW', 0, ?)
    `).run(
      input.componentId,
      input.epc,
      input.bleDeviceId,
      `${input.componentName} · Registered`,
      zoneRole,
      input.location,
      input.sourceMode
    );

    db.prepare(`
      INSERT OR REPLACE INTO components_meta (
        tote_id, component_name, barcode_qr, inspection_status, handling_status, updated_at
      ) VALUES (?, ?, ?, 'PENDING', 'NORMAL', ?)
    `).run(input.componentId, input.componentName, input.barcodeQr, nowIso);

    initializeComponentBeacon(input.componentId, input.epc, input.bleDeviceId, input.sourceMode);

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

export function getObservedLiveEpcs(): string[] {
  return (db.prepare("SELECT DISTINCT epc FROM rfid_observations WHERE source_mode = 'LIVE_HARDWARE' ORDER BY epc")
    .all() as Array<{epc: string}>).map(({ epc }) => epc);
}

type ObservedHardwareIds = { epcs: ReadonlySet<string>; bleIds: ReadonlySet<string> };

export function assignPackageToTote(
  sourceMode: SourceTag,
  selection: { epc: string; toteId: string; name: string; fromToteId?: string },
  gateway?: LiveGatewaySnapshot,
  operatorName?: string,
): string {
  db.exec('BEGIN IMMEDIATE');
  try {
    const activeSource = getHardwareConfig().operatingMode === 'LIVE_HARDWARE' ? 'LIVE_HARDWARE' : 'SIMULATED';
    if (activeSource !== sourceMode) throw new Error('The data mode changed. Reopen the assignment.');
    const epc = selection.epc.trim().toUpperCase();
    const name = selection.name.trim();
    if (!epc || !name) throw new Error('Select a detected EPC and enter a package name.');

    const totes = getAllTotes(sourceMode);
    const target = totes.find((tote) => tote.toteId === selection.toteId);
    const assignedToteId = target && visibleToteId(target);
    if (!target || !assignedToteId || !target.packages?.length || !target.bleDeviceId) {
      throw new Error('Select a registered tote with an assigned BLE beacon.');
    }
    const owner = registeredPackagesByEpc(totes, sourceMode).get(epc);
    if (owner?.tote.toteId === target.toteId && !selection.fromToteId) {
      db.exec('COMMIT');
      return assignedToteId;
    }
    if (owner && !selection.fromToteId) throw new Error(`This package is already assigned to ${visibleToteId(owner.tote)}.`);
    if (target.packages.length >= MAX_LIVE_TOTE_PACKAGES) throw new Error('That tote is full. Choose another tote.');
    let observed: ObservedHardwareIds | undefined;
    if (sourceMode === 'LIVE_HARDWARE') {
      if (!gateway?.endpoints.some((endpoint) => endpoint.category === 'UHF_RFID' && endpoint.ok)) {
        throw new Error('No RFID readings are available. Refresh readings and try again.');
      }
      const epcs = gatewayObservedEpcs(gateway);
      if (!epcs.has(epc)) throw new Error('That EPC is no longer in the reader data. Refresh readings and try again.');
      observed = { epcs, bleIds: new Set() };
    }

    if (!updateComponentRecord(target.toteId, {
      assignedToteId,
      epc: target.packages[0].epc,
      packages: [...target.packages, { epc, name }],
      componentName: target.componentName,
      bleDeviceId: target.bleDeviceId,
      location: target.currentLocation,
      sourceMode,
    }, observed, selection.fromToteId ? { epc, fromToteId: selection.fromToteId } : undefined)) {
      throw new Error('That tote is no longer available.');
    }
    logOperatorAction('ASSIGN_PACKAGE', target.toteId, `Assigned ${name} to ${assignedToteId}.`, operatorName);
    db.exec('COMMIT');
    return assignedToteId;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createLiveToteGroups(inputs: ToteEditInput[], observed: ObservedHardwareIds): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const input of inputs) {
      if (input.sourceMode !== 'LIVE_HARDWARE' || !input.packages?.length || !input.bleDeviceId) {
        throw new Error('Each live tote requires packages and one detected BLE beacon.');
      }
      updateComponentRecord(null, input, observed);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function updateComponentRecord(
  toteId: string | null,
  input: ToteEditInput,
  observed?: ObservedHardwareIds,
  demoMove?: DemoPackageMove,
): boolean {
  db.exec('SAVEPOINT save_component');
  try {
    const packages = input.packages;
    if (input.sourceMode === 'LIVE_HARDWARE' && !packages?.length) {
      throw new Error('Add at least one package to the tote.');
    }
    if (packages && (!packages.length || packages.length > MAX_LIVE_TOTE_PACKAGES)) {
      throw new Error('Choose a tote with space for the packages.');
    }
    if (demoMove) {
      if (input.sourceMode !== 'SIMULATED' || !packages?.some(({ epc }) => epc === demoMove.epc)) {
        throw new Error('Select an existing demo package before moving it.');
      }
      const from = getAllTotes('SIMULATED').find(({ toteId }) => toteId === demoMove.fromToteId);
      if (!from?.packages?.some(({ epc }) => epc.toUpperCase() === demoMove.epc) || from.toteId === toteId) {
        throw new Error('The package assignment changed. Choose its current tote and try again.');
      }
      const remaining = from.packages.filter(({ epc }) => epc.toUpperCase() !== demoMove.epc);
      if (!remaining.length) throw new Error('Add another package to the original tote before moving its last package.');
      const old = db.prepare('DELETE FROM tote_packages WHERE tote_id = ? AND epc = ?').run(from.toteId, demoMove.epc);
      if (!old.changes) throw new Error('The package assignment changed. Reopen the assignment.');
      db.prepare("UPDATE totes SET epc = NULL WHERE tote_id = ? AND source_mode = 'SIMULATED' AND epc = ? COLLATE NOCASE")
        .run(from.toteId, demoMove.epc);
      db.prepare("UPDATE ble_beacons SET epc = ? WHERE tote_id = ? AND source_mode = 'SIMULATED' AND epc = ? COLLATE NOCASE")
        .run(remaining[0].epc, from.toteId, demoMove.epc);
    }
    if (packages) {
      const assigned = db.prepare('SELECT tote_id FROM tote_packages WHERE epc = ? COLLATE NOCASE');
      const legacyAssignment = db.prepare(`
        SELECT tote_id FROM totes
        WHERE epc = ? COLLATE NOCASE
          AND (source_mode = 'SIMULATED' OR sku_summary LIKE '% · Registered')
      `);
      for (const pkg of packages) {
        const packageOwner = assigned.get(pkg.epc) as { tote_id: string } | undefined;
        const owner = packageOwner ?? legacyAssignment.get(pkg.epc) as { tote_id: string } | undefined;
        if (owner && owner.tote_id !== toteId) throw new Error(`EPC ${pkg.epc} is assigned to another tote.`);
        if (input.sourceMode === 'LIVE_HARDWARE' && !packageOwner && !observed?.epcs.has(pkg.epc)) {
          throw new Error(`Select a reader-detected EPC for ${pkg.name}.`);
        }
      }
      const currentPairing = db.prepare(`
        SELECT 1 FROM totes WHERE tote_id = ? AND ble_device_id = ? COLLATE NOCASE
          AND source_mode = 'LIVE_HARDWARE' AND sku_summary LIKE '% · Registered'
      `).get(toteId, input.bleDeviceId);
      if (input.sourceMode === 'LIVE_HARDWARE' && !observed?.bleIds.has(input.bleDeviceId) && !currentPairing) {
        throw new Error('The BLE gateway did not detect that beacon. Refresh the readings and select an available BLE ID.');
      }
    }
    if (toteId === null) {
      toteId = randomUUID();
      db.prepare(`
        INSERT INTO totes (tote_id, epc, ble_device_id, sku_summary, criticality_weight, zone_role, current_location, source_mode)
        VALUES (?, NULL, '', ?, 0.85, ?, ?, ?)
      `).run(toteId, input.componentName,
        input.location === 'PORTAL_TRANSIT' || input.location === 'DOCK_STAGING' ? 'MOVING_CART' : 'STATIONARY_RACK',
        input.location, input.sourceMode);
    } else {
      const current = db.prepare('SELECT 1 FROM totes WHERE tote_id = ? AND source_mode = ?').get(toteId, input.sourceMode);
      if (!current) {
        db.exec('RELEASE save_component');
        return false;
      }
    }

    ensureToteIdAvailable(input.assignedToteId, input.sourceMode, toteId);
    if (!packages && db.prepare(`
      SELECT 1 FROM totes WHERE tote_id <> ? AND epc = ? COLLATE NOCASE
      UNION ALL SELECT 1 FROM tote_packages WHERE tote_id <> ? AND epc = ? COLLATE NOCASE
    `).get(toteId, input.epc, toteId, input.epc)) {
      throw new Error('That RFID EPC is already assigned to another record.');
    }

    if (input.bleDeviceId) {
      const registeredOwner = db.prepare(`
        SELECT 1 FROM totes WHERE tote_id <> ? AND ble_device_id = ? COLLATE NOCASE
          AND sku_summary LIKE '% · Registered'
      `).get(toteId, input.bleDeviceId);
      if (registeredOwner) throw new Error('That BLE ID is already assigned to another tote.');
      const owner = db.prepare(`
        SELECT b.tote_id, b.source_mode, t.sku_summary
        FROM ble_beacons b JOIN totes t ON t.tote_id = b.tote_id
        WHERE b.ble_device_id = ? COLLATE NOCASE AND b.tote_id <> ?
      `).get(input.bleDeviceId, toteId) as { tote_id: string; source_mode: string; sku_summary: string } | undefined;
      if (owner) {
        const legacyAutoPairing = owner.source_mode === 'LIVE_HARDWARE' && input.sourceMode === 'LIVE_HARDWARE' &&
          (owner.sku_summary.startsWith('Live UHF Tag (') || owner.sku_summary.startsWith('Live BLE KSensor ('));
        if (!legacyAutoPairing) throw new Error('That BLE ID is already assigned to another tote.');
        db.prepare('DELETE FROM ble_beacons WHERE tote_id = ? AND ble_device_id = ? COLLATE NOCASE')
          .run(owner.tote_id, input.bleDeviceId);
      }
    }

    db.prepare(`
      UPDATE totes SET epc = ?, ble_device_id = ?, sku_summary = ?, current_location = ?,
        zone_role = CASE WHEN current_location = ? THEN zone_role ELSE ? END,
        supports_temp_humidity = CASE WHEN ble_device_id = ? THEN supports_temp_humidity ELSE 0 END
      WHERE tote_id = ? AND source_mode = ?
    `).run(
      packages ? null : input.epc, input.bleDeviceId, `${input.componentName} · Registered`, input.location,
      input.location, input.location === 'PORTAL_TRANSIT' || input.location === 'DOCK_STAGING' ? 'MOVING_CART' : 'STATIONARY_RACK',
      input.bleDeviceId, toteId, input.sourceMode
    );
    db.prepare(`
      INSERT INTO components_meta (tote_id, assigned_tote_id, component_name, barcode_qr, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(tote_id) DO UPDATE SET
        assigned_tote_id = excluded.assigned_tote_id,
        component_name = excluded.component_name,
        updated_at = excluded.updated_at
    `).run(toteId, input.assignedToteId, input.componentName, `QR-${input.assignedToteId}`, new Date().toISOString());

    db.prepare('DELETE FROM ble_beacons WHERE tote_id = ? AND source_mode = ? AND ble_device_id <> ?')
      .run(toteId, input.sourceMode, input.bleDeviceId);
    initializeComponentBeacon(toteId, input.epc, input.bleDeviceId, input.sourceMode);
    db.prepare('UPDATE ble_beacons SET epc = ? WHERE tote_id = ? AND source_mode = ? AND ble_device_id = ?')
      .run(input.epc, toteId, input.sourceMode, input.bleDeviceId);
    if (packages) {
      db.prepare('DELETE FROM tote_packages WHERE tote_id = ?').run(toteId);
      const insert = db.prepare('INSERT INTO tote_packages (epc, tote_id, package_name, position) VALUES (?, ?, ?, ?)');
      packages.forEach(({ epc, name }, index) => insert.run(epc, toteId, name, index));
    }
    db.exec('RELEASE save_component');
    return true;
  } catch (error) {
    db.exec('ROLLBACK TO save_component; RELEASE save_component');
    throw error;
  }
}

export function insertInspectionRecord(rec: InspectionRecord): void {
  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT INTO inspections (
        id, component_id, component_name, rfid_epc, timestamp, ai_result,
        inspection_status, confidence, anomaly_indicators_json,
        related_handling_event_id, evidence_summary, evidence_type,
        image_data_url, notes, source_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      rec.id,
      rec.componentId,
      rec.componentName,
      rec.rfidEpc,
      rec.timestamp,
      rec.aiResult,
      rec.inspectionStatus,
      rec.confidence,
      JSON.stringify(rec.anomalyIndicators),
      rec.relatedHandlingEventId,
      rec.evidenceSummary,
      rec.evidenceType,
      rec.imageDataUrl,
      rec.notes,
      rec.sourceMode
    );

    db.prepare(`
      INSERT INTO components_meta (tote_id, component_name, barcode_qr, inspection_status, handling_status, updated_at)
      VALUES (?, ?, ?, ?, 'NORMAL', ?)
      ON CONFLICT(tote_id) DO UPDATE SET
        inspection_status = excluded.inspection_status,
        updated_at = excluded.updated_at
    `).run(
      rec.componentId,
      rec.componentName,
      `QR-${rec.componentId}-${rec.rfidEpc.slice(-4)}`,
      rec.aiResult,
      rec.timestamp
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
}

export function getInspections(limit = 120, sourceMode?: InspectionRecord['sourceMode']): InspectionRecord[] {
  const rows = sourceMode
    ? (db
        .prepare('SELECT * FROM inspections WHERE source_mode = ? ORDER BY timestamp DESC LIMIT ?')
        .all(sourceMode, limit) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM inspections ORDER BY timestamp DESC LIMIT ?').all(limit) as Array<
        Record<string, unknown>
      >);
  return rows.map((r) => ({
    id: String(r.id),
    componentId: String(r.component_id),
    componentName: String(r.component_name),
    rfidEpc: String(r.rfid_epc),
    timestamp: String(r.timestamp),
    aiResult: r.ai_result as InspectionRecord['aiResult'],
    inspectionStatus: r.inspection_status as InspectionRecord['inspectionStatus'],
    confidence: r.confidence !== null && r.confidence !== undefined ? Number(r.confidence) : null,
    anomalyIndicators: JSON.parse(String(r.anomaly_indicators_json || '[]')) as string[],
    relatedHandlingEventId: r.related_handling_event_id ? String(r.related_handling_event_id) : null,
    evidenceSummary: String(r.evidence_summary),
    evidenceType: r.evidence_type as InspectionRecord['evidenceType'],
    imageDataUrl: r.image_data_url ? String(r.image_data_url) : null,
    notes: String(r.notes),
    sourceMode: r.source_mode as InspectionRecord['sourceMode'],
  }));
}

export function getAllBleBeacons(sourceMode?: BleBeaconState['sourceMode']): BleBeaconState[] {
  const rows = sourceMode
    ? (db.prepare('SELECT * FROM ble_beacons WHERE source_mode = ? ORDER BY ble_device_id ASC').all(sourceMode) as Array<
        Record<string, unknown>
      >)
    : (db.prepare('SELECT * FROM ble_beacons ORDER BY ble_device_id ASC').all() as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    bleDeviceId: String(r.ble_device_id),
    epc: String(r.epc),
    toteId: String(r.tote_id),
    accelX: Number(r.accel_x),
    accelY: Number(r.accel_y),
    accelZ: Number(r.accel_z),
    motionEnergy: Number(r.motion_energy),
    hasImu: r.has_imu === undefined || r.has_imu === null ? true : Boolean(r.has_imu),
    gatewayId: r.gateway_id ? (String(r.gateway_id) as BleBeaconState['gatewayId']) : null,
    rssiDbm: r.rssi_dbm !== null && r.rssi_dbm !== undefined ? Number(r.rssi_dbm) : null,
    lastPacketAt: r.last_packet_at ? String(r.last_packet_at) : null,
    packetFreshnessSec: Number(r.packet_freshness_sec),
    connectionStatus: r.connection_status as BleBeaconState['connectionStatus'],
    supportsTempHumidity: Boolean(r.supports_temp_humidity),
    externalTempC: r.external_temp_c !== null && r.external_temp_c !== undefined ? Number(r.external_temp_c) : null,
    externalHumidityPct:
      r.external_humidity_pct !== null && r.external_humidity_pct !== undefined
        ? Number(r.external_humidity_pct)
        : null,
    tempBaselineC: r.temp_baseline_c !== null && r.temp_baseline_c !== undefined ? Number(r.temp_baseline_c) : null,
    tempGradientCPerMin:
      r.temp_gradient_c_per_min !== null && r.temp_gradient_c_per_min !== undefined
        ? Number(r.temp_gradient_c_per_min)
        : null,
    shockPeakG: Number(r.shock_peak_g),
    missingPacketStreak: Number(r.missing_packet_streak),
    sourceMode: r.source_mode as BleBeaconState['sourceMode'],
  }));
}

export function insertRfidObservation(obs: RfidObservation): void {
  db.prepare(`
    INSERT INTO rfid_observations (
      id, timestamp, epc, tote_id, reader_id, antenna_id, rssi_dbm,
      read_count, read_frequency_hz, antenna_progression, rf_phase_rad,
      doppler_hz, classification, is_suspected_stray, source_mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    obs.id,
    obs.timestamp,
    obs.epc,
    obs.toteId,
    obs.readerId,
    obs.antennaId,
    obs.rssiDbm,
    obs.readCount,
    obs.readFrequencyHz,
    obs.antennaProgression,
    obs.rfPhaseRad,
    obs.dopplerHz,
    obs.classification,
    obs.isSuspectedStray ? 1 : 0,
    obs.sourceMode
  );
}

export function getRecentRfidObservations(limit = 160, sourceMode?: RfidObservation['sourceMode']): RfidObservation[] {
  const rows = sourceMode === 'LIVE_HARDWARE'
    ? (db.prepare(`
        SELECT observation.* FROM rfid_observations observation
        WHERE observation.source_mode = 'LIVE_HARDWARE'
          AND NOT EXISTS (
            SELECT 1 FROM rfid_observations earlier
            WHERE earlier.source_mode = 'LIVE_HARDWARE'
              AND earlier.timestamp = observation.timestamp AND earlier.epc = observation.epc
              AND earlier.reader_id = observation.reader_id AND earlier.antenna_id = observation.antenna_id
              AND earlier.rowid < observation.rowid
          )
        ORDER BY observation.timestamp DESC LIMIT ?
      `).all(limit) as Array<Record<string, unknown>>)
    : sourceMode
    ? (db
        .prepare('SELECT * FROM rfid_observations WHERE source_mode = ? ORDER BY timestamp DESC LIMIT ?')
        .all(sourceMode, limit) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM rfid_observations ORDER BY timestamp DESC LIMIT ?').all(limit) as Array<
        Record<string, unknown>
      >);
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    epc: String(r.epc),
    toteId: String(r.tote_id),
    readerId: String(r.reader_id),
    antennaId: String(r.antenna_id) as AntennaId,
    rssiDbm: Number(r.rssi_dbm),
    readCount: Number(r.read_count),
    readFrequencyHz: Number(r.read_frequency_hz),
    antennaProgression: String(r.antenna_progression),
    rfPhaseRad: r.rf_phase_rad !== null ? Number(r.rf_phase_rad) : null,
    dopplerHz: r.doppler_hz !== null ? Number(r.doppler_hz) : null,
    classification: r.classification as RfidObservation['classification'],
    isSuspectedStray: Boolean(r.is_suspected_stray),
    sourceMode: r.source_mode as RfidObservation['sourceMode'],
  }));
}

export function insertIrEvent(ev: IrGateEvent): void {
  db.prepare(`
    INSERT INTO ir_events (
      id, timestamp, gate1_triggered_at, gate2_triggered_at, gate_sequence,
      direction, passage_confirmed, duration_ms, matched_tote_ids_json,
      sensor_health, source_mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    ev.id,
    ev.timestamp,
    ev.gate1TriggeredAt,
    ev.gate2TriggeredAt,
    ev.gateSequence,
    ev.direction,
    ev.passageConfirmed ? 1 : 0,
    ev.durationMs,
    JSON.stringify(ev.matchedToteIds),
    ev.sensorHealth,
    ev.sourceMode
  );
}

export function getRecentIrEvents(limit = 60, sourceMode?: IrGateEvent['sourceMode']): IrGateEvent[] {
  const rows = sourceMode
    ? (db
        .prepare('SELECT * FROM ir_events WHERE source_mode = ? ORDER BY timestamp DESC LIMIT ?')
        .all(sourceMode, limit) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM ir_events ORDER BY timestamp DESC LIMIT ?').all(limit) as Array<
        Record<string, unknown>
      >);
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    gate1TriggeredAt: r.gate1_triggered_at ? String(r.gate1_triggered_at) : null,
    gate2TriggeredAt: r.gate2_triggered_at ? String(r.gate2_triggered_at) : null,
    gateSequence: String(r.gate_sequence),
    direction: r.direction as IrGateEvent['direction'],
    passageConfirmed: Boolean(r.passage_confirmed),
    durationMs: r.duration_ms !== null ? Number(r.duration_ms) : null,
    matchedToteIds: JSON.parse(String(r.matched_tote_ids_json)) as string[],
    sensorHealth: r.sensor_health as IrGateEvent['sensorHealth'],
    sourceMode: r.source_mode as IrGateEvent['sourceMode'],
  }));
}

export function insertFusionPrediction(pred: FusionPrediction): void {
  db.prepare(`
    INSERT INTO fusion_predictions (
      id, timestamp, model_version, tote_id, epc, ble_device_id, predicted_class,
      calibrated_confidence, probabilities_json, disposition, direction,
      inference_latency_ms, end_to_end_latency_ms, features_json, reliability_json,
      supporting_evidence_json, explanation, ground_truth_label, raw_rfid_decision,
      deterministic_rule_decision, source_mode, decision_metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    pred.id,
    pred.timestamp,
    pred.modelVersion,
    pred.toteId,
    pred.epc,
    pred.bleDeviceId,
    pred.predictedClass,
    pred.calibratedConfidence,
    JSON.stringify(pred.classProbabilities),
    pred.disposition,
    pred.direction,
    pred.inferenceLatencyMs,
    pred.endToEndLatencyMs,
    JSON.stringify(pred.features),
    JSON.stringify(pred.reliability),
    JSON.stringify(pred.supportingEvidence),
    pred.explanation,
    pred.groundTruthLabel,
    pred.rawRfidBaselineDecision,
    pred.deterministicRuleDecision,
    pred.sourceMode,
    JSON.stringify({
      predictionBasis: pred.predictionBasis,
      modelClass: pred.modelClass,
      confidenceBand: pred.confidenceBand,
      confidenceReasons: pred.confidenceReasons,
    })
  );
}

export function getRecentPredictions(limit = 160, sourceMode?: FusionPrediction['sourceMode']): FusionPrediction[] {
  const rows = sourceMode
    ? (db
        .prepare('SELECT * FROM fusion_predictions WHERE source_mode = ? ORDER BY timestamp DESC LIMIT ?')
        .all(sourceMode, limit) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM fusion_predictions ORDER BY timestamp DESC LIMIT ?').all(limit) as Array<
        Record<string, unknown>
      >);
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    modelVersion: String(r.model_version),
    ...(r.decision_metadata_json ? JSON.parse(String(r.decision_metadata_json)) as Pick<
      FusionPrediction, 'predictionBasis' | 'modelClass' | 'confidenceBand' | 'confidenceReasons'
    > : {}),
    toteId: String(r.tote_id),
    epc: String(r.epc),
    bleDeviceId: String(r.ble_device_id),
    predictedClass: r.predicted_class as FusionPrediction['predictedClass'],
    calibratedConfidence: Number(r.calibrated_confidence),
    classProbabilities: JSON.parse(String(r.probabilities_json)),
    disposition: r.disposition as FusionPrediction['disposition'],
    direction: r.direction as FusionPrediction['direction'],
    inferenceLatencyMs: Number(r.inference_latency_ms),
    endToEndLatencyMs: Number(r.end_to_end_latency_ms),
    features: JSON.parse(String(r.features_json)),
    reliability: JSON.parse(String(r.reliability_json)),
    supportingEvidence: JSON.parse(String(r.supporting_evidence_json)),
    explanation: String(r.explanation),
    groundTruthLabel: r.ground_truth_label as FusionPrediction['groundTruthLabel'],
    rawRfidBaselineDecision: r.raw_rfid_decision as FusionPrediction['rawRfidBaselineDecision'],
    deterministicRuleDecision: r.deterministic_rule_decision as FusionPrediction['deterministicRuleDecision'],
    sourceMode: r.source_mode as FusionPrediction['sourceMode'],
  }));
}

export function getInventoryChanges(source: SourceTag, asOf: Date): InventoryChangeBucket[] {
  const bucketCount = 6;
  const end = asOf.getTime();
  const lastStart = Math.floor(end / (inventoryBucketSeconds * 1000)) * inventoryBucketSeconds;
  const firstStart = lastStart - (bucketCount - 1) * inventoryBucketSeconds;
  const buckets: InventoryChangeBucket[] = Array.from({ length: bucketCount }, (_, index) => {
    const start = (firstStart + index * inventoryBucketSeconds) * 1000;
    return { start, end: Math.min(start + inventoryBucketSeconds * 1000, end), totes: [] };
  });
  const rows = db.prepare(`
    SELECT bucket_start, tote_id, added, moved
    FROM inventory_change_buckets
    WHERE source_mode = ? AND bucket_start BETWEEN ? AND ?
  `).all(source, firstStart, lastStart) as Array<{ bucket_start: number; tote_id: string; added: number; moved: number }>;
  for (const row of rows) {
    const index = (row.bucket_start - firstStart) / inventoryBucketSeconds;
    buckets[index].totes.push({ toteId: row.tote_id, added: row.added, moved: row.moved });
  }
  return buckets;
}

export function getDecisionActivity(source: SourceTag, from: Date | undefined, to: Date): DecisionActivity {
  const toIso = to.toISOString();
  if (!from) {
    const first = db.prepare(`
      SELECT timestamp FROM fusion_predictions
      WHERE source_mode = ? AND timestamp <= ? AND unixepoch(timestamp) IS NOT NULL
      ORDER BY timestamp ASC LIMIT 1
    `).get(source, toIso) as { timestamp: string } | undefined;
    from = first ? new Date(first.timestamp) : to;
  }
  const chartBarCount = 6;
  const start = Math.floor(from.getTime() / 1000);
  const duration = Math.max(1, Math.ceil((to.getTime() / 1000 - start + 1) / chartBarCount));
  const fromIso = from.toISOString();
  const rows = db.prepare(`
    SELECT
      CAST((unixepoch(timestamp) - ?) / ? AS INTEGER) AS bucket,
      COUNT(*) AS total,
      SUM(disposition = 'ACCEPTED') AS accepted,
      SUM(disposition = 'REJECTED') AS rejected,
      COALESCE(SUM(model_confidence), 0) AS confidence,
      COUNT(model_confidence) AS model_count,
      COALESCE(SUM(json_extract(reliability_json, '$.overallScore')), 0) AS reliability,
      COALESCE(SUM(end_to_end_latency_ms), 0) AS latency
    FROM (
      SELECT timestamp, disposition, reliability_json, end_to_end_latency_ms,
        CASE WHEN json_extract(decision_metadata_json, '$.predictionBasis') = 'TRAINED_GBDT'
          THEN calibrated_confidence END AS model_confidence
      FROM fusion_predictions
      WHERE source_mode = ? AND timestamp >= ? AND timestamp <= ? AND unixepoch(timestamp) IS NOT NULL
    )
    GROUP BY bucket
    ORDER BY bucket
  `).all(start, duration, source, fromIso, toIso) as Array<{
    bucket: number; total: number; accepted: number; rejected: number;
    confidence: number; model_count: number; reliability: number; latency: number;
  }>;
  const buckets = Array.from({ length: chartBarCount }, (_, index) => ({
    start: (start + index * duration) * 1000,
    end: Math.min((start + (index + 1) * duration) * 1000 - 1, to.getTime()),
    all: 0,
    ACCEPTED: 0,
    REJECTED: 0,
    REVIEW_REQUIRED: 0,
  })).filter((bucket) => bucket.start <= bucket.end);
  let total = 0, accepted = 0, rejected = 0, confidence = 0, modelCount = 0, reliability = 0, latency = 0;
  for (const row of rows) {
    const bucket = buckets[row.bucket];
    bucket.all = row.total;
    bucket.ACCEPTED = row.accepted;
    bucket.REJECTED = row.rejected;
    bucket.REVIEW_REQUIRED = row.total - row.accepted - row.rejected;
    total += row.total;
    accepted += row.accepted;
    rejected += row.rejected;
    confidence += row.confidence;
    modelCount += row.model_count;
    reliability += row.reliability;
    latency += row.latency;
  }
  return {
    from: fromIso,
    to: toIso,
    buckets,
    summary: {
      total, accepted, rejected, review: total - accepted - rejected,
      meanModelConfidencePct: modelCount ? 100 * confidence / modelCount : null,
      meanReliabilityPct: total ? 100 * reliability / total : null,
      meanLatencyMs: total ? latency / total : null,
    },
  };
}

export function insertAnomaly(anom: TempShockAnomaly): void {
  db.prepare(`
    INSERT INTO anomalies (
      id, timestamp, tote_id, ble_device_id, anomaly_type, severity, anomaly_score,
      measured_value, baseline_value, unit, measurement_scope, description,
      acknowledged, source_mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    anom.id,
    anom.timestamp,
    anom.toteId,
    anom.bleDeviceId,
    anom.anomalyType,
    anom.severity,
    anom.anomalyScore,
    anom.measuredValue,
    anom.baselineValue,
    anom.unit,
    anom.measurementScope,
    anom.description,
    anom.acknowledged ? 1 : 0,
    anom.sourceMode
  );
}

export function getRecentAnomalies(limit = 60, sourceMode?: TempShockAnomaly['sourceMode']): TempShockAnomaly[] {
  const rows = sourceMode
    ? (db
        .prepare('SELECT * FROM anomalies WHERE source_mode = ? ORDER BY timestamp DESC LIMIT ?')
        .all(sourceMode, limit) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM anomalies ORDER BY timestamp DESC LIMIT ?').all(limit) as Array<
        Record<string, unknown>
      >);
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    toteId: String(r.tote_id),
    bleDeviceId: String(r.ble_device_id),
    anomalyType: r.anomaly_type as TempShockAnomaly['anomalyType'],
    severity: r.severity as TempShockAnomaly['severity'],
    anomalyScore: Number(r.anomaly_score),
    measuredValue: Number(r.measured_value),
    baselineValue: Number(r.baseline_value),
    unit: String(r.unit),
    measurementScope: 'EXTERNAL_TOTE_MOUNTED_BEACON',
    description: String(r.description),
    acknowledged: Boolean(r.acknowledged),
    sourceMode: r.source_mode as TempShockAnomaly['sourceMode'],
  }));
}

export function insertException(ex: ExceptionItem): void {
  db.prepare(`
    INSERT INTO exceptions (
      id, timestamp, tote_id, epc, prediction_id, reason, inventory_mismatch_risk,
      affected_sku_count, confidence_score, expected_verification_minutes,
      rescan_recommended, ai_priority_score, fifo_rank, fixed_threshold_rank,
      recommended_action, action_rationale, status, resolved_by, resolved_at, source_mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    ex.id,
    ex.timestamp,
    ex.toteId,
    ex.epc,
    ex.predictionId,
    ex.reason,
    ex.inventoryMismatchRisk,
    ex.affectedSkuCount,
    ex.confidenceScore,
    ex.expectedVerificationMinutes,
    ex.rescanRecommended ? 1 : 0,
    ex.aiPriorityScore,
    ex.fifoRank,
    ex.fixedThresholdRank,
    ex.recommendedAction,
    ex.actionRationale,
    ex.status,
    ex.resolvedBy,
    ex.resolvedAt,
    ex.sourceMode
  );
}

export function getExceptions(limit = 80, sourceMode?: ExceptionItem['sourceMode']): ExceptionItem[] {
  const rows = sourceMode
    ? (db
        .prepare('SELECT * FROM exceptions WHERE source_mode = ? ORDER BY ai_priority_score DESC, timestamp DESC LIMIT ?')
        .all(sourceMode, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM exceptions ORDER BY ai_priority_score DESC, timestamp DESC LIMIT ?')
        .all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    toteId: String(r.tote_id),
    epc: String(r.epc),
    predictionId: String(r.prediction_id),
    reason: String(r.reason),
    inventoryMismatchRisk: Number(r.inventory_mismatch_risk),
    affectedSkuCount: Number(r.affected_sku_count),
    confidenceScore: Number(r.confidence_score),
    expectedVerificationMinutes: Number(r.expected_verification_minutes),
    rescanRecommended: Boolean(r.rescan_recommended),
    aiPriorityScore: Number(r.ai_priority_score),
    fifoRank: Number(r.fifo_rank),
    fixedThresholdRank: Number(r.fixed_threshold_rank),
    recommendedAction: String(r.recommended_action),
    actionRationale: String(r.action_rationale),
    status: r.status as ExceptionItem['status'],
    resolvedBy: r.resolved_by ? String(r.resolved_by) : null,
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    sourceMode: r.source_mode as ExceptionItem['sourceMode'],
  }));
}

export function getHardwareDevices(): HardwareDeviceStatus[] {
  const rows = db.prepare('SELECT * FROM hardware_devices ORDER BY device_id ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    deviceId: String(r.device_id),
    name: String(r.name),
    category: r.category as HardwareDeviceStatus['category'],
    ipAddress: String(r.ip_address),
    port: r.port !== null ? Number(r.port) : null,
    protocol: String(r.protocol),
    status: r.status as HardwareDeviceStatus['status'],
    lastHeartbeatAt: r.last_heartbeat_at ? String(r.last_heartbeat_at) : null,
    dataFreshnessSec: r.data_freshness_sec !== null ? Number(r.data_freshness_sec) : null,
    lastError: r.last_error ? String(r.last_error) : null,
    packetCount: Number(r.packet_count),
    sourceMode: r.source_mode as HardwareDeviceStatus['sourceMode'],
  }));
}

export function logOperatorAction(actionType: string, targetId: string, details: string, operatorName = 'Operator'): void {
  db.prepare(`
    INSERT INTO operator_actions (id, timestamp, action_type, target_id, details, operator_name)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    `ACT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    new Date().toISOString(),
    actionType,
    targetId,
    details,
    operatorName
  );
}

export function logSystemEvent(level: 'INFO' | 'WARN' | 'ERROR', component: string, message: string): void {
  try {
    db.prepare(`
      INSERT INTO system_logs (id, timestamp, level, component, message)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      new Date().toISOString(),
      level,
      component,
      message
    );
  } catch (err) {
    console.warn(`[SystemLog fallback] [${level}] ${component}: ${message}`, err);
  }
}

export function getOperatorActions(limit = 50): OperatorActionLog[] {
  const rows = db.prepare('SELECT * FROM operator_actions ORDER BY timestamp DESC LIMIT ?').all(limit) as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    actionType: String(r.action_type),
    targetId: String(r.target_id),
    details: String(r.details),
    operatorName: String(r.operator_name),
  }));
}

export function getSystemLogs(limit = 60): SystemLogEntry[] {
  const rows = db.prepare('SELECT * FROM system_logs ORDER BY timestamp DESC LIMIT ?').all(limit) as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    level: r.level as SystemLogEntry['level'],
    component: String(r.component),
    message: String(r.message),
  }));
}

export function getNotificationRules(): NotificationRuleConfig[] {
  const rows = db.prepare('SELECT * FROM notification_rules ORDER BY rule_id ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    ruleId: String(r.rule_id),
    ruleType: String(r.rule_type) as NotificationRuleType,
    label: String(r.label),
    description: String(r.description),
    enabled: Boolean(r.enabled),
    thresholdValue: Number(r.threshold_value),
    windowMinutes: Number(r.window_minutes),
    severity: String(r.severity) as NotificationRuleConfig['severity'],
    updatedAt: String(r.updated_at),
  }));
}

export function updateNotificationRule(input: {
  ruleId: string;
  enabled: boolean;
  thresholdValue: number;
  windowMinutes: number;
  severity: 'MEDIUM' | 'HIGH' | 'CRITICAL';
}): NotificationRuleConfig[] {
  const res = db
    .prepare(
      `
      UPDATE notification_rules
      SET enabled = ?, threshold_value = ?, window_minutes = ?, severity = ?, updated_at = ?
      WHERE rule_id = ?
    `
    )
    .run(
      input.enabled ? 1 : 0,
      input.thresholdValue,
      Math.max(1, Math.round(input.windowMinutes)),
      input.severity,
      new Date().toISOString(),
      input.ruleId
    );
  if (res.changes === 0) {
    throw new Error(`Notification rule ${input.ruleId} not found.`);
  }
  return getNotificationRules();
}

export function insertTriggeredNotification(n: TriggeredNotification): void {
  db.prepare(
    `
    INSERT INTO triggered_notifications (
      id, rule_id, rule_type, severity, title, message, measured_value, threshold_value,
      source_mode, acknowledged, acknowledged_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
  ).run(
    n.id,
    n.ruleId,
    n.ruleType,
    n.severity,
    n.title,
    n.message,
    n.measuredValue,
    n.thresholdValue,
    n.sourceMode,
    n.acknowledged ? 1 : 0,
    n.acknowledgedBy,
    n.createdAt
  );
}

export function getTriggeredNotifications(limit = 50, sourceMode?: SourceTag): TriggeredNotification[] {
  const rows = sourceMode
    ? (db
        .prepare('SELECT * FROM triggered_notifications WHERE source_mode = ? ORDER BY created_at DESC LIMIT ?')
        .all(sourceMode, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM triggered_notifications ORDER BY created_at DESC LIMIT ?')
        .all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    ruleId: String(r.rule_id),
    ruleType: String(r.rule_type) as NotificationRuleType,
    severity: String(r.severity) as TriggeredNotification['severity'],
    title: String(r.title),
    message: String(r.message),
    measuredValue: Number(r.measured_value),
    thresholdValue: Number(r.threshold_value),
    sourceMode: String(r.source_mode) as SourceTag,
    acknowledged: Boolean(r.acknowledged),
    acknowledgedBy: r.acknowledged_by ? String(r.acknowledged_by) : null,
    createdAt: String(r.created_at),
  }));
}

export function acknowledgeTriggeredNotification(id: string, operatorName: string): boolean | null {
  const result = db.prepare('UPDATE triggered_notifications SET acknowledged = 1, acknowledged_by = ? WHERE id = ? AND acknowledged = 0').run(
    operatorName,
    id
  );
  if (result.changes) return true;
  return db.prepare('SELECT 1 FROM triggered_notifications WHERE id = ?').get(id) ? false : null;
}

export function insertOperatorOverride(entry: {
  predictionId: string | null;
  exceptionId: string | null;
  toteId: string;
  aiPredictedClass: string;
  aiConfidence: number;
  operatorDecision: string;
  isDisagreement: boolean;
  operatorName: string;
  sourceMode: SourceTag;
}): void {
  db.prepare(
    `
    INSERT INTO operator_overrides (
      id, timestamp, prediction_id, exception_id, tote_id, ai_predicted_class,
      ai_confidence, operator_decision, is_disagreement, operator_name, source_mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
  ).run(
    `OVR-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    new Date().toISOString(),
    entry.predictionId,
    entry.exceptionId,
    entry.toteId,
    entry.aiPredictedClass,
    entry.aiConfidence,
    entry.operatorDecision,
    entry.isDisagreement ? 1 : 0,
    entry.operatorName,
    entry.sourceMode
  );
}

