export type OperatingMode = 'SIMULATION' | 'LIVE_HARDWARE';
export type SourceTag = 'SIMULATED' | 'LIVE_HARDWARE';
export type SystemConnectivityStatus = 'LIVE' | 'DEGRADED' | 'OFFLINE' | 'SIMULATED';
export type ConfidenceBand = 'HIGH' | 'MEDIUM' | 'NEEDS_CHECK';
export type UserRole = 'OPERATOR' | 'MANAGER' | 'ADMIN';

export type ToteZoneRole = 'MOVING_CART' | 'STATIONARY_RACK';
export type ToteLocationState =
  | 'PORTAL_TRANSIT'
  | 'DOCK_STAGING'
  | 'AISLE_OUTBOUND'
  | 'STEEL_RACK_2_5M';

export type AntennaId = 'ANT-1' | 'ANT-2' | 'ANT-3' | 'ANT-4';
export type GatewayId = 'GW-BLE-01' | 'GW-BLE-02';
export type IrGateId = 'IR-GATE-1' | 'IR-GATE-2';

export type FusionClassification =
  | 'GENUINE_CROSSING'
  | 'STATIONARY_STRAY'
  | 'UNCERTAIN';

export type EventDisposition = 'ACCEPTED' | 'REJECTED' | 'REVIEW_REQUIRED';
export type PassageDirection = 'INBOUND' | 'OUTBOUND' | 'NONE' | 'INDETERMINATE';

export type InspectionResultStatus = 'PASS' | 'REVIEW_REQUIRED' | 'FLAGGED';
export type HandlingStatusType = 'NORMAL' | 'IN_TRANSIT' | 'IMPACT_ALERT' | 'STATIONARY';

export interface ToteRecord {
  toteId: string;
  assignedToteId?: string;
  packages?: TotePackage[];
  componentName: string;
  barcodeQr: string;
  epc: string;
  bleDeviceId: string;
  skuSummary: string;
  criticalityWeight: number;
  zoneRole: ToteZoneRole;
  currentLocation: ToteLocationState;
  tagOrientationDeg: number;
  supportsTempHumidity: boolean;
  lastVerifiedCrossingAt: string | null;
  lastDirection: PassageDirection;
  crossingCount: number;
  strayReadCount: number;
  reliabilityScore: number;
  readQualityRisk: 'LOW' | 'MEDIUM' | 'HIGH';
  anomalyScore: number;
  inspectionStatus: InspectionResultStatus | 'PENDING';
  handlingStatus: HandlingStatusType;
  updatedAt: string;
  sourceMode: SourceTag;
}

export interface TotePackage {
  epc: string;
  name: string;
}

export interface DemoPackageMove {
  epc: string;
  fromToteId: string;
}

export interface ToteEditInput {
  assignedToteId: string;
  componentName: string;
  epc: string;
  bleDeviceId: string;
  location: ToteLocationState;
  sourceMode: SourceTag;
  packages?: TotePackage[];
}

export interface InspectionRecord {
  id: string;
  componentId: string;
  componentName: string;
  rfidEpc: string;
  timestamp: string;
  aiResult: InspectionResultStatus;
  inspectionStatus: 'COMPLETED' | 'PENDING_REVIEW' | 'FLAGGED';
  confidence: number | null;
  anomalyIndicators: string[];
  relatedHandlingEventId: string | null;
  evidenceSummary: string;
  evidenceType: 'USB_CAMERA' | 'SENSOR_FUSION' | 'MANUAL_QC';
  imageDataUrl: string | null;
  notes: string;
  sourceMode: SourceTag;
}

export interface RfidObservation {
  id: string;
  timestamp: string;
  epc: string;
  toteId: string;
  readerId: string;
  antennaId: AntennaId;
  rssiDbm: number;
  readCount: number;
  readFrequencyHz: number;
  antennaProgression: string;
  rfPhaseRad: number | null;
  dopplerHz: number | null;
  classification: FusionClassification;
  isSuspectedStray: boolean;
  sourceMode: SourceTag;
}

