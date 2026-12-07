'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RecaptchaVerifier, signInWithPhoneNumber } from 'firebase/auth';
import { auth, errText } from '@/lib/firebase';
import { useAuth, homeFor } from '@/lib/auth';
import { ngPhone } from '@/lib/fmt';
import { Header } from '@/components/ui';

export default function Login() {
  const { loading, user, role } = useAuth();
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState('phone');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const confirmRef = useRef(null);
  const verifierRef = useRef(null);

  useEffect(() => { if (!loading && user) router.replace(homeFor(role)); }, [loading, user, role, router]);
  useEffect(() => () => { verifierRef.current?.clear?.(); }, []);

  async function sendCode(e) {
    e.preventDefault(); setErr('');
    const p = ngPhone(phone);
    if (!p) return setErr('Enter a valid Nigerian phone number, e.g. 0803 123 4567.');
    setBusy(true);
    try {
      if (!verifierRef.current) verifierRef.current = new RecaptchaVerifier(auth, 'recaptcha', { size: 'invisible' });
      confirmRef.current = await signInWithPhoneNumber(auth, p, verifierRef.current);
      setStep('code');
    } catch (x) { setErr(errText(x)); verifierRef.current?.clear?.(); verifierRef.current = null; }
    setBusy(false);
  }

  async function verify(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await confirmRef.current.confirm(code); } catch (x) { setErr(errText(x)); setBusy(false); }
  }

  return (
    <>
      <Header />
      <main className="narrow">
        <p className="eyebrow">Sign in</p>
        <h1 className="h1">Your gift cards, on your phone.</h1>
        <p className="lede">We’ll text you a 6-digit code. Gifts sent to your number appear automatically once you sign in.</p>
        {step === 'phone' ? (
          <form className="panel" onSubmit={sendCode}>
            <label className="fld">Phone number<input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0803 123 4567" autoFocus /></label>
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
          </form>
        ) : (
          <form className="panel" onSubmit={verify}>
            <label className="fld">Code sent to {phone}<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus /></label>
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Sign in'}</button>
            <button type="button" className="btn ghost" onClick={() => { setStep('phone'); setCode(''); setErr(''); }}>Use a different number</button>
          </form>
        )}
        <div id="recaptcha" />
      </main>
    </>
  );
}
