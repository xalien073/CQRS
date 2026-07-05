'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { href: '/', ico: '◈', label: 'Overview' },
  { href: '/catalog', ico: '🎬', label: 'Catalog Manager' },
  { href: '/production', ico: '🎨', label: 'Production Board' },
  { href: '/localization', ico: '🌐', label: 'Localization' },
  { href: '/rights', ico: '📜', label: 'Rights Desk' },
  { href: '/releases', ico: '🚀', label: 'Release Scheduler' },
  { href: '/admin', ico: '⚙', label: 'Admin' },
];

export default function Nav() {
  const path = usePathname();
  return (
    <aside className="side">
      <div className="masthead">
        <div className="logo">◆</div>
        <div className="brandtext">
          <div className="b1">NEBULYNX</div>
          <div className="b2">Studio Console</div>
        </div>
      </div>
      {ITEMS.map((it) => (
        <Link key={it.href} href={it.href}
          className={`nav-item ${path === it.href || (it.href !== '/' && path.startsWith(it.href)) ? 'active' : ''}`}>
          <span className="ico">{it.ico}</span>
          <span className="nav-label">{it.label}</span>
        </Link>
      ))}
      <div className="side-foot">
        Write side · commands only<br />
        SQLite → outbox → RabbitMQ → MongoDB
      </div>
    </aside>
  );
}
