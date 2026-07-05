'use client';

import { useCallback, useEffect, useState } from 'react';
import { cmd, q } from '../../lib/api';
import { Toast, Pill, useCommandRunner } from '../../components/ui';

const TERRITORIES = ['US', 'JP', 'EU', 'LATAM', 'IN', 'SEA'];
const PLATFORMS = ['AniStream', 'NetPix', 'HikariTV', 'PrimeToon'];
const LANGS = ['en-US', 'es-419', 'fr-FR', 'de-DE', 'pt-BR', 'hi-IN'];

function Lane({ label, status, reason }) {
  return (
    <div className={`lane ${status}`}>
      <div className="k">{label}</div>
      <Pill v={status} />
      {reason && <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{reason}</div>}
    </div>
  );
}

export default function ReleasesPage() {
  const { toast, busy, run } = useCommandRunner();
  const [sagas, setSagas] = useState([]);
  const [watchId, setWatchId] = useState(null); // releaseRequestId under live watch
  const [animeList, setAnimeList] = useState([]);
  const [form, setForm] = useState({
    animeId: '', seasonNumber: 1, episodeNumber: 1, territory: 'US', platform: 'AniStream',
    channel: 'SVOD', language: 'en-US', scheduledAtUtc: '2026-08-15T15:00',
  });

  const refresh = useCallback(async () => {
    const [all, anime] = await Promise.all([q('sagas/releases'), q('anime?pageSize=60')]);
    if (all) setSagas(all.items || []);
    if (anime) setAnimeList(anime.items || []);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 1500); // saga lanes animate live
    return () => clearInterval(t);
  }, [refresh]);

  const schedule = async () => {
    const anime = animeList.find((a) => a._id === form.animeId);
    if (!anime) return;
    const epId = `${anime._id}-s${String(form.seasonNumber).padStart(2, '0')}e${String(form.episodeNumber).padStart(2, '0')}`;
    const releaseRequestId = crypto.randomUUID();
    const r = await run(() => cmd('release', 'releases/schedule', {
      releaseRequestId, episodeId: epId, animeId: anime._id, animeTitle: anime.titleEnglish,
      territory: form.territory, platform: form.platform, channel: form.channel,
      language: form.language, scheduledAtUtc: new Date(form.scheduledAtUtc).toISOString(),
    }), `Release saga started for ${epId} → three async verifications dispatched`);
    if (r) setWatchId(releaseRequestId);
    refresh();
  };

  const watched = sagas.find((s) => s.releaseRequestId === watchId) || null;

  return (
    <>
      <div className="pagehead">
        <h1>Release Scheduler</h1>
        <div className="sub">Persisted saga: production ⊕ localization ⊕ rights verified over RabbitMQ — no synchronous calls</div>
      </div>

      <div className="grid cols2" style={{ marginBottom: 18 }}>
        <div className="card">
          <h2>Schedule episode release</h2>
          <div className="row">
            <div style={{ flex: 2 }}>
              <label>Anime</label>
              <select value={form.animeId} onChange={(e) => setForm({ ...form, animeId: e.target.value })}>
                <option value="">— pick a title —</option>
                {animeList.map((a) => <option key={a._id} value={a._id}>{a.titleEnglish}</option>)}
              </select>
            </div>
            <div><label>S#</label><input type="number" value={form.seasonNumber} onChange={(e) => setForm({ ...form, seasonNumber: e.target.value })} /></div>
            <div><label>E#</label><input type="number" value={form.episodeNumber} onChange={(e) => setForm({ ...form, episodeNumber: e.target.value })} /></div>
          </div>
          <div className="row">
            <div><label>Territory</label><select value={form.territory} onChange={(e) => setForm({ ...form, territory: e.target.value })}>{TERRITORIES.map((t) => <option key={t}>{t}</option>)}</select></div>
            <div><label>Platform</label><select value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>{PLATFORMS.map((p) => <option key={p}>{p}</option>)}</select></div>
            <div><label>Language</label><select value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>{LANGS.map((l) => <option key={l}>{l}</option>)}</select></div>
          </div>
          <label>Scheduled at (UTC)</label>
          <input type="datetime-local" value={form.scheduledAtUtc} onChange={(e) => setForm({ ...form, scheduledAtUtc: e.target.value })} />
          <button onClick={schedule} disabled={busy || !form.animeId}>🚀 Schedule release (starts saga)</button>
        </div>

        <div className="card">
          <h2>Live saga tracker</h2>
          {!watched ? (
            <div className="muted">Schedule a release to watch its three verifications resolve asynchronously.
              The saga survives restarts — its state lives in SQLite, transitions ride RabbitMQ.</div>
          ) : (
            <>
              <div style={{ fontWeight: 700 }}>{watched.animeTitle} <span className="muted">{watched.episodeId} · {watched.territory}/{watched.platform}</span></div>
              <div className="saga-lanes">
                <Lane label="Production" status={watched.production} reason={watched.reasons?.production} />
                <Lane label="Localization" status={watched.localization} reason={watched.reasons?.localization} />
                <Lane label="Rights" status={watched.rights} reason={watched.reasons?.rights} />
              </div>
              <div className="ec-status" style={{ marginTop: 14 }}>
                Saga status:&nbsp;<Pill v={watched.sagaStatus} />
                {watched.sagaStatus === 'IN_PROGRESS' && <span className="muted"> · awaiting responses…</span>}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <h2>All release sagas ({sagas.length})</h2>
        {sagas.length === 0 && <div className="empty">No sagas yet.</div>}
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead><tr><th>Episode</th><th>Scope</th><th>Scheduled</th><th>Prod</th><th>Loc</th><th>Rights</th><th>Saga</th></tr></thead>
            <tbody>
              {sagas.map((s) => (
                <tr key={s.sagaId} className="clickable" onClick={() => setWatchId(s.releaseRequestId)}>
                  <td><strong>{s.animeTitle || s.animeId}</strong> <span className="muted">{s.episodeId}</span></td>
                  <td className="muted">{s.territory} · {s.platform} · {s.language}</td>
                  <td className="muted">{s.scheduledAtUtc?.replace('T', ' ').slice(0, 16)}</td>
                  <td><Pill v={s.production} /></td>
                  <td><Pill v={s.localization} /></td>
                  <td><Pill v={s.rights} /></td>
                  <td><Pill v={s.sagaStatus} /></td>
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
