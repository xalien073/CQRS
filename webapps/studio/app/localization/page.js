'use client';

import { useCallback, useEffect, useState } from 'react';
import { cmd, q } from '../../lib/api';
import { Toast, Pill, useCommandRunner } from '../../components/ui';

const LANGS = ['en-US', 'es-419', 'fr-FR', 'de-DE', 'pt-BR', 'hi-IN'];
const TERRITORIES = ['US', 'LATAM', 'EU', 'BR', 'IN', 'SEA', 'JP'];
const VENDORS = [
  { id: 'v-iyuno', name: 'Iyuno' }, { id: 'v-vsi', name: 'VSI Group' }, { id: 'v-abang', name: 'Abang Studios' },
];

// state -> available transitions (endpoint, label, needs)
function actionsFor(job) {
  const a = [];
  const t = (path, label, body) => a.push({ path, label, body });
  if (job.state !== 'APPROVED') t('assign-vendor', '👥 Assign vendor', { vendor: true });
  switch (job.state) {
    case 'REQUESTED': t('start-translation', '▶ Start translation'); break;
    case 'TRANSLATION_IN_PROGRESS': t('submit-translation', '⇧ Submit translation'); break;
    case 'TRANSLATION_REVIEW':
      if (!job.translationApproved) {
        t('approve-translation', '✓ Approve translation');
        t('reject', '✕ Reject to translation', { returnTo: 'TRANSLATION_IN_PROGRESS', reason: 'Translation revisions required' });
      } else {
        t(job.type === 'SUB' ? 'start-subtitles' : 'start-dub', job.type === 'SUB' ? '▶ Start subtitle production' : '▶ Start dub recording');
      }
      break;
    case 'SUBTITLE_PRODUCTION':
    case 'DUB_RECORDING': t('submit-qc', '⇧ Submit for QC'); break;
    case 'LOCALIZATION_QC':
      t('approve', '✓ Approve localization');
      t('reject', '✕ Reject from QC', { returnTo: job.type === 'SUB' ? 'SUBTITLE_PRODUCTION' : 'DUB_RECORDING', reason: 'QC failed' });
      break;
    default: break;
  }
  return a;
}

