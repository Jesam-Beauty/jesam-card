'use client';
import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db, call, errText } from '@/lib/firebase';
import { Guard } from '@/lib/auth';
import { Header, GiftCard, PinInput } from '@/components/ui';
import { naira, ngPhone, digits } from '@/lib/fmt';

const PRESETS = [5000, 10000, 25000, 50000, 100000];

function Buy() {
  const [settings, setSettings] = useState({ minLoadKobo: 500000, maxBalanceKobo: 50000000 });
  const [amount, setAmount] = useState(25000);
  const [custom, setCustom] = useState('');
  const [gift, setGift] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [g, setG] = useState({ name: '', phone: '', message: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { getDoc(doc(db, 'settings/app')).then((s) => s.exists() && setSettings((o) => ({ ...o, ...s.data() }))).catch(() => {}); }, []);

  const value = custom ? Number(digits(custom)) : amount;
  async function pay(e) {
    e.preventDefault(); setErr('');
    if (value * 100 < settings.minLoadKobo || value * 100 > settings.maxBalanceKobo) return setErr(`Choose between ${naira(settings.minLoadKobo)} and ${naira(settings.maxBalanceKobo)}.`);
    if (name.trim().length < 2) return setErr('Enter your name.');
    if (gift && (g.name.trim().length < 2 || !ngPhone(g.phone))) return setErr('Enter the recipient’s name and a valid Nigerian phone number.');
    if (!gift && (pin.length !== 4 || pin !== pin2)) return setErr('Choose a 4-digit PIN and type it twice.');
    setBusy(true);
    try {
      const r = await call('createPayment', {
        purpose: 'new_card', amountNaira: value, buyerName: name.trim(), email: email.trim() || undefined,
        pin: gift ? undefined : pin, gift: gift ? { name: g.name.trim(), phone: g.phone, message: g.message.trim() } : undefined,
      });
      window.location.assign(r.authorizationUrl); // Paystack checkout
    } catch (x) { setErr(errText(x)); setBusy(false); }
  }

  return (
    <main>
      <div className="split">
        <div>
          <p className="eyebrow">Buy a card</p>
          <h1 className="h1">{gift ? 'Send a gift they’ll love.' : 'Load your Jesam card.'}</h1>
          <p className="lede">Pay securely with Paystack: card, bank transfer or USSD.</p>
          <form className="panel" onSubmit={pay} noValidate>
            <div className="fld"><span>Amount</span>
              <div className="chips">{PRESETS.map((v) => <button type="button" key={v} className="chip" aria-pressed={!custom && amount === v} onClick={() => { setAmount(v); setCustom(''); }}>{naira(v * 100)}</button>)}</div>
              <input type="text" inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={`Or enter an amount (${naira(settings.minLoadKobo)} – ${naira(settings.maxBalanceKobo)})`} aria-label="Custom amount" />
            </div>
            <div className="seg" role="group" aria-label="Who is it for">
              <button type="button" aria-pressed={!gift} onClick={() => setGift(false)}>For me</button>
              <button type="button" aria-pressed={gift} onClick={() => setGift(true)}>Send as a gift</button>
            </div>
            <div className="row2">
              <label className="fld">Your name<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
              <label className="fld">Email for receipt (optional)<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
            </div>
            {gift ? (
              <>
                <div className="row2">
                  <label className="fld">Recipient’s name<input value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} /></label>
                  <label className="fld">Recipient’s phone<input type="tel" value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} placeholder="0803 123 4567" /></label>
                </div>
                <label className="fld">Your message<textarea rows={3} maxLength={240} value={g.message} onChange={(e) => setG({ ...g, message: e.target.value })} placeholder="Treat yourself!" /></label>
                <p className="hint">We’ll text them the gift. They sign in with that number and set their own PIN.</p>
              </>
            ) : (
              <div className="row2">
                <PinInput value={pin} onChange={setPin} label="Choose a 4-digit PIN" autoComplete="new-password" />
                <PinInput value={pin2} onChange={setPin2} label="Type it again" autoComplete="new-password" />
              </div>
            )}
            {err && <p className="err" role="alert">{err}</p>}
            <p className="hint">By paying you agree to the <a href="/terms/" target="_blank">card terms</a>. Gift card balances can be spent at any Jesam Beauty store and can’t be exchanged for cash.</p>
            <button className="btn" disabled={busy}>{busy ? 'Opening Paystack…' : `Pay ${naira(value * 100)}`}</button>
          </form>
        </div>
        <aside className="side">
          <GiftCard amountKobo={value * 100} label={gift ? `A gift for ${g.name || 'someone special'}` : `Gift card · ${name || 'You'}`} from={gift ? name : ''} />
        </aside>
      </div>
    </main>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['customer']}><Buy /></Guard></>;
}
