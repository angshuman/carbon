'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { useEffect } from 'react';
import { PRODUCTS } from '@/lib/products';

/**
 * Primary nav lists are product-agnostic: each tab aggregates every type
 * registered in PRODUCTS. Type-specific create/detail routes stay separate.
 */
const mainNav = [
  {
    href: '/dashboard',
    label: 'Dashboard',
    match: (path: string) =>
      path === '/dashboard' || path === '/hub' || path === '/',
  },
  {
    href: '/regions',
    label: 'Sites',
    // Sites list + ground region detail + reforestation project list/detail
    match: (path: string) =>
      path.startsWith('/regions') ||
      path.startsWith('/reforestation') ||
      path.startsWith('/species'),
  },
  {
    href: '/calculations',
    label: 'Analyses',
    match: (path: string) => path.startsWith('/calculations'),
  },
  {
    href: '/reports',
    label: 'Reports',
    match: (path: string) => path.startsWith('/reports'),
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, organization, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [loading, user, router]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500">
        Loading…
      </div>
    );
  }

  if (!user) return null;

  // Prefer the most specific nav match (Reports/Analyses before Sites for shared prefixes)
  const activeHref =
    [...mainNav]
      .reverse()
      .find((item) => item.match(pathname))?.href ?? null;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-slate-200 bg-white sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <Link
              href="/dashboard"
              className="font-semibold text-brand-700 tracking-tight"
            >
              Carbon Capture
            </Link>
            <nav className="hidden md:flex items-center gap-1">
              {mainNav.map((item) => {
                const active = activeHref === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${
                      active
                        ? 'bg-brand-50 text-brand-800'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <Link
                href="/org"
                className={`px-3 py-1.5 rounded-md text-sm font-medium ${
                  pathname.startsWith('/org')
                    ? 'bg-brand-50 text-brand-800'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Organization
              </Link>
              {user.isPlatformAdmin && (
                <Link
                  href="/admin"
                  className={`px-3 py-1.5 rounded-md text-sm font-medium ${
                    pathname.startsWith('/admin')
                      ? 'bg-amber-50 text-amber-900'
                      : 'text-amber-800/80 hover:bg-amber-50'
                  }`}
                >
                  Admin
                </Link>
              )}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <div className="text-right hidden sm:block">
              <div className="font-medium text-slate-800">{user.name}</div>
              <div className="text-xs text-slate-500">
                {organization?.name}
                {organization?.licenseTier ? (
                  <span className="ml-1 rounded bg-brand-100 text-brand-800 px-1.5 py-0.5 capitalize">
                    {organization.licenseTier}
                  </span>
                ) : null}
              </div>
            </div>
            <button
              onClick={() => {
                logout();
                router.push('/login');
              }}
              className="text-slate-600 hover:text-slate-900 px-2 py-1 rounded border border-slate-200"
            >
              Log out
            </button>
          </div>
        </div>
        {/* Product type chips — discoverable entry points for every registered product */}
        <div className="max-w-7xl mx-auto px-4 pb-2 flex flex-wrap gap-1.5">
          {PRODUCTS.map((p) => (
            <Link
              key={p.id}
              href={p.createHref}
              className={`text-[11px] px-2 py-0.5 rounded-full border ${p.badgeClass} hover:opacity-90`}
              title={p.description}
            >
              + {p.createLabel}
            </Link>
          ))}
        </div>
      </header>
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6">{children}</main>
    </div>
  );
}
