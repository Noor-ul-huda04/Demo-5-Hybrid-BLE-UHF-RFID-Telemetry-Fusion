import { db, insertAnomaly } from '../db.ts';
import { visibleToteId } from '../../src/lib/liveRfid.ts';
import type {
  AntennaId, BleBeaconState, FusionPrediction, HardwareConfig, HardwareDeviceStatus, RfidObservation, SourceTag, ToteRecord, WarehouseMonitoring,
} from '../../src/types/telemetry.ts';

const MINUTE_MS = 60_000;
const APPROACH_WINDOW_MS = 15_000;
let lastTemperatureCleanup = 0;

export function recordTemperatureSample(sourceMode: SourceTag, beaconId: string, timestamp: string, temperature: number | null): void {
  recordSensorSample('temperature_samples', 'temperature_c', 12_000, sourceMode, beaconId, timestamp, temperature);
}

export function recordMotionSample(sourceMode: SourceTag, beaconId: string, timestamp: string, energy: number | null): void {
  recordSensorSample('motion_samples', 'motion_energy', 0, sourceMode, beaconId, timestamp, energy);
}

function recordSensorSample(
  table: 'temperature_samples' | 'motion_samples', column: 'temperature_c' | 'motion_energy',
  intervalMs: number, sourceMode: SourceTag, beaconId: string, timestamp: string, value: number | null,
): void {
  const measuredAt = Date.parse(timestamp);
  if (value === null || !Number.isFinite(value) || !Number.isFinite(measuredAt)) return;
  const now = Date.now();
  if (measuredAt < now - 60 * MINUTE_MS || measuredAt > now + 30_000) return;
  const sampleTime = new Date(measuredAt).toISOString();
  const sampleStart = new Date(measuredAt - intervalMs).toISOString();
  db.prepare(`
    INSERT OR IGNORE INTO ${table} (source_mode, ble_device_id, timestamp, ${column})
    SELECT ?, ?, ?, ?
    WHERE NOT EXISTS (
      SELECT 1 FROM ${table} WHERE source_mode = ? AND ble_device_id = ? AND timestamp BETWEEN ? AND ?
    )
  `).run(sourceMode, beaconId, sampleTime, value, sourceMode, beaconId, sampleStart, sampleTime);
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const center = Math.floor(values.length / 2);
  return values.length % 2 ? values[center] : (values[center - 1] + values[center]) / 2;
}

export function getNormalToteTemperature(beacon: BleBeaconState, sourceMode: SourceTag, now: number, allowedDeviation: number): number | null {
  const seed = beacon.tempBaselineC;
  if (seed === null || !Number.isFinite(seed)) return null;
  const historical = db.prepare(`
    SELECT temperature_c FROM temperature_samples
    WHERE source_mode = ? AND ble_device_id = ? AND timestamp BETWEEN ? AND ?
      AND ABS(temperature_c - ?) < ?
    ORDER BY timestamp DESC LIMIT 30
  `).all(sourceMode, beacon.bleDeviceId, new Date(now - 30 * MINUTE_MS).toISOString(),
    new Date(now - 2 * MINUTE_MS).toISOString(), seed, allowedDeviation) as Array<{ temperature_c: number }>;
  return historical.length >= 5 ? median(historical.map(({ temperature_c }) => temperature_c)) : seed;
}

function getSensorStatus(devices: HardwareDeviceStatus[], beacons: BleBeaconState[], now: number, config: HardwareConfig): NonNullable<WarehouseMonitoring['sensors']> {
  const staleSeconds = config.systemSettings.bleStaleThresholdSec;
  return devices.filter(({ category }) => ['BLE_GATEWAY', 'UHF_RFID_READER', 'IR_OPTICAL_GATE'].includes(category))
    .filter((device) => device.category !== 'BLE_GATEWAY' ||
      config.bleGateways.some((gateway) => gateway.gatewayId === device.deviceId && gateway.enabled))
    .map((device) => {
      const paired = device.category === 'BLE_GATEWAY' ? beacons.filter((beacon) => beacon.gatewayId === device.deviceId) : [];
      const fresh = paired.filter((beacon) => beacon.connectionStatus === 'CONNECTED' && beacon.packetFreshnessSec <= staleSeconds);
      const heartbeatAge = (now - Date.parse(device.lastHeartbeatAt ?? '')) / 1000;
      const offline = device.status === 'DISCONNECTED' || device.status === 'ERROR';
      const freshnessLimit = device.category === 'BLE_GATEWAY'
        ? config.systemSettings.bleMissingThresholdSec
        : Math.max(15, 3 * config.gatewayApis.pollIntervalMs / 1000);
      const waiting = device.packetCount === 0 && !device.lastHeartbeatAt &&
        (!device.lastError || (device.category === 'IR_OPTICAL_GATE' && device.status !== 'ERROR'));
      const status = waiting ? 'WAITING'
        : offline || (Number.isFinite(heartbeatAge) && heartbeatAge > freshnessLimit) ? 'MISSING'
        : paired.length && fresh.length / paired.length < 0.75 ? 'INTERMITTENT' : 'READY';
      return { deviceId: device.deviceId, name: device.name, status,
        ...(paired.length ? { knownBeacons: paired.length, freshBeacons: fresh.length } : {}) };
    });
}

