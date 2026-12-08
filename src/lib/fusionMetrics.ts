import type { FusionClassification, FusionPrediction } from '../types/telemetry.ts';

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
  return value === null ? '—' : `${value.toFixed(1)}%`;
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
    if (event.predictionBasis === 'TRAINED_GBDT') {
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
