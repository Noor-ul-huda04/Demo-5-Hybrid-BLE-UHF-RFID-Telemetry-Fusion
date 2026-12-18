import type { ReactNode } from 'react';
import { registeredToteIds } from '../lib/liveRfid.ts';
import type { DashboardSnapshot } from '../types/telemetry.ts';

function formatTime(timestamp: string | null): string {
  const time = Date.parse(timestamp ?? '');
  return Number.isFinite(time) ? new Date(time).toLocaleString() : 'Unavailable';
}

function formatSignal(rssi: number | null): string {
  return rssi === null ? 'Unavailable' : `${rssi} dBm`;
}

function ReadingBatch({
  title,
  summary,
  receivedAt,
  current,
  columns,
  children,
}: {
  title: string;
  summary: string;
  receivedAt: string | null;
  current: boolean;
  columns: string[];
  children: ReactNode;
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="warehouse-subsection-title">{title}</h3>
        {receivedAt && <span className="text-caption text-slate-600">{summary}</span>}
      </div>
      {receivedAt ? (
        <>
          <p className="text-caption text-slate-600">
            {current ? 'Latest batch' : 'Last available batch'} · {formatTime(receivedAt)}
          </p>
          <div tabIndex={0} role="region" aria-label={title} className="warehouse-table-frame max-h-64">
            <table className="warehouse-table">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column} scope="col" className="px-3 py-2.5">{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>{children}</tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="rounded-xl border border-outline bg-canvas px-3 py-3 text-slate-600">No readings available.</p>
      )}
    </section>
  );
}

export function ConnectionReadings({ snapshot }: { snapshot: DashboardSnapshot }) {
  const gateway = snapshot.liveGateway;
  const savedRfid = [...gateway.rfidHistory.batches]
    .sort((first, second) => Date.parse(second.receivedAt) - Date.parse(first.receivedAt))
    .find((batch) => batch.records.length > 0);
  const rfid = gateway.rfidLatest.records;
  const ble = gateway.bleLatest.beacons;
  const rfidRows = rfid.length ? rfid : savedRfid?.records ?? [];
  const toteIds = registeredToteIds(snapshot.totes);
  const tagCount = new Set(rfidRows.map((read) => read.epc)).size;
  const readCount = rfidRows.every((read) => read.count !== null)
    ? rfidRows.reduce((total, read) => total + (read.count ?? 0), 0)
    : null;
  const beaconCount = new Set(ble.map((read) => read.dmac)).size;

  return (
    <div className="space-y-5 border-t border-outline pt-4">
      <ReadingBatch
        title="RFID readings"
        summary={`${tagCount.toLocaleString()} unique tags · ${readCount === null ? 'Read count unavailable' : `${readCount.toLocaleString()} reads`}`}
        receivedAt={rfid.length ? gateway.rfidLatest.receivedAt : savedRfid?.receivedAt ?? null}
        current={rfid.length > 0 && gateway.rfidServiceStatus === 'CONNECTED'}
        columns={['RFID EPC', 'Tote ID', 'Antenna', 'Reads', 'Signal', 'Read time']}
      >
        {rfidRows.map((read, index) => (
          <tr key={`${read.epc}-${read.antennaId}-${read.timestamp}-${index}`} className="whitespace-nowrap">
            <td className="px-3 py-2.5 font-mono">{read.epc}</td>
            <td className="px-3 py-2.5">{toteIds.get(read.epc.toUpperCase()) ?? 'Unassigned'}</td>
            <td className="px-3 py-2.5">{read.antennaId ?? read.ant ?? 'Unavailable'}</td>
            <td className="px-3 py-2.5 tabular-nums">{read.count ?? 'Unavailable'}</td>
            <td className="px-3 py-2.5 tabular-nums">{formatSignal(read.rssiDbm)}</td>
            <td className="px-3 py-2.5 tabular-nums">{formatTime(read.timestamp)}</td>
          </tr>
        ))}
      </ReadingBatch>
      <ReadingBatch
        title="BLE readings"
        summary={`${beaconCount.toLocaleString()} unique devices · ${ble.length.toLocaleString()} readings`}
        receivedAt={ble.length ? gateway.bleLatest.receivedAt : null}
        current={ble.length > 0 && gateway.bleServiceStatus === 'CONNECTED'}
        columns={['BLE device ID', 'Signal', 'Temperature', 'Humidity', 'Read time']}
      >
        {ble.map((read, index) => (
          <tr key={`${read.dmac}-${read.time}-${index}`} className="whitespace-nowrap">
            <td className="px-3 py-2.5 font-mono">{read.dmac}</td>
            <td className="px-3 py-2.5 tabular-nums">{formatSignal(read.rssiDbm)}</td>
            <td className="px-3 py-2.5 tabular-nums">{read.tempC === null ? 'Unavailable' : `${read.tempC} °C`}</td>
            <td className="px-3 py-2.5 tabular-nums">{read.humidityPct === null ? 'Unavailable' : `${read.humidityPct}%`}</td>
            <td className="px-3 py-2.5 tabular-nums">{formatTime(read.time)}</td>
          </tr>
        ))}
      </ReadingBatch>
    </div>
  );
}