function analyzeToteMotion(params: {
  sourceMode: SourceTag; now: number; config: HardwareConfig; registered: Map<string, ToteRecord>;
  beacons: BleBeaconState[]; observations: RfidObservation[];
}): NonNullable<WarehouseMonitoring['movement']> {
  const { sourceMode, now, config, registered, beacons, observations } = params;
  const sampleRows = db.prepare(`
    SELECT ble_device_id, timestamp, motion_energy FROM motion_samples
    WHERE source_mode = ? AND timestamp BETWEEN ? AND ? ORDER BY timestamp ASC
  `).all(sourceMode, new Date(now - 5 * MINUTE_MS).toISOString(), new Date(now + 30_000).toISOString()) as Array<{
    ble_device_id: string; timestamp: string; motion_energy: number;
  }>;
  const byBeacon = new Map<string, typeof sampleRows>();
  for (const sample of sampleRows) {
    const history = byBeacon.get(sample.ble_device_id) ?? [];
    history.push(sample);
    byBeacon.set(sample.ble_device_id, history);
  }
  const recentTags = new Set(observations.filter((read) => {
    const age = now - Date.parse(read.timestamp);
    return age >= 0 && age <= MINUTE_MS;
  }).map(({ toteId }) => toteId));
  const alreadyReported = db.prepare(`
    SELECT 1 FROM anomalies
    WHERE id = ? OR (source_mode = ? AND ble_device_id = ? AND anomaly_type = 'ABNORMAL_ACCEL' AND timestamp BETWEEN ? AND ?)
    LIMIT 1
  `);

  return beacons.flatMap((beacon) => {
    const tote = registered.get(beacon.toteId);
    if (!tote || tote.bleDeviceId !== beacon.bleDeviceId) return [];
    if (beacon.hasImu === false) {
      return [{ toteId: tote.toteId, state: 'UNCLEAR' as const }];
    }
    const samples = byBeacon.get(beacon.bleDeviceId) ?? [];
    const latest = samples.at(-1);
    const latestAgeMs = latest ? Math.max(0, now - Date.parse(latest.timestamp)) : Infinity;
    if (!latest || beacon.connectionStatus !== 'CONNECTED' ||
        latestAgeMs > config.systemSettings.bleStaleThresholdSec * 1000) {
      return [{ toteId: tote.toteId, state: 'UNCLEAR' as const }];
    }
    const recent = samples.filter((sample) => now - Date.parse(sample.timestamp) <= 15_000);
    const settlingWindow = recent.slice(-2);
    const state = latest.motion_energy > 0.14 ? 'MOVING' as const
      : settlingWindow.every((sample) => sample.motion_energy <= 0.14)
        ? 'STATIONARY' as const : 'UNCLEAR' as const;
    const baseline = samples.filter((sample) => Date.parse(latest.timestamp) - Date.parse(sample.timestamp) > 15_000);
    if (baseline.length >= 6 && beacon.shockPeakG < config.systemSettings.shockThresholdG) {
      const normal = median(baseline.map(({ motion_energy }) => motion_energy));
      const variability = median(baseline.map(({ motion_energy }) => Math.abs(motion_energy - normal)));
      const excess = latest.motion_energy - normal;
      if (excess >= Math.max(0.35, 6 * variability)) {
        const id = `MOTION-${sourceMode}-${beacon.bleDeviceId}-${latest.timestamp}`;
        if (!alreadyReported.get(id, sourceMode, beacon.bleDeviceId, new Date(now - MINUTE_MS).toISOString(), latest.timestamp)) insertAnomaly({
          id, timestamp: latest.timestamp, toteId: tote.toteId, bleDeviceId: beacon.bleDeviceId,
          anomalyType: 'ABNORMAL_ACCEL', severity: 'MEDIUM', anomalyScore: Math.min(0.99, excess),
          measuredValue: latest.motion_energy, baselineValue: normal, unit: 'g',
          measurementScope: 'EXTERNAL_TOTE_MOUNTED_BEACON', acknowledged: false, sourceMode,
          description: 'The tote moved more sharply than its recent pattern. Check how it was handled.',
        });
      }
    }
    return [{ toteId: tote.toteId, state }];
  });
}

