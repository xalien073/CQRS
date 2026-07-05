'use client';

// Release Center — regional release calendar + the release-verification saga board.
// Sources: regional_release_calendar, upcoming_releases_view, release_saga_dashboard.

import { useState } from 'react';
import { q, fmtDateTime } from '../../lib/api';
import { usePoll, Kpi, Pill, ErrBox, Empty } from '../../components/widgets';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const BOARD = [
  { key: 'IN_PROGRESS', label: 'Verifying', match: (s) => s === 'STARTED' || s === 'IN_PROGRESS' },
  { key: 'APPROVED', label: 'Approved', match: (s) => s === 'APPROVED' },
  { key: 'REJECTED', label: 'Rejected', match: (s) => s === 'REJECTED' },
  { key: 'TIMED_OUT', label: 'Timed out', match: (s) => s === 'TIMED_OUT' },
];

const monthKey = (d) => d.toISOString().slice(0, 7);

export default function ReleasesPage() {
  const [month, setMonth] = useState(monthKey(new Date()));

  const { data, error } = usePoll(async () => {
    const [calendar, upcoming, sagas] = await Promise.all([
      q(`releases/calendar?month=${month}`),
      q('releases/upcoming'),
      q('sagas/releases'),
    ]);
    return { calendar, upcoming, sagas };
  }, 6000, [month]);

  const shiftMonth = (delta) => {
    const [y, m] = month.split('-').map(Number);
    setMonth(monthKey(new Date(Date.UTC(y, m - 1 + delta, 15))));
  };

  // Build the calendar grid (Monday-first).
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  const byDay = {};
  for (const r of data?.calendar?.items || []) {
    const day = r.releaseDate || (r.scheduledAtUtc || '').slice(0, 10);
    (byDay[day] = byDay[day] || []).push(r);
  }
  const todayIso = new Date().toISOString().slice(0, 10);

  const sagas = data?.sagas?.items || [];
  const counts = Object.fromEntries(BOARD.map((c) => [c.key, sagas.filter((s) => c.match(s.sagaStatus)).length]));

  return (
    <>
      <div className="pagehead">
        <h1>Release Center</h1>
        <span className="sub">Global release calendar &amp; saga verification board</span>
      </div>
      <ErrBox error={error} />

      <div className="kpis">
        <Kpi n={data?.upcoming?.total} l="Upcoming releases" tone="violet" />
        <Kpi n={counts.IN_PROGRESS} l="Verifying now" tone={counts.IN_PROGRESS ? 'warn' : ''} />
        <Kpi n={counts.APPROVED} l="Approved" tone="ok" />
        <Kpi n={counts.REJECTED + counts.TIMED_OUT} l="Rejected / timed out" tone={counts.REJECTED + counts.TIMED_OUT ? 'danger' : 'ok'} />
      </div>

      <div className="card">
        <div className="cal-head">
          <button className="ghost" onClick={() => shiftMonth(-1)}>← Prev</button>
          <span className="m">{new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
          <button className="ghost" onClick={() => shiftMonth(1)}>Next →</button>
        </div>
        <div className="calendar">
          {DOW.map((d) => <div className="dow" key={d}>{d}</div>)}
          {cells.map((d, i) => {
            if (d === null) return <div className="cal-day out" key={`x${i}`} />;
            const iso = `${month}-${String(d).padStart(2, '0')}`;
            return (
              <div className={`cal-day ${iso === todayIso ? 'today' : ''}`} key={iso}>
                <div className="d">{d}</div>
                {(byDay[iso] || []).map((r) => (
                  <div className="cal-chip" key={r._id} title={`${r.animeTitle} ${r.episodeId?.split('-').pop()?.toUpperCase()} · ${r.territory} · ${r.platform} · ${r.language}`}>
                    {r.animeTitle} · {r.territory}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h2>Saga board</h2>
        <div className="cardsub">Each release request fans out production / localization / rights verifications</div>
        <div className="sagaboard">
          {BOARD.map((colDef) => {
            const items = sagas.filter((s) => colDef.match(s.sagaStatus)).slice(0, 12);
            return (
              <div className="scol" key={colDef.key}>
                <h3>{colDef.label} <span>{counts[colDef.key]}</span></h3>
                {items.length === 0 && <div className="empty" style={{ padding: 12, fontSize: 12 }}>—</div>}
                {items.map((s) => (
                  <div className="scard" key={s._id}>
                    <div className="t">{s.animeTitle || s.animeId} · {s.episodeId?.split('-').pop()?.toUpperCase()}</div>
                    <div className="s">{s.territory} · {s.platform} · {s.language}</div>
                    <div className="s">{fmtDateTime(s.scheduledAtUtc)}</div>
                    <div className="lanes">
                      <span className={`ln ${s.production}`}>Prod</span>
                      <span className={`ln ${s.localization}`}>Loc</span>
                      <span className={`ln ${s.rights}`}>Rights</span>
                    </div>
                    {Object.keys(s.reasons || {}).length > 0 && (
                      <div className="s" style={{ color: 'var(--danger)' }}>
                        {Object.entries(s.reasons).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h2>Next scheduled releases</h2>
        {(data?.upcoming?.items || []).length === 0 ? <Empty>No approved upcoming releases yet.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Anime</th><th>Episode</th><th>Territory</th><th>Platform</th><th>Language</th><th>When</th><th>Status</th></tr></thead>
            <tbody>
              {data.upcoming.items.slice(0, 15).map((r) => (
                <tr key={r._id}>
                  <td>{r.animeTitle}</td>
                  <td>{r.episodeId?.split('-').pop()?.toUpperCase()}</td>
                  <td>{r.territory}</td>
                  <td className="muted">{r.platform}</td>
                  <td className="muted">{r.language}</td>
                  <td className="muted">{fmtDateTime(r.scheduledAtUtc)}</td>
                  <td><Pill v={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
