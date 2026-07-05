'use client';

// Anime Explorer — browsable poster grid over anime_catalog_view with filters.

import { useState } from 'react';
import Link from 'next/link';
import { q } from '../../lib/api';
import { usePoll, Poster, Pill, ErrBox, Empty } from '../../components/widgets';

const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];
const STATUSES = ['ANNOUNCED', 'IN_PRODUCTION', 'AIRING', 'COMPLETED', 'ARCHIVED', 'CANCELLED'];

export default function ExplorerPage() {
  const [f, setF] = useState({ q: '', genre: '', status: '', sort: 'title', page: 1 });
  const set = (k, v) => setF((p) => ({ ...p, [k]: v, page: k === 'page' ? v : 1 }));

  const { data, error } = usePoll(async () => {
    const params = new URLSearchParams();
    if (f.q) params.set('q', f.q);
    if (f.genre) params.set('genre', f.genre);
    if (f.status) params.set('status', f.status);
    params.set('sort', f.sort);
    params.set('page', String(f.page));
    params.set('pageSize', '24');
    return q(`anime?${params}`);
  }, 10000, [f]);

  const items = data?.items || [];
  const totalPages = data ? Math.max(1, Math.ceil(data.total / 24)) : 1;

  return (
    <>
      <div className="pagehead">
        <h1>Anime Explorer</h1>
        <span className="sub">{data ? `${data.total} titles in catalog` : 'Loading catalog…'}</span>
      </div>
      <ErrBox error={error} />

      <div className="filters">
        <input placeholder="Search title…" value={f.q} onChange={(e) => set('q', e.target.value)} />
        <select value={f.genre} onChange={(e) => set('genre', e.target.value)}>
          <option value="">All genres</option>
          {GENRES.map((g) => <option key={g}>{g}</option>)}
        </select>
        <select value={f.status} onChange={(e) => set('status', e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </select>
        <select value={f.sort} onChange={(e) => set('sort', e.target.value)}>
          <option value="title">Sort: Title</option>
          <option value="rating">Sort: Rating</option>
          <option value="year">Sort: Year</option>
        </select>
      </div>

      {items.length === 0 && data && <Empty>No titles match — the catalog fills up as producers register anime in Studio.</Empty>}

      <div className="postergrid">
        {items.map((a) => (
          <Link href={`/explorer/${encodeURIComponent(a._id)}`} key={a._id}>
            <div className="postercard">
              <Poster src={a.posterUrl} title={a.titleEnglish} />
              <div className="meta">
                <div className="t">{a.titleEnglish}</div>
                <div className="s">
                  <span>{a.studio?.name || '—'}{a.premiereYear ? ` · ${a.premiereYear}` : ''}</span>
                  {a.rating != null && <span>★ {a.rating}</span>}
                </div>
                <div style={{ marginTop: 6 }}><Pill v={a.status} /></div>
              </div>
            </div>
          </Link>
        ))}
      </div>

      {totalPages > 1 && (
        <div className="pager">
          <button className="ghost" disabled={f.page <= 1} onClick={() => set('page', f.page - 1)}>← Prev</button>
          <span>Page {f.page} / {totalPages}</span>
          <button className="ghost" disabled={f.page >= totalPages} onClick={() => set('page', f.page + 1)}>Next →</button>
        </div>
      )}
    </>
  );
}
