import type {
  AntennaId,
  GatewayApisConfig,
  GatewayEndpointStatus,
  LiveBleBeaconRecord,
  LiveBleHistoryBatch,
  LiveGatewaySnapshot,
  LiveRfidHistoryBatch,
  LiveRfidRecord,
} from '../../src/types/telemetry.ts';

export const DEFAULT_GATEWAY_APIS: GatewayApisConfig = {
  enabled: true,
  pollIntervalMs: 3000,
  historyPollIntervalMs: 15000,
  rfidLatestUrl: 'https://gateway.apertureventurestudio.com/api/v1/gateway/uhfrfid/telemetry/latest',
  rfidHistoryUrl: 'https://gateway.apertureventurestudio.com/api/v1/gateway/uhfrfid/telemetry/history',
  bleLatestUrl: 'https://gateway.apertureventurestudio.com/api/v1/gateway/ble/telemetry/latest',
  bleHistoryUrl: 'https://gateway.apertureventurestudio.com/api/v1/gateway/ble/telemetry/history',
};

interface RawRfidItem {
  ant?: number;
  count?: number;
  customcode?: string;
  epc?: string;
  rssi?: number;
  serialno?: string;
  timestamp?: string;
}

interface RawBleObj {
  type?: number;
  dmac?: string;
  rssi?: number;
  time?: string;
  data1?: string;
  vbatt?: number;
  temp?: number;
  advCnt?: number;
  secCnt?: number;
  uuid?: string;
  majorID?: number;
  minorID?: number;
  refpower?: number;
  nid?: string;
  sid?: string;
}

function mapAntToId(ant: number): AntennaId {
  if (ant === 2) return 'ANT-2';
  if (ant === 3) return 'ANT-3';
  if (ant === 4) return 'ANT-4';
  return 'ANT-1';
}

function normalizeRfidRssi(raw: number): number {
  if (!Number.isFinite(raw)) return -85;
  // Reader reports positive attenuation magnitude (e.g., 67 => -67 dBm)
  return raw > 0 ? -Math.abs(raw) : raw;
}

export function decodeKSensorPayload(hexRaw: string): {
  vbattMv: number | null;
  tempC: number | null;
  humidityPct: number | null;
  accelX: number | null;
  accelY: number | null;
  accelZ: number | null;
  magG: number | null;
  motionEnergy: number | null;
} | null {
  const hex = hexRaw.toUpperCase();
  const idx = hex.indexOf('16AAFE21');
  if (idx === -1) return null;

  const payload = hex.slice(idx + 8);
  if (payload.length < 4) return null;

  const mask = parseInt(payload.slice(0, 4), 16);
  let pos = 4;

  const readI16 = (p: number): number => {
    const v = parseInt(payload.slice(p, p + 4), 16);
    return v >= 0x8000 ? v - 0x10000 : v;
  };

  let vbattMv: number | null = null;
  let tempC: number | null = null;
  let humidityPct: number | null = null;
  let accelX: number | null = null;
  let accelY: number | null = null;
  let accelZ: number | null = null;
  let magG: number | null = null;
  let motionEnergy: number | null = null;

  if ((mask & 0x0001) !== 0 && pos + 4 <= payload.length) {
    vbattMv = parseInt(payload.slice(pos, pos + 4), 16);
    pos += 4;
  }
  if ((mask & 0x0002) !== 0 && pos + 4 <= payload.length) {
    tempC = Number((readI16(pos) / 256).toFixed(2));
    pos += 4;
  }
  if ((mask & 0x0004) !== 0 && pos + 4 <= payload.length) {
    humidityPct = Number((parseInt(payload.slice(pos, pos + 4), 16) / 256).toFixed(2));
    pos += 4;
  }
  if ((mask & 0x0008) !== 0 && pos + 12 <= payload.length) {
    accelX = Number((readI16(pos) / 1000).toFixed(3));
    accelY = Number((readI16(pos + 4) / 1000).toFixed(3));
    accelZ = Number((readI16(pos + 8) / 1000).toFixed(3));
    const mag = Math.sqrt(accelX ** 2 + accelY ** 2 + accelZ ** 2);
    magG = Number(mag.toFixed(3));
    motionEnergy = Number(Math.abs(mag - 1.0).toFixed(3));
    pos += 12;
  }

  return { vbattMv, tempC, humidityPct, accelX, accelY, accelZ, magG, motionEnergy };
}

