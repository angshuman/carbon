import { circleAreaHa, distanceMeters } from '../../utils/geo';
import {
  cellsInRadius,
  emptyByCategory,
  loadSpeciesDataset,
} from './dataset';
import type {
  DatasetRecord,
  IucnCat,
  ProtectedAreaHit,
  ScreeningResult,
  SpeciesHit,
} from './types';

export function screenPoint(opts: {
  lat: number;
  lng: number;
  radiiKm: number[];
}): ScreeningResult {
  const { lat, lng } = opts;
  const radiiKm = [...opts.radiiKm].filter((r) => r > 0).sort((a, b) => a - b);
  const data = loadSpeciesDataset();
  const cellSize = data.grid.cellSizeDeg;
  const occupied = data.grid.cells;

  const speciesFirst = new Map<number, number>();
  const cellsQueried = new Set<string>();
  const datasetKeysUsed = new Set<string>();

  const rings = radiiKm.map((radiusKm) => {
    const keys = cellsInRadius(lat, lng, radiusKm, cellSize, occupied);
    const seen = new Set<number>();
    let newSpecies = 0;
    const byCategory = emptyByCategory();
    for (const k of keys) {
      cellsQueried.add(k);
      for (const idx of occupied[k] || []) {
        if (seen.has(idx)) continue;
        seen.add(idx);
        const sp = data.species[idx];
        if (!sp) continue;
        if (!speciesFirst.has(idx)) {
          speciesFirst.set(idx, radiusKm);
          newSpecies += 1;
        }
        byCategory[sp.cat] += 1;
        sp.datasetKeys.forEach((dk) => datasetKeysUsed.add(dk));
      }
    }
    const paCount = data.protectedAreas.filter(
      (p) => distanceMeters([lng, lat], [p.lng, p.lat]) / 1000 <= radiusKm
    ).length;
    return {
      radiusKm,
      areaHa: circleAreaHa(radiusKm),
      speciesCount: seen.size,
      newSpeciesCount: newSpecies,
      byCategory,
      protectedAreaCount: paCount,
    };
  });

  const species: SpeciesHit[] = [...speciesFirst.entries()]
    .map(([idx, innermostKm]) => {
      const sp = data.species[idx];
      const sources = sp.datasetKeys
        .map((k) => data.datasetByKey.get(k))
        .filter((d): d is DatasetRecord => Boolean(d))
        .map((d) => ({
          title: d.title,
          license: d.license,
          datasetKey: d.key,
        }));
      return {
        key: sp.key,
        name: sp.name,
        canonical: sp.canonical,
        cat: sp.cat as IucnCat,
        kingdom: sp.kingdom,
        className: sp.className,
        family: sp.family,
        innermostKm,
        occurrenceCount: sp.occurrenceCount,
        sources,
      };
    })
    .sort((a, b) => {
      const order = { CR: 0, EN: 1, VU: 2 };
      return (
        order[a.cat] - order[b.cat] ||
        a.innermostKm - b.innermostKm ||
        a.canonical.localeCompare(b.canonical)
      );
    });

  const outer = radiiKm[radiiKm.length - 1] || 0;
  const protectedAreas: ProtectedAreaHit[] = data.protectedAreas
    .map((p) => {
      const distanceKm = distanceMeters([lng, lat], [p.lng, p.lat]) / 1000;
      const innermostKm =
        radiiKm.find((r) => distanceKm <= r) ??
        (distanceKm <= outer ? outer : Infinity);
      return {
        name: p.name,
        kind: p.kind,
        lat: p.lat,
        lng: p.lng,
        distanceKm: Math.round(distanceKm * 10) / 10,
        osmType: p.osmType,
        osmId: p.osmId,
        osmUrl: `https://www.openstreetmap.org/${p.osmType}/${p.osmId}`,
        source: p.source,
        license: p.license,
        innermostKm,
      };
    })
    .filter((p) => p.distanceKm <= outer)
    .sort((a, b) => a.distanceKm - b.distanceKm);

  const datasetsUsed = [...datasetKeysUsed]
    .map((k) => data.datasetByKey.get(k))
    .filter((d): d is DatasetRecord => Boolean(d))
    .sort((a, b) => a.title.localeCompare(b.title));

  return {
    datasetVersion: data.meta.version,
    cellSizeDeg: cellSize,
    center: { lat, lng },
    radiiKm,
    rings,
    species,
    protectedAreas,
    sources: data.meta.sources,
    datasetsUsed,
    disclaimer: data.meta.disclaimer,
    cellsQueried: cellsQueried.size,
  };
}
