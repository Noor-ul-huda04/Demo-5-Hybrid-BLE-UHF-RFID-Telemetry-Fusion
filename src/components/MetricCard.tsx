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
  chart,
}: {
  label: string;
  value: string | number;
  icon: LucideIcon;
  tone?: keyof typeof iconTones;
  detail?: string;
  unavailable?: boolean;
  chart?: {
    label: string;
    values: readonly number[];
    scale?: number;
    unit?: string;
  };
}) {
  const chartMax = chart ? Math.max(chart.scale ?? 0, ...chart.values, 0) : 0;
  const chartDescription = chart
    ? `${chart.label}: ${chart.values.map((reading) => reading.toLocaleString()).join(', ')}${chart.unit ? ` ${chart.unit}` : ''}`
    : undefined;
  return (
    <div className="warehouse-panel warehouse-metric-card min-w-0" data-tone={tone} data-chart={Boolean(chart?.values.length)}>
      <dt className="warehouse-metric-label">
        <span className="min-w-0 text-pretty">{label}</span>
        <span className={`warehouse-metric-icon ${iconTones[tone]}`}>
          <Icon className="size-4" aria-hidden="true" />
        </span>
      </dt>
      <dd className="warehouse-metric wrap-anywhere">{typeof value === 'number' ? value.toLocaleString() : value}</dd>
      {detail && (
        <dd className={`warehouse-metric-detail ${unavailable ? 'font-medium text-red-700' : 'text-slate-600'}`}>
          {detail}
        </dd>
      )}
      {chart && chart.values.length > 0 && (
        <dd className="warehouse-metric-chart">
          <span className="warehouse-metric-chart-panel" role="img" aria-label={chartDescription} title={chartDescription}>
            <span className="warehouse-metric-chart-bars" aria-hidden="true">
              {chart.values.map((reading, index) => (
                <span key={index} className="warehouse-metric-chart-track">
                  {reading > 0 && (
                    <span
                      className="warehouse-metric-chart-bar"
                      style={{ height: `${(100 * reading) / chartMax}%` }}
                    />
                  )}
                </span>
              ))}
            </span>
          </span>
        </dd>
      )}
    </div>
  );
}
