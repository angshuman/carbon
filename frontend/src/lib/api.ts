import { getApiUrl } from './apiUrl';

export type UserRole = 'owner' | 'admin' | 'analyst' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  organizationId: string;
  isPlatformAdmin?: boolean;
  isActive?: boolean;
  lastLoginAt?: string | null;
  createdAt?: string;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  fieldErrors?: Record<string, string[]>;

  constructor(
    message: string,
    status: number,
    code?: string,
    fieldErrors?: Record<string, string[]>
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export interface Organization {
  id?: string;
  _id?: string;
  name: string;
  slug: string;
  licenseStatus: string;
  licenseTier: string;
  licenseExpiresAt?: string;
  maxSeats?: number;
  features?: {
    maxRegions: number;
    maxReports: number;
    /** Max single AOI size in hectares */
    maxAoiAreaHa?: number;
    geeAnalysis: boolean;
    aiReports: boolean;
    exportPdf: boolean;
    multiLandTypes: boolean;
  };
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  stripePriceId?: string;
  freeUsage?: boolean;
  adminNotes?: string;
}

export interface AdminOrgRow {
  id: string;
  name: string;
  slug: string;
  contactEmail?: string;
  memberEmails?: string[];
  owners?: Array<{ email: string; name: string; role: string }>;
  licenseStatus: string;
  licenseTier: string;
  maxSeats: number;
  licenseExpiresAt?: string;
  freeUsage: boolean;
  adminNotes: string;
  features?: Organization['features'];
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  usage: {
    seats: number;
    regions: number;
    reports: number;
    reportsGround: number;
    reportsReforestation: number;
    reforestationProjects: number;
  };
  updatedAt?: string;
  createdAt?: string;
}

export interface BillingPlan {
  tier: string;
  name: string;
  description: string;
  priceLabel: string;
  maxSeats: number;
  features: NonNullable<Organization['features']>;
  configured: boolean;
  priceId: string | null;
}

export interface Region {
  _id: string;
  name: string;
  description?: string;
  landType: string;
  geometry: { type: string; coordinates: unknown };
  center?: { type: string; coordinates: [number, number] };
  areaHa?: number;
  source: string;
  tags?: string[];
  externalRefs?: {
    googleEarthAssetId?: string;
    googlePlaceId?: string;
    address?: string;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface Calculation {
  _id: string;
  regionId: Region | string;
  landType: string;
  priorLandType?: string;
  status: string;
  reviewStatus?: string;
  parameters: {
    projectionYears: number;
    useGee?: boolean;
    includeMethaneNote: boolean;
  };
  result?: {
    totalAreaHa: number;
    annualSequestrationTc: number;
    annualSequestrationTcLow: number;
    annualSequestrationTcHigh: number;
    annualSequestrationTco2e: number;
    annualSequestrationTco2eLow: number;
    annualSequestrationTco2eHigh: number;
    projectionYears: number;
    projectedTotalTc: number;
    projectedTotalTco2e: number;
    breakdown: Array<{
      subtype: string;
      label: string;
      areaHa: number;
      rateTcPerHaYr: number;
      rateLow: number;
      rateHigh: number;
      annualSequestrationTc: number;
      annualSequestrationTcLow?: number;
      annualSequestrationTcHigh?: number;
      annualSequestrationTco2e: number;
      notes?: string;
    }>;
    method: string;
    caveats: string[];
    remoteSensingSummary?: Record<string, unknown>;
    reforestationPotential?: Record<string, unknown>;
    sectionALabel?: string;
    sectionBLabel?: string;
  };
  originalResult?: Calculation['result'];
  adjustments?: Array<{
    id: string;
    at: string;
    byName?: string;
    subtype: string;
    label: string;
    field: string;
    from: number | string;
    to: number | string;
    justification?: string;
  }>;
  reviewNotes?: string;
  approvedAt?: string;
  createdAt?: string;
}

export interface ReasoningLogEntry {
  id: string;
  ts: string;
  phase: string;
  level: string;
  message: string;
  data?: Record<string, unknown>;
  durationMs?: number;
}

export interface ReasoningRun {
  runId: string;
  startedAt: string;
  completedAt?: string;
  status: string;
  agent: string;
  goal: string;
  regionId?: string;
  reportId?: string;
  entries: ReasoningLogEntry[];
  summary?: string;
  metrics?: {
    entryCount: number;
    warningCount: number;
    errorCount: number;
    totalDurationMs: number;
  };
}

export interface Report {
  _id: string;
  title: string;
  status: string;
  summary: string;
  bodyMarkdown: string;
  aiInsights?: string;
  /** Structured client package (coords, imagery, charts, computation) */
  package?: Record<string, unknown>;
  /** Agent reasoning audit trail */
  reasoningRuns?: ReasoningRun[];
  currentVersion: number;
  versions?: Array<{
    version: number;
    title: string;
    generatedBy: string;
    createdAt: string;
  }>;
  regionId?: Region | string;
  calculationId?: Calculation | string;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('accessToken');
}

export function setTokens(access: string, refresh?: string) {
  localStorage.setItem('accessToken', access);
  if (refresh) localStorage.setItem('refreshToken', refresh);
}

export function clearTokens() {
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  localStorage.removeItem('user');
  localStorage.removeItem('organization');
}

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${getApiUrl()}/api${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = res.statusText;
    let code: string | undefined;
    let fieldErrors: Record<string, string[]> | undefined;
    try {
      const body = await res.json();
      code = body.code;
      fieldErrors = body.details?.fieldErrors;
      const fieldMsgs = fieldErrors
        ? Object.entries(fieldErrors).flatMap(([key, msgs]) =>
            (msgs ?? []).map((msg) => `${key}: ${msg}`)
          )
        : [];
      message =
        (fieldMsgs.length ? fieldMsgs.join('; ') : body.error) || message;
    } catch {
      /* ignore */
    }
    throw new ApiError(message, res.status, code, fieldErrors);
  }

  if (res.status === 204) return undefined as T;

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/pdf')) {
    return (await res.blob()) as T;
  }
  return res.json();
}

export const api = {
  health: () => request<{ status: string; services: Record<string, string> }>('/health'),

  register: (data: {
    email: string;
    password: string;
    name: string;
    organizationName: string;
  }) =>
    request<{
      user: AuthUser;
      organization: Organization;
      accessToken: string;
      refreshToken: string;
    }>('/auth/register', { method: 'POST', body: JSON.stringify(data) }),

  login: (email: string, password: string) =>
    request<{
      user: AuthUser;
      organization: Organization;
      accessToken: string;
      refreshToken: string;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () =>
    request<{ user: AuthUser; organization: Organization }>('/auth/me'),

  getOrg: () =>
    request<{
      organization: Organization;
      seatCount: number;
      seatsRemaining: number;
    }>('/organizations/current'),

  listUsers: () => request<{ users: AuthUser[] }>('/organizations/current/users'),

  addUser: (data: {
    email: string;
    name: string;
    password: string;
    role: string;
  }) =>
    request<{ user: AuthUser }>('/organizations/current/users', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateUser: (
    id: string,
    data: {
      name?: string;
      role?: string;
      password?: string;
      isActive?: boolean;
    }
  ) =>
    request<{ user: AuthUser }>(`/organizations/current/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  removeUser: (id: string) =>
    request<void>(`/organizations/current/users/${id}`, { method: 'DELETE' }),

  changeMyPassword: (data: { currentPassword: string; password: string }) =>
    request<{ ok: boolean }>('/auth/me/password', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  updateLicense: (data: Record<string, unknown>) =>
    request('/organizations/current/license', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getBillingPlans: () =>
    request<{
      configured: boolean;
      trialDays: number;
      plans: BillingPlan[];
    }>('/billing/plans'),

  getBillingStatus: () =>
    request<{
      stripeConfigured: boolean;
      billing: {
        licenseStatus: string;
        licenseTier: string;
        maxSeats: number;
        licenseExpiresAt?: string;
        stripeCustomerId: string | null;
        stripeSubscriptionId: string | null;
        stripePriceId: string | null;
        hasActiveSubscription: boolean;
      };
    }>('/billing/status'),

  createCheckout: (tier: string) =>
    request<{ url: string; sessionId: string; plan?: string }>(
      '/billing/checkout',
      {
        method: 'POST',
        body: JSON.stringify({ tier }),
      }
    ),

  createBillingPortal: () =>
    request<{ url: string }>('/billing/portal', {
      method: 'POST',
      body: '{}',
    }),

  adminStats: () =>
    request<{
      organizations: number;
      users: number;
      reports: number;
      freeUsageOrgs: number;
    }>('/admin/stats'),

  adminListOrgs: (q?: string) =>
    request<{ organizations: AdminOrgRow[] }>(
      q
        ? `/admin/organizations?q=${encodeURIComponent(q)}`
        : '/admin/organizations'
    ),

  adminUpdateOrg: (
    id: string,
    data: {
      freeUsage?: boolean;
      adminNotes?: string;
      maxSeats?: number;
      licenseStatus?: string;
      licenseTier?: string;
      licenseExpiresAt?: string | null;
      features?: {
        maxRegions?: number;
        maxReports?: number;
        geeAnalysis?: boolean;
        aiReports?: boolean;
        exportPdf?: boolean;
      };
    }
  ) =>
    request<{ organization: Organization }>(`/admin/organizations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  /** Partner free access: look up user by email → enable freeUsage on their org */
  adminGrantFreeByEmail: (data: {
    email: string;
    freeUsage?: boolean;
    maxSeats?: number;
    maxReports?: number;
    maxRegions?: number;
    adminNotes?: string;
  }) =>
    request<{
      organization: AdminOrgRow;
      user: { email: string; name: string; role: string };
      message: string;
    }>('/admin/grant-free-by-email', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  listLandTypes: () =>
    request<{ landTypes: Array<{ slug: string; name: string; description: string; subtypes: unknown[] }> }>(
      '/land-types'
    ),

  listRegions: (landType?: string) =>
    request<{ regions: Region[] }>(
      landType ? `/regions?landType=${encodeURIComponent(landType)}` : '/regions'
    ),

  getRegion: (id: string) => request<{ region: Region }>(`/regions/${id}`),

  createRegion: (data: unknown) =>
    request<{ region: Region }>('/regions', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateRegion: (id: string, data: unknown) =>
    request<{ region: Region }>(`/regions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteRegion: (id: string) =>
    request(`/regions/${id}`, { method: 'DELETE' }),

  geocode: (q: string) =>
    request<{
      results: Array<{
        placeId?: string;
        address: string;
        lat: number;
        lng: number;
        displayName: string;
        bbox?: {
          south: number;
          west: number;
          north: number;
          east: number;
        };
      }>;
    }>(`/regions/tools/geocode?q=${encodeURIComponent(q)}`),

  importGoogleEarth: (data: unknown) =>
    request<{ region: Region }>('/regions/import/google-earth', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  listCalculations: (regionId?: string) =>
    request<{ calculations: Calculation[] }>(
      regionId
        ? `/calculations?regionId=${encodeURIComponent(regionId)}`
        : '/calculations'
    ),

  getCalculation: (id: string) =>
    request<{ calculation: Calculation }>(`/calculations/${id}`),

  runCalculation: (data: {
    regionId: string;
    projectionYears?: number;
    includeMethaneNote?: boolean;
  }) =>
    request<{ calculation: Calculation }>('/calculations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getCalculationReview: (id: string) =>
    request<{
      calculation: Calculation;
      review: {
        status: string;
        canEdit: boolean;
        map: {
          classifiedMapBase64?: string;
          classifiedMapUrl?: string;
          satelliteThumbBase64?: string;
          landCoverLegend?: Array<{
            key: string;
            label: string;
            color: string;
            carbonClass: string;
          }>;
          fetchedAt?: string;
        } | null;
        originalResult?: Calculation['result'];
        currentResult?: Calculation['result'];
        adjustments: Array<{
          id: string;
          at: string;
          byName?: string;
          subtype: string;
          label: string;
          field: string;
          from: number | string;
          to: number | string;
          justification?: string;
          requiresJustification: boolean;
        }>;
        reviewNotes?: string;
        policy: {
          rateChangeRequiresJustification: boolean;
          areaChangeRequiresJustificationPct: number;
          reportRequiresApproval: boolean;
          guidance: string;
        };
      };
    }>(`/calculations/${id}/review`),

  applyCalculationAdjustments: (
    id: string,
    data: {
      edits: Array<{
        subtype: string;
        areaHa?: number;
        rateTcPerHaYr?: number;
        rateLow?: number;
        rateHigh?: number;
        justification?: string;
      }>;
      reviewNotes?: string;
    }
  ) =>
    request<{ calculation: Calculation; applied: unknown[]; message: string }>(
      `/calculations/${id}/adjustments`,
      { method: 'PATCH', body: JSON.stringify(data) }
    ),

  resetCalculationAdjustments: (id: string) =>
    request<{ calculation: Calculation }>(`/calculations/${id}/reset-adjustments`, {
      method: 'POST',
      body: '{}',
    }),

  approveCalculation: (id: string, reviewNotes?: string) =>
    request<{ calculation: Calculation; message: string }>(
      `/calculations/${id}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ reviewNotes }),
      }
    ),

  listReports: () => request<{ reports: Report[] }>('/reports'),

  getReport: (id: string) => request<{ report: Report }>(`/reports/${id}`),

  createReport: (data: {
    calculationId: string;
    title?: string;
    useAi?: boolean;
    tags?: string[];
  }) =>
    request<{ report: Report }>('/reports', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateReport: (id: string, data: unknown) =>
    request<{ report: Report }>(`/reports/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  archiveReport: (id: string) =>
    request(`/reports/${id}`, { method: 'DELETE' }),

  downloadReportPdf: async (id: string) => {
    const token = getToken();
    const res = await fetch(`${getApiUrl()}/api/reports/${id}/pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('PDF download failed');
    return res.blob();
  },

  getReportReasoning: (id: string) =>
    request<{
      reportId: string;
      regionId: string;
      title: string;
      runs: ReasoningRun[];
    }>(`/reports/${id}/reasoning`),

  getRegionAgentRuns: (regionId: string) =>
    request<{
      regionId: string;
      name: string;
      agentRuns: Array<{
        runId: string;
        reportId?: string;
        agent: string;
        goal: string;
        status: string;
        startedAt: string;
        completedAt?: string;
        summary?: string;
        entryCount?: number;
        warningCount?: number;
        errorCount?: number;
      }>;
    }>(`/regions/${regionId}/agent-runs`),

  listReforestationSpecies: () =>
    request<{ species: TreeSpecies[] }>('/reforestation/species'),

  listReforestationProjects: () =>
    request<{ projects: ReforestationProject[] }>('/reforestation'),

  getReforestationProject: (id: string) =>
    request<{ project: ReforestationProject }>(`/reforestation/${id}`),

  createReforestationProject: (data: {
    name: string;
    description?: string;
    regionId?: string;
    geometry?: { type: string; coordinates: unknown };
    intent?: Record<string, unknown>;
  }) =>
    request<{ project: ReforestationProject }>('/reforestation', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  runReforestationRequirements: (
    id: string,
    body: { intent?: Record<string, unknown> }
  ) =>
    request<{ project: ReforestationProject }>(`/reforestation/${id}/requirements`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  runReforestationPlan: (
    id: string,
    body?: { coveragePctOverride?: number; treeCountOverride?: number }
  ) =>
    request<{ project: ReforestationProject }>(`/reforestation/${id}/plan`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),

  approveReforestation: (id: string) =>
    request<{ project: ReforestationProject }>(`/reforestation/${id}/approve`, {
      method: 'POST',
      body: '{}',
    }),

  downloadReforestationReportPdf: async (id: string) => {
    const token =
      typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
    const res = await fetch(
      `${getApiUrl()}/api/reforestation/${id}/report/pdf`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} }
    );
    if (!res.ok) throw new Error('PDF download failed');
    return res.blob();
  },

  speciesDataset: () =>
    request<{
      ready: boolean;
      version?: string;
      counts?: Record<string, number>;
      media?: {
        ready: boolean;
        version?: string;
        counts?: { species: number; withThumb: number; withExtract: number };
      };
      error?: string;
    }>('/species/dataset'),

  speciesMedia: (keys: number[]) => {
    const q = keys
      .filter((k) => Number.isFinite(k) && k > 0)
      .slice(0, 400)
      .join(',');
    return request<{
      ready: boolean;
      version?: string;
      partial?: boolean;
      counts?: { species: number; withThumb: number; withExtract: number };
      byKey: Record<string, SpeciesMediaRecord>;
    }>(`/species/dataset/media${q ? `?keys=${q}` : ''}`);
  },

  speciesOccupancy: (speciesKey: number) =>
    request<SpeciesOccupancy>(`/species/dataset/occupancy/${speciesKey}`),

  listSpeciesScreenings: () =>
    request<{ projects: SpeciesScreening[] }>('/species'),

  getSpeciesScreening: (id: string) =>
    request<{ project: SpeciesScreening }>(`/species/${id}`),

  createSpeciesScreening: (data: {
    name: string;
    description?: string;
    lat: number;
    lng: number;
    radiiKm: number[];
    locationLabel?: string;
  }) =>
    request<{ project: SpeciesScreening }>('/species', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateSpeciesScreening: (
    id: string,
    data: {
      name?: string;
      lat?: number;
      lng?: number;
      radiiKm?: number[];
      locationLabel?: string;
    }
  ) =>
    request<{ project: SpeciesScreening }>(`/species/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  downloadSpeciesReportPdf: async (
    id: string,
    opts?: {
      categories?: Array<'CR' | 'EN' | 'VU'>;
      sources?: boolean;
      legal?: boolean;
    }
  ) => {
    const token = getToken();
    const q = new URLSearchParams();
    if (opts?.categories?.length) q.set('categories', opts.categories.join(','));
    if (opts?.sources) q.set('sources', '1');
    if (opts?.legal) q.set('legal', '1');
    const qs = q.toString();
    const res = await fetch(
      `${getApiUrl()}/api/species/${id}/report/pdf${qs ? `?${qs}` : ''}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      let message = 'PDF download failed';
      try {
        const j = (await res.json()) as { error?: string };
        if (j.error) message = j.error;
      } catch {
        /* ignore */
      }
      throw new Error(message);
    }
    return res.blob();
  },
};

export interface TreeSpecies {
  slug: string;
  name: string;
  spacingM: number;
  maxTreesPerHa: number;
  recommendedTreesPerHa: number;
  rateTcPerHaYr: number;
  rateLow: number;
  rateHigh: number;
  climateZones: string[];
  notes: string;
}

export interface ReforestationProject {
  _id: string;
  name: string;
  description?: string;
  status: string;
  areaHa?: number;
  intent?: Record<string, unknown>;
  requirements?: Record<string, unknown>;
  actionPlan?: Record<string, unknown>;
  report?: {
    title: string;
    summary: string;
    bodyMarkdown: string;
    package?: Record<string, unknown>;
    generatedAt?: string;
  };
  reasoningRuns?: ReasoningRun[];
  errorMessage?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type SpeciesMediaRecord = {
  key: number;
  canonical: string;
  thumbUrl?: string;
  fullUrl?: string;
  license: string;
  credit?: string;
  source: 'wikimedia' | 'gbif';
  sourceUrl?: string;
  extract?: string;
};

export type SpeciesOccupancy = {
  speciesKey: number;
  canonical: string;
  cat: 'CR' | 'EN' | 'VU';
  cellSizeDeg: number;
  cellCount: number;
  cells: [number, number][];
};

export interface SpeciesScreening {
  _id: string;
  name: string;
  description?: string;
  status: string;
  radiiKm: number[];
  areaHa?: number;
  locationLabel?: string;
  datasetVersion?: string;
  center?: { type: string; coordinates: [number, number] };
  geometry?: { type: string; coordinates: unknown };
  result?: Record<string, unknown>;
  report?: {
    title: string;
    summary: string;
    bodyMarkdown: string;
    package?: Record<string, unknown>;
    generatedAt?: string;
  };
  reasoningRuns?: ReasoningRun[];
  errorMessage?: string;
  createdAt?: string;
  updatedAt?: string;
}
