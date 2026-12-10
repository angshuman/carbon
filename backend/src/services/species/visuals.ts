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
