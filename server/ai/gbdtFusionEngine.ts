import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { getActiveDeployedModelRecord } from '../ml/trainingDb.ts';
import { DEFAULT_GBDT_MODEL } from './defaultGbdtModel.ts';
import { getNormalToteTemperature } from './warehouseMonitoring.ts';
import type {
  AnalyticsSummary,
  BleBeaconState,
  ConfidenceBand,
  ExceptionItem,
  FusionClassification,
  FusionFeatureVector,
  FusionPrediction,
  HardwareConfig,
  IrGateEvent,
  PassageDirection,
  ReadQualityForecast,
  RfidObservation,
  SensorReliabilityReport,
  SourceTag,
  TempShockAnomaly,
  ToteRecord,
} from '../../src/types/telemetry.ts';

export const MODEL_VERSION = 'untrained-abstain-safe';

interface SerializedTrainedTreeNode {
  feature?: string;
  threshold?: number;
  missing_goes_left?: boolean;
  left?: SerializedTrainedTreeNode;
  right?: SerializedTrainedTreeNode;
  leaf_value?: number;
}

interface ArtifactRssiStats {
  count?: number;
  mean?: number | null;
  std?: number | null;
  bins?: Array<{ label: string; count: number; share: number }>;
}

interface LoadedTrainedArtifact {
  modelVersion: string;
  modelName: string;
  algorithm: string;
  trainedAt: string;
  baseScores: [number, number, number];
  learningRate: number;
  classLabels: FusionClassification[];
  treesPerRound: SerializedTrainedTreeNode[][];
  rssiStats: ArtifactRssiStats | null;
}

let cachedDeployedArtifact: LoadedTrainedArtifact | null | undefined = undefined;

function evalSerializedTree(
  node: SerializedTrainedTreeNode,
  featMap: Partial<Record<keyof FusionFeatureVector, number | null>>
): number {
  if (node.leaf_value !== undefined) {
    return node.leaf_value;
  }
  const featName = node.feature as keyof FusionFeatureVector;
  const rawVal = featMap[featName];
  let goLeft: boolean;
  if (rawVal === null || rawVal === undefined || !Number.isFinite(rawVal)) {
    goLeft = node.missing_goes_left !== false;
  } else {
    goLeft = rawVal <= (node.threshold ?? 0);
  }
  return evalSerializedTree(goLeft ? node.left! : node.right!, featMap);
}

export function reloadDeployedModel(): LoadedTrainedArtifact | null {
  try {
    const active = getActiveDeployedModelRecord();
    if (!active) {
      cachedDeployedArtifact = null;
      return null;
    }
    const raw = (
      fs.existsSync(active.artifactPath)
        ? JSON.parse(fs.readFileSync(active.artifactPath, 'utf8'))
        : active.modelVersion === DEFAULT_GBDT_MODEL.model_version
          ? DEFAULT_GBDT_MODEL
          : (() => {
              throw new Error(`Missing model artifact: ${active.artifactPath}`);
            })()
    ) as {
      model_version: string;
      model_name: string;
      algorithm: string;
      trained_at: string;
      base_scores: number[];
      learning_rate: number;
      class_labels: FusionClassification[];
      trees_per_round: SerializedTrainedTreeNode[][];
      training_stats?: { _rssi_distribution?: ArtifactRssiStats };
    };
    cachedDeployedArtifact = {
      modelVersion: raw.model_version,
      modelName: raw.model_name,
      algorithm: raw.algorithm,
      trainedAt: raw.trained_at,
      baseScores: [
        raw.base_scores[0] ?? 0,
        raw.base_scores[1] ?? 0,
        raw.base_scores[2] ?? 0,
      ],
      learningRate: Number(raw.learning_rate),
      classLabels: raw.class_labels,
      treesPerRound: raw.trees_per_round,
      rssiStats: raw.training_stats?._rssi_distribution ?? null,
    };
    return cachedDeployedArtifact;
  } catch {
    cachedDeployedArtifact = null;
    return null;
  }
}

export function getActiveModelInfo(): {
  modelVersion: string;
  modelName: string;
  isBaseline: boolean;
  isTrainedModel: boolean;
  algorithm: string;
  trainedAt: string | null;
  warning: string | null;
  rssiStats: ArtifactRssiStats | null;
} {
  if (cachedDeployedArtifact === undefined) {
    reloadDeployedModel();
  }
  if (cachedDeployedArtifact) {
    return {
      modelVersion: cachedDeployedArtifact.modelVersion,
      modelName: cachedDeployedArtifact.modelName,
      isBaseline: false,
      isTrainedModel: true,
      algorithm: cachedDeployedArtifact.algorithm,
      trainedAt: cachedDeployedArtifact.trainedAt,
      warning: null,
      rssiStats: cachedDeployedArtifact.rssiStats,
    };
  }
  return {
    modelVersion: MODEL_VERSION,
    modelName: 'No Trained GBDT Deployed',
    isBaseline: true,
    isTrainedModel: false,
    algorithm: 'Safety Abstention Policy (enable active GBDT model in Settings -> AI Model)',
    trainedAt: null,
    warning: 'Safety abstention policy active — events queued for manual verification until active GBDT inference is enabled in Settings.',
    rssiStats: null,
  };
}

