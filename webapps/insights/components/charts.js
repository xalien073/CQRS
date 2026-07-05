'use client';

// Chart kit for the insights portal (dataviz skill):
//  - validated categorical palette on the #150f2e surface, fixed order, assigned
//    by entity — never cycled or reassigned when a filter changes the series count;
//  - thin marks (≤24px), 4px rounded data-end square at the baseline;
//  - text always in text tokens, identity carried by the swatch beside it;
//  - a legend whenever two or more series appear; single series relies on the title.

export const C = {
  violet: '#8b5cf6',
  green: '#059669',
  amber: '#d97706',
  blue: '#0284c7',
  rose: '#f43f5e',
  lime: '#65a30d',
};

// Entity -> color assignments (fixed; shared by every page so identity is stable).
export const STATUS_COLORS = {
  // catalog lifecycle
  ANNOUNCED: C.amber, IN_PRODUCTION: C.violet, AIRING: C.blue, COMPLETED: C.green,
  ARCHIVED: C.lime, CANCELLED: C.rose,
  // production / saga / rights states
  ACTIVE: C.violet, BLOCKED: C.rose, STARTED: C.amber, IN_PROGRESS: C.violet,
  APPROVED: C.green, REJECTED: C.rose, TIMED_OUT: C.amber, SUSPENDED: C.amber,
  REVOKED: C.rose, EXPIRED: C.amber,
};

const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : v);

// Horizontal bars — magnitude comparison, single hue (sequential-style default).
export function HBars({ items, color = C.violet, unit = '' }) {
  const data = (items || []).filter((d) => d && d.value != null);
  if (!data.length) return <div className="empty">No data yet</div>;
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div>
      {data.map((d) => (
        <div className="hbar-row" key={d.label} title={`${d.label}: ${fmt(d.value)}${unit}`}>
          <span className="lbl">{d.label}</span>
          <span className="hbar-track">
            <span
              className="hbar-fill"
              style={{ width: `${(d.value / max) * 100}%`, background: d.color || color }}
            />
          </span>
          <span className="val">{fmt(d.value)}{unit}</span>
        </div>
      ))}
    </div>
  );
}

// One horizontal stacked bar — part-to-whole with a legend (identity via swatches).
export function StackedBar({ segments }) {
  const segs = (segments || []).filter((s) => s.value > 0);
  const total = segs.reduce((n, s) => n + s.value, 0);
  if (!total) return <div className="empty">No data yet</div>;
  return (
    <div>
      <div className="stack">
        {segs.map((s) => (
          <div
            key={s.label}
            style={{ width: `${(s.value / total) * 100}%`, background: s.color }}
            title={`${s.label}: ${fmt(s.value)} (${Math.round((s.value / total) * 100)}%)`}
          />
        ))}
      </div>
      <Legend items={segs.map((s) => ({ label: s.label, color: s.color, value: s.value }))} />
    </div>
  );
}

export function Legend({ items }) {
  if (!items || items.length < 2) return null; // single series: the title names it
  return (
    <div className="lgnd">
      {items.map((it) => (
        <span className="it" key={it.label}>
          <span className="sw" style={{ background: it.color }} />
          {it.label}{it.value != null && <b>&nbsp;{fmt(it.value)}</b>}
        </span>
      ))}
    </div>
  );
}

// Meter — one ratio against a limit; unfilled track is a lighter step of the same ramp.
export function Meter({ pct, color = C.violet }) {
  const clamped = Math.max(0, Math.min(100, pct || 0));
  return (
    <div className="meter" title={`${clamped}%`}>
      <span style={{ width: `${clamped}%`, background: color }} />
    </div>
  );
}

// Rows of "label · meter · %" — completion per category (e.g. localization by language).
export function MeterRows({ items, color = C.blue }) {
  const data = items || [];
  if (!data.length) return <div className="empty">No data yet</div>;
  return (
    <div>
      {data.map((d) => (
        <div className="hbar-row" key={d.label} title={`${d.label}: ${d.pct}% (${d.detail || ''})`}>
          <span className="lbl">{d.label}</span>
          <span><Meter pct={d.pct} color={color} /></span>
          <span className="val">{d.pct}%</span>
        </div>
      ))}
    </div>
  );
}
