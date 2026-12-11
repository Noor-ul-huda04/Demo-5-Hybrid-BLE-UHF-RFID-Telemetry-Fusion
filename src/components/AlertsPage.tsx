import { useState } from 'react';
import { ArrowRight, Bell } from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import type { DashboardSnapshot, TriggeredNotification } from '../types/telemetry.ts';

const severityTone: Record<TriggeredNotification['severity'], string> = {
  CRITICAL: 'bg-red-50 text-red-700',
  HIGH: 'bg-amber-50 text-amber-700',
  MEDIUM: 'bg-accent-tint text-accent',
};
const sensorAlertTitles = {
  TEMP_EXCURSION: 'Temperature excursion',
  TEMP_GRADIENT: 'Rapid temperature change',
  HANDLING_SHOCK: 'Handling shock',
  ABNORMAL_ACCEL: 'Unusual acceleration',
};

type AlertEntry = {
  id: string;
  title: string;
  detail: string;
  measurement: string;
  time: string;
  source: TriggeredNotification['sourceMode'];
  severity: TriggeredNotification['severity'];
  acknowledged: boolean;
  kind: 'rule' | 'sensor';
};

export type AlertAcknowledgement = Pick<AlertEntry, 'id' | 'title' | 'kind'>;
export type AlertFeedback = { message: string; error: boolean };

export function AlertsPage({
  snapshot,
  openReviewsCount,
  onViewEvents,
  onAcknowledge,
  pendingAlertKey,
  feedback,
}: {
  snapshot: DashboardSnapshot;
  openReviewsCount: number;
  onViewEvents: () => void;
  onAcknowledge: (alert: AlertAcknowledgement) => void;
  pendingAlertKey: string | null;
  feedback: AlertFeedback | null;
}) {
  const { session } = useAuth();
  const [showAcknowledged, setShowAcknowledged] = useState(false);
  const alerts: AlertEntry[] = [
    ...(snapshot.notifications ?? []).map((alert): AlertEntry => ({
      id: alert.id,
      title: alert.title,
      detail: alert.message,
      measurement: `Measured ${alert.measuredValue} · Threshold ${alert.thresholdValue}`,
      time: alert.createdAt,
      source: alert.sourceMode,
      severity: alert.severity,
      acknowledged: alert.acknowledged,
      kind: 'rule',
    })),
    ...snapshot.anomalies.map((alert): AlertEntry => ({
      id: alert.id,
      title: `${sensorAlertTitles[alert.anomalyType]} · ${alert.toteId}`,
      detail: alert.description,
      measurement: `${alert.measuredValue} ${alert.unit}`,
      time: alert.timestamp,
      source: alert.sourceMode,
      severity: alert.severity,
      acknowledged: alert.acknowledged,
      kind: 'sensor',
    })),
  ];
  const visibleAlerts = alerts
    .filter((alert) => alert.acknowledged === showAcknowledged)
    .sort((first, second) => second.time.localeCompare(first.time));

  return (
    <div className="warehouse-stack">
      {openReviewsCount > 0 && (
        <section className="warehouse-panel warehouse-card flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="warehouse-subsection-title">Events awaiting review</h2>
            <p className="mt-1 text-xs text-slate-600">
              {openReviewsCount.toLocaleString()} {openReviewsCount === 1 ? 'event needs' : 'events need'} verification.
            </p>
          </div>
          <button type="button" onClick={onViewEvents} className="warehouse-secondary">
            View events <ArrowRight aria-hidden="true" className="size-4" />
          </button>
        </section>
      )}

      <section className="warehouse-panel warehouse-card space-y-4" aria-label="Alert list">
        <div className="warehouse-toolbar justify-between">
          <div className="flex items-center gap-2">
            <Bell className="size-4 text-accent" aria-hidden="true" />
            <h2 className="warehouse-subsection-title">Warehouse alerts</h2>
          </div>
          <div role="group" aria-label="Alert status" className="warehouse-toggle-group flex flex-wrap text-xs">
            <button type="button" aria-pressed={!showAcknowledged} onClick={() => setShowAcknowledged(false)} className="warehouse-toggle-option" data-tone="accent">
              Open ({alerts.filter((alert) => !alert.acknowledged).length})
            </button>
            <button type="button" aria-pressed={showAcknowledged} onClick={() => setShowAcknowledged(true)} className="warehouse-toggle-option" data-tone="accent">
              Acknowledged
            </button>
          </div>
        </div>
        {feedback && (
          <p role={feedback.error ? 'alert' : 'status'} className={`rounded-xl px-4 py-2.5 text-xs ${feedback.error ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>
            {feedback.message}
          </p>
        )}
        {visibleAlerts.length ? (
          <ul className="divide-y divide-outline">
            {visibleAlerts.map((alert) => (
              <li key={`${alert.kind}:${alert.id}`} className="flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4">
                <div className="min-w-0 flex-1 basis-56">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="text-sm font-semibold text-ink">{alert.title}</h3>
                    <span className={`rounded-md px-2 py-0.5 text-caption font-semibold capitalize ${severityTone[alert.severity]}`}>
                      {alert.severity.toLowerCase()}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{alert.detail}</p>
                  <p className="mt-1 text-caption tabular-nums text-slate-500">
                    {alert.measurement} · {alert.source === 'LIVE_HARDWARE' ? 'Live' : 'Demo'} ·{' '}
                    <time dateTime={alert.time}>{new Date(alert.time).toLocaleString()}</time>
                  </p>
                </div>
                {!alert.acknowledged && (
                  <button
                    type="button"
                    className="warehouse-secondary"
                    onClick={() => onAcknowledge(alert)}
                    disabled={pendingAlertKey !== null || (session.authenticated && !session.canLabel)}
                  >
                    {pendingAlertKey === `${alert.kind}:${alert.id}` ? 'Acknowledging…' : 'Acknowledge'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-outline px-4 py-8 text-center text-sm text-slate-600">
            {showAcknowledged ? 'No acknowledged alerts.' : 'No open alerts.'}
          </p>
        )}
      </section>
    </div>
  );
}
