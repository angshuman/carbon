'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  api,
  AuthUser,
  Organization,
  clearTokens,
  setTokens,
} from './api';

interface AuthState {
  user: AuthUser | null;
  organization: Organization | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: {
    email: string;
    password: string;
    name: string;
    organizationName: string;
  }) => Promise<void>;
  logout: () => void;
  refreshMe: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    try {
      const data = await api.me();
      setUser(data.user);
      setOrganization(data.organization);
      localStorage.setItem('user', JSON.stringify(data.user));
      localStorage.setItem('organization', JSON.stringify(data.organization));
    } catch {
      clearTokens();
      setUser(null);
      setOrganization(null);
    }
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('accessToken');
    if (!token) {
      setLoading(false);
      return;
    }
    const cachedUser = localStorage.getItem('user');
    const cachedOrg = localStorage.getItem('organization');
    if (cachedUser) setUser(JSON.parse(cachedUser));
    if (cachedOrg) setOrganization(JSON.parse(cachedOrg));
    refreshMe().finally(() => setLoading(false));
  }, [refreshMe]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await api.login(email, password);
    setTokens(data.accessToken, data.refreshToken);
    setUser(data.user);
    setOrganization(data.organization);
    localStorage.setItem('user', JSON.stringify(data.user));
    localStorage.setItem('organization', JSON.stringify(data.organization));
  }, []);

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      name: string;
      organizationName: string;
    }) => {
      const data = await api.register(payload);
      setTokens(data.accessToken, data.refreshToken);
      setUser(data.user);
      setOrganization(data.organization);
      localStorage.setItem('user', JSON.stringify(data.user));
      localStorage.setItem('organization', JSON.stringify(data.organization));
    },
    []
  );

  const logout = useCallback(() => {
    clearTokens();
    setUser(null);
    setOrganization(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      organization,
      loading,
      login,
      register,
      logout,
      refreshMe,
    }),
    [user, organization, loading, login, register, logout, refreshMe]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
