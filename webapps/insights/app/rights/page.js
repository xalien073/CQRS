'use client';

// Rights Watch — distribution license expirations & conflicts over
// rights_expiration_dashboard.

import { useState } from 'react';
import { q, fmtDate, daysUntil } from '../../lib/api';
import { usePoll, Kpi, Pill, ErrBox, Empty } from '../../components/widgets';

const TERRITORIES = ['GLOBAL', 'NA', 'EU', 'LATAM', 'SEA', 'JP', 'IN', 'MENA', 'ANZ'];
const STATUSES = ['ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED'];

function DaysLeft({ endUtc }) {
  const d = daysUntil(endUtc);
  if (d == null) return <span className="muted">—</span>;
  const color = d < 0 ? 'var(--text-dim)' : d <= 30 ? 'var(--danger)' : d <= 90 ? 'var(--warn)' : 'var(--ok)';
  return <span style={{ color, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{d < 0 ? 'expired' : `${d}d`}</span>;
}

export default function RightsPage() {
  const [f, setF] = useState({ status: '', territory: '', page: 1 });
  const set = (k, v) => setF((p) => ({ ...p, [k]: v, page: k === 'page' ? v : 1 }));

  const { data, error } = usePoll(async () => {
    const params = new URLSearchParams({ page: String(f.page), pageSize: '20' });
    if (f.status) params.set('status', f.status);
    if (f.territory) params.set('territory', f.territory);
    const [licenses, expiring, exec] = await Promise.all([
      q(`rights?${params}`),
      q('rights/expiring?withinDays=90'),
      q('dashboards/executive').catch(() => null),
    ]);
    return { licenses, expiring, exec };
  }, 8000, [f]);

  const rs = data?.exec?.rights;
  const totalPages = data?.licenses ? Math.max(1, Math.ceil(data.licenses.total / 20)) : 1;

  return (
    <>
      <div className="pagehead">
        <h1>Rights Watch</h1>
        <span className="sub">Distribution license windows, exclusivity &amp; expirations</span>
      </div>
      <ErrBox error={error} />

      <div className="kpis">
        <Kpi n={rs?.byStatus?.ACTIVE || 0} l="Active licenses" tone="violet" />
        <Kpi n={rs?.expiringWithin30Days} l="Expiring ≤ 30 days" tone={rs?.expiringWithin30Days ? 'danger' : 'ok'} />
        <Kpi n={rs?.expiringWithin90Days} l="Expiring ≤ 90 days" tone={rs?.expiringWithin90Days ? 'warn' : 'ok'} />
        <Kpi n={rs?.byStatus?.SUSPENDED || 0} l="Suspended" />
        <Kpi n={rs?.byStatus?.REVOKED || 0} l="Revoked" />
      </div>

      <div className="card">
        <h2>Expiring within 90 days</h2>
        <div className="cardsub">Active windows closing soon — renewal candidates</div>
        {(data?.expiring?.items || []).length === 0 ? <Empty>No active licenses expiring in the next 90 days.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Anime</th><th>Licensee</th><th>Territory</th><th>Channel</th><th>Window ends</th><th>Days left</th><th></th></tr></thead>
            <tbody>
              {data.expiring.items.map((l) => (
                <tr key={l._id}>
                  <td>{l.animeTitle || l.animeId}</td>
                  <td>{l.licensee}</td>
                  <td>{l.territory}</td>
                  <td className="muted">{l.channel}</td>
                  <td className="muted">{fmtDate(l.windowEndUtc)}</td>
                  <td><DaysLeft endUtc={l.windowEndUtc} /></td>
                  <td>{l.exclusive && <span className="pill EXCLUSIVE">EXCLUSIVE</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h2>All licenses</h2>
        <div className="filters" style={{ marginTop: 4 }}>
          <select value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s}>{s}</option>)}
          </select>
          <select value={f.territory} onChange={(e) => set('territory', e.target.value)}>
            <option value="">All territories</option>
            {TERRITORIES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        {(data?.licenses?.items || []).length === 0 ? <Empty>No licenses match the filters.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Anime</th><th>Licensee</th><th>Territory</th><th>Channel</th><th>Window</th><th>Days left</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {data.licenses.items.map((l) => (
                <tr key={l._id}>
                  <td>{l.animeTitle || l.animeId}</td>
                  <td>{l.licensee}</td>
                  <td>{l.territory}</td>
                  <td className="muted">{l.channel}</td>
                  <td className="muted">{fmtDate(l.windowStartUtc)} → {fmtDate(l.windowEndUtc)}</td>
                  <td>{l.status === 'ACTIVE' ? <DaysLeft endUtc={l.windowEndUtc} /> : <span className="muted">—</span>}</td>
                  <td><Pill v={l.status} /></td>
                  <td>{l.exclusive && <span className="pill EXCLUSIVE">EXCL</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {totalPages > 1 && (
          <div className="pager">
            <button className="ghost" disabled={f.page <= 1} onClick={() => set('page', f.page - 1)}>← Prev</button>
            <span>Page {f.page} / {totalPages}</span>
            <button className="ghost" disabled={f.page >= totalPages} onClick={() => set('page', f.page + 1)}>Next →</button>
          </div>
        )}
      </div>
    </>
  );
}
