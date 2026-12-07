'use client';
import { useEffect, useRef, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db, call, errText } from '@/lib/firebase';
import { Guard, useAuth } from '@/lib/auth';
import { Header, GiftCard, Tick, PinInput } from '@/components/ui';
import { naira, pretty, mask, digits, newRef } from '@/lib/fmt';

function Scanner({ onResult, onClose }) {
  const [err, setErr] = useState('');
  const cb = useRef(onResult);
  cb.current = onResult;
  useEffect(() => {
    let scanner;
    let done = false;
    (async () => {
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        scanner = new Html5Qrcode('qr-reader');
        await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: 240 }, (text) => {
          const m = /(\d{12})/.exec(text || '');
          if (m && !done) { done = true; cb.current(m[1]); }
        }, () => {});
      } catch (e) { setErr('Camera unavailable. Allow camera access, or type the card number.'); }
    })();
    return () => { if (scanner?.isScanning) scanner.stop().catch(() => {}); };
  }, []);
  return (
    <div className="stack">
      <div id="qr-reader" />
      {err && <p className="err">{err}</p>}
      <button type="button" className="btn ghost" onClick={onClose}>Cancel scan</button>
    </div>
  );
}

function Till() {
  const { user } = useAuth();
  const [me, setMe] = useState(null);
  const [num, setNum] = useState('');
  const [scan, setScan] = useState(false);
  const [card, setCard] = useState(null);
  const [mode, setMode] = useState('charge');
  const [amt, setAmt] = useState('');
  const [pin, setPin] = useState('');
  const [method, setMethod] = useState('cash');
  const [done, setDone] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const refKey = useRef(null); // one reference per attempt: a retry or double-tap can never charge twice

  useEffect(() => { getDoc(doc(db, 'users', user.uid)).then(async (s) => {
    const u = s.data() || {};
    const b = u.branchId ? (await getDoc(doc(db, 'branches', u.branchId))).data() : null;
    setMe({ ...u, branchName: b?.name });
  }); }, [user]);

  async function find(n) {
    setErr(''); setDone(null); setCard(null); setAmt(''); setPin(''); refKey.current = null;
    const d = digits(n);
    if (d.length !== 12) return setErr('Card numbers have 12 digits.');
    setBusy(true);
    try { setCard(await call('tillLookup', { number: d })); setNum(pretty(d)); } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }

  function key(k) {
    refKey.current = null;
    setAmt((a) => (k === '⌫' ? a.slice(0, -1) : (a + k).replace(/^0+/, '').slice(0, 7)));
  }

  async function go() {
    setErr(''); setBusy(true);
    const amountNaira = Number(amt);
    if (!refKey.current) refKey.current = newRef(mode === 'charge' ? 'RD' : 'TU');
    try {
      const r = mode === 'charge'
        ? await call('tillCharge', { number: card.number, amountNaira, pin, reference: refKey.current })
        : await call('tillTopup', { number: card.number, amountNaira, method, reference: refKey.current });
      if (!r.ok) { setErr(r.error); setPin(''); if (/PIN/.test(r.error)) refKey.current = null; }
      else { setDone({ ...r, mode }); setCard({ ...card, balanceKobo: r.balanceAfterKobo }); }
    } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }

  function next() { setCard(null); setDone(null); setNum(''); setAmt(''); setPin(''); setErr(''); refKey.current = null; }

  const amountKobo = Number(amt || 0) * 100;
  const over = card && mode === 'charge' && amountKobo > card.balanceKobo;
  const canGo = card && amountKobo > 0 && !over && card.status !== 'frozen' && (mode === 'topup' || (card.status === 'active' && pin.length === 4 && !card.locked));

  return (
    <main>
      <div className="split">
        <div className="stack">
          <div><p className="eyebrow">Till · {me?.branchName || '…'} · {me?.name || user.email}</p><h1 className="h1">Scan, charge, done.</h1></div>
          {!me?.branchId && me && <p className="err">Your account has no branch yet. Ask the owner to set one before taking payments.</p>}

          {!card && !scan && (
            <form className="panel" onSubmit={(e) => { e.preventDefault(); find(num); }}>
              <label className="fld">Card number<input inputMode="numeric" autoComplete="off" value={num} onChange={(e) => setNum(e.target.value)} placeholder="JB 1234 5678 9012" /></label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <button className="btn" style={{ flex: '1 1 160px' }} disabled={busy}>Find card</button>
                <button type="button" className="btn ghost" style={{ flex: '1 1 160px' }} onClick={() => { setScan(true); setErr(''); }}>Scan QR code</button>
              </div>
              {err && <p className="err" role="alert">{err}</p>}
            </form>
          )}
          {scan && <div className="panel"><Scanner onResult={(n) => { setScan(false); find(n); }} onClose={() => setScan(false)} /></div>}

          {card && !done && (
            <div className="panel">
              <div className="seg" role="group" aria-label="Action">
                <button type="button" aria-pressed={mode === 'charge'} onClick={() => { setMode('charge'); setErr(''); refKey.current = null; }}>Charge a purchase</button>
                <button type="button" aria-pressed={mode === 'topup'} onClick={() => { setMode('topup'); setErr(''); refKey.current = null; }}>Top up in store</button>
              </div>
              <div>
                <p className="eyebrow" style={{ textAlign: 'center' }}>{mode === 'charge' ? 'Purchase amount' : 'Amount received'}</p>
                <p className="big">{naira(amountKobo)}</p>
                <p className="hint" style={{ textAlign: 'center', marginTop: 8, color: over ? 'var(--bad)' : undefined }}>
                  {mode === 'charge' ? (over ? `Not enough balance · collect ${naira(amountKobo - card.balanceKobo)} another way` : `Remaining after purchase ${naira(card.balanceKobo - amountKobo)}`) : `New balance ${naira(card.balanceKobo + amountKobo)}`}
                </p>
              </div>
              <div className="kp">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫'].map((k) => <button type="button" key={k} onClick={() => key(k)} aria-label={k === '⌫' ? 'Delete' : k}>{k}</button>)}</div>
              {mode === 'charge'
                ? <PinInput value={pin} onChange={setPin} label="Customer enters their PIN" />
                : <label className="fld">Customer paid by<select value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">Cash</option><option value="pos">POS</option><option value="bank_transfer">Bank transfer</option></select></label>}
              {mode === 'topup' && <p className="hint">Only add a top-up after the money is in hand or confirmed. It counts in your end-of-day total.</p>}
              {err && <p className="err" role="alert">{err}</p>}
              <button className="btn gold" disabled={!canGo || busy} onClick={go}>{busy ? 'Working…' : `${mode === 'charge' ? 'Charge' : 'Add'} ${naira(amountKobo)}`}</button>
              <button className="btn ghost sm" onClick={next}>Cancel</button>
            </div>
          )}

          {done && (
            <div className="panel">
              <Tick />
              <h2 style={{ fontSize: 34, textAlign: 'center' }}>{done.mode === 'charge' ? 'Payment approved' : 'Top-up added'}</h2>
              <div className="rcpt">
                <div><span className="hint">Previous balance</span><span>{naira(done.balanceBeforeKobo)}</span></div>
                <div><span className="hint">{done.mode === 'charge' ? 'This purchase' : 'Top-up'}</span><span>{done.mode === 'charge' ? '−' : '+'}{naira(done.amountKobo)}</span></div>
                <div><span className="eyebrow" style={{ margin: 0, alignSelf: 'center' }}>New balance</span><span className="nb">{naira(done.balanceAfterKobo)}</span></div>
              </div>
              <p className="hint" style={{ textAlign: 'center' }}>{mask(card.number)} · {card.holderName} · Ref {done.reference?.slice(0, 15)} · SMS receipt sent</p>
              <button className="btn" onClick={next} autoFocus>Next customer</button>
            </div>
          )}
        </div>
        <aside className="side">
          {card ? <GiftCard number={card.number} amountKobo={card.balanceKobo} label={`${card.holderName} · ${card.status === 'active' ? (card.locked ? 'locked' : 'balance') : card.status}`} dim={card.status !== 'active' || card.locked} />
            : <p className="hint" style={{ textAlign: 'center' }}>Find a card to see its balance here.</p>}
          {card?.status === 'unclaimed' && <p className="hint" style={{ textAlign: 'center', maxWidth: 420 }}>This gift hasn’t been claimed. The customer must sign in with their phone and set a PIN before paying with it.</p>}
          {card?.locked && <p className="err" style={{ textAlign: 'center', maxWidth: 420 }}>Locked after too many wrong PINs. Try again later, or ask a manager.</p>}
        </aside>
      </div>
    </main>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['front_desk', 'manager', 'owner']}><Till /></Guard></>;
}