export function computeConfidenceBand(params: {
  predictedClass: FusionClassification;
  calibratedConfidence: number;
  reliability: SensorReliabilityReport;
  acceptThreshold: number;
  hasTrainedModel: boolean;
}): { band: ConfidenceBand; reasons: string[] } {
  const { predictedClass, calibratedConfidence, reliability, acceptThreshold, hasTrainedModel } = params;
  const reasons: string[] = [];

  if (!hasTrainedModel) {
    reasons.push('No trained Python GBDT model artifact is deployed; event held in safety abstention');
    return { band: 'NEEDS_CHECK', reasons };
  }
  if (predictedClass === 'UNCERTAIN') {
    reasons.push('Classifier predicted UNCERTAIN or safety guard blocked auto-disposition');
  }
  if (!reliability.bleMotionAvailable) {
    reasons.push('BLE accelerometer IMU telemetry unavailable or disconnected');
  }
  if (reliability.irAvailabilityScore < 0.8) {
    reasons.push('IR optical gate confirmation unavailable');
  }
  if (reliability.warnings.length > 0) {
    reasons.push(...reliability.warnings.slice(0, 2));
  }

  if (
    predictedClass !== 'UNCERTAIN' &&
    calibratedConfidence >= acceptThreshold &&
    reliability.overallScore >= 0.78 &&
    reliability.bleMotionAvailable
  ) {
    if (reasons.length === 0) {
      reasons.push(
        `Multi-modal alignment high (confidence ${(calibratedConfidence * 100).toFixed(1)}%, reliability ${(reliability.overallScore * 100).toFixed(0)}%)`
      );
    }
    return { band: 'HIGH', reasons };
  }

  if (
    predictedClass !== 'UNCERTAIN' &&
    calibratedConfidence >= Math.max(0.6, acceptThreshold - 0.14) &&
    reliability.overallScore >= 0.6 &&
    reliability.bleMotionAvailable
  ) {
    if (reasons.length === 0) {
      reasons.push(
        `Moderate modal agreement (confidence ${(calibratedConfidence * 100).toFixed(1)}%, reliability ${(reliability.overallScore * 100).toFixed(0)}%)`
      );
    }
    return { band: 'MEDIUM', reasons };
  }

  if (reasons.length === 0) {
    reasons.push(`Confidence ${(calibratedConfidence * 100).toFixed(1)}% below auto-disposition threshold`);
  }
  return { band: 'NEEDS_CHECK', reasons };
}

export function evaluateSensorReliability(params: {
  bleBeacon: BleBeaconState | undefined;
  observations: RfidObservation[];
  irAvailable: boolean;
  gatewayConnected: boolean;
  config: HardwareConfig;
  bleMappingSource?: 'REGISTERED' | 'CORRELATED' | 'UNPAIRED';
}): SensorReliabilityReport {
  const { bleBeacon, observations, irAvailable, gatewayConnected, config, bleMappingSource = 'REGISTERED' } = params;
  const warnings: string[] = [];

  // RSSI stability across window
  const rssis = observations.map((observation) => observation.rssiDbm).filter(Number.isFinite);
  const meanRssi = rssis.length > 0 ? rssis.reduce((sum, rssi) => sum + rssi, 0) / rssis.length : null;
  let rssiStability = 0.25;
  if (rssis.length >= 2 && meanRssi !== null) {
    const variance = rssis.reduce((sum, rssi) => sum + (rssi - meanRssi) ** 2, 0) / rssis.length;
    const std = Math.sqrt(variance);
    rssiStability = Math.max(0.35, Math.min(0.99, 1 - std / 24));
    if (std > 7.5) {
      warnings.push(`High RF RSSI variance (${std.toFixed(1)} dBm std) indicating multipath or tag tilt`);
    }
  } else if (rssis.length === 1) {
    rssiStability = 0.62;
    warnings.push('Single RFID observation window — insufficient temporal RSSI slope');
  } else {
    warnings.push('No UHF RFID observations available in current window');
  }

  let bleFreshnessScore = 0.96;
  let bleMissingPenalty = 0;
  const gatewayConnectivityScore = gatewayConnected ? 1.0 : 0.25;
  let epcBleMappingScore =
    bleMappingSource === 'REGISTERED' ? 0.98 : bleMappingSource === 'CORRELATED' ? 0.68 : 0.35;

  const bleHasImu = bleBeacon !== undefined && bleBeacon.hasImu !== false;

  if (!gatewayConnected) {
    bleFreshnessScore = 0.22;
    bleMissingPenalty = 0.42;
    epcBleMappingScore = Math.min(epcBleMappingScore, 0.55);
    warnings.push('BLE Gateway disconnected — missing IMU telemetry; refusing to assume stationary state');
  } else if (!bleBeacon || bleBeacon.connectionStatus === 'MISSING' || bleBeacon.connectionStatus === 'DISCONNECTED') {
    bleFreshnessScore = 0.18;
    bleMissingPenalty = 0.48;
    epcBleMappingScore = Math.min(epcBleMappingScore, 0.52);
    warnings.push(
      `BLE beacon ${bleBeacon?.bleDeviceId ?? 'UNPAIRED'} unavailable (${bleBeacon?.connectionStatus ?? 'UNPAIRED'})`
    );
  } else if (!bleHasImu) {
    bleFreshnessScore = 0.45;
    bleMissingPenalty = 0.26;
    warnings.push(`BLE beacon ${bleBeacon.bleDeviceId} provides environmental telemetry only (no accelerometer)`);
  } else {
    const staleThreshold = config.systemSettings.bleStaleThresholdSec;
    const isStale = bleBeacon.connectionStatus === 'STALE' || bleBeacon.packetFreshnessSec > staleThreshold;
    const age = Math.max(isStale ? staleThreshold : 0, bleBeacon.packetFreshnessSec);
    bleFreshnessScore = Math.max(0.3, 0.96 - age / 25);
    if (isStale) {
      bleMissingPenalty = 0.22;
      warnings.push(`Stale BLE telemetry (${bleBeacon.packetFreshnessSec.toFixed(1)}s old)`);
    }
  }

  const irAvailabilityScore = irAvailable ? 1.0 : 0.35;
  if (!irAvailable) {
    warnings.push('IR optical gate ground truth unavailable — relying on RF + BLE cross-modal fusion only');
  }

  const rfNoiseFloorDbm = config.systemSettings.rfNoiseFloorDbm;
  // Keep the conservative single-read stability estimate, while letting weak RF evidence lower its contribution.
  const rfMargin = meanRssi === null ? null : Math.max(0, Math.min(1, (meanRssi - rfNoiseFloorDbm) / 20));
  const rfEvidenceScore = rfMargin === null ? rssiStability : rssiStability * (0.5 + 0.5 * rfMargin);
  const bleMotionAvailable =
    gatewayConnected &&
    bleBeacon !== undefined &&
    bleHasImu &&
    bleBeacon.connectionStatus === 'CONNECTED' &&
    Number.isFinite(bleBeacon.packetFreshnessSec) &&
    bleBeacon.packetFreshnessSec >= 0 &&
    bleBeacon.packetFreshnessSec <= config.systemSettings.bleStaleThresholdSec;
  const hasTagReads = rssis.length > 0;
  const receptionQuality = bleMotionAvailable
    ? bleFreshnessScore * epcBleMappingScore / (1 + Math.max(0, bleBeacon.missingPacketStreak ?? 0) * 0.15)
    : 0;
  const tagSupport = hasTagReads ? 0.34 * rfEvidenceScore : 0;
  const motionSupport = 0.46 * receptionQuality;
  const gateSupport = irAvailable ? 0.20 : 0;
  const support = tagSupport + motionSupport + gateSupport;
  const coverage = (hasTagReads ? 0.34 : 0) + (bleMotionAvailable ? 0.46 : 0) + gateSupport;
  const rawScore = coverage > 0
    ? (support / coverage) * (0.45 + 0.55 * coverage) - 0.20 * bleMissingPenalty
    : 0;
  const overallScore = Number(Math.max(0.15, Math.min(0.99, rawScore)).toFixed(3));

  return {
    overallScore,
    rssiStability: Number(rssiStability.toFixed(3)),
    rfEvidenceScore: Number(rfEvidenceScore.toFixed(3)),
    bleFreshnessScore: Number(bleFreshnessScore.toFixed(3)),
    bleMissingPenalty: Number(bleMissingPenalty.toFixed(3)),
    gatewayConnectivityScore: Number(gatewayConnectivityScore.toFixed(3)),
    epcBleMappingScore: Number(epcBleMappingScore.toFixed(3)),
    irAvailabilityScore: Number(irAvailabilityScore.toFixed(3)),
    rfNoiseFloorDbm,
    bleMotionAvailable,
    bleMappingSource,
    evidenceWeights: support > 0 ? {
      tagReads: tagSupport / support,
      toteMotion: motionSupport / support,
      dockGate: gateSupport / support,
    } : undefined,
    warnings,
  };
}

