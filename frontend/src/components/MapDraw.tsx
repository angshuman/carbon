'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  FeatureGroup,
  Marker,
  Rectangle,
  useMap,
} from 'react-leaflet';
import { EditControl } from 'react-leaflet-draw';
import L from 'leaflet';
import { api } from '@/lib/api';
import { formatAreaHa, polygonAreaHa } from '@/lib/geo';

// Fix default marker icons in Next.js / webpack (broken relative paths)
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

/** Prefer clear titles so toolbar tools are identifiable even if sprites lag */
const DRAW_TOOL_TITLES: Record<string, string> = {
  'leaflet-draw-draw-polygon': 'Polygon',
  'leaflet-draw-draw-rectangle': 'Rectangle',
  'leaflet-draw-edit-edit': 'Edit',
  'leaflet-draw-edit-remove': 'Delete',
};

export interface DrawnGeometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
}

export type PlaceSearchResult = {
  placeId?: string;
  address: string;
  lat: number;
  lng: number;
  displayName: string;
  bbox?: {
    south: number;
    west: number;
    north: number;
    east: number;
  };
};

export type MapSearchTarget = {
  lat: number;
  lng: number;
  zoom?: number;
  bbox?: PlaceSearchResult['bbox'];
  label?: string;
};

interface Props {
  center?: [number, number]; // [lat, lng]
  zoom?: number;
  existingGeometry?: DrawnGeometry | null;
  onGeometryChange: (geometry: DrawnGeometry | null) => void;
  height?: string;
  /** Show place search (default true) — find region before drawing AOI */
  enableSearch?: boolean;
  /** Called when user picks a search result (map also flies there) */
  onPlaceSelect?: (place: PlaceSearchResult) => void;
  searchPlaceholder?: string;
  /**
   * Max AOI area in hectares. When set, oversize draws are flagged and
   * onGeometryChange still receives the geometry so parents can block save.
   */
  maxAreaHa?: number;
  /** Optional callback when area validity changes */
  onAreaStatus?: (status: {
    areaHa: number;
    maxHa?: number;
    ok: boolean;
    message?: string;
  }) => void;
}

function FitBounds({ geometry }: { geometry?: DrawnGeometry | null }) {
  const map = useMap();
  useEffect(() => {
    if (!geometry) return;
    try {
      const layer = L.geoJSON(geometry as GeoJSON.GeoJsonObject);
      const bounds = layer.getBounds();
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24] });
    } catch {
      /* ignore */
    }
  }, [geometry, map]);
  return null;
}

function FlyToSearch({ target }: { target: MapSearchTarget | null }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    try {
      if (target.bbox) {
        const bounds = L.latLngBounds(
          [target.bbox.south, target.bbox.west],
          [target.bbox.north, target.bbox.east]
        );
        if (bounds.isValid()) {
          map.fitBounds(bounds, {
            padding: [48, 48],
            maxZoom: 15,
            animate: true,
          });
          return;
        }
      }
      map.flyTo([target.lat, target.lng], target.zoom ?? 13, {
        duration: 0.9,
      });
    } catch {
      /* ignore */
    }
  }, [target, map]);
  return null;
}

function searchZoomForBbox(bbox?: PlaceSearchResult['bbox']): number {
  if (!bbox) return 13;
  const dLat = Math.abs(bbox.north - bbox.south);
  const dLng = Math.abs(bbox.east - bbox.west);
  const span = Math.max(dLat, dLng);
  if (span > 5) return 7;
  if (span > 1) return 9;
  if (span > 0.2) return 11;
  if (span > 0.05) return 13;
  return 14;
}