export interface BleBeaconState {
  bleDeviceId: string;
  epc: string;
  toteId: string;
  accelX: number;
  accelY: number;
  accelZ: number;
  motionEnergy: number;
  hasImu?: boolean;
  gatewayId: GatewayId | null;
  rssiDbm: number | null;
  lastPacketAt: string | null;
  lastMotionAt?: string | null;
  lastMotionEnergy?: number | null;
  packetFreshnessSec: number;
  connectionStatus: 'CONNECTED' | 'STALE' | 'MISSING' | 'DISCONNECTED';
  supportsTempHumidity: boolean;
  externalTempC: number | null;
  externalHumidityPct: number | null;
  tempBaselineC: number | null;
  tempGradientCPerMin: number | null;
  shockPeakG: number;
  missingPacketStreak: number;
  sourceMode: SourceTag;
}

export interface IrGateEvent {
  id: string;
  timestamp: string;
  gate1TriggeredAt: string | null;
  gate2TriggeredAt: string | null;
  gateSequence: string;
  direction: PassageDirection;
  passageConfirmed: boolean;
  durationMs: number | null;
  matchedToteIds: string[];
  sensorHealth: 'NOMINAL' | 'DEGRADED' | 'FAULT';
  sourceMode: SourceTag;
}

export interface FusionFeatureVector {
  rssiMeanDbm: number;
  rssiMaxDbm: number;
  rssiTimeSlopeDbmPerSec: number;
  readCount: number;
  antennaDiversity: number;
  antennaProgressionScore: number;
  bleMotionEnergy: number;
  blePacketFreshnessSec: number;
  epcBleMappingConfidence: number;
  irGateConfirmed: number;
  irDirectionScore: number;
  phaseDeltaRad: number | null;
  dopplerHz: number | null;
}

export interface SensorReliabilityReport {
  overallScore: number;
  rssiStability: number;
  rfEvidenceScore?: number;
  bleFreshnessScore: number;
  bleMissingPenalty: number;
  gatewayConnectivityScore: number;
  epcBleMappingScore: number;
  irAvailabilityScore: number;
  rfNoiseFloorDbm: number;
  bleMotionAvailable?: boolean;
  bleMappingSource?: 'REGISTERED' | 'CORRELATED' | 'UNPAIRED';
  evidenceWeights?: { tagReads: number; toteMotion: number; dockGate: number };
  possibleReflection?: boolean;
  warnings: string[];
}

export interface FusionPrediction {
  id: string;
  timestamp: string;
  modelVersion: string;
  predictionBasis?: 'TRAINED_GBDT' | 'ABSTAIN_NO_MODEL';
  modelClass?: FusionClassification;
  toteId: string;
  epc: string;
  bleDeviceId: string;
  predictedClass: FusionClassification;
  calibratedConfidence: number;
  confidenceBand?: ConfidenceBand;
  confidenceReasons?: string[];
  classProbabilities: {
    GENUINE_CROSSING: number;
    STATIONARY_STRAY: number;
    UNCERTAIN: number;
  };
  disposition: EventDisposition;
  direction: PassageDirection;
  inferenceLatencyMs: number;
  endToEndLatencyMs: number;
  features: FusionFeatureVector;
  reliability: SensorReliabilityReport;
  supportingEvidence: string[];
  explanation: string;
  groundTruthLabel: 'CROSSING' | 'STATIONARY' | 'UNKNOWN';
  rawRfidBaselineDecision: 'CROSSING' | 'NO_READ';
  deterministicRuleDecision: 'CROSSING' | 'REJECTED';
  sourceMode: SourceTag;
}

export interface ReadQualityForecast {
  toteId: string;
  epc: string;
  predictedMissRiskPct: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  avgRssiDbm: number;
  avgReadCount: number;
  tagOrientationDeg: number;
  rackMultipathFactor: number;
  recommendations: string[];
  rationale: string;
}

export interface TempShockAnomaly {
  id: string;
  timestamp: string;
  toteId: string;
  bleDeviceId: string;
  anomalyType: 'TEMP_EXCURSION' | 'TEMP_GRADIENT' | 'HANDLING_SHOCK' | 'ABNORMAL_ACCEL';
  severity: 'MEDIUM' | 'HIGH' | 'CRITICAL';
  anomalyScore: number;
  measuredValue: number;
  baselineValue: number;
  unit: string;
  measurementScope: 'EXTERNAL_TOTE_MOUNTED_BEACON';
  description: string;
  acknowledged: boolean;
  sourceMode: SourceTag;
}

