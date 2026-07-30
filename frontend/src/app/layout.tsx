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
  return (
    <html lang="en">
      <body>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
