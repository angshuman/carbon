export type IucnCat = 'CR' | 'EN' | 'VU';

export type SpeciesRecord = {
  key: number;
  name: string;
  canonical: string;
  cat: IucnCat;
  kingdom: string;
  className: string;
  family: string;
  occurrenceCount: number;
  sampledPoints: number;
  datasetKeys: string[];
};

export type DatasetRecord = {
  key: string;
  title: string;
  license: string;
  citation?: string;
};

export type ProtectedAreaRecord = {
  osmType: string;
  osmId: number;
  name: string;
  kind: string;
  lat: number;
  lng: number;
  source: 'OpenStreetMap';
  license: 'ODbL-1.0';
};

export type SpeciesMeta = {
  version: string;
  builtAt: string;
  country: string;
  cellSizeDeg: number;
  categories: IucnCat[];
  licensesIncluded: string[];
  licensesExcluded: string[];
  query: Record<string, unknown>;
  counts: Record<string, number>;
  sources: Array<{
    name: string;
    url: string;
    license: string;
    role: string;
    citation?: string;
  }>;
  disclaimer: string;
};

export type RingHit = {
  radiusKm: number;
  areaHa: number;
  speciesCount: number;
  newSpeciesCount: number;
  byCategory: Record<IucnCat, number>;
  protectedAreaCount: number;
};

export type SpeciesHit = {
  key: number;
  name: string;
  canonical: string;
  cat: IucnCat;
  kingdom: string;
  className: string;
  family: string;
  innermostKm: number;
  occurrenceCount: number;
  sources: Array<{ title: string; license: string; datasetKey: string }>;
};

export type ProtectedAreaHit = {
  name: string;
  kind: string;
  lat: number;
  lng: number;
  distanceKm: number;
  osmType: string;
  osmId: number;
  osmUrl: string;
  source: string;
  license: string;
  innermostKm: number;
};

export type ScreeningResult = {
  datasetVersion: string;
  cellSizeDeg: number;
  center: { lat: number; lng: number };
  radiiKm: number[];
  rings: RingHit[];
  species: SpeciesHit[];
  protectedAreas: ProtectedAreaHit[];
  sources: SpeciesMeta['sources'];
  datasetsUsed: DatasetRecord[];
  disclaimer: string;
  cellsQueried: number;
};
