import type { ScreeningResult } from './types';
import { CAT_COLORS, RING_COLORS, groupByTaxonomicClass, taxonomicClassLabel, taxonomicClassKey } from './visuals';

export function buildSpeciesReport(opts: {
  name: string;
  lat: number;
  lng: number;
  result: ScreeningResult;
  locationLabel?: string;
}): {
  title: string;
  summary: string;
  bodyMarkdown: string;
  package: Record<string, unknown>;
} {
  const { name, lat, lng, result, locationLabel } = opts;
  const place = locationLabel || name;
  const outer = result.radiiKm[result.radiiKm.length - 1];
  const cr = result.species.filter((s) => s.cat === 'CR').length;
  const en = result.species.filter((s) => s.cat === 'EN').length;
  const vu = result.species.filter((s) => s.cat === 'VU').length;
  const title = `Endangered species screening — ${place} (${result.radiiKm.join('/')} km)`;
  const summary = `${result.species.length} threatened species (CR ${cr}, EN ${en}, VU ${vu}) recorded within ${outer} km of ${place}. ${result.protectedAreas.length} nearby protected sites in the outer buffer.`;

  const ringLines = result.rings
    .map(
      (r) =>
        `| ${r.radiusKm} km | ${r.speciesCount} | ${r.newSpeciesCount} | CR ${r.byCategory.CR} · EN ${r.byCategory.EN} · VU ${r.byCategory.VU} | ${r.protectedAreaCount} |`
    )
    .join('\n');

  const listFor = (cat: 'CR' | 'EN' | 'VU') => {
    const rows = result.species.filter((s) => s.cat === cat);
    if (!rows.length) return `_None in this snapshot._`;
    return groupByTaxonomicClass(rows)
      .map((g) => {
        const items = g.rows
          .slice(0, 80)
          .map((s) => {
            const src = s.sources
              .slice(0, 3)
              .map((x) => x.title)
              .join('; ');
            const classLabel = taxonomicClassLabel(taxonomicClassKey(s));
            return `- **${s.canonical}** (${classLabel}${s.family ? ` · ${s.family}` : ''}) — first at ${s.innermostKm} km · GBIF ${s.occurrenceCount} India records · ${src || 'GBIF'}`;
          })
          .join('\n');
        return `### ${g.label} (${g.rows.length})\n\n${items}`;
      })
      .join('\n\n');
  };

  const paLines = result.protectedAreas.length
    ? result.protectedAreas
        .slice(0, 40)
        .map(
          (p) =>
            `- **${p.name}** (${p.kind}) — ${p.distanceKm} km · [OSM](${p.osmUrl})`
        )
        .join('\n')
    : '_None in the outer buffer._';

  const bodyMarkdown = `# ${title}

**Point:** ${lat.toFixed(5)}°N, ${lng.toFixed(5)}°E  
**Radii:** ${result.radiiKm.join(', ')} km  
**Snapshot:** ${result.datasetVersion}

${summary}

## Concentric buffers

| Radius | Threatened species | First seen in this ring | By category | OSM protected sites |
| --- | --- | --- | --- | --- |
${ringLines}

## Critically Endangered (CR)

${listFor('CR')}

## Endangered (EN)

${listFor('EN')}

## Vulnerable (VU)

${listFor('VU')}

${result.species.length > 240 ? `\n_Lists truncated to 80 taxa per category (${result.species.length} total). Full list is in the structured package._\n` : ''}

## Nearby protected sites

${paLines}
`;

  const packagePayload = {
    generatedAt: new Date().toISOString(),
    documentControl: {
      reportType: 'endangered_species_screening',
      geography: 'India',
      screeningLevel: true,
      intendedUse:
        'Internal proximity screening of GBIF threatened-species occurrences and OSM protected-site centers',
      notFor: [
        'IFC Performance Standard 6',
        'World Bank ESS6',
        'TNFD official disclosure',
        'IUCN range-map / IBAT substitute',
      ],
      datasetVersion: result.datasetVersion,
    },
    site: {
      name,
      locationLabel: place,
      lat,
      lng,
      radiiKm: result.radiiKm,
    },
    rings: result.rings,
    totals: {
      species: result.species.length,
      CR: cr,
      EN: en,
      VU: vu,
      protectedAreas: result.protectedAreas.length,
      cellsQueried: result.cellsQueried,
    },
    species: result.species,
    protectedAreas: result.protectedAreas,
    sources: result.sources,
    datasetsUsed: result.datasetsUsed,
    disclaimer: result.disclaimer,
    charts: {
      categorySlices: [
        { label: 'CR', value: cr, color: CAT_COLORS.CR },
        { label: 'EN', value: en, color: CAT_COLORS.EN },
        { label: 'VU', value: vu, color: CAT_COLORS.VU },
      ],
      ringBars: result.rings.map((r, i) => ({
        label: `${r.radiusKm} km`,
        value: r.speciesCount,
        color: RING_COLORS[i] || RING_COLORS[0],
      })),
    },
  };

  return { title, summary, bodyMarkdown, package: packagePayload };
}
