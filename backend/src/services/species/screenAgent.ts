import { AgentTrace } from '../agentTrace';
import { isPointInIndiaBbox } from '../../utils/geo';
import { loadSpeciesDataset } from './dataset';
import { screenPoint } from './screen';
import { buildSpeciesReport } from './report';
import type { ScreeningResult } from './types';

function pause(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function runSpeciesScreenAgent(opts: {
  name: string;
  lat: number;
  lng: number;
  radiiKm: number[];
  locationLabel?: string;
  organizationId?: string;
  onEntry?: ConstructorParameters<typeof AgentTrace>[0]['onEntry'];
}): Promise<{
  result: ScreeningResult;
  report: ReturnType<typeof buildSpeciesReport>;
  reasoningRun: ReturnType<AgentTrace['snapshot']>;
}> {
  const trace = new AgentTrace({
    agent: 'species-screen',
    goal: `Screen threatened species around ${opts.name} (${opts.radiiKm.join('/')} km)`,
    organizationId: opts.organizationId,
    onEntry: opts.onEntry,
  });

  try {
    trace.phase('load_snapshot');
    trace.fetch('India threatened-species occupancy grid', {
      kind: 'fetch',
      path: 'datasets/species',
    });
    await pause(180);
    const ds = loadSpeciesDataset();
    trace.observe(
      `Snapshot ${ds.meta.version}: ${ds.meta.counts.species} species, ${ds.meta.counts.cells} cells, ${ds.meta.counts.protectedAreas} OSM sites`,
      { sources: ds.meta.sources.map((s) => s.name) }
    );

    trace.phase('validate_site');
    trace.analyze('Confirm point is inside the India screening bbox');
    await pause(120);
    if (!isPointInIndiaBbox(opts.lat, opts.lng)) {
      throw new Error(
        'Point is outside the India screening bbox (6.5–35.7°N, 68–97.5°E)'
      );
    }
    trace.observe(
      `Point ${opts.lat.toFixed(4)}, ${opts.lng.toFixed(4)} accepted`,
      { radiiKm: opts.radiiKm }
    );

    const radii = [...opts.radiiKm].sort((a, b) => a - b);
    for (const r of radii) {
      trace.phase(`buffer_${r}km`);
      trace.analyze(`Query occupancy cells within ${r} km`, {
        kind: 'analyze',
        radiusKm: r,
      });
      await pause(220);
      const part = screenPoint({
        lat: opts.lat,
        lng: opts.lng,
        radiiKm: [r],
      });
      const ring = part.rings[0];
      trace.observe(
        `${r} km: ${ring?.speciesCount ?? 0} threatened taxa (CR ${ring?.byCategory.CR}, EN ${ring?.byCategory.EN}, VU ${ring?.byCategory.VU}), ${ring?.protectedAreaCount ?? 0} OSM sites`,
        { cells: part.cellsQueried }
      );
    }

    trace.phase('join');
    trace.analyze('Join taxonomy, IUCN categories, and dataset citations');
    await pause(160);
    const result = screenPoint({
      lat: opts.lat,
      lng: opts.lng,
      radiiKm: radii,
    });
    trace.observe(
      `${result.species.length} unique threatened species; ${result.datasetsUsed.length} GBIF datasets; ${result.protectedAreas.length} OSM sites`,
      {
        CR: result.species.filter((s) => s.cat === 'CR').length,
        EN: result.species.filter((s) => s.cat === 'EN').length,
        VU: result.species.filter((s) => s.cat === 'VU').length,
      }
    );

    trace.phase('sources');
    trace.fetch('Compile licenses for every dataset in the AOI');
    await pause(140);
    for (const s of result.sources) {
      trace.observe(`${s.name} · ${s.license}`, { url: s.url, role: s.role });
    }

    trace.phase('write_report');
    trace.action('Write sourced screening report');
    await pause(180);
    const report = buildSpeciesReport({
      name: opts.name,
      lat: opts.lat,
      lng: opts.lng,
      result,
      locationLabel: opts.locationLabel,
    });
    const reasoningRun = trace.complete(
      `${result.species.length} threatened species within ${radii[radii.length - 1]} km`
    );
    return { result, report, reasoningRun };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const reasoningRun = trace.fail(message);
    const wrapped = new Error(message) as Error & {
      reasoningRun: typeof reasoningRun;
    };
    wrapped.reasoningRun = reasoningRun;
    throw wrapped;
  }
}
