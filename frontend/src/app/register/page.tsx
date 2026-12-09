'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';

export default function RegisterPage() {
  const { register } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    organizationName: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await register(form);
      router.push('/hub');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-md card p-8">
        <h1 className="text-3xl font-semibold text-ink mb-1">Create organization</h1>
        <p className="text-sm text-ink/60 mb-6">
          Starts a 30-day trial with 5 seats. Upgrade license later from Organization settings.
        </p>
        <form onSubmit={onSubmit} className="space-y-4">
          {(
            [
              ['organizationName', 'Organization name', 'text'],
              ['name', 'Your name', 'text'],
              ['email', 'Work email', 'email'],
              ['password', 'Password (min 8)', 'password'],
            ] as const
          ).map(([key, label, type]) => (
            <label key={key} className="block">
              <span className="text-sm font-semibold text-ink">{label}</span>
              <input
                type={type}
                required
                value={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                className="field mt-1"
              />
            </label>
          ))}
          {error && <p className="alert-error">{error}</p>}
          <button type="submit" disabled={busy} className="btn-primary w-full py-2.5">
            {busy ? 'Creating…' : 'Create account'}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-ink/60">
          Already have an account?{' '}
          <Link href="/login" className="text-ink font-semibold underline underline-offset-2">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