export function classifyFusionEvent(params: {
  tote: ToteRecord;
  bleBeacon: BleBeaconState | undefined;
  observations: RfidObservation[];
  irEvent: IrGateEvent | null;
  irAvailable: boolean;
  gatewayConnected: boolean;
  config: HardwareConfig;
  groundTruthLabel: 'CROSSING' | 'STATIONARY' | 'UNKNOWN';
  sourceMode: SourceTag;
  bleMappingSource?: 'REGISTERED' | 'CORRELATED' | 'UNPAIRED';
  gatewayFetchLatencyMs?: number | null;
}): FusionPrediction {
  const startPerf = performance.now();
  const {
    tote,
    bleBeacon,
    observations,
    irEvent,
    irAvailable,
    gatewayConnected,
    config,
    groundTruthLabel,
    sourceMode,
    bleMappingSource = 'REGISTERED',
  } = params;

  const reliability = evaluateSensorReliability({
    bleBeacon,
    observations,
    irAvailable,
    gatewayConnected,
    config,
    bleMappingSource,
  });

  const rssis = observations.map((o) => o.rssiDbm);
  const rssiMeanDbm = rssis.length > 0 ? rssis.reduce((a, b) => a + b, 0) / rssis.length : -78;
  const rssiMaxDbm = rssis.length > 0 ? Math.max(...rssis) : -78;
  const rssiTimeSlopeDbmPerSec =
    rssis.length >= 2 ? (rssis[rssis.length - 1] - rssis[0]) / Math.max(0.4, observations.length * 0.25) : 0;
  const readCount = observations.reduce((acc, o) => acc + o.readCount, 0);
  const uniqueAntennas = new Set(observations.map((o) => o.antennaId));
  const antennaDiversity = uniqueAntennas.size;

  const hasEntry = uniqueAntennas.has('ANT-1') || uniqueAntennas.has('ANT-2');
  const hasExit = uniqueAntennas.has('ANT-3') || uniqueAntennas.has('ANT-4');
  let antennaProgressionScore = 0.12;
  if (hasEntry && hasExit) antennaProgressionScore = 0.92;
  else if (antennaDiversity >= 2) antennaProgressionScore = 0.56;

  const bleMotionAvailable = Boolean(reliability.bleMotionAvailable);
  const bleUsable =
    gatewayConnected &&
    bleBeacon !== undefined &&
    bleBeacon.connectionStatus !== 'MISSING' &&
    bleBeacon.connectionStatus !== 'DISCONNECTED';

  const bleMotionEnergy = bleMotionAvailable ? bleBeacon!.motionEnergy : 0.25; // Neutral tree prior when IMU is absent
  const blePacketFreshnessSec = bleUsable ? bleBeacon!.packetFreshnessSec : 18.0;
  const epcBleMappingConfidence = reliability.epcBleMappingScore;

  const irGateConfirmed = irAvailable && irEvent?.passageConfirmed ? 1.0 : 0.0;
  const possibleReflection = antennaDiversity > 1 && irGateConfirmed === 0 &&
    (reliability.warnings.some((warning) => warning.includes('multipath')) ||
      (bleMotionAvailable && bleMotionEnergy <= 0.14 && !(hasEntry && hasExit)));
  reliability.possibleReflection = possibleReflection;
  const irDirectionScore =
    irAvailable && irEvent && (irEvent.direction === 'INBOUND' || irEvent.direction === 'OUTBOUND') ? 1.0 : 0.0;

  // Optional RF Phase / Doppler (never required)
  const verifiedPhaseObs = observations.filter((o) => o.rfPhaseRad !== null);
  const phaseDeltaRad =
    config.rfidReader.supportsPhaseDoppler && verifiedPhaseObs.length >= 2
      ? Number(
          Math.abs(
            verifiedPhaseObs[verifiedPhaseObs.length - 1].rfPhaseRad! - verifiedPhaseObs[0].rfPhaseRad!
          ).toFixed(3)
        )
      : null;
  const verifiedDopplerObs = observations.filter((o) => o.dopplerHz !== null);
  const dopplerHz =
    config.rfidReader.supportsPhaseDoppler && verifiedDopplerObs.length > 0
      ? Number(
          (
            verifiedDopplerObs.reduce((s, o) => s + Math.abs(o.dopplerHz!), 0) / verifiedDopplerObs.length
          ).toFixed(2)
        )
      : null;

  const features: FusionFeatureVector = {
    rssiMeanDbm: Number(rssiMeanDbm.toFixed(2)),
    rssiMaxDbm: Number(rssiMaxDbm.toFixed(2)),
    rssiTimeSlopeDbmPerSec: Number(rssiTimeSlopeDbmPerSec.toFixed(2)),
    readCount,
    antennaDiversity,
    antennaProgressionScore: Number(antennaProgressionScore.toFixed(2)),
    bleMotionEnergy: Number(bleMotionEnergy.toFixed(3)),
    blePacketFreshnessSec: Number(blePacketFreshnessSec.toFixed(2)),
    epcBleMappingConfidence: Number(epcBleMappingConfidence.toFixed(3)),
    irGateConfirmed,
    irDirectionScore,
    phaseDeltaRad,
    dopplerHz,
  };

  if (cachedDeployedArtifact === undefined) {
    reloadDeployedModel();
  }
  const activeArtifact = cachedDeployedArtifact;

  let logitCross: number;
  let logitStray: number;
  let logitUncertain: number;
  const predictionBasis: FusionPrediction['predictionBasis'] = activeArtifact ? 'TRAINED_GBDT' : 'ABSTAIN_NO_MODEL';

  if (activeArtifact) {
    // Missing BLE or IR remains explicitly null so the trained GBDT uses learned missing-value branches
    const rawNullableFeatures: Partial<Record<keyof FusionFeatureVector, number | null>> = {
      rssiMeanDbm: observations.length > 0 ? features.rssiMeanDbm : null,
      rssiMaxDbm: observations.length > 0 ? features.rssiMaxDbm : null,
      rssiTimeSlopeDbmPerSec: observations.length >= 2 ? features.rssiTimeSlopeDbmPerSec : null,
      readCount: features.readCount,
      antennaDiversity: features.antennaDiversity,
      antennaProgressionScore: features.antennaProgressionScore,
      bleMotionEnergy: bleMotionAvailable ? features.bleMotionEnergy : null,
      blePacketFreshnessSec: bleUsable ? features.blePacketFreshnessSec : null,
      epcBleMappingConfidence: bleBeacon ? features.epcBleMappingConfidence : null,
      irGateConfirmed: irAvailable ? features.irGateConfirmed : null,
      irDirectionScore: irAvailable ? features.irDirectionScore : null,
      phaseDeltaRad,
      dopplerHz,
    };

    logitCross = activeArtifact.baseScores[0];
    logitStray = activeArtifact.baseScores[1];
    logitUncertain = activeArtifact.baseScores[2];
    const lr = activeArtifact.learningRate;

    for (const roundTrees of activeArtifact.treesPerRound) {
      if (roundTrees[0]) logitCross += lr * evalSerializedTree(roundTrees[0], rawNullableFeatures);
      if (roundTrees[1]) logitStray += lr * evalSerializedTree(roundTrees[1], rawNullableFeatures);
      if (roundTrees[2]) logitUncertain += lr * evalSerializedTree(roundTrees[2], rawNullableFeatures);
    }
  } else {
    // No hand-written heuristic rules: abstain safely into UNCERTAIN when no trained GBDT artifact is deployed
    logitCross = -1.2;
    logitStray = -1.2;
    logitUncertain = 1.8;
    reliability.warnings.unshift('Safety abstention policy active — enable trained GBDT inference in Settings');
  }

  // Temperature scaling calibration modulated by cross-modal sensor reliability
  const temperature = activeArtifact
    ? 1.0 + (1 - reliability.overallScore) * 0.45
    : 1.0;
  const maxLogit = Math.max(logitCross, logitStray, logitUncertain);
  const expCross = Math.exp(Math.max(-35, Math.min(35, (logitCross - maxLogit) / temperature)));
  const expStray = Math.exp(Math.max(-35, Math.min(35, (logitStray - maxLogit) / temperature)));
  const expUnc = Math.exp(Math.max(-35, Math.min(35, (logitUncertain - maxLogit) / temperature)));
  const denom = expCross + expStray + expUnc;

  const pCross = expCross / denom;
  const pStray = expStray / denom;
  const pUnc = expUnc / denom;

  let predictedClass: FusionClassification = 'UNCERTAIN';
  let calibratedConfidence = pUnc;

  if (activeArtifact) {
    if (pCross >= pStray && pCross >= pUnc) {
      predictedClass = 'GENUINE_CROSSING';
      calibratedConfidence = pCross;
    } else if (pStray >= pCross && pStray >= pUnc) {
      predictedClass = 'STATIONARY_STRAY';
      calibratedConfidence = pStray;
    }
  } else {
    predictedClass = 'UNCERTAIN';
    calibratedConfidence = pUnc;
  }

  const modelClass = activeArtifact ? predictedClass : undefined;

  // Reliability downgrade guard: never auto-accept or auto-reject with high certainty when BLE IMU is missing
  if (!bleMotionAvailable && predictedClass === 'STATIONARY_STRAY') {
    predictedClass = 'UNCERTAIN';
    calibratedConfidence = pUnc;
  } else if (activeArtifact && predictedClass !== 'UNCERTAIN' && reliability.overallScore < 0.62 && calibratedConfidence > 0.72) {
    calibratedConfidence *= 0.68 + reliability.overallScore * 0.3;
    if (calibratedConfidence < config.systemSettings.confidenceAcceptThreshold) {
      predictedClass = 'UNCERTAIN';
      calibratedConfidence = pUnc;
    }
  }

  let disposition: FusionPrediction['disposition'] = 'REVIEW_REQUIRED';
  const corroboratedCrossing = irGateConfirmed > 0 || (bleMotionAvailable && bleMotionEnergy > 0.14 && hasEntry && hasExit);
  if (
    activeArtifact &&
    predictedClass === 'GENUINE_CROSSING' &&
    corroboratedCrossing &&
    !possibleReflection &&
    calibratedConfidence >= config.systemSettings.confidenceAcceptThreshold
  ) {
    disposition = 'ACCEPTED';
  } else if (
    activeArtifact &&
    predictedClass === 'STATIONARY_STRAY' &&
    calibratedConfidence >= config.systemSettings.confidenceRejectThreshold
  ) {
    disposition = 'REJECTED';
  }

  const { band: confidenceBand, reasons: confidenceReasons } = computeConfidenceBand({
    predictedClass,
    calibratedConfidence,
    reliability,
    acceptThreshold: config.systemSettings.confidenceAcceptThreshold,
    hasTrainedModel: Boolean(activeArtifact),
  });

  const direction: PassageDirection =
    predictedClass === 'GENUINE_CROSSING'
      ? irEvent?.direction ?? (hasEntry && hasExit ? 'INBOUND' : 'INDETERMINATE')
      : 'NONE';

  const evidence: string[] = [
    observations.length > 0
      ? `UHF RSSI max ${features.rssiMaxDbm} dBm (${readCount} reads across ${antennaDiversity} antennas)`
      : 'No UHF RFID reads in current window',
    `Antenna progression score ${features.antennaProgressionScore.toFixed(2)}`,
    bleMotionAvailable
      ? `BLE ${tote.bleDeviceId} (${bleMappingSource.toLowerCase()}) IMU motion energy ${features.bleMotionEnergy.toFixed(3)} g (${features.blePacketFreshnessSec.toFixed(1)}s fresh)`
      : bleUsable && bleBeacon && bleBeacon.hasImu === false
        ? `BLE ${bleBeacon.bleDeviceId} environmental frame only (no accelerometer motion data)`
        : `BLE ${tote.bleDeviceId} motion telemetry unavailable (${bleBeacon?.connectionStatus ?? 'UNPAIRED'})`,
    irAvailable
      ? irEvent?.passageConfirmed
        ? `IR Optical Gates confirmed ${irEvent.gateSequence} (${irEvent.direction})`
        : 'No matching IR optical gate passage detected'
      : 'IR optical gates not attached/offline',
  ];

  if (phaseDeltaRad !== null && dopplerHz !== null) {
    evidence.push(`Optional RF phase delta ${phaseDeltaRad} rad / Doppler ${dopplerHz} Hz verified`);
  }

  let explanation = '';
  if (!activeArtifact) {
    explanation =
      'Safety abstention active: no trained Python GBDT model artifact is deployed. Event queued for manual check until a model is trained and deployed.';
  } else if (disposition === 'ACCEPTED') {
    explanation = `The model predicted a crossing (${direction}) and the event met the acceptance threshold.`;
  } else if (disposition === 'REJECTED') {
    explanation = 'The model predicted a stationary read and the event met the rejection threshold.';
  } else if (possibleReflection) {
    explanation = 'The tag signal may have reflected off nearby surfaces. Check the tote before confirming this crossing.';
  } else if (modelClass !== 'UNCERTAIN') {
    const outcome = modelClass === 'GENUINE_CROSSING' ? 'a crossing' : 'a stationary read';
    explanation = `The model predicted ${outcome}. The event requires review because the sensor evidence or decision confidence did not meet the applicable threshold.`;
  } else {
    explanation = `Flagged as Needs Check: ${confidenceReasons[0] ?? 'incomplete or attenuated RF/BLE modal evidence'} (reliability ${(reliability.overallScore * 100).toFixed(0)}%).`;
  }

  // Baseline policy evaluations on identical window
  const rawRfidBaselineDecision: FusionPrediction['rawRfidBaselineDecision'] = readCount > 0 ? 'CROSSING' : 'NO_READ';
  const deterministicRuleDecision: FusionPrediction['deterministicRuleDecision'] =
    rssiMaxDbm >= -62 && readCount >= 4 && irGateConfirmed >= 0.5 ? 'CROSSING' : 'REJECTED';

  const endPerf = performance.now();
  const inferenceLatencyMs = Number(Math.max(0.05, endPerf - startPerf).toFixed(2));
  const transportLatencyMs =
    params.gatewayFetchLatencyMs !== undefined &&
    params.gatewayFetchLatencyMs !== null &&
    Number.isFinite(params.gatewayFetchLatencyMs)
      ? Math.max(0, params.gatewayFetchLatencyMs)
      : 0;
  const endToEndLatencyMs = Number((inferenceLatencyMs + transportLatencyMs).toFixed(2));

  return {
    id: `FUS-${Date.now()}-${randomUUID().slice(0, 12)}`,
    timestamp: new Date().toISOString(),
    modelVersion: activeArtifact ? activeArtifact.modelVersion : MODEL_VERSION,
    predictionBasis,
    modelClass,
    toteId: tote.toteId,
    epc: tote.epc,
    bleDeviceId: tote.bleDeviceId,
    predictedClass,
    calibratedConfidence: Number(calibratedConfidence.toFixed(4)),
    confidenceBand,
    confidenceReasons,
    classProbabilities: {
      GENUINE_CROSSING: Number(pCross.toFixed(4)),
      STATIONARY_STRAY: Number(pStray.toFixed(4)),
      UNCERTAIN: Number(pUnc.toFixed(4)),
    },
    disposition,
    direction,
    inferenceLatencyMs,
    endToEndLatencyMs,
    features,
    reliability,
    supportingEvidence: evidence,
    explanation,
    groundTruthLabel,
    rawRfidBaselineDecision,
    deterministicRuleDecision,
    sourceMode,
  };
}

