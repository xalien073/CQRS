'use client';

import { useCallback, useEffect, useState } from 'react';
import { cmd, q } from '../../lib/api';
import { Toast, Pill, useCommandRunner } from '../../components/ui';

const TERRITORIES = ['US', 'JP', 'EU', 'LATAM', 'IN', 'SEA'];
const CHANNELS = ['SVOD', 'AVOD', 'TV', 'THEATRICAL'];

export default function RightsPage() {
  const { toast, busy, run } = useCommandRunner();
  const [items, setItems] = useState([]);
  const [animeList, setAnimeList] = useState([]);
  const [form, setForm] = useState({
    animeId: '', licensee: 'AniStream', territory: 'US', channel: 'SVOD',
    windowStartUtc: '2026-01-01', windowEndUtc: '2027-01-01', exclusive: false,
  });
  const [extendDate, setExtendDate] = useState('2027-12-31');

  const refresh = useCallback(async () => {
    const [list, anime] = await Promise.all([q('rights?pageSize=100'), q('anime?pageSize=60')]);
    if (list) setItems(list.items || []);
    if (anime) setAnimeList(anime.items || []);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3500);
    return () => clearInterval(t);
  }, [refresh]);

  const register = async () => {
    const anime = animeList.find((a) => a._id === form.animeId);
    if (!anime) return;
    await run(() => cmd('rights', 'licenses', {
      animeId: anime._id, animeTitle: anime.titleEnglish, licensee: form.licensee,
      territory: form.territory, channel: form.channel,
      windowStartUtc: new Date(form.windowStartUtc).toISOString(),
      windowEndUtc: new Date(form.windowEndUtc).toISOString(),
      exclusive: form.exclusive,
    }), `License registered for ${anime.titleEnglish} (${form.territory}/${form.channel})`);
    refresh();
  };

  const act = (lic, path, body, msg) =>
    run(() => cmd('rights', `licenses/${lic._id}/${path}`, body || {}), msg).then(refresh);

  const daysLeft = (end) => Math.ceil((new Date(end) - Date.now()) / 86400000);

  return (
    <>
      <div className="pagehead">
        <h1>Rights Desk</h1>
        <div className="sub">Distribution licenses, exclusivity & validity windows · rights-command</div>
      </div>

      <div className="grid cols2" style={{ marginBottom: 18 }}>
        <div className="card">
          <h2>Register distribution license</h2>
          <div className="row">
            <div style={{ flex: 2 }}>
              <label>Anime</label>
              <select value={form.animeId} onChange={(e) => setForm({ ...form, animeId: e.target.value })}>
                <option value="">— pick a title —</option>
                {animeList.map((a) => <option key={a._id} value={a._id}>{a.titleEnglish}</option>)}
              </select>
            </div>
            <div><label>Licensee</label><input value={form.licensee} onChange={(e) => setForm({ ...form, licensee: e.target.value })} /></div>
          </div>
          <div className="row">
            <div><label>Territory</label><select value={form.territory} onChange={(e) => setForm({ ...form, territory: e.target.value })}>{TERRITORIES.map((t) => <option key={t}>{t}</option>)}</select></div>
            <div><label>Channel</label><select value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>{CHANNELS.map((c) => <option key={c}>{c}</option>)}</select></div>
            <div><label>Window start</label><input type="date" value={form.windowStartUtc} onChange={(e) => setForm({ ...form, windowStartUtc: e.target.value })} /></div>
            <div><label>Window end</label><input type="date" value={form.windowEndUtc} onChange={(e) => setForm({ ...form, windowEndUtc: e.target.value })} /></div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={form.exclusive} onChange={(e) => setForm({ ...form, exclusive: e.target.checked })} />
            Exclusive license (conflicting exclusives are rejected with 422)
          </label>
          <button onClick={register} disabled={busy || !form.animeId}>▶ Register license (202)</button>
        </div>

        <div className="card">
          <h2>Extend window (selected via table buttons)</h2>
          <label>New window end</label>
          <input type="date" value={extendDate} onChange={(e) => setExtendDate(e.target.value)} />
          <div className="muted" style={{ marginTop: 10 }}>
            Use the per-row actions: suspend ⏸, reinstate ▶, revoke ✕ (terminal), extend ⏩ to the date above.
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Licenses · read side ({items.length})</h2>
        {items.length === 0 && <div className="empty">No licenses registered.</div>}
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead><tr><th>Anime</th><th>Licensee</th><th>Scope</th><th>Window</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {items.map((l) => (
                <tr key={l._id}>
                  <td><strong>{l.animeTitle || l.animeId}</strong>{l.exclusive && <span className="pill gray" style={{ marginLeft: 6 }}>EXCLUSIVE</span>}</td>
                  <td>{l.licensee}</td>
                  <td><code className="k">{l.territory}/{l.channel}</code></td>
                  <td className="muted">
                    {l.windowStartUtc?.slice(0, 10)} → {l.windowEndUtc?.slice(0, 10)}
                    {l.status === 'ACTIVE' && <div style={{ fontSize: 11, color: daysLeft(l.windowEndUtc) < 90 ? 'var(--warn)' : 'inherit' }}>{daysLeft(l.windowEndUtc)}d left</div>}
                  </td>
                  <td><Pill v={l.status} /></td>
                  <td>
                    <div className="btnrow">
                      {l.status === 'ACTIVE' && <button className="ghost sm" disabled={busy} onClick={() => act(l, 'suspend', { reason: 'Manual suspension' }, 'License suspended')}>⏸</button>}
                      {l.status === 'SUSPENDED' && <button className="ghost sm" disabled={busy} onClick={() => act(l, 'reinstate', {}, 'License reinstated')}>▶</button>}
                      {l.status !== 'REVOKED' && (
                        <>
                          <button className="ghost sm" disabled={busy} onClick={() => act(l, 'extend', { newWindowEndUtc: new Date(extendDate).toISOString() }, 'Window extended')}>⏩</button>
                          <button className="danger sm" disabled={busy} onClick={() => act(l, 'revoke', { reason: 'Manual revocation' }, 'License revoked (terminal)')}>✕</button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Toast toast={toast} />
    </>
  );
}
