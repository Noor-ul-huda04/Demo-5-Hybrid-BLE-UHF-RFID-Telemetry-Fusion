import assert from 'node:assert/strict';
import {
  classifyFusionEvent,
  computeConfidenceBand,
  getActiveModelInfo,
} from '../server/ai/gbdtFusionEngine.ts';
import { DEFAULT_HARDWARE_CONFIG, initSchema } from '../server/db.ts';
import { computeWilsonCi, initTrainingSchema } from '../server/ml/trainingDb.ts';
import type { BleBeaconState, IrGateEvent, RfidObservation, ToteRecord } from '../src/types/telemetry.ts';

function makeTote(overrides: Partial<ToteRecord> = {}): ToteRecord {
  return {
    toteId: 'TOTE-TEST-01',
    componentName: 'Avionics Test Unit',
    barcodeQr: 'QR-TEST-01',
    epc: 'E28011606000020500009901',
    bleDeviceId: 'BLE-TEST-01',
    skuSummary: 'Avionics Test Unit · SN-9901',
    criticalityWeight: 0.85,
    zoneRole: 'MOVING_CART',
    currentLocation: 'PORTAL_TRANSIT',
    tagOrientationDeg: 0,
    supportsTempHumidity: true,
    lastVerifiedCrossingAt: null,
    lastDirection: 'NONE',
    crossingCount: 0,
    strayReadCount: 0,
    reliabilityScore: 0.95,
    readQualityRisk: 'LOW',
    anomalyScore: 0,
    inspectionStatus: 'PENDING',
    handlingStatus: 'IN_TRANSIT',
    updatedAt: new Date().toISOString(),
    sourceMode: 'LIVE_HARDWARE',
    ...overrides,
  };
}

function makeBle(overrides: Partial<BleBeaconState> = {}): BleBeaconState {
  return {
    bleDeviceId: 'BLE-TEST-01',
    epc: 'E28011606000020500009901',
    toteId: 'TOTE-TEST-01',
    accelX: 0.42,
    accelY: -0.35,
    accelZ: 1.24,
    motionEnergy: 0.62,
    hasImu: true,
    gatewayId: 'GW-BLE-01',
    rssiDbm: -56,
    lastPacketAt: new Date().toISOString(),
    packetFreshnessSec: 0.2,
    connectionStatus: 'CONNECTED',
    supportsTempHumidity: true,
    externalTempC: 22.1,
    externalHumidityPct: 45,
    tempBaselineC: 22.0,
    tempGradientCPerMin: 0.0,
    shockPeakG: 1.38,
    missingPacketStreak: 0,
    sourceMode: 'LIVE_HARDWARE',
    ...overrides,
  };
}

function makeRfidObs(count: number, rssi: number, ant: 'ANT-1' | 'ANT-3'): RfidObservation {
  return {
    id: `OBS-${ant}`,
    timestamp: new Date().toISOString(),
    epc: 'E28011606000020500009901',
    toteId: 'TOTE-TEST-01',
    readerId: 'RDR-PORTAL-01',
    antennaId: ant,
    rssiDbm: rssi,
    readCount: count,
    readFrequencyHz: 18,
    antennaProgression: `${ant} Sequence`,
    rfPhaseRad: null,
    dopplerHz: null,
    classification: 'UNCERTAIN',
    isSuspectedStray: false,
    sourceMode: 'LIVE_HARDWARE',
  };
}

function makeIr(confirmed: boolean): IrGateEvent {
  return {
    id: 'IR-TEST-1',
    timestamp: new Date().toISOString(),
    gate1TriggeredAt: confirmed ? new Date().toISOString() : null,
    gate2TriggeredAt: confirmed ? new Date().toISOString() : null,
    gateSequence: confirmed ? 'IR-GATE-1 -> IR-GATE-2' : 'NONE',
    direction: confirmed ? 'INBOUND' : 'NONE',
    passageConfirmed: confirmed,
    durationMs: confirmed ? 1400 : null,
    matchedToteIds: ['TOTE-TEST-01'],
    sensorHealth: 'NOMINAL',
    sourceMode: 'LIVE_HARDWARE',
  };
}

