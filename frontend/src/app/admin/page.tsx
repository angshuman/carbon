'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/lib/auth';
import { api, AdminOrgRow } from '@/lib/api';

export default function PlatformAdminPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [orgs, setOrgs] = useState<AdminOrgRow[]>([]);
  const [stats, setStats] = useState<{
    organizations: number;
    users: number;
    reports: number;
    freeUsageOrgs: number;
  } | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Record<string, Partial<AdminOrgRow>>>({});
  const [partnerEmail, setPartnerEmail] = useState('');
  const [partnerBusy, setPartnerBusy] = useState(false);
  const [health, setHealth] = useState<Record<string, string>>({});

  async function load(search = q) {
    setError('');
    try {
      const [s, list] = await Promise.all([
        api.adminStats(),
        api.adminListOrgs(search || undefined),
      ]);
      setStats(s);
      setOrgs(list.organizations);
      try {
        const h = await api.health();
        setHealth(h.services);
      } catch {
        setHealth({});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load admin data');
    }
  }

  useEffect(() => {
    if (!loading && user && !user.isPlatformAdmin) {
      router.replace('/hub');
      return;
    }
    if (user?.isPlatformAdmin) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, loading]);

  function field(id: string, key: string, fallback: unknown) {
    const e = edit[id];
    if (e && key in e) return (e as Record<string, unknown>)[key];
    return fallback;
  }

  async function grantByEmail(e: FormEvent) {
    e.preventDefault();
    setPartnerBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await api.adminGrantFreeByEmail({
        email: partnerEmail.trim(),
        freeUsage: true,
        adminNotes: `Partner free access for ${partnerEmail.trim()}`,
      });
      setMessage(res.message);
      setPartnerEmail('');
      setQ(res.user.email);
      await load(res.user.email);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not grant free access. User must exist (register first).'
      );
    } finally {
      setPartnerBusy(false);
    }
  }

  async function save(org: AdminOrgRow) {
    setBusyId(org.id);
    setError('');
    setMessage('');
    const e = edit[org.id] || {};
    try {
      await api.adminUpdateOrg(org.id, {
        freeUsage:
          e.freeUsage !== undefined ? Boolean(e.freeUsage) : org.freeUsage,
        maxSeats:
          e.maxSeats !== undefined ? Number(e.maxSeats) : org.maxSeats,
        adminNotes:
          e.adminNotes !== undefined ? String(e.adminNotes) : org.adminNotes,
        licenseStatus:
          e.licenseStatus !== undefined
            ? String(e.licenseStatus)
            : undefined,
        licenseTier:
          e.licenseTier !== undefined ? String(e.licenseTier) : undefined,
        features: {
          maxRegions:
            e.features && 'maxRegions' in (e.features as object)
              ? Number((e.features as { maxRegions?: number }).maxRegions)
              : org.features?.maxRegions,
          maxReports:
            e.features && 'maxReports' in (e.features as object)
              ? Number((e.features as { maxReports?: number }).maxReports)
              : org.features?.maxReports,
        },
      });
      setMessage(`Updated ${org.name}`);
      setEdit((prev) => {
        const next = { ...prev };
        delete next[org.id];
        return next;
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusyId(null);
    }
  }

  function patch(
    id: string,
    patch: Partial<AdminOrgRow> & { features?: object }
  ) {
    setEdit((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch },
    }));
  }

  if (loading) {
    return (
      <AppShell>
        <p className="text-slate-500">Loading…</p>
      </AppShell>
    );
  }

  if (!user?.isPlatformAdmin) {
    return (
      <AppShell>
        <p className="text-red-600">Platform admin access required.</p>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold">Platform admin</h1>
          <p className="text-sm text-slate-500 max-w-2xl">
            Free access is granted to a <strong>partner&apos;s organization</strong>
            , not by adding them to your org. They register their own account;
            you enable free usage on their company below (or by email).
          </p>
        </div>
        <Link href="/hub" className="text-sm text-brand-700">
          ← Products
        </Link>
      </div>

      {message && (
        <p className="mb-3 text-sm text-emerald-800 bg-emerald-50 rounded-lg px-3 py-2">
          {message}
        </p>
      )}
      {error && (
        <p className="mb-3 alert-error">
          {error}
        </p>
      )}

      <section className="card p-5 mb-6">
        <h2 className="font-semibold mb-3">Integrations</h2>
        <ul className="space-y-2 text-sm">
          <li className="flex justify-between">
            <span>Google Earth Engine</span>
            <span
              className={
                health.gee === 'live' || health.gee === 'configured'
                  ? 'text-brand-700'
                  : 'text-amber-600'
              }
            >
              {health.gee || '…'}
            </span>
          </li>
          <li className="flex justify-between">
            <span>OpenAI</span>
            <span
              className={
                health.openai === 'configured'
                  ? 'text-brand-700'
                  : 'text-amber-600'
              }
            >
              {health.openai || '…'}
            </span>
          </li>
          <li className="flex justify-between">
            <span>Stripe</span>
            <span
              className={
                health.stripe === 'configured'
                  ? 'text-brand-700'
                  : 'text-slate-400'
              }
            >
              {health.stripe || '…'}
            </span>
          </li>
        </ul>
      </section>

      {/* Grant by email */}
      <section className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50/40 p-5">
        <h2 className="font-semibold text-emerald-950">
          Grant partner free access by email
        </h2>
        <ol className="text-xs text-slate-600 mt-2 list-decimal pl-4 space-y-1">
          <li>
            Partner signs up at <strong>Register</strong> (creates their own
            organization).
          </li>
          <li>Enter their login email here and grant free access.</li>
          <li>
            You do <em>not</em> invite them into Acme / your org.
          </li>
        </ol>
        <form
          onSubmit={grantByEmail}
          className="mt-4 flex flex-wrap gap-2 items-end"
        >
          <label className="text-sm flex-1 min-w-[16rem]">
            Partner user email
            <input
              type="email"
              required
              value={partnerEmail}
              onChange={(e) => setPartnerEmail(e.target.value)}
              placeholder="partner@company.com"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            />
          </label>
          <button
            type="submit"
            disabled={partnerBusy}
            className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-sm font-medium disabled:opacity-50"
          >
            {partnerBusy ? 'Granting…' : 'Enable free access'}
          </button>
        </form>
      </section>

      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          {[
            ['Organizations', stats.organizations],
            ['Users', stats.users],
            ['Reports', stats.reports],
            ['Free-usage orgs', stats.freeUsageOrgs],
          ].map(([label, val]) => (
            <div
              key={String(label)}
              className="card p-4"
            >
              <div className="text-xs text-slate-500">{label}</div>
              <div className="text-2xl font-semibold">{val}</div>
            </div>
          ))}
        </div>
      )}

      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void load(q);
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search org name, slug, or user email…"
          className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm"
        >
          Search
        </button>
      </form>

      <div className="space-y-4">
        {orgs.map((org) => {
          const free = Boolean(field(org.id, 'freeUsage', org.freeUsage));
          const maxSeats = Number(field(org.id, 'maxSeats', org.maxSeats));
          const featEdit = edit[org.id]?.features as
            | { maxRegions?: number; maxReports?: number }
            | undefined;
          const maxReports = Number(
            featEdit?.maxReports ?? org.features?.maxReports ?? 0
          );
          const maxRegions = Number(
            featEdit?.maxRegions ?? org.features?.maxRegions ?? 0
          );
          const notes = String(
            field(org.id, 'adminNotes', org.adminNotes || '')
          );

          return (
            <div
              key={org.id}
              className="card p-4 space-y-3"
            >
              <div className="flex flex-wrap justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{org.name}</div>
                  <div className="text-xs text-slate-500">
                    {org.slug} ·{' '}
                    <span className="capitalize">{org.licenseStatus}</span> /{' '}
                    <span className="capitalize">{org.licenseTier}</span>
                    {free ? (
                      <span className="ml-2 text-emerald-700 font-medium">
                        FREE ACCESS
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-slate-600 mt-1">
                    <span className="text-slate-400">Users: </span>
                    {(org.owners || [])
                      .map((o) => `${o.email} (${o.role})`)
                      .join(', ') ||
                      org.memberEmails?.join(', ') ||
                      org.contactEmail ||
                      '—'}
                  </div>
                </div>
                <div className="text-xs text-slate-500 text-right">
                  seats {org.usage.seats}/{org.maxSeats} · regions{' '}
                  {org.usage.regions}/{org.features?.maxRegions ?? '—'} ·
                  reports {org.usage.reports}/{org.features?.maxReports ?? '—'}
                  <div className="text-[10px] text-slate-400">
                    ground {org.usage.reportsGround} · reforest{' '}
                    {org.usage.reportsReforestation}
                  </div>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                <label className="flex items-center gap-2 border border-emerald-100 bg-emerald-50/50 rounded-lg px-3 py-2 sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={free}
                    onChange={(e) =>
                      patch(org.id, { freeUsage: e.target.checked })
                    }
                  />
                  <span>
                    <span className="font-medium text-emerald-900">
                      Partner free access
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      Applies to this whole organization (all their users). No
                      Stripe. Toggle off to restore normal billing gates.
                    </span>
                  </span>
                </label>
                <label className="text-xs">
                  Max seats
                  <input
                    type="number"
                    min={1}
                    value={maxSeats}
                    onChange={(e) =>
                      patch(org.id, {
                        maxSeats: parseInt(e.target.value, 10),
                      })
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5"
                  />
                </label>
                <label className="text-xs">
                  Max regions
                  <input
                    type="number"
                    min={0}
                    value={maxRegions}
                    onChange={(e) =>
                      patch(org.id, {
                        features: {
                          ...(org.features || {}),
                          ...(edit[org.id]?.features as object),
                          maxRegions: parseInt(e.target.value, 10),
                        },
                      } as Partial<AdminOrgRow>)
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5"
                  />
                </label>
                <label className="text-xs">
                  Max reports (all types)
                  <input
                    type="number"
                    min={0}
                    value={maxReports}
                    onChange={(e) =>
                      patch(org.id, {
                        features: {
                          ...(org.features || {}),
                          ...(edit[org.id]?.features as object),
                          maxReports: parseInt(e.target.value, 10),
                        },
                      } as Partial<AdminOrgRow>)
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5"
                  />
                </label>
              </div>

              <label className="block text-xs">
                Admin notes
                <input
                  value={notes}
                  onChange={(e) =>
                    patch(org.id, { adminNotes: e.target.value })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
                  placeholder="e.g. design partner — free pilot Q3"
                />
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyId === org.id || !edit[org.id]}
                  onClick={() => save(org)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm disabled:opacity-40"
                >
                  {busyId === org.id ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </AppShell>
  );
}