export interface ExceptionItem {
  id: string;
  timestamp: string;
  toteId: string;
  epc: string;
  predictionId: string;
  reason: string;
  inventoryMismatchRisk: number;
  affectedSkuCount: number;
  confidenceScore: number;
  expectedVerificationMinutes: number;
  rescanRecommended: boolean;
  aiPriorityScore: number;
  fifoRank: number;
  fixedThresholdRank: number;
  recommendedAction: string;
  actionRationale: string;
  status: 'OPEN' | 'VERIFIED_CROSSING' | 'CONFIRMED_STRAY' | 'RESCAN_DISPATCHED';
  resolvedBy: string | null;
  resolvedAt: string | null;
  sourceMode: SourceTag;
}

export interface HardwareDeviceStatus {
  deviceId: string;
  name: string;
  category: 'UHF_RFID_READER' | 'BLE_GATEWAY' | 'IR_OPTICAL_GATE' | 'EDGE_PC' | 'POE_SWITCH';
  ipAddress: string;
  port: number | null;
  protocol: string;
  status: 'CONNECTED' | 'DISCONNECTED' | 'SIMULATED' | 'ERROR';
  lastHeartbeatAt: string | null;
  dataFreshnessSec: number | null;
  lastError: string | null;
  packetCount: number;
  sourceMode: SourceTag;
}

export interface GatewayApisConfig {
  enabled: boolean;
  pollIntervalMs: number;
  historyPollIntervalMs: number;
  rfidLatestUrl: string;
  rfidHistoryUrl: string;
  bleLatestUrl: string;
  bleHistoryUrl: string;
}

export interface HardwareConfig {
  warehouseName?: string;
  operatingMode: OperatingMode;
  rfidReader: {
    readerId: string;
    ipAddress: string;
    port: number;
    protocol: 'LLRP_TCP' | 'HTTP_REST' | 'MQTT_JSON';
    antennasEnabled: AntennaId[];
    supportsPhaseDoppler: boolean;
    pollIntervalMs: number;
  };
  bleGateways: Array<{
    gatewayId: GatewayId;
    ipAddress: string;
    port: number;
    protocol: 'MQTT_JSON' | 'HTTP_WEBHOOK' | 'WEBSOCKET';
    mqttTopic: string;
    zoneLabel: string;
    enabled: boolean;
  }>;
  irSensors: {
    interfaceType: 'MODBUS_TCP' | 'HTTP_GPIO_BRIDGE' | 'SERIAL_USB';
    hostOrDevice: string;
    port: number;
    gate1PinOrRegister: string;
    gate2PinOrRegister: string;
    maxSequenceWindowMs: number;
  };
  gatewayApis: GatewayApisConfig;
  systemSettings: {
    confidenceAcceptThreshold: number;
    confidenceRejectThreshold: number;
    bleStaleThresholdSec: number;
    bleMissingThresholdSec: number;
    shockThresholdG: number;
    tempDeviationThresholdC: number;
    temperatureWarningLimitC?: number | null;
    rfNoiseFloorDbm: number;
  };
}

export type GatewayServiceStatus = 'CONNECTED' | 'STALE' | 'EMPTY' | 'DISCONNECTED' | 'UNAVAILABLE';

export interface GatewayEndpointStatus {
  key: 'rfid_latest' | 'rfid_history' | 'ble_latest' | 'ble_history';
  label: string;
  category: 'UHF_RFID' | 'BLE';
  url: string;
  ok: boolean;
  serviceStatus: GatewayServiceStatus;
  httpStatus: number | null;
  lastFetchedAt: string | null;
  lastSuccessAt: string | null;
  freshnessSec: number | null;
  latencyMs: number | null;
  receivedAt: string | null;
  recordCount: number;
  error: string | null;
  processingError: string | null;
}

export interface GatewayConnectionTest {
  checkedAt: string;
  feeds: Array<Pick<GatewayEndpointStatus, 'key' | 'serviceStatus' | 'receivedAt'>>;
}

export interface LiveRfidRecord {
  epc: string;
  ant: number | null;
  antennaId: AntennaId | null;
  rssiRaw: number | null;
  rssiDbm: number | null;
  count: number | null;
  customcode: string;
  serialno: string;
  timestamp: string;
  rawTimestamp?: string;
  receivedAt: string;
}

export interface LiveRfidHistoryBatch {
  receivedAt: string;
  recordCount: number;
  uniqueEpcs: number;
  antennas: number[];
  serialnos: string[];
  records: LiveRfidRecord[];
}

