/**
 * Approximate human-readable area identity for reports.
 *
 * Prefer the nearest locality + state from reverse geocoding of the AOI
 * centroid — not a distant metro name from a map place-search pin.
 */

import { reverseGeocode, type ReverseGeocodeResult } from './geocode';

export interface AreaIdentity {
  /** Short place phrase: "near Nischintapur, West Bengal" */
  shortLabel: string;
  /** One-line subtitle for report covers / lists */
  subtitle: string;
  /** Best local place name when known */
  placeName?: string;
  adminArea?: string;
  country?: string;
  /** e.g. 22.482°N, 89.571°E */
  coordinatesLabel: string;
  fullAddress?: string;
  source:
    | 'stored_address'
    | 'reverse_geocode'
    | 'coordinates'
    | 'user_name';
  confidence: 'high' | 'medium' | 'low';
}

export type AreaIdentityInput = {
  /** User-facing site / project name */
  name?: string;
  lat?: number | null;
  lng?: number | null;
  areaHa?: number | null;
  landType?: string | null;
  /** Primary cover label e.g. trees, flooded vegetation */
  coverHint?: string | null;
  /** Existing geocode address if region was found via search */
  addressHint?: string | null;
  climateZone?: string | null;
};

function formatLat(lat: number): string {
  const a = Math.abs(lat).toFixed(3);
  return `${a}°${lat >= 0 ? 'N' : 'S'}`;
}

function formatLng(lng: number): string {
  const a = Math.abs(lng).toFixed(3);
  return `${a}°${lng >= 0 ? 'E' : 'W'}`;
}

export function formatCoordinatesLabel(lat: number, lng: number): string {
  return `${formatLat(lat)}, ${formatLng(lng)}`;
}

/** Very rough climate/biome nickname from latitude when reverse geocode fails. */
function roughBiomeLabel(lat: number): string {
  const a = Math.abs(lat);
  if (a < 10) return 'equatorial lowland';
  if (a < 23.5) return 'tropical belt';
  if (a < 35) return 'subtropical belt';
  if (a < 50) return 'mid-latitude zone';
  if (a < 66) return 'boreal belt';
  return 'polar margin';
}

function landTypePhrase(landType?: string | null, coverHint?: string | null): string {
  const raw = (coverHint || landType || '').toLowerCase().replace(/_/g, ' ').trim();
  if (!raw || raw === 'auto' || raw === 'detect') return '';
  if (raw.includes('wetland') || raw.includes('flood')) return 'wetland';
  if (raw.includes('forest') || raw.includes('tree')) return 'forest';
  if (raw.includes('grass')) return 'grassland';
  if (raw.includes('crop') || raw.includes('farm')) return 'cropland';
  if (raw.includes('mangrove')) return 'mangrove';
  if (raw.includes('mosaic')) return 'mosaic land cover';
  if (raw.length > 28) return raw.slice(0, 28);
  return raw;
}

