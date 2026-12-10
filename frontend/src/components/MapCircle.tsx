'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import { api } from '@/lib/api';
import { INDIA_BBOX, isPointInIndiaBbox } from '@/lib/geo';
import type { PlaceSearchResult, MapSearchTarget } from '@/components/MapDraw';
import { PA_FILL, PA_STROKE, RING_COLORS } from '@/lib/speciesVisuals';

export { RING_COLORS };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl:
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
  iconUrl:
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
  shadowUrl:
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
});

export type ProtectedSiteMarker = {
  name: string;
  lat: number;
  lng: number;
  kind?: string;
  distanceKm?: number;
};

export type OccupancyOverlay = {
  cells: [number, number][];
  cellSizeDeg: number;
  color: string;
  label?: string;
};

type Props = {
  center?: [number, number];
  zoom?: number;
  point: { lat: number; lng: number } | null;
  radiiKm: number[];
  onPointChange?: (lat: number, lng: number, place?: PlaceSearchResult) => void;
  height?: string;
  readOnly?: boolean;
  enableSearch?: boolean;
  protectedAreas?: ProtectedSiteMarker[];
  occupancy?: OccupancyOverlay | null;
  /** site = screening rings; occupancy = India GBIF cells (or India bbox if empty). */
  fit?: 'site' | 'occupancy';
  caption?: string;
  quietBasemap?: boolean;
  showLegend?: boolean;
};

/** Geographic bounds for a meter-radius circle. Avoids L.Circle.getBounds(), which needs the layer on a map. */
function circleLatLngBounds(lat: number, lng: number, radiusKm: number): L.LatLngBounds {
  const km = Math.max(radiusKm, 0.1);
  const dLat = km / 110.574;
  const cos = Math.cos((lat * Math.PI) / 180);
  const dLng = km / (111.32 * Math.max(Math.abs(cos), 0.01));
  return L.latLngBounds([lat - dLat, lng - dLng], [lat + dLat, lng + dLng]);
}

function fitMap(
  map: L.Map,
  bounds: L.LatLngBoundsExpression,
  options: L.FitBoundsOptions
) {
  const run = () => {
    try {
      map.invalidateSize();
      map.fitBounds(bounds, options);
    } catch {
      /* map pane not ready */
    }
  };
  if (map.getSize().x > 0) {
    run();
    return;
  }
  map.whenReady(() => {
    requestAnimationFrame(run);
  });
}

function occupancyBounds(
  cells: [number, number][],
  cellSizeDeg: number
): L.LatLngBounds | null {
  if (!cells.length) return null;
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  for (const [ilat, ilng] of cells) {
    south = Math.min(south, ilat * cellSizeDeg);
    north = Math.max(north, (ilat + 1) * cellSizeDeg);
    west = Math.min(west, ilng * cellSizeDeg);
    east = Math.max(east, (ilng + 1) * cellSizeDeg);
  }
  if (!Number.isFinite(south)) return null;
  return L.latLngBounds([south, west], [north, east]);
}

function indiaBounds(): L.LatLngBounds {
  return L.latLngBounds(
    [INDIA_BBOX.south, INDIA_BBOX.west],
    [INDIA_BBOX.north, INDIA_BBOX.east]
  );
}

function FitTarget({
  point,
  radiiKm,
  occupancy,
  fit = 'site',
}: {
  point: { lat: number; lng: number } | null;
  radiiKm: number[];
  occupancy?: OccupancyOverlay | null;
  fit?: 'site' | 'occupancy';
}) {
  const map = useMap();
  const lat = point?.lat;
  const lng = point?.lng;
  const radiiKey = radiiKm.join(',');
  const occKey = occupancy?.cells.length
    ? `${occupancy.cellSizeDeg}:${occupancy.cells.length}:${occupancy.cells[0]?.join(',')}`
    : '';
  useEffect(() => {
    if (fit === 'occupancy') {
      const occ = occupancy?.cells.length
        ? occupancyBounds(occupancy.cells, occupancy.cellSizeDeg)
        : null;
      if (occ) {
        if (lat != null && lng != null) occ.extend([lat, lng]);
        const n = occupancy?.cells.length || 0;
        fitMap(map, occ, {
          padding: [28, 28],
          maxZoom: n > 400 ? 5 : n > 80 ? 6 : 8,
        });
        return;
      }
      fitMap(map, indiaBounds(), { padding: [24, 24], maxZoom: 5 });
      return;
    }
    if (lat == null || lng == null) {
      fitMap(map, indiaBounds(), { padding: [24, 24], maxZoom: 6 });
      return;
    }
    const maxKm = Math.max(
      ...radiiKey
        .split(',')
        .map(Number)
        .filter((r) => Number.isFinite(r) && r > 0),
      5
    );
    fitMap(map, circleLatLngBounds(lat, lng, maxKm), {
      padding: [36, 36],
      maxZoom: 12,
    });
  }, [lat, lng, radiiKey, occKey, occupancy, fit, map]);
  return null;
}

function OccupancyLayer({ occupancy }: { occupancy?: OccupancyOverlay | null }) {
  if (!occupancy?.cells.length) return null;
  const { cells, cellSizeDeg, color } = occupancy;
  const radius = cells.length > 400 ? 6 : cells.length > 120 ? 7 : 8;
  return (
    <>
      {cells.map(([ilat, ilng]) => (
        <CircleMarker
          key={`${ilat}:${ilng}`}
          center={[(ilat + 0.5) * cellSizeDeg, (ilng + 0.5) * cellSizeDeg]}
          radius={radius}
          pathOptions={{
            color: '#FFFAF3',
            weight: 1.75,
            fillColor: color,
            fillOpacity: 0.95,
          }}
          interactive={false}
        />
      ))}
    </>
  );
}

