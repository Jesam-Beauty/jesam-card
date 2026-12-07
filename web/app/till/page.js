'use client';
import { useEffect, useRef, useState } from 'react';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { db, call, errText } from '@/lib/firebase';
import { Guard, useAuth } from '@/lib/auth';
import { Header, GiftCard, Tick, PinInput, PrintableCard } from '@/components/ui';
import Scanner from '@/components/Scanner';
import { naira, pretty, mask, digits, newRef, ngPhone } from '@/lib/fmt';

const METHODS = [['cash', 'Cash'], ['pos', 'POS'], ['bank_transfer', 'Bank transfer']];

function Keypad({ onKey }) {
  return <div className="kp">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫'].map((k) => <button type="button" key={k} onClick={() => onKey(k)} aria-label={k === '⌫' ? 'Delete' : k}>{k}</button>)}</div>;
}
const typeKey = (a, k) => (k === '⌫' ? a.slice(0, -1) : (a + k).replace(/^0+/, '').slice(0, 7));

/** Owner and managers choose the branch they're working at; front desk see theirs. */
function BranchLine({ me, setMe, user, isMgr }) {
  const [branches, setBranches] = useState([]);
  const [err, setErr] = useState('');
  useEffect(() => { if (isMgr) getDocs(collection(db, 'branches')).then((s) => setBranches(s.docs.map((d) => ({ id: d.id, ...d.data() })))); }, [isMgr]);
  async function pick(id) {
    setErr('');
    try { await call('setMyBranch', { branchId: id }); setMe({ ...me, branchId: id, branchName: branches.find((b) => b.id === id)?.name }); } catch (x) { setErr(errText(x)); }
  }
  return (
    <div>
      <p className="eyebrow">Till · {me?.branchName || (isMgr ? 'choose your branch' : '…')} · {me?.name || user.email}</p>
      {isMgr && me && (
        <label className="fld" style={{ maxWidth: 320 }}>Working at
          <select value={me.branchId || ''} onChange={(e) => pick(e.target.value)} aria-label="Working at branch">
            <option value="" disabled>Choose a branch</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
      {err && <p className="err">{err}</p>}
      {me && !me.branchId && !isMgr && <p className="err">Your account has no branch yet. Ask the owner to set one before taking payments.</p>}
    </div>
  );
}

/** Manager actions at the counter: activate an unclaimed gift, reset a forgotten PIN, unlock. */
function CounterCare({ card, onDone }) {
  const [kind, setKind] = useState(null);
  const [idOk, setIdOk] = useState(false);
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const reset = () => { setKind(null); setIdOk(false); setPin(''); setPin2(''); setReason(''); setErr(''); };
  async function go(e) {
    e.preventDefault(); setErr('');
    if (kind !== 'unlock' && pin !== pin2) return setErr('The two PINs don’t match.');
    setBusy(true);
    try {
      if (kind === 'unlock') await call('unlockCard', { cardId: card.cardId, reason });
      else await call('resetPinAtCounter', { cardId: card.cardId, newPin: pin, idChecked: idOk });
      const msg = kind === 'unlock' ? 'Card unlocked.' : kind === 'activate' ? 'Gift activated. The customer can pay with it now.' : 'New PIN set.';
      reset(); onDone(msg);
    } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }
  if (card.status === 'frozen') return null;
  if (!kind) {
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {card.status === 'unclaimed' && <button type="button" className="btn ghost sm" onClick={() => setKind('activate')}>Activate gift at counter…</button>}
        {card.status === 'active' && <button type="button" className="btn ghost sm" onClick={() => setKind('pin')}>Reset forgotten PIN…</button>}
        {card.locked && <button type="button" className="btn ghost sm" onClick={() => setKind('unlock')}>Unlock card…</button>}
      </div>
    );
  }
  return (
    <form className="panel" style={{ background: 'var(--bg)' }} onSubmit={go}>
      <b>{kind === 'activate' ? 'Activate this gift' : kind === 'pin' ? 'Reset the PIN' : 'Unlock this card'}</b>
      {kind === 'unlock' ? (
        <label className="fld">Reason (kept in the audit log)<textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} style={{ fontFamily: 'inherit', fontStyle: 'normal', fontSize: 16 }} /></label>
      ) : (
        <>
          <p className="hint">Card holder: <b>{card.holderName}</b>, phone {card.phoneHint}. Check their ID matches, then hand them the device to type a new PIN. Staff must not see or choose the PIN.</p>
          <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 15 }}><input type="checkbox" checked={idOk} onChange={(e) => setIdOk(e.target.checked)} style={{ width: 20, height: 20 }} /> I checked their ID and the name matches</label>
          <div className="row2">
            <PinInput value={pin} onChange={setPin} label="Customer: new PIN" autoComplete="new-password" />
            <PinInput value={pin2} onChange={setPin2} label="Type it again" autoComplete="new-password" />
          </div>
          <p className="hint">The customer gets an SMS saying this was done at your branch.</p>
        </>
      )}
      {err && <p className="err" role="alert">{err}</p>}
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn sm" disabled={busy || (kind === 'unlock' ? reason.trim().length < 5 : (!idOk || pin.length !== 4 || pin2.length !== 4))}>{busy ? 'Working…' : 'Confirm'}</button>
        <button type="button" className="btn ghost sm" onClick={reset}>Cancel</button>
      </div>
    </form>
  );
}

