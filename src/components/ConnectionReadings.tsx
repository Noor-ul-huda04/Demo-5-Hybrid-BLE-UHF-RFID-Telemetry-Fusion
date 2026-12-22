import { useState, type ReactNode } from 'react';
import { registeredToteIds, visibleToteId } from '../lib/liveRfid.ts';
import type { DashboardSnapshot } from '../types/telemetry.ts';
import { formatConnectionTime } from './ConnectionOverview.tsx';

const readingViews = [
  { id: 'rfid_latest', label: 'Latest RFID' },
  { id: 'ble_latest', label: 'Latest BLE' },
  { id: 'rfid_history', label: 'RFID history' },
  { id: 'ble_history', label: 'BLE history' },
] as const;

function formatSignal(rssi: number | null): string {
  return rssi === null ? 'Unavailable' : `${rssi} dBm`;
}

function ReadingBatch({
  title,
  summary,
  receivedAt,
  batchLabel,
  rowCount,
  emptyMessage = 'No readings available for this feed yet.',
  columns,
  children,
}: {
  title: string;
  summary: string;
  receivedAt: string | null;
  batchLabel: string;
  rowCount: number;
  emptyMessage?: string;
  columns: string[];
  children: ReactNode;
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="warehouse-subsection-title">{title}</h3>
        {rowCount > 0 && <span className="text-caption font-medium text-slate-700">{summary}</span>}
      </div>
      {rowCount > 0 ? (
        <>
          <p className="text-caption text-slate-600">
            {batchLabel}{receivedAt && ` · ${formatConnectionTime(receivedAt)}`}
          </p>
          <div tabIndex={0} role="region" aria-label={title} className="warehouse-table-frame max-h-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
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
        <p className="rounded-xl border border-dashed border-outline bg-canvas px-4 py-5 text-slate-600">{emptyMessage}</p>
      )}
    </section>
  );
}

export function ConnectionReadings({ snapshot }: { snapshot: DashboardSnapshot }) {
  const [view, setView] = useState<(typeof readingViews)[number]['id']>('rfid_latest');
  const [motionOnly, setMotionOnly] = useState(false);
  const gateway = snapshot.liveGateway;
  const rfidHistory = gateway.rfidHistory.batches;
  const bleHistory = gateway.bleHistory.batches;
  const savedRfid = rfidHistory.reduce<(typeof rfidHistory)[number] | undefined>((latest, batch) => (
    batch.records.length && (!latest || Date.parse(batch.receivedAt) > Date.parse(latest.receivedAt)) ? batch : latest
  ), undefined);
  const rfid = gateway.rfidLatest.records;
  const ble = gateway.bleLatest.beacons;
  const bleMotionRows = ble.filter(({ hasImu }) => hasImu);
  const bleRows = motionOnly ? bleMotionRows : ble;
  const toteByBeacon = new Map(snapshot.totes.flatMap((tote) => {
    const label = visibleToteId(tote);
    const beaconId = tote.bleDeviceId.trim().toUpperCase();
    return tote.sourceMode === 'LIVE_HARDWARE' && label && beaconId ? [[beaconId, label] as const] : [];
  }));
  const rfidRows = rfid.length ? rfid : savedRfid?.records ?? [];
  const toteIds = registeredToteIds(snapshot.totes);
  const tagCount = new Set(rfidRows.map((read) => read.epc)).size;
  const readCount = rfidRows.every((read) => read.count !== null)
    ? rfidRows.reduce((total, read) => total + (read.count ?? 0), 0)
    : null;
  const beaconCount = new Set(ble.map((read) => read.dmac)).size;

  return (
    <section className="min-w-0 space-y-4 border-t border-outline pt-5" aria-labelledby="sensor-readings-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="sensor-readings-title" className="warehouse-section-title">Sensor readings</h3>
        <div role="group" aria-label="Reading feeds" className="warehouse-toggle-group grid w-full grid-cols-2 min-[32rem]:flex min-[32rem]:w-auto min-[32rem]:flex-wrap">
          {readingViews.map(({ id, label }) => (
            <button key={id} type="button" className="warehouse-tab" aria-pressed={view === id} onClick={() => setView(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {view === 'rfid_latest' && <ReadingBatch
        title="RFID readings"
        summary={`${tagCount.toLocaleString()} unique tags · ${readCount === null ? 'Read count unavailable' : `${readCount.toLocaleString()} reads`}`}
        receivedAt={rfid.length ? gateway.rfidLatest.receivedAt : savedRfid?.receivedAt ?? null}
        batchLabel={rfid.length && gateway.rfidServiceStatus === 'CONNECTED' ? 'Latest batch' : 'Last available batch'}
        rowCount={rfidRows.length}
        columns={['RFID EPC', 'Tote ID', 'Antenna', 'Reads', 'Signal', 'Read time']}
      >
        {rfidRows.map((read, index) => (
          <tr key={`${read.epc}-${read.antennaId}-${read.timestamp}-${index}`} className="whitespace-nowrap">
            <td className="px-3 py-2.5 font-mono">{read.epc}</td>
            <td className="px-3 py-2.5">{toteIds.get(read.epc.toUpperCase()) ?? 'Unassigned'}</td>
            <td className="px-3 py-2.5">{read.antennaId ?? read.ant ?? 'Unavailable'}</td>
            <td className="px-3 py-2.5 tabular-nums">{read.count ?? 'Unavailable'}</td>
            <td className="px-3 py-2.5 tabular-nums">{formatSignal(read.rssiDbm)}</td>
            <td className="px-3 py-2.5 tabular-nums">{formatConnectionTime(read.timestamp)}</td>
          </tr>
        ))}
      </ReadingBatch>}
      {view === 'ble_latest' && <>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-outline bg-canvas px-3 py-2 font-medium text-slate-700">
          <input type="checkbox" checked={motionOnly} onChange={(event) => setMotionOnly(event.target.checked)} className="size-4 accent-action" />
          Motion readings only
        </label>
        <ReadingBatch
        title="BLE readings"
        summary={motionOnly ? `${bleMotionRows.length.toLocaleString()} motion readings`
          : `${beaconCount.toLocaleString()} devices · ${ble.length.toLocaleString()} readings · ${bleMotionRows.length.toLocaleString()} with motion`}
        receivedAt={ble.length ? gateway.bleLatest.receivedAt : null}
        batchLabel={gateway.bleServiceStatus === 'CONNECTED' ? 'Latest batch' : 'Last available batch'}
        rowCount={bleRows.length}
        emptyMessage={motionOnly ? 'No acceleration readings in the latest BLE batch.' : undefined}
        columns={['BLE device ID', 'Paired tote', 'Acceleration in g', 'Signal', 'Temperature', 'Humidity', 'Read time']}
      >
        {bleRows.map((read, index) => (
          <tr key={`${read.dmac}-${read.time}-${index}`} className="whitespace-nowrap">
            <td className="px-3 py-2.5 font-mono">{read.dmac}</td>
            <td className="px-3 py-2.5">{toteByBeacon.get(read.dmac.trim().toUpperCase()) ?? 'Unpaired'}</td>
            <td className="px-3 py-2.5 tabular-nums">
              {read.hasImu
                ? <div className="flex gap-2.5">{([['X', read.accelX], ['Y', read.accelY], ['Z', read.accelZ]] as const).map(([axis, value]) => (
                  <span key={axis}><span className="font-medium text-slate-600">{axis}</span> {value?.toFixed(3) ?? 'Unavailable'}</span>
                ))}</div>
                : <span className="text-slate-600">No motion data</span>}
            </td>
            <td className="px-3 py-2.5 tabular-nums">{formatSignal(read.rssiDbm)}</td>
            <td className="px-3 py-2.5 tabular-nums">{read.tempC === null ? 'Unavailable' : `${read.tempC} °C`}</td>
            <td className="px-3 py-2.5 tabular-nums">{read.humidityPct === null ? 'Unavailable' : `${read.humidityPct}%`}</td>
            <td className="px-3 py-2.5 tabular-nums">{formatConnectionTime(read.time)}</td>
          </tr>
        ))}
        </ReadingBatch>
      </>}
      {view === 'rfid_history' && <ReadingBatch
        title="RFID history"
        summary={`${rfidHistory.length.toLocaleString()} available batches`}
        receivedAt={gateway.rfidHistory.lastSuccessAt ?? null}
        batchLabel={gateway.rfidHistory.staleFromCache ? 'Last saved history' : 'Recently available history'}
        rowCount={rfidHistory.length}
        columns={['Received', 'Records', 'Unique tags', 'Antennas']}
      >
        {rfidHistory.map((batch, index) => (
          <tr key={`${batch.receivedAt}-${index}`} className="whitespace-nowrap tabular-nums">
            <td className="px-3 py-2.5">{formatConnectionTime(batch.receivedAt)}</td>
            <td className="px-3 py-2.5">{batch.recordCount.toLocaleString()}</td>
            <td className="px-3 py-2.5">{batch.uniqueEpcs.toLocaleString()}</td>
            <td className="px-3 py-2.5">{batch.antennas.join(', ') || 'Unavailable'}</td>
          </tr>
        ))}
      </ReadingBatch>}
      {view === 'ble_history' && <ReadingBatch
        title="BLE history"
        summary={`${bleHistory.length.toLocaleString()} available batches`}
        receivedAt={gateway.bleHistory.lastSuccessAt ?? null}
        batchLabel={gateway.bleHistory.staleFromCache ? 'Last saved history' : 'Recently available history'}
        rowCount={bleHistory.length}
        columns={['Received', 'Readings', 'Unique devices', 'Motion sensor frames']}
      >
        {bleHistory.map((batch, index) => (
          <tr key={`${batch.receivedAt}-${index}`} className="whitespace-nowrap tabular-nums">
            <td className="px-3 py-2.5">{formatConnectionTime(batch.receivedAt)}</td>
            <td className="px-3 py-2.5">{batch.totalObjects.toLocaleString()}</td>
            <td className="px-3 py-2.5">{batch.uniqueDmacs.toLocaleString()}</td>
            <td className="px-3 py-2.5">{batch.ksensorCount.toLocaleString()}</td>
          </tr>
        ))}
      </ReadingBatch>}
    </section>
  );
}