export type BleFrameKind = 'KSENSOR_IMU' | 'TYPE8_ENV' | 'IBEACON' | 'EDDYSTONE_UID' | 'RAW_ADV';

export interface LiveBleBeaconRecord {
  dmac: string;
  frameType: number;
  frameKind: BleFrameKind;
  frameLabel: string;
  rssiDbm: number | null;
  time: string;
  rawTime?: string;
  receivedAt: string;
  gmac: string;
  vbattMv: number | null;
  tempC: number | null;
  humidityPct: number | null;
  accelX: number | null;
  accelY: number | null;
  accelZ: number | null;
  magG: number | null;
  motionEnergy: number | null;
  uuid: string | null;
  majorId: number | null;
  minorId: number | null;
  refPower: number | null;
  nid: string | null;
  sid: string | null;
  advCnt: number | null;
  secCnt: number | null;
  rawDataHex: string | null;
  hasImu: boolean;
  hasTemp: boolean;
}

export interface LiveBleHistoryBatch {
  receivedAt: string;
  gmac: string;
  totalObjects: number;
  uniqueDmacs: number;
  ksensorCount: number;
  type8Count: number;
  ibeaconCount: number;
  eddystoneCount: number;
}

export interface LiveGatewaySnapshot {
  lastSyncAt: string | null;
  lastSuccessAt: string | null;
  rfidServiceStatus: GatewayServiceStatus;
  bleServiceStatus: GatewayServiceStatus;
  liveUnavailable: boolean;
  endpoints: GatewayEndpointStatus[];
  rfidLatest: {
    receivedAt: string | null;
    serialnos: string[];
    totalReads: number | null;
    uniqueEpcCount: number;
    records: LiveRfidRecord[];
  };
  rfidHistory: {
    count: number;
    maxRecordsRetained: number;
    totalFrames: number;
    uniqueEpcs: string[];
    batches: LiveRfidHistoryBatch[];
    staleFromCache?: boolean;
    lastSuccessAt?: string | null;
  };
  bleLatest: {
    receivedAt: string | null;
    gmac: string | null;
    totalObjects: number;
    uniqueDmacCount: number;
    ksensorCount: number;
    type8Count: number;
    beacons: LiveBleBeaconRecord[];
  };
  bleHistory: {
    count: number;
    maxRecordsRetained: number;
    totalObjects: number;
    uniqueDmacs: string[];
    batches: LiveBleHistoryBatch[];
    staleFromCache?: boolean;
    lastSuccessAt?: string | null;
  };
}

export interface SimulationControlsState {
  running: boolean;
  cartSpeedMps: number;
  gw1Connected: boolean;
  gw2Connected: boolean;
  irSensorsOperational: boolean;
  missingBleTotes: string[];
  rotatedTagTotes: Record<string, number>;
  tempExcursionToteId: string | null;
  tempExcursionDeltaC: number;
  activeCartProgressPct: number;
  lastActionLabel: string;
  cycleCount: number;
}

export interface AnalyticsSummary {
  sampleCount: number;
  sourceMode: SourceTag | 'MIXED';
  modelVersion: string;
  crossingPrecision: number;
  crossingRecall: number;
  falsePositivePerStationaryTagHour: number;
  avgSensorReliability: number;
  expectedCalibrationError: number;
  gatewayDropoutConfidenceDrop: number;
  latencyMs: {
    p50: number;
    p95: number;
    p99: number;
    endToEndAvg: number;
  };
  tempAnomalyPrecision: number;
  shockAnomalyPrecision: number;
  liveMetrics?: {
    totalEvents: number;
    verifiedEvents: number;
    rejectedEvents: number;
    uncertainEvents: number;
    verifiedShare: number;
    rejectedShare: number;
    uncertainShare: number;
    meanConfidence: number;
  };
  calibrationBins: Array<{
    binLabel: string;
    meanPredictedConf: number;
    empiricalAccuracy: number;
    count: number;
  }>;
  methodComparison: Array<{
    method: 'RAW_RFID' | 'DETERMINISTIC_RULE' | 'AI_GBDT_FUSION';
    label: string;
    precision: number;
    recall: number;
    f1Score: number;
    falsePositives: number;
    truePositives: number;
    trueNegatives: number;
    falseNegatives: number;
  }>;
}

