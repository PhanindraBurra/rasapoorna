import { useState } from 'react';
import { formatMoney } from '../utils/validation';

export const CHART_PALETTE = {
  blue: '#2477D4',
  sky: '#55A9EF',
  lightBlue: '#A9D7FA',
  navy: '#174A83',
  teal: '#28A7A1',
  green: '#39A879',
  purple: '#8970D6',
  amber: '#E9AE49',
  coral: '#E57D79',
};

export const PAYMENT_COLORS = {
  CASH: '#2477D4',
  UPI: '#39A879',
  CARD: '#E9AE49',
  BANK_TRANSFER: '#28A7A1',
  CREDIT: '#8970D6',
  OTHER: '#8797A9',
};

function fmtCompact(val) {
  const n = Number(val || 0);
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)}Cr`;
  if (n >= 100000) return `₹${(n / 100000).toFixed(2)}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(1)}K`;
  return `₹${n.toFixed(0)}`;
}

function buildSmoothPath(points) {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const cpx = (prev.x + curr.x) / 2;
    d += ` C ${cpx} ${prev.y}, ${cpx} ${curr.y}, ${curr.x} ${curr.y}`;
  }
  return d;
}

/**
 * Miniature real-data sparkline inside KPI cards.
 * Returns null if fewer than 2 real points exist (never invents trends!).
 */
export function MiniSparkline({ values = [], color = '#2477D4', id = 'sp' }) {
  if (!Array.isArray(values) || values.length < 2) return null;
  const nums = values.map((v) => Number(v || 0));
  const max = Math.max(...nums);
  const min = Math.min(...nums);
  const span = max - min || 1;
  const W = 82;
  const H = 28;
  const pts = nums.map((v, i) => ({
    x: (i / (nums.length - 1)) * (W - 4) + 2,
    y: H - 4 - ((v - min) / span) * (H - 8),
  }));
  const lineD = buildSmoothPath(pts);
  const areaD = `${lineD} L ${pts[pts.length - 1].x} ${H} L ${pts[0].x} ${H} Z`;
  const gradId = `spark-${id}`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="bi-sparkline" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={areaD} fill={`url(#${gradId})`} />
      <path d={lineD} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Smooth Interactive Area / Line Chart (real sales trends).
 */
export function AreaLineChart({ data = [], xKey = 'label', yKey = 'sales', color = '#2477D4', emptyText = 'No sales data recorded for this period.' }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  if (!data || data.length === 0) {
    return (
      <div className="bi-chart-empty">
        <p>{emptyText}</p>
      </div>
    );
  }

  const W = 680;
  const H = 230;
  const padL = 54;
  const padR = 20;
  const padT = 20;
  const padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const vals = data.map((d) => Number(d[yKey] || 0));
  const rawMax = Math.max(...vals, 10);
  const maxVal = Math.ceil(rawMax / 4 / 100) * 4 * 100 || rawMax * 1.2;

  const pts = data.map((d, i) => ({
    x: data.length === 1 ? padL + innerW / 2 : padL + (i / (data.length - 1)) * innerW,
    y: padT + innerH - (Number(d[yKey] || 0) / maxVal) * innerH,
    raw: d,
    val: Number(d[yKey] || 0),
  }));

  const lineD = buildSmoothPath(pts);
  const areaD = pts.length > 1
    ? `${lineD} L ${pts[pts.length - 1].x} ${padT + innerH} L ${pts[0].x} ${padT + innerH} Z`
    : '';
  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const active = hoverIdx !== null ? pts[hoverIdx] : null;

  return (
    <div className="bi-area-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="bi-area-svg" role="img" aria-label="Sales overview chart">
        <defs>
          <linearGradient id="bi-sales-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.24" />
            <stop offset="100%" stopColor={color} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map((t) => {
          const y = padT + innerH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#E4EEF7" strokeWidth="1" strokeDasharray={t === 0 ? '' : '3 3'} />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10.5" fill="#61748A" fontWeight="500">
                {fmtCompact(maxVal * t)}
              </text>
            </g>
          );
        })}

        {areaD && <path d={areaD} fill="url(#bi-sales-grad)" />}
        {pts.length > 1 && <path d={lineD} fill="none" stroke={color} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />}

        {active && (
          <line x1={active.x} y1={padT} x2={active.x} y2={padT + innerH} stroke="#93C5FD" strokeWidth="1.5" strokeDasharray="3 3" />
        )}

        {pts.map((p, i) => (
          <g key={i}>
            {(data.length <= 12 || i % Math.ceil(data.length / 8) === 0 || i === data.length - 1) && (
              <text x={p.x} y={H - 8} textAnchor="middle" fontSize="10.5" fill="#61748A" fontWeight="500">
                {p.raw[xKey]}
              </text>
            )}
            <circle
              cx={p.x}
              cy={p.y}
              r={hoverIdx === i ? 6 : 4}
              fill={hoverIdx === i ? color : '#FFFFFF'}
              stroke={color}
              strokeWidth="2.5"
              style={{ cursor: 'pointer', transition: 'r 0.12s ease' }}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
            />
            <rect
              x={p.x - 16}
              y={padT}
              width="32"
              height={innerH}
              fill="transparent"
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
            />
          </g>
        ))}

        {active && (
          <g transform={`translate(${Math.min(Math.max(active.x - 56, padL), W - padR - 114)}, ${Math.max(active.y - 46, 4)})`}>
            <rect width="112" height="36" rx="8" fill="#172B45" opacity="0.96" />
            <text x="56" y="15" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#FFFFFF">{formatMoney(active.val)}</text>
            <text x="56" y="29" textAnchor="middle" fontSize="9.5" fill="#BBD6F2">{active.raw[xKey]} · {active.raw.invoiceCount ?? ''} bills</text>
          </g>
        )}
      </svg>
    </div>
  );
}

