'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { q } from '../lib/api';
import { Pill } from '../components/ui';

export default function Overview() {
  const [exec, setExec] = useState(null);
  const [blocked, setBlocked] = useState([]);
  const [sagas, setSagas] = useState([]);

  useEffect(() => {
    const load = async () => {
      const [e, b, s] = await Promise.all([
        q('dashboards/executive'), q('productions/blocked'), q('sagas/releases'),
      ]);
      if (e) setExec(e);
      if (b) setBlocked(b.items || []);
      if (s) setSagas((s.items || []).slice(0, 6));
    };
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);

  const p = exec?.production || {};
  const r = exec?.releases || {};

  return (
    <>
      <div className="pagehead">
        <h1>Studio Overview</h1>
        <div className="sub">Command center · live from the read models (eventually consistent)</div>
      </div>

      <div className="kpis">
        <div className="kpi violet"><div className="n">{exec?.totalTitles ?? '—'}</div><div className="l">Anime Titles</div></div>
        <div className="kpi"><div className="n">{p.totalEpisodes ?? '—'}</div><div className="l">Episodes in Production</div></div>
        <div className="kpi danger"><div className="n">{p.byStatus?.BLOCKED ?? 0}</div><div className="l">Blocked</div></div>
        <div className="kpi ok"><div className="n">{p.byStatus?.COMPLETED ?? 0}</div><div className="l">Completed</div></div>
        <div className="kpi warn"><div className="n">{exec?.rights?.expiringWithin90Days ?? 0}</div><div className="l">Licenses exp. 90d</div></div>
        <div className="kpi violet"><div className="n">{r.upcomingTotal ?? 0}</div><div className="l">Upcoming Releases</div></div>
      </div>

      <div className="grid cols2">
        <div className="card">
          <h2>⚠ Blocked productions</h2>
          {blocked.length === 0 && <div className="empty">Nothing blocked. Smooth sailing.</div>}
          <table className="tbl"><tbody>
            {blocked.slice(0, 8).map((b) => (
              <tr key={b._id}>
                <td><strong>{b.animeTitle}</strong> <span className="muted">S{b.season}E{b.episode}</span></td>
                <td><code className="k">{b.currentStage}</code></td>
                <td className="muted">{b.blockerReason}</td>
              </tr>
            ))}
          </tbody></table>
          <Link href="/production"><button className="ghost sm">Open production board →</button></Link>
        </div>

        <div className="card">
          <h2>🚀 Recent release sagas</h2>
          {sagas.length === 0 && <div className="empty">No release sagas yet — schedule one.</div>}
          <table className="tbl"><tbody>
            {sagas.map((s) => (
              <tr key={s.sagaId}>
                <td><strong>{s.animeTitle || s.animeId}</strong> <span className="muted">{s.episodeId}</span></td>
                <td className="muted">{s.territory} · {s.platform}</td>
                <td><Pill v={s.sagaStatus} /></td>
              </tr>
            ))}
          </tbody></table>
          <Link href="/releases"><button className="ghost sm">Open release scheduler →</button></Link>
        </div>
      </div>

      <div className="grid cols3" style={{ marginTop: 18 }}>
        {[
          { href: '/catalog', t: '🎬 Catalog Manager', d: 'Register titles, seasons and episodes with rich metadata and posters.' },
          { href: '/production', t: '🎨 Production Board', d: 'Drive episodes through the 11-stage pipeline; blockers, rejections, studio assignment.' },
          { href: '/localization', t: '🌐 Localization Workbench', d: 'Subs & dubs across languages and territories, translation review and QC.' },
        ].map((c) => (
          <Link key={c.href} href={c.href}>
            <div className="card" style={{ height: '100%' }}>
              <h2>{c.t}</h2>
              <div className="muted">{c.d}</div>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
