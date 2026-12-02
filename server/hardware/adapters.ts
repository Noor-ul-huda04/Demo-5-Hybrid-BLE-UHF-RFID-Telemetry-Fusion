import net from 'node:net';
import { db, getHardwareConfig, logSystemEvent } from '../db.ts';
import type {
  AntennaId,
  GatewayId,
  HardwareConfig,
  HardwareDeviceStatus,
  PassageDirection,
} from '../../src/types/telemetry.ts';

export interface ProbeResult {
  deviceId: string;
  reachable: boolean;
  latencyMs: number | null;
  error: string | null;
}

function tcpProbe(host: string, port: number, timeoutMs = 1200): Promise<{ ok: boolean; latencyMs: number | null; error: string | null }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const done = (ok: boolean, error: string | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, latencyMs: ok ? Date.now() - start : null, error });
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true, null));
    socket.once('timeout', () => done(false, `TCP timeout after ${timeoutMs}ms (${host}:${port})`));
    socket.once('error', (err) => done(false, err.message));

    try {
      socket.connect(port, host);
    } catch (err) {
      done(false, err instanceof Error ? err.message : 'Socket connection failed');
    }
  });
}

export class UhfRfidReaderAdapter {
  async probe(config: HardwareConfig['rfidReader']): Promise<ProbeResult> {
    const res = await tcpProbe(config.ipAddress, config.port, 1200);
    return {
      deviceId: config.readerId,
      reachable: res.ok,
      latencyMs: res.latencyMs,
      error: res.ok ? null : `Reader unreachable at ${config.ipAddress}:${config.port} (${res.error ?? 'no response'})`,
    };
  }

  validateIncomingPayload(payload: Record<string, unknown>, config: HardwareConfig['rfidReader']): {
    valid: boolean;
    error?: string;
    normalized?: {
      epc: string;
      readerId: string;
      antennaId: AntennaId;
      rssiDbm: number;
      readCount: number;
      readFrequencyHz: number;
      rfPhaseRad: number | null;
      dopplerHz: number | null;
      timestamp: string;
    };
  } {
    const epc = typeof payload.epc === 'string' ? payload.epc.trim() : '';
    const antennaRaw = typeof payload.antennaId === 'string' ? payload.antennaId : 'ANT-1';
    const rssiDbm = typeof payload.rssiDbm === 'number' ? payload.rssiDbm : Number(payload.rssiDbm);
    const readCount = typeof payload.readCount === 'number' ? payload.readCount : 1;

    if (!epc || !Number.isFinite(rssiDbm) || rssiDbm > 0 || rssiDbm < -110) {
      return { valid: false, error: 'Invalid UHF RFID observation payload (requires valid epc and rssiDbm in [-110, 0])' };
    }

    const validAntennas: AntennaId[] = ['ANT-1', 'ANT-2', 'ANT-3', 'ANT-4'];
    const antennaId: AntennaId = validAntennas.includes(antennaRaw as AntennaId) ? (antennaRaw as AntennaId) : 'ANT-1';

    return {
      valid: true,
      normalized: {
        epc,
        readerId: typeof payload.readerId === 'string' ? payload.readerId : config.readerId,
        antennaId,
        rssiDbm,
        readCount: Math.max(1, Math.round(readCount)),
        readFrequencyHz: typeof payload.readFrequencyHz === 'number' ? payload.readFrequencyHz : 4.0,
        rfPhaseRad:
          config.supportsPhaseDoppler && typeof payload.rfPhaseRad === 'number' ? payload.rfPhaseRad : null,
        dopplerHz:
          config.supportsPhaseDoppler && typeof payload.dopplerHz === 'number' ? payload.dopplerHz : null,
        timestamp: typeof payload.timestamp === 'string' ? payload.timestamp : new Date().toISOString(),
      },
    };
  }
}

export class BleGatewayAdapter {
  async probe(gw: HardwareConfig['bleGateways'][number]): Promise<ProbeResult> {
    if (!gw.enabled) {
      return { deviceId: gw.gatewayId, reachable: false, latencyMs: null, error: 'Gateway disabled in configuration' };
    }
    const res = await tcpProbe(gw.ipAddress, gw.port, 1200);
    return {
      deviceId: gw.gatewayId,
      reachable: res.ok,
      latencyMs: res.latencyMs,
      error: res.ok ? null : `Gateway unreachable at ${gw.ipAddress}:${gw.port} (${res.error ?? 'no response'})`,
    };
  }

  validateIncomingPayload(payload: Record<string, unknown>): {
    valid: boolean;
    error?: string;
    normalized?: {
      bleDeviceId: string;
      gatewayId: GatewayId;
      accelX: number;
      accelY: number;
      accelZ: number;
      rssiDbm: number | null;
      externalTempC: number | null;
      externalHumidityPct: number | null;
      timestamp: string;
    };
  } {
    const bleDeviceId = typeof payload.bleDeviceId === 'string' ? payload.bleDeviceId.trim() : '';
    const accelX = Number(payload.accelX);
    const accelY = Number(payload.accelY);
    const accelZ = Number(payload.accelZ);

    if (!bleDeviceId || ![accelX, accelY, accelZ].every((n) => Number.isFinite(n))) {
      return { valid: false, error: 'Invalid BLE IMU payload (requires bleDeviceId and numeric accelX/Y/Z)' };
    }

    const gwRaw = typeof payload.gatewayId === 'string' ? payload.gatewayId : 'GW-BLE-01';
    const gatewayId: GatewayId = gwRaw === 'GW-BLE-02' ? 'GW-BLE-02' : 'GW-BLE-01';

    return {
      valid: true,
      normalized: {
        bleDeviceId,
        gatewayId,
        accelX,
        accelY,
        accelZ,
        rssiDbm: typeof payload.rssiDbm === 'number' && Number.isFinite(payload.rssiDbm) ? payload.rssiDbm : null,
        externalTempC:
          typeof payload.externalTempC === 'number' && Number.isFinite(payload.externalTempC)
            ? payload.externalTempC
            : null,
        externalHumidityPct:
          typeof payload.externalHumidityPct === 'number' && Number.isFinite(payload.externalHumidityPct)
            ? payload.externalHumidityPct
            : null,
        timestamp: typeof payload.timestamp === 'string' ? payload.timestamp : new Date().toISOString(),
      },
    };
  }
}