export interface OperatorActionLog {
  id: string;
  timestamp: string;
  actionType: string;
  targetId: string;
  details: string;
  operatorName: string;
}

export interface SystemLogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  component: string;
  message: string;
}

export type NotificationRuleType =
  | 'UNCERTAIN_BURST'
  | 'STRAY_SPIKE'
  | 'RSSI_DRIFT'
  | 'GATEWAY_OFFLINE'
  | 'OVERRIDE_RATE_HIGH'
  | 'SHOCK_IMPACT'
  | 'TEMP_EXCURSION';

export interface NotificationRuleConfig {
  ruleId: string;
  ruleType: NotificationRuleType;
  label: string;
  description: string;
  enabled: boolean;
  thresholdValue: number;
  windowMinutes: number;
  severity: 'MEDIUM' | 'HIGH' | 'CRITICAL';
  updatedAt: string;
}

export interface TriggeredNotification {
  id: string;
  ruleId: string;
  ruleType: NotificationRuleType;
  severity: 'MEDIUM' | 'HIGH' | 'CRITICAL';
  title: string;
  message: string;
  measuredValue: number;
  thresholdValue: number;
  sourceMode: SourceTag;
  acknowledged: boolean;
  acknowledgedBy: string | null;
  createdAt: string;
}

export interface BusinessErrorMetrics {
  sampleCount: number;
  labelledCount: number;
  computedAt: string;
  sourceMode: SourceTag | 'MIXED';
  phantomCrossingRate: number | null;
  missedCrossingRate: number | null;
  reviewQueueBurdenPct: number | null;
  strayLeakagePerStationaryHour: number | null;
  reviewRequiredCount: number;
  phantomCount: number;
  missedCount: number;
}

export interface DriftAndOverrideSummary {
  computedAt: string;
  baselineModelVersion: string | null;
  rssiDrift: {
    liveSampleCount: number;
    liveMeanDbm: number | null;
    trainMeanDbm: number | null;
    trainStdDbm: number | null;
    shiftDbm: number | null;
    zScore: number | null;
    psi: number | null;
    status: 'NO_BASELINE' | 'INSUFFICIENT_LIVE_DATA' | 'NOMINAL' | 'MODERATE_SHIFT' | 'SEVERE_DRIFT';
    bins: Array<{ label: string; trainShare: number; liveShare: number }>;
  };
  overrides: {
    totalResolutions: number;
    disagreementCount: number;
    overrideRatePct: number | null;
    verifiedCrossingsByOperator: number;
    confirmedStraysByOperator: number;
    rescanDispatchedCount: number;
    recentOverrides: Array<{
      id: string;
      timestamp: string;
      toteId: string;
      aiPredictedClass: string;
      aiConfidence: number;
      operatorDecision: string;
      operatorName: string;
    }>;
  };
}

export interface DecisionActivity {
  from: string;
  to: string;
  buckets: Array<{
    start: number;
    end: number;
    all: number;
    ACCEPTED: number;
    REJECTED: number;
    REVIEW_REQUIRED: number;
  }>;
  summary: {
    total: number;
    accepted: number;
    rejected: number;
    review: number;
    meanModelConfidencePct: number | null;
    meanReliabilityPct: number | null;
    meanLatencyMs: number | null;
  };
}

export interface InventoryChangeBucket {
  start: number;
  end: number;
  totes: Array<{ toteId: string; added: number; moved: number }>;
}

export interface WarehouseMonitoring {
  sensors?: Array<{ deviceId: string; name: string; status: 'READY' | 'INTERMITTENT' | 'MISSING' | 'WAITING'; freshBeacons?: number; knownBeacons?: number }>;
  movement?: Array<{ toteId: string; state: 'MOVING' | 'STATIONARY' | 'UNCLEAR' }>;
  readPattern: {
    status: 'COLLECTING' | 'STABLE' | 'CHANGED';
    antennaId?: AntennaId;
    changePoints?: number;
  };
  temperature: {
    monitoredTotes: number;
    warnings: Array<{ toteId: string; temperatureC: number; warningLevelC: number; minutesToWarning: number }>;
  };
  possibleCrossings: Array<{ toteId: string; epc: string; observedAt: string }>;
}

