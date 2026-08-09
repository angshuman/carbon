'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { useEffect } from 'react';

const groundNav = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/regions', label: 'Regions' },
  { href: '/calculations', label: 'Calculations' },
  { href: '/reports', label: 'Reports' },
];

const reforestNav = [
  { href: '/reforestation', label: 'Projects' },
  { href: '/reforestation/new', label: 'New project' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, organization, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const isReforest = pathname.startsWith('/reforestation');
  const nav = isReforest ? reforestNav : groundNav;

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

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-slate-200 bg-white sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <Link href="/hub" className="font-semibold text-brand-700 tracking-tight">
              Carbon Capture
            </Link>
            <Link
              href="/hub"
              className={`hidden sm:inline text-xs px-2 py-1 rounded-md ${
                pathname.startsWith('/hub')
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Products
            </Link>
            <nav className="hidden md:flex items-center gap-1">
              {nav.map((item) => {
                const active =
                  item.href === '/reforestation'
                    ? pathname === '/reforestation' ||
                      (pathname.startsWith('/reforestation/') &&
                        !pathname.startsWith('/reforestation/new'))
                    : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${
                      active
                        ? isReforest
                          ? 'bg-emerald-50 text-emerald-900'
                          : 'bg-brand-50 text-brand-800'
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
      </header>
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6">{children}</main>
    </div>
  );
}