function isGenericName(name?: string): boolean {
  if (!name?.trim()) return true;
  const n = name.trim().toLowerCase();
  return (
    /^(untitled|new (region|site|project|aoi)|region|site|project|aoi|test|demo)(\s+\d+)?$/i.test(
      n
    ) ||
    n.length < 3 ||
    /^region\s*[#-]?\d+$/i.test(n) ||
    /^site\s*[#-]?\d+$/i.test(n)
  );
}

/**
 * User-chosen project title (keep when the AOI moves). Geocoder display
 * names are comma-separated; short locality labels are treated as place-derived.
 */
export function isCustomSiteName(name?: string): boolean {
  if (!name?.trim()) return false;
  const n = name.trim();
  if (isGenericName(n) || isCoarseMetroLabel(n)) return false;
  if (/\bspecies screening\b/i.test(n)) return false;
  if (n.includes(',')) return false;
  if (
    /\b(project|restoration|parcel|phase|farm|plot|offset|pilot|trial|plantation|reserve)\b/i.test(
      n
    )
  ) {
    return true;
  }
  return n.split(/\s+/).filter(Boolean).length >= 3;
}

/** Site-name field from reverse geocode — drop the leading "near". */
export function siteLabelFromIdentity(identity: AreaIdentity): string {
  return identity.shortLabel.replace(/^near\s+/i, '').slice(0, 200);
}

function placeCore(place: string): string {
  return place.replace(/^near\s+/i, '').split(',')[0]?.trim() || '';
}

function nameAgreesWithPlace(name: string, place: string): boolean {
  const core = placeCore(place);
  const n = name.trim().toLowerCase();
  const p = place.replace(/^near\s+/i, '').toLowerCase();
  if (core && n.includes(core.toLowerCase())) return true;
  const nameCore = n.split(',')[0]?.trim() || '';
  if (nameCore.length >= 4 && p.includes(nameCore)) return true;
  return false;
}

/** Replace search-pin / geocoded names when the AOI centroid is a different place. */
export function shouldReplaceSiteName(
  currentName: string | undefined,
  identity: AreaIdentity,
  opts?: { centroidShiftMeters?: number }
): boolean {
  if (!currentName?.trim() || isGenericName(currentName)) return true;
  if (isCustomSiteName(currentName)) return false;
  if (nameAgreesWithPlace(currentName, identity.shortLabel)) return false;
  if (
    opts?.centroidShiftMeters != null &&
    opts.centroidShiftMeters < 2000
  ) {
    return false;
  }
  return (
    identity.source === 'reverse_geocode' || identity.source === 'coordinates'
  );
}

export async function refreshPlaceDerivedName(input: {
  currentName: string;
  lat?: number | null;
  lng?: number | null;
  areaHa?: number | null;
  addressHint?: string | null;
  centroidShiftMeters?: number;
}): Promise<{ name: string; identity: AreaIdentity; replaced: boolean }> {
  const identity = await resolveAreaIdentity({
    name: input.currentName,
    lat: input.lat,
    lng: input.lng,
    areaHa: input.areaHa,
    addressHint: input.addressHint,
  });
  if (
    !shouldReplaceSiteName(input.currentName, identity, {
      centroidShiftMeters: input.centroidShiftMeters,
    })
  ) {
    return { name: input.currentName, identity, replaced: false };
  }
  const next = siteLabelFromIdentity(identity);
  if (!next || next === 'Unlocated AOI' || next === input.currentName.trim()) {
    return { name: input.currentName, identity, replaced: false };
  }
  return { name: next, identity, replaced: true };
}

/** Large metro / agglomeration labels are too coarse for AOI titles. */
function isCoarseMetroLabel(name?: string): boolean {
  if (!name?.trim()) return true;
  return /metropolitan\s+area|urban\s+agglomeration|metro\s+region|greater\s+\w+|city\s+region/i.test(
    name
  );
}

/** Ward / postal sector names that are not useful as place identity. */
function isUselessLocalLabel(name?: string): boolean {
  if (!name?.trim()) return true;
  const n = name.trim();
  if (/^\d+$/.test(n)) return true;
  // "L Ward", "Ward 12", "Zone 5"
  if (/\bward\b/i.test(n) && n.length <= 16) return true;
  if (/\bzone\s*\d+\b/i.test(n)) return true;
  if (n.length < 2) return true;
  return false;
}

function dedupePush(parts: string[], value?: string): void {
  if (!value?.trim()) return;
  const v = value.trim();
  if (parts.some((p) => p.toLowerCase() === v.toLowerCase())) return;
  // Skip if one contains the other as a coarser duplicate
  if (
    parts.some(
      (p) =>
        p.toLowerCase().includes(v.toLowerCase()) ||
        v.toLowerCase().includes(p.toLowerCase())
    )
  ) {
    // Prefer longer, more specific name already present
    return;
  }
  parts.push(v);
}

/**
 * Build "near Locality, Town, District, State" preferring nearest labels.
 * Always includes state when available; country only in full subtitle context.
 */
export function buildShortFromReverse(rev: ReverseGeocodeResult): {
  shortLabel: string;
  placeName?: string;
  adminArea?: string;
  country?: string;
} {
  const c = rev.components;

  // Nearest local names (skip metro agglomerations and useless wards)
  const localCandidates = [
    c.neighbourhood,
    c.suburb,
    c.hamlet,
    c.village,
    c.locality,
    c.town,
  ].filter((x) => x && !isUselessLocalLabel(x) && !isCoarseMetroLabel(x)) as string[];

  const cityCandidates = [c.city, c.cityDistrict, c.municipality].filter(
    (x) => x && !isUselessLocalLabel(x) && !isCoarseMetroLabel(x)
  ) as string[];

  const district =
    (c.stateDistrict && !isCoarseMetroLabel(c.stateDistrict)
      ? c.stateDistrict
      : undefined) ||
    (c.county && !isCoarseMetroLabel(c.county) ? c.county : undefined);

  const state = c.state || c.region;
  const country = c.country;

  const parts: string[] = [];
  const placeName = localCandidates[0] || cityCandidates[0] || district;

  if (localCandidates[0]) dedupePush(parts, localCandidates[0]);
  // Parent town/city if different from the local name
  if (localCandidates[1]) {
    dedupePush(parts, localCandidates[1]);
  } else if (cityCandidates[0] && cityCandidates[0] !== localCandidates[0]) {
    dedupePush(parts, cityCandidates[0]);
  }
  // District when it adds information beyond town/city
  if (district) dedupePush(parts, district);
  // State is what users asked for
  if (state) dedupePush(parts, state);

  if (!parts.length) {
    // Fall back to display_name segments, dropping postal codes and country last
    const segs = rev.displayName
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && !/^\d{4,}$/.test(s) && !isCoarseMetroLabel(s));
    // Prefer first (nearest) + state-like penultimate segments
    const picked: string[] = [];
    if (segs[0]) picked.push(segs[0]);
    // Find a segment that looks like a state (before country)
    for (let i = segs.length - 2; i >= 1 && picked.length < 3; i--) {
      if (!picked.includes(segs[i]) && segs[i].length > 2) {
        picked.push(segs[i]);
        break;
      }
    }
    if (segs.length > 2 && picked.length < 2) {
      picked.push(segs[Math.min(1, segs.length - 1)]);
    }
    const short = picked.join(', ');
    return {
      shortLabel: short ? `near ${short}` : rev.displayName.slice(0, 80),
      placeName: segs[0],
      country,
    };
  }

  // Cap to 4 tokens: local, parent, district, state
  const core = parts.slice(0, 4).join(', ');
  const shortLabel = placeName ? `near ${core}` : core;
  return {
    shortLabel,
    placeName,
    adminArea: district || state,
    country,
  };
}

function shortenAddress(address: string): string {
  const segs = address
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !/^\d{4,}$/.test(s) && !isCoarseMetroLabel(s));
  if (!segs.length) return address.slice(0, 100);
  // Prefer nearest segments + last meaningful (often state), not only the tail
  if (segs.length <= 4) return segs.join(', ');
  const head = segs.slice(0, 2);
  const stateLike = segs[segs.length - 2] || segs[segs.length - 1];
  const out = [...head];
  if (stateLike && !out.includes(stateLike)) out.push(stateLike);
  return out.join(', ');
}

