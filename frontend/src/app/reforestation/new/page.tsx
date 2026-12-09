'use client';

import dynamic from 'next/dynamic';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { api, Region, TreeSpecies } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { DrawnGeometry } from '@/components/MapDraw';
import {
  formatAreaHa,
  maxAoiAreaHaFromOrg,
  polygonAreaHa,
} from '@/lib/geo';

const MapDraw = dynamic(() => import('@/components/MapDraw'), { ssr: false });

export default function NewReforestationPage() {
  const router = useRouter();
  const { organization } = useAuth();
  const maxAreaHa = useMemo(
    () => maxAoiAreaHaFromOrg(organization),
    [organization]
  );
  const [name, setName] = useState('');
  const [nameLocked, setNameLocked] = useState(false);
  const [description, setDescription] = useState('');
  const [geometry, setGeometry] = useState<DrawnGeometry | null>(null);
  const [areaOk, setAreaOk] = useState(true);
  const [regions, setRegions] = useState<Region[]>([]);
  const [regionId, setRegionId] = useState('');
  const [species, setSpecies] = useState<TreeSpecies[]>([]);
  const [primarySpecies, setPrimarySpecies] = useState('mixed_native_tropical');
  const [coveragePct, setCoveragePct] = useState(70);
  const [treeCount, setTreeCount] = useState<string>('');
  const [horizonYears, setHorizonYears] = useState(20);
  const [offsetGoal, setOffsetGoal] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'draw' | 'region'>('draw');

  useEffect(() => {
    api.listRegions().then((d) => setRegions(d.regions)).catch(console.error);
    api.listReforestationSpecies().then((d) => {
      setSpecies(d.species);
      if (d.species[0]) setPrimarySpecies(d.species[0].slug);
    });
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const intent = {
        name,
        description,
        targetCoveragePct: coveragePct,
        targetTreeCount: treeCount ? parseInt(treeCount, 10) : undefined,
        primarySpeciesSlug: primarySpecies,
        horizonYears,
        offsetGoalTco2ePerYear: offsetGoal ? parseFloat(offsetGoal) : undefined,
      };

      let project;
      if (mode === 'region') {
        if (!regionId) throw new Error('Select a region');
        const res = await api.createReforestationProject({
          name,
          description,
          regionId,
          intent,
        });
        project = res.project;
      } else {
        if (!geometry) throw new Error('Draw a polygon on the map');
        if (!areaOk || polygonAreaHa(geometry) > maxAreaHa) {
          throw new Error(
            `AOI exceeds the max area of ${formatAreaHa(maxAreaHa)}. Draw a smaller region.`
          );
        }
        const res = await api.createReforestationProject({
          name,
          description,
          geometry,
          intent,
        });
        project = res.project;
      }

      // Open project — user runs full analysis with live logs on detail page
      router.push(`/reforestation/${project._id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <Link href="/reforestation" className="text-sm text-emerald-700">
        ← Projects
      </Link>
      <h1 className="text-2xl font-bold mt-1 mb-4">New reforestation project</h1>
      <p className="text-sm text-slate-500 mb-4">
        Max AOI for your plan:{' '}
        <strong className="text-slate-700">{formatAreaHa(maxAreaHa)}</strong>
        {' '}(~{(maxAreaHa / 100).toFixed(0)} km²).
      </p>

      <form onSubmit={onSubmit} className="space-y-5 max-w-3xl">
        <label className="block text-sm">
          Project name
          <input
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameLocked(true);
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            placeholder="e.g. Acme offset parcel — Phase 1"
          />
        </label>
        <label className="block text-sm">
          Description
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <div className="flex gap-2 border-b border-slate-200">
          {(
            [
              ['draw', 'Draw AOI'],
              ['region', 'Use existing region'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${
                mode === id
                  ? 'border-emerald-600 text-emerald-800'
                  : 'border-transparent text-slate-500'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'draw' ? (
          <div>
            <p className="text-sm text-slate-500 mb-2">
              Search for a place or region to frame the map, then draw the planting
              AOI with polygon or rectangle tools.
            </p>
            <MapDraw
              center={[15, 80]}
              zoom={4}
              maxAreaHa={maxAreaHa}
              onGeometryChange={setGeometry}
              onAreaStatus={(s) => setAreaOk(s.ok)}
              onPlaceSelect={(place) => {
                if (!nameLocked) {
                  setName(place.displayName.slice(0, 80));
                }
              }}
            />
            {geometry && (
              <p className="mt-2 text-xs text-emerald-700">
                Geometry captured ({geometry.type}) ·{' '}
                {formatAreaHa(polygonAreaHa(geometry))}
              </p>
            )}
          </div>
        ) : (
          <select
            value={regionId}
            onChange={(e) => setRegionId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Select region…</option>
            {regions.map((r) => (
              <option key={r._id} value={r._id}>
                {r.name}
              </option>
            ))}
          </select>
        )}

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 grid sm:grid-cols-2 gap-3">
          <label className="block text-sm">
            Primary species
            <select
              value={primarySpecies}
              onChange={(e) => setPrimarySpecies(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {species.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.name} (max {s.maxTreesPerHa}/ha)
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Target coverage of plantable area (%)
            <input
              type="number"
              min={1}
              max={100}
              value={coveragePct}
              onChange={(e) => setCoveragePct(parseInt(e.target.value, 10) || 70)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            />
          </label>
          <label className="block text-sm">
            Target tree count (optional)
            <input
              type="number"
              min={1}
              value={treeCount}
              onChange={(e) => setTreeCount(e.target.value)}
              placeholder="Leave blank to use coverage × density"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            />
          </label>
          <label className="block text-sm">
            Horizon (years)
            <input
              type="number"
              min={1}
              max={100}
              value={horizonYears}
              onChange={(e) => setHorizonYears(parseInt(e.target.value, 10) || 20)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            />
          </label>
          <label className="block text-sm sm:col-span-2">
            Annual offset goal t CO₂e/yr (optional)
            <input
              type="number"
              min={0}
              step="0.1"
              value={offsetGoal}
              onChange={(e) => setOffsetGoal(e.target.value)}
              placeholder="e.g. company Scope emissions to offset"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            />
          </label>
        </div>

        {error && (
          <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="px-5 py-2.5 rounded-lg bg-emerald-700 text-white font-medium disabled:opacity-60"
        >
          {busy ? 'Creating…' : 'Create project'}
        </button>
      </form>
    </AppShell>
  );
}