export interface DashboardSnapshot {
  updateTransport?: 'polling';
  monitoring?: WarehouseMonitoring;
  operatingMode: OperatingMode;
  systemStatus: SystemConnectivityStatus;
  modelVersion: string;
  activeModelStatus: {
    modelVersion: string;
    modelName: string;
    isTrainedModel: boolean;
    algorithm: string;
    trainedAt: string | null;
    warning: string | null;
  };
  generatedAt: string;
  kpis: {
    totalRegisteredTotes: number;
    movingTotes: number;
    stationaryTotes: number;
    totalRfidReads: number;
    verifiedPortalCrossings: number;
    rejectedRfidEvents: number;
    suspectedFalseReads: number;
    bleGatewayStatus: string;
    rfidReaderStatus: string;
    irSensorStatus: string;
    activeAnomalies: number;
    aiClassificationConfidence: number;
    openExceptions: number;
  };
  totes: ToteRecord[];
  liveObservedEpcs?: string[];
  inventoryChanges?: InventoryChangeBucket[];
  bleBeacons: BleBeaconState[];
  rfidObservations: RfidObservation[];
  irEvents: IrGateEvent[];
  predictions: FusionPrediction[];
  decisionActivity?: DecisionActivity;
  readQualityForecasts: ReadQualityForecast[];
  anomalies: TempShockAnomaly[];
  exceptions: ExceptionItem[];
  inspections: InspectionRecord[];
  hardwareDevices: HardwareDeviceStatus[];
  hardwareConfig: HardwareConfig;
  simulationState: SimulationControlsState | null;
  analytics: AnalyticsSummary;
  businessMetrics: BusinessErrorMetrics;
  driftSummary: DriftAndOverrideSummary;
  notificationRules: NotificationRuleConfig[];
  notifications: TriggeredNotification[];
  timelineSeries: Array<{
    bucketLabel: string;
    timestampIso?: string;
    verifiedCrossings: number;
    rejectedStrays: number;
    uncertainEvents: number;
    rawRfidReads: number;
  }>;
  antennaDistribution: Array<{
    antennaId: AntennaId;
    label: string;
    movingReads: number;
    stationaryStrayReads: number;
    avgRssiDbm: number | null;
  }>;
  operatorActions: OperatorActionLog[];
  systemLogs: SystemLogEntry[];
  liveGateway: LiveGatewaySnapshot;
}

export type GroundTruthClassLabel = 'GENUINE_CROSSING' | 'STATIONARY_STRAY' | 'UNCERTAIN';
export type ModelLifecycleStatus = 'NOT_TRAINED' | 'TRAINING' | 'TRAINED' | 'FAILED';
export type ValidationStatus = 'VALID' | 'INCOMPLETE_SENSORS' | 'INVALID';
export type MlOperatorRole = 'ADMIN' | 'MANAGER' | 'OPERATOR' | 'ML_ENGINEER' | 'VIEWER';

export interface SensorObservationFeatures {
  rssiMeanDbm: number | null;
  rssiMaxDbm: number | null;
  rssiTimeSlopeDbmPerSec: number | null;
  readCount: number;
  antennaDiversity: number;
  antennaProgressionScore: number;
  bleMotionEnergy: number | null;
  blePacketFreshnessSec: number | null;
  epcBleMappingConfidence: number | null;
  irGateConfirmed: number | null;
  irDirectionScore: number | null;
  phaseDeltaRad: number | null;
  dopplerHz: number | null;
}

export interface GroundTruthLabelRecord {
  id: string;
  eventId: string;
  toteId: string;
  verifiedPhysicalCondition: string;
  assignedLabel: GroundTruthClassLabel;
  operatorId: string;
  operatorName: string;
  labelTimestamp: string;
  supportingEvidence: string;
  reviewNotes: string;
  updatedAt: string;
}

export interface LabelAuditRecord {
  id: string;
  eventId: string;
  previousLabel: GroundTruthClassLabel | null;
  newLabel: GroundTruthClassLabel;
  previousCondition: string | null;
  newCondition: string;
  operatorId: string;
  operatorName: string;
  changedAt: string;
  reason: string;
}