export default function LocalizationPage() {
  const { toast, busy, run } = useCommandRunner();
  const [items, setItems] = useState([]);
  const [state, setState] = useState('');
  const [lang, setLang] = useState('');
  const [animeList, setAnimeList] = useState([]);
  const [wiz, setWiz] = useState({ animeId: '', seasonNumber: 1, episodeNumber: 1, language: 'en-US', territory: 'US', type: 'SUB' });
  const [vendor, setVendor] = useState('v-iyuno');

  const refresh = useCallback(async () => {
    const filters = [state && `state=${state}`, lang && `language=${lang}`].filter(Boolean).join('&');
    const [list, anime] = await Promise.all([
      q(`localizations?pageSize=100${filters ? `&${filters}` : ''}`), q('anime?pageSize=60'),
    ]);
    if (list) setItems(list.items || []);
    if (anime) setAnimeList(anime.items || []);
  }, [state, lang]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3500);
    return () => clearInterval(t);
  }, [refresh]);

  const request = async () => {
    const anime = animeList.find((a) => a._id === wiz.animeId);
    if (!anime) return;
    const epId = `${anime._id}-s${String(wiz.seasonNumber).padStart(2, '0')}e${String(wiz.episodeNumber).padStart(2, '0')}`;
    await run(() => cmd('localization', 'localizations', {
      episodeId: epId, animeId: anime._id, animeTitle: anime.titleEnglish,
      language: wiz.language, territory: wiz.territory, type: wiz.type,
    }), `Localization requested: ${epId} ${wiz.language} ${wiz.type}`);
    refresh();
  };

  const transition = async (job, action) => {
    const body = action.body?.vendor ? VENDORS.find((v) => v.id === vendor) && { vendorId: vendor, vendorName: VENDORS.find((v) => v.id === vendor).name }
      : action.body || {};
    await run(() => cmd('localization', `localizations/${job.jobId}/${action.path}`, body), `${action.label} → accepted`);
    refresh();
  };

  return (
    <>
      <div className="pagehead">
        <h1>Localization Workbench</h1>
        <div className="sub">Subs & dubs across languages/territories · localization-command</div>
      </div>

      <div className="grid cols2" style={{ marginBottom: 18 }}>
        <div className="card">
          <h2>Request localization</h2>
          <div className="row">
            <div style={{ flex: 2 }}>
              <label>Anime</label>
              <select value={wiz.animeId} onChange={(e) => setWiz({ ...wiz, animeId: e.target.value })}>
                <option value="">— pick a title —</option>
                {animeList.map((a) => <option key={a._id} value={a._id}>{a.titleEnglish}</option>)}
              </select>
            </div>
            <div><label>S#</label><input type="number" value={wiz.seasonNumber} onChange={(e) => setWiz({ ...wiz, seasonNumber: e.target.value })} /></div>
            <div><label>E#</label><input type="number" value={wiz.episodeNumber} onChange={(e) => setWiz({ ...wiz, episodeNumber: e.target.value })} /></div>
          </div>
          <div className="row">
            <div><label>Language</label><select value={wiz.language} onChange={(e) => setWiz({ ...wiz, language: e.target.value })}>{LANGS.map((l) => <option key={l}>{l}</option>)}</select></div>
            <div><label>Territory</label><select value={wiz.territory} onChange={(e) => setWiz({ ...wiz, territory: e.target.value })}>{TERRITORIES.map((t) => <option key={t}>{t}</option>)}</select></div>
            <div><label>Type</label><select value={wiz.type} onChange={(e) => setWiz({ ...wiz, type: e.target.value })}><option>SUB</option><option>DUB</option></select></div>
          </div>
          <button onClick={request} disabled={busy || !wiz.animeId}>▶ Request localization (202)</button>
        </div>

        <div className="card">
          <h2>Filters & vendor</h2>
          <div className="row">
            <div>
              <label>State</label>
              <select value={state} onChange={(e) => setState(e.target.value)}>
                <option value="">All states</option>
                {['REQUESTED', 'TRANSLATION_IN_PROGRESS', 'TRANSLATION_REVIEW', 'SUBTITLE_PRODUCTION', 'DUB_RECORDING', 'LOCALIZATION_QC', 'APPROVED'].map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label>Language</label>
              <select value={lang} onChange={(e) => setLang(e.target.value)}>
                <option value="">All languages</option>
                {LANGS.map((l) => <option key={l}>{l}</option>)}
              </select>
            </div>
            <div>
              <label>Vendor (for assignment)</label>
              <select value={vendor} onChange={(e) => setVendor(e.target.value)}>
                {VENDORS.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Jobs · read side ({items.length})</h2>
        {items.length === 0 && <div className="empty">No localization jobs match.</div>}
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead><tr><th>Episode</th><th>Lang</th><th>Terr</th><th>Type</th><th>State</th><th>Vendor</th><th>Actions</th></tr></thead>
            <tbody>
              {items.map((j) => (
                <tr key={j._id}>
                  <td><strong>{j.animeTitle || j.animeId}</strong> <span className="muted">{j.episodeId}</span></td>
                  <td>{j.language}</td>
                  <td>{j.territory}</td>
                  <td><code className="k">{j.type}</code></td>
                  <td><Pill v={j.state} />{j.rejectionReason && <div className="muted" style={{ fontSize: 11 }}>✕ {j.rejectionReason}</div>}</td>
                  <td className="muted">{j.vendorName || '—'}</td>
                  <td>
                    <div className="btnrow">
                      {actionsFor(j).map((a) => (
                        <button key={a.path + a.label} className="ghost sm" disabled={busy} onClick={() => transition(j, a)}>{a.label}</button>
                      ))}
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