function normalizeRfidBatch(items: RawRfidItem[], receivedAt: string): LiveRfidRecord[] {
  const out: LiveRfidRecord[] = [];
  for (const item of items) {
    const epc = typeof item.epc === 'string' ? item.epc.trim().toUpperCase() : '';
    if (!epc) continue;
    const ant = typeof item.ant === 'number' && Number.isFinite(item.ant) ? item.ant : 1;
    const rssiRaw = typeof item.rssi === 'number' && Number.isFinite(item.rssi) ? item.rssi : 80;
    const count = typeof item.count === 'number' && Number.isFinite(item.count) ? Math.max(1, Math.round(item.count)) : 1;
    out.push({
      epc,
      ant,
      antennaId: mapAntToId(ant),
      rssiRaw,
      rssiDbm: normalizeRfidRssi(rssiRaw),
      count,
      customcode: typeof item.customcode === 'string' ? item.customcode : '',
      serialno: typeof item.serialno === 'string' ? item.serialno : 'UNKNOWN',
      timestamp: typeof item.timestamp === 'string' ? item.timestamp : receivedAt,
      receivedAt,
    });
  }
  return out;
}

function normalizeBleObject(o: RawBleObj, gmac: string, receivedAt: string): LiveBleBeaconRecord | null {
  const dmac = typeof o.dmac === 'string' ? o.dmac.trim().toUpperCase() : '';
  if (!dmac) return null;

  const frameType = typeof o.type === 'number' ? o.type : 32;
  const rssiDbm = typeof o.rssi === 'number' && Number.isFinite(o.rssi) ? o.rssi : -85;
  const time = typeof o.time === 'string' ? o.time : receivedAt;
  const rawDataHex = typeof o.data1 === 'string' ? o.data1 : null;

  const ksensor = frameType === 32 && rawDataHex ? decodeKSensorPayload(rawDataHex) : null;

  if (ksensor) {
    const hasImu = ksensor.accelX !== null && ksensor.accelY !== null && ksensor.accelZ !== null;
    return {
      dmac,
      frameType,
      frameKind: 'KSENSOR_IMU',
      frameLabel: hasImu ? 'KSensor IMU + Env' : 'KSensor Temp/Batt',
      rssiDbm,
      time,
      receivedAt,
      gmac,
      vbattMv: ksensor.vbattMv,
      tempC: ksensor.tempC,
      humidityPct: ksensor.humidityPct,
      accelX: ksensor.accelX,
      accelY: ksensor.accelY,
      accelZ: ksensor.accelZ,
      magG: ksensor.magG,
      motionEnergy: ksensor.motionEnergy,
      uuid: null,
      majorId: null,
      minorId: null,
      refPower: null,
      nid: null,
      sid: null,
      advCnt: null,
      secCnt: null,
      rawDataHex,
      hasImu,
      hasTemp: ksensor.tempC !== null,
    };
  }

  if (frameType === 8) {
    const tempC = typeof o.temp === 'number' && Number.isFinite(o.temp) ? Number(o.temp.toFixed(2)) : null;
    const vbattMv = typeof o.vbatt === 'number' && Number.isFinite(o.vbatt) ? o.vbatt : null;
    return {
      dmac,
      frameType,
      frameKind: 'TYPE8_ENV',
      frameLabel: 'Beacon Temp & Battery',
      rssiDbm,
      time,
      receivedAt,
      gmac,
      vbattMv,
      tempC,
      humidityPct: null,
      accelX: null,
      accelY: null,
      accelZ: null,
      magG: null,
      motionEnergy: null,
      uuid: null,
      majorId: null,
      minorId: null,
      refPower: null,
      nid: null,
      sid: null,
      advCnt: typeof o.advCnt === 'number' ? o.advCnt : null,
      secCnt: typeof o.secCnt === 'number' ? o.secCnt : null,
      rawDataHex: null,
      hasImu: false,
      hasTemp: tempC !== null,
    };
  }

  if (frameType === 4) {
    return {
      dmac,
      frameType,
      frameKind: 'IBEACON',
      frameLabel: 'iBeacon',
      rssiDbm,
      time,
      receivedAt,
      gmac,
      vbattMv: null,
      tempC: null,
      humidityPct: null,
      accelX: null,
      accelY: null,
      accelZ: null,
      magG: null,
      motionEnergy: null,
      uuid: typeof o.uuid === 'string' ? o.uuid : null,
      majorId: typeof o.majorID === 'number' ? o.majorID : null,
      minorId: typeof o.minorID === 'number' ? o.minorID : null,
      refPower: typeof o.refpower === 'number' ? o.refpower : null,
      nid: null,
      sid: null,
      advCnt: null,
      secCnt: null,
      rawDataHex: null,
      hasImu: false,
      hasTemp: false,
    };
  }

  if (frameType === 2) {
    return {
      dmac,
      frameType,
      frameKind: 'EDDYSTONE_UID',
      frameLabel: 'Eddystone UID',
      rssiDbm,
      time,
      receivedAt,
      gmac,
      vbattMv: null,
      tempC: null,
      humidityPct: null,
      accelX: null,
      accelY: null,
      accelZ: null,
      magG: null,
      motionEnergy: null,
      uuid: null,
      majorId: null,
      minorId: null,
      refPower: typeof o.refpower === 'number' ? o.refpower : null,
      nid: typeof o.nid === 'string' ? o.nid : null,
      sid: typeof o.sid === 'string' ? o.sid : null,
      advCnt: null,
      secCnt: null,
      rawDataHex: null,
      hasImu: false,
      hasTemp: false,
    };
  }

  return {
    dmac,
    frameType,
    frameKind: 'RAW_ADV',
    frameLabel: 'Raw BLE Adv',
    rssiDbm,
    time,
    receivedAt,
    gmac,
    vbattMv: null,
    tempC: null,
    humidityPct: null,
    accelX: null,
    accelY: null,
    accelZ: null,
    magG: null,
    motionEnergy: null,
    uuid: null,
    majorId: null,
    minorId: null,
    refPower: null,
    nid: null,
    sid: null,
    advCnt: null,
    secCnt: null,
    rawDataHex,
    hasImu: false,
    hasTemp: false,
  };
}

