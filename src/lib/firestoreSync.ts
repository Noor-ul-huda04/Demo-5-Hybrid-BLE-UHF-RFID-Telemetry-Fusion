import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  BleBeaconState,
  DashboardSnapshot,
  FusionPrediction,
  RfidObservation,
  ToteRecord,
} from '../types/telemetry.ts';
import { db, handleFirestoreError, OperationType } from './firebase.ts';

export interface CloudSyncCounts {
  totes: number;
  bleReadings: number;
  rfidSnapshots: number;
  telemetryEvents: number;
}

export interface PersistedCloudSettings {
  warehouseName: string;
  operatingMode: DashboardSnapshot['operatingMode'];
  confidenceAcceptThreshold: number;
  confidenceRejectThreshold: number;
  shockThresholdG: number;
  tempDeviationThresholdC: number;
  bleStaleThresholdSec: number;
  rfNoiseFloorDbm: number;
  rfidLatestUrl: string;
  rfidHistoryUrl: string;
  bleLatestUrl: string;
  bleHistoryUrl: string;
}

export interface PersistedCloudTote {
  toteId: string;
  componentName: string;
  epc: string;
  bleDeviceId: string;
  barcodeQr: string;
  currentLocation: ToteRecord['currentLocation'];
}

export function sanitizeFirestoreId(raw: string, maxLen = 120): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const sliced = cleaned.slice(0, maxLen);
  return sliced.length > 0 ? sliced : 'record';
}

function clipStr(raw: string | null | undefined, maxLen: number, fallback = 'N/A'): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback.slice(0, maxLen);
  return trimmed.slice(0, maxLen);
}

