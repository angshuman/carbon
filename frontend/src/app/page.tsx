'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import Link from 'next/link';

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) router.replace('/hub');
  }, [loading, user, router]);

  return (
    <div className="min-h-screen">
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <p className="inline-block text-xs font-semibold tracking-widest uppercase mb-4 px-2 py-1 rounded-md border-2 border-ink bg-butter">
          Nature-based carbon screening
        </p>
        <h1 className="text-4xl md:text-5xl font-semibold text-ink tracking-tight mb-4">
          Carbon Capture Estimator
        </h1>
        <p className="text-lg text-ink/70 max-w-2xl mx-auto mb-10">
          Multi-tenant platform for wetland carbon sequestration estimates using
          location data, satellite-backed classification, and AI-assisted
          reports. Extensible to additional land types.
        </p>
        <div className="flex gap-3 justify-center">
          <Link href="/login" className="btn-primary px-5 py-2.5">
            Sign in
          </Link>
          <Link href="/register" className="btn-secondary px-5 py-2.5">
            Create organization
          </Link>
        </div>
        <div className="mt-16 grid md:grid-cols-3 gap-6 text-left">
          {[
            {
              t: 'Licensed organizations',
              d: 'Seats, tiers, expiry, and feature flags ready for commercial rollout.',
            },
            {
              t: 'Map & Google Earth AOIs',
              d: 'Draw regions, search places, or import GeoJSON from Google Earth.',
            },
            {
              t: 'Reports you can manage',
              d: 'Generate full reports with OpenAI, version edits, export PDF.',
            },
          ].map((c) => (
            <div key={c.t} className="card p-5">
              <h3 className="font-display font-semibold text-ink mb-1">{c.t}</h3>
              <p className="text-sm text-ink/70">{c.d}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