async function fetchJsonWithTiming(url: string, timeoutMs = 8000): Promise<{
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  json: Record<string, unknown> | null;
  error: string | null;
}> {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        latencyMs,
        json: null,
        error: `HTTP ${res.status} ${res.statusText}`,
      };
    }
    const json = (await res.json()) as Record<string, unknown>;
    return {
      ok: Boolean(json?.success ?? true),
      httpStatus: res.status,
      latencyMs,
      json,
      error: json?.success === false ? 'API returned success=false' : null,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - start,
      json: null,
      error: err instanceof Error ? err.message : 'Network fetch error',
    };
  }
}

export class ApertureGatewayClient {
  private state: LiveGatewaySnapshot = {
    lastSyncAt: null,
    endpoints: [
      {
        key: 'rfid_latest',
        label: 'UHF RFID Telemetry Latest',
        category: 'UHF_RFID',
        url: DEFAULT_GATEWAY_APIS.rfidLatestUrl,
        ok: false,
        httpStatus: null,
        lastFetchedAt: null,
        latencyMs: null,
        receivedAt: null,
        recordCount: 0,
        error: 'Pending initial fetch',
      },
      {
        key: 'rfid_history',
        label: 'UHF RFID Telemetry History',
        category: 'UHF_RFID',
        url: DEFAULT_GATEWAY_APIS.rfidHistoryUrl,
        ok: false,
        httpStatus: null,
        lastFetchedAt: null,
        latencyMs: null,
        receivedAt: null,
        recordCount: 0,
        error: 'Pending initial fetch',
      },
      {
        key: 'ble_latest',
        label: 'BLE Telemetry Latest',
        category: 'BLE',
        url: DEFAULT_GATEWAY_APIS.bleLatestUrl,
        ok: false,
        httpStatus: null,
        lastFetchedAt: null,
        latencyMs: null,
        receivedAt: null,
        recordCount: 0,
        error: 'Pending initial fetch',
      },
      {
        key: 'ble_history',
        label: 'BLE Telemetry History',
        category: 'BLE',
        url: DEFAULT_GATEWAY_APIS.bleHistoryUrl,
        ok: false,
        httpStatus: null,
        lastFetchedAt: null,
        latencyMs: null,
        receivedAt: null,
        recordCount: 0,
        error: 'Pending initial fetch',
      },
    ],
    rfidLatest: {
      receivedAt: null,
      serialnos: [],
      totalReads: 0,
      uniqueEpcCount: 0,
      records: [],
    },
    rfidHistory: {
      count: 0,
      maxRecordsRetained: 150,
      totalFrames: 0,
      uniqueEpcs: [],
      batches: [],
    },
    bleLatest: {
      receivedAt: null,
      gmac: null,
      totalObjects: 0,
      uniqueDmacCount: 0,
      ksensorCount: 0,
      type8Count: 0,
      beacons: [],
    },
    bleHistory: {
      count: 0,
      maxRecordsRetained: 150,
      totalObjects: 0,
      uniqueDmacs: [],
      batches: [],
    },
  };

