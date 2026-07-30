'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/lib/auth';
import { api, AuthUser, Organization } from '@/lib/api';

export default function OrgPage() {
  const { user, organization, refreshMe } = useAuth();
  const [org, setOrg] = useState<Organization | null>(organization);
  const [seatCount, setSeatCount] = useState(0);
  const [seatsRemaining, setSeatsRemaining] = useState(0);
  const [users, setUsers] = useState<AuthUser[]>([]);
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load org');
    }
  }

  useEffect(() => {
    load();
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
      setMessage('License updated (demo activation path for licensed orgs)');
      await refreshMe();
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  return (
    <AppShell>
      <h1 className="text-2xl font-bold mb-1">Organization</h1>
      <p className="text-sm text-slate-500 mb-6">
        Licensed multi-tenant org settings, seats, and user management.
      </p>

      {message && (
        <p className="mb-4 text-sm text-brand-800 bg-brand-50 rounded-lg px-3 py-2">
          {message}
        </p>
      )}
      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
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
              {seatCount} used / {(org as Organization & { maxSeats?: number })?.maxSeats ?? '—'} (
              {seatsRemaining} remaining)
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Expires</span>
            <span>
              {org?.licenseExpiresAt
                ? new Date(org.licenseExpiresAt).toLocaleDateString()
                : '—'}
            </span>
          </div>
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

          {(user?.role === 'owner' || user?.role === 'admin') && (
            <form onSubmit={activateLicense} className="pt-4 border-t border-slate-100 mt-4 space-y-2">
              <p className="text-xs text-slate-500">
                Provision for licensed org rollout — paste a key to activate (demo path; replace with
                billing webhook later).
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
                Activate / upgrade license
              </button>
            </form>
          )}
        </div>

        {(user?.role === 'owner' || user?.role === 'admin') && (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold mb-3">Users</h2>
              <ul className="divide-y divide-slate-100 text-sm">
                {users.map((u) => (
                  <li key={u.id || (u as unknown as { _id: string })._id} className="py-2 flex justify-between">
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
                onChange={(e) => setInvite({ ...invite, email: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="password"
                placeholder="Temp password"
                value={invite.password}
                onChange={(e) => setInvite({ ...invite, password: e.target.value })}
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
