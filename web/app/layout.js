import './globals.css';

export const metadata = {
  title: 'NEBULYNX — Production Intelligence',
  description: 'CQRS foundation: SQLite write model → RabbitMQ → MongoDB read model',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