  private updateEndpoint(
    key: GatewayEndpointStatus['key'],
    patch: Partial<GatewayEndpointStatus>
  ): void {
    this.state.endpoints = this.state.endpoints.map((ep) =>
      ep.key === key ? { ...ep, ...patch } : ep
    );
  }

  getState(): LiveGatewaySnapshot {
    return this.state;
  }

  async fetchLatest(cfg: GatewayApisConfig): Promise<{
    rfidRecords: LiveRfidRecord[];
    bleBeacons: LiveBleBeaconRecord[];
    rfidOk: boolean;
    bleOk: boolean;
    rfidReceivedAt: string | null;
    bleReceivedAt: string | null;
    rfidSerialno: string | null;
    bleGmac: string | null;
  }> {
    const nowIso = new Date().toISOString();
    const [rfidRes, bleRes] = await Promise.all([
      fetchJsonWithTiming(cfg.rfidLatestUrl),
      fetchJsonWithTiming(cfg.bleLatestUrl),
    ]);

    let rfidRecords: LiveRfidRecord[] = [];
    let rfidReceivedAt: string | null = null;
    let rfidSerialno: string | null = null;

    if (rfidRes.ok && rfidRes.json) {
      const outerData = rfidRes.json.data as Record<string, unknown> | undefined;
      rfidReceivedAt = typeof outerData?.received_at === 'string' ? outerData.received_at : nowIso;
      const rawArr = Array.isArray(outerData?.data) ? (outerData.data as RawRfidItem[]) : [];
      rfidRecords = normalizeRfidBatch(rawArr, rfidReceivedAt);

      const serials = Array.from(new Set(rfidRecords.map((r) => r.serialno).filter((s) => s !== 'UNKNOWN')));
      rfidSerialno = serials[0] ?? null;
      const epcs = new Set(rfidRecords.map((r) => r.epc));
      const totalReads = rfidRecords.reduce((sum, r) => sum + r.count, 0);

      this.state.rfidLatest = {
        receivedAt: rfidReceivedAt,
        serialnos: serials,
        totalReads,
        uniqueEpcCount: epcs.size,
        records: rfidRecords,
      };
      this.updateEndpoint('rfid_latest', {
        url: cfg.rfidLatestUrl,
        ok: true,
        httpStatus: rfidRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: rfidRes.latencyMs,
        receivedAt: rfidReceivedAt,
        recordCount: rfidRecords.length,
        error: null,
      });
    } else {
      this.updateEndpoint('rfid_latest', {
        url: cfg.rfidLatestUrl,
        ok: false,
        httpStatus: rfidRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: rfidRes.latencyMs,
        error: rfidRes.error ?? 'Failed to fetch RFID latest',
      });
    }

    let bleBeacons: LiveBleBeaconRecord[] = [];
    let bleReceivedAt: string | null = null;
    let bleGmac: string | null = null;

    if (bleRes.ok && bleRes.json) {
      const outerData = bleRes.json.data as Record<string, unknown> | undefined;
      bleReceivedAt = typeof outerData?.received_at === 'string' ? outerData.received_at : nowIso;
      const inner = (outerData?.data as Record<string, unknown> | undefined) ?? {};
      bleGmac = typeof inner.gmac === 'string' ? inner.gmac : 'UNKNOWN';
      const rawObjs = Array.isArray(inner.obj) ? (inner.obj as RawBleObj[]) : [];

      for (const o of rawObjs) {
        const parsed = normalizeBleObject(o, bleGmac, bleReceivedAt);
        if (parsed) bleBeacons.push(parsed);
      }

      const uniqueDmacs = new Set(bleBeacons.map((b) => b.dmac));
      const ksensorCount = bleBeacons.filter((b) => b.frameKind === 'KSENSOR_IMU').length;
      const type8Count = bleBeacons.filter((b) => b.frameKind === 'TYPE8_ENV').length;

      this.state.bleLatest = {
        receivedAt: bleReceivedAt,
        gmac: bleGmac,
        totalObjects: bleBeacons.length,
        uniqueDmacCount: uniqueDmacs.size,
        ksensorCount,
        type8Count,
        beacons: bleBeacons,
      };
      this.updateEndpoint('ble_latest', {
        url: cfg.bleLatestUrl,
        ok: true,
        httpStatus: bleRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: bleRes.latencyMs,
        receivedAt: bleReceivedAt,
        recordCount: bleBeacons.length,
        error: null,
      });
    } else {
      this.updateEndpoint('ble_latest', {
        url: cfg.bleLatestUrl,
        ok: false,
        httpStatus: bleRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: bleRes.latencyMs,
        error: bleRes.error ?? 'Failed to fetch BLE latest',
      });
    }

    this.state.lastSyncAt = nowIso;
    return {
      rfidRecords,
      bleBeacons,
      rfidOk: rfidRes.ok,
      bleOk: bleRes.ok,
      rfidReceivedAt,
      bleReceivedAt,
      rfidSerialno,
      bleGmac,
    };
  }

