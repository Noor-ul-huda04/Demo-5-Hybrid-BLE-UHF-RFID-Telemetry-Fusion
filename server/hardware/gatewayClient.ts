import type {
  AntennaId,
  GatewayApisConfig,
  GatewayEndpointStatus,
  GatewayServiceStatus,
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
  humidity?: number;
  x0?: number;
  y0?: number;
  z0?: number;
  alarm?: number;
  advCnt?: number;
  secCnt?: number;
  uuid?: string;
  majorID?: number;
  minorID?: number;
  refpower?: number;
  nid?: string;
  sid?: string;
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function computeAccelMetrics(rawX: number, rawY: number, rawZ: number): {
  accelX: number;
  accelY: number;
  accelZ: number;
  magG: number;
  motionEnergy: number;
} {
  const accelX = Number((rawX / 1000).toFixed(3));
  const accelY = Number((rawY / 1000).toFixed(3));
  const accelZ = Number((rawZ / 1000).toFixed(3));
  const mag = Math.sqrt(accelX ** 2 + accelY ** 2 + accelZ ** 2);
  return {
    accelX,
    accelY,
    accelZ,
    magG: Number(mag.toFixed(3)),
    motionEnergy: Number(Math.abs(mag - 1.0).toFixed(3)),
  };
}

function mapAntToId(ant: number | null): AntennaId | null {
  if (ant === 2) return 'ANT-2';
  if (ant === 3) return 'ANT-3';
  if (ant === 4) return 'ANT-4';
  return ant === 1 ? 'ANT-1' : null;
}

function normalizeRfidRssi(raw: number | null): number | null {
  if (raw === null || !Number.isFinite(raw)) return null;
  // Reader reports positive attenuation magnitude (e.g., 67 => -67 dBm)
  return raw > 0 ? -Math.abs(raw) : raw;
}

/**
 * Normalizes API timestamps to UTC ISO-8601.
 * When a reader omits timezone offset (e.g., "2026-12-03 08:30:07.311" in EST while received_at is "2026-12-03T13:30:08+00:00"),
 * aligns integer-hour timezone shift against referenceReceivedAtIso without altering sub-hour precision.
 */
export function normalizeApiTimestamp(rawTs: unknown, referenceReceivedAtIso: string): {
  iso: string;
  raw: string;
} {
  const refMs = Date.parse(referenceReceivedAtIso);
  if (typeof rawTs !== 'string' || !rawTs.trim()) {
    return { iso: '', raw: '' };
  }
  const raw = rawTs.trim();
  const hasExplicitTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  if (hasExplicitTz) {
    const parsed = Date.parse(raw);
    return {
      iso: Number.isFinite(parsed) ? new Date(parsed).toISOString() : '',
      raw,
    };
  }

  const normalizedNaive = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const parsedAsUtc = Date.parse(`${normalizedNaive}Z`);
  if (!Number.isFinite(parsedAsUtc)) {
    return { iso: '', raw };
  }

  if (Number.isFinite(refMs)) {
    const diffHours = (refMs - parsedAsUtc) / 3_600_000;
    const roundedHours = Math.round(diffHours);
    if (Math.abs(roundedHours) >= 1 && Math.abs(roundedHours) <= 14 && Math.abs(diffHours - roundedHours) < 0.35) {
      return {
        iso: new Date(parsedAsUtc + roundedHours * 3_600_000).toISOString(),
        raw,
      };
    }
  }

  return {
    iso: new Date(parsedAsUtc).toISOString(),
    raw,
  };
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
    const accel = computeAccelMetrics(readI16(pos), readI16(pos + 4), readI16(pos + 8));
    accelX = accel.accelX;
    accelY = accel.accelY;
    accelZ = accel.accelZ;
    magG = accel.magG;
    motionEnergy = accel.motionEnergy;
    pos += 12;
  }

  return { vbattMv, tempC, humidityPct, accelX, accelY, accelZ, magG, motionEnergy };
}

function normalizeRfidBatch(items: RawRfidItem[], receivedAt: string): LiveRfidRecord[] {
  const out: LiveRfidRecord[] = [];
  for (const item of items) {
    const epc = typeof item.epc === 'string' ? item.epc.trim().toUpperCase() : '';
    if (!epc) continue;
    const ant = typeof item.ant === 'number' && Number.isInteger(item.ant) && item.ant > 0 ? item.ant : null;
    const rssiRaw = typeof item.rssi === 'number' && Number.isFinite(item.rssi) ? item.rssi : null;
    const count =
      typeof item.count === 'number' && Number.isFinite(item.count) ? Math.max(0, Math.round(item.count)) : null;
    const ts = normalizeApiTimestamp(item.timestamp, receivedAt);
    out.push({
      epc,
      ant,
      antennaId: mapAntToId(ant),
      rssiRaw,
      rssiDbm: normalizeRfidRssi(rssiRaw),
      count,
      customcode: typeof item.customcode === 'string' ? item.customcode : '',
      serialno: typeof item.serialno === 'string' && item.serialno.trim() ? item.serialno.trim() : 'UNKNOWN',
      timestamp: ts.iso,
      rawTimestamp: ts.raw,
      receivedAt,
    });
  }
  return out;
}

