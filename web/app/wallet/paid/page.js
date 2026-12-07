'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { call, errText } from '@/lib/firebase';
import { Guard } from '@/lib/auth';
import { Header, Tick } from '@/components/ui';

function Paid() {
  const params = useSearchParams();
  const reference = params.get('reference') || params.get('trxref');
  const [state, setState] = useState({ status: 'checking' });

  useEffect(() => {
    if (!reference) return setState({ status: 'error', msg: 'No payment reference.' });
    let tries = 0;
    let stop = false;
    const check = async () => {
      try {
        const r = await call('confirmPayment', { reference });
        if (stop) return;
        if (r.ok) setState({ ...r, status: 'ok' });
        else if (r.status === 'failed' || r.status === 'abandoned' || r.status === 'amount_mismatch') setState({ ...r, reason: r.status, status: 'failed' });
        else if (++tries < 6) setTimeout(check, 4000);
        else setState({ status: 'pending' });
      } catch (x) { if (!stop) setState({ status: 'error', msg: errText(x) }); }
    };
    check();
    return () => { stop = true; };
  }, [reference]);

  return (
    <main className="narrow">
      <div className="panel" style={{ textAlign: 'center' }}>
        {state.status === 'checking' && <><h1 className="h1" style={{ fontSize: 36 }}>Confirming your payment…</h1><p className="hint">We’re checking with Paystack. This takes a few seconds.</p></>}
        {state.status === 'ok' && <>
          <Tick />
          <h1 className="h1" style={{ fontSize: 36 }}>{state.purpose === 'topup' ? 'Top-up received' : 'Payment received'}</h1>
          <p className="hint">We’ve sent an SMS confirmation. Reference {reference}.</p>
          <Link className="btn" href={state.cardId && state.purpose === 'topup' ? `/wallet/card/?id=${state.cardId}` : '/wallet/'}>Go to my cards</Link>
        </>}
        {state.status === 'pending' && <><h1 className="h1" style={{ fontSize: 36 }}>Still waiting for Paystack</h1><p className="hint">If you were charged, your card will update automatically within 15 minutes. Reference {reference}.</p><Link className="btn ghost" href="/wallet/">Back to my cards</Link></>}
        {state.status === 'failed' && <><h1 className="h1" style={{ fontSize: 36 }}>Payment not completed</h1><p className="hint">{state.reason === 'amount_mismatch' ? 'The amount paid didn’t match. Our team will contact you.' : 'No money was added. You can try again.'} Reference {reference}.</p><Link className="btn" href="/wallet/">Back to my cards</Link></>}
        {state.status === 'error' && <><h1 className="h1" style={{ fontSize: 36 }}>We couldn’t confirm this yet</h1><p className="err">{state.msg}</p><p className="hint">If you were charged, your card updates automatically. Reference {reference || '—'}.</p><Link className="btn ghost" href="/wallet/">Back to my cards</Link></>}
      </div>
    </main>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['customer']}><Suspense fallback={null}><Paid /></Suspense></Guard></>;
}
