import type { DashboardSnapshot, LiveGatewaySnapshot, LiveRfidRecord, ToteRecord } from '../types/telemetry.ts';

export const MAX_LIVE_TOTE_PACKAGES = 4;

export const TOTE_LOCATION_LABELS: Record<ToteRecord['currentLocation'], string> = {
  PORTAL_TRANSIT: 'Dock portal',
  DOCK_STAGING: 'Dock staging',
  AISLE_OUTBOUND: 'Outbound bay',
  STEEL_RACK_2_5M: 'Rack A',
};

export function visibleToteId(tote: ToteRecord): string | undefined {
  return tote.assignedToteId ?? (tote.sourceMode === 'SIMULATED' || tote.skuSummary.endsWith(' · Registered') ? tote.toteId : undefined);
}

export function registeredToteIds(totes: readonly ToteRecord[]) {
  return new Map([...registeredPackagesByEpc(totes)].map(([epc, { tote }]) => [epc, tote.assignedToteId ?? tote.toteId]));
}

export function registeredPackagesByEpc(totes: readonly ToteRecord[], sourceMode: ToteRecord['sourceMode'] = 'LIVE_HARDWARE') {
  return new Map(totes
    .filter((tote) => tote.sourceMode === sourceMode && visibleToteId(tote))
    .flatMap((tote) => (tote.packages ?? [{ epc: tote.epc, name: tote.componentName }])
      .map((pkg) => [pkg.epc.toUpperCase(), { tote, name: pkg.name }] as const)));
}

export function gatewayObservedEpcs(gateway: LiveGatewaySnapshot): Set<string> {
  return new Set(gatewayRfidDetections(gateway).keys());
}

function* gatewayRfidRecords(gateway: LiveGatewaySnapshot): Iterable<LiveRfidRecord> {
  for (const batch of gateway.rfidHistory.batches) yield* batch.records;
  yield* gateway.rfidLatest.records;
}

export function gatewayRfidDetections(gateway: LiveGatewaySnapshot): Map<string, LiveRfidRecord> {
  const byEpc = new Map<string, LiveRfidRecord>();
  const readTime = (entry: LiveRfidRecord) => Date.parse(entry.timestamp || entry.receivedAt);
  for (const read of gatewayRfidRecords(gateway)) {
    const epc = read.epc.toUpperCase();
    const previous = byEpc.get(epc);
    if (!previous || readTime(read) > readTime(previous)) byEpc.set(epc, read);
  }
  return byEpc;
}

export function gatewayRfidReadCount(gateway: LiveGatewaySnapshot): number | null {
  const counts = new Map<string, number | null>();
  for (const read of gatewayRfidRecords(gateway)) {
    const timestamp = Date.parse(read.timestamp);
    if (!Number.isFinite(timestamp) || read.ant === null || read.serialno === 'UNKNOWN') return null;
    const key = JSON.stringify([read.epc.toUpperCase(), timestamp, read.serialno, read.ant]);
    const previous = counts.get(key);
    if (previous == null || (read.count !== null && read.count > previous)) counts.set(key, read.count);
  }
  let total = 0;
  for (const count of counts.values()) {
    if (count === null) return null;
    total += count;
  }
  return total;
}

export function gatewayObservedBleIds(gateway: LiveGatewaySnapshot): Set<string> {
  return new Set(gateway.bleLatest.beacons.map(({ dmac }) => dmac));
}

