import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { DashboardSnapshot, FusionClassification } from '../types/telemetry.ts';

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

export const FusionView: React.FC<{ snapshot: DashboardSnapshot }> = ({ snapshot }) => {
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState<'ALL' | FusionClassification>('ALL');

  const counts = useMemo(() => {
    let crossings = 0;
    let stray = 0;
    let uncertain = 0;
    for (const p of snapshot.predictions) {
      if (p.predictedClass === 'GENUINE_CROSSING') crossings += 1;
      else if (p.predictedClass === 'STATIONARY_STRAY') stray += 1;
      else uncertain += 1;
    }
    return { crossings, stray, uncertain };
  }, [snapshot.predictions]);

  const filtered = useMemo(() => {
    return snapshot.predictions.filter((p) => {
      if (filterClass !== 'ALL' && p.predictedClass !== filterClass) return false;
      if (search) {
        const q = search.toLowerCase();
        if (!p.toteId.toLowerCase().includes(q) && !p.epc.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.predictions, filterClass, search]);

  return (
    <div className="space-y-5">
      {/* 4 Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Crossings</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
            {counts.crossings}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Stray Filtered</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {counts.stray}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Uncertain</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-amber-700 mt-1">
            {counts.uncertain}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Avg Confidence</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-blue-700 mt-1">
            {(snapshot.kpis.aiClassificationConfidence * 100).toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Fusion Predictions Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tote or EPC..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md font-mono"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md text-xs">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'GENUINE_CROSSING', label: 'Crossings' },
                  { id: 'STATIONARY_STRAY', label: 'Stray' },
                  { id: 'UNCERTAIN', label: 'Uncertain' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilterClass(t.id)}
                  className={`px-3 py-1 rounded whitespace-nowrap ${
                    filterClass === t.id ? 'bg-white font-semibold text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <span className="text-xs font-mono text-slate-500 tabular-nums">{filtered.length} results</span>
        </div>

        <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2 pr-4">Time</th>
                <th className="py-2 pr-4">Tote</th>
                <th className="py-2 pr-4">EPC</th>
                <th className="py-2 pr-4">Result</th>
                <th className="py-2 pr-4">Disposition</th>
                <th className="py-2 pr-4 text-right">Confidence</th>
                <th className="py-2 text-right">BLE Motion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.slice(0, 100).map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="py-2 pr-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                    {fmtTime(p.timestamp)}
                  </td>
                  <td className="py-2 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">{p.toteId}</td>
                  <td className="py-2 pr-4 font-mono text-slate-600 whitespace-nowrap">{p.epc}</td>
                  <td className="py-2 pr-4 font-medium whitespace-nowrap">
                    <span
                      className={
                        p.predictedClass === 'GENUINE_CROSSING'
                          ? 'text-emerald-700'
                          : p.predictedClass === 'STATIONARY_STRAY'
                            ? 'text-slate-600'
                            : 'text-amber-700'
                      }
                    >
                      {p.predictedClass}
                    </span>
                  </td>
                  <td className="py-2 pr-4 font-mono text-slate-700 whitespace-nowrap">{p.disposition}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums font-medium text-slate-900">
                    {(p.calibratedConfidence * 100).toFixed(1)}%
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-slate-700">
                    {p.features.bleMotionEnergy.toFixed(3)} g
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No fusion results match the filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
