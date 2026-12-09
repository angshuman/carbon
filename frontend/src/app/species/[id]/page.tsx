'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { LiveAgentLog } from '@/components/LiveAgentLog';
import { HorizontalBarChart, PieChart } from '@/components/charts';
import { ProductBadge } from '@/components/ProductBadge';
import type { PlaceSearchResult } from '@/components/MapDraw';
import {
  api,
  type ReasoningLogEntry,
  type SpeciesScreening,
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  circleAreaHa,
  formatAreaHa,
  isPointInIndiaBbox,
} from '@/lib/geo';
import { postSse } from '@/lib/sse';

const MapCircle = dynamic(() => import('@/components/MapCircle'), { ssr: false });

const RING_COLORS = ['#334155', '#0369a1', '#78716c'];

type Pkg = {
  disclaimer?: string;
  sources?: Array<{
    name: string;
    url: string;
    license: string;
    role: string;
    citation?: string;
  }>;
  datasetsUsed?: Array<{ key: string; title: string; license: string }>;
  totals?: { species?: number; CR?: number; EN?: number; VU?: number; protectedAreas?: number };
  rings?: Array<{
    radiusKm: number;
    speciesCount: number;
    newSpeciesCount: number;
    byCategory: { CR: number; EN: number; VU: number };
    protectedAreaCount: number;
    areaHa: number;
  }>;
  species?: Array<{
    key: number;
    canonical: string;
    name: string;
    cat: string;
    className?: string;
    family?: string;
    innermostKm: number;
    occurrenceCount: number;
    sources: Array<{ title: string; license: string; datasetKey: string }>;
  }>;
  protectedAreas?: Array<{
    name: string;
    kind: string;
    lat: number;
    lng: number;
    distanceKm: number;
    osmUrl: string;
    license: string;
  }>;
  charts?: {
    categorySlices?: Array<{ label: string; value: number; color: string }>;
    ringBars?: Array<{ label: string; value: number; color: string }>;
  };
  documentControl?: {
    datasetVersion?: string;
    screeningLevel?: boolean;
    notFor?: string[];
    intendedUse?: string;
  };
  site?: {
    name?: string;
    locationLabel?: string;
    lat?: number;
    lng?: number;
    radiiKm?: number[];
  };
};

function catClass(cat: string): string {
  if (cat === 'CR') return 'bg-rose-100 text-rose-900';
  if (cat === 'EN') return 'bg-orange-100 text-orange-900';
  return 'bg-amber-100 text-amber-900';
}

function samePoint(
  a: { lat: number; lng: number } | null,
  b: { lat: number; lng: number } | null
): boolean {
  if (!a || !b) return a === b;
  return Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lng - b.lng) < 1e-6;
}

function radiiKey(r: number[]): string {
  return [...r].filter((n) => Number.isFinite(n)).sort((a, b) => a - b).join(',');
}

function uniqueRadii(values: number[]): number[] {
  return [...new Set(values.filter((r) => r >= 1 && r <= 50))].sort((a, b) => a - b);
}

