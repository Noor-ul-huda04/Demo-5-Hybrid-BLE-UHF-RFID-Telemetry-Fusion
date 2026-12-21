import { Activity, DoorOpen, Radio, Thermometer } from 'lucide-react';
import type { ToteRecord, WarehouseMonitoring } from '../types/telemetry.ts';
import { visibleToteId } from '../lib/liveRfid.ts';

export function WarehouseMonitoringCard({ monitoring, totes }: {
  monitoring: WarehouseMonitoring;
  totes: readonly ToteRecord[];
}) {
  const { readPattern, temperature, possibleCrossings } = monitoring;
  const toteLabels = new Map(totes.map((tote) => [tote.toteId, visibleToteId(tote)]));
  const sensors = monitoring.sensors ?? [];
  const sensorIssues = sensors.filter(({ status }) => status === 'MISSING' || status === 'INTERMITTENT');

  return (
    <section className="warehouse-panel warehouse-card space-y-4" aria-labelledby="warehouse-monitoring-title">
      <h2 id="warehouse-monitoring-title" className="warehouse-section-title">Current warehouse checks</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-outline bg-canvas p-3.5">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-ink">
            <Radio className="size-4 text-accent" aria-hidden="true" /> Tag read patterns
          </h3>
          <p className="mt-2 text-caption text-slate-600">
            {readPattern.status === 'CHANGED'
              ? `The share of reads at ${readPattern.antennaId} shifted by ${Math.abs(readPattern.changePoints ?? 0)} percentage points.`
              : readPattern.status === 'STABLE' ? 'Reads are following the recent pattern.' : 'Waiting for more readings to compare.'}
          </p>
        </div>
        <div className="rounded-xl border border-outline bg-canvas p-3.5">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-ink">
            <Thermometer className="size-4 text-gold-ink" aria-hidden="true" /> Rising temperature
          </h3>
          {temperature.warnings.length > 0 ? (
            <ul className="mt-2 space-y-1 text-caption text-gold-ink">
              {temperature.warnings.slice(0, 3).map((item) => (
                <li key={item.toteId}>
                  <span className="font-semibold">{toteLabels.get(item.toteId)}</span> may reach{' '}
                  {item.warningLevelC.toFixed(1)}°C in about {item.minutesToWarning} min.
                </li>
              ))}
              {temperature.warnings.length > 3 && <li>{temperature.warnings.length - 3} more totes warming</li>}
            </ul>
          ) : (
            <p className="mt-2 text-caption text-slate-600">
              {temperature.monitoredTotes ? 'No rising temperature warnings.' : 'Waiting for tote temperature readings.'}
            </p>
          )}
        </div>
        <div className="rounded-xl border border-outline bg-canvas p-3.5">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-ink">
            <DoorOpen className="size-4 text-chart-accepted" aria-hidden="true" /> Possible crossings
          </h3>
          {possibleCrossings.length > 0 ? (
            <ul className="mt-2 space-y-1 text-caption text-slate-700">
              {possibleCrossings.slice(0, 3).map((item) => (
                <li key={item.toteId}><span className="font-semibold">{toteLabels.get(item.toteId)}</span> may be approaching the dock.</li>
              ))}
              {possibleCrossings.length > 3 && <li>{possibleCrossings.length - 3} more possible crossings</li>}
            </ul>
          ) : <p className="mt-2 text-caption text-slate-600">No likely approaches detected right now.</p>}
        </div>
        <div className="rounded-xl border border-outline bg-canvas p-3.5">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-ink">
            <Activity className="size-4 text-accent" aria-hidden="true" /> Sensor check
          </h3>
          {sensorIssues.length ? (
            <ul className="mt-2 space-y-1 text-caption text-gold-ink">
              {sensorIssues.map(({ deviceId, name, status, freshBeacons, knownBeacons }) => (
                <li key={deviceId}>
                  <span className="font-semibold">{name}</span>{' '}
                  {status === 'MISSING' ? 'stopped reporting.' : `${freshBeacons} of ${knownBeacons} beacons reporting recently.`}
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-caption text-slate-600">
            {sensors.length > 0 && sensors.every(({ status }) => status === 'READY')
              ? 'Active sensors are reporting.' : 'Waiting for some sensor readings.'}
          </p>}
        </div>
      </div>
    </section>
  );
}
