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

// Fix default marker icons in Next.js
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

  useEffect(() => {
    if (!fgRef.current || !existingGeometry) return;
    fgRef.current.clearLayers();
    const layer = L.geoJSON(existingGeometry as GeoJSON.GeoJsonObject);
    layer.eachLayer((l) => fgRef.current?.addLayer(l));
  }, [existingGeometry]);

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
    <div style={{ height }} className="rounded-lg overflow-hidden border border-slate-200">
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
          />
        </FeatureGroup>
        <FitBounds geometry={existingGeometry} />
      </MapContainer>
    </div>
  );
}