/** A walk-in customer buys a card at the counter. */
function SellCard({ me, onClose }) {
  const [gift, setGift] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', buyer: '', message: '' });
  const [amt, setAmt] = useState('');
  const [method, setMethod] = useState('cash');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [done, setDone] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const refKey = useRef(null);
  const touch = () => { refKey.current = null; };

  async function sell(e) {
    e.preventDefault(); setErr('');
    if (f.name.trim().length < 2) return setErr(gift ? 'Enter the recipient’s name.' : 'Enter the customer’s name.');
    if (!ngPhone(f.phone)) return setErr('Enter a valid Nigerian phone number, e.g. 0803 123 4567.');
    if (gift && f.buyer.trim().length < 2) return setErr('Enter the buyer’s name.');
    if (!gift && (pin.length !== 4 || pin !== pin2)) return setErr('The customer must type the same 4-digit PIN twice.');
    if (!refKey.current) refKey.current = newRef('NC');
    setBusy(true);
    try {
      const r = await call('tillSellCard', {
        holderName: f.name, holderPhone: f.phone, amountNaira: Number(amt), method, reference: refKey.current,
        pin: gift ? undefined : pin, gift: gift ? { buyerName: f.buyer, message: f.message } : undefined,
      });
      if (!r.ok) setErr(r.error); else setDone(r);
    } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }

  if (done) {
    return (
      <div className="panel">
        <Tick />
        <h2 style={{ fontSize: 34, textAlign: 'center' }}>{done.gift ? 'Gift card sold' : 'Card ready'}</h2>
        <div className="rcpt">
          <div><span className="hint">Card</span><span>{pretty(done.number)}</span></div>
          <div><span className="hint">{done.gift ? 'For' : 'Holder'}</span><span>{done.holderName}</span></div>
          <div><span className="eyebrow" style={{ margin: 0, alignSelf: 'center' }}>Balance</span><span className="nb">{naira(done.balanceAfterKobo)}</span></div>
        </div>
        <p className="hint" style={{ textAlign: 'center' }}>{done.gift ? 'The recipient gets an SMS to claim it in the app, or can activate it at any store with their ID.' : 'The customer gets an SMS. They pay by showing this card and typing their PIN.'} Counts in your end-of-day total.</p>
        <PrintableCard number={done.number} holderName={done.holderName} />
        <button className="btn" onClick={onClose} autoFocus>Done</button>
      </div>
    );
  }

  return (
    <form className="panel" onSubmit={sell} noValidate>
      <b style={{ fontSize: 20 }}>Sell a new card</b>
      <div className="seg" role="group" aria-label="Who is it for">
        <button type="button" aria-pressed={!gift} onClick={() => { setGift(false); touch(); }}>For the customer</button>
        <button type="button" aria-pressed={gift} onClick={() => { setGift(true); touch(); }}>As a gift</button>
      </div>
      <div className="row2">
        <label className="fld">{gift ? 'Recipient’s name' : 'Customer’s name'}<input value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); touch(); }} /></label>
        <label className="fld">{gift ? 'Recipient’s phone' : 'Customer’s phone'}<input type="tel" value={f.phone} onChange={(e) => { setF({ ...f, phone: e.target.value }); touch(); }} placeholder="0803 123 4567" /></label>
      </div>
      {gift && (
        <div className="row2">
          <label className="fld">Buyer’s name<input value={f.buyer} onChange={(e) => { setF({ ...f, buyer: e.target.value }); touch(); }} /></label>
          <label className="fld">Message (optional)<input value={f.message} maxLength={240} onChange={(e) => { setF({ ...f, message: e.target.value }); touch(); }} /></label>
        </div>
      )}
      <div>
        <p className="eyebrow" style={{ textAlign: 'center' }}>Amount received</p>
        <p className="big">{naira(Number(amt || 0) * 100)}</p>
      </div>
      <Keypad onKey={(k) => { setAmt((a) => typeKey(a, k)); touch(); }} />
      <label className="fld">Customer paid by<select value={method} onChange={(e) => { setMethod(e.target.value); touch(); }}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      {!gift && (
        <div className="row2">
          <PinInput value={pin} onChange={(v) => { setPin(v); touch(); }} label="Customer chooses a PIN" autoComplete="new-password" />
          <PinInput value={pin2} onChange={(v) => { setPin2(v); touch(); }} label="Customer types it again" autoComplete="new-password" />
        </div>
      )}
      <p className="hint">Only sell after the money is in hand or confirmed. By buying, the customer accepts the <a href="/terms/" target="_blank">card terms</a>.</p>
      {!me?.branchId && <p className="err">Choose the branch you’re working at first.</p>}
      {err && <p className="err" role="alert">{err}</p>}
      <button className="btn gold" disabled={busy || !me?.branchId || !Number(amt)}>{busy ? 'Working…' : `Sell card · ${naira(Number(amt || 0) * 100)}`}</button>
      <button type="button" className="btn ghost sm" onClick={onClose}>Cancel</button>
    </form>
  );
}

