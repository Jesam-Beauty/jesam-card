'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { signInWithEmailAndPassword, sendPasswordResetEmail } from 'firebase/auth';
import { auth, call, errText } from '@/lib/firebase';
import { useAuth, homeFor } from '@/lib/auth';
import { Header } from '@/components/ui';

export default function StaffLogin() {
  const { loading, user, role } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!loading && user && role !== 'customer') router.replace(homeFor(role)); }, [loading, user, role, router]);

  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await signInWithEmailAndPassword(auth, email.trim(), password); } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }
  async function reset() {
    setErr(''); if (!email.trim()) return setErr('Enter your email first.');
    try { await sendPasswordResetEmail(auth, email.trim()); setMsg('Password reset email sent.'); } catch (x) { setErr(errText(x)); }
  }
  // First-time setup: the owner signs in with the OWNER_EMAIL account, then claims the owner role once.
  async function becomeOwner() {
    setErr(''); setBusy(true);
    try { await call('bootstrapOwner'); await auth.currentUser.getIdToken(true); router.replace('/manage/'); } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }

  const signedInWithoutRole = user && role === 'customer' && user.email;
  return (
    <>
      <Header />
      <main className="narrow">
        <p className="eyebrow">Staff</p>
        <h1 className="h1">Front desk & management</h1>
        <p className="lede">Sign in with the email and password the owner created for you.</p>
        {signedInWithoutRole ? (
          <div className="panel">
            <p style={{ margin: 0 }}>You’re signed in as {user.email}, but this account has no staff role yet.</p>
            <p className="hint">If this is the owner’s email and the system is brand new, finish setup below. Otherwise ask the owner to add you.</p>
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn" onClick={becomeOwner} disabled={busy}>Set up as owner</button>
          </div>
        ) : (
          <form className="panel" onSubmit={submit}>
            <label className="fld">Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label className="fld">Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            {err && <p className="err" role="alert">{err}</p>}
            {msg && <p className="hint okc">{msg}</p>}
            <button className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            <button type="button" className="btn ghost sm" onClick={reset}>Forgot password?</button>
          </form>
        )}
      </main>
    </>
  );
}
