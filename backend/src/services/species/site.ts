import {
  isCustomSiteName,
  refreshPlaceDerivedName,
  siteLabelFromIdentity,
} from '../areaIdentity';
import { AppError } from '../../utils/errors';
import type { ISpeciesScreening } from '../../models/SpeciesScreening';
import {
  circleAreaHa,
  circlePolygon,
  distanceMeters,
  isPointInIndiaBbox,
} from '../../utils/geo';

export function looksLikeSpeciesAutoName(name?: string): boolean {
  if (!name?.trim()) return true;
  if (/\bspecies screening\b/i.test(name)) return true;
  return !isCustomSiteName(name);
}

function corePlace(label: string): string {
  return label.replace(/^near\s+/i, '').split(',')[0]?.trim() || label.trim();
}

/**
 * Move the screening point / radii, refresh geometry, and retitle
 * auto-generated names from reverse geocode.
 */
export async function applySpeciesSite(
  project: ISpeciesScreening,
  next: {
    lat: number;
    lng: number;
    radiiKm: number[];
    locationLabel?: string;
    name?: string;
  }
): Promise<void> {
  if (!isPointInIndiaBbox(next.lat, next.lng)) {
    throw new AppError(
      'This product only screens sites in India (6.5–35.7°N, 68–97.5°E).',
      400
    );
  }

  const radiiKm = [...next.radiiKm].sort((a, b) => a - b);
  const outer = radiiKm[radiiKm.length - 1];
  const prev = project.center?.coordinates as [number, number] | undefined;
  const shift =
    prev && prev.length >= 2
      ? distanceMeters(prev, [next.lng, next.lat])
      : undefined;

  if (next.name?.trim() && !looksLikeSpeciesAutoName(next.name)) {
    project.name = next.name.trim();
  }

  project.center = { type: 'Point', coordinates: [next.lng, next.lat] };
  project.radiiKm = radiiKm;
  project.geometry = circlePolygon(next.lng, next.lat, outer);
  project.areaHa = circleAreaHa(outer);

  const pointMoved = shift == null || shift > 200;

  try {
    if (!pointMoved && !next.locationLabel) {
      if (looksLikeSpeciesAutoName(project.name) && project.locationLabel) {
        const core = corePlace(project.locationLabel);
        if (core) project.name = `${core} species screening`;
      }
      return;
    }

    const refreshed = await refreshPlaceDerivedName({
      currentName: project.name,
      lat: next.lat,
      lng: next.lng,
      areaHa: project.areaHa,
      addressHint: next.locationLabel || project.locationLabel,
      centroidShiftMeters: shift,
    });
    const place =
      siteLabelFromIdentity(refreshed.identity) ||
      next.locationLabel ||
      project.locationLabel ||
      '';
    if (place && place !== 'Unlocated AOI') {
      project.locationLabel = place;
    } else if (next.locationLabel) {
      project.locationLabel = next.locationLabel;
    }

    if (looksLikeSpeciesAutoName(project.name)) {
      const core = corePlace(project.locationLabel || place);
      if (core) project.name = `${core} species screening`;
    }
  } catch {
    if (next.locationLabel) project.locationLabel = next.locationLabel;
  }
}
