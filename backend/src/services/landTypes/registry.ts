import type { LandTypeProvider } from './types';
import { wetlandProvider } from './wetland';

/**
 * Registry of land-type providers.
 * Add forests, grasslands, etc. here as they are implemented.
 */
const providers = new Map<string, LandTypeProvider>();

function register(provider: LandTypeProvider): void {
  providers.set(provider.meta.slug, provider);
}

// Built-in providers
register(wetlandProvider);

// Future:
// register(forestProvider);
// register(grasslandProvider);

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
