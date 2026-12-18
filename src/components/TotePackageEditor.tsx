import { Plus, X } from 'lucide-react';
import type { TotePackage } from '../types/telemetry.ts';
import { MAX_LIVE_TOTE_PACKAGES } from '../lib/liveRfid.ts';

export interface TotePackageDraft extends TotePackage {
  key: number;
}

export function TotePackageEditor({
  packages, availableEpcs, simulated, onChange, onAdd, onRemove,
}: {
  packages: TotePackageDraft[];
  availableEpcs: string[];
  simulated: boolean;
  onChange: (key: number, changes: Partial<TotePackage>) => void;
  onAdd: () => void;
  onRemove: (key: number) => void;
}) {
  const selected = new Set(packages.map(({ epc }) => epc));
  return (
    <fieldset className="space-y-3 rounded-xl border border-outline bg-canvas p-3">
      <legend className="px-1 font-semibold text-ink">Packages</legend>
      {packages.length > MAX_LIVE_TOTE_PACKAGES && (
        <p role="status" className="text-amber-800">Remove the extra packages before saving.</p>
      )}
      {!simulated && !availableEpcs.length && <p className="text-slate-600">No unassigned RFID tags are available. Scan a package to add its tag.</p>}
      {packages.map((pkg, index) => {
        const options = availableEpcs.filter((epc) => epc === pkg.epc || !selected.has(epc));
        return (
          <div key={pkg.key} className="grid gap-2 rounded-lg border border-outline bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">Package {index + 1}</p>
              <button type="button" aria-label={`Remove package ${index + 1}`} disabled={packages.length === 1} onClick={() => onRemove(pkg.key)}
                className="grid size-8 place-items-center rounded-lg text-slate-600 hover:bg-inset disabled:opacity-40">
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <label className="grid gap-1">
              Package name
              <input required value={pkg.name} onChange={(event) => onChange(pkg.key, { name: event.target.value })} className="warehouse-field" />
            </label>
            <label className="grid min-w-0 gap-1">
              {simulated ? 'Simulated RFID EPC' : 'Detected RFID EPC'}
              {simulated ? (
                <input required value={pkg.epc} onChange={(event) => onChange(pkg.key, { epc: event.target.value })} className="warehouse-field w-full" />
              ) : <select required value={pkg.epc} onChange={(event) => onChange(pkg.key, { epc: event.target.value })} className="warehouse-field w-full">
                <option value="">Select a tag from the reader</option>
                {pkg.epc && !options.includes(pkg.epc) && <option value={pkg.epc} disabled>{pkg.epc} (waiting for a reader scan)</option>}
                {options.map((epc) => <option key={epc} value={epc}>{epc}</option>)}
              </select>}
            </label>
          </div>
        );
      })}
      <button type="button" onClick={onAdd} className="warehouse-secondary">
        <Plus className="size-4" aria-hidden="true" /> Add package
      </button>
    </fieldset>
  );
}
