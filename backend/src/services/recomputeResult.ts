import { C_TO_CO2E, type ICalculationResult, type ISubtypeBreakdown } from '../models/Calculation';

/**
 * Recompute totals from an edited breakdown (area × rate per row).
 * Uncertainty bounds scale with rate low/high when rates change; if only area
 * changes, bounds scale proportionally with area.
 */
export function recomputeFromBreakdown(
  breakdownIn: Array<{
    subtype: string;
    label: string;
    areaHa: number;
    rateTcPerHaYr: number;
    rateLow: number;
    rateHigh: number;
    notes?: string;
  }>,
  opts: {
    totalAreaHa: number;
    projectionYears: number;
    method: string;
    caveats: string[];
    remoteSensingSummary?: Record<string, unknown>;
    uncertaintyFraction?: number;
    adjusted: boolean;
    reforestationPotential?: Record<string, unknown>;
    sectionALabel?: string;
    sectionBLabel?: string;
  }
): ICalculationResult {
  const breakdown: ISubtypeBreakdown[] = [];
  let annualTc = 0;
  let annualTcLow = 0;
  let annualTcHigh = 0;

  for (const row of breakdownIn) {
    const areaHa = Math.max(0, Number(row.areaHa) || 0);
    const rate = Number(row.rateTcPerHaYr) || 0;
    const rateLow = Number(row.rateLow) || 0;
    const rateHigh = Number(row.rateHigh) || 0;
    const ann = areaHa * rate;
    const annLow = areaHa * rateLow;
    const annHigh = areaHa * rateHigh;
    annualTc += ann;
    annualTcLow += annLow;
    annualTcHigh += annHigh;
    breakdown.push({
      subtype: row.subtype,
      label: row.label,
      areaHa: round4(areaHa),
      rateTcPerHaYr: rate,
      rateLow,
      rateHigh,
      annualSequestrationTc: round4(ann),
      annualSequestrationTcLow: round4(annLow),
      annualSequestrationTcHigh: round4(annHigh),
      annualSequestrationTco2e: round4(ann * C_TO_CO2E),
      notes: row.notes,
    });
  }

  const years = Math.max(1, opts.projectionYears || 20);
  const method = opts.adjusted
    ? `${opts.method}|user_adjusted`
    : opts.method;

  const caveats = [...opts.caveats];
  if (opts.adjusted) {
    caveats.unshift(
      'Results include analyst adjustments to RS-derived areas and/or literature rates. See adjustment audit log.'
    );
  }

  return {
    totalAreaHa: round4(opts.totalAreaHa),
    annualSequestrationTc: round4(annualTc),
    annualSequestrationTcLow: round4(annualTcLow),
    annualSequestrationTcHigh: round4(annualTcHigh),
    annualSequestrationTco2e: round4(annualTc * C_TO_CO2E),
    annualSequestrationTco2eLow: round4(annualTcLow * C_TO_CO2E),
    annualSequestrationTco2eHigh: round4(annualTcHigh * C_TO_CO2E),
    projectionYears: years,
    projectedTotalTc: round4(annualTc * years),
    projectedTotalTco2e: round4(annualTc * C_TO_CO2E * years),
    breakdown,
    uncertaintyFraction: opts.uncertaintyFraction ?? 0.4,
    method,
    caveats,
    remoteSensingSummary: opts.remoteSensingSummary,
    reforestationPotential: opts.reforestationPotential,
    sectionALabel:
      opts.sectionALabel ||
      'Section A — Current land-cover carbon sequestration (as identified)',
    sectionBLabel:
      opts.sectionBLabel ||
      'Section B — Reforestation potential (convertible land covers → forest)',
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export type AdjustmentField = 'areaHa' | 'rateTcPerHaYr' | 'rateLow' | 'rateHigh' | 'label';

export interface ProposedRowEdit {
  subtype: string;
  areaHa?: number;
  rateTcPerHaYr?: number;
  rateLow?: number;
  rateHigh?: number;
  label?: string;
  /** Per-row justification (recommended always; required for rate changes) */
  justification?: string;
}

export interface AdjustmentRecord {
  id: string;
  at: string;
  byUserId: string;
  byName?: string;
  subtype: string;
  label: string;
  field: AdjustmentField;
  from: number | string;
  to: number | string;
  justification?: string;
  requiresJustification: boolean;
  justificationProvided: boolean;
}

/** Validate and build adjustment records; throw if rate change lacks justification. */
export function buildAdjustmentRecords(
  original: ISubtypeBreakdown[],
  edits: ProposedRowEdit[],
  user: { id: string; name?: string }
): { records: AdjustmentRecord[]; merged: ISubtypeBreakdown[] } {
  const bySubtype = new Map(original.map((r) => [r.subtype, { ...r }]));
  const records: AdjustmentRecord[] = [];
  const now = new Date().toISOString();

  for (const edit of edits) {
    const row = bySubtype.get(edit.subtype);
    if (!row) {
      throw new Error(`Unknown subtype in adjustment: ${edit.subtype}`);
    }
    const fields: AdjustmentField[] = [
      'areaHa',
      'rateTcPerHaYr',
      'rateLow',
      'rateHigh',
      'label',
    ];
    for (const field of fields) {
      if (edit[field] === undefined) continue;
      const from = row[field];
      const to = edit[field] as number | string;
      if (from === to) continue;
      if (typeof from === 'number' && typeof to === 'number' && Math.abs(from - to) < 1e-9) {
        continue;
      }

      const isRateField =
        field === 'rateTcPerHaYr' || field === 'rateLow' || field === 'rateHigh';
      const areaChangePct =
        field === 'areaHa' && typeof from === 'number' && from > 0
          ? Math.abs((Number(to) - from) / from) * 100
          : 0;
      const requiresJustification =
        isRateField || (field === 'areaHa' && areaChangePct >= 10);

      const justification = (edit.justification || '').trim();
      if (requiresJustification && !justification) {
        throw new Error(
          `Justification required for ${row.label} → ${field} change (${from} → ${to}). ` +
            (isRateField
              ? 'Rate overrides must be documented (local study, field data, expert judgment).'
              : 'Area changes ≥10% must be documented.')
        );
      }

      records.push({
        id: `${edit.subtype}-${field}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        at: now,
        byUserId: user.id,
        byName: user.name,
        subtype: edit.subtype,
        label: row.label,
        field,
        from,
        to,
        justification: justification || undefined,
        requiresJustification,
        justificationProvided: Boolean(justification),
      });

      // apply
      if (field === 'label') row.label = String(to);
      else (row as unknown as Record<string, number>)[field] = Number(to);
    }
    if (edit.justification && !records.some((r) => r.subtype === edit.subtype && r.at === now)) {
      // justification only, no numeric change — ignore
    }
  }

  return { records, merged: Array.from(bySubtype.values()) };
}