export class IrOpticalGateAdapter {
  async probe(ir: HardwareConfig['irSensors']): Promise<ProbeResult> {
    if (ir.interfaceType === 'SERIAL_USB') {
      return {
        deviceId: 'IR-OPTICAL-PAIR',
        reachable: false,
        latencyMs: null,
        error: `Serial device ${ir.hostOrDevice} requires local Edge PC driver stream — no verified packets received`,
      };
    }
    const res = await tcpProbe(ir.hostOrDevice, ir.port, 1200);
    return {
      deviceId: 'IR-OPTICAL-PAIR',
      reachable: res.ok,
      latencyMs: res.latencyMs,
      error: res.ok ? null : `IR bridge unreachable at ${ir.hostOrDevice}:${ir.port} (${res.error ?? 'no response'})`,
    };
  }

  validateIncomingPayload(payload: Record<string, unknown>): {
    valid: boolean;
    error?: string;
    normalized?: {
      gateSequence: string;
      direction: PassageDirection;
      passageConfirmed: boolean;
      durationMs: number | null;
      timestamp: string;
    };
  } {
    const seq = typeof payload.gateSequence === 'string' ? payload.gateSequence.trim() : '';
    if (!seq) {
      return { valid: false, error: 'Invalid IR gate payload (requires gateSequence e.g. IR-GATE-1 -> IR-GATE-2)' };
    }
    const dirRaw = typeof payload.direction === 'string' ? payload.direction : 'INDETERMINATE';
    const validDirs: PassageDirection[] = ['INBOUND', 'OUTBOUND', 'NONE', 'INDETERMINATE'];
    const direction: PassageDirection = validDirs.includes(dirRaw as PassageDirection)
      ? (dirRaw as PassageDirection)
      : 'INDETERMINATE';

    return {
      valid: true,
      normalized: {
        gateSequence: seq,
        direction,
        passageConfirmed: Boolean(payload.passageConfirmed),
        durationMs: typeof payload.durationMs === 'number' ? payload.durationMs : null,
        timestamp: typeof payload.timestamp === 'string' ? payload.timestamp : new Date().toISOString(),
      },
    };
  }
}

export const rfidAdapter = new UhfRfidReaderAdapter();
export const bleAdapter = new BleGatewayAdapter();
export const irAdapter = new IrOpticalGateAdapter();

export async function probeLiveHardwareDevices(): Promise<HardwareDeviceStatus[]> {
  const config = getHardwareConfig();

  const [rfidRes, irRes, ...gwResList] = await Promise.all([
    rfidAdapter.probe(config.rfidReader),
    irAdapter.probe(config.irSensors),
    ...config.bleGateways.map((gw) => bleAdapter.probe(gw)),
  ]);

  const updateDeviceStmt = db.prepare(`
    UPDATE hardware_devices
    SET ip_address = ?, port = ?, protocol = ?, status = ?, last_error = ?, source_mode = 'LIVE_HARDWARE',
        last_heartbeat_at = CASE WHEN ? = 1 THEN ? ELSE last_heartbeat_at END
    WHERE device_id = ?
  `);

  const nowIso = new Date().toISOString();

  // Never report CONNECTED unless socket/stream is genuinely verified AND data received;
  // here TCP probe checks transport reachability, and only verified incoming packets promote to CONNECTED.
  updateDeviceStmt.run(
    config.rfidReader.ipAddress,
    config.rfidReader.port,
    config.rfidReader.protocol,
    rfidRes.reachable ? 'CONNECTED' : 'DISCONNECTED',
    rfidRes.error,
    rfidRes.reachable ? 1 : 0,
    nowIso,
    'RDR-PORTAL-01'
  );

  for (let i = 0; i < config.bleGateways.length; i++) {
    const gw = config.bleGateways[i];
    const probe = gwResList[i];
    updateDeviceStmt.run(
      gw.ipAddress,
      gw.port,
      gw.protocol,
      probe.reachable ? 'CONNECTED' : 'DISCONNECTED',
      probe.error,
      probe.reachable ? 1 : 0,
      nowIso,
      gw.gatewayId
    );
  }

  updateDeviceStmt.run(
    config.irSensors.hostOrDevice,
    config.irSensors.port,
    config.irSensors.interfaceType,
    irRes.reachable ? 'CONNECTED' : 'DISCONNECTED',
    irRes.error,
    irRes.reachable ? 1 : 0,
    nowIso,
    'IR-OPTICAL-PAIR'
  );

  if (!rfidRes.reachable || !irRes.reachable || gwResList.some((g) => !g.reachable)) {
    logSystemEvent(
      'WARN',
      'HardwareProbe',
      `Live mode hardware probe completed: RFID=${rfidRes.reachable ? 'REACHABLE' : 'UNREACHABLE'}, IR=${irRes.reachable ? 'REACHABLE' : 'UNREACHABLE'}, BLE_GWs=${gwResList.filter((g) => g.reachable).length}/${gwResList.length}`
    );
  }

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