/**
 * Resolve an approximate area identity. Never throws.
 *
 * Spatial truth = reverse geocode of the AOI centroid. A map place-search pin
 * (addressHint) is only a fallback when reverse fails — the pin can be far
 * from the drawn polygon.
 */
export async function resolveAreaIdentity(
  input: AreaIdentityInput
): Promise<AreaIdentity> {
  const lat =
    input.lat != null && Number.isFinite(input.lat) ? input.lat : undefined;
  const lng =
    input.lng != null && Number.isFinite(input.lng) ? input.lng : undefined;

  const coordinatesLabel =
    lat != null && lng != null ? formatCoordinatesLabel(lat, lng) : 'location n/a';

  const land = landTypePhrase(input.landType, input.coverHint);
  const areaPart =
    input.areaHa != null && input.areaHa > 0
      ? `~${input.areaHa < 10 ? input.areaHa.toFixed(2) : input.areaHa.toFixed(1)} ha`
      : undefined;
  const climate = input.climateZone
    ? input.climateZone.replace(/_/g, ' ')
    : undefined;

  // 1) Reverse geocode AOI centroid — nearest place + state
  if (lat != null && lng != null) {
    const rev = await reverseGeocode(lat, lng);
    if (rev) {
      const built = buildShortFromReverse(rev);
      // Subtitle: place chain · state already in shortLabel · coords · area · land
      const bits = [
        built.shortLabel,
        built.country &&
        !built.shortLabel.toLowerCase().includes(built.country.toLowerCase())
          ? built.country
          : null,
        coordinatesLabel,
        areaPart,
        land || climate,
      ].filter(Boolean);
      return {
        shortLabel: built.shortLabel,
        subtitle: bits.join(' · '),
        placeName: built.placeName,
        adminArea: built.adminArea,
        country: built.country,
        fullAddress: rev.displayName,
        coordinatesLabel,
        source: 'reverse_geocode',
        confidence: built.placeName ? 'high' : 'medium',
      };
    }
  }

  // 2) Stored place-search address (may be farther than the AOI — last resort)
  if (input.addressHint?.trim()) {
    const short = shortenAddress(input.addressHint.trim());
    const bits = [
      short,
      coordinatesLabel !== 'location n/a' ? coordinatesLabel : null,
      areaPart,
      land,
    ].filter(Boolean);
    return {
      shortLabel: `near ${short}`,
      subtitle: bits.join(' · '),
      fullAddress: input.addressHint.trim(),
      coordinatesLabel,
      source: 'stored_address',
      confidence: 'medium',
    };
  }

  // 3) Creative coordinate + biome fallback
  if (lat != null && lng != null) {
    const biome = roughBiomeLabel(lat);
    const shortLabel = land
      ? `${land} AOI · ${coordinatesLabel}`
      : `AOI · ${biome} · ${coordinatesLabel}`;
    const bits = [shortLabel, areaPart, climate].filter(Boolean);
    return {
      shortLabel,
      subtitle: bits.join(' · '),
      coordinatesLabel,
      source: 'coordinates',
      confidence: 'low',
    };
  }

  // 4) Name-only last resort
  const name = input.name?.trim();
  if (name && !isGenericName(name)) {
    return {
      shortLabel: name,
      subtitle: [name, areaPart, land].filter(Boolean).join(' · '),
      coordinatesLabel,
      source: 'user_name',
      confidence: 'low',
    };
  }

  return {
    shortLabel: 'Unlocated AOI',
    subtitle: [areaPart, land, 'coordinates unavailable'].filter(Boolean).join(' · '),
    coordinatesLabel,
    source: 'coordinates',
    confidence: 'low',
  };
}

