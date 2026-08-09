'use client';

import { useEffect, useRef } from 'react';
import {
  MapContainer,
  TileLayer,
  FeatureGroup,
  useMap,
} from 'react-leaflet';
import { EditControl } from 'react-leaflet-draw';
import L from 'leaflet';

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

interface Props {
  center?: [number, number]; // [lat, lng]
  zoom?: number;
  existingGeometry?: DrawnGeometry | null;
  onGeometryChange: (geometry: DrawnGeometry | null) => void;
  height?: string;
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

export default function MapDraw({
  center = [20, 0],
  zoom = 3,
  existingGeometry,
  onGeometryChange,
  height = '420px',
}: Props) {
  const fgRef = useRef<L.FeatureGroup | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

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
    onGeometryChange(extractGeometry(fg));
    void e;
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onEdited = (_e: any) => {
    const fg = fgRef.current;
    if (!fg) return;
    onGeometryChange(extractGeometry(fg));
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onDeleted = (_e: any) => {
    const fg = fgRef.current;
    if (!fg) return;
    onGeometryChange(extractGeometry(fg));
  };

  return (
    <div
      ref={containerRef}
      style={{ height }}
      className="relative rounded-lg overflow-hidden border border-slate-200"
    >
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
        <FitBounds geometry={existingGeometry} />
      </MapContainer>
      <div className="map-draw-legend pointer-events-none">
        <div className="font-semibold text-slate-800 mb-0.5">Map tools (top-right)</div>
        <div>Polygon — free-shape AOI</div>
        <div>Rectangle — box AOI</div>
        <div>Edit — move vertices</div>
        <div>Delete — remove shape</div>
      </div>
    </div>
  );
}