export function getLiveToteMotion(snapshot: DashboardSnapshot, bleDeviceId: string): { status: string; detail?: string } {
  const targetId = bleDeviceId.trim().toUpperCase();
  if (!targetId) return { status: 'Beacon unpaired' };

  const { liveGateway, systemStatus, generatedAt } = snapshot;
  const packets = liveGateway.bleLatest.beacons.filter(({ dmac }) => dmac.trim().toUpperCase() === targetId);
  const persisted = snapshot.bleBeacons.find((beacon) => beacon.bleDeviceId.trim().toUpperCase() === targetId);
  const hasFeed = liveGateway.endpoints.some(({ key, ok }) => (key === 'ble_latest' || key === 'ble_history') && ok);
  if (!packets.length && !persisted?.lastPacketAt && !persisted?.lastMotionAt) {
    return hasFeed
      ? { status: 'Beacon not seen', detail: 'Check the paired BLE ID' }
      : { status: systemStatus === 'OFFLINE' ? 'BLE unavailable' : 'Waiting for BLE' };
  }

  const asOf = Date.parse(generatedAt);
  const maxFutureSkewMs = 30_000;
  const { bleStaleThresholdSec, bleMissingThresholdSec } = snapshot.hardwareConfig.systemSettings;
  const motion = packets.flatMap(({ hasImu, motionEnergy, time }) =>
    hasImu && motionEnergy !== null && Number.isFinite(motionEnergy)
      ? [{ energy: motionEnergy, time: Date.parse(time) }] : []);
  // Use the timestamped IMU sample independently of the beacon's latest advertisement.
  // Older snapshots stored the sample value on the beacon itself.
  const savedEnergy = persisted?.lastMotionEnergy === undefined && persisted?.hasImu === true
    ? persisted.motionEnergy : persisted?.lastMotionEnergy;
  const savedTime = persisted?.lastMotionAt === undefined && persisted?.hasImu === true
    ? persisted.lastPacketAt : persisted?.lastMotionAt;
  if (typeof savedEnergy === 'number' && Number.isFinite(savedEnergy) && savedTime) {
    motion.push({ energy: savedEnergy, time: Date.parse(savedTime) });
  }

  if (!Number.isFinite(asOf)) return { status: 'Waiting for BLE' };
  const latest = motion.reduce<(typeof motion)[number] | undefined>((best, sample) =>
    Number.isFinite(sample.time) && sample.time <= asOf + maxFutureSkewMs && (!best || sample.time > best.time)
      ? sample : best, undefined);

  if (latest) {
    const age = Math.max(0, (asOf - latest.time) / 1000);
    if (age > bleStaleThresholdSec) {
      return { status: 'Motion reading stale', detail: `Last motion sample ${formatBleAge(age)} ago · ${bleStaleThresholdSec}s limit` };
    }
    return { status: latest.energy > 0.14 ? 'Moving' : 'Stationary' };
  }

  const seenTimes = [...packets.map(({ time }) => Date.parse(time)), Date.parse(persisted?.lastPacketAt ?? '')]
    .filter(Number.isFinite);
  if (motion.some(({ time }) => time > asOf + maxFutureSkewMs) ||
      (seenTimes.length > 0 && seenTimes.every((time) => time > asOf + maxFutureSkewMs))) {
    return { status: 'Check beacon clock', detail: 'Reading time is ahead of DockSense' };
  }

  const lastSeen = Math.max(...seenTimes.filter((time) => time <= asOf + maxFutureSkewMs));
  if (!Number.isFinite(lastSeen)) return { status: 'Beacon not seen', detail: 'No readable packet timestamp' };
  const age = Math.max(0, (asOf - lastSeen) / 1000);
  return age > bleMissingThresholdSec
    ? { status: 'Beacon not seen', detail: `Last seen ${formatBleAge(age)} ago` }
    : { status: 'No motion data', detail: 'Beacon seen without an X, Y, Z reading' };
}

function formatBleAge(seconds: number): string {
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

export function getCurrentRfidReads(snapshot: DashboardSnapshot) {
  const { liveGateway, hardwareConfig } = snapshot;
  const endpoint = liveGateway.endpoints.find((entry) => entry.key === 'rfid_latest');
  const asOf = Date.parse(snapshot.generatedAt);
  const freshnessWindowMs = hardwareConfig.gatewayApis.historyPollIntervalMs;
  if (!endpoint?.ok || !Number.isFinite(asOf) || freshnessWindowMs <= 0) return [];

  return liveGateway.rfidLatest.records.filter(({ timestamp, receivedAt }) => {
    const ageMs = asOf - Date.parse(timestamp);
    const batchAgeMs = asOf - Date.parse(receivedAt);
    return ageMs >= 0 && ageMs <= freshnessWindowMs && batchAgeMs >= 0 && batchAgeMs <= freshnessWindowMs;
  });
}