/**
 * Build a report title that includes an approximate place when helpful.
 * Spatial identity is the reverse-geocoded AOI centroid. Search-pin /
 * geocoder display names are dropped when they disagree with that place.
 */
export function composeReportTitle(
  kind: 'ground' | 'reforestation',
  siteName: string,
  identity: AreaIdentity
): string {
  const prefix =
    kind === 'ground'
      ? 'Carbon Screening Report'
      : 'Reforestation Plan Report';
  const base = siteName?.trim() || 'Untitled site';
  const place = identity.shortLabel;
  const hasPlace = Boolean(place && place !== 'Unlocated AOI');

  if (hasPlace) {
    if (isCustomSiteName(base)) {
      const core = placeCore(place);
      if (core && base.toLowerCase().includes(core.toLowerCase())) {
        return `${prefix} — ${base}`;
      }
      if (place.toLowerCase() !== base.toLowerCase()) {
        return `${prefix} — ${base} · ${place}`;
      }
    }
    return `${prefix} — ${place}`;
  }

  return `${prefix} — ${base}`;
}

/**
 * Prefer identity subtitle as the report subtitle; fold carbon/plan hook into summary.
 */
export function composeReportSummary(
  identity: AreaIdentity,
  body: string
): string {
  const loc = identity.subtitle;
  const rest = body.trim();
  if (!rest) return loc;
  // Avoid double-leading the same place line
  if (rest.toLowerCase().startsWith(loc.toLowerCase().slice(0, 24))) {
    return rest;
  }
  return `${loc}. ${rest}`;
}