function normalizeBleObject(o: RawBleObj, gmac: string, receivedAt: string): LiveBleBeaconRecord | null {
  const dmac = typeof o.dmac === 'string' ? o.dmac.trim().toUpperCase() : '';
  if (!dmac) return null;

  const frameType = typeof o.type === 'number' ? o.type : 32;
  const rssiDbm = typeof o.rssi === 'number' && Number.isFinite(o.rssi) ? o.rssi : null;
  const ts = normalizeApiTimestamp(o.time, receivedAt);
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
      time: ts.iso,
      rawTime: ts.raw,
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

  const x0 = readFiniteNumber(o.x0);
  const y0 = readFiniteNumber(o.y0);
  const z0 = readFiniteNumber(o.z0);
  const hasJsonAccel = x0 !== null && y0 !== null && z0 !== null;
  if (frameType === 1 || hasJsonAccel) {
    const vbattMv = readFiniteNumber(o.vbatt);
    const tempRaw = readFiniteNumber(o.temp);
    const humidityRaw = readFiniteNumber(o.humidity);
    const tempC = tempRaw !== null ? Number(tempRaw.toFixed(2)) : null;
    const humidityPct = humidityRaw !== null ? Number(humidityRaw.toFixed(2)) : null;
    const accel = hasJsonAccel ? computeAccelMetrics(x0, y0, z0) : null;
    return {
      dmac,
      frameType,
      frameKind: 'KSENSOR_IMU',
      frameLabel: accel ? 'KSensor IMU + Env' : 'KSensor Temp/Batt',
      rssiDbm,
      time: ts.iso,
      rawTime: ts.raw,
      receivedAt,
      gmac,
      vbattMv,
      tempC,
      humidityPct,
      accelX: accel?.accelX ?? null,
      accelY: accel?.accelY ?? null,
      accelZ: accel?.accelZ ?? null,
      magG: accel?.magG ?? null,
      motionEnergy: accel?.motionEnergy ?? null,
      uuid: null,
      majorId: null,
      minorId: null,
      refPower: null,
      nid: null,
      sid: null,
      advCnt: readFiniteNumber(o.advCnt),
      secCnt: readFiniteNumber(o.secCnt),
      rawDataHex,
      hasImu: Boolean(accel),
      hasTemp: tempC !== null,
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
      time: ts.iso,
      rawTime: ts.raw,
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
      time: ts.iso,
      rawTime: ts.raw,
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
      time: ts.iso,
      rawTime: ts.raw,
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
    time: ts.iso,
    rawTime: ts.raw,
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
  processingError: string | null;
}> {
  if (!url || !/^https?:\/\//i.test(url.trim())) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      json: null,
      error: 'Invalid or empty gateway URL configured',
      processingError: 'URL must begin with http:// or https://',
    };
  }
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
        error: `HTTP ${res.status} ${res.statusText || 'Error'}`,
        processingError: null,
      };
    }
    let json: Record<string, unknown>;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch (parseErr) {
      return {
        ok: false,
        httpStatus: res.status,
        latencyMs,
        json: null,
        error: 'Invalid JSON response from gateway',
        processingError: parseErr instanceof Error ? parseErr.message : 'JSON parse error',
      };
    }
    if (!json || typeof json !== 'object') {
      return {
        ok: false,
        httpStatus: res.status,
        latencyMs,
        json: null,
        error: 'Unexpected non-object payload from gateway',
        processingError: 'Expected JSON object root',
      };
    }
    const ok = json.success !== false;
    return {
      ok,
      httpStatus: res.status,
      latencyMs,
      json,
      error: ok ? null : typeof json.error === 'string' ? json.error : 'API returned success=false',
      processingError: null,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.message.includes('timeout'));
    return {
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - start,
      json: null,
      error: isTimeout
        ? `Request timeout after ${timeoutMs}ms`
        : err instanceof Error
          ? err.message
          : 'Network fetch error',
      processingError: null,
    };
  }
}