export default function SpeciesDetailPage() {
  const params = useParams();
  const search = useSearchParams();
  const { organization } = useAuth();
  const id = String(params.id || '');
  const autoRun = search.get('run') === '1';
  const canPdf =
    organization?.freeUsage || organization?.features?.exportPdf !== false;
  const [project, setProject] = useState<SpeciesScreening | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [liveLogs, setLiveLogs] = useState<ReasoningLogEntry[]>([]);
  const [liveStatus, setLiveStatus] = useState('');
  const [draftPoint, setDraftPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [r1, setR1] = useState(5);
  const [r2, setR2] = useState(10);
  const [r3, setR3] = useState(25);
  const [useThird, setUseThird] = useState(true);
  const [draftName, setDraftName] = useState('');
  const [nameLocked, setNameLocked] = useState(false);
  const [placeLabel, setPlaceLabel] = useState('');
  const [legalOpen, setLegalOpen] = useState(false);
  const started = useRef(false);

  const load = useCallback(async () => {
    const d = await api.getSpeciesScreening(id);
    setProject(d.project);
    const coords = d.project.center?.coordinates;
    if (coords) setDraftPoint({ lat: coords[1], lng: coords[0] });
    const saved = d.project.radiiKm || [];
    if (saved[0] != null) setR1(saved[0]);
    if (saved[1] != null) setR2(saved[1]);
    setUseThird(saved.length > 2);
    if (saved[2] != null) setR3(saved[2]);
    setDraftName(d.project.name);
    setPlaceLabel(d.project.locationLabel || '');
    setNameLocked(false);
  }, [id]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  useEffect(() => {
    if (!legalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLegalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [legalOpen]);

  const draftRadii = useThird ? [r1, r2, r3] : [r1, r2];
  const savedPoint = project?.center?.coordinates
    ? { lat: project.center.coordinates[1], lng: project.center.coordinates[0] }
    : null;
  const dirty =
    !!project &&
    (!samePoint(draftPoint, savedPoint) ||
      radiiKey(draftRadii) !== radiiKey(project.radiiKm || []) ||
      (draftName.trim() && draftName.trim() !== project.name));

  const runScreen = useCallback(async () => {
    if (!id || !draftPoint) return;
    const radii = uniqueRadii(useThird ? [r1, r2, r3] : [r1, r2]);
    if (radii.length < 2) {
      setError('Choose two or three unique radii between 1 and 50 km.');
      return;
    }
    if (!isPointInIndiaBbox(draftPoint.lat, draftPoint.lng)) {
      setError('This product only screens sites in India.');
      return;
    }
    setBusy(true);
    setError('');
    setLiveLogs([]);
    setLiveStatus('Starting…');
    try {
      await postSse(
        `/species/${id}/screen-stream`,
        {
          lat: draftPoint.lat,
          lng: draftPoint.lng,
          radiiKm: radii,
          locationLabel: placeLabel || undefined,
          name: draftName.trim() || undefined,
        },
        {
          onStatus: (d) => setLiveStatus(d.message || 'Working…'),
          onLog: (entry) => {
            setLiveLogs((prev) => [...prev, entry]);
            setLiveStatus(`${entry.phase}: ${entry.level}`);
          },
          onComplete: async () => {
            setLiveStatus('Screening complete');
            await load();
          },
          onError: (d) => setError(d.error || 'Screening failed'),
        }
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Screening failed');
    } finally {
      setBusy(false);
    }
  }, [id, draftPoint, r1, r2, r3, useThird, placeLabel, draftName, load]);

  useEffect(() => {
    if (!project || started.current || !draftPoint) return;
    if (project.status === 'draft' || (autoRun && !project.report)) {
      started.current = true;
      void runScreen();
    }
  }, [project, autoRun, runScreen, draftPoint]);

  function onPoint(lat: number, lng: number, place?: PlaceSearchResult) {
    setDraftPoint({ lat, lng });
    const label = place?.displayName || place?.address || '';
    if (label) {
      setPlaceLabel(label);
      if (!nameLocked) {
        setDraftName(`${label.split(',')[0].trim()} species screening`);
      }
    }
  }

  async function downloadPdf() {
    if (!id) return;
    setPdfBusy(true);
    setError('');
    try {
      const blob = await api.downloadSpeciesReportPdf(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `species-screening-${id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDF failed');
    } finally {
      setPdfBusy(false);
    }
  }

  const pkg = (project?.report?.package || project?.result || {}) as Pkg;
  const point = draftPoint;
  const radii = uniqueRadii(draftRadii);
  const outer = Math.max(...draftRadii.filter((n) => n > 0), 1);
  const displayTitle =
    draftName.trim() || project?.report?.title || project?.name || 'Species screening';
  const inIndia = point ? isPointInIndiaBbox(point.lat, point.lng) : true;
  const runRadii = pkg.site?.radiiKm || project?.radiiKm || radii;
  const runOuter = runRadii[runRadii.length - 1];
  const runPlace = pkg.site?.locationLabel || project?.locationLabel || '';
  const shortSummary =
    pkg.totals?.species != null
      ? `${pkg.totals.species} threatened species (CR ${pkg.totals.CR ?? 0}, EN ${pkg.totals.EN ?? 0}, VU ${pkg.totals.VU ?? 0}) recorded within ${runOuter ?? '—'} km${runPlace ? ` of ${runPlace}` : ''}. ${pkg.totals.protectedAreas ?? 0} nearby protected sites.`
      : (project?.report?.summary || '').replace(
          /\s*Occurrence-based screening[^.]*\./i,
          ''
        ).trim();

  const speciesByCat = useMemo(() => {
    const list = pkg.species || [];
    return {
      CR: list.filter((s) => s.cat === 'CR'),
      EN: list.filter((s) => s.cat === 'EN'),
      VU: list.filter((s) => s.cat === 'VU'),
    };
  }, [pkg.species]);

  return (
    <AppShell>
      <Link href="/species" className="text-sm text-slate-600 hover:text-slate-900">
        ← Species screenings
      </Link>
      <div className="mt-1 mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{displayTitle}</h1>
            <ProductBadge productId="species_screening" />
            {dirty && (
              <span className="text-[11px] font-medium uppercase tracking-wide text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                Selection changed
              </span>
            )}
          </div>
          <p className="text-sm text-slate-500 mt-1">
            {point ? `${point.lat.toFixed(4)}°N, ${point.lng.toFixed(4)}°E` : ''}
            {radii.length ? ` · ${radii.join('/')} km` : ''}
            {` · ${formatAreaHa(circleAreaHa(outer))} outer buffer`}
            {placeLabel ? ` · ${placeLabel}` : ''}
            {pkg.documentControl?.datasetVersion
              ? ` · snapshot ${pkg.documentControl.datasetVersion}`
              : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || !point}
            onClick={() => void runScreen()}
            className="px-4 py-2 rounded-lg bg-slate-800 text-white text-sm font-medium disabled:opacity-50"
          >
            {busy
              ? 'Screening…'
              : dirty
                ? 'Apply and rerun'
                : project?.report
                  ? 'Re-run screening'
                  : 'Run screening'}
          </button>
          {project?.report && canPdf && (
            <button
              type="button"
              disabled={pdfBusy || busy}
              onClick={() => void downloadPdf()}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-medium disabled:opacity-50"
            >
              {pdfBusy ? 'Preparing PDF…' : dirty ? 'PDF of last run' : 'Download PDF'}
            </button>
          )}
          {project?.report && !canPdf && (
            <span className="px-4 py-2 rounded-lg bg-slate-100 text-slate-500 text-sm">
              PDF (upgrade to download)
            </span>
          )}
          {project?.report && (
            <button
              type="button"
              onClick={() => setLegalOpen(true)}
              className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-sm font-medium"
            >
              Sources & legal
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
      )}
      {project?.errorMessage && !busy && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
          {project.errorMessage}
        </p>
      )}

      {(busy || liveLogs.length > 0) && (
        <div className="mb-6">
          <LiveAgentLog
            entries={liveLogs}
            status={busy ? liveStatus : 'Finished'}
            title="Screening progress"
            live={busy}
          />
        </div>
      )}

      {point && (
        <div className="mb-6 rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <label className="text-sm min-w-[220px] flex-1">
              Report name
              <input
                value={draftName}
                onChange={(e) => {
                  setDraftName(e.target.value);
                  setNameLocked(true);
                }}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </label>
            <label className="text-sm">
              Radius 1 (km)
              <input
                type="range"
                min={1}
                max={50}
                value={r1}
                onChange={(e) => setR1(Number(e.target.value))}
                className="mt-1 block w-36"
              />
              <input
                type="number"
                min={1}
                max={50}
                value={r1}
                onChange={(e) => setR1(Number(e.target.value))}
                className="mt-1 w-20 rounded border border-slate-300 px-2 py-1 text-sm"
              />
            </label>
            <label className="text-sm">
              Radius 2 (km)
              <input
                type="range"
                min={1}
                max={50}
                value={r2}
                onChange={(e) => setR2(Number(e.target.value))}
                className="mt-1 block w-36"
              />
              <input
                type="number"
                min={1}
                max={50}
                value={r2}
                onChange={(e) => setR2(Number(e.target.value))}
                className="mt-1 w-20 rounded border border-slate-300 px-2 py-1 text-sm"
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
                  type="range"
                  min={1}
                  max={50}
                  value={r3}
                  onChange={(e) => setR3(Number(e.target.value))}
                  className="mt-1 block w-36"
                />
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={r3}
                  onChange={(e) => setR3(Number(e.target.value))}
                  className="mt-1 w-20 rounded border border-slate-300 px-2 py-1 text-sm"
                />
              </label>
            )}
          </div>
          <p className="text-xs text-slate-500 mb-3">
            Click the map or search to move the point. Circles update live; rerun
            to refresh species counts, title, and sources.
            {point && !inIndia && (
              <span className="text-red-600 font-medium"> Point is outside India.</span>
            )}
          </p>
          <MapCircle
            point={point}
            radiiKm={radii.length >= 2 ? radii : draftRadii}
            onPointChange={onPoint}
            enableSearch
            protectedAreas={dirty ? [] : pkg.protectedAreas || []}
            height="380px"
          />
          <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-600">
            {radii.map((r, i) => (
              <span key={r} className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ background: RING_COLORS[i] || RING_COLORS[0] }}
                />
                {r} km
              </span>
            ))}
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-green-500" />
              OSM protected sites{dirty ? ' (last run — rerun to refresh)' : ''}
            </span>
          </div>
        </div>
      )}

      {dirty && project?.report && (
        <p className="mb-4 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Point, radii, or name changed. The tables below are from the last run.
          Click <span className="font-medium">Apply and rerun</span> to regenerate
          the report and PDF from this selection.
        </p>
      )}

      {shortSummary && (
        <div className="mb-6 rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-start justify-between gap-3">
          <p className="text-sm text-slate-700 max-w-3xl">{shortSummary}</p>
          <button
            type="button"
            onClick={() => setLegalOpen(true)}
            className="text-sm text-slate-700 font-medium underline underline-offset-2 shrink-0"
          >
            Sources & legal
          </button>
        </div>
      )}

      {pkg.charts && (
        <div className="grid md:grid-cols-2 gap-4 mb-6">
          <PieChart
            title="Threatened species by IUCN category"
            slices={pkg.charts.categorySlices || []}
            unit="taxa"
          />
          <HorizontalBarChart
            title="Species count by radius"
            bars={pkg.charts.ringBars || []}
            unit="taxa"
            xAxis={{ label: 'Threatened taxa recorded' }}
          />
        </div>
      )}

      {pkg.rings && (
        <div className="mb-6 overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-3 py-2">Radius</th>
                <th className="px-3 py-2">Species</th>
                <th className="px-3 py-2">New in ring</th>
                <th className="px-3 py-2">CR / EN / VU</th>
                <th className="px-3 py-2">OSM sites</th>
              </tr>
            </thead>
            <tbody>
              {pkg.rings.map((r) => (
                <tr key={r.radiusKm} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium">{r.radiusKm} km</td>
                  <td className="px-3 py-2">{r.speciesCount}</td>
                  <td className="px-3 py-2">{r.newSpeciesCount}</td>
                  <td className="px-3 py-2">
                    {r.byCategory.CR} / {r.byCategory.EN} / {r.byCategory.VU}
                  </td>
                  <td className="px-3 py-2">{r.protectedAreaCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(['CR', 'EN', 'VU'] as const).map((cat) => (
        <section key={cat} className="mb-6">
          <h2 className="font-semibold text-slate-900 mb-2">
            {cat === 'CR' ? 'Critically Endangered' : cat === 'EN' ? 'Endangered' : 'Vulnerable'}{' '}
            <span className="text-slate-400 font-normal">({speciesByCat[cat].length})</span>
          </h2>
          {speciesByCat[cat].length === 0 ? (
            <p className="text-sm text-slate-500">None in this snapshot for the outer radius.</p>
          ) : (
            <ul className="rounded-xl border border-slate-200 divide-y divide-slate-100 bg-white">
              {speciesByCat[cat].slice(0, 60).map((s) => (
                <li key={s.key} className="px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${catClass(s.cat)}`}>
                      {s.cat}
                    </span>
                    <span className="font-medium text-slate-900">{s.canonical}</span>
                    <span className="text-xs text-slate-500">
                      {s.className || s.family} · first at {s.innermostKm} km · {s.occurrenceCount} GBIF records
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Sources:{' '}
                    {s.sources.slice(0, 3).map((x) => x.title).join('; ') || 'GBIF'}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}

      {pkg.protectedAreas && pkg.protectedAreas.length > 0 && (
        <section className="mb-6">
          <h2 className="font-semibold text-slate-900 mb-2">
            Nearby protected sites
          </h2>
          <ul className="text-sm space-y-1">
            {pkg.protectedAreas.slice(0, 30).map((p) => (
              <li key={`${p.name}-${p.distanceKm}`}>
                <a href={p.osmUrl} className="text-slate-800 underline underline-offset-2" target="_blank" rel="noreferrer">
                  {p.name}
                </a>{' '}
                <span className="text-slate-500">
                  ({p.kind}) · {p.distanceKm} km
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {legalOpen && (
        <div
          className="fixed inset-0 z-[2000] flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:p-8"
          onClick={() => setLegalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="species-legal-title"
            className="relative w-full max-w-2xl rounded-xl bg-white shadow-xl my-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <h2 id="species-legal-title" className="text-lg font-semibold text-slate-900">
                Sources & legal notes
              </h2>
              <button
                type="button"
                onClick={() => setLegalOpen(false)}
                className="rounded-md px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
              >
                Close
              </button>
            </div>
            <div className="px-5 py-4 space-y-5 text-sm text-slate-700 max-h-[70vh] overflow-y-auto">
              <p>
                {pkg.disclaimer ||
                  'Occurrence-based screening of GBIF threatened-species records and OSM protected-site centers. Absence of records is not absence of species.'}
              </p>
              <section>
                <h3 className="font-semibold text-slate-900 mb-1">What this uses</h3>
                <p>
                  India GBIF occurrences with IUCN categories CR, EN, or VU (CC0 and CC BY only).
                  IUCN Red List <span className="font-medium">categories on named taxa</span> are
                  unrestricted. Protected-site names are OpenStreetMap (ODbL).
                </p>
              </section>
              <section>
                <h3 className="font-semibold text-slate-900 mb-1">What this does not use</h3>
                <p>
                  IUCN range polygons, the World Database on Protected Areas, Key Biodiversity
                  Areas, or IBAT. Commercial range / PA / KBA screening is sold by{' '}
                  <a
                    href="https://www.ibat-alliance.org/"
                    className="text-slate-800 underline"
                    target="_blank"
                    rel="noreferrer"
                  >
                    IBAT
                  </a>
                  .
                </p>
              </section>
              {pkg.documentControl?.notFor && pkg.documentControl.notFor.length > 0 && (
                <section>
                  <h3 className="font-semibold text-slate-900 mb-1">Not a substitute for</h3>
                  <p>{pkg.documentControl.notFor.join(' · ')}</p>
                </section>
              )}
              {pkg.sources && pkg.sources.length > 0 && (
                <section>
                  <h3 className="font-semibold text-slate-900 mb-1">Sources</h3>
                  <ul className="space-y-2">
                    {pkg.sources.map((s) => (
                      <li key={s.name}>
                        <a
                          href={s.url}
                          className="text-slate-800 font-medium underline underline-offset-2"
                          target="_blank"
                          rel="noreferrer"
                        >
                          {s.name}
                        </a>
                        <span className="text-slate-500">
                          {' '}
                          — {s.role}. License: {s.license}.
                        </span>
                        {s.citation ? (
                          <div className="text-xs text-slate-500 mt-0.5">{s.citation}</div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {pkg.datasetsUsed && pkg.datasetsUsed.length > 0 && (
                <section>
                  <h3 className="font-semibold text-slate-900 mb-1">
                    GBIF datasets in this AOI ({pkg.datasetsUsed.length})
                  </h3>
                  <ul className="space-y-1 text-xs text-slate-600 max-h-40 overflow-y-auto">
                    {pkg.datasetsUsed.slice(0, 40).map((d) => (
                      <li key={d.key}>
                        {d.title} — {d.license || 'see GBIF'}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <section>
                <h3 className="font-semibold text-slate-900 mb-1">Method</h3>
                <ol className="list-decimal pl-5 space-y-1">
                  <li>
                    Built-in India snapshot of GBIF occurrences with IUCN CR/EN/VU, coordinates,
                    no geospatial issues, licenses CC0 or CC BY 4.0.
                  </li>
                  <li>
                    Points binned to occupancy cells. A species is counted in a radius if any
                    occupied cell center lies within the radius plus half a cell diagonal.
                  </li>
                  <li>
                    Protected-site overlay is OSM named protected-area centers within each radius.
                  </li>
                  <li>
                    CC BY-NC records are excluded so the snapshot can ship in a commercial app.
                  </li>
                </ol>
              </section>
              <section>
                <h3 className="font-semibold text-slate-900 mb-1">How to cite</h3>
                <p className="text-xs text-slate-600">
                  GBIF.org ({pkg.documentControl?.datasetVersion || 'snapshot'}) GBIF Occurrence
                  Search, India, IUCN CR/EN/VU, CC0 and CC BY. IUCN Red List categories via GBIF.
                  Protected-site names © OpenStreetMap contributors.
                </p>
              </section>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
