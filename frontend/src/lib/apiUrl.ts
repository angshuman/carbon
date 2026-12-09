const DEFAULT_API_URL = 'http://localhost:8000';

declare global {
  interface Window {
    __ENV?: { apiUrl?: string };
  }
}

/** API origin (no /api suffix). Prefer runtime injection from layout on the client. */
export function getApiUrl(): string {
  if (typeof window !== 'undefined') {
    const injected = window.__ENV?.apiUrl;
    if (injected) return injected.replace(/\/$/, '');
  }
  const fromEnv =
    process.env.NEXT_PUBLIC_API_URL ?? process.env.API_URL ?? DEFAULT_API_URL;
  return fromEnv.replace(/\/$/, '');
}