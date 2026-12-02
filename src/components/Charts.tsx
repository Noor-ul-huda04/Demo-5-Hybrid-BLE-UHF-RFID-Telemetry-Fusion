import React, { useState } from 'react';
import type { BleBeaconState, DashboardSnapshot } from '../types/telemetry.ts';

export const PortalActivityTimelineChart: React.FC<{
  series: DashboardSnapshot['timelineSeries'];
}> = ({ series }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (series.length === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md">
        No activity recorded yet.
      </div>
    );
  }

  const width = 640;
  const height = 210;
  const padL = 36;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = Math.max(
    6,
    ...series.map((s) => s.verifiedCrossings + s.rejectedStrays + s.uncertainEvents)
  );
  const barSlot = plotW / Math.max(1, series.length);
  const barW = Math.min(34, Math.max(12, barSlot * 0.56));

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-52 overflow-visible"
        role="img"
        aria-label="Portal activity chart"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padT + plotH * (1 - t);
          const val = Math.round(maxVal * t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                {val}
              </text>
            </g>
          );
        })}

        {series.map((pt, idx) => {
          const x = padL + idx * barSlot + (barSlot - barW) / 2;
          const hVer = (pt.verifiedCrossings / maxVal) * plotH;
          const hRej = (pt.rejectedStrays / maxVal) * plotH;
          const hUnc = (pt.uncertainEvents / maxVal) * plotH;

          const yVer = padT + plotH - hVer;
          const yRej = yVer - hRej;
          const yUnc = yRej - hUnc;

          return (
            <g
              key={`${pt.bucketLabel}-${idx}`}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              {hoverIdx === idx && (
                <rect
                  x={padL + idx * barSlot + 2}
                  y={padT}
                  width={barSlot - 4}
                  height={plotH}
                  fill="#f1f5f9"
                  rx="3"
                />
              )}
              <rect x={x} y={yVer} width={barW} height={Math.max(0, hVer)} fill="#16a34a" rx="1.5" />
              <rect x={x} y={yRej} width={barW} height={Math.max(0, hRej)} fill="#475569" rx="1.5" />
              <rect x={x} y={yUnc} width={barW} height={Math.max(0, hUnc)} fill="#d97706" rx="1.5" />
              <text
                x={x + barW / 2}
                y={height - 8}
                textAnchor="middle"
                className="fill-slate-500 text-[10px] font-mono"
              >
                {pt.bucketLabel}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
            Crossings
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-600 inline-block" />
            Stray Filtered
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-600 inline-block" />
            Uncertain
          </span>
        </div>
        {hoverIdx !== null && series[hoverIdx] && (
          <span className="font-mono tabular-nums text-slate-700">
            {series[hoverIdx].bucketLabel} · {series[hoverIdx].verifiedCrossings} crossings ·{' '}
            {series[hoverIdx].rejectedStrays} stray
          </span>
        )}
      </div>
    </div>
  );
};

export const BleMotionEnergyChart: React.FC<{
  beacons: BleBeaconState[];
}> = ({ beacons }) => {
  const displayBeacons = beacons.slice(0, 20);
  const maxEnergy = Math.max(0.8, ...displayBeacons.map((b) => b.motionEnergy));

  if (displayBeacons.length === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md">
        No BLE beacons available.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        style={{ gridTemplateColumns: `repeat(${displayBeacons.length}, minmax(0, 1fr))` }}
        className="grid gap-1.5 items-end h-52 pt-2 px-1 border-b border-slate-200"
      >
        {displayBeacons.map((b) => {
          const isUnavailable = b.connectionStatus === 'MISSING' || b.connectionStatus === 'DISCONNECTED';
          const pct = isUnavailable ? 15 : Math.max(6, (b.motionEnergy / maxEnergy) * 100);
          const barColor = isUnavailable
            ? 'bg-red-500/70 border border-dashed border-red-700'
            : b.motionEnergy >= 0.25
              ? 'bg-blue-700'
              : 'bg-slate-400';

          return (
            <div key={b.bleDeviceId} className="flex flex-col items-center justify-end h-full">
              <div
                style={{ height: `${pct}%` }}
                className={`w-full rounded-t-xs transition-all duration-200 ${barColor}`}
                title={`${b.toteId}: ${isUnavailable ? b.connectionStatus : `${b.motionEnergy.toFixed(3)} g`}`}
              />
            </div>
          );
        })}
      </div>
      <div
        style={{ gridTemplateColumns: `repeat(${displayBeacons.length}, minmax(0, 1fr))` }}
        className="grid gap-1.5 text-center"
      >
        {displayBeacons.map((b) => (
          <span key={b.bleDeviceId} className="text-[10px] font-mono text-slate-500 tabular-nums truncate">
            {b.bleDeviceId.startsWith('BLE-IMU-') ? b.toteId.replace('TOTE-', 'T') : b.bleDeviceId.slice(-4)}
          </span>
        ))}
      </div>
      <div className="flex items-center gap-4 text-xs text-slate-600 pt-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-blue-700 inline-block" />
          Moving (&ge;0.25 g)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-slate-400 inline-block" />
          Stationary
        </span>
      </div>
    </div>
  );
};
