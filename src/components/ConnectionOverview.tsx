import { Bluetooth, Radio } from 'lucide-react';
import type { GatewayConnectionTest, GatewayServiceStatus, LiveGatewaySnapshot } from '../types/telemetry.ts';

const statusStyles: Record<GatewayServiceStatus, { label: string; className: string }> = {
  CONNECTED: { label: 'Receiving data', className: 'bg-emerald-50 text-emerald-700' },
  STALE: { label: 'Older readings', className: 'bg-amber-50 text-amber-700' },
  EMPTY: { label: 'No readings yet', className: 'bg-inset text-slate-700' },
  DISCONNECTED: { label: 'Offline', className: 'bg-red-50 text-red-700' },
  UNAVAILABLE: { label: 'Data unavailable', className: 'bg-red-50 text-red-700' },
};

export function formatConnectionTime(timestamp: string | null | undefined): string {
  const time = Date.parse(timestamp ?? '');
  return Number.isFinite(time) ? new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Unavailable';
}

const sensorGroups = [
  { title: 'RFID reader', icon: Radio, iconStyle: 'bg-accent-tint text-accent', keys: ['rfid_latest', 'rfid_history'] },
  { title: 'BLE gateway', icon: Bluetooth, iconStyle: 'bg-emerald-50 text-emerald-700', keys: ['ble_latest', 'ble_history'] },
] as const;

export function ConnectionOverview({ gateway, test, enabled }: {
  gateway: LiveGatewaySnapshot;
  test: GatewayConnectionTest | null;
  enabled: boolean;
}) {
  return (
    <section className="space-y-3" aria-labelledby="feed-status-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id="feed-status-title" className="warehouse-subsection-title">Feed status</h3>
        {gateway.lastSyncAt && <p className="text-caption text-slate-600">Last sync {formatConnectionTime(gateway.lastSyncAt)}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {sensorGroups.map(({ title, icon: Icon, iconStyle, keys }) => (
          <section key={title} className="overflow-hidden rounded-xl border border-outline bg-white">
            <div className="flex items-center gap-3 bg-canvas px-4 py-3">
              <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${iconStyle}`}>
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <h4 className="text-sm font-semibold text-ink">{title}</h4>
            </div>
            <dl className="divide-y divide-outline border-t border-outline">
              {keys.map((key, index) => {
                const feed = gateway.endpoints.find((entry) => entry.key === key);
                const hasNewerSync = Boolean(test && feed?.lastFetchedAt && Date.parse(feed.lastFetchedAt) > Date.parse(test.checkedAt));
                const checked = enabled && !hasNewerSync ? test?.feeds.find((entry) => entry.key === key) : undefined;
                const status = checked?.serviceStatus ?? (feed?.lastFetchedAt || feed?.receivedAt ? feed.serviceStatus : undefined);
                const appearance = enabled && status ? statusStyles[status] : undefined;
                const receivedAt = checked ? checked.receivedAt : feed?.receivedAt;
                return (
                  <div key={key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-4 py-3">
                    <div className="min-w-0">
                      <dt className="font-medium text-ink">{index === 0 ? 'Latest readings' : 'History'}</dt>
                      {receivedAt && <dd className="mt-0.5 text-caption text-slate-600">Received {formatConnectionTime(receivedAt)}</dd>}
                    </div>
                    <dd className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-caption font-semibold ${appearance?.className ?? 'bg-inset text-slate-700'}`}>
                      <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
                      {appearance?.label ?? (enabled ? 'Waiting for check' : 'Paused')}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))}
      </div>
      <div role="status" className="text-caption text-slate-600">
        {test && <>Latest feeds tested {formatConnectionTime(test.checkedAt)}. History status comes from the regular sync.</>}
      </div>
    </section>
  );
}