function FlyToSearch({ target }: { target: MapSearchTarget | null }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    try {
      map.flyTo([target.lat, target.lng], target.zoom ?? 11, { duration: 0.8 });
    } catch {
      /* map pane not ready */
    }
  }, [target, map]);
  return null;
}

function ClickSet({
  enabled,
  onPick,
}: {
  enabled: boolean;
  onPick: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click(e) {
      if (enabled) onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

export default function MapCircle({
  center = [22.5, 79],
  zoom = 5,
  point,
  radiiKm,
  onPointChange,
  height = '420px',
  readOnly = false,
  enableSearch = true,
  protectedAreas = [],
  occupancy = null,
  fit = 'site',
  caption,
  quietBasemap = false,
  showLegend = true,
}: Props) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [openResults, setOpenResults] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [flyTarget, setFlyTarget] = useState<MapSearchTarget | null>(null);
  const inIndia = point ? isPointInIndiaBbox(point.lat, point.lng) : true;

  const sortedRadii = useMemo(
    () => [...radiiKm].filter((r) => r > 0).sort((a, b) => b - a),
    [radiiKm]
  );

  async function runSearch() {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setSearchError('');
    try {
      const data = await api.geocode(q);
      setResults(data.results || []);
      setOpenResults(true);
      if (!data.results?.length) setSearchError('No places found');
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed');
      setOpenResults(true);
    } finally {
      setSearching(false);
    }
  }

  function selectPlace(r: PlaceSearchResult) {
    setOpenResults(false);
    setFlyTarget({ lat: r.lat, lng: r.lng, zoom: 11, label: r.displayName });
    onPointChange?.(r.lat, r.lng, r);
  }

  return (
    <div
      className={`relative overflow-hidden card${quietBasemap ? ' species-occ-map' : ''}`}
    >
      {enableSearch && !readOnly && (
        <div className="absolute z-[500] top-3 left-3 right-3 md:right-auto md:w-[360px]">
          <div className="flex gap-0 rounded-md bg-cream border border-line overflow-hidden shadow-neo-sm">
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  void runSearch();
                }
              }}
              placeholder="Search a place in India"
              className="flex-1 min-w-0 px-3 py-2 text-sm outline-none"
              autoComplete="off"
            />
            <button
              type="button"
              disabled={searching || !query.trim()}
              onClick={(e) => {
                e.preventDefault();
                void runSearch();
              }}
              className="px-3 py-2 text-sm font-semibold bg-ink text-cream disabled:opacity-50"
            >
              {searching ? '…' : 'Search'}
            </button>
          </div>
          {openResults && (results.length > 0 || searchError) && (
            <ul className="mt-1 max-h-52 overflow-auto card text-sm">
              {searchError && !results.length && (
                <li className="px-3 py-2 text-slate-500">{searchError}</li>
              )}
              {results.map((r, i) => (
                <li key={`${r.placeId || r.lat}-${i}`}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-2 hover:bg-slate-50 border-b border-slate-50 last:border-0"
                    onClick={() => selectPlace(r)}
                  >
                    <div className="font-medium text-slate-800 line-clamp-2">
                      {r.displayName}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {r.lat.toFixed(4)}, {r.lng.toFixed(4)}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <MapContainer
        center={center}
        zoom={zoom}
        style={{ height, width: '100%' }}
        scrollWheelZoom
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <ClickSet
          enabled={!readOnly}
          onPick={(lat, lng) => onPointChange?.(lat, lng)}
        />
        <FitTarget point={point} radiiKm={radiiKm} occupancy={occupancy} fit={fit} />
        <FlyToSearch target={flyTarget} />
        <OccupancyLayer occupancy={occupancy} />
        {point &&
          sortedRadii.map((r, i) => {
            const color = RING_COLORS[sortedRadii.length - 1 - i] || RING_COLORS[0];
            return (
              <Circle
                key={`${r}-${i}`}
                center={[point.lat, point.lng]}
                radius={r * 1000}
                pathOptions={{
                  color,
                  weight: 2,
                  fillColor: color,
                  fillOpacity: 0.06 + i * 0.02,
                }}
              />
            );
          })}
        {point && quietBasemap && (
          <CircleMarker
            center={[point.lat, point.lng]}
            radius={8}
            pathOptions={{
              color: '#3F3A33',
              weight: 2.5,
              fillColor: '#FFFAF3',
              fillOpacity: 1,
            }}
            interactive={false}
          />
        )}
        {point && !quietBasemap && <Marker position={[point.lat, point.lng]} />}
        {protectedAreas.map((p) => (
          <CircleMarker
            key={`${p.lat},${p.lng},${p.name}`}
            center={[p.lat, p.lng]}
            radius={6}
            pathOptions={{ color: PA_STROKE, fillColor: PA_FILL, fillOpacity: 0.9 }}
          />
        ))}
      </MapContainer>

      {showLegend && (
        <div className="absolute z-[400] bottom-3 left-3 rounded-lg bg-white/95 border border-slate-200 shadow px-2.5 py-1.5 text-[11px] text-slate-600 max-w-[360px]">
          {caption ? (
            <div className="text-ink">{caption}</div>
          ) : readOnly ? (
            <div>Concentric buffers · green dots = nearby protected sites.</div>
          ) : (
            <div>
              Click the map or search to set a point. India only.
              {point && !inIndia && (
                <div className="text-red-600 font-medium mt-0.5">
                  Point is outside the India screening bbox.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
