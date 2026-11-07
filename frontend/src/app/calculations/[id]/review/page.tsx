'use client';

/**
 * Legacy route: calculation review used to be a separate page.
 * Ground carbon is now a single-page workspace on the site (region).
 * Redirect so old bookmarks / links still work.
 */

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';

export default function CalculationReviewRedirectPage() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Prefer lightweight get; fall back to review payload
        let regionId = '';
        try {
          const d = await api.getCalculation(id);
          const r = d.calculation.regionId;
          regionId =
            typeof r === 'object' && r && '_id' in r
              ? String((r as { _id: string })._id)
              : String(r);
        } catch {
          const d = await api.getCalculationReview(id);
          const r = d.calculation.regionId;
          regionId =
            typeof r === 'object' && r && '_id' in r
              ? String((r as { _id: string })._id)
              : String(r);
        }
        if (!cancelled && regionId) {
          router.replace(`/regions/${regionId}?calc=${id}`);
        } else if (!cancelled) {
          setError('Could not find the site for this calculation.');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to open site');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, router]);

  return (
    <AppShell>
      <p className="text-slate-500 text-sm">
        {error || 'Opening site workspace…'}
      </p>
      {error && (
        <Link href="/regions" className="text-brand-700 text-sm mt-2 inline-block">
          ← Sites
        </Link>
      )}
    </AppShell>
  );
}
