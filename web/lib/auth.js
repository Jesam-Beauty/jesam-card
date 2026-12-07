'use client';
import { createContext, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { onIdTokenChanged } from 'firebase/auth';
import { auth } from './firebase';

const Ctx = createContext({ loading: true, user: null, role: null });

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, user: null, role: null });
  useEffect(() => onIdTokenChanged(auth, async (u) => {
    if (!u) return setState({ loading: false, user: null, role: null });
    const t = await u.getIdTokenResult();
    setState({ loading: false, user: u, role: t.claims.role || 'customer' });
  }), []);
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

export function homeFor(role) {
  if (role === 'front_desk') return '/till/';
  if (role === 'manager' || role === 'owner') return '/manage/';
  return '/wallet/';
}

/** Shows children only to the listed roles; everyone else is sent to their own area. */
export function Guard({ roles, children }) {
  const { loading, user, role } = useAuth();
  const router = useRouter();
  const allowed = user && roles.includes(role);
  useEffect(() => {
    if (loading) return;
    if (!user) router.replace(roles.includes('customer') ? '/login/' : '/staff/login/');
    else if (!roles.includes(role)) router.replace(homeFor(role));
  }, [loading, user, role, roles, router]);
  if (!allowed) return <div className="center"><p className="hint">Loading…</p></div>;
  return children;
}
