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

export function getLiveToteMotion(snapshot: DashboardSnapshot, bleDeviceId: string) {
  if (!bleDeviceId) return 'Beacon unpaired';
  const { liveGateway, systemStatus, generatedAt } = snapshot;
  if (!liveGateway.endpoints.some((endpoint) => endpoint.key === 'ble_latest' && endpoint.ok)) {
    return systemStatus === 'OFFLINE' ? 'BLE unavailable' : 'Waiting for BLE';
  }
  const packets = liveGateway.bleLatest.beacons.filter(({ dmac }) => dmac.toUpperCase() === bleDeviceId.toUpperCase());
  if (!packets.length) return 'Beacon not seen';
  const motionPackets = packets.filter((packet): packet is typeof packet & { motionEnergy: number } =>
    packet.hasImu && packet.motionEnergy !== null && Number.isFinite(packet.motionEnergy),
  );
  if (!motionPackets.length) return 'No motion data';
  const asOf = Date.parse(generatedAt);
  const maxAge = snapshot.hardwareConfig.systemSettings.bleStaleThresholdSec * 1000;
  const latest = motionPackets.reduce((mostRecent, packet) =>
    !Number.isFinite(Date.parse(mostRecent.time)) || Date.parse(packet.time) > Date.parse(mostRecent.time) ? packet : mostRecent,
  );
  const age = asOf - Date.parse(latest.time);
  if (!Number.isFinite(age) || age < 0 || age > maxAge) return 'Motion reading stale';
  return latest.motionEnergy > 0.14 ? 'Moving' : 'Stationary';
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