export function buildReadQualityForecasts(params: {
  totes: ToteRecord[];
  observations: RfidObservation[];
  cartSpeedMps: number;
}): ReadQualityForecast[] {
  const { totes, observations, cartSpeedMps } = params;

  return totes.map((tote) => {
    const toteObs = observations.filter((o) => o.toteId === tote.toteId).slice(0, 20);
    const avgRssiDbm =
      toteObs.length > 0 ? Number((toteObs.reduce((s, o) => s + o.rssiDbm, 0) / toteObs.length).toFixed(1)) : -68.0;
    const avgReadCount =
      toteObs.length > 0 ? Number((toteObs.reduce((s, o) => s + o.readCount, 0) / toteObs.length).toFixed(1)) : 0;

    const orientationPenalty = Math.abs(Math.sin((tote.tagOrientationDeg * Math.PI) / 180)) * 38;
    const speedPenalty = tote.zoneRole === 'MOVING_CART' ? Math.max(0, (cartSpeedMps - 1.1) * 24) : 0;
    const rackMultipathFactor = tote.zoneRole === 'STATIONARY_RACK' ? 0.68 : 0.22;
    const rssiWeaknessPenalty = avgRssiDbm < -66 ? (Math.abs(avgRssiDbm) - 66) * 2.1 : 0;

    const missRiskPct = Number(
      Math.min(94, Math.max(4, 7 + orientationPenalty + speedPenalty + rssiWeaknessPenalty)).toFixed(1)
    );
    const riskLevel: ReadQualityForecast['riskLevel'] =
      missRiskPct >= 45 ? 'HIGH' : missRiskPct >= 22 ? 'MEDIUM' : 'LOW';

    const recommendations: string[] = [];
    if (tote.tagOrientationDeg >= 35) {
      recommendations.push('Check tag orientation (orthogonal polarization mismatch detected)');
    }
    if (tote.zoneRole === 'MOVING_CART' && cartSpeedMps > 1.35) {
      recommendations.push(`Reduce cart speed below 1.2 m/s (current ${cartSpeedMps.toFixed(1)} m/s)`);
    }
    if (avgRssiDbm < -67 && tote.zoneRole === 'MOVING_CART') {
      recommendations.push('Inspect antenna alignment on portal arch');
    }
    if (missRiskPct >= 35) {
      recommendations.push('Perform targeted rescan before dock release');
    }
    if (recommendations.length === 0) {
      recommendations.push('Nominal read margin; maintain current portal geometry');
    }

    const rationale =
      tote.zoneRole === 'MOVING_CART'
        ? `Rolling cart speed (${cartSpeedMps.toFixed(1)} m/s) + tag angle (${tote.tagOrientationDeg} deg) yields ${missRiskPct}% predicted miss probability.`
        : `Stationary rack multipath factor (${rackMultipathFactor.toFixed(2)}) at 2.5m standoff; monitored for stray RF reflections.`;

    return {
      toteId: tote.toteId,
      epc: tote.epc,
      predictedMissRiskPct: missRiskPct,
      riskLevel,
      avgRssiDbm,
      avgReadCount,
      tagOrientationDeg: tote.tagOrientationDeg,
      rackMultipathFactor,
      recommendations,
      rationale,
    };
  });
}