export interface SensorObservationRecord {
  datasetId: string;
  eventId: string;
  toteId: string;
  sourceMode: SourceTag;
  dataSource: string;
  collectionDate: string;
  testRunId: string | null;
  validationStatus: ValidationStatus;
  missingFields: string[];
  // UHF RFID raw fields
  rfidEpc: string;
  rfidRssiMeanDbm: number | null;
  rfidRssiMaxDbm: number | null;
  rfidReadCount: number | null;
  rfidAntennaId: string | null;
  rfidAntennaSequence: string | null;
  rfidReaderId: string | null;
  rfidFirstSeenAt: string | null;
  rfidLastSeenAt: string | null;
  // BLE raw fields (strictly null when unavailable)
  bleDeviceId: string | null;
  blePairedToteId: string | null;
  bleAccelX: number | null;
  bleAccelY: number | null;
  bleAccelZ: number | null;
  bleMotionEnergy: number | null;
  bleMotionEventAt: string | null;
  blePacketFreshnessSec: number | null;
  bleConnectionStatus: string | null;
  // IR Gate raw fields (strictly null when unavailable)
  irGate1Triggered: boolean | null;
  irGate2Triggered: boolean | null;
  irGateSequence: string | null;
  irDirection: string | null;
  irGate1Timestamp: string | null;
  irGate2Timestamp: string | null;
  irPassageConfirmed: boolean | null;
  // Sensor association fields
  epcBleMappingConfidence: number | null;
  sensorSyncStatus: string;
  // Extracted feature vector (missing values remain null)
  features: SensorObservationFeatures;
  // Reference-only AI prediction snapshot (never auto-copied to ground truth)
  aiReferencePrediction: FusionClassification | null;
  aiReferenceConfidence: number | null;
  aiReferenceModelVersion: string | null;
  // Optional ground truth & split info
  groundTruth: GroundTruthLabelRecord | null;
  splitAssignment: 'TRAIN' | 'VALIDATION' | 'TEST' | null;
  createdAt: string;
}

export interface TrainingDatasetManifest {
  datasetVersionId: string;
  createdAt: string;
  createdBy: string;
  sourceFilter: 'LIVE_HARDWARE';
  totalEligibleRecords: number;
  trainCount: number;
  validationCount: number;
  testCount: number;
  classDistribution: Record<GroundTruthClassLabel, number>;
  groupSplitBy: string;
  leakageVerified: boolean;
  notes: string;
}

export interface ClassMetricBreakdown {
  label: GroundTruthClassLabel;
  support: number;
  precision: number;
  recall: number;
  f1Score: number;
}

export interface WilsonConfidenceInterval {
  estimate: number;
  lower: number;
  upper: number;
  sampleCount: number;
}

export interface BaselineComparisonMetric {
  baselineId: 'MAJORITY_CLASS' | 'RAW_UHF_RFID' | 'DETERMINISTIC_RF_IR' | 'TRAINED_GBDT';
  label: string;
  sampleCount: number;
  accuracy: number;
  accuracyCi95: WilsonConfidenceInterval;
  macroF1: number;
  far: number;
  frr: number;
}

export interface AbstentionPoint {
  confidenceThreshold: number;
  coverage: number;
  acceptedCount: number;
  totalCount: number;
  accuracyOnAccepted: number | null;
  macroF1OnAccepted: number | null;
}

export interface RobustnessScenarioMetric {
  scenarioId: 'CLEAN' | 'RSSI_NOISE_4DB' | 'BLE_DROPOUT' | 'IR_DROPOUT';
  label: string;
  sampleCount: number;
  accuracy: number;
  macroF1: number;
  far: number;
  frr: number;
  accuracyDelta: number;
}

export interface WeeklyModelCard {
  generatedAt: string;
  weekWindow: string;
  modelVersion: string | null;
  modelName: string;
  modelStatus: ModelLifecycleStatus;
  evaluationDate: string | null;
  testSampleCount: number;
  datasetVersionId: string | null;
  groupSplitBy: string | null;
  metricsSummary: {
    accuracy: number | null;
    accuracyCi95: WilsonConfidenceInterval | null;
    macroF1: number | null;
    far: number | null;
    frr: number | null;
    ece: number | null;
    brierScore: number | null;
  };
  baselineSummary: BaselineComparisonMetric[];
  robustnessSummary: RobustnessScenarioMetric[];
  driftAndOverrides: DriftAndOverrideSummary;
  limitationsAndNotes: string[];
  markdownReport: string;
}

