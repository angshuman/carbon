/**
 * Neo-brutalist colors for India species screening.
 * Keep in sync with backend/src/services/species/visuals.ts
 *
 * Inner ring → outer ring. IUCN severity: brick / amber / sage.
 */
export const RING_COLORS = ['#2F6F6A', '#C45C26', '#E3B23C'] as const;

export const CAT_COLORS: Record<'CR' | 'EN' | 'VU', string> = {
  CR: '#B44A3C',
  EN: '#D9892B',
  VU: '#5B8F6A',
};

export const PA_STROKE = '#2F5D38';
export const PA_FILL = '#7BA17D';
