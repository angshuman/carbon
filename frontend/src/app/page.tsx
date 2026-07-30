'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import Link from 'next/link';

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) router.replace('/dashboard');
  }, [loading, user, router]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-brand-50 to-white">
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <p className="text-brand-700 font-medium text-sm tracking-wide uppercase mb-3">
          Nature-based carbon screening
        </p>
        <h1 className="text-4xl md:text-5xl font-bold text-slate-900 tracking-tight mb-4">
          Carbon Capture Estimator
        </h1>
        <p className="text-lg text-slate-600 max-w-2xl mx-auto mb-10">
          Multi-tenant platform for wetland carbon sequestration estimates using
          location data, satellite-backed classification, and AI-assisted
          reports. Extensible to additional land types.
        </p>
        <div className="flex gap-3 justify-center">
          <Link
            href="/login"
            className="px-5 py-2.5 rounded-lg bg-brand-600 text-white font-medium hover:bg-brand-700"
          >
            Sign in
          </Link>
          <Link
            href="/register"
            className="px-5 py-2.5 rounded-lg border border-slate-300 bg-white font-medium hover:bg-slate-50"
          >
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
            <div
              key={c.t}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="font-semibold text-slate-900 mb-1">{c.t}</h3>
              <p className="text-sm text-slate-600">{c.d}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
