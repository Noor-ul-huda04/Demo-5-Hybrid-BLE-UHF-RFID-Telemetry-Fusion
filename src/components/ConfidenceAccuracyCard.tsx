import { CheckCircle2, Gauge } from 'lucide-react';
import type { FusionPrediction } from '../types/telemetry.ts';
import { formatPercent, percentage } from '../lib/fusionMetrics.ts';

const confidenceRanges = [
  { label: 'Below 60%', upper: 0.6 },
  { label: '60–<75%', upper: 0.75 },
  { label: '75–<90%', upper: 0.9 },
  { label: '90–100%', upper: Infinity },
];

function isCorrect(event: FusionPrediction) {
  return (event.groundTruthLabel === 'CROSSING' && event.predictedClass === 'GENUINE_CROSSING') ||
    (event.groundTruthLabel === 'STATIONARY' && event.predictedClass === 'STATIONARY_STRAY');
}

export function ConfidenceAccuracyCard({ events, isLive }: { events: readonly FusionPrediction[]; isLive: boolean }) {
  const scored = events.filter((event) => event.predictionBasis === 'TRAINED_GBDT' &&
    Number.isFinite(event.calibratedConfidence) && event.calibratedConfidence >= 0 && event.calibratedConfidence <= 1);
  const verified = scored.filter(({ groundTruthLabel }) => groundTruthLabel === 'CROSSING' || groundTruthLabel === 'STATIONARY');
  // Compare confidence and accuracy over the same verified decisions when available.
  const comparison = verified.length > 0;
  const checkedLabel = isLive ? 'verified' : 'simulated';
  const chartEvents = comparison ? verified : scored;
  const confidence = percentage(chartEvents.reduce((sum, event) => sum + event.calibratedConfidence, 0), chartEvents.length);
  const correct = verified.filter(isCorrect).length;
  const accuracy = percentage(correct, verified.length);
  const bins = confidenceRanges.map((range, index) => {
    const lower = confidenceRanges[index - 1]?.upper ?? 0;
    const items = chartEvents.filter(({ calibratedConfidence }) => calibratedConfidence >= lower && calibratedConfidence < range.upper);
    return {
      label: range.label,
      count: items.length,
      share: percentage(items.length, chartEvents.length) ?? 0,
      confidence: percentage(items.reduce((sum, item) => sum + item.calibratedConfidence, 0), items.length) ?? 0,
      accuracy: percentage(items.filter(isCorrect).length, items.length) ?? 0,
    };
  });

  return (
    <section className="warehouse-panel warehouse-card space-y-5" aria-labelledby="confidence-accuracy-title">
      <h2 id="confidence-accuracy-title" className="warehouse-section-title">Confidence and accuracy</h2>

      <div className="grid gap-5 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 lg:content-start">
          <div className="rounded-2xl border border-accent/15 bg-accent-tint/55 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-accent">
              <Gauge className="size-4 shrink-0" aria-hidden="true" />
              Average confidence
            </div>
            <p className="mt-2 text-3xl leading-tight font-semibold tracking-tight text-ink tabular-nums">
              {formatPercent(confidence)}
            </p>
            <p className="mt-1 text-caption text-slate-600">
              {chartEvents.length.toLocaleString()} {comparison ? checkedLabel : 'scored'} {chartEvents.length === 1 ? 'decision' : 'decisions'}
            </p>
          </div>

          <div className={`rounded-2xl border p-4 ${comparison ? 'border-emerald-200 bg-emerald-50/70' : 'border-outline bg-inset'}`}>
            <div className={`flex items-center gap-2 text-xs font-semibold ${comparison ? 'text-emerald-700' : 'text-slate-700'}`}>
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              {isLive ? 'Verified accuracy' : 'Demo accuracy'}
            </div>
            <p className="mt-2 text-3xl leading-tight font-semibold tracking-tight text-ink tabular-nums">
              {formatPercent(accuracy)}
            </p>
            <p className="mt-1 text-caption text-slate-600">
              {comparison ? `${correct.toLocaleString()} correct out of ${verified.length.toLocaleString()}` : isLive ? 'Awaiting verified decisions' : 'Awaiting scored demo decisions'}
            </p>
          </div>
        </div>

        <figure className="min-w-0 rounded-2xl border border-outline bg-inset/50 p-4 sm:p-5">
          <figcaption className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="warehouse-subsection-title">{comparison ? 'By confidence range' : 'Confidence distribution'}</h3>
            {comparison && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-slate-600">
                <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-accent" />Confidence</span>
                <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-emerald-600" />Accuracy</span>
              </div>
            )}
          </figcaption>

          {comparison ? (
            <ul className="space-y-3">
              {bins.filter((bin) => bin.count > 0).map((bin) => (
                <li key={bin.label} className="rounded-xl border border-outline bg-white px-3.5 py-2.5">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-caption">
                    <span className="font-semibold text-ink">{bin.label}</span>
                    <span className="text-slate-600 tabular-nums">{bin.count} {checkedLabel} {bin.count === 1 ? 'decision' : 'decisions'}</span>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_4rem] items-center gap-x-2 gap-y-1">
                    <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-selected"><div className="h-full rounded-full bg-accent" style={{ width: `${bin.confidence}%` }} /></div>
                    <span className="text-right text-caption font-semibold text-accent tabular-nums"><span className="sr-only">Confidence </span>{formatPercent(bin.confidence)}</span>
                    <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-selected"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${bin.accuracy}%` }} /></div>
                    <span className="text-right text-caption font-semibold text-emerald-700 tabular-nums"><span className="sr-only">Accuracy </span>{formatPercent(bin.accuracy)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : scored.length > 0 ? (
            <ul className="grid grid-cols-4 gap-2 text-center sm:gap-4" aria-label="Share of scored decisions by confidence range">
              {bins.map((bin) => (
                <li key={bin.label} className="min-w-0 space-y-2">
                  <div className="flex h-32 items-end rounded-lg bg-accent-tint/65 px-2 sm:px-4">
                    <div
                      aria-hidden="true"
                      className="mx-auto w-full max-w-16 rounded-t-md bg-linear-to-t from-accent to-accent/65 transition-[height] motion-reduce:transition-none"
                      style={{ height: `${bin.share}%` }}
                    />
                  </div>
                  <div className="text-caption font-semibold text-ink tabular-nums">{formatPercent(bin.share)}</div>
                  <div className="text-caption text-slate-600">{bin.label}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-outline bg-white px-4 py-6 text-center text-xs text-slate-600">
              No confidence scores in this time range.
            </p>
          )}
        </figure>
      </div>
    </section>
  );
}