export function evaluateTempAndShockAnomalies(params: {
  bleBeacons: BleBeaconState[];
  config: HardwareConfig;
  sourceMode: SourceTag;
}): TempShockAnomaly[] {
  const { bleBeacons, config, sourceMode } = params;
  const detected: TempShockAnomaly[] = [];
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  for (const b of bleBeacons) {
    if (b.connectionStatus !== 'CONNECTED') continue;

    // External temperature check (only when beacon physically supports temp/humidity)
    if (b.supportsTempHumidity && b.externalTempC !== null) {
      const baselineC = getNormalToteTemperature(b, sourceMode, now, config.systemSettings.tempDeviationThresholdC);
      const limitC = config.systemSettings.temperatureWarningLimitC;
      const overLimit = limitC != null && b.externalTempC >= limitC;
      const referenceC = overLimit ? limitC : baselineC;
      const deltaC = referenceC === null ? 0 : b.externalTempC - referenceC;
      const absDelta = Math.abs(deltaC);
      if (referenceC !== null && (overLimit || absDelta >= config.systemSettings.tempDeviationThresholdC)) {
        const score = Number(Math.min(0.99, overLimit ? Math.max(0.5, absDelta / 10) : absDelta / 10).toFixed(3));
        detected.push({
          id: `ANM-TMP-${b.toteId}-${Date.now()}`,
          timestamp: nowIso,
          toteId: b.toteId,
          bleDeviceId: b.bleDeviceId,
          anomalyType: Math.abs(b.tempGradientCPerMin ?? 0) >= 1.0 ? 'TEMP_GRADIENT' : 'TEMP_EXCURSION',
          severity: absDelta >= 7 ? 'CRITICAL' : overLimit || absDelta >= 5 ? 'HIGH' : 'MEDIUM',
          anomalyScore: score,
          measuredValue: Number(b.externalTempC.toFixed(1)),
          baselineValue: Number(referenceC.toFixed(1)),
          unit: '°C',
          measurementScope: 'EXTERNAL_TOTE_MOUNTED_BEACON',
          description: overLimit
            ? `The tote’s external temperature reached ${b.externalTempC.toFixed(1)}°C. The warning level is ${referenceC.toFixed(1)}°C.`
            : `The tote’s external temperature is ${b.externalTempC.toFixed(1)}°C. Its usual reading is around ${referenceC.toFixed(1)}°C.`,
          acknowledged: false,
          sourceMode,
        });
      }
    }

    // Handling shock / abnormal acceleration (only when beacon reports IMU data)
    if (b.hasImu !== false && b.shockPeakG >= config.systemSettings.shockThresholdG) {
      const score = Number(Math.min(0.99, (b.shockPeakG - 1.0) / 3.5).toFixed(3));
      detected.push({
        id: `ANM-SHK-${b.toteId}-${Date.now()}`,
        timestamp: nowIso,
        toteId: b.toteId,
        bleDeviceId: b.bleDeviceId,
        anomalyType: 'HANDLING_SHOCK',
        severity: b.shockPeakG >= 3.6 ? 'CRITICAL' : b.shockPeakG >= 2.9 ? 'HIGH' : 'MEDIUM',
        anomalyScore: score,
        measuredValue: Number(b.shockPeakG.toFixed(2)),
        baselineValue: 1.0,
        unit: 'g',
        measurementScope: 'EXTERNAL_TOTE_MOUNTED_BEACON',
        description: `Peak 3-axis handling shock impulse ${b.shockPeakG.toFixed(2)} g exceeded threshold (${config.systemSettings.shockThresholdG.toFixed(2)} g) on ${b.bleDeviceId}.`,
        acknowledged: false,
        sourceMode,
      });
    }
  }

  return detected;
}