function clampNum(value: number | null | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

const syncedSignatures = new Map<string, string>();
const knownExistingDocs = new Set<string>();

export function clearSyncCache(): void {
  syncedSignatures.clear();
  knownExistingDocs.clear();
}

export async function ensureOperatorProfile(user: User, warehouseName: string): Promise<void> {
  const userPath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/info`;
  const userRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');

  const safeName = clipStr(user.displayName || user.email?.split('@')[0], 100, 'Operator');
  const safeWarehouse = clipStr(warehouseName, 80, 'Warehouse A');
  const safeEmail = clipStr(user.email, 254, 'operator@example.com');

  try {
    const existingProfile = await getDoc(userRef);
    if (!existingProfile.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName: safeName,
        role: 'OPERATOR',
        warehouseName: safeWarehouse,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName: safeName,
        warehouseName: safeWarehouse,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  try {
    const existingPrivate = await getDoc(privateRef);
    if (!existingPrivate.exists()) {
      await setDoc(privateRef, {
        uid: user.uid,
        email: safeEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        email: safeEmail,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

export async function loadWarehouseSettingsFromFirestore(
  user: User
): Promise<PersistedCloudSettings | null> {
  const path = `warehouseSettings/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'warehouseSettings', user.uid));
    if (!snap.exists()) return null;
    knownExistingDocs.add(path);
    const data = snap.data() as Partial<PersistedCloudSettings>;
    if (!data.warehouseName || !data.operatingMode) return null;
    return {
      warehouseName: data.warehouseName,
      operatingMode: data.operatingMode,
      confidenceAcceptThreshold: Number(data.confidenceAcceptThreshold ?? 0.72),
      confidenceRejectThreshold: Number(data.confidenceRejectThreshold ?? 0.35),
      shockThresholdG: Number(data.shockThresholdG ?? 2.5),
      tempDeviationThresholdC: Number(data.tempDeviationThresholdC ?? 6),
      bleStaleThresholdSec: Number(data.bleStaleThresholdSec ?? 6),
      rfNoiseFloorDbm: Number(data.rfNoiseFloorDbm ?? -82),
      rfidLatestUrl: String(data.rfidLatestUrl ?? ''),
      rfidHistoryUrl: String(data.rfidHistoryUrl ?? ''),
      bleLatestUrl: String(data.bleLatestUrl ?? ''),
      bleHistoryUrl: String(data.bleHistoryUrl ?? ''),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function syncWarehouseSettingsToFirestore(
  user: User,
  warehouseName: string,
  snapshot: DashboardSnapshot
): Promise<void> {
  const path = `warehouseSettings/${user.uid}`;
  const sys = snapshot.hardwareConfig.systemSettings;
  const apis = snapshot.hardwareConfig.gatewayApis;

  const mutablePayload = {
    warehouseName: clipStr(warehouseName, 80, 'Warehouse A'),
    operatingMode: snapshot.operatingMode,
    confidenceAcceptThreshold: clampNum(sys.confidenceAcceptThreshold, 0.45, 0.99, 0.72),
    confidenceRejectThreshold: clampNum(sys.confidenceRejectThreshold, 0.05, 0.65, 0.35),
    shockThresholdG: clampNum(sys.shockThresholdG, 1.1, 20, 2.5),
    tempDeviationThresholdC: clampNum(sys.tempDeviationThresholdC, 1, 40, 6),
    bleStaleThresholdSec: clampNum(sys.bleStaleThresholdSec, 2, 120, 6),
    rfNoiseFloorDbm: clampNum(sys.rfNoiseFloorDbm, -110, -30, -82),
    rfidLatestUrl: clipStr(apis.rfidLatestUrl, 256, 'https://gateway.apertureventurestudio.com/api/v1/gateway/uhfrfid/telemetry/latest'),
    rfidHistoryUrl: clipStr(apis.rfidHistoryUrl, 256, 'https://gateway.apertureventurestudio.com/api/v1/gateway/uhfrfid/telemetry/history'),
    bleLatestUrl: clipStr(apis.bleLatestUrl, 256, 'https://gateway.apertureventurestudio.com/api/v1/gateway/ble/telemetry/latest'),
    bleHistoryUrl: clipStr(apis.bleHistoryUrl, 256, 'https://gateway.apertureventurestudio.com/api/v1/gateway/ble/telemetry/history'),
  };

  const signature = JSON.stringify(mutablePayload);
  if (syncedSignatures.get(path) === signature) return;

  try {
    const ref = doc(db, 'warehouseSettings', user.uid);
    const exists = knownExistingDocs.has(path) || (await getDoc(ref)).exists();
    if (!exists) {
      await setDoc(ref, {
        ownerId: user.uid,
        ...mutablePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...mutablePayload,
        updatedAt: serverTimestamp(),
      });
    }
    knownExistingDocs.add(path);
    syncedSignatures.set(path, signature);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadTotesFromFirestore(user: User): Promise<PersistedCloudTote[]> {
  const path = 'totes';
  try {
    const q = query(collection(db, 'totes'), where('ownerId', '==', user.uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      knownExistingDocs.add(`totes/${d.id}`);
      const data = d.data() as PersistedCloudTote;
      return {
        toteId: data.toteId,
        componentName: data.componentName,
        epc: data.epc,
        bleDeviceId: data.bleDeviceId,
        barcodeQr: data.barcodeQr,
        currentLocation: data.currentLocation,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function syncTotesToFirestore(user: User, totes: ToteRecord[]): Promise<void> {
  const subset = totes.slice(0, 15);
  for (const t of subset) {
    const safeToteId = sanitizeFirestoreId(t.toteId, 64);
    const docId = sanitizeFirestoreId(`${user.uid}__${safeToteId}`, 128);
    const path = `totes/${docId}`;

    const mutableTelemetry = {
      componentName: clipStr(t.componentName, 140, safeToteId),
      bleDeviceId: clipStr(t.bleDeviceId, 64, `BLE-${safeToteId}`),
      barcodeQr: clipStr(t.barcodeQr, 96, `QR-${safeToteId}`),
      currentLocation: t.currentLocation,
      zoneRole: t.zoneRole,
      handlingStatus: t.handlingStatus,
      sourceMode: t.sourceMode,
      crossingCount: clampNum(t.crossingCount, 0, 1_000_000, 0),
      strayReadCount: clampNum(t.strayReadCount, 0, 1_000_000, 0),
      reliabilityScore: clampNum(t.reliabilityScore, 0, 1, 0.9),
    };

    const sig = `${t.epc}|${t.inspectionStatus}|${JSON.stringify(mutableTelemetry)}`;
    if (syncedSignatures.get(path) === sig) continue;

    try {
      const ref = doc(db, 'totes', docId);
      await setDoc(
        ref,
        {
          ownerId: user.uid,
          toteId: safeToteId,
          epc: clipStr(t.epc, 96, safeToteId),
          inspectionStatus: t.inspectionStatus,
          ...mutableTelemetry,
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true }
      );
      knownExistingDocs.add(path);
      syncedSignatures.set(path, sig);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('Quota exceeded') || msg.includes('resource-exhausted')) {
        console.warn('Firestore quota exceeded. Skipping cloud sync.');
      } else {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  }
}

export async function syncBleReadingsToFirestore(
  user: User,
  beacons: BleBeaconState[]
): Promise<void> {
  const subset = beacons
    .filter((b) => b.connectionStatus === 'CONNECTED' || b.lastPacketAt !== null)
    .slice(0, 12);

  for (const b of subset) {
    const safeBleId = sanitizeFirestoreId(b.bleDeviceId, 64);
    const docId = sanitizeFirestoreId(`${user.uid}__${safeBleId}`, 128);
    const path = `bleReadings/${docId}`;

    const mutableFields = {
      toteId: clipStr(b.toteId, 64, safeBleId),
      epc: clipStr(b.epc, 96, 'UNPAIRED'),
      gatewayId: clipStr(b.gatewayId, 64, 'GW-BLE-01'),
      frameLabel: b.hasImu === false ? 'Type 8 Sensor / Info' : 'KSensor IMU Frame',
      rssiDbm: b.rssiDbm !== null ? clampNum(b.rssiDbm, -150, 30, -70) : null,
      motionEnergy: clampNum(b.motionEnergy, 0, 100, 0),
      shockPeakG: clampNum(b.shockPeakG, 0, 100, 0),
      externalTempC: b.externalTempC !== null ? clampNum(b.externalTempC, -90, 200, 22) : null,
      connectionStatus: b.connectionStatus,
      sourceMode: b.sourceMode,
      packetTime: clipStr(b.lastPacketAt, 64, new Date().toISOString()),
    };

    const sig = JSON.stringify(mutableFields);
    if (syncedSignatures.get(path) === sig) continue;

    try {
      const ref = doc(db, 'bleReadings', docId);
      await setDoc(
        ref,
        {
          ownerId: user.uid,
          bleDeviceId: clipStr(b.bleDeviceId, 64, safeBleId),
          ...mutableFields,
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true }
      );
      knownExistingDocs.add(path);
      syncedSignatures.set(path, sig);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('Quota exceeded') || msg.includes('resource-exhausted')) {
        console.warn('Firestore quota exceeded. Skipping BLE sync.');
      } else {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  }
}

export async function syncRfidSnapshotsToFirestore(
  user: User,
  observations: RfidObservation[]
): Promise<void> {
  const subset = observations.slice(0, 10);
  for (const r of subset) {
    const safeEpc = sanitizeFirestoreId(r.epc, 64);
    const safeAnt = sanitizeFirestoreId(r.antennaId, 16);
    const docId = sanitizeFirestoreId(`${user.uid}__${safeEpc}_${safeAnt}`, 128);
    const path = `rfidSnapshots/${docId}`;

    const mutableFields = {
      toteId: clipStr(r.toteId, 64, safeEpc),
      readerId: clipStr(r.readerId, 64, 'RDR-PORTAL-01'),
      antennaId: r.antennaId,
      rssiDbm: clampNum(r.rssiDbm, -150, 30, -60),
      readCount: clampNum(r.readCount, 0, 1_000_000, 1),
      classification: r.classification,
      sourceMode: r.sourceMode,
      observedAt: clipStr(r.timestamp, 64, new Date().toISOString()),
    };

    const sig = `${r.epc}|${JSON.stringify(mutableFields)}`;
    if (syncedSignatures.get(path) === sig) continue;

    try {
      const ref = doc(db, 'rfidSnapshots', docId);
      await setDoc(
        ref,
        {
          ownerId: user.uid,
          epc: clipStr(r.epc, 96, safeEpc),
          ...mutableFields,
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true }
      );
      knownExistingDocs.add(path);
      syncedSignatures.set(path, sig);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('Quota exceeded') || msg.includes('resource-exhausted')) {
        console.warn('Firestore quota exceeded. Skipping RFID sync.');
      } else {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  }
}

export async function syncEventsToFirestore(
  user: User,
  predictions: FusionPrediction[]
): Promise<void> {
  const subset = predictions.slice(0, 10);
  for (const p of subset) {
    const safeEventId = sanitizeFirestoreId(p.id, 64);
    const docId = sanitizeFirestoreId(`${user.uid}__${safeEventId}`, 128);
    const path = `telemetryEvents/${docId}`;
    if (syncedSignatures.has(path)) continue;

    try {
      const ref = doc(db, 'telemetryEvents', docId);
      await setDoc(
        ref,
        {
          ownerId: user.uid,
          eventId: safeEventId,
          toteId: clipStr(p.toteId, 64, 'Tote'),
          epc: clipStr(p.epc, 96, 'UNKNOWN'),
          bleDeviceId: clipStr(p.bleDeviceId, 64, 'UNPAIRED'),
          predictedClass: p.predictedClass,
          calibratedConfidence: clampNum(p.calibratedConfidence, 0, 1, 0.5),
          disposition: p.disposition,
          direction: p.direction,
          readCount: clampNum(p.features.readCount, 0, 1_000_000, 1),
          motionEnergy: p.features.bleMotionEnergy !== null ? clampNum(p.features.bleMotionEnergy, 0, 100, 0) : null,
          rssiDbm: p.features.rssiMeanDbm !== null ? clampNum(p.features.rssiMeanDbm, -150, 30, -65) : null,
          sourceMode: p.sourceMode,
          eventTimestamp: clipStr(p.timestamp, 64, new Date().toISOString()),
          status: 'RECORDED',
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true }
      );
      knownExistingDocs.add(path);
      syncedSignatures.set(path, '1');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('Quota exceeded') || msg.includes('resource-exhausted')) {
        console.warn('Firestore quota exceeded. Skipping Event sync.');
      } else {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  }
}

export function subscribeCloudSummary(
  user: User,
  onCounts: (counts: CloudSyncCounts) => void
): Unsubscribe {
  const counts: CloudSyncCounts = {
    totes: 0,
    bleReadings: 0,
    rfidSnapshots: 0,
    telemetryEvents: 0,
  };

  const emit = () => onCounts({ ...counts });

  const unsubTotes = onSnapshot(
    query(collection(db, 'totes'), where('ownerId', '==', user.uid)),
    (snap) => {
      snap.docs.forEach((d) => knownExistingDocs.add(`totes/${d.id}`));
      counts.totes = snap.size;
      emit();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'totes');
    }
  );

  const unsubBle = onSnapshot(
    query(collection(db, 'bleReadings'), where('ownerId', '==', user.uid)),
    (snap) => {
      snap.docs.forEach((d) => knownExistingDocs.add(`bleReadings/${d.id}`));
      counts.bleReadings = snap.size;
      emit();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'bleReadings');
    }
  );

  const unsubRfid = onSnapshot(
    query(collection(db, 'rfidSnapshots'), where('ownerId', '==', user.uid)),
    (snap) => {
      snap.docs.forEach((d) => knownExistingDocs.add(`rfidSnapshots/${d.id}`));
      counts.rfidSnapshots = snap.size;
      emit();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'rfidSnapshots');
    }
  );

  const unsubEvents = onSnapshot(
    query(collection(db, 'telemetryEvents'), where('ownerId', '==', user.uid)),
    (snap) => {
      snap.docs.forEach((d) => knownExistingDocs.add(`telemetryEvents/${d.id}`));
      counts.telemetryEvents = snap.size;
      emit();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'telemetryEvents');
    }
  );

  return () => {
    unsubTotes();
    unsubBle();
    unsubRfid();
    unsubEvents();
  };
}
