'use client';

import { FormEvent, useState } from 'react';
import { api, ApiError, AuthUser, UserRole } from '@/lib/api';

const MEMBER_ROLES: Array<{ value: Exclude<UserRole, 'owner'>; label: string }> =
  [
    { value: 'admin', label: 'Admin' },
    { value: 'analyst', label: 'Analyst' },
    { value: 'viewer', label: 'Viewer' },
  ];

function userId(user: AuthUser): string {
  return user.id || (user as unknown as { _id?: string })._id || '';
}

export function ChangePasswordCard() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    if (password !== confirm) {
      setError('New passwords do not match');
      return;
    }
    setBusy(true);
    try {
      await api.changeMyPassword({ currentPassword, password });
      setMessage('Password updated');
      setCurrentPassword('');
      setPassword('');
      setConfirm('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
    >
      <div>
        <h2 className="font-semibold">Your password</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          At least 8 characters. This only changes the account you are signed in
          with.
        </p>
      </div>
      <input
        type="password"
        autoComplete="current-password"
        required
        placeholder="Current password"
        value={currentPassword}
        onChange={(e) => setCurrentPassword(e.target.value)}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
      />
      <input
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        placeholder="New password (min 8)"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
      />
      <input
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        placeholder="Confirm new password"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
      />
      {error && (
        <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
          {error}
        </p>
      )}
      {message && (
        <p className="text-sm text-brand-800 bg-brand-50 rounded-lg px-3 py-2">
          {message}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="px-3 py-2 rounded-lg bg-slate-800 text-white text-sm disabled:opacity-50"
      >
        {busy ? 'Saving…' : 'Update password'}
      </button>
    </form>
  );
}

export function UserManagement({
  currentUser,
  users,
  seatsRemaining,
  onChanged,
}: {
  currentUser: AuthUser;
  users: AuthUser[];
  seatsRemaining: number;
  onChanged: () => void;
}) {
  const [invite, setInvite] = useState({
    name: '',
    email: '',
    password: '',
    role: 'analyst',
  });
  const [inviteError, setInviteError] = useState('');
  const [inviteFields, setInviteFields] = useState<Record<string, string>>({});
  const [inviteBusy, setInviteBusy] = useState(false);
  const [rowError, setRowError] = useState('');
  const [rowMessage, setRowMessage] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [passwordFor, setPasswordFor] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');

  async function addUser(e: FormEvent) {
    e.preventDefault();
    setInviteError('');
    setInviteFields({});
    setInviteBusy(true);
    try {
      await api.addUser(invite);
      setInvite({ name: '', email: '', password: '', role: 'analyst' });
      setRowMessage('User added');
      onChanged();
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Failed to add user');
      if (err instanceof ApiError && err.fieldErrors) {
        setInviteFields(
          Object.fromEntries(
            Object.entries(err.fieldErrors).map(([key, msgs]) => [
              key,
              msgs[0] ?? '',
            ])
          )
        );
      }
    } finally {
      setInviteBusy(false);
    }
  }

  async function runRow(
    key: string,
    action: () => Promise<unknown>,
    success: string
  ) {
    setRowError('');
    setRowMessage('');
    setBusyKey(key);
    try {
      await action();
      setRowMessage(success);
      onChanged();
    } catch (err) {
      setRowError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <h2 className="font-semibold">Users</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {seatsRemaining} seat{seatsRemaining === 1 ? '' : 's'} remaining.
              Disabled accounts do not use a seat.
            </p>
          </div>
        </div>
        {rowError && (
          <p className="mb-3 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
            {rowError}
          </p>
        )}
        {rowMessage && (
          <p className="mb-3 text-sm text-brand-800 bg-brand-50 rounded-lg px-3 py-2">
            {rowMessage}
          </p>
        )}
        <ul className="divide-y divide-slate-100">
          {users.map((member) => {
            const id = userId(member);
            const self = id === currentUser.id;
            const isOwner = member.role === 'owner';
            const locked = isOwner || self;
            return (
              <li key={id} className="py-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2 justify-between">
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">
                      {member.name}
                      {self ? (
                        <span className="ml-1 text-xs font-normal text-slate-400">
                          (you)
                        </span>
                      ) : null}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {member.email}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {locked ? (
                      <span className="capitalize text-xs text-slate-500 px-2 py-1 rounded-md bg-slate-50">
                        {member.role}
                      </span>
                    ) : (
                      <select
                        value={member.role}
                        disabled={busyKey === `role:${id}`}
                        onChange={(e) =>
                          runRow(
                            `role:${id}`,
                            () => api.updateUser(id, { role: e.target.value }),
                            `${member.name} is now ${e.target.value}`
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                      >
                        {MEMBER_ROLES.map((role) => (
                          <option key={role.value} value={role.value}>
                            {role.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <span
                      className={`text-xs px-2 py-1 rounded-md ${
                        member.isActive === false
                          ? 'bg-amber-50 text-amber-800'
                          : 'bg-emerald-50 text-emerald-800'
                      }`}
                    >
                      {member.isActive === false ? 'Disabled' : 'Active'}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => {
                      setPasswordFor(passwordFor === id ? null : id);
                      setNewPassword('');
                    }}
                    className="text-xs px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Set password
                  </button>
                  {!locked && (
                    <>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          runRow(
                            `active:${id}`,
                            () =>
                              api.updateUser(id, {
                                isActive: member.isActive === false,
                              }),
                            member.isActive === false
                              ? `${member.name} reactivated`
                              : `${member.name} disabled`
                          )
                        }
                        className="text-xs px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {member.isActive === false ? 'Reactivate' : 'Disable'}
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => {
                          if (
                            !window.confirm(
                              `Remove ${member.name} (${member.email}) from the organization? They will not be able to sign in.`
                            )
                          ) {
                            return;
                          }
                          void runRow(
                            `del:${id}`,
                            () => api.removeUser(id),
                            `${member.name} removed`
                          );
                        }}
                        className="text-xs px-2 py-1 rounded-md border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        Remove
                      </button>
                    </>
                  )}
                </div>
                {passwordFor === id && (
                  <form
                    className="flex flex-wrap gap-2 items-center"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runRow(
                        `pwd:${id}`,
                        async () => {
                          await api.updateUser(id, { password: newPassword });
                          setPasswordFor(null);
                          setNewPassword('');
                        },
                        `Password updated for ${member.name}`
                      );
                    }}
                  >
                    <input
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      placeholder="New password (min 8)"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="flex-1 min-w-[12rem] rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                    <button
                      type="submit"
                      disabled={busyKey === `pwd:${id}`}
                      className="text-xs px-3 py-1.5 rounded-md bg-slate-800 text-white disabled:opacity-50"
                    >
                      Save
                    </button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <form
        onSubmit={addUser}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
      >
        <div>
          <h2 className="font-semibold">Add user</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            They can sign in immediately with the temporary password (min 8
            characters).
          </p>
        </div>
        <label className="block">
          <span className="text-xs font-medium text-slate-600">Name</span>
          <input
            required
            placeholder="Full name"
            value={invite.name}
            onChange={(e) => setInvite({ ...invite, name: e.target.value })}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          {inviteFields.name && (
            <p className="text-xs text-red-600 mt-1">{inviteFields.name}</p>
          )}
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-600">Email</span>
          <input
            required
            type="email"
            placeholder="nina.v@example.com"
            value={invite.email}
            onChange={(e) => setInvite({ ...invite, email: e.target.value })}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          {inviteFields.email && (
            <p className="text-xs text-red-600 mt-1">{inviteFields.email}</p>
          )}
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-600">
            Temporary password
          </span>
          <input
            required
            type="password"
            autoComplete="new-password"
            minLength={8}
            placeholder="At least 8 characters"
            value={invite.password}
            onChange={(e) => setInvite({ ...invite, password: e.target.value })}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          {inviteFields.password && (
            <p className="text-xs text-red-600 mt-1">{inviteFields.password}</p>
          )}
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-600">Role</span>
          <select
            value={invite.role}
            onChange={(e) => setInvite({ ...invite, role: e.target.value })}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            {MEMBER_ROLES.map((role) => (
              <option key={role.value} value={role.value}>
                {role.label}
              </option>
            ))}
          </select>
        </label>
        {inviteError && (
          <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
            {inviteError}
          </p>
        )}
        <button
          type="submit"
          disabled={inviteBusy || seatsRemaining <= 0}
          className="px-3 py-2 rounded-lg bg-brand-600 text-white text-sm disabled:opacity-50"
        >
          {inviteBusy
            ? 'Adding…'
            : seatsRemaining <= 0
              ? 'No seats remaining'
              : 'Add to organization'}
        </button>
      </form>
    </div>
  );
}