export function createExceptionFromPrediction(params: {
  pred: FusionPrediction;
  tote: ToteRecord;
  existingCount: number;
}): ExceptionItem {
  const { pred, tote, existingCount } = params;
  const mismatchRisk = Number((tote.criticalityWeight * (1 - pred.calibratedConfidence + 0.25)).toFixed(3));
  const affectedSkuCount = tote.packages?.length ?? Number(tote.skuSummary.match(/(\d+)\s+units/)?.[1] ?? (tote.epc ? 1 : 0));
  const expectedVerificationMinutes = Number((1.5 + (1 - pred.calibratedConfidence) * 4.2).toFixed(1));
  const rescanRecommended = pred.features.readCount < 3 || pred.reliability.bleFreshnessScore < 0.5;

  const aiPriorityScore = Number(
    (
      0.42 * Math.min(1, mismatchRisk) +
      0.28 * (1 - pred.calibratedConfidence) +
      0.18 * Math.min(1, affectedSkuCount / 30) +
      0.12 * (rescanRecommended ? 1 : 0.3)
    ).toFixed(3)
  );

  const recommendedAction = rescanRecommended
    ? 'Perform targeted portal rescan & verify BLE beacon health'
    : 'Visual dock-door check against manifest';

  return {
    id: `EXC-${Date.now()}-${randomUUID().slice(0, 12)}`,
    timestamp: pred.timestamp,
    toteId: tote.toteId,
    epc: tote.epc,
    predictionId: pred.id,
    reason: pred.reliability.warnings[0] ?? 'Ambiguous multi-modal confidence below auto-disposition threshold',
    inventoryMismatchRisk: Math.min(0.99, mismatchRisk),
    affectedSkuCount,
    confidenceScore: pred.calibratedConfidence,
    expectedVerificationMinutes,
    rescanRecommended,
    aiPriorityScore,
    fifoRank: existingCount + 1,
    fixedThresholdRank: pred.calibratedConfidence < 0.55 ? 1 : existingCount + 1,
    recommendedAction,
    actionRationale: `Weighted risk ${Math.round(aiPriorityScore * 100)}/100 driven by ${affectedSkuCount} SKU units, ${(pred.calibratedConfidence * 100).toFixed(1)}% AI confidence, and sensor reliability ${(pred.reliability.overallScore * 100).toFixed(0)}%.`,
    status: 'OPEN',
    resolvedBy: null,
    resolvedAt: null,
    sourceMode: pred.sourceMode,
  };
}

