import './globals.css';
import TopNav from '../components/nav';

export const metadata = {
  title: 'NEBULYNX Insights — Anime Intelligence Portal',
  description: 'Read-side analytics portal over the NEBULYNX CQRS read models.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <TopNav />
        <main className="main">{children}</main>
      </body>
    </html>
  );
}
