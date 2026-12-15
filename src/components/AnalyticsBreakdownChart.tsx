import { useId, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { SearchField } from './SearchField.tsx';

const noOtherRows: ReadonlyArray<{ label: string; count: number }> = [];

export function AnalyticsBreakdownChart({
  title,
  icon,
  rows,
  emptyMessage,
  otherRows = noOtherRows,
  compact = false,
}: {
  title: string;
  icon: ReactNode;
  rows: ReadonlyArray<{ label: string; count: number; color: string }>;
  emptyMessage: string;
  otherRows?: ReadonlyArray<{ label: string; count: number }>;
  compact?: boolean;
}) {
  const headingId = useId();
  const dialogTitleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const otherCount = otherRows.reduce((sum, row) => sum + row.count, 0);
  const total = rows.reduce((sum, row) => sum + row.count, otherCount);
  const query = search.trim().toLowerCase();
  const matchingTotes = otherRows.filter(({ label }) => label.toLowerCase().includes(query));

  return (
    <section className="warehouse-panel warehouse-card min-w-0 space-y-4" aria-labelledby={headingId}>
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-selected text-accent" aria-hidden="true">{icon}</span>
        <h2 id={headingId} className="warehouse-section-title">{title}</h2>
      </div>
      {total > 0 ? (
        <div className={`overflow-hidden rounded-xl border border-outline bg-canvas ${compact ? 'flex h-56 flex-col' : ''}`}>
          <ul aria-label={title} className={`divide-y divide-outline px-4 ${compact ? 'max-h-44 overflow-y-auto' : ''}`}>
            {rows.map(({ label, count, color }) => (
              <li key={label} className={compact
                ? 'grid grid-cols-[minmax(0,1fr)_minmax(1rem,1.2fr)_auto] items-center gap-2.5 py-2 text-caption'
                : 'grid gap-1.5 py-2.5'}>
                <div className={compact ? 'contents' : 'flex items-baseline justify-between gap-3 text-caption'}>
                  <span className={compact ? 'min-w-0 truncate text-slate-700' : 'min-w-0 wrap-anywhere text-slate-700'} title={compact ? label : undefined}>{label}</span>
                  <strong className={`text-ink tabular-nums ${compact ? 'col-start-3 row-start-1 min-w-7 text-right' : ''}`}>{count.toLocaleString()}</strong>
                </div>
                <div className={`h-2 overflow-hidden rounded-full bg-outline ${compact ? 'col-start-2 row-start-1' : ''}`} aria-hidden="true">
                  <div className={`h-full rounded-full ${color}`} style={{ width: `${count / total * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
          {otherCount > 0 && (
            <button
              type="button"
              aria-haspopup="dialog"
              title="View individual tote counts"
              onClick={() => {
                const dialog = dialogRef.current;
                dialog?.showModal();
                dialog?.querySelector('input')?.focus();
              }}
              className="mt-auto flex min-h-10 w-full items-center justify-between gap-3 border-t border-outline px-4 text-left text-caption font-semibold text-action hover:bg-selected focus-visible:outline-offset-[-2px]"
            >
              View other totes
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                {otherCount.toLocaleString()} <ChevronRight className="size-4" aria-hidden="true" />
              </span>
            </button>
          )}
        </div>
      ) : (
        <p className={`rounded-xl border border-dashed border-outline px-4 py-6 text-center text-caption text-slate-600 ${compact ? 'grid h-56 place-items-center' : ''}`}>{emptyMessage}</p>
      )}
      {(compact || otherCount > 0) && (
        <dialog
          ref={dialogRef}
          aria-labelledby={dialogTitleId}
          onClose={() => setSearch('')}
          className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-lg overflow-auto rounded-2xl border border-outline bg-white p-4 text-ink shadow-xl backdrop:bg-ink/40 sm:p-5"
        >
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h3 id={dialogTitleId} className="warehouse-section-title">Other totes sent for review</h3>
              <p className="mt-1 text-caption text-slate-600 tabular-nums">
                {otherRows.length.toLocaleString()} {otherRows.length === 1 ? 'tote' : 'totes'} · {otherCount.toLocaleString()} review {otherCount === 1 ? 'event' : 'events'}
              </p>
            </div>
            <button type="button" aria-label="Close other totes" onClick={() => dialogRef.current?.close()} className="warehouse-icon-action">
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <SearchField label="Search other totes" placeholder="Search by tote ID" value={search} onChange={setSearch} />
          <div tabIndex={0} role="region" aria-label="Other tote counts" className="warehouse-table-frame mt-3 max-h-[48dvh]">
            <table className="warehouse-table">
              <thead>
                <tr><th scope="col" className="px-3 py-2">Tote ID</th><th scope="col" className="px-3 py-2 text-right">Review events</th></tr>
              </thead>
              <tbody className="divide-y divide-outline">
                {matchingTotes.map(({ label, count }) => (
                  <tr key={label}>
                    <td className="wrap-anywhere px-3 py-2 text-ink">{label}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{count.toLocaleString()}</td>
                  </tr>
                ))}
                {!matchingTotes.length && <tr><td colSpan={2} className="px-3 py-6 text-center text-slate-600">No totes match.</td></tr>}
              </tbody>
            </table>
          </div>
        </dialog>
      )}
    </section>
  );
}
