'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/lib/auth';
import { api, AuthUser, BillingPlan, Organization } from '@/lib/api';

export default function OrgPage() {
  const { user, organization, refreshMe } = useAuth();
  const [org, setOrg] = useState<Organization | null>(organization);
  const [seatCount, setSeatCount] = useState(0);
  const [seatsRemaining, setSeatsRemaining] = useState(0);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [stripeConfigured, setStripeConfigured] = useState(false);
  const [trialDays, setTrialDays] = useState(0);
  const [hasSubscription, setHasSubscription] = useState(false);
  const [billingBusy, setBillingBusy] = useState<string | null>(null);
  const [invite, setInvite] = useState({
    name: '',
    email: '',
    password: '',
    role: 'analyst',
  });
  const [licenseKey, setLicenseKey] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function load() {
    try {
      const data = await api.getOrg();
      setOrg(data.organization);
      setSeatCount(data.seatCount);
      setSeatsRemaining(data.seatsRemaining);
      if (user?.role === 'owner' || user?.role === 'admin') {
        const u = await api.listUsers();
        setUsers(u.users as AuthUser[]);
      }
      try {
        const plansRes = await api.getBillingPlans();
        setPlans(plansRes.plans);
        setStripeConfigured(plansRes.configured);
        setTrialDays(plansRes.trialDays);
        const status = await api.getBillingStatus();
        setHasSubscription(status.billing.hasActiveSubscription);
      } catch {
        setStripeConfigured(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load org');
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const billing = new URLSearchParams(window.location.search).get('billing');
    if (billing === 'success') {
      setMessage(
        'Payment received (or trial started). License updates when Stripe webhook fires — refresh in a few seconds if status is unchanged.'
      );
      void refreshMe().then(() => load());
    } else if (billing === 'cancel') {
      setMessage('Checkout cancelled — no charge was made.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function addUser(e: FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await api.addUser(invite);
      setMessage('User added');
      setInvite({ name: '', email: '', password: '', role: 'analyst' });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function activateLicense(e: FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const expires = new Date();
      expires.setFullYear(expires.getFullYear() + 1);
      await api.updateLicense({
        licenseKey,
        licenseStatus: 'active',
        licenseTier: 'professional',
        maxSeats: 25,
        licenseExpiresAt: expires.toISOString(),
        features: {
          maxRegions: 100,
          maxReports: 200,
          geeAnalysis: true,
          aiReports: true,
          exportPdf: true,
          multiLandTypes: true,
        },
      });
      setMessage('Manual license updated (offline / enterprise key path)');
      await refreshMe();
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function startCheckout(tier: string) {
    setBillingBusy(tier);
    setError('');
    setMessage('');
    try {
      const { url } = await api.createCheckout(tier);
      if (!url) throw new Error('No checkout URL returned');
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed');
      setBillingBusy(null);
    }
  }

  async function openPortal() {
    setBillingBusy('portal');
    setError('');
    try {
      const { url } = await api.createBillingPortal();
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Portal failed');
      setBillingBusy(null);
    }
  }

  const canBill = user?.role === 'owner' || user?.role === 'admin';

  return (
    <AppShell>
      <h1 className="text-2xl font-bold mb-1">Organization</h1>
      <p className="text-sm text-slate-500 mb-6">
        License, billing, seats, and user management.
      </p>

      {message && (
        <p className="mb-4 text-sm text-brand-800 bg-brand-50 rounded-lg px-3 py-2">
          {message}
        </p>
      )}
      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      {/* Billing plans */}
      {canBill && (
        <section className="mb-8 rounded-xl border border-emerald-200 bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h2 className="font-semibold text-lg">Subscription</h2>
              <p className="text-sm text-slate-500">
                {stripeConfigured
                  ? trialDays > 0
                    ? `Stripe Billing — ${trialDays}-day trial on new subscriptions.`
                    : 'Stripe Billing — subscribe or manage your plan.'
                  : 'Stripe is not configured on the API (set STRIPE_SECRET_KEY + price IDs). Manual license key still works below.'}
              </p>
            </div>
            {stripeConfigured && hasSubscription && (
              <button
                type="button"
                disabled={billingBusy === 'portal'}
                onClick={openPortal}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
              >
                {billingBusy === 'portal' ? 'Opening…' : 'Manage billing'}
              </button>
            )}
          </div>

          {stripeConfigured && (
            <div className="grid md:grid-cols-3 gap-4">
              {plans.map((p) => {
                const current = org?.licenseTier === p.tier;
                return (
                  <div
                    key={p.tier}
                    className={`rounded-xl border p-4 flex flex-col ${
                      current
                        ? 'border-emerald-500 bg-emerald-50/40'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="text-xs uppercase tracking-wide text-slate-500">
                      {p.tier}
                      {current ? ' · current' : ''}
                    </div>
                    <div className="font-semibold text-lg mt-0.5">{p.name}</div>
                    <p className="text-xs text-slate-600 mt-1 flex-1">
                      {p.description}
                    </p>
                    <ul className="text-xs text-slate-500 mt-3 space-y-0.5">
                      <li>{p.maxSeats} seats</li>
                      <li>{p.features?.maxRegions} regions</li>
                      <li>
                        {p.features?.maxReports} reports (ground + reforestation)
                      </li>
                      <li>
                        {p.features?.maxAoiAreaHa?.toLocaleString() ?? '—'} ha max
                        AOI
                      </li>
                      <li>PDF export included</li>
                    </ul>
                    <button
                      type="button"
                      disabled={
                        !p.configured ||
                        billingBusy === p.tier ||
                        (current && hasSubscription)
                      }
                      onClick={() => startCheckout(p.tier)}
                      className="mt-4 w-full px-3 py-2 rounded-lg bg-emerald-700 text-white text-sm font-medium disabled:opacity-40"
                    >
                      {!p.configured
                        ? 'Price not configured'
                        : current && hasSubscription
                          ? 'Current plan'
                          : billingBusy === p.tier
                            ? 'Redirecting…'
                            : hasSubscription
                              ? 'Switch plan'
                              : 'Subscribe'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {stripeConfigured && hasSubscription && (
            <p className="text-xs text-slate-500 mt-3">
              To change payment method, cancel, or download invoices, use{' '}
              <strong>Manage billing</strong> (Stripe Customer Portal).
            </p>
          )}
        </section>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2 text-sm">
          <h2 className="font-semibold text-base mb-2">License</h2>
          <div className="flex justify-between">
            <span className="text-slate-500">Name</span>
            <span>{org?.name}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Status</span>
            <span className="capitalize">{org?.licenseStatus}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Tier</span>
            <span className="capitalize">{org?.licenseTier}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Seats</span>
            <span>
              {seatCount} used /{' '}
              {(org as Organization & { maxSeats?: number })?.maxSeats ?? '—'} (
              {seatsRemaining} remaining)
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Period end</span>
            <span>
              {org?.licenseExpiresAt
                ? new Date(org.licenseExpiresAt).toLocaleDateString()
                : '—'}
            </span>
          </div>
          {org?.stripeSubscriptionId && (
            <div className="flex justify-between text-xs">
              <span className="text-slate-500">Stripe sub</span>
              <span className="font-mono truncate max-w-[12rem]">
                {org.stripeSubscriptionId}
              </span>
            </div>
          )}
          {org?.features && (
            <div className="pt-3 border-t border-slate-100 mt-3">
              <div className="text-slate-500 mb-1">Features</div>
              <ul className="grid grid-cols-2 gap-1 text-xs">
                {Object.entries(org.features).map(([k, v]) => (
                  <li key={k}>
                    {k}: <strong>{String(v)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {canBill && (
            <form
              onSubmit={activateLicense}
              className="pt-4 border-t border-slate-100 mt-4 space-y-2"
            >
              <p className="text-xs text-slate-500">
                Manual license key (enterprise / offline). Prefer Stripe
                subscribe above when configured.
              </p>
              <input
                value={licenseKey}
                onChange={(e) => setLicenseKey(e.target.value)}
                placeholder="License key"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-lg bg-slate-800 text-white text-sm"
              >
                Activate manual license
              </button>
            </form>
          )}
        </div>

        {canBill && (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold mb-3">Users</h2>
              <ul className="divide-y divide-slate-100 text-sm">
                {users.map((u) => (
                  <li
                    key={u.id || (u as unknown as { _id: string })._id}
                    className="py-2 flex justify-between"
                  >
                    <span>
                      {u.name}{' '}
                      <span className="text-slate-400">({u.email})</span>
                    </span>
                    <span className="capitalize text-slate-500">{u.role}</span>
                  </li>
                ))}
              </ul>
            </div>

            <form
              onSubmit={addUser}
              className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
            >
              <h2 className="font-semibold">Add user</h2>
              <input
                required
                placeholder="Name"
                value={invite.name}
                onChange={(e) => setInvite({ ...invite, name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="email"
                placeholder="Email"
                value={invite.email}
                onChange={(e) =>
                  setInvite({ ...invite, email: e.target.value })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="password"
                placeholder="Temp password"
                value={invite.password}
                onChange={(e) =>
                  setInvite({ ...invite, password: e.target.value })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={invite.role}
                onChange={(e) => setInvite({ ...invite, role: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="admin">Admin</option>
                <option value="analyst">Analyst</option>
                <option value="viewer">Viewer</option>
              </select>
              <button
                type="submit"
                className="px-3 py-2 rounded-lg bg-brand-600 text-white text-sm"
              >
                Add to organization
              </button>
            </form>
          </div>
        )}
      </div>
    </AppShell>
  );
}
