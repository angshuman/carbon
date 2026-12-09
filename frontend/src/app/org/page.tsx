'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/lib/auth';
import { api, AuthUser, Organization } from '@/lib/api';
import {
  ChangePasswordCard,
  UserManagement,
} from '@/components/UserManagement';

export default function OrgPage() {
  const { user, organization, refreshMe } = useAuth();
  const [org, setOrg] = useState<Organization | null>(organization);
  const [seatCount, setSeatCount] = useState(0);
  const [seatsRemaining, setSeatsRemaining] = useState(0);
  const [users, setUsers] = useState<AuthUser[]>([]);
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

  const canManage = user?.role === 'owner' || user?.role === 'admin';

  return (
    <AppShell>
      <h1 className="text-2xl font-bold mb-1">Organization</h1>
      <p className="text-sm text-slate-500 mb-6">
        License, seats, and user management.
      </p>

      {message && (
        <p className="mb-4 text-sm text-brand-800 bg-brand-50 rounded-lg px-3 py-2">
          {message}
        </p>
      )}
      {error && <p className="mb-4 alert-error">{error}</p>}

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="card p-5 space-y-2 text-sm">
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

          {canManage && (
            <form
              onSubmit={activateLicense}
              className="pt-4 border-t border-slate-100 mt-4 space-y-2"
            >
              <p className="text-xs text-slate-500">
                Manual license key (enterprise / offline).
              </p>
              <input
                value={licenseKey}
                onChange={(e) => setLicenseKey(e.target.value)}
                placeholder="License key"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button type="submit" className="btn-primary text-sm">
                Activate manual license
              </button>
            </form>
          )}
        </div>

        <div className="space-y-6">
          {canManage && user && (
            <UserManagement
              currentUser={user}
              users={users}
              seatsRemaining={seatsRemaining}
              onChanged={() => {
                setError('');
                void load();
              }}
            />
          )}
          <ChangePasswordCard />
        </div>
      </div>
    </AppShell>
  );
}
