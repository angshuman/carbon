import type { Metadata } from 'next';
import { Fraunces, Outfit } from 'next/font/google';
import { AuthProvider } from '@/lib/auth';
import './globals.css';
import 'leaflet/dist/leaflet.css';
import 'leaflet-draw/dist/leaflet.draw.css';

const outfit = Outfit({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const fraunces = Fraunces({
  subsets: ['latin'],
  variable: '--font-display',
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
    <html lang="en" className={`${outfit.variable} ${fraunces.variable}`}>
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
