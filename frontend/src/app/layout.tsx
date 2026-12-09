import type { Metadata } from 'next';
import { AuthProvider } from '@/lib/auth';
import './globals.css';
import 'leaflet/dist/leaflet.css';
import 'leaflet-draw/dist/leaflet.draw.css';

export const metadata: Metadata = {
  title: 'Carbon Capture Estimator',
  description:
    'Multi-tenant carbon sequestration estimates for wetlands and extensible land types',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const apiUrl =
    process.env.NEXT_PUBLIC_API_URL ??
    process.env.API_URL ??
    'http://localhost:8000';
  const runtimeEnv = JSON.stringify({ apiUrl }).replace(/</g, '\\u003c');

  return (
    <html lang="en">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `window.__ENV=${runtimeEnv}`,
          }}
        />
      </head>
      <body>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
