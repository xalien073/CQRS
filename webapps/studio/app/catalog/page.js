'use client';

import { useCallback, useEffect, useState } from 'react';
import { cmd, q } from '../../lib/api';
import { Toast, Poster, Pill, Consistency, useCommandRunner } from '../../components/ui';

const EMPTY = {
  animeId: '', titleEnglish: '', titleJapanese: '', synopsis: '', genres: '',
  demographic: 'Shonen', studioId: '', studioName: '', premiereYear: 2026, rating: '',
  posterUrl: '', heroImageUrl: '', status: 'ANNOUNCED',
};

export default function CatalogPage() {
  const { toast, busy, ec, run } = useCommandRunner();
  const [list, setList] = useState([]);
  const [qtext, setQtext] = useState('');
  const [selected, setSelected] = useState(null); // detail doc
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [seasonForm, setSeasonForm] = useState({ seasonNumber: 1, plannedEpisodes: 12, cour: '' });
  const [epForm, setEpForm] = useState({ seasonNumber: 1, episodeNumber: 1, title: '' });

  const refresh = useCallback(async () => {
    const data = await q(`anime?pageSize=60${qtext ? `&q=${encodeURIComponent(qtext)}` : ''}`);
    if (data) setList(data.items || []);
  }, [qtext]);

  const loadDetail = useCallback(async (id) => {
    const doc = await q(`anime/${id}`);
    if (doc && doc.catalog) setSelected(doc);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(() => { refresh(); if (selected) loadDetail(selected._id); }, 4000);
    return () => clearInterval(t);
  }, [refresh, loadDetail, selected?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  const f = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const create = async () => {
    const body = {
      ...form,
      animeId: form.animeId || undefined,
      genres: form.genres.split(',').map((g) => g.trim()).filter(Boolean),
      premiereYear: Number(form.premiereYear) || null,
      rating: form.rating ? Number(form.rating) : null,
    };
    const r = await run(() => cmd('catalog', 'anime-titles', body), `Title registered: ${form.titleEnglish}`,
      { trackWith: (d) => `anime/${d.aggregateId}` });
    if (r) { setShowCreate(false); setForm(EMPTY); loadDetail(r.aggregateId); }
  };

  const addSeason = () => run(
    () => cmd('catalog', `anime-titles/${selected._id}/seasons`, {
      seasonNumber: Number(seasonForm.seasonNumber), plannedEpisodes: Number(seasonForm.plannedEpisodes) || null,
      cour: seasonForm.cour || null,
    }),
    `Season ${seasonForm.seasonNumber} created`, { trackWith: () => `anime/${selected._id}` }
  ).then(() => loadDetail(selected._id));

  const addEpisode = () => run(
    () => cmd('catalog', `anime-titles/${selected._id}/seasons/${epForm.seasonNumber}/episodes`, {
      episodeNumber: Number(epForm.episodeNumber), title: epForm.title || undefined,
    }),
    `Episode added`, { trackWith: () => `anime/${selected._id}` }
  ).then(() => loadDetail(selected._id));

  const lifecycle = (action) => run(
    () => cmd('catalog', `anime-titles/${selected._id}/${action}`, {}),
    `${action} accepted`, { trackWith: () => `anime/${selected._id}` }
  ).then(() => loadDetail(selected._id));

  const cat = selected?.catalog;

  return (
    <>
      <div className="pagehead">
        <h1>Catalog Manager</h1>
        <div className="sub">Anime titles, seasons & episodes · write side → catalog-command</div>
      </div>

      <div className="filters">
        <input placeholder="Search titles…" value={qtext} onChange={(e) => setQtext(e.target.value)} />
        <button className="sm" style={{ marginTop: 0 }} onClick={() => setShowCreate(true)}>＋ Register anime title</button>
      </div>

      <div className="grid cols2">
        <div className="card">
          <h2>Titles · read side ({list.length})</h2>
          <div className="postergrid">
            {list.length === 0 && <div className="empty">No titles yet — register the first one.</div>}
            {list.map((a) => (
              <div key={a._id} className={`postercard ${cat && cat.animeId === a._id ? 'sel' : ''}`} onClick={() => loadDetail(a._id)}>
                <Poster src={a.posterUrl} title={a.titleEnglish} />
                <div className="meta">
                  <div className="t">{a.titleEnglish}</div>
                  <div className="s">{a.studio?.name || '—'} · {a.premiereYear || '—'} · ★{a.rating ?? '—'}</div>
                  <div className="s"><Pill v={a.status} /> <span>{a.episodeCount} eps</span></div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid">
          <div className="card">
            <h2>Title editor · write side</h2>
            {!cat ? (
              <div className="muted">Select a title from the grid (or register a new one) to manage seasons and episodes.</div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                  <div style={{ width: 90, flex: '0 0 auto' }}>
                    <Poster src={cat.posterUrl} title={cat.titleEnglish} />
                  </div>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 17 }}>{cat.titleEnglish}</div>
                    <div className="muted">{cat.titleJapanese} · {cat.studioName} · <Pill v={cat.status} /> · write v{cat.version}</div>
                    <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>{(cat.genres || []).join(' · ')}</div>
                    <div className="btnrow">
                      {cat.status !== 'CANCELLED' && cat.status !== 'ARCHIVED' && (
                        <button className="ghost sm" onClick={() => lifecycle('cancel')} disabled={busy}>Cancel title</button>
                      )}
                      {cat.status !== 'ARCHIVED' && (
                        <button className="danger sm" onClick={() => lifecycle('archive')} disabled={busy}>Archive</button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="row" style={{ marginTop: 16 }}>
                  <div>
                    <h2 style={{ marginBottom: 6 }}>Add season</h2>
                    <label>Season #</label>
                    <input type="number" value={seasonForm.seasonNumber} onChange={(e) => setSeasonForm({ ...seasonForm, seasonNumber: e.target.value })} />
                    <label>Planned episodes</label>
                    <input type="number" value={seasonForm.plannedEpisodes} onChange={(e) => setSeasonForm({ ...seasonForm, plannedEpisodes: e.target.value })} />
                    <button className="sm" onClick={addSeason} disabled={busy}>＋ Season</button>
                  </div>
                  <div>
                    <h2 style={{ marginBottom: 6 }}>Add episode</h2>
                    <label>Season #</label>
                    <input type="number" value={epForm.seasonNumber} onChange={(e) => setEpForm({ ...epForm, seasonNumber: e.target.value })} />
                    <label>Episode # / title</label>
                    <div className="row">
                      <input type="number" value={epForm.episodeNumber} onChange={(e) => setEpForm({ ...epForm, episodeNumber: e.target.value })} />
                      <input placeholder="title (optional)" value={epForm.title} onChange={(e) => setEpForm({ ...epForm, title: e.target.value })} />
                    </div>
                    <button className="sm" onClick={addEpisode} disabled={busy}>＋ Episode</button>
                  </div>
                </div>

                <h2 style={{ marginTop: 18 }}>Seasons & episodes</h2>
                {(cat.seasons || []).map((s) => (
                  <div key={s.seasonNumber} style={{ marginBottom: 10 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>Season {s.seasonNumber} <span className="muted">({(s.episodes || []).length}/{s.plannedEpisodes || '?'} eps)</span></div>
                    <div className="muted" style={{ fontSize: 12, lineHeight: 1.8 }}>
                      {(s.episodes || []).map((ep) => (
                        <span key={ep.episodeId}><code className="k">E{ep.episodeNumber}</code> {ep.title} &nbsp;</span>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
          <Consistency ec={ec} />
        </div>
      </div>

      {showCreate && (
        <>
          <div className="scrim" onClick={() => setShowCreate(false)} />
          <div className="drawer">
            <h2>Register anime title</h2>
            <label>English title *</label><input value={form.titleEnglish} onChange={f('titleEnglish')} />
            <label>Japanese title</label><input value={form.titleJapanese} onChange={f('titleJapanese')} />
            <label>Anime ID (slug, optional)</label><input placeholder="auto-generated if empty" value={form.animeId} onChange={f('animeId')} />
            <label>Synopsis</label><textarea rows={3} value={form.synopsis} onChange={f('synopsis')} />
            <label>Genres (comma separated)</label><input placeholder="Action, Fantasy" value={form.genres} onChange={f('genres')} />
            <div className="row">
              <div><label>Studio ID</label><input value={form.studioId} onChange={f('studioId')} /></div>
              <div><label>Studio name</label><input value={form.studioName} onChange={f('studioName')} /></div>
            </div>
            <div className="row">
              <div><label>Premiere year</label><input type="number" value={form.premiereYear} onChange={f('premiereYear')} /></div>
              <div><label>Rating (0–10)</label><input value={form.rating} onChange={f('rating')} /></div>
              <div><label>Status</label>
                <select value={form.status} onChange={f('status')}>
                  {['ANNOUNCED', 'IN_PRODUCTION', 'AIRING', 'COMPLETED'].map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
            </div>
            <label>Poster URL</label><input placeholder="https://cdn.myanimelist.net/…" value={form.posterUrl} onChange={f('posterUrl')} />
            {form.posterUrl && <div style={{ width: 110, marginTop: 8 }}><Poster src={form.posterUrl} title={form.titleEnglish || 'Preview'} /></div>}
            <label>Hero image URL</label><input value={form.heroImageUrl} onChange={f('heroImageUrl')} />
            <div className="btnrow">
              <button onClick={create} disabled={busy || !form.titleEnglish}>▶ Register (202)</button>
              <button className="ghost" onClick={() => setShowCreate(false)}>Close</button>
            </div>
          </div>
        </>
      )}

      <Toast toast={toast} />
    </>
  );
}
