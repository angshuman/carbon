'use client';

import dynamic from 'next/dynamic';
import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import type { PlaceSearchResult } from '@/components/MapDraw';
import {
  circleAreaHa,
  formatAreaHa,
  isPointInIndiaBbox,
} from '@/lib/geo';

const MapCircle = dynamic(() => import('@/components/MapCircle'), { ssr: false });

const DEFAULT_RADII = [5, 10, 25];

export default function NewSpeciesPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [nameLocked, setNameLocked] = useState(false);
  const [description, setDescription] = useState('');
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [placeLabel, setPlaceLabel] = useState('');
  const [r1, setR1] = useState(5);
  const [r2, setR2] = useState(10);
  const [r3, setR3] = useState(25);
  const [useThird, setUseThird] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dataset, setDataset] = useState<{
    ready: boolean;
    version?: string;
    counts?: Record<string, number>;
    error?: string;
  } | null>(null);

  useEffect(() => {
    api.speciesDataset().then(setDataset).catch(() => {
      setDataset({ ready: false, error: 'Could not reach dataset endpoint' });
    });
  }, []);

  const radii = useThird ? [r1, r2, r3] : [r1, r2];
  const outer = Math.max(...radii);

  function onPoint(lat: number, lng: number, place?: PlaceSearchResult) {
    setPoint({ lat, lng });
    const label = place?.displayName || place?.address || '';
    if (label) setPlaceLabel(label);
    if (!nameLocked) {
      setName(label ? `${label.split(',')[0]} species screening` : 'Species screening');
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!point) {
      setError('Click the map or search to set a center point.');
      return;
    }
    if (!isPointInIndiaBbox(point.lat, point.lng)) {
      setError('This product only screens sites in India.');
      return;
    }
    const unique = [...new Set(radii.filter((r) => r >= 1 && r <= 50))];
    if (unique.length < 2) {
      setError('Choose two or three unique radii between 1 and 50 km.');
      return;
    }
    setBusy(true);
    try {
      const { project } = await api.createSpeciesScreening({
        name: name.trim() || 'Species screening',
        description,
        lat: point.lat,
        lng: point.lng,
        radiiKm: unique.sort((a, b) => a - b),
        locationLabel: placeLabel || undefined,
      });
      router.push(`/species/${project._id}?run=1`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <Link href="/species" className="text-sm text-slate-600 hover:text-slate-900">
        ← Species screenings
      </Link>
      <h1 className="text-2xl font-bold mt-1 mb-1">New endangered-species screening</h1>
      <p className="text-sm text-slate-500 mb-4 max-w-3xl">
        India only. Drop a point and two or three radii. The report uses a built-in
        GBIF threatened-occurrence grid plus OSM protected-site centers.
      </p>

      {dataset && (
        <p className="text-xs text-slate-500 mb-4">
          Snapshot {dataset.ready ? dataset.version : 'not built'}
          {dataset.counts
            ? ` · ${dataset.counts.species} species · ${dataset.counts.cells} cells · ${dataset.counts.protectedAreas} OSM sites`
            : ''}
          {dataset.error ? ` · ${dataset.error}` : ''}
        </p>
      )}

      <form onSubmit={onSubmit} className="space-y-5">
        <div className="grid md:grid-cols-3 gap-3">
          <label className="text-sm md:col-span-2">
            Name
            <input
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameLocked(true);
              }}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="text-sm">
            Notes
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            Radius 1 (km)
            <input
              type="number"
              min={1}
              max={50}
              step={1}
              value={r1}
              onChange={(e) => setR1(Number(e.target.value))}
              className="mt-1 block w-28 rounded border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-sm">
            Radius 2 (km)
            <input
              type="number"
              min={1}
              max={50}
              step={1}
              value={r2}
              onChange={(e) => setR2(Number(e.target.value))}
              className="mt-1 block w-28 rounded border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-sm flex items-center gap-2 pb-2">
            <input
              type="checkbox"
              checked={useThird}
              onChange={(e) => setUseThird(e.target.checked)}
            />
            Third radius
          </label>
          {useThird && (
            <label className="text-sm">
              Radius 3 (km)
              <input
                type="number"
                min={1}
                max={50}
                step={1}
                value={r3}
                onChange={(e) => setR3(Number(e.target.value))}
                className="mt-1 block w-28 rounded border border-slate-300 px-2 py-1.5 text-sm"
              />
            </label>
          )}
          <p className="text-xs text-slate-500 pb-2">
            Outer buffer {outer} km ≈ {formatAreaHa(circleAreaHa(outer))}. Defaults{' '}
            {DEFAULT_RADII.join('/')} km.
          </p>
        </div>

        <MapCircle
          point={point}
          radiiKm={radii}
          onPointChange={onPoint}
          height="460px"
        />

        {error && (
          <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 rounded-lg bg-slate-800 text-white text-sm font-medium disabled:opacity-50"
        >
          {busy ? 'Creating…' : 'Create and run screening'}
        </button>
      </form>
    </AppShell>
  );
}
