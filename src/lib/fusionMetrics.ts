import type { DecisionActivity, FusionClassification, FusionPrediction } from '../types/telemetry.ts';

export const fusionClassLabels: Record<FusionClassification, string> = {
  GENUINE_CROSSING: 'Crossing',
  STATIONARY_STRAY: 'Stationary read',
  UNCERTAIN: 'Uncertain',
};

export function decisionLabel(disposition: FusionPrediction['disposition']): string {
  if (disposition === 'ACCEPTED') return 'Crossing accepted';
  if (disposition === 'REJECTED') return 'Read rejected';
  return 'Review required';
}

export function decisionReason(event: FusionPrediction): string {
  if (event.disposition === 'ACCEPTED') {
    return event.features.irGateConfirmed > 0
      ? 'The gate confirmed a passage.'
      : 'The readings support a crossing.';
  }
  if (event.disposition === 'REJECTED') return 'The read looked like a stationary tag.';
  if (event.predictionBasis === 'ABSTAIN_NO_MODEL') return 'Automatic checks were unavailable.';
  if (event.features.readCount === 0) return 'No RFID reads were available.';
  if (event.reliability.bleMotionAvailable === false) return 'Motion readings were unavailable.';
  return 'The readings did not clearly confirm a crossing.';
}

export function decisionReasonDetail(event: FusionPrediction): string {
  const { features, reliability } = event;
  const gateDetectedPassage = features.irGateConfirmed > 0;
  const gateAvailable = reliability.irAvailabilityScore === 1;
  const hasMotionReadings = reliability.bleMotionAvailable !== false && features.blePacketFreshnessSec < 999;
  const motionDetected = hasMotionReadings && features.bleMotionEnergy > 0.12;

  if (event.disposition === 'ACCEPTED') {
    if (gateDetectedPassage && motionDetected) return 'The motion readings showed movement and the gate registered a passage during the same event.';
    if (gateDetectedPassage) return 'The gate registered a passage during this event.';
    if (motionDetected) return 'The tag reads and recorded movement supported a crossing. No gate passage was confirmed for this event.';
    return 'The available readings supported a crossing. Motion or gate confirmation was limited for this event.';
  }

  if (event.disposition === 'REJECTED') {
    if (gateDetectedPassage) return 'The gate recorded a passage during this event. The readings for this tag still matched a stationary read, so it was excluded from the crossing count.';
    if (hasMotionReadings && !motionDetected && gateAvailable) return 'BLE showed little movement and the gate recorded no passage. This read was excluded from the crossing count.';
    return 'The readings for this tag matched a stationary read, so it was excluded from the crossing count.';
  }

  if (event.predictionBasis === 'ABSTAIN_NO_MODEL') return 'An operator must verify the event before it can be confirmed as a crossing or a stationary read.';
  if (features.readCount === 0) return 'There was no tag read to associate with a passage. Scan the tote again or verify it manually.';
  if (!hasMotionReadings) return 'RFID detected the tag, but the motion readings needed to check whether the tote moved were unavailable. Verify the movement before counting a crossing.';
  if (gateDetectedPassage) return 'The gate recorded a passage, but the readings did not clearly link this tote to it. Verify that the tote went through.';
  return gateAvailable
    ? 'The tag was detected, but the gate recorded no passage and the readings were inconclusive. Verify the tote’s movement.'
    : 'The tag was detected while gate data was unavailable. The remaining readings were inconclusive, so the event needs verification.';
}

export function percentage(part: number, total: number): number | null {
  return total > 0 ? 100 * part / total : null;
}

export function buildAnalyticsBreakdowns(events: readonly FusionPrediction[]) {
  const directions = [
    { label: 'Inbound', count: 0 },
    { label: 'Outbound', count: 0 },
    { label: 'Direction unknown', count: 0 },
  ];
  const reviews = new Map<string, number>();
  for (const event of events) {
    if (event.disposition === 'ACCEPTED') {
      const index = event.direction === 'INBOUND' ? 0 : event.direction === 'OUTBOUND' ? 1 : 2;
      directions[index].count++;
    } else if (event.disposition === 'REVIEW_REQUIRED') {
      const label = event.toteId || 'Unknown tote';
      reviews.set(label, (reviews.get(label) ?? 0) + 1);
    }
  }
  const ranked = [...reviews].map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const reviewsByTote = ranked.slice(0, 5);
  const otherTotes = ranked.slice(5);
  const otherReviews = otherTotes.reduce((sum, row) => sum + row.count, 0);
  return { directions, reviewsByTote, otherTotes, otherReviews };
}

export function formatPercent(value: number | null): string {
  return value === null ? 'N/A' : `${value.toFixed(1)}%`;
}

export function isScoredDecision(event: FusionPrediction): boolean {
  const score = event.calibratedConfidence;
  return event.predictionBasis === 'TRAINED_GBDT' && Number.isFinite(score) && score >= 0 && score <= 1;
}

export function formatConfidenceScore(event: FusionPrediction): string {
  return isScoredDecision(event) ? `${(event.calibratedConfidence * 100).toFixed(2)}%` : 'N/A';
}

export function summarizeFusionDecisions(events: readonly FusionPrediction[]) {
  let accepted = 0;
  let rejected = 0;
  let modelEvents = 0;
  let confidenceSum = 0;
  let reliabilitySum = 0;
  let latencySum = 0;
  for (const event of events) {
    if (event.disposition === 'ACCEPTED') accepted++;
    if (event.disposition === 'REJECTED') rejected++;
    if (isScoredDecision(event)) {
      modelEvents++;
      confidenceSum += event.calibratedConfidence;
    }
    reliabilitySum += event.reliability.overallScore;
    latencySum += event.endToEndLatencyMs;
  }
  const total = events.length;
  return {
    total,
    accepted,
    rejected,
    review: total - accepted - rejected,
    modelEvents,
    meanModelConfidencePct: percentage(confidenceSum, modelEvents),
    meanReliabilityPct: percentage(reliabilitySum, total),
    meanLatencyMs: total > 0 ? latencySum / total : null,
  };
}

export function buildRecentDecisionActivity(events: readonly FusionPrediction[]): DecisionActivity | undefined {
  const datedEvents = events
    .map((event) => ({ event, time: Date.parse(event.timestamp) }))
    .filter(({ time }) => Number.isFinite(time));
  if (!datedEvents.length) return undefined;

  const first = Math.min(...datedEvents.map(({ time }) => time));
  const last = Math.max(...datedEvents.map(({ time }) => time));
  const maxBuckets = 8;
  const bucketDuration = Math.max(1000, Math.ceil((last - first + 1) / (maxBuckets * 1000)) * 1000);
  const bucketCount = Math.floor((last - first) / bucketDuration) + 1;
  const buckets = Array.from({ length: bucketCount }, (_, i) => ({
    start: first + i * bucketDuration,
    end: Math.min(last, first + (i + 1) * bucketDuration - 1),
    all: 0,
    ACCEPTED: 0,
    REJECTED: 0,
    REVIEW_REQUIRED: 0,
  }));
  for (const { event, time } of datedEvents) {
    const bucket = buckets[Math.floor((time - first) / bucketDuration)];
    bucket.all++;
    bucket[event.disposition]++;
  }
  return {
    from: new Date(first).toISOString(),
    to: new Date(last).toISOString(),
    buckets,
    summary: summarizeFusionDecisions(datedEvents.map(({ event }) => event)),
  };
}
