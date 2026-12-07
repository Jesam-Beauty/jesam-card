'use client';
import { createContext, useContext, useEffect, useState } from 'react';
import { onIdTokenChanged, signOut } from 'firebase/auth';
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

// Moves between signed-in and signed-out areas use a full page load, not the in-app router.
// Sign-in state changes fire several redirects at once (the page's own guard and the button
// that was tapped); racing them through the in-app router could show raw page data instead
// of the page on some hosts. A full page load always gets the real page.
let leaving = false;
if (typeof window !== 'undefined') window.addEventListener('pageshow', (e) => { if (e.persisted) leaving = false; });

export function go(path) {
  if (leaving) return;
  leaving = true;
  window.location.replace(path);
}

export async function signOutAndLeave() {
  leaving = true;
  try { await signOut(auth); } finally { window.location.replace('/'); }
}

/** Shows children only to the listed roles; everyone else is sent to their own area. */
export function Guard({ roles, children }) {
  const { loading, user, role } = useAuth();
  const allowed = user && roles.includes(role);
  useEffect(() => {
    if (loading) return;
    if (!user) go(roles.includes('customer') ? '/login/' : '/staff/login/');
    else if (!roles.includes(role)) go(homeFor(role));
  }, [loading, user, role, roles]);
  if (!allowed) return <div className="center"><p className="hint">Loading…</p></div>;
  return children;
}
