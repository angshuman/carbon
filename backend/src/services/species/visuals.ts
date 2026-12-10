/**
 * Neo-brutalist colors for India species screening.
 * Keep in sync with frontend/src/lib/speciesVisuals.ts
 *
 * Inner ring → outer ring. IUCN severity: brick / amber / sage.
 */
export const RING_COLORS = ['#2F6F6A', '#C45C26', '#E3B23C'] as const;

export const CAT_COLORS: Record<'CR' | 'EN' | 'VU', string> = {
  CR: '#B44A3C',
  EN: '#D9892B',
  VU: '#5B8F6A',
};

/** Light paper fills for category highlight boxes. */
export const CAT_TINTS: Record<'CR' | 'EN' | 'VU', string> = {
  CR: '#F4E4DF',
  EN: '#F6EBD4',
  VU: '#E4EEE5',
};

export const PA_STROKE = '#2F5D38';
export const PA_FILL = '#7BA17D';

export const INK = '#3F3A33';
export const LINE = '#C9BEB0';
export const PAPER = '#F3EEE4';
export const CREAM = '#FFFAF3';

/**
 * GBIF taxonomic class (rank under phylum) → short expert label.
 * Keep in sync with frontend/src/lib/speciesVisuals.ts
 */
export const CLASS_LABEL: Record<string, string> = {
  Aves: 'Birds',
  Mammalia: 'Mammals',
  Testudines: 'Turtles',
  Squamata: 'Lizards & snakes',
  Amphibia: 'Amphibians',
  Actinopterygii: 'Ray-finned fishes',
  Chondrichthyes: 'Sharks & rays',
  Gastropoda: 'Gastropods',
  Insecta: 'Insects',
  Magnoliopsida: 'Dicot plants',
  Liliopsida: 'Monocot plants',
  Cycadopsida: 'Cycads',
  Pinopsida: 'Conifers',
  Polypodiopsida: 'Ferns',
  OtherPlant: 'Other plants',
  OtherAnimal: 'Other animals',
};

export const CLASS_ORDER = [
  'Aves',
  'Mammalia',
  'Testudines',
  'Squamata',
  'Amphibia',
  'Actinopterygii',
  'Chondrichthyes',
  'Gastropoda',
  'Insecta',
  'Magnoliopsida',
  'Liliopsida',
  'Cycadopsida',
  'Pinopsida',
  'Polypodiopsida',
  'OtherPlant',
  'OtherAnimal',
];

/** GBIF class is sometimes blank for common India freshwater fishes. */
const FISH_FAMILIES = new Set([
  'Clariidae',
  'Siluridae',
  'Cichlidae',
  'Cyprinidae',
  'Bagridae',
  'Channidae',
  'Notopteridae',
  'Pangasiidae',
  'Osphronemidae',
  'Mugilidae',
  'Engraulidae',
  'Clupeidae',
  'Sisoridae',
  'Schilbeidae',
  'Heteropneustidae',
  'Anabantidae',
  'Gobiidae',
  'Belonidae',
]);

export type TaxonClassFields = {
  className?: string;
  family?: string;
  kingdom?: string;
};

export function taxonomicClassKey(s: TaxonClassFields): string {
  const c = (s.className || '').trim();
  if (c) return c;
  const fam = (s.family || '').trim();
  if (fam && FISH_FAMILIES.has(fam)) return 'Actinopterygii';
  if (s.kingdom === 'Plantae') return 'OtherPlant';
  if (s.kingdom === 'Animalia') return 'OtherAnimal';
  return 'Other';
}

export function taxonomicClassLabel(key: string): string {
  if (key === 'Other') return 'Other';
  return CLASS_LABEL[key] || key;
}

export function groupByTaxonomicClass<T extends TaxonClassFields>(
  rows: T[]
): Array<{ key: string; label: string; rows: T[] }> {
  const map = new Map<string, T[]>();
  for (const s of rows) {
    const k = taxonomicClassKey(s);
    const list = map.get(k);
    if (list) list.push(s);
    else map.set(k, [s]);
  }
  const keys = [...map.keys()].sort((a, b) => {
    const ia = a === 'Other' ? 999 : CLASS_ORDER.indexOf(a);
    const ib = b === 'Other' ? 999 : CLASS_ORDER.indexOf(b);
    const ra = ia === -1 ? 500 : ia;
    const rb = ib === -1 ? 500 : ib;
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b);
  });
  return keys.map((k) => ({
    key: k,
    label: taxonomicClassLabel(k),
    rows: map.get(k) || [],
  }));
}
