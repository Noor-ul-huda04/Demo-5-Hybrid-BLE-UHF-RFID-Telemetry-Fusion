import { useState } from 'react';
import { CheckCircle2, Gauge } from 'lucide-react';
import type { ExceptionItem, FusionPrediction } from '../types/telemetry.ts';
import { formatPercent, isScoredDecision, percentage } from '../lib/fusionMetrics.ts';

const confidenceRanges = [
  { label: 'Below 60%', upper: 0.6 },
  { label: '60 to <75%', upper: 0.75 },
  { label: '75 to <90%', upper: 0.9 },
  { label: '90 to <95%', upper: 0.95 },
  { label: '95 to 100%', upper: Infinity },
];

export function ConfidenceAccuracyCard({
  events,
  exceptions,
  isLive,
}: {
  events: readonly FusionPrediction[];
  exceptions: readonly ExceptionItem[];
  isLive: boolean;
}) {
  const [view, setView] = useState<'comparison' | 'distribution'>('comparison');
  const scored = events.filter(isScoredDecision);
  const reviews = new Map<string, { label: 'CROSSING' | 'STATIONARY'; time: string }>();
  if (isLive) {
    for (const review of exceptions) {
      if (review.sourceMode !== 'LIVE_HARDWARE' || !review.resolvedAt) continue;
      if (review.status !== 'VERIFIED_CROSSING' && review.status !== 'CONFIRMED_STRAY') continue;
      const previous = reviews.get(review.predictionId);
      if (!previous || review.resolvedAt > previous.time) {
        reviews.set(review.predictionId, {
          label: review.status === 'VERIFIED_CROSSING' ? 'CROSSING' : 'STATIONARY',
          time: review.resolvedAt,
        });
      }
    }
  }
  const verified = scored.flatMap((event) => {
    const label = event.groundTruthLabel === 'UNKNOWN' ? reviews.get(event.id)?.label : event.groundTruthLabel;
    if (!label) return [];
    const expected = label === 'CROSSING' ? 'GENUINE_CROSSING' : 'STATIONARY_STRAY';
    return [{ event, correct: event.predictedClass === expected }];
  });

  const canCompare = verified.length > 0;
  const comparison = canCompare && view === 'comparison';
  const scores = scored.map((event) => event.calibratedConfidence);
  const confidence = percentage(scores.reduce((sum, score) => sum + score, 0), scores.length);
  const scoreMin = scores.length ? Math.min(...scores) : null;
  const scoreMax = scores.length ? Math.max(...scores) : null;
  const correct = verified.filter((entry) => entry.correct).length;
  const accuracy = percentage(correct, verified.length);
  const bins = confidenceRanges.map((range, index) => {
    const lower = confidenceRanges[index - 1]?.upper ?? 0;
    const inBin = (event: FusionPrediction) => event.calibratedConfidence >= lower && event.calibratedConfidence < range.upper;
    const items = scored.filter(inBin);
    const checked = verified.filter(({ event }) => inBin(event));
    const correctInBin = checked.filter((entry) => entry.correct).length;
    return {
      label: range.label,
      count: items.length,
      share: percentage(items.length, scored.length) ?? 0,
      checked: checked.length,
      correct: correctInBin,
      confidence: percentage(checked.reduce((sum, { event }) => sum + event.calibratedConfidence, 0), checked.length) ?? 0,
      accuracy: percentage(correctInBin, checked.length) ?? 0,
    };
  });

  return (
    <section className="warehouse-panel warehouse-card space-y-5 lg:space-y-6" aria-labelledby="confidence-accuracy-title">
      <h2 id="confidence-accuracy-title" className="warehouse-section-title">Confidence and accuracy</h2>

      <div className="space-y-4">
        <dl className="grid gap-3 sm:grid-cols-2 sm:gap-4">
          <div className="min-w-0 rounded-xl border border-outline bg-white px-4 py-4 sm:px-5">
            <dt className="flex items-center gap-2.5 text-xs font-semibold text-ink">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-selected text-accent">
                <Gauge className="size-4" aria-hidden="true" />
              </span>
              Average confidence
            </dt>
            <dd className="mt-2.5 tabular-nums">
              <p className="text-3xl leading-none font-semibold tracking-tight text-ink">{formatPercent(confidence)}</p>
              <p className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 text-caption text-slate-600">
                <span>{scored.length.toLocaleString()} scored {scored.length === 1 ? 'decision' : 'decisions'}</span>
                {scoreMin !== null && scoreMax !== null && (
                  <span>
                    {scoreMin === scoreMax
                      ? 'Same score across the sample'
                      : `Range ${(scoreMin * 100).toFixed(2)}% to ${(scoreMax * 100).toFixed(2)}%`}
                  </span>
                )}
              </p>
            </dd>
          </div>

          <div className="min-w-0 rounded-xl border border-outline bg-white px-4 py-4 sm:px-5">
            <dt className="flex items-center gap-2.5 text-xs font-semibold text-ink">
              <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${isLive ? 'bg-emerald-50 text-emerald-700' : 'bg-gold-tint text-gold-ink'}`}>
                <CheckCircle2 className="size-4" aria-hidden="true" />
              </span>
              {isLive ? 'Verified sample accuracy' : 'Demo label agreement'}
            </dt>
            <dd className="mt-2.5 tabular-nums">
              <p className="text-3xl leading-none font-semibold tracking-tight text-ink">{formatPercent(accuracy)}</p>
              <p className="mt-2 text-caption text-slate-600">
                {canCompare
                  ? `${correct.toLocaleString()} of ${verified.length.toLocaleString()} ${isLive ? 'verified classifications ' : ''}matched`
                  : isLive ? 'Awaiting verified decisions' : 'Awaiting labeled Demo decisions'}
              </p>
            </dd>
          </div>
        </dl>

        <figure className="min-w-0 overflow-hidden rounded-xl border border-outline bg-white">
          <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-outline bg-canvas px-4 py-3 sm:px-5">
            <h3 className="warehouse-subsection-title">{comparison ? 'Agreement by confidence range' : 'Confidence distribution'}</h3>
            {canCompare && (
              <div role="group" aria-label="Confidence chart view" className="warehouse-toggle-group inline-flex flex-wrap text-caption">
                <button className="warehouse-toggle-option" type="button" aria-pressed={comparison} onClick={() => setView('comparison')}>Agreement</button>
                <button className="warehouse-toggle-option" type="button" aria-pressed={!comparison} onClick={() => setView('distribution')}>Distribution</button>
              </div>
            )}
            {comparison && (
              <div className="flex basis-full flex-wrap gap-x-4 gap-y-1 text-caption text-slate-600">
                <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-accent" />Confidence</span>
                <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-emerald-600" />Accuracy</span>
              </div>
            )}
          </figcaption>

          {comparison ? (
            <ul className="divide-y divide-outline">
              {bins.filter((bin) => bin.checked > 0).map((bin) => (
                <li key={bin.label} className="grid gap-2.5 px-4 py-3 sm:px-5 md:grid-cols-[minmax(9rem,1fr)_minmax(0,3fr)] md:items-center md:gap-5">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-caption md:flex-col">
                    <span className="font-semibold text-ink">{bin.label}</span>
                    <span className="text-slate-600 tabular-nums">{bin.correct} of {bin.checked} matched</span>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-x-3 gap-y-1.5">
                    <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-selected"><div className="h-full rounded-full bg-accent" style={{ width: `${bin.confidence}%` }} /></div>
                    <span className="text-right text-caption font-semibold text-accent tabular-nums"><span className="sr-only">Confidence </span>{formatPercent(bin.confidence)}</span>
                    <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-selected"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${bin.accuracy}%` }} /></div>
                    <span className="text-right text-caption font-semibold text-emerald-700 tabular-nums"><span className="sr-only">Accuracy </span>{formatPercent(bin.accuracy)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : scored.length > 0 ? (
            <ul className="divide-y divide-outline" aria-label="Share of scored decisions by confidence range">
              {bins.map((bin) => (
                <li key={bin.label} className="grid grid-cols-[minmax(4.5rem,1fr)_minmax(2.5rem,3fr)_auto] items-center gap-3 px-4 py-3 text-caption sm:gap-5 sm:px-5">
                  <span className="text-slate-600">{bin.label}</span>
                  <div className="h-2.5 overflow-hidden rounded-full bg-selected">
                    <div
                      aria-hidden="true"
                      className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none"
                      style={{ width: `${bin.share}%` }}
                    />
                  </div>
                  <span className="text-right font-semibold text-ink tabular-nums">{bin.count} · {formatPercent(bin.share)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-8 text-center text-xs text-slate-600">
              No confidence scores in this time range.
            </p>
          )}
        </figure>
      </div>
    </section>
  );
}