function compareReaderPatterns(sourceMode: SourceTag, now: number): WarehouseMonitoring['readPattern'] {
  const recentStart = new Date(now - 5 * MINUTE_MS).toISOString();
  const baselineStart = new Date(now - 20 * MINUTE_MS).toISOString();
  const rows = db.prepare(`
    SELECT antenna_id,
      SUM(CASE WHEN timestamp >= ? THEN read_count ELSE 0 END) AS current_reads,
      SUM(CASE WHEN timestamp < ? THEN read_count ELSE 0 END) AS baseline_reads,
      SUM(timestamp >= ?) AS current_samples, SUM(timestamp < ?) AS baseline_samples
    FROM rfid_observations
    WHERE source_mode = ? AND timestamp >= ? AND timestamp <= ?
    GROUP BY antenna_id
  `).all(recentStart, recentStart, recentStart, recentStart, sourceMode, baselineStart, new Date(now).toISOString()) as Array<{
    antenna_id: AntennaId; current_reads: number; baseline_reads: number; current_samples: number; baseline_samples: number;
  }>;
  const counts = rows.reduce((sum, row) => ({
    currentReads: sum.currentReads + row.current_reads,
    baselineReads: sum.baselineReads + row.baseline_reads,
    currentSamples: sum.currentSamples + row.current_samples,
    baselineSamples: sum.baselineSamples + row.baseline_samples,
  }), { currentReads: 0, baselineReads: 0, currentSamples: 0, baselineSamples: 0 });
  if (rows.length < 2 || counts.currentSamples < 12 || counts.baselineSamples < 24 ||
      counts.currentReads <= 0 || counts.baselineReads <= 0) return { status: 'COLLECTING' };

  const largest = rows.map((row) => ({
    antennaId: row.antenna_id,
    changePoints: 100 * ((row.current_reads / counts.currentReads) - (row.baseline_reads / counts.baselineReads)),
  })).sort((a, b) => Math.abs(b.changePoints) - Math.abs(a.changePoints))[0];
  return Math.abs(largest.changePoints) >= 25
    ? { status: 'CHANGED', antennaId: largest.antennaId, changePoints: Math.round(largest.changePoints) }
    : { status: 'STABLE' };
}

type TemperatureSample = { timestamp: string; temperature_c: number };

function forecastTemperature(samples: TemperatureSample[], warningLevelC: number, now: number) {
  const latest = samples.at(-1);
  if (!latest || samples.length < 4 || !Number.isFinite(warningLevelC) || latest.temperature_c >= warningLevelC ||
      now - Date.parse(latest.timestamp) > 5 * MINUTE_MS) return null;
  const firstTime = Date.parse(samples[0].timestamp);
  if (Date.parse(latest.timestamp) - firstTime < 40_000) return null;
  const points = samples.map((sample) => ({
    minutes: (Date.parse(sample.timestamp) - firstTime) / MINUTE_MS,
    temperature: sample.temperature_c,
  }));
  const meanTime = points.reduce((sum, point) => sum + point.minutes, 0) / points.length;
  const meanTemperature = points.reduce((sum, point) => sum + point.temperature, 0) / points.length;
  let timeVariance = 0;
  let temperatureVariance = 0;
  let covariance = 0;
  for (const point of points) {
    const time = point.minutes - meanTime;
    const temperature = point.temperature - meanTemperature;
    timeVariance += time ** 2;
    temperatureVariance += temperature ** 2;
    covariance += time * temperature;
  }
  if (covariance <= 0 || timeVariance <= 0 || temperatureVariance <= 0 ||
      covariance ** 2 / (timeVariance * temperatureVariance) < 0.65) return null;
  const minutes = (warningLevelC - latest.temperature_c) / (covariance / timeVariance);
  if (minutes > 10) return null;
  return { temperatureC: latest.temperature_c, warningLevelC, minutesToWarning: Math.max(1, Math.ceil(minutes)) };
}