export function computeAnalyticsSummary(
  predictions: FusionPrediction[],
  anomalies: TempShockAnomaly[],
  sourceMode: SourceTag | 'MIXED'
): AnalyticsSummary {
  const labeled = predictions.filter((p) => p.groundTruthLabel !== 'UNKNOWN' && p.predictionBasis === 'TRAINED_GBDT');
  const count = labeled.length;

  let aiTp = 0,
    aiFp = 0,
    aiTn = 0,
    aiFn = 0;
  let rawTp = 0,
    rawFp = 0,
    rawTn = 0,
    rawFn = 0;
  let ruleTp = 0,
    ruleFp = 0,
    ruleTn = 0,
    ruleFn = 0;

  for (const p of labeled) {
    const isCrossing = p.groundTruthLabel === 'CROSSING';
    const aiPredCross = p.disposition === 'ACCEPTED';
    if (isCrossing && aiPredCross) aiTp++;
    else if (!isCrossing && aiPredCross) aiFp++;
    else if (!isCrossing && !aiPredCross) aiTn++;
    else if (isCrossing && !aiPredCross) aiFn++;

    const rawCross = p.rawRfidBaselineDecision === 'CROSSING';
    if (isCrossing && rawCross) rawTp++;
    else if (!isCrossing && rawCross) rawFp++;
    else if (!isCrossing && !rawCross) rawTn++;
    else if (isCrossing && !rawCross) rawFn++;

    const ruleCross = p.deterministicRuleDecision === 'CROSSING';
    if (isCrossing && ruleCross) ruleTp++;
    else if (!isCrossing && ruleCross) ruleFp++;
    else if (!isCrossing && !ruleCross) ruleTn++;
    else if (isCrossing && !ruleCross) ruleFn++;
  }

  const calcMetrics = (tp: number, fp: number, fn: number) => {
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return {
      precision: Number(precision.toFixed(3)),
      recall: Number(recall.toFixed(3)),
      f1Score: Number(f1.toFixed(3)),
    };
  };

  const aiM = calcMetrics(aiTp, aiFp, aiFn);
  const rawM = calcMetrics(rawTp, rawFp, rawFn);
  const ruleM = calcMetrics(ruleTp, ruleFp, ruleFn);

  // Latency percentiles
  const latencies = predictions.map((p) => p.inferenceLatencyMs).sort((a, b) => a - b);
  const pct = (q: number) =>
    latencies.length > 0 ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))] : 0;
  const e2eAvg =
    predictions.length > 0
      ? Number((predictions.reduce((s, p) => s + p.endToEndLatencyMs, 0) / predictions.length).toFixed(2))
      : 0;

  // Calibration bins
  const bins = [
    { label: '0.50-0.65', min: 0, max: 0.65 },
    { label: '0.65-0.80', min: 0.65, max: 0.8 },
    { label: '0.80-0.90', min: 0.8, max: 0.9 },
    { label: '0.90-1.00', min: 0.9, max: 1.01 },
  ];

  let ece = 0;
  const calibrationBins = bins.map((b) => {
    const items = labeled.filter((p) => p.calibratedConfidence >= b.min && p.calibratedConfidence < b.max);
    if (items.length === 0) {
      return { binLabel: b.label, meanPredictedConf: 0, empiricalAccuracy: 0, count: 0 };
    }
    const meanConf = items.reduce((s, p) => s + p.calibratedConfidence, 0) / items.length;
    const correct = items.filter(
      (p) =>
        (p.groundTruthLabel === 'CROSSING' && p.predictedClass === 'GENUINE_CROSSING') ||
        (p.groundTruthLabel === 'STATIONARY' && p.predictedClass === 'STATIONARY_STRAY')
    ).length;
    const acc = correct / items.length;
    ece += (items.length / Math.max(1, count)) * Math.abs(acc - meanConf);
    return {
      binLabel: b.label,
      meanPredictedConf: Number(meanConf.toFixed(3)),
      empiricalAccuracy: Number(acc.toFixed(3)),
      count: items.length,
    };
  });

  // Gateway dropout degradation measured strictly from actual events (never fabricated fallbacks)
  const nominalPreds = predictions.filter((p) => p.reliability.gatewayConnectivityScore > 0.8);
  const degradedPreds = predictions.filter((p) => p.reliability.gatewayConnectivityScore <= 0.8);
  const nominalConf =
    nominalPreds.length > 0
      ? nominalPreds.reduce((s, p) => s + p.calibratedConfidence, 0) / nominalPreds.length
      : 0;
  const degradedConf =
    degradedPreds.length > 0
      ? degradedPreds.reduce((s, p) => s + p.calibratedConfidence, 0) / degradedPreds.length
      : nominalConf;

  const avgRel =
    predictions.length > 0
      ? Number((predictions.reduce((s, p) => s + p.reliability.overallScore, 0) / predictions.length).toFixed(3))
      : 0;

  // False-positive crossings per stationary-tag-hour (only from labeled samples)
  const stationaryHours = predictions.length > 0 ? Math.max(0.25, (predictions.length * 0.02) / 9) : 0;
  const fpPerTagHour = stationaryHours > 0 ? Number((aiFp / (9 * stationaryHours)).toFixed(2)) : 0;

  const tempAnoms = anomalies.filter((a) => a.anomalyType === 'TEMP_EXCURSION' || a.anomalyType === 'TEMP_GRADIENT');
  const shockAnoms = anomalies.filter((a) => a.anomalyType === 'HANDLING_SHOCK' || a.anomalyType === 'ABNORMAL_ACCEL');

  const verifiedEvents = predictions.filter((p) => p.predictedClass === 'GENUINE_CROSSING').length;
  const rejectedEvents = predictions.filter((p) => p.predictedClass === 'STATIONARY_STRAY').length;
  const uncertainEvents = predictions.filter((p) => p.predictedClass === 'UNCERTAIN').length;
  const totalEvents = predictions.length;
  const meanConfidence =
    totalEvents > 0
      ? Number((predictions.reduce((s, p) => s + p.calibratedConfidence, 0) / totalEvents).toFixed(3))
      : 0;

  return {
    sampleCount: count,
    sourceMode,
    modelVersion: getActiveModelInfo().modelVersion,
    crossingPrecision: aiM.precision,
    crossingRecall: aiM.recall,
    falsePositivePerStationaryTagHour: fpPerTagHour,
    avgSensorReliability: avgRel,
    expectedCalibrationError: Number(ece.toFixed(4)),
    gatewayDropoutConfidenceDrop:
      nominalPreds.length > 0 && degradedPreds.length > 0
        ? Number(Math.max(0, nominalConf - degradedConf).toFixed(3))
        : 0,
    latencyMs: {
      p50: Number(pct(0.5).toFixed(2)),
      p95: Number(pct(0.95).toFixed(2)),
      p99: Number(pct(0.99).toFixed(2)),
      endToEndAvg: e2eAvg,
    },
    tempAnomalyPrecision:
      tempAnoms.length > 0
        ? Number((tempAnoms.reduce((s, a) => s + a.anomalyScore, 0) / tempAnoms.length).toFixed(3))
        : 0,
    shockAnomalyPrecision:
      shockAnoms.length > 0
        ? Number((shockAnoms.reduce((s, a) => s + a.anomalyScore, 0) / shockAnoms.length).toFixed(3))
        : 0,
    liveMetrics: {
      totalEvents,
      verifiedEvents,
      rejectedEvents,
      uncertainEvents,
      verifiedShare: totalEvents > 0 ? Number((verifiedEvents / totalEvents).toFixed(3)) : 0,
      rejectedShare: totalEvents > 0 ? Number((rejectedEvents / totalEvents).toFixed(3)) : 0,
      uncertainShare: totalEvents > 0 ? Number((uncertainEvents / totalEvents).toFixed(3)) : 0,
      meanConfidence,
    },
    calibrationBins,
    methodComparison: [
      {
        method: 'RAW_RFID',
        label: 'Raw UHF RFID Detections',
        precision: rawM.precision,
        recall: rawM.recall,
        f1Score: rawM.f1Score,
        falsePositives: rawFp,
        truePositives: rawTp,
        trueNegatives: rawTn,
        falseNegatives: rawFn,
      },
      {
        method: 'DETERMINISTIC_RULE',
        label: 'Deterministic RF + IR Rule Baseline',
        precision: ruleM.precision,
        recall: ruleM.recall,
        f1Score: ruleM.f1Score,
        falsePositives: ruleFp,
        truePositives: ruleTp,
        trueNegatives: ruleTn,
        falseNegatives: ruleFn,
      },
      {
        method: 'AI_GBDT_FUSION',
        label: 'AI GBDT Cross-Modal Fusion',
        precision: aiM.precision,
        recall: aiM.recall,
        f1Score: aiM.f1Score,
        falsePositives: aiFp,
        truePositives: aiTp,
        trueNegatives: aiTn,
        falseNegatives: aiFn,
      },
    ],
  };
}
