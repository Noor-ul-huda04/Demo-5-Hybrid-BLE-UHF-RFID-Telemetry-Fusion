import type { LucideIcon } from 'lucide-react';

const iconTones = {
  blue: 'bg-accent-tint text-accent',
  green: 'bg-emerald-50 text-emerald-700',
  red: 'bg-red-50 text-red-700',
  gold: 'bg-gold-tint text-gold-ink',
  neutral: 'bg-inset text-slate-700',
};

export function MetricCard({
  label,
  value,
  icon: Icon,
  tone = 'blue',
  detail,
  unavailable = false,
}: {
  label: string;
  value: string | number;
  icon: LucideIcon;
  tone?: keyof typeof iconTones;
  detail?: string;
  unavailable?: boolean;
}) {
  return (
    <div className="warehouse-panel warehouse-metric-card min-w-0">
      <dt className="warehouse-metric-label flex min-h-9 items-center justify-between gap-1.5 sm:gap-2">
        <span>{label}</span>
        <span className={`grid size-8 shrink-0 place-items-center rounded-lg sm:size-9 sm:rounded-xl ${iconTones[tone]}`}>
          <Icon className="size-[1.125rem]" aria-hidden="true" />
        </span>
      </dt>
      <dd className="warehouse-metric mt-2 wrap-anywhere">{typeof value === 'number' ? value.toLocaleString() : value}</dd>
      {detail && (
        <dd className={`mt-1 text-caption tabular-nums ${unavailable ? 'font-medium text-red-700' : 'text-slate-600'}`}>
          {detail}
        </dd>
      )}
    </div>
  );
}
