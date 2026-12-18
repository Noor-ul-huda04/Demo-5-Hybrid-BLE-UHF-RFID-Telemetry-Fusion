import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ToteRecord } from '../types/telemetry.ts';
import { MAX_LIVE_TOTE_PACKAGES, TOTE_LOCATION_LABELS, visibleToteId } from '../lib/liveRfid.ts';

export function AssignPackageDialog({
  initialEpc, epcs, totes, simulated, onAssign, onCreate, onClose, submitting,
}: {
  initialEpc: string;
  epcs: string[];
  totes: ToteRecord[];
  simulated: boolean;
  onAssign: (selection: { epc: string; name: string; toteId: string; fromToteId?: string }) => Promise<void>;
  onCreate: (epc: string, name: string, fromToteId?: string) => void;
  onClose: () => void;
  submitting: boolean;
}) {
  const [epc, setEpc] = useState(initialEpc);
  const [name, setName] = useState('');
  const [destination, setDestination] = useState('');
  const [error, setError] = useState('');
  const [useExisting, setUseExisting] = useState(simulated && !initialEpc);
  const createNew = destination === 'CREATE_NEW';
  const selectedEpc = epc.trim().toUpperCase();
  const existingPackages = simulated ? totes.flatMap((tote) => (tote.packages ?? []).map((pkg) => ({ ...pkg, tote }))) : [];
  const owner = existingPackages.find((pkg) => pkg.epc.toUpperCase() === selectedEpc)?.tote;
  const canMove = Boolean(owner && (owner.packages?.length ?? 0) > 1);
  const validEpc = simulated ? Boolean(selectedEpc) && (useExisting ? canMove : !owner) : epcs.includes(selectedEpc);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!name.trim() || !validEpc || !destination || destination === owner?.toteId) return;
    if (createNew) {
      onCreate(selectedEpc, name.trim(), owner?.toteId);
      return;
    }
    try {
      await onAssign({ epc: selectedEpc, name: name.trim(), toteId: destination, fromToteId: owner?.toteId });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not assign the package.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="assign-package-title" className="warehouse-panel w-full max-w-md space-y-4 p-5">
        <div className="flex items-center justify-between border-b border-outline pb-3">
          <h3 id="assign-package-title" className="warehouse-subsection-title">Assign package</h3>
          <button type="button" onClick={onClose} disabled={submitting} aria-label="Close assignment" className="warehouse-icon-action"><X className="size-4" /></button>
        </div>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p>}
        <form onSubmit={submit} className="space-y-3 text-xs">
          {simulated && (
            <label className="grid gap-1">
              Package source
              <select value={useExisting ? 'existing' : 'new'} onChange={(event) => {
                setUseExisting(event.target.value === 'existing');
                setEpc('');
                setName('');
                setDestination('');
                setError('');
              }} className="warehouse-field w-full">
                <option value="existing">Existing demo package</option>
                <option value="new">New demo package</option>
              </select>
            </label>
          )}
          <label className="grid gap-1">
            {simulated ? 'Simulated RFID EPC' : 'Detected RFID EPC'}
            {useExisting ? (
              <select autoFocus required value={epc} onChange={(event) => {
                const pkg = existingPackages.find((item) => item.epc === event.target.value);
                setEpc(event.target.value);
                setName(pkg?.name ?? '');
                setDestination('');
                setError('');
              }} className="warehouse-field w-full">
                <option value="">Select a package to move</option>
                {existingPackages.map((pkg) => (
                  <option key={pkg.epc} value={pkg.epc} disabled={(pkg.tote.packages?.length ?? 0) <= 1}>
                    {pkg.name} · {visibleToteId(pkg.tote)} · {pkg.epc}{(pkg.tote.packages?.length ?? 0) <= 1 ? ' (only package)' : ''}
                  </option>
                ))}
              </select>
            ) : simulated ? (
              <input autoFocus required value={epc} onChange={(event) => setEpc(event.target.value)} className="warehouse-field w-full" />
            ) : <select autoFocus required value={epc} onChange={(event) => setEpc(event.target.value)} className="warehouse-field w-full">
              <option value="">{epcs.length ? 'Select an unassigned EPC' : 'No unassigned EPCs detected'}</option>
              {epcs.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>}
          </label>
          {simulated && !useExisting && owner && (
            <p className="text-amber-800">This EPC is assigned to {visibleToteId(owner)}. Choose Existing demo package to move it.</p>
          )}
          <label className="grid gap-1">
            Package name
            <input required value={name} onChange={(event) => setName(event.target.value)} className="warehouse-field w-full" />
          </label>
          <label className="grid gap-1">
            Destination tote
            <select required value={destination} onChange={(event) => setDestination(event.target.value)} className="warehouse-field w-full">
              <option value="">Choose a destination</option>
              <optgroup label="Existing totes">
                {totes.map((tote) => {
                  const free = Math.max(0, MAX_LIVE_TOTE_PACKAGES - (tote.packages?.length ?? 0));
                  return (
                    <option key={tote.toteId} value={tote.toteId} disabled={!free || !tote.bleDeviceId || tote.toteId === owner?.toteId}>
                      {visibleToteId(tote)} · {TOTE_LOCATION_LABELS[tote.currentLocation]} · {tote.toteId === owner?.toteId ? 'Current tote' : !tote.bleDeviceId ? 'BLE beacon required' : free ? `${free} ${free === 1 ? 'slot' : 'slots'} free` : 'Full'}
                    </option>
                  );
                })}
              </optgroup>
              <option value="CREATE_NEW">Create a new tote</option>
            </select>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" disabled={submitting} onClick={onClose} className="warehouse-secondary">Cancel</button>
            <button type="submit" disabled={submitting || !validEpc || !name.trim() || !destination || destination === owner?.toteId} className="warehouse-primary min-h-10 px-4">
              {submitting ? 'Saving...' : createNew ? 'Continue' : useExisting ? 'Move package' : 'Assign package'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
