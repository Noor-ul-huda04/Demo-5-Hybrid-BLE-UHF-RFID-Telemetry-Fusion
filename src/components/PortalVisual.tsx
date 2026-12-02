import React from 'react';

interface PortalVisualProps {
  showTopologyLabels?: boolean;
  cartProgressPct?: number;
  rfidActive?: boolean;
  irActive?: boolean;
}

export const PortalVisual: React.FC<PortalVisualProps> = ({
  showTopologyLabels = false,
  cartProgressPct = 50,
  rfidActive = true,
  irActive = true,
}) => {
  // Clamp visual horizontal position within the arch (35..65 range)
  const clamped = Math.max(0, Math.min(100, cartProgressPct));
  const cartOffsetPx = showTopologyLabels ? 0 : ((clamped - 50) / 50) * 14;

  return (
    <div className="relative w-full rounded-lg border border-slate-200/80 bg-gradient-to-b from-slate-50 to-slate-100/70 p-3 flex items-center justify-center">
      <svg
        viewBox="0 0 360 220"
        className="w-full max-w-[340px] h-auto"
        role="img"
        aria-label="Dock-door UHF RFID portal and rolling tote cart diagram"
      >
        {/* Floor Shadow */}
        <ellipse cx="180" cy="196" rx="126" ry="9" fill="#cbd5e1" opacity="0.55" />

        {/* Aluminum Portal Frame */}
        <rect x="64" y="34" width="14" height="160" rx="2" fill="#94a3b8" stroke="#64748b" strokeWidth="1.2" />
        <rect x="282" y="34" width="14" height="160" rx="2" fill="#94a3b8" stroke="#64748b" strokeWidth="1.2" />
        <rect x="58" y="24" width="244" height="14" rx="2" fill="#cbd5e1" stroke="#64748b" strokeWidth="1.2" />

        {/* Base Plates */}
        <rect x="55" y="189" width="32" height="6" rx="1.5" fill="#475569" />
        <rect x="273" y="189" width="32" height="6" rx="1.5" fill="#475569" />

        {/* Upper Antennas (A1 / A2) */}
        <rect
          x="84"
          y="39"
          width="28"
          height="22"
          rx="3"
          fill={rfidActive ? '#eff6ff' : '#f8fafc'}
          stroke={rfidActive ? '#1d6fe8' : '#64748b'}
          strokeWidth="1.5"
        />
        <rect
          x="248"
          y="39"
          width="28"
          height="22"
          rx="3"
          fill={rfidActive ? '#eff6ff' : '#f8fafc'}
          stroke={rfidActive ? '#1d6fe8' : '#64748b'}
          strokeWidth="1.5"
        />

        {/* Side Antenna Panels */}
        <rect x="78" y="84" width="8" height="44" rx="2" fill="#e2e8f0" stroke="#475569" strokeWidth="1" />
        <rect x="274" y="84" width="8" height="44" rx="2" fill="#e2e8f0" stroke="#475569" strokeWidth="1" />

        {/* IR Optical Gate Pillars (IR1 / IR2) */}
        <rect
          x="44"
          y="136"
          width="10"
          height="56"
          rx="2"
          fill={irActive ? '#ef4444' : '#94a3b8'}
          stroke="#7f1d1d"
          strokeWidth="0.9"
        />
        <rect
          x="306"
          y="136"
          width="10"
          height="56"
          rx="2"
          fill={irActive ? '#ef4444' : '#94a3b8'}
          stroke="#7f1d1d"
          strokeWidth="0.9"
        />

        {/* Optional Topology Labels (Devices View) */}
        {showTopologyLabels && (
          <>
            <line x1="98" y1="64" x2="180" y2="115" stroke="#93c5fd" strokeWidth="1.2" strokeDasharray="3 3" />
            <line x1="262" y1="64" x2="180" y2="115" stroke="#93c5fd" strokeWidth="1.2" strokeDasharray="3 3" />
            <line x1="54" y1="158" x2="306" y2="158" stroke="#fca5a5" strokeWidth="1.2" strokeDasharray="4 3" />
            <circle cx="48" cy="34" r="14" fill="#dbeafe" />
            <text x="48" y="38" textAnchor="middle" className="fill-blue-700 font-bold text-[12px]">
              A1
            </text>
            <circle cx="312" cy="34" r="14" fill="#dbeafe" />
            <text x="312" y="38" textAnchor="middle" className="fill-blue-700 font-bold text-[12px]">
              A2
            </text>
            <text x="26" y="162" textAnchor="middle" className="fill-red-600 font-bold text-[12px]">
              IR1
            </text>
            <text x="334" y="162" textAnchor="middle" className="fill-red-600 font-bold text-[12px]">
              IR2
            </text>
          </>
        )}

        {/* Rolling Tote Cart */}
        <g transform={`translate(${cartOffsetPx}, 0)`}>
          {/* Bottom Stacked Totes */}
          <rect x="134" y="138" width="44" height="32" rx="3" fill="#2b5797" stroke="#1e3a5f" strokeWidth="1.2" />
          <rect x="132" y="135" width="48" height="6" rx="1.5" fill="#1e40af" />
          <rect x="142" y="148" width="12" height="7" rx="1" fill="#e2e8f0" />

          <rect x="182" y="138" width="44" height="32" rx="3" fill="#2b5797" stroke="#1e3a5f" strokeWidth="1.2" />
          <rect x="180" y="135" width="48" height="6" rx="1.5" fill="#1e40af" />
          <rect x="190" y="148" width="12" height="7" rx="1" fill="#e2e8f0" />

          {/* Top Stacked Totes */}
          <rect x="134" y="102" width="44" height="32" rx="3" fill="#3b6cb7" stroke="#1e3a5f" strokeWidth="1.2" />
          <rect x="132" y="99" width="48" height="6" rx="1.5" fill="#1d4ed8" />
          <rect x="142" y="112" width="12" height="7" rx="1" fill="#f8fafc" />

          <rect x="182" y="102" width="44" height="32" rx="3" fill="#3b6cb7" stroke="#1e3a5f" strokeWidth="1.2" />
          <rect x="180" y="99" width="48" height="6" rx="1.5" fill="#1d4ed8" />
          <rect x="190" y="112" width="12" height="7" rx="1" fill="#f8fafc" />

          {/* Cart Platform & Push Handle */}
          <rect x="128" y="170" width="104" height="8" rx="2" fill="#334155" />
          <path d="M230 172 L238 112 L226 112" fill="none" stroke="#475569" strokeWidth="3" strokeLinecap="round" />

          {/* Wheels */}
          <circle cx="142" cy="186" r="8" fill="#1e293b" stroke="#64748b" strokeWidth="2" />
          <circle cx="142" cy="186" r="2.5" fill="#cbd5e1" />
          <circle cx="218" cy="186" r="8" fill="#1e293b" stroke="#64748b" strokeWidth="2" />
          <circle cx="218" cy="186" r="2.5" fill="#cbd5e1" />
        </g>
      </svg>
    </div>
  );
};
