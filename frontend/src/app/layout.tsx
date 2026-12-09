import type { Metadata } from 'next';
import { Source_Sans_3 } from 'next/font/google';
import { AuthProvider } from '@/lib/auth';
import './globals.css';
import 'leaflet/dist/leaflet.css';
import 'leaflet-draw/dist/leaflet.draw.css';

const sourceSans = Source_Sans_3({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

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
    <html lang="en" className={sourceSans.variable}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `window.__ENV=${runtimeEnv}`,
          }}
        />
      </head>
      <body className="font-sans">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
