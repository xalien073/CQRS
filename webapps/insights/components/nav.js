'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { href: '/', label: 'Executive' },
  { href: '/explorer', label: 'Anime Explorer' },
  { href: '/production', label: 'Production' },
  { href: '/localization', label: 'Localization' },
  { href: '/releases', label: 'Release Center' },
  { href: '/rights', label: 'Rights Watch' },
];

export default function TopNav() {
  const path = usePathname();
  const isActive = (href) => (href === '/' ? path === '/' : path.startsWith(href));
  return (
    <header className="topbar">
      <div className="masthead">
        <div className="logo">🛰️</div>
        <div className="brandtext">
          <div className="b1">NEBULYNX</div>
          <div className="b2">Insights · Read Side</div>
        </div>
      </div>
      <nav className="topnav">
        {ITEMS.map((it) => (
          <Link key={it.href} href={it.href} className={isActive(it.href) ? 'active' : ''}>
            {it.label}
          </Link>
        ))}
      </nav>
      <div className="live"><span className="dot" /> live read models · eventually consistent</div>
    </header>
  );
}