export class ApertureGatewayClient {
  private freshnessWindowMs = DEFAULT_GATEWAY_APIS.historyPollIntervalMs;
  private state: LiveGatewaySnapshot = {
    lastSyncAt: null,
    lastSuccessAt: null,
    rfidServiceStatus: 'DISCONNECTED',
    bleServiceStatus: 'DISCONNECTED',
    liveUnavailable: true,
    endpoints: [
      {
        key: 'rfid_latest',
        label: 'UHF RFID Telemetry Latest',
        category: 'UHF_RFID',
        url: DEFAULT_GATEWAY_APIS.rfidLatestUrl,
        ok: false,
        serviceStatus: 'DISCONNECTED',
        httpStatus: null,
        lastFetchedAt: null,
        lastSuccessAt: null,
        freshnessSec: null,
        latencyMs: null,
        receivedAt: null,
        recordCount: 0,
        error: 'Pending initial fetch',
        processingError: null,
      },
      {
        key: 'rfid_history',
        label: 'UHF RFID Telemetry History',
        category: 'UHF_RFID',
        url: DEFAULT_GATEWAY_APIS.rfidHistoryUrl,
        ok: false,
        serviceStatus: 'DISCONNECTED',
        httpStatus: null,
        lastFetchedAt: null,
        lastSuccessAt: null,
        freshnessSec: null,
        latencyMs: null,
        receivedAt: null,
        recordCount: 0,
        error: 'Pending initial fetch',
        processingError: null,
      },
      {
        key: 'ble_latest',
        label: 'BLE Telemetry Latest',
        category: 'BLE',
        url: DEFAULT_GATEWAY_APIS.bleLatestUrl,
        ok: false,
        serviceStatus: 'DISCONNECTED',
        httpStatus: null,
        lastFetchedAt: null,
        lastSuccessAt: null,
        freshnessSec: null,
        latencyMs: null,
        receivedAt: null,
        recordCount: 0,
        error: 'Pending initial fetch',
        processingError: null,
      },
      {
        key: 'ble_history',
        label: 'BLE Telemetry History',
        category: 'BLE',
        url: DEFAULT_GATEWAY_APIS.bleHistoryUrl,
        ok: false,
        serviceStatus: 'DISCONNECTED',
        httpStatus: null,
        lastFetchedAt: null,
        lastSuccessAt: null,
        freshnessSec: null,
        latencyMs: null,
        receivedAt: null,
        recordCount: 0,
        error: 'Pending initial fetch',
        processingError: null,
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
      staleFromCache: false,
      lastSuccessAt: null,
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
      staleFromCache: false,
      lastSuccessAt: null,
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

  private recomputeServiceHealth(): void {
    const nowMs = Date.now();
    this.state.endpoints = this.state.endpoints.map((ep) => {
      const refIso = ep.receivedAt ?? ep.lastSuccessAt;
      const parsedRef = refIso ? Date.parse(refIso) : NaN;
      const freshnessSec =
        Number.isFinite(parsedRef) ? Math.max(0, Math.round((nowMs - parsedRef) / 1000)) : null;
      return {
        ...ep,
        freshnessSec,
      };
    });

    const latestStatus = (key: 'rfid_latest' | 'ble_latest', timestamps: string[]): GatewayServiceStatus => {
      const endpoint = this.state.endpoints.find((entry) => entry.key === key);
      if (!endpoint?.ok) return endpoint?.serviceStatus ?? 'DISCONNECTED';
      if (timestamps.length === 0) return 'EMPTY';
      const batchAgeMs = nowMs - Date.parse(endpoint.receivedAt ?? '');
      const freshRead = timestamps.some((timestamp) => {
        const ageMs = nowMs - Date.parse(timestamp);
        return ageMs >= 0 && ageMs <= this.freshnessWindowMs;
      });
      return freshRead && batchAgeMs >= 0 && batchAgeMs <= this.freshnessWindowMs ? 'CONNECTED' : 'STALE';
    };
    const rfidStatus = latestStatus('rfid_latest', this.state.rfidLatest.records.map((read) => read.timestamp));
    const bleStatus = latestStatus('ble_latest', this.state.bleLatest.beacons.map((beacon) => beacon.time));
    this.updateEndpoint('rfid_latest', { serviceStatus: rfidStatus });
    this.updateEndpoint('ble_latest', { serviceStatus: bleStatus });
    this.state.rfidServiceStatus = rfidStatus;
    this.state.bleServiceStatus = bleStatus;
    this.state.liveUnavailable = rfidStatus !== 'CONNECTED' && bleStatus !== 'CONNECTED';
  }

  getState(): LiveGatewaySnapshot {
    this.recomputeServiceHealth();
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
    rfidError: string | null;
    bleError: string | null;
  }> {
    this.freshnessWindowMs = cfg.historyPollIntervalMs;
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
      if (!outerData || typeof outerData !== 'object') {
        this.state.rfidLatest = {
          receivedAt: null,
          serialnos: [],
          totalReads: 0,
          uniqueEpcCount: 0,
          records: [],
        };
        this.updateEndpoint('rfid_latest', {
          url: cfg.rfidLatestUrl,
          ok: false,
          serviceStatus: 'UNAVAILABLE',
          httpStatus: rfidRes.httpStatus,
          lastFetchedAt: nowIso,
          latencyMs: rfidRes.latencyMs,
          recordCount: 0,
          error: 'Malformed RFID response payload (missing data envelope)',
          processingError: 'Expected data.data array in UHF RFID latest response',
        });
      } else {
        rfidReceivedAt = typeof outerData.received_at === 'string' ? outerData.received_at : nowIso;
        const rawArr = Array.isArray(outerData.data) ? (outerData.data as RawRfidItem[]) : [];
        rfidRecords = normalizeRfidBatch(rawArr, rfidReceivedAt);

        const serials = Array.from(new Set(rfidRecords.map((r) => r.serialno).filter((s) => s !== 'UNKNOWN')));
        rfidSerialno = serials[0] ?? null;
        const epcs = new Set(rfidRecords.map((r) => r.epc));
        const totalReads = rfidRecords.every((read) => read.count !== null)
          ? rfidRecords.reduce((sum, read) => sum + (read.count ?? 0), 0)
          : null;

        this.state.rfidLatest = {
          receivedAt: rfidReceivedAt,
          serialnos: serials,
          totalReads,
          uniqueEpcCount: epcs.size,
          records: rfidRecords,
        };
        this.state.lastSuccessAt = nowIso;
        this.updateEndpoint('rfid_latest', {
          url: cfg.rfidLatestUrl,
          ok: true,
          serviceStatus: rfidRecords.length > 0 ? 'CONNECTED' : 'EMPTY',
          httpStatus: rfidRes.httpStatus,
          lastFetchedAt: nowIso,
          lastSuccessAt: nowIso,
          latencyMs: rfidRes.latencyMs,
          receivedAt: rfidReceivedAt,
          recordCount: rfidRecords.length,
          error: rfidRecords.length === 0 ? 'API reachable, no active UHF RFID tags in latest window' : null,
          processingError: null,
        });
      }
    } else {
      // Never present stale cached latest records as active live telemetry on failure
      this.state.rfidLatest = {
        receivedAt: null,
        serialnos: [],
        totalReads: 0,
        uniqueEpcCount: 0,
        records: [],
      };
      this.updateEndpoint('rfid_latest', {
        url: cfg.rfidLatestUrl,
        ok: false,
        serviceStatus: 'DISCONNECTED',
        httpStatus: rfidRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: rfidRes.latencyMs,
        receivedAt: null,
        recordCount: 0,
        error: rfidRes.error ?? 'Failed to fetch RFID latest',
        processingError: rfidRes.processingError,
      });
    }

    let bleBeacons: LiveBleBeaconRecord[] = [];
    let bleReceivedAt: string | null = null;
    let bleGmac: string | null = null;

    if (bleRes.ok && bleRes.json) {
      const outerData = bleRes.json.data as Record<string, unknown> | undefined;
      const inner = (outerData?.data as Record<string, unknown> | undefined) ?? null;
      if (!outerData || !inner) {
        this.state.bleLatest = {
          receivedAt: null,
          gmac: null,
          totalObjects: 0,
          uniqueDmacCount: 0,
          ksensorCount: 0,
          type8Count: 0,
          beacons: [],
        };
        this.updateEndpoint('ble_latest', {
          url: cfg.bleLatestUrl,
          ok: false,
          serviceStatus: 'UNAVAILABLE',
          httpStatus: bleRes.httpStatus,
          lastFetchedAt: nowIso,
          latencyMs: bleRes.latencyMs,
          recordCount: 0,
          error: 'Malformed BLE response payload (missing data envelope)',
          processingError: 'Expected data.data.obj array in BLE latest response',
        });
      } else {
        bleReceivedAt = typeof outerData.received_at === 'string' ? outerData.received_at : nowIso;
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
        this.state.lastSuccessAt = nowIso;
        this.updateEndpoint('ble_latest', {
          url: cfg.bleLatestUrl,
          ok: true,
          serviceStatus: bleBeacons.length > 0 ? 'CONNECTED' : 'EMPTY',
          httpStatus: bleRes.httpStatus,
          lastFetchedAt: nowIso,
          lastSuccessAt: nowIso,
          latencyMs: bleRes.latencyMs,
          receivedAt: bleReceivedAt,
          recordCount: bleBeacons.length,
          error: bleBeacons.length === 0 ? 'API reachable, no BLE advertisements in latest window' : null,
          processingError: null,
        });
      }
    } else {
      // Never present stale cached latest records as active live telemetry on failure
      this.state.bleLatest = {
        receivedAt: null,
        gmac: null,
        totalObjects: 0,
        uniqueDmacCount: 0,
        ksensorCount: 0,
        type8Count: 0,
        beacons: [],
      };
      this.updateEndpoint('ble_latest', {
        url: cfg.bleLatestUrl,
        ok: false,
        serviceStatus: 'DISCONNECTED',
        httpStatus: bleRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: bleRes.latencyMs,
        receivedAt: null,
        recordCount: 0,
        error: bleRes.error ?? 'Failed to fetch BLE latest',
        processingError: bleRes.processingError,
      });
    }

    this.state.lastSyncAt = nowIso;
    this.recomputeServiceHealth();

    const latestRfidEp = this.state.endpoints.find((e) => e.key === 'rfid_latest');
    const latestBleEp = this.state.endpoints.find((e) => e.key === 'ble_latest');

    return {
      rfidRecords,
      bleBeacons,
      rfidOk: Boolean(latestRfidEp?.ok),
      bleOk: Boolean(latestBleEp?.ok),
      rfidReceivedAt,
      bleReceivedAt,
      rfidSerialno,
      bleGmac,
      rfidError: latestRfidEp?.error ?? null,
      bleError: latestBleEp?.error ?? null,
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
          if (r.ant !== null) antSet.add(r.ant);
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
        staleFromCache: false,
        lastSuccessAt: nowIso,
      };
      this.state.lastSuccessAt = nowIso;
      this.updateEndpoint('rfid_history', {
        url: cfg.rfidHistoryUrl,
        ok: true,
        serviceStatus: batches.length > 0 ? 'CONNECTED' : 'EMPTY',
        httpStatus: rfidRes.httpStatus,
        lastFetchedAt: nowIso,
        lastSuccessAt: nowIso,
        latencyMs: rfidRes.latencyMs,
        receivedAt: batches[0]?.receivedAt ?? nowIso,
        recordCount: batches.length,
        error: batches.length === 0 ? 'API reachable, no historical RFID batches returned' : null,
        processingError: null,
      });
    } else {
      // Preserve previously retrieved historical records, clearly marked as cached/historical
      this.state.rfidHistory = {
        ...this.state.rfidHistory,
        staleFromCache: this.state.rfidHistory.batches.length > 0,
      };
      this.updateEndpoint('rfid_history', {
        url: cfg.rfidHistoryUrl,
        ok: false,
        serviceStatus: 'DISCONNECTED',
        httpStatus: rfidRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: rfidRes.latencyMs,
        error: rfidRes.error ?? 'Failed to fetch RFID history',
        processingError: rfidRes.processingError,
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
        staleFromCache: false,
        lastSuccessAt: nowIso,
      };
      this.state.lastSuccessAt = nowIso;
      this.updateEndpoint('ble_history', {
        url: cfg.bleHistoryUrl,
        ok: true,
        serviceStatus: batches.length > 0 ? 'CONNECTED' : 'EMPTY',
        httpStatus: bleRes.httpStatus,
        lastFetchedAt: nowIso,
        lastSuccessAt: nowIso,
        latencyMs: bleRes.latencyMs,
        receivedAt: batches[0]?.receivedAt ?? nowIso,
        recordCount: batches.length,
        error: batches.length === 0 ? 'API reachable, no historical BLE batches returned' : null,
        processingError: null,
      });
    } else {
      // Preserve previously retrieved historical records, clearly marked as cached/historical
      this.state.bleHistory = {
        ...this.state.bleHistory,
        staleFromCache: this.state.bleHistory.batches.length > 0,
      };
      this.updateEndpoint('ble_history', {
        url: cfg.bleHistoryUrl,
        ok: false,
        serviceStatus: 'DISCONNECTED',
        httpStatus: bleRes.httpStatus,
        lastFetchedAt: nowIso,
        latencyMs: bleRes.latencyMs,
        error: bleRes.error ?? 'Failed to fetch BLE history',
        processingError: bleRes.processingError,
      });
    }

    this.state.lastSyncAt = nowIso;
    this.recomputeServiceHealth();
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