function Till() {
  const { user, role } = useAuth();
  const isMgr = role === 'manager' || role === 'owner';
  const [me, setMe] = useState(null);
  const [num, setNum] = useState('');
  const [scan, setScan] = useState(false);
  const [selling, setSelling] = useState(false);
  const [card, setCard] = useState(null);
  const [mode, setMode] = useState('charge');
  const [amt, setAmt] = useState('');
  const [pin, setPin] = useState('');
  const [method, setMethod] = useState('cash');
  const [done, setDone] = useState(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const refKey = useRef(null); // one reference per attempt: a retry or double-tap can never charge twice

  useEffect(() => { getDoc(doc(db, 'users', user.uid)).then(async (s) => {
    const u = s.data() || {};
    const b = u.branchId ? (await getDoc(doc(db, 'branches', u.branchId))).data() : null;
    setMe({ ...u, branchName: b?.name });
  }); }, [user]);

  async function find(n, keepNote) {
    setErr(''); setDone(null); setCard(null); setAmt(''); setPin(''); refKey.current = null;
    if (!keepNote) setNote('');
    const d = digits(n);
    if (d.length !== 12) return setErr('Card numbers have 12 digits.');
    setBusy(true);
    try { setCard(await call('tillLookup', { number: d })); setNum(pretty(d)); } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }

  async function go() {
    setErr(''); setBusy(true);
    const amountNaira = Number(amt);
    if (!refKey.current) refKey.current = newRef(mode === 'charge' ? 'RD' : 'TU');
    try {
      const r = mode === 'charge'
        ? await call('tillCharge', { number: card.number, amountNaira, pin, reference: refKey.current })
        : await call('tillTopup', { number: card.number, amountNaira, method, reference: refKey.current });
      if (!r.ok) {
        setErr(r.error); setPin('');
        if (/PIN/.test(r.error)) refKey.current = null;
        if (/locked/i.test(r.error)) setCard({ ...card, locked: true });
      } else { setDone({ ...r, mode }); setCard({ ...card, balanceKobo: r.balanceAfterKobo }); }
    } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }

  function next() { setCard(null); setDone(null); setNum(''); setAmt(''); setPin(''); setErr(''); setNote(''); refKey.current = null; }

  const amountKobo = Number(amt || 0) * 100;
  const over = card && mode === 'charge' && amountKobo > card.balanceKobo;
  const canGo = me?.branchId && card && amountKobo > 0 && !over && card.status !== 'frozen' && (mode === 'topup' || (card.status === 'active' && pin.length === 4 && !card.locked));

  return (
    <main>
      <div className="split">
        <div className="stack">
          <BranchLine me={me} setMe={setMe} user={user} isMgr={isMgr} />
          <h1 className="h1">Scan, charge, done.</h1>

          {selling && <SellCard me={me} onClose={() => setSelling(false)} />}

          {!selling && !card && !scan && (
            <form className="panel" onSubmit={(e) => { e.preventDefault(); find(num); }}>
              <label className="fld">Card number<input inputMode="numeric" autoComplete="off" value={num} onChange={(e) => setNum(e.target.value)} placeholder="JB 1234 5678 9012" /></label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <button className="btn" style={{ flex: '1 1 160px' }} disabled={busy}>Find card</button>
                <button type="button" className="btn ghost" style={{ flex: '1 1 160px' }} onClick={() => { setScan(true); setErr(''); }}>Scan QR code</button>
              </div>
              {err && <p className="err" role="alert">{err}</p>}
              <button type="button" className="btn ghost sm" onClick={() => { setSelling(true); setErr(''); }}>Sell a new card to a walk-in customer</button>
            </form>
          )}
          {!selling && scan && <div className="panel"><Scanner onResult={(n) => { setScan(false); find(n); }} onClose={() => setScan(false)} /></div>}

          {!selling && card && !done && (
            <div className="panel">
              {note && <p className="hint okc">{note}</p>}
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
              <Keypad onKey={(k) => { refKey.current = null; setAmt((a) => typeKey(a, k)); }} />
              {mode === 'charge'
                ? <PinInput value={pin} onChange={setPin} label="Customer enters their PIN" />
                : <label className="fld">Customer paid by<select value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}
              {mode === 'topup' && <p className="hint">Only add a top-up after the money is in hand or confirmed. It counts in your end-of-day total.</p>}
              {err && <p className="err" role="alert">{err}</p>}
              <button className="btn gold" disabled={!canGo || busy} onClick={go}>{busy ? 'Working…' : `${mode === 'charge' ? 'Charge' : 'Add'} ${naira(amountKobo)}`}</button>
              {isMgr && <CounterCare card={card} onDone={(msg) => { setNote(msg); find(card.number, true); }} />}
              <button className="btn ghost sm" onClick={next}>Cancel</button>
            </div>
          )}

          {!selling && done && (
            <div className="panel">
              <Tick />
              <h2 style={{ fontSize: 34, textAlign: 'center' }}>{done.mode === 'charge' ? 'Payment approved' : 'Top-up added'}</h2>
              <div className="rcpt">
                <div><span className="hint">Previous balance</span><span>{naira(done.balanceBeforeKobo)}</span></div>
                <div><span className="hint">{done.mode === 'charge' ? 'This purchase' : 'Top-up'}</span><span>{done.mode === 'charge' ? '−' : '+'}{naira(done.amountKobo)}</span></div>
                <div><span className="eyebrow" style={{ margin: 0, alignSelf: 'center' }}>New balance</span><span className="nb">{naira(done.balanceAfterKobo)}</span></div>
              </div>
              <p className="hint" style={{ textAlign: 'center' }}>{mask(card.number)} · {card.holderName} · Ref {done.reference?.slice(0, 15)} · SMS receipt sent to the customer</p>
              <button className="btn" onClick={next} autoFocus>Next customer</button>
            </div>
          )}
        </div>
        <aside className="side">
          {card && !selling ? <GiftCard number={card.number} amountKobo={card.balanceKobo} label={`${card.holderName} · ${card.status === 'active' ? (card.locked ? 'locked' : 'balance') : card.status}`} dim={card.status !== 'active' || card.locked} />
            : <p className="hint" style={{ textAlign: 'center' }}>{selling ? 'The new card appears here once it’s sold.' : 'Find a card to see its balance here.'}</p>}
          {card?.status === 'unclaimed' && !selling && <p className="hint" style={{ textAlign: 'center', maxWidth: 420 }}>This gift{card.giftFrom ? ` from ${card.giftFrom}` : ''} hasn’t been claimed. The recipient can claim it in the app, or a manager can activate it here after checking their ID.</p>}
          {card?.locked && !selling && <p className="err" style={{ textAlign: 'center', maxWidth: 420 }}>Locked after too many wrong PINs. It unlocks by itself later{isMgr ? ', or unlock it below' : ', or ask a manager'}.</p>}
        </aside>
      </div>
    </main>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['front_desk', 'manager', 'owner']}><Till /></Guard></>;
}