export default function MapDraw({
  center = [20, 0],
  zoom = 3,
  existingGeometry,
  onGeometryChange,
  height = '420px',
  enableSearch = true,
  onPlaceSelect,
  searchPlaceholder = 'Search place, city, address…',
  maxAreaHa,
  onAreaStatus,
}: Props) {
  const fgRef = useRef<L.FeatureGroup | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [openResults, setOpenResults] = useState(false);
  const [flyTarget, setFlyTarget] = useState<MapSearchTarget | null>(null);
  const [pin, setPin] = useState<{
    lat: number;
    lng: number;
    label?: string;
  } | null>(null);
  const [hintBounds, setHintBounds] = useState<
    [[number, number], [number, number]] | null
  >(null);
  const [drawnAreaHa, setDrawnAreaHa] = useState<number | null>(null);
  const [areaMessage, setAreaMessage] = useState<string | null>(null);

  const reportArea = useCallback(
    (geometry: DrawnGeometry | null) => {
      if (!geometry) {
        setDrawnAreaHa(null);
        setAreaMessage(null);
        onAreaStatus?.({ areaHa: 0, maxHa: maxAreaHa, ok: true });
        return;
      }
      const ha = polygonAreaHa(geometry);
      setDrawnAreaHa(ha);
      if (maxAreaHa != null && ha > maxAreaHa) {
        const msg = `AOI is ${formatAreaHa(ha)} — over the plan limit of ${formatAreaHa(maxAreaHa)}. Draw a smaller area.`;
        setAreaMessage(msg);
        onAreaStatus?.({ areaHa: ha, maxHa: maxAreaHa, ok: false, message: msg });
      } else if (ha < 0.01) {
        const msg = 'AOI is too small (minimum 0.01 ha).';
        setAreaMessage(msg);
        onAreaStatus?.({ areaHa: ha, maxHa: maxAreaHa, ok: false, message: msg });
      } else {
        setAreaMessage(null);
        onAreaStatus?.({ areaHa: ha, maxHa: maxAreaHa, ok: true });
      }
    },
    [maxAreaHa, onAreaStatus]
  );

  useEffect(() => {
    if (!fgRef.current || !existingGeometry) return;
    fgRef.current.clearLayers();
    const layer = L.geoJSON(existingGeometry as GeoJSON.GeoJsonObject);
    layer.eachLayer((l) => fgRef.current?.addLayer(l));
  }, [existingGeometry]);

  // Ensure draw toolbar buttons have readable titles (helps when icons fail)
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const apply = () => {
      for (const [cls, title] of Object.entries(DRAW_TOOL_TITLES)) {
        root.querySelectorAll(`a.${cls}`).forEach((el) => {
          if (!el.getAttribute('title')) el.setAttribute('title', title);
          el.setAttribute('aria-label', title);
        });
      }
    };
    apply();
    const t = window.setTimeout(apply, 300);
    return () => window.clearTimeout(t);
  }, []);

  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setSearchError('');
    setOpenResults(true);
    try {
      const data = await api.geocode(q);
      const list = data.results || [];
      setResults(list);
      if (!list.length) {
        setSearchError(
          `No places found for “${q}”. Try a city name (e.g. Mumbai, Kolkata) or add state/country.`
        );
      }
    } catch (err) {
      setResults([]);
      setSearchError(
        err instanceof Error
          ? err.message
          : 'Search failed — check you are signed in and the API is reachable'
      );
    } finally {
      setSearching(false);
    }
  }, [query]);

  function selectPlace(place: PlaceSearchResult) {
    setOpenResults(false);
    setQuery(place.displayName);
    setPin({ lat: place.lat, lng: place.lng, label: place.displayName });
    if (place.bbox) {
      setHintBounds([
        [place.bbox.south, place.bbox.west],
        [place.bbox.north, place.bbox.east],
      ]);
    } else {
      setHintBounds(null);
    }
    setFlyTarget({
      lat: place.lat,
      lng: place.lng,
      zoom: searchZoomForBbox(place.bbox),
      bbox: place.bbox,
      label: place.displayName,
    });
    onPlaceSelect?.(place);
  }

  const extractGeometry = (layers: L.FeatureGroup): DrawnGeometry | null => {
    const geo = layers.toGeoJSON() as GeoJSON.FeatureCollection;
    if (!geo.features?.length) return null;
    if (geo.features.length === 1) {
      const g = geo.features[0].geometry;
      if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
        return g as DrawnGeometry;
      }
    }
    // Multiple polygons → MultiPolygon
    const polys: number[][][][] = [];
    for (const f of geo.features) {
      if (f.geometry.type === 'Polygon') {
        polys.push(f.geometry.coordinates as number[][][]);
      } else if (f.geometry.type === 'MultiPolygon') {
        polys.push(...(f.geometry.coordinates as number[][][][]));
      }
    }
    if (!polys.length) return null;
    return { type: 'MultiPolygon', coordinates: polys };
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onCreated = (e: any) => {
    const fg = fgRef.current;
    if (!fg) return;
    // One AOI: a new polygon/rectangle replaces previous shapes.
    if (e?.layer) {
      fg.eachLayer((layer) => {
        if (layer !== e.layer) fg.removeLayer(layer);
      });
    }
    setHintBounds(null);
    const geom = extractGeometry(fg);
    reportArea(geom);
    onGeometryChange(geom);
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onEdited = (_e: any) => {
    const fg = fgRef.current;
    if (!fg) return;
    const geom = extractGeometry(fg);
    reportArea(geom);
    onGeometryChange(geom);
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onDeleted = (_e: any) => {
    const fg = fgRef.current;
    if (!fg) return;
    const geom = extractGeometry(fg);
    reportArea(geom);
    onGeometryChange(geom);
  };

  // Existing geometry on load
  useEffect(() => {
    if (existingGeometry) reportArea(existingGeometry);
  }, [existingGeometry, reportArea]);

  return (
    <div
      ref={containerRef}
      style={{ height }}
      className="relative rounded-lg overflow-hidden border border-slate-200"
    >
      {enableSearch && (
        <div
          className="absolute top-3 left-3 z-[1000] w-[min(100%-1.5rem,22rem)]"
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {/*
            Must NOT use <form> here — MapDraw is often nested inside a page
            <form> (new region / reforestation). Nested forms are invalid HTML
            and the Search button would submit the parent form instead of geocoding.
          */}
          <div className="flex gap-1.5 shadow-md rounded-lg bg-white border border-slate-200 overflow-hidden">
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
              onFocus={() => {
                if (results.length) setOpenResults(true);
              }}
              placeholder={searchPlaceholder}
              className="flex-1 min-w-0 px-3 py-2 text-sm outline-none"
              autoComplete="off"
              aria-label="Search map location"
            />
            <button
              type="button"
              disabled={searching || !query.trim()}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void runSearch();
              }}
              className="px-3 py-2 text-sm font-medium bg-slate-800 text-white disabled:opacity-50 shrink-0"
            >
              {searching ? '…' : 'Search'}
            </button>
          </div>

          {openResults && (results.length > 0 || searchError) && (
            <ul className="mt-1 max-h-52 overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg text-sm">
              {searchError && !results.length && (
                <li className="px-3 py-2 text-slate-500">{searchError}</li>
              )}
              {results.map((r, i) => (
                <li key={`${r.placeId || r.lat}-${i}`}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-2 hover:bg-brand-50 border-b border-slate-50 last:border-0"
                    onClick={() => selectPlace(r)}
                  >
                    <div className="font-medium text-slate-800 line-clamp-2">
                      {r.displayName}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {r.lat.toFixed(4)}, {r.lng.toFixed(4)}
                      {r.bbox ? ' · approx. region' : ' · point'}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {pin && (
            <div className="mt-1.5 flex items-start gap-2 rounded-lg bg-white/95 border border-slate-200 shadow px-2.5 py-1.5 text-[11px] text-slate-600">
              <span className="shrink-0 text-brand-700 font-semibold">📍</span>
              <div className="min-w-0">
                <div className="font-medium text-slate-800 line-clamp-1">
                  {pin.label || 'Selected place'}
                </div>
                <div className="text-slate-500">
                  Framed on map — draw polygon/rectangle for the AOI
                </div>
              </div>
              <button
                type="button"
                className="shrink-0 text-slate-400 hover:text-slate-700"
                title="Clear pin"
                onClick={() => {
                  setPin(null);
                  setHintBounds(null);
                  setFlyTarget(null);
                }}
              >
                ✕
              </button>
            </div>
          )}
        </div>
      )}

      <MapContainer
        center={center}
        zoom={zoom}
        style={{ height: '100%', width: '100%' }}
        scrollWheelZoom
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FeatureGroup
          ref={(ref) => {
            fgRef.current = ref;
          }}
        >
          <EditControl
            position="topright"
            onCreated={onCreated}
            onEdited={onEdited}
            onDeleted={onDeleted}
            draw={{
              rectangle: true,
              polygon: true,
              circle: false,
              circlemarker: false,
              marker: false,
              polyline: false,
            }}
            edit={
              {
                edit: {},
                remove: {},
              } as never
            }
          />
        </FeatureGroup>
        {pin && <Marker position={[pin.lat, pin.lng]} />}
        {hintBounds && (
          <Rectangle
            bounds={hintBounds}
            pathOptions={{
              color: '#2563eb',
              weight: 1.5,
              dashArray: '6 4',
              fillColor: '#3b82f6',
              fillOpacity: 0.08,
            }}
          />
        )}
        <FitBounds geometry={existingGeometry} />
        <FlyToSearch target={flyTarget} />
      </MapContainer>
      <div className="map-draw-legend pointer-events-none">
        <div className="font-semibold text-slate-800 mb-0.5">Map tools</div>
        <div>Search — find region first</div>
        <div>Polygon — free-shape AOI</div>
        <div>Rectangle — box AOI</div>
        <div>New draw replaces the previous AOI</div>
        <div>Edit / Delete — adjust shape</div>
        {maxAreaHa != null && (
          <div className="text-slate-500 pt-0.5 border-t border-slate-100 mt-0.5">
            Max area {formatAreaHa(maxAreaHa)}
          </div>
        )}
      </div>

      {(drawnAreaHa != null || areaMessage) && (
        <div
          className={`absolute right-3 bottom-3 z-[1000] max-w-xs rounded-lg border px-3 py-2 text-xs shadow-md pointer-events-none ${
            areaMessage
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-white/95 border-slate-200 text-slate-700'
          }`}
        >
          {drawnAreaHa != null && (
            <div className="font-semibold">
              Drawn area: {formatAreaHa(drawnAreaHa)}
              {maxAreaHa != null ? (
                <span className="font-normal text-slate-500">
                  {' '}
                  / max {formatAreaHa(maxAreaHa)}
                </span>
              ) : null}
            </div>
          )}
          {areaMessage && <div className="mt-0.5">{areaMessage}</div>}
        </div>
      )}
    </div>
  );
}
