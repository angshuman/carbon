const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export type UserRole = 'owner' | 'admin' | 'analyst' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  organizationId: string;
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
    geeAnalysis: boolean;
    aiReports: boolean;
    exportPdf: boolean;
    multiLandTypes: boolean;
  };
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
  status: string;
  parameters: {
    projectionYears: number;
    useGee: boolean;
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
      annualSequestrationTco2e: number;
      notes?: string;
    }>;
    method: string;
    caveats: string[];
    remoteSensingSummary?: Record<string, unknown>;
  };
  createdAt?: string;
}

export interface Report {
  _id: string;
  title: string;
  status: string;
  summary: string;
  bodyMarkdown: string;
  aiInsights?: string;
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

  const res = await fetch(`${API_URL}/api${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = res.statusText;
    try {
      const body = await res.json();
      message = body.error || message;
    } catch {
      /* ignore */
    }
    throw new Error(message);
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
    request('/organizations/current/users', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateLicense: (data: Record<string, unknown>) =>
    request('/organizations/current/license', {
      method: 'PATCH',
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
    useGee?: boolean;
    includeMethaneNote?: boolean;
  }) =>
    request<{ calculation: Calculation }>('/calculations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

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
    const res = await fetch(`${API_URL}/api/reports/${id}/pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('PDF download failed');
    return res.blob();
  },
};
