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

export function percentage(part: number, total: number): number | null {
  return total > 0 ? 100 * part / total : null;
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
