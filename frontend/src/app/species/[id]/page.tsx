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
  type SpeciesMediaRecord,
  type SpeciesOccupancy,
  type SpeciesScreening,
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  circleAreaHa,
  formatAreaHa,
  isPointInIndiaBbox,
} from '@/lib/geo';
import { postSse } from '@/lib/sse';
import { CAT_COLORS, RING_COLORS, groupByTaxonomicClass } from '@/lib/speciesVisuals';

const MapCircle = dynamic(() => import('@/components/MapCircle'), { ssr: false });

type ReportOpts = {
  CR: boolean;
  EN: boolean;
  VU: boolean;
  sources: boolean;
  legal: boolean;
};

const DEFAULT_REPORT_OPTS: ReportOpts = {
  CR: true,
  EN: true,
  VU: true,
  sources: false,
  legal: false,
};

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
    kingdom?: string;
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

function catClass(): string {
  return 'bg-paper text-ink border border-line';
}

function selectedCats(opts: ReportOpts): Array<'CR' | 'EN' | 'VU'> {
  return (['CR', 'EN', 'VU'] as const).filter((c) => opts[c]);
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

function mediaSrc(url?: string): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    u.search = '';
    return u.toString();
  } catch {
    return url;
  }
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
  const [reportOpen, setReportOpen] = useState(false);
  const [reportOpts, setReportOpts] = useState<ReportOpts>(DEFAULT_REPORT_OPTS);
  const [draftOpts, setDraftOpts] = useState<ReportOpts>(DEFAULT_REPORT_OPTS);
  const [selectedKey, setSelectedKey] = useState<number | null>(null);
  const [occupancy, setOccupancy] = useState<SpeciesOccupancy | null>(null);
  const [occupancyLoading, setOccupancyLoading] = useState(false);
  const [mediaByKey, setMediaByKey] = useState<Record<string, SpeciesMediaRecord>>(
    {}
  );
  const [zoomMedia, setZoomMedia] = useState<SpeciesMediaRecord | null>(null);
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
    if (!legalOpen && !reportOpen && !zoomMedia && selectedKey == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (zoomMedia) {
        setZoomMedia(null);
        return;
      }
      if (selectedKey != null) {
        setSelectedKey(null);
        return;
      }
      setLegalOpen(false);
      setReportOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [legalOpen, reportOpen, zoomMedia, selectedKey]);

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

  async function downloadPdf(opts: ReportOpts) {
    if (!id) return;
    const categories = selectedCats(opts);
    if (!categories.length) {
      setError('Select at least one IUCN type');
      return;
    }
    setPdfBusy(true);
    setError('');
    try {
      const blob = await api.downloadSpeciesReportPdf(id, {
        categories,
        sources: opts.sources,
        legal: opts.legal,
      });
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

  function openReportModal() {
    setDraftOpts(reportOpts);
    setReportOpen(true);
  }

  async function generateReport() {
    const categories = selectedCats(draftOpts);
    if (!categories.length) {
      setError('Select at least one IUCN type');
      return;
    }
    setError('');
    setReportOpts(draftOpts);
    setReportOpen(false);
    if (canPdf) await downloadPdf(draftOpts);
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
  const speciesByCat = useMemo(() => {
    const list = pkg.species || [];
    return {
      CR: list.filter((s) => s.cat === 'CR'),
      EN: list.filter((s) => s.cat === 'EN'),
      VU: list.filter((s) => s.cat === 'VU'),
    };
  }, [pkg.species]);
  const speciesKeys = useMemo(
    () => (pkg.species || []).map((s) => s.key),
    [pkg.species]
  );

  useEffect(() => {
    if (!speciesKeys.length) {
      setMediaByKey({});
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const loadMedia = () =>
      api
        .speciesMedia(speciesKeys)
        .then((d) => {
          if (cancelled) return;
          setMediaByKey(d.byKey || {});
          if (d.ready && !d.partial && timer) {
            window.clearInterval(timer);
            timer = undefined;
          }
        })
        .catch(() => {
          /* media sidecar optional while harvest runs */
        });
    void loadMedia();
    timer = window.setInterval(loadMedia, 45_000);
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [speciesKeys]);

  useEffect(() => {
    if (selectedKey == null) {
      setOccupancy(null);
      setOccupancyLoading(false);
      return;
    }
    let cancelled = false;
    setOccupancyLoading(true);
    api
      .speciesOccupancy(selectedKey)
      .then((d) => {
        if (cancelled) return;
        setOccupancy(d);
        setOccupancyLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setOccupancy(null);
        setOccupancyLoading(false);
      });
    api
      .speciesMedia([selectedKey])
      .then((d) => {
        if (cancelled) return;
        setMediaByKey((prev) => ({ ...prev, ...d.byKey }));
      })
      .catch(() => {
        /* optional */
      });
    return () => {
      cancelled = true;
    };
  }, [selectedKey]);

  const selectedSpecies = (pkg.species || []).find((s) => s.key === selectedKey) || null;

  const occupancyOverlay = useMemo(() => {
    if (!occupancy || occupancy.speciesKey !== selectedKey) return null;
    const cat = (occupancy.cat || selectedSpecies?.cat || 'VU') as 'CR' | 'EN' | 'VU';
    return {
      cells: occupancy.cells,
      cellSizeDeg: occupancy.cellSizeDeg,
      color: CAT_COLORS[cat] || CAT_COLORS.VU,
      label: occupancy.canonical,
    };
  }, [occupancy, selectedKey, selectedSpecies?.cat]);

  const includedCats = selectedCats(reportOpts);
  const shownCount = includedCats.reduce(
    (n, c) => n + speciesByCat[c].length,
    0
  );
  const catSummary = includedCats
    .map((c) => `${c} ${speciesByCat[c].length}`)
    .join(', ');
  const shortSummary =
    pkg.totals?.species != null
      ? `${shownCount} threatened species (${catSummary}) recorded within ${runOuter ?? '—'} km${runPlace ? ` of ${runPlace}` : ''}. ${pkg.totals.protectedAreas ?? 0} nearby protected sites.`
      : (project?.report?.summary || '').replace(
          /\s*Occurrence-based screening[^.]*\./i,
          ''
        ).trim();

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
              <span className="text-[11px] font-semibold uppercase tracking-wide text-ink bg-butter border border-line px-1.5 py-0.5 rounded-md">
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
            className="btn-primary text-sm"
          >
            {busy
              ? 'Screening…'
              : dirty
                ? 'Apply and rerun'
                : project?.report
                  ? 'Re-run screening'
                  : 'Run screening'}
          </button>
          {project?.report && (
            <button
              type="button"
              disabled={pdfBusy || busy}
              onClick={openReportModal}
              className="btn-secondary text-sm"
            >
              {pdfBusy
                ? 'Preparing PDF…'
                : dirty
                  ? 'Generate report of last run'
                  : 'Generate report'}
            </button>
          )}
          {project?.report && (
            <button
              type="button"
              onClick={() => setLegalOpen(true)}
              className="btn-secondary text-sm"
            >
              Sources & legal
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className="mb-4 alert-error">{error}</p>
      )}
      {project?.errorMessage && !busy && (
        <p className="mb-4 alert-error">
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
        <div className="mb-6 card p-4">
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <label className="text-sm min-w-[220px] flex-1">
              Report name
              <input
                value={draftName}
                onChange={(e) => {
                  setDraftName(e.target.value);
                  setNameLocked(true);
                }}
                className="field mt-1 py-1.5"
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
                className="mt-1 w-20 rounded-md border border-line bg-cream px-2 py-1 text-sm"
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
                className="mt-1 w-20 rounded-md border border-line bg-cream px-2 py-1 text-sm"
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
                  className="mt-1 w-20 rounded-md border border-line bg-cream px-2 py-1 text-sm"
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
        <p className="mb-4 text-sm text-ink bg-butter border border-line rounded-md px-3 py-2">
          Point, radii, or name changed. The tables below are from the last run.
          Click <span className="font-medium">Apply and rerun</span> to regenerate
          the report and PDF from this selection.
        </p>
      )}

      {shortSummary && (
        <div className="mb-6 card px-4 py-3 flex flex-wrap items-start justify-between gap-3">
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
          <div className="card p-4">
            <PieChart
              title="Threatened species by IUCN category"
              slices={includedCats.map((c) => ({
                label: c,
                value: speciesByCat[c].length,
                color: CAT_COLORS[c],
              }))}
              unit="taxa"
            />
          </div>
          <div className="card p-4">
            <HorizontalBarChart
              title="Species count by radius"
              bars={(pkg.charts.ringBars || []).map((b, i) => ({
                ...b,
                color: RING_COLORS[i] || RING_COLORS[0],
              }))}
              unit="taxa"
              xAxis={{ label: 'Threatened taxa recorded' }}
            />
          </div>
        </div>
      )}

      {pkg.rings && (
        <div className="card mb-6 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-paper text-left text-ink/70">
              <tr>
                <th className="px-3 py-2">Radius</th>
                <th className="px-3 py-2">Species</th>
                <th className="px-3 py-2">New in ring</th>
                <th className="px-3 py-2">{includedCats.join(' / ') || 'Types'}</th>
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
                    {includedCats
                      .map((c) => r.byCategory[c] ?? 0)
                      .join(' / ')}
                  </td>
                  <td className="px-3 py-2">{r.protectedAreaCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pkg.species && pkg.species.length > 0 && (
        <p className="text-sm text-slate-600 mb-3">
          Map opens India GBIF occupancy for that taxon. Click a photo to enlarge.
        </p>
      )}

      {includedCats.map((cat) => {
        const groups = groupByTaxonomicClass(speciesByCat[cat]);
        return (
        <section key={cat} className="mb-8">
          <h2 className="font-semibold text-slate-900 mb-3">
            {cat === 'CR' ? 'Critically Endangered' : cat === 'EN' ? 'Endangered' : 'Vulnerable'}{' '}
            <span className="text-slate-400 font-normal">({speciesByCat[cat].length})</span>
          </h2>
          {speciesByCat[cat].length === 0 ? (
            <p className="text-sm text-slate-500">None in this snapshot for the outer radius.</p>
          ) : (
            <div className="space-y-4">
              {groups.map((g) => (
                <div key={g.key}>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink/50 mb-1.5">
                    {g.label}{' '}
                    <span className="font-normal">({g.rows.length})</span>
                  </h3>
                  <ul className="card divide-y divide-ink/10">
                    {g.rows.slice(0, 80).map((s) => {
                      const media = mediaByKey[String(s.key)];
                      return (
                        <li key={s.key} className="flex items-center gap-1 hover:bg-paper">
                          {media?.thumbUrl ? (
                            <button
                              type="button"
                              className="shrink-0 p-2 cursor-zoom-in"
                              title="Enlarge photo"
                              onClick={() => setZoomMedia(media)}
                            >
                              <img
                                src={mediaSrc(media.thumbUrl)}
                                alt=""
                                referrerPolicy="no-referrer"
                                className="h-10 w-10 object-cover rounded-sm border border-line bg-paper"
                                onError={(e) => {
                                  e.currentTarget.style.visibility = 'hidden';
                                }}
                              />
                            </button>
                          ) : (
                            <span className="h-10 w-10 m-2 rounded-sm border border-line bg-paper shrink-0" />
                          )}
                          <div className="flex-1 min-w-0 px-1 py-2 text-sm">
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${catClass()}`}
                              >
                                {s.cat}
                              </span>
                              <span className="font-medium text-slate-900 italic">
                                {s.canonical}
                              </span>
                              <span className="text-xs text-slate-500">
                                {[
                                  s.family,
                                  `first at ${s.innermostKm} km`,
                                  `${s.occurrenceCount.toLocaleString('en-US')} GBIF records`,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            </div>
                            {reportOpts.sources && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Sources:{' '}
                                {s.sources.slice(0, 3).map((x) => x.title).join('; ') ||
                                  'GBIF'}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedKey(s.key)}
                            className="btn-secondary shrink-0 self-center mr-2 px-2.5 py-1 text-xs"
                            title="India GBIF occurrence map"
                          >
                            Map
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
        );
      })}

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

      {reportOpts.sources && pkg.sources && pkg.sources.length > 0 && (
        <section className="mb-6 card p-5">
          <h2 className="font-semibold text-slate-900 mb-2">Sources</h2>
          <ul className="space-y-2 text-sm">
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
              </li>
            ))}
          </ul>
        </section>
      )}

      {reportOpts.legal && (
        <section className="mb-6 card p-5 space-y-3 text-sm text-slate-700">
          <h2 className="font-semibold text-slate-900">Legal notes</h2>
          <p>
            {pkg.disclaimer ||
              'Occurrence-based screening of GBIF threatened-species records and OSM protected-site centers. Absence of records is not absence of species.'}
          </p>
          {pkg.documentControl?.notFor && pkg.documentControl.notFor.length > 0 && (
            <p>
              <span className="font-medium text-slate-900">Not a substitute for: </span>
              {pkg.documentControl.notFor.join(' · ')}.
            </p>
          )}
          <p>
            Uses India GBIF occurrences with IUCN categories CR, EN, or VU (CC0 and CC BY
            only) and OSM protected-site names (ODbL). Does not use IUCN range polygons,
            WDPA, KBA, or IBAT.
          </p>
        </section>
      )}

      {reportOpen && (
        <div
          className="fixed inset-0 z-[2000] flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:p-8"
          onClick={() => setReportOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="species-report-title"
            className="relative w-full max-w-lg card my-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h2 id="species-report-title" className="text-lg font-semibold text-slate-900">
                  Generate report
                </h2>
                <p className="text-sm text-ink/60 mt-1">
                  Choose which IUCN types to include, and whether sources or legal notes
                  belong in the report.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="rounded-md px-2 py-1 text-sm text-slate-500 hover:bg-paper"
              >
                Close
              </button>
            </div>
            <div className="px-5 py-4 space-y-5">
              <fieldset>
                <legend className="text-sm font-semibold text-ink mb-2">
                  IUCN types
                </legend>
                <div className="space-y-2">
                  {(
                    [
                      ['CR', 'Critically Endangered', speciesByCat.CR.length],
                      ['EN', 'Endangered', speciesByCat.EN.length],
                      ['VU', 'Vulnerable', speciesByCat.VU.length],
                    ] as const
                  ).map(([key, label, n]) => (
                    <label key={key} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={draftOpts[key]}
                        onChange={(e) =>
                          setDraftOpts((o) => ({ ...o, [key]: e.target.checked }))
                        }
                      />
                      <span>
                        {label} ({key})
                        <span className="text-ink/50"> · {n} taxa</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="text-sm font-semibold text-ink mb-2">
                  Also include
                </legend>
                <div className="space-y-2">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={draftOpts.sources}
                      onChange={(e) =>
                        setDraftOpts((o) => ({ ...o, sources: e.target.checked }))
                      }
                    />
                    <span>
                      <span className="font-medium">Sources</span>
                      <span className="block text-ink/60 text-xs">
                        Dataset citations on each taxon and a sources section.
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={draftOpts.legal}
                      onChange={(e) =>
                        setDraftOpts((o) => ({ ...o, legal: e.target.checked }))
                      }
                    />
                    <span>
                      <span className="font-medium">Legal notes</span>
                      <span className="block text-ink/60 text-xs">
                        Disclaimer, not-for uses, and method. Off by default.
                      </span>
                    </span>
                  </label>
                </div>
              </fieldset>
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-5 py-4">
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="btn-secondary text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pdfBusy || selectedCats(draftOpts).length === 0}
                onClick={() => void generateReport()}
                className="btn-primary text-sm"
              >
                {canPdf
                  ? pdfBusy
                    ? 'Preparing PDF…'
                    : 'Generate PDF'
                  : 'Apply to report'}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedKey != null && (
        <div
          className="fixed inset-0 z-[2000] flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:p-8"
          onClick={() => setSelectedKey(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="occurrence-map-title"
            className="relative w-full max-w-4xl card my-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <h2 id="occurrence-map-title" className="text-lg font-semibold text-ink">
                  India occurrence map
                  {selectedSpecies ? (
                    <span className="italic font-semibold">
                      {' '}
                      — {selectedSpecies.canonical}
                    </span>
                  ) : null}
                </h2>
                <p className="text-sm text-ink/70 mt-1">
                  {occupancyLoading
                    ? 'Loading GBIF occupancy cells…'
                    : occupancyOverlay
                      ? `${occupancyOverlay.cells.length} occupied cells at ${occupancyOverlay.cellSizeDeg}° (~5.5 km). Colored dots are India GBIF records. The ink ring is this screening site. Not an IUCN range map.`
                      : 'No occupancy cells in this snapshot.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedKey(null)}
                className="rounded-md px-2 py-1 text-sm text-slate-500 hover:bg-paper shrink-0"
              >
                Close
              </button>
            </div>
            <div className="p-4">
              <MapCircle
                key={selectedKey}
                point={point}
                radiiKm={[]}
                occupancy={occupancyOverlay}
                fit="occupancy"
                readOnly
                enableSearch={false}
                quietBasemap
                showLegend={false}
                height="520px"
              />
              <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-slate-600">
                {occupancyOverlay && (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full border border-cream"
                      style={{ background: occupancyOverlay.color }}
                    />
                    GBIF occupancy
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-ink bg-cream" />
                  Screening site
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {zoomMedia && (zoomMedia.fullUrl || zoomMedia.thumbUrl) && (
        <div
          className="fixed inset-0 z-[2100] flex items-center justify-center overflow-auto bg-ink/80 p-4"
          onClick={() => setZoomMedia(null)}
        >
          <figure
            role="dialog"
            aria-modal="true"
            aria-label={zoomMedia.canonical || 'Species photo'}
            className="relative max-w-4xl w-full my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={mediaSrc(zoomMedia.fullUrl) || mediaSrc(zoomMedia.thumbUrl)}
              alt={zoomMedia.canonical || ''}
              referrerPolicy="no-referrer"
              className="max-h-[82vh] w-auto max-w-full mx-auto object-contain rounded-md bg-paper"
              onError={(e) => {
                const fallback = mediaSrc(zoomMedia.thumbUrl);
                if (fallback && e.currentTarget.src !== fallback) {
                  e.currentTarget.src = fallback;
                }
              }}
            />
            <figcaption className="mt-2 text-sm text-cream">
              <span className="italic">{zoomMedia.canonical}</span>
              {zoomMedia.license ? ` · ${zoomMedia.license}` : ''}
              {zoomMedia.credit ? ` · ${zoomMedia.credit}` : ''}
              {zoomMedia.sourceUrl && (
                <>
                  {' '}
                  <a
                    href={zoomMedia.sourceUrl}
                    className="underline underline-offset-2"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Source
                  </a>
                </>
              )}
              <button
                type="button"
                className="ml-3 underline underline-offset-2"
                onClick={() => setZoomMedia(null)}
              >
                Close
              </button>
            </figcaption>
          </figure>
        </div>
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
            className="relative w-full max-w-2xl card my-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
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