export function buildWarehouseMonitoring(params: {
  sourceMode: SourceTag;
  now: number;
  config: HardwareConfig;
  totes: ToteRecord[];
  beacons: BleBeaconState[];
  observations: RfidObservation[];
  predictions: FusionPrediction[];
  devices: HardwareDeviceStatus[];
}): WarehouseMonitoring {
  const { sourceMode, now, config, totes, beacons, observations, predictions, devices } = params;
  const registered = new Map(totes.filter(visibleToteId).map((tote) => [tote.toteId, tote]));
  if (now - lastTemperatureCleanup >= 10 * MINUTE_MS) {
    db.prepare('DELETE FROM temperature_samples WHERE timestamp < ?').run(new Date(now - 60 * MINUTE_MS).toISOString());
    db.prepare('DELETE FROM motion_samples WHERE timestamp < ?').run(new Date(now - 60 * MINUTE_MS).toISOString());
    lastTemperatureCleanup = now;
  }
  const samplesByBeacon = new Map<string, TemperatureSample[]>();
  const recentSamples = db.prepare(`
    SELECT ble_device_id, timestamp, temperature_c
    FROM temperature_samples WHERE source_mode = ? AND timestamp BETWEEN ? AND ?
    ORDER BY timestamp ASC
  `).all(sourceMode, new Date(now - 5 * MINUTE_MS).toISOString(), new Date(now).toISOString()) as Array<TemperatureSample & { ble_device_id: string }>;
  for (const sample of recentSamples) {
    const samples = samplesByBeacon.get(sample.ble_device_id) ?? [];
    samples.push(sample);
    samplesByBeacon.set(sample.ble_device_id, samples);
  }
  let monitoredTotes = 0;
  const warnings = beacons.flatMap((beacon) => {
    const tote = registered.get(beacon.toteId);
    const samples = samplesByBeacon.get(beacon.bleDeviceId);
    if (!tote || tote.bleDeviceId !== beacon.bleDeviceId || !samples?.length) return [];
    if (samples.length < 4 || Date.parse(samples.at(-1)!.timestamp) - Date.parse(samples[0].timestamp) < 40_000) return [];
    const normal = getNormalToteTemperature(beacon, sourceMode, now, config.systemSettings.tempDeviationThresholdC);
    const limit = config.systemSettings.temperatureWarningLimitC ??
      (normal === null ? null : normal + config.systemSettings.tempDeviationThresholdC);
    if (limit === null) return [];
    monitoredTotes++;
    const warning = forecastTemperature(samples, limit, now);
    return warning ? [{ toteId: tote.toteId, ...warning }] : [];
  }).sort((a, b) => a.minutesToWarning - b.minutesToWarning);

  const possibleCrossings: WarehouseMonitoring['possibleCrossings'] = [];
  const consideredTotes = new Set<string>();
  for (const event of predictions) {
    const age = now - Date.parse(event.timestamp);
    if (!Number.isFinite(age) || age < 0 || age > APPROACH_WINDOW_MS || consideredTotes.has(event.toteId)) continue;
    const tote = registered.get(event.toteId);
    if (!tote) continue;
    consideredTotes.add(event.toteId);
    if (!tote.bleDeviceId || event.bleDeviceId !== tote.bleDeviceId || event.disposition !== 'REVIEW_REQUIRED' ||
        event.reliability.bleMotionAvailable !== true || event.reliability.bleMappingSource !== 'REGISTERED' ||
        event.features.blePacketFreshnessSec > config.systemSettings.bleStaleThresholdSec ||
        event.features.bleMotionEnergy <= 0.14 || event.features.irGateConfirmed > 0) continue;
    const reads = observations.filter((read) => {
      const readAge = now - Date.parse(read.timestamp);
      return read.epc === event.epc && read.toteId === tote.toteId && readAge >= 0 && readAge <= APPROACH_WINDOW_MS;
    }).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    const first = reads[0];
    const last = reads.at(-1);
    if (first && last && last.timestamp !== first.timestamp &&
        reads.every(({ antennaId }) => antennaId === 'ANT-1' || antennaId === 'ANT-2') && last.rssiDbm - first.rssiDbm >= 3) {
      possibleCrossings.push({ toteId: tote.toteId, epc: event.epc, observedAt: last.timestamp });
    }
  }
  return {
    readPattern: compareReaderPatterns(sourceMode, now), temperature: { monitoredTotes, warnings }, possibleCrossings,
    sensors: getSensorStatus(devices, beacons, now, config),
    movement: analyzeToteMotion({ sourceMode, now, config, registered, beacons, observations }),
  };
}
