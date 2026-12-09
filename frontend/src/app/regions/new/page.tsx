'use client';

import dynamic from 'next/dynamic';
import { FormEvent, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { DrawnGeometry } from '@/components/MapDraw';
import {
  formatAreaHa,
  maxAoiAreaHaFromOrg,
  maxHalfSideKmForAreaHa,
  polygonAreaHa,
} from '@/lib/geo';

const MapDraw = dynamic(() => import('@/components/MapDraw'), { ssr: false });

type Tab = 'map' | 'search' | 'earth';

export default function NewRegionPage() {
  const router = useRouter();
  const { organization } = useAuth();
  const maxAreaHa = useMemo(
    () => maxAoiAreaHaFromOrg(organization),
    [organization]
  );
  const maxHalfKm = useMemo(
    () => maxHalfSideKmForAreaHa(maxAreaHa),
    [maxAreaHa]
  );
  const [tab, setTab] = useState<Tab>('map');
  const [name, setName] = useState('');
  const [nameLocked, setNameLocked] = useState(false);
  const [description, setDescription] = useState('');
  const [landType, setLandType] = useState('auto');
  const [geometry, setGeometry] = useState<DrawnGeometry | null>(null);
  const [areaOk, setAreaOk] = useState(true);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{ displayName: string; lat: number; lng: number; placeId?: string; address: string }>
  >([]);
  const [selectedPlace, setSelectedPlace] = useState<{
    lat: number;
    lng: number;
    placeId?: string;
    address: string;
  } | null>(null);
  const [halfSideKm, setHalfSideKm] = useState(1);
  const [geojsonText, setGeojsonText] = useState('');
  const [earthAssetId, setEarthAssetId] = useState('');
  const [mapCenter, setMapCenter] = useState<[number, number]>([22, 89]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function runSearch() {
    setError('');
    try {
      const data = await api.geocode(query);
      setSearchResults(data.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (tab === 'map') {
        if (!geometry) throw new Error('Draw a polygon or rectangle on the map');
        if (!areaOk) {
          throw new Error(
            `AOI exceeds the max area of ${formatAreaHa(maxAreaHa)}. Draw a smaller region.`
          );
        }
        const ha = polygonAreaHa(geometry);
        if (ha > maxAreaHa) {
          throw new Error(
            `AOI is ${formatAreaHa(ha)}; max is ${formatAreaHa(maxAreaHa)}.`
          );
        }
        const { region } = await api.createRegion({
          name,
          description,
          landType,
          geometry,
          source: 'map_draw',
        });
        router.push(`/regions/${region._id}`);
        return;
      }

      if (tab === 'search') {
        if (!selectedPlace) throw new Error('Select a search result');
        if (halfSideKm > maxHalfKm) {
          throw new Error(
            `Buffer half-side max is ${maxHalfKm} km for your plan (${formatAreaHa(maxAreaHa)}).`
          );
        }
        const { region } = await api.createRegion({
          name: name || selectedPlace.address.slice(0, 80),
          description,
          landType,
          center: {
            lat: selectedPlace.lat,
            lng: selectedPlace.lng,
            halfSideKm,
          },
          source: 'geocode',
          externalRefs: {
            googlePlaceId: selectedPlace.placeId,
            address: selectedPlace.address,
          },
        });
        router.push(`/regions/${region._id}`);
        return;
      }

      // Google Earth / GeoJSON import
      let parsed: { type: string; coordinates: unknown };
      try {
        const raw = JSON.parse(geojsonText);
        if (raw.type === 'Feature') parsed = raw.geometry;
        else if (raw.type === 'FeatureCollection') parsed = raw.features[0].geometry;
        else parsed = raw;
      } catch {
        throw new Error('Invalid GeoJSON');
      }
      if (parsed.type !== 'Polygon' && parsed.type !== 'MultiPolygon') {
        throw new Error('GeoJSON must be Polygon or MultiPolygon');
      }
      const importHa = polygonAreaHa(parsed);
      if (importHa > maxAreaHa) {
        throw new Error(
          `Imported AOI is ${formatAreaHa(importHa)}; max is ${formatAreaHa(maxAreaHa)}.`
        );
      }
      const { region } = await api.importGoogleEarth({
        name,
        description,
        landType,
        geometry: parsed,
        googleEarthAssetId: earthAssetId || undefined,
      });
      router.push(`/regions/${region._id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create region');
    } finally {
      setBusy(false);
    }
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: 'map', label: 'Draw on map' },
    { id: 'search', label: 'Find location' },
    { id: 'earth', label: 'Google Earth / GeoJSON' },
  ];

  return (
    <AppShell>
      <h1 className="text-2xl font-bold mb-1">Add region</h1>
      <p className="text-sm text-slate-500 mb-6">
        Define an area of interest for carbon estimation. Max AOI size for your plan:{' '}
        <strong className="text-slate-700">{formatAreaHa(maxAreaHa)}</strong>
        {' '}(~{(maxAreaHa / 100).toFixed(0)} km²).
      </p>

      <form onSubmit={onSubmit} className="space-y-6 max-w-4xl">
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="block">
            <span className="text-sm font-medium">Name</span>
            <input
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameLocked(true);
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              placeholder="e.g. North marsh restoration site"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">Land type</span>
            <select
              value={landType}
              onChange={(e) => setLandType(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="auto">Auto-detect from satellite (recommended)</option>
              <option value="wetland">Hint: wetland</option>
              <option value="forest">Hint: forest</option>
              <option value="grassland">Hint: grassland</option>
              <option value="cropland">Hint: cropland</option>
            </select>
            <p className="text-xs text-slate-500 mt-1">
              Calculations always re-identify cover with live GEE; this is only a prior hint.
            </p>
          </label>
        </div>
        <label className="block">
          <span className="text-sm font-medium">Description (optional)</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <div className="flex gap-1 border-b border-slate-200">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${
                tab === t.id
                  ? 'border-brand-600 text-brand-800'
                  : 'border-transparent text-slate-500'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'map' && (
          <div>
            <p className="text-sm text-slate-500 mb-2">
              Search for a place or region to frame the map, then use the polygon or
              rectangle tools (top-right) to draw your exact AOI.
            </p>
            <MapDraw
              center={mapCenter}
              zoom={6}
              maxAreaHa={maxAreaHa}
              onGeometryChange={setGeometry}
              onAreaStatus={(s) => setAreaOk(s.ok)}
              onPlaceSelect={(place) => {
                setMapCenter([place.lat, place.lng]);
                if (!nameLocked) {
                  setName(place.displayName.slice(0, 80));
                }
              }}
            />
            {geometry && (
              <p className="mt-2 text-xs text-brand-700">
                Geometry captured ({geometry.type}) · {formatAreaHa(polygonAreaHa(geometry))}
              </p>
            )}
          </div>
        )}

        {tab === 'search' && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search address or place…"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={runSearch}
                className="px-4 py-2 rounded-lg bg-slate-800 text-white text-sm"
              >
                Search
              </button>
            </div>
            <label className="block text-sm">
              Buffer half-side (km) around point (max {maxHalfKm} km ≈ {formatAreaHa(maxAreaHa)})
              <input
                type="number"
                min={0.1}
                max={maxHalfKm}
                step={0.1}
                value={halfSideKm}
                onChange={(e) =>
                  setHalfSideKm(
                    Math.min(maxHalfKm, parseFloat(e.target.value) || 0.1)
                  )
                }
                className="mt-1 w-40 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white max-h-56 overflow-auto">
              {searchResults.map((r, i) => (
                <li key={i}>
                  <button
                    type="button"
                    className={`w-full text-left px-3 py-2 text-sm hover:bg-brand-50 ${
                      selectedPlace?.address === r.address ? 'bg-brand-50' : ''
                    }`}
                    onClick={() => {
                      setSelectedPlace(r);
                      setMapCenter([r.lat, r.lng]);
                      if (!nameLocked) {
                        setName(r.displayName.slice(0, 80));
                      }
                    }}
                  >
                    {r.displayName}
                  </button>
                </li>
              ))}
              {!searchResults.length && (
                <li className="px-3 py-4 text-sm text-slate-400">No results yet</li>
              )}
            </ul>
          </div>
        )}

        {tab === 'earth' && (
          <div className="space-y-3">
            <p className="text-sm text-slate-500">
              Export a polygon from Google Earth as KML, convert to GeoJSON (or paste
              GeoJSON Feature/Polygon). Optional asset id for traceability.
            </p>
            <label className="block text-sm">
              Google Earth asset id (optional)
              <input
                value={earthAssetId}
                onChange={(e) => setEarthAssetId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm">
              GeoJSON
              <textarea
                value={geojsonText}
                onChange={(e) => setGeojsonText(e.target.value)}
                rows={10}
                placeholder='{"type":"Polygon","coordinates":[[[lng,lat],...]]}'
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
          </div>
        )}

        {error && (
          <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
        )}

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2.5 rounded-lg bg-brand-600 text-white font-medium disabled:opacity-60"
          >
            {busy ? 'Saving…' : 'Save region'}
          </button>
          <button
            type="button"
            onClick={() => router.back()}
            className="px-5 py-2.5 rounded-lg border border-slate-200"
          >
            Cancel
          </button>
        </div>
      </form>
    </AppShell>
  );
}