function runChecks(): void {
  initSchema();
  initTrainingSchema();

  const activeInfo = getActiveModelInfo();
  const movingTote = makeTote();
  const rackTote = makeTote({ zoneRole: 'STATIONARY_RACK', currentLocation: 'STEEL_RACK_2_5M' });

  const scenarios = [
    {
      name: 'Multimodal crossing wave',
      tote: movingTote,
      bleBeacon: makeBle({ motionEnergy: 0.72 }),
      observations: [makeRfidObs(4, -55, 'ANT-1'), makeRfidObs(5, -53, 'ANT-3')],
      irEvent: makeIr(true),
      irAvailable: true,
      gatewayConnected: true,
    },
    {
      name: 'Stationary rack stray burst',
      tote: rackTote,
      bleBeacon: makeBle({ motionEnergy: 0.01, accelX: 0, accelY: 0, accelZ: 1.0 }),
      observations: [makeRfidObs(2, -68, 'ANT-1')],
      irEvent: null,
      irAvailable: true,
      gatewayConnected: true,
    },
    {
      name: 'Missing BLE telemetry',
      tote: rackTote,
      bleBeacon: undefined,
      observations: [makeRfidObs(3, -63, 'ANT-1')],
      irEvent: null,
      irAvailable: true,
      gatewayConnected: false,
    },
    {
      name: 'Missing IR optical gates',
      tote: movingTote,
      bleBeacon: makeBle({ motionEnergy: 0.55 }),
      observations: [makeRfidObs(5, -56, 'ANT-1'), makeRfidObs(4, -57, 'ANT-3')],
      irEvent: null,
      irAvailable: false,
      gatewayConnected: true,
    },
    {
      name: 'Empty RFID reads',
      tote: movingTote,
      bleBeacon: makeBle({ motionEnergy: 0.1 }),
      observations: [],
      irEvent: null,
      irAvailable: true,
      gatewayConnected: true,
    },
  ];

  for (const s of scenarios) {
    const p1 = classifyFusionEvent({
      ...s,
      config: DEFAULT_HARDWARE_CONFIG,
      groundTruthLabel: 'UNKNOWN',
      sourceMode: 'LIVE_HARDWARE',
    });
    const p2 = classifyFusionEvent({
      ...s,
      config: DEFAULT_HARDWARE_CONFIG,
      groundTruthLabel: 'UNKNOWN',
      sourceMode: 'LIVE_HARDWARE',
    });

    const probs = p1.classProbabilities;
    for (const [k, v] of Object.entries(probs)) {
      assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `${s.name}: invalid probability ${k}=${v}`);
    }
    const probSum = probs.GENUINE_CROSSING + probs.STATIONARY_STRAY + probs.UNCERTAIN;
    assert.ok(Math.abs(probSum - 1) <= 1e-3, `${s.name}: probability sum ${probSum} != 1.0`);
    assert.ok(
      p1.calibratedConfidence <= probs[p1.predictedClass],
      `${s.name}: confidence must not exceed the reported class probability`
    );
    if (p1.predictedClass === 'UNCERTAIN') {
      assert.equal(p1.calibratedConfidence, probs.UNCERTAIN, `${s.name}: review confidence should use the uncertainty probability`);
    }

    assert.ok(
      p1.confidenceBand === 'HIGH' || p1.confidenceBand === 'MEDIUM' || p1.confidenceBand === 'NEEDS_CHECK',
      `${s.name}: missing confidenceBand`
    );
    assert.ok(Array.isArray(p1.confidenceReasons) && p1.confidenceReasons.length >= 1, `${s.name}: missing reasons`);

    // Determinism check
    assert.equal(p1.predictedClass, p2.predictedClass, `${s.name}: non-deterministic class`);
    assert.equal(p1.calibratedConfidence, p2.calibratedConfidence, `${s.name}: non-deterministic confidence`);
    assert.deepEqual(p1.classProbabilities, p2.classProbabilities, `${s.name}: non-deterministic probabilities`);

    if (!activeInfo.isTrainedModel) {
      assert.equal(p1.predictionBasis, 'ABSTAIN_NO_MODEL', `${s.name}: must abstain when no trained model is deployed`);
      assert.equal(p1.predictedClass, 'UNCERTAIN');
      assert.equal(p1.disposition, 'REVIEW_REQUIRED');
      assert.equal(p1.confidenceBand, 'NEEDS_CHECK');
    }

    if (s.name === 'Missing BLE telemetry') {
      assert.notEqual(
        p1.predictedClass,
        'STATIONARY_STRAY',
        'Missing BLE telemetry must never be auto-classified as STATIONARY_STRAY'
      );
      assert.equal(p1.confidenceBand, 'NEEDS_CHECK');
    }
  }

  const nominal = scenarios[0];
  const scoreAtAge = (packetFreshnessSec: number) => classifyFusionEvent({
    ...nominal,
    bleBeacon: makeBle({ motionEnergy: 0.72, packetFreshnessSec }),
    config: DEFAULT_HARDWARE_CONFIG,
    groundTruthLabel: 'UNKNOWN',
    sourceMode: 'LIVE_HARDWARE',
  });
  const fresh = scoreAtAge(0.2);
  const aging = scoreAtAge(DEFAULT_HARDWARE_CONFIG.systemSettings.bleStaleThresholdSec - 0.1);
  const stale = scoreAtAge(DEFAULT_HARDWARE_CONFIG.systemSettings.bleStaleThresholdSec + 0.1);
  assert.ok(fresh.reliability.bleFreshnessScore > aging.reliability.bleFreshnessScore);
  assert.ok(aging.reliability.bleFreshnessScore > stale.reliability.bleFreshnessScore);
  assert.ok(fresh.reliability.overallScore > aging.reliability.overallScore);
  assert.ok(aging.reliability.overallScore > stale.reliability.overallScore);
  if (activeInfo.isTrainedModel) {
    assert.notDeepEqual(fresh.classProbabilities, aging.classProbabilities, 'Packet age should affect estimated confidence');
  }

  const stationary = scenarios[1];
  const scoreAtRssi = (rssiDbm: number) => classifyFusionEvent({
    ...stationary,
    observations: [makeRfidObs(2, rssiDbm, 'ANT-1')],
    config: DEFAULT_HARDWARE_CONFIG,
    groundTruthLabel: 'STATIONARY',
    sourceMode: 'SIMULATED',
  });
  const weakSignal = scoreAtRssi(-75);
  const strongerSignal = scoreAtRssi(-67);
  assert.equal(weakSignal.reliability.rssiStability, strongerSignal.reliability.rssiStability);
  assert.ok(strongerSignal.reliability.overallScore > weakSignal.reliability.overallScore);
  if (activeInfo.isTrainedModel) {
    assert.notDeepEqual(weakSignal.classProbabilities, strongerSignal.classProbabilities, 'Single-read RF strength should affect confidence');
    assert.notEqual(weakSignal.calibratedConfidence, strongerSignal.calibratedConfidence);
    assert.notEqual(weakSignal.disposition, 'ACCEPTED');
    assert.notEqual(strongerSignal.disposition, 'ACCEPTED');
  }

  // Wilson 95% CI mathematical invariant checks
  for (const [k, n] of [
    [0, 10],
    [10, 10],
    [18, 25],
    [0, 0],
  ] as Array<[number, number]>) {
    const ci = computeWilsonCi(k, n);
    assert.ok(ci.lower >= 0 && ci.lower <= ci.estimate && ci.estimate <= ci.upper && ci.upper <= 1, `Invalid CI ${JSON.stringify(ci)}`);
  }

  // Confidence band helper check
  const highCheck = computeConfidenceBand({
    predictedClass: 'GENUINE_CROSSING',
    calibratedConfidence: 0.92,
    reliability: {
      overallScore: 0.91,
      rssiStability: 0.9,
      bleFreshnessScore: 0.95,
      bleMissingPenalty: 0,
      gatewayConnectivityScore: 1,
      epcBleMappingScore: 0.98,
      irAvailabilityScore: 1,
      rfNoiseFloorDbm: -79,
      bleMotionAvailable: true,
      bleMappingSource: 'REGISTERED',
      warnings: [],
    },
    acceptThreshold: 0.78,
    hasTrainedModel: true,
  });
  assert.equal(highCheck.band, 'HIGH');

  console.log(
    JSON.stringify({
      ok: true,
      checkedScenarios: scenarios.length,
      activeModelTrained: activeInfo.isTrainedModel,
      modelVersion: activeInfo.modelVersion,
      stationaryConfidence: { weak: weakSignal.calibratedConfidence, stronger: strongerSignal.calibratedConfidence },
      message: 'Probability, signal and freshness response, abstention, determinism, and Wilson CI checks passed.',
    })
  );
}

runChecks();
