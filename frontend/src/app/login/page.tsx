'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('admin@acme.demo');
  const [password, setPassword] = useState('demo1234');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(email, password);
      router.push('/hub');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-md card p-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-ink/50 mb-2">
          Carbon Capture
        </p>
        <h1 className="text-3xl font-semibold text-ink mb-1">Sign in</h1>
        <p className="text-sm text-ink/60 mb-6">
          Demo: <code className="text-xs bg-butter border border-line px-1 rounded">admin@acme.demo</code> /{' '}
          <code className="text-xs bg-butter border border-line px-1 rounded">demo1234</code>
        </p>
        <form onSubmit={onSubmit} className="space-y-4">
          <label className="block">
            <span className="text-sm font-semibold text-ink">Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="field mt-1"
            />
          </label>
          <label className="block">
            <span className="text-sm font-semibold text-ink">Password</span>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="field mt-1"
            />
          </label>
          {error && <p className="alert-error">{error}</p>}
          <button type="submit" disabled={busy} className="btn-primary w-full py-2.5">
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-ink/60">
          New org?{' '}
          <Link href="/register" className="text-ink font-semibold underline underline-offset-2">
            Register
          </Link>
        </p>
      </div>
    </div>
  );
}
