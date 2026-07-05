import './globals.css';
import Nav from '../components/nav';

export const metadata = {
  title: 'NEBULYNX Studio — Production Console',
  description: 'Write-side console: catalog, production, localization, rights, release orchestration',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <div className="appshell">
          <Nav />
          <main className="main">{children}</main>
        </div>
      </body>
    </html>
  );
}
