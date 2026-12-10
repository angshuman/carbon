import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(__dirname, '../../../datasets/species');
const MEDIA_FILE = path.join(DATA_DIR, 'media.json');

export type SpeciesMediaRecord = {
  key: number;
  canonical: string;
  thumbUrl?: string;
  fullUrl?: string;
  license: string;
  credit?: string;
  source: 'wikimedia' | 'gbif';
  sourceUrl?: string;
  extract?: string;
};

export type SpeciesMediaFile = {
  version: string;
  builtAt: string;
  speciesFile: string;
  partial?: boolean;
  byKey: Record<string, SpeciesMediaRecord>;
  counts: { species: number; withThumb: number; withExtract: number };
};

let loaded: SpeciesMediaFile | null | undefined;
let loadedMtime = -1;

export function loadSpeciesMedia(): SpeciesMediaFile | null {
  if (!fs.existsSync(MEDIA_FILE)) {
    loaded = null;
    loadedMtime = -1;
    return null;
  }
  const mtime = fs.statSync(MEDIA_FILE).mtimeMs;
  if (loaded !== undefined && mtime === loadedMtime) return loaded;
  loadedMtime = mtime;
  loaded = JSON.parse(fs.readFileSync(MEDIA_FILE, 'utf8')) as SpeciesMediaFile;
  return loaded;
}

export function mediaForKeys(keys: number[]): Record<string, SpeciesMediaRecord> {
  const file = loadSpeciesMedia();
  const out: Record<string, SpeciesMediaRecord> = {};
  if (!file) return out;
  for (const key of keys) {
    const rec = file.byKey[String(key)];
    if (rec) out[String(key)] = rec;
  }
  return out;
}

export function mediaStatus(): {
  ready: boolean;
  version?: string;
  partial?: boolean;
  counts?: SpeciesMediaFile['counts'];
} {
  const file = loadSpeciesMedia();
  if (!file) return { ready: false };
  return {
    ready: true,
    version: file.version,
    partial: file.partial === true,
    counts: file.counts,
  };
}
