import type { LandTypeProvider } from './types';
import { wetlandProvider } from './wetland';
import { forestProvider } from './forest';
import { grasslandProvider } from './grassland';
import { croplandProvider } from './cropland';

/**
 * Registry of land-type providers.
 * Selection is driven by live land-cover classification, not user assumption.
 */
const providers = new Map<string, LandTypeProvider>();

function register(provider: LandTypeProvider): void {
  providers.set(provider.meta.slug, provider);
}

register(wetlandProvider);
register(forestProvider);
register(grasslandProvider);
register(croplandProvider);

export function getLandTypeProvider(slug: string): LandTypeProvider | undefined {
  return providers.get(slug);
}

export function listLandTypes() {
  return Array.from(providers.values()).map((p) => p.meta);
}

export function requireLandTypeProvider(slug: string): LandTypeProvider {
  const p = providers.get(slug);
  if (!p) {
    throw new Error(
      `Unknown land type "${slug}". Available: ${Array.from(providers.keys()).join(', ')}`
    );
  }
  return p;
}

export const SEQUESTERING_SLUGS = ['wetland', 'forest', 'grassland', 'cropland'] as const;