/**
 * Interactive Doughnut Chart with center metric & legend (Payment Summary / GST Split).
 */
export function DoughnutChart({ segments = [], totalLabel = 'Total', onSegmentClick, emptyText = 'No payment records in this period.' }) {
  const [hovered, setHovered] = useState(null);
  const total = segments.reduce((s, x) => s + Number(x.value || 0), 0);

  if (!segments || segments.length === 0 || total <= 0) {
    return (
      <div className="bi-chart-empty" style={{ minHeight: 190 }}>
        <p>{emptyText}</p>
      </div>
    );
  }

  const size = 166;
  const stroke = 24;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="bi-donut-layout">
      <div className="bi-donut-svg-wrap">
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#EDF4FC" strokeWidth={stroke} />
          {segments.map((seg, i) => {
            const frac = Number(seg.value) / total;
            const dash = Math.max(0, frac * circumference);
            const curOffset = offset;
            offset += dash;
            const isHover = hovered === i;
            return (
              <circle
                key={seg.label}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isHover ? stroke + 4 : stroke}
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-curOffset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                style={{ cursor: onSegmentClick ? 'pointer' : 'default', transition: 'stroke-width 0.14s ease' }}
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => onSegmentClick?.(seg)}
              />
            );
          })}
        </svg>
        <div className="bi-donut-center">
          <div className="bi-donut-total">{fmtCompact(hovered !== null ? segments[hovered].value : total)}</div>
          <div className="bi-donut-lbl">{hovered !== null ? segments[hovered].label : totalLabel}</div>
        </div>
      </div>

      <div className="bi-donut-legend">
        {segments.map((seg, i) => (
          <button
            key={seg.label}
            type="button"
            className={`bi-legend-row ${hovered === i ? 'active' : ''}`}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
            onClick={() => onSegmentClick?.(seg)}
          >
            <span className="bi-legend-left">
              <span className="bi-legend-dot" style={{ background: seg.color }} />
              <span>{seg.label}</span>
            </span>
            <span className="bi-legend-pct">{seg.percent ?? Math.round((seg.value / total) * 1000) / 10}%</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Clean Horizontal Bar Chart (Branch Performance / Top Items / GST Breakdown).
 */
export function HorizontalBarChart({ rows = [], valueKey = 'sales', labelKey = 'branchName', color = '#2477D4', emptyText = 'No data available for this period.' }) {
  if (!rows || rows.length === 0) {
    return (
      <div className="bi-chart-empty" style={{ minHeight: 140 }}>
        <p>{emptyText}</p>
      </div>
    );
  }
  const max = Math.max(1, ...rows.map((r) => Number(r[valueKey] || 0)));

  return (
    <div className="bi-hbar-list">
      {rows.map((r, i) => {
        const val = Number(r[valueKey] || 0);
        const pct = val > 0 ? Math.max(4, (val / max) * 100) : 0;
        return (
          <div key={r[labelKey] || i} className="bi-hbar-item">
            <div className="bi-hbar-head">
              <strong>{r[labelKey]}</strong>
              <span className="money">{formatMoney(val)}</span>
            </div>
            <div className="bi-hbar-track">
              <div
                className="bi-hbar-fill"
                style={{ width: `${pct}%`, background: r.color || color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
