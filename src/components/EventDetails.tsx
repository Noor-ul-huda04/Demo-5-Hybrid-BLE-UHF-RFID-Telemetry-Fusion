import type { Ref } from 'react';
import { Activity, Bluetooth, DoorOpen, Radio } from 'lucide-react';
import { decisionLabel, decisionReason, decisionReasonDetail, formatPercent } from '../lib/fusionMetrics.ts';
import type { FusionPrediction, TotePackage } from '../types/telemetry.ts';

const outcomeColors = {
  ACCEPTED: 'bg-emerald-50 text-emerald-800',
  REJECTED: 'bg-red-50 text-red-700',
  REVIEW_REQUIRED: 'bg-gold-tint text-gold-ink',
};

export function EventDetails({
  event,
  displayToteId,
  scannedPackageName,
  totePackages,
  toteLocation,
  panelRef,
  reviewPending,
  resolving,
  onResolve,
}: {
  event: FusionPrediction;
  displayToteId: string;
  scannedPackageName: string;
  totePackages?: readonly TotePackage[];
  toteLocation?: string;
  panelRef: Ref<HTMLElement>;
  reviewPending: boolean;
  resolving: boolean;
  onResolve: (action: 'VERIFIED_CROSSING' | 'CONFIRMED_STRAY') => Promise<void>;
}) {
  const { features, reliability } = event;
  const hasMotion = reliability.bleMotionAvailable !== false && features.blePacketFreshnessSec < 999;
  const gateAvailable = reliability.irAvailabilityScore === 1;
  const possibleReflections = reliability.possibleReflection ?? (features.antennaDiversity > 1 &&
    reliability.warnings.some((warning) => warning.includes('multipath')));
  const observedAt = new Date(event.timestamp);
  const timeLabel = Number.isNaN(observedAt.getTime()) ? event.timestamp : observedAt.toLocaleTimeString([], { hour12: false });
  const sensorRows = [
    {
      label: 'RFID',
      icon: Radio,
      reading: features.readCount > 0 ? `${features.readCount.toLocaleString()} ${features.readCount === 1 ? 'read' : 'reads'} · ${features.rssiMeanDbm} dBm` : 'No RFID reads',
      quality: features.readCount > 0 ? reliability.rfEvidenceScore ?? reliability.rssiStability : null,
      qualityLabel: reliability.rfEvidenceScore === undefined ? 'stability' : 'signal quality',
      weight: reliability.evidenceWeights?.tagReads,
    },
    {
      label: 'BLE motion',
      icon: Bluetooth,
      reading: hasMotion ? `${features.bleMotionEnergy > 0.12 ? 'Moving' : 'Stationary'} · ${features.bleMotionEnergy.toFixed(2)} g` : 'Motion data unavailable',
      quality: hasMotion ? reliability.bleFreshnessScore : null,
      qualityLabel: 'freshness',
      weight: reliability.evidenceWeights?.toteMotion,
    },
    {
      label: 'IR gate',
      icon: DoorOpen,
      reading: !gateAvailable ? 'Gate data unavailable' : features.irGateConfirmed > 0 ? 'Passage detected' : 'No passage recorded',
      quality: null,
      weight: reliability.evidenceWeights?.dockGate,
    },
  ];

  return (
    <section ref={panelRef} id="event-details" tabIndex={-1} aria-labelledby="event-details-title" className="warehouse-panel warehouse-card space-y-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-selected text-action">
            <Activity className="size-4" aria-hidden="true" />
          </span>
          <div>
            <h2 id="event-details-title" className="warehouse-section-title">Event details</h2>
            <p className="text-caption text-slate-600 tabular-nums">{displayToteId} · {timeLabel}</p>
          </div>
        </div>
        <span className={`rounded-lg px-2.5 py-1.5 text-caption font-semibold ${outcomeColors[event.disposition]}`}>
          {decisionLabel(event.disposition)}
        </span>
      </div>

      {toteLocation && <p className="text-caption text-slate-600">Inventory location <span className="font-semibold text-ink">{toteLocation}</span></p>}

      {Boolean(totePackages?.length) && (
        <div className="overflow-hidden rounded-xl border border-outline">
          <h3 className="border-b border-outline px-4 py-2.5 text-sm font-semibold text-ink">Packages in this tote</h3>
          <ul className="divide-y divide-outline">
            {totePackages?.map(({ name, epc }) => {
              const scanned = epc.toUpperCase() === event.epc.toUpperCase();
              return (
                <li key={epc} className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5 text-caption ${scanned ? 'bg-selected' : ''}`}>
                  <span className="min-w-0">
                    <span className="mr-2 font-semibold text-ink">{name}</span>
                    <span className="break-all font-mono text-slate-600">{epc}</span>
                  </span>
                  {scanned && <span className="rounded-md bg-accent-tint px-1.5 py-0.5 font-semibold text-action">Scanned in this event</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {!totePackages?.some(({ epc }) => epc.toUpperCase() === event.epc.toUpperCase()) && (
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-caption">
          <span className="font-semibold text-ink">{scannedPackageName}</span>
          <span className="break-all font-mono text-slate-600">{event.epc}</span>
        </p>
      )}

      <dl className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-outline bg-canvas px-4 py-3 sm:col-span-2">
          <dt className="text-caption font-medium text-slate-600">Reason</dt>
          <dd className="mt-1 space-y-1.5">
            <p className="text-sm font-semibold text-ink">{decisionReason(event)}</p>
            <p className="text-caption leading-relaxed text-slate-600">{decisionReasonDetail(event)}</p>
            {possibleReflections && <p className="text-caption text-slate-600">The tag signal may have reflected off nearby surfaces.</p>}
          </dd>
        </div>
        <div className="rounded-xl border border-outline bg-canvas px-4 py-3">
          <dt className="text-caption font-medium text-slate-600">Sensor reliability</dt>
          <dd className="mt-1 text-xl leading-tight font-semibold text-ink tabular-nums">{formatPercent(reliability.overallScore * 100)}</dd>
        </div>
        <div className="rounded-xl border border-outline bg-canvas px-4 py-3">
          <dt className="text-caption font-medium text-slate-600">Response time</dt>
          <dd className="mt-1 text-xl leading-tight font-semibold text-ink tabular-nums">{event.endToEndLatencyMs.toFixed(2)} ms</dd>
        </div>
      </dl>

      <div className="overflow-hidden rounded-xl border border-outline">
        <h3 className="border-b border-outline px-4 py-2.5 text-sm font-semibold text-ink">Sensor readings</h3>
        <ul className="divide-y divide-outline">
          {sensorRows.map(({ label, icon: Icon, reading, quality, qualityLabel, weight }) => (
            <li key={label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-caption">
              <span className="inline-flex items-center gap-2 font-semibold text-ink">
                <Icon className="size-4 shrink-0 text-slate-600" aria-hidden="true" />{label}
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-700 tabular-nums">
                {reading}
                {quality !== null && (
                  <span className="rounded-md bg-inset px-1.5 py-0.5 text-slate-600">{formatPercent(quality * 100)} {qualityLabel}</span>
                )}
                {weight !== undefined && (
                  <span className="rounded-md bg-accent-tint px-1.5 py-0.5 text-action"
                    title="Share of the sensor evidence check">
                    {weight > 0 ? `${Math.round(weight * 100)}% of evidence` : 'Unavailable for this check'}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {reviewPending && (
        <div className="flex flex-wrap gap-2 border-t border-outline pt-4">
          <button type="button" disabled={resolving} onClick={() => void onResolve('VERIFIED_CROSSING')} className="warehouse-primary min-h-10 px-3 text-xs disabled:opacity-50">Verify crossing</button>
          <button type="button" disabled={resolving} onClick={() => void onResolve('CONFIRMED_STRAY')} className="warehouse-secondary">Confirm stationary read</button>
        </div>
      )}
    </section>
  );
}