export interface ModelEvaluationMetrics {
  id: string;
  modelVersion: string;
  runId: string;
  splitName: 'VALIDATION' | 'TEST';
  sampleCount: number;
  accuracy: number;
  macroPrecision: number;
  macroRecall: number;
  macroF1: number;
  falseAcceptanceRate: number;
  falseRejectionRate: number;
  confusionMatrix: {
    labels: GroundTruthClassLabel[];
    matrix: number[][];
  };
  perClass: ClassMetricBreakdown[];
  confidenceIntervals?: {
    accuracy: WilsonConfidenceInterval;
    far: WilsonConfidenceInterval;
    frr: WilsonConfidenceInterval;
  };
  brierScore?: number;
  ece?: number;
  calibrationBins?: Array<{
    binLabel: string;
    meanPredictedConf: number;
    empiricalAccuracy: number;
    count: number;
  }>;
  baselines?: BaselineComparisonMetric[];
  abstentionCurve?: AbstentionPoint[];
  robustnessScenarios?: RobustnessScenarioMetric[];
  evaluatedAt: string;
}

export interface TrainingHyperparameters {
  nEstimators: number;
  learningRate: number;
  maxDepth: number;
  l2Regularization: number;
  minSamplesLeaf: number;
  trainRatio: number;
  valRatio: number;
  testRatio: number;
  tuneHyperparameters: boolean;
}

export interface TrainingRunRecord {
  runId: string;
  datasetVersionId: string;
  modelName: string;
  modelVersion: string | null;
  status: 'TRAINING' | 'TRAINED' | 'FAILED';
  startedAt: string;
  completedAt: string | null;
  triggeredBy: string;
  hyperparameters: TrainingHyperparameters;
  trainCount: number;
  valCount: number;
  testCount: number;
  errorMessage: string | null;
  validationAccuracy: number | null;
  testAccuracy: number | null;
  testMacroF1: number | null;
  notes: string;
}

export interface ModelVersionRecord {
  modelVersion: string;
  modelName: string;
  runId: string;
  datasetVersionId: string;
  algorithm: string;
  artifactPath: string;
  trainedAt: string;
  trainedBy: string;
  status: 'TRAINED' | 'DEPLOYED' | 'ARCHIVED';
  featureNames: string[];
  classLabels: GroundTruthClassLabel[];
  hyperparameters: TrainingHyperparameters;
  validationMetrics: ModelEvaluationMetrics | null;
  testMetrics: ModelEvaluationMetrics | null;
}

export interface ModelDeploymentRecord {
  id: string;
  modelVersion: string;
  action: 'DEPLOY' | 'ROLLBACK' | 'UNDEPLOY';
  previousModelVersion: string | null;
  deployedBy: string;
  deployedAt: string;
  reason: string;
}

export interface MlAuthSessionInfo {
  authenticated: boolean;
  operatorId: string | null;
  operatorName: string | null;
  email: string | null;
  role: MlOperatorRole;
  effectiveViewRole?: UserRole;
  authProvider: 'LOCAL_OPERATOR' | 'ANONYMOUS';
  canLabel: boolean;
  canManage: boolean;
  canTrain: boolean;
  canDeploy: boolean;
}

export interface TrainingOverviewSnapshot {
  currentModelName: string;
  currentModelVersion: string;
  deployedModelVersion: string | null;
  isBaselineModel: boolean;
  modelStatus: ModelLifecycleStatus;
  evaluationStatus: 'NOT_EVALUATED' | 'EVALUATED' | 'FAILED';
  lastTrainingDate: string | null;
  counts: {
    totalRealRecords: number;
    labelledRealRecords: number;
    unlabelledRealRecords: number;
    simulatedIsolatedCount: number;
    trainSize: number;
    validationSize: number;
    testSize: number;
    missingBleCount: number;
    missingIrCount: number;
  };
  readiness: {
    minRequiredLabelled: number;
    minRequiredClasses: number;
    distinctClassesPresent: GroundTruthClassLabel[];
    classCounts: Record<GroundTruthClassLabel, number>;
    canPrepareDataset: boolean;
    canTrainModel: boolean;
    blockers: string[];
  };
  latestRun: TrainingRunRecord | null;
  latestDatasetManifest: TrainingDatasetManifest | null;
  models: ModelVersionRecord[];
  runs: TrainingRunRecord[];
  deployments: ModelDeploymentRecord[];
}