  async fetchHistory(cfg: GatewayApisConfig): Promise<{
    rfidOk: boolean;
    bleOk: boolean;
    rfidHistoryRecords: LiveRfidRecord[];
    bleHistoryBeacons: LiveBleBeaconRecord[];
  }> {
    const nowIso = new Date().toISOString();
    const [rfidRes, bleRes] = await Promise.all([
      fetchJsonWithTiming(cfg.rfidHistoryUrl, 10000),
      fetchJsonWithTiming(cfg.bleHistoryUrl, 10000),
    ]);

    const rfidHistoryRecords: LiveRfidRecord[] = [];
    if (rfidRes.ok && rfidRes.json) {
      const rawBatches = Array.isArray(rfidRes.json.data)
        ? (rfidRes.json.data as Array<Record<string, unknown>>)
        : [];
      const uniqueEpcSet = new Set<string>();
      const batches: LiveRfidHistoryBatch[] = [];
      let totalFrames = 0;

      for (const b of rawBatches) {
        const recAt = typeof b.received_at === 'string' ? b.received_at : nowIso;
        const items = Array.isArray(b.data) ? (b.data as RawRfidItem[]) : [];
        const normalized = normalizeRfidBatch(items, recAt);
        totalFrames += normalized.length;
        const epcSet = new Set<string>();
        const antSet = new Set<number>();
        const serialSet = new Set<string>();
        for (const r of normalized) {
          epcSet.add(r.epc);
          uniqueEpcSet.add(r.epc);
          antSet.add(r.ant);
          if (r.serialno !== 'UNKNOWN') serialSet.add(r.serialno);
          rfidHistoryRecords.push(r);
        }
        batches.push({
          receivedAt: recAt,
          recordCount: normalized.length,
          uniqueEpcs: epcSet.size,
          antennas: Array.from(antSet).sort((a, b2) => a - b2),
          serialnos: Array.from(serialSet),
          records: normalized,
        });
      }

      const count = typeof rfidRes.json.count === 'number' ? rfidRes.json.count : batches.length;
      const maxRetained =
        typeof rfidRes.json.max_records_retained === 'number' ? rfidRes.json.max_records_retained : 150;

      this.state.rfidHistory = {
        count,
        maxRecordsRetained: maxRetained,
        totalFrames,
        uniqueEpcs: Array.from(uniqueEpcSet),
        batches,
      };
      this.updateEndpoint('rfid_history', {
        url: cfg.rfidHistoryUrl,
        ok: true,
        httpStatus: rfidRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: rfidRes.latencyMs,
        receivedAt: batches[0]?.receivedAt ?? nowIso,
        recordCount: batches.length,
        error: null,
      });
    } else {
      this.updateEndpoint('rfid_history', {
        url: cfg.rfidHistoryUrl,
        ok: false,
        httpStatus: rfidRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: rfidRes.latencyMs,
        error: rfidRes.error ?? 'Failed to fetch RFID history',
      });
    }

    const bleHistoryBeacons: LiveBleBeaconRecord[] = [];
    if (bleRes.ok && bleRes.json) {
      const rawBatches = Array.isArray(bleRes.json.data)
        ? (bleRes.json.data as Array<Record<string, unknown>>)
        : [];
      const uniqueDmacSet = new Set<string>();
      const batches: LiveBleHistoryBatch[] = [];
      let totalObjects = 0;

      for (let bIdx = 0; bIdx < rawBatches.length; bIdx++) {
        const b = rawBatches[bIdx];
        const recAt = typeof b.received_at === 'string' ? b.received_at : nowIso;
        const inner = (b.data as Record<string, unknown> | undefined) ?? {};
        const gmac = typeof inner.gmac === 'string' ? inner.gmac : 'UNKNOWN';
        const objs = Array.isArray(inner.obj) ? (inner.obj as RawBleObj[]) : [];

        const dmacSet = new Set<string>();
        let ksensorCount = 0;
        let type8Count = 0;
        let ibeaconCount = 0;
        let eddystoneCount = 0;

        for (const o of objs) {
          const parsed = normalizeBleObject(o, gmac, recAt);
          if (!parsed) continue;
          dmacSet.add(parsed.dmac);
          uniqueDmacSet.add(parsed.dmac);
          if (parsed.frameKind === 'KSENSOR_IMU') ksensorCount++;
          else if (parsed.frameKind === 'TYPE8_ENV') type8Count++;
          else if (parsed.frameKind === 'IBEACON') ibeaconCount++;
          else if (parsed.frameKind === 'EDDYSTONE_UID') eddystoneCount++;

          // Keep latest 10 batches' beacons for seed/fallback hydration
          if (bIdx < 10) {
            bleHistoryBeacons.push(parsed);
          }
        }

        totalObjects += objs.length;
        batches.push({
          receivedAt: recAt,
          gmac,
          totalObjects: objs.length,
          uniqueDmacs: dmacSet.size,
          ksensorCount,
          type8Count,
          ibeaconCount,
          eddystoneCount,
        });
      }

      const count = typeof bleRes.json.count === 'number' ? bleRes.json.count : batches.length;
      const maxRetained =
        typeof bleRes.json.max_records_retained === 'number' ? bleRes.json.max_records_retained : 150;

      this.state.bleHistory = {
        count,
        maxRecordsRetained: maxRetained,
        totalObjects,
        uniqueDmacs: Array.from(uniqueDmacSet),
        batches,
      };
      this.updateEndpoint('ble_history', {
        url: cfg.bleHistoryUrl,
        ok: true,
        httpStatus: bleRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: bleRes.latencyMs,
        receivedAt: batches[0]?.receivedAt ?? nowIso,
        recordCount: batches.length,
        error: null,
      });
    } else {
      this.updateEndpoint('ble_history', {
        url: cfg.bleHistoryUrl,
        ok: false,
        httpStatus: bleRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: bleRes.latencyMs,
        error: bleRes.error ?? 'Failed to fetch BLE history',
      });
    }

    this.state.lastSyncAt = nowIso;
    return {
      rfidOk: rfidRes.ok,
      bleOk: bleRes.ok,
      rfidHistoryRecords,
      bleHistoryBeacons,
    };
  }

  async fetchAll(cfg: GatewayApisConfig) {
    const [latest, history] = await Promise.all([this.fetchLatest(cfg), this.fetchHistory(cfg)]);
    return { latest, history };
  }
}

export const apertureGatewayClient = new ApertureGatewayClient();
