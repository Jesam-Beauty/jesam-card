'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db, call, errText } from '@/lib/firebase';
import { Guard, useAuth } from '@/lib/auth';
import { Header, GiftCard, Dialog, PinInput } from '@/components/ui';
import { naira } from '@/lib/fmt';

function Wallet() {
  const { user } = useAuth();
  const [mine, setMine] = useState(null);
  const [gifts, setGifts] = useState([]);
  const [claiming, setClaiming] = useState(null);
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState([]);
  const [sentMsg, setSentMsg] = useState('');

  // Cards bought at a counter (or moved to this number) join this account automatically.
  useEffect(() => { if (user.phoneNumber) call('linkMyCards').catch(() => {}); }, [user]);
  const loadSent = () => call('myGifts').then(setSent).catch(() => {});
  useEffect(() => { loadSent(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function resend(id) {
    setSentMsg('');
    try { await call('resendGift', { cardId: id }); setSentMsg('Reminder sent by SMS.'); } catch (x) { setSentMsg(errText(x)); }
  }

  useEffect(() => {
    const a = onSnapshot(query(collection(db, 'cards'), where('ownerUid', '==', user.uid)), (s) => setMine(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setMine([]));
    let b = () => {};
    if (user.phoneNumber) b = onSnapshot(query(collection(db, 'cards'), where('status', '==', 'unclaimed'), where('holderPhone', '==', user.phoneNumber)), (s) => setGifts(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => {});
    return () => { a(); b(); };
  }, [user]);

  async function claim(e) {
    e.preventDefault(); setErr('');
    if (pin !== pin2) return setErr('The two PINs don’t match.');
    setBusy(true);
    try { await call('claimCard', { cardId: claiming.id, pin }); setClaiming(null); setPin(''); setPin2(''); } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }

  return (
    <main>
      <div className="ph" style={{ marginBottom: 24 }}>
        <div><p className="eyebrow">My cards</p><h1 className="h1">Welcome back.</h1></div>
        <Link className="btn" href="/wallet/buy/">Buy or gift a card</Link>
      </div>

      {gifts.length > 0 && (
        <section className="panel" style={{ marginBottom: 24 }} aria-label="Gifts for you">
          <h2 style={{ fontSize: 28 }}>You’ve received {gifts.length === 1 ? 'a gift' : `${gifts.length} gifts`}</h2>
          {gifts.map((g) => (
            <div key={g.id} className="line">
              <div className="m"><b>{naira(g.balanceKobo)} from {g.giftFrom}</b>{g.giftMessage && <span style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 17 }}>“{g.giftMessage}”</span>}</div>
              <button className="btn gold sm" onClick={() => { setClaiming(g); setErr(''); }}>Claim</button>
            </div>
          ))}
        </section>
      )}

      {mine === null ? <p className="hint">Loading your cards…</p> : mine.length === 0 ? (
        <div className="panel empty">You don’t have a card yet. <Link href="/wallet/buy/">Buy one</Link> or ask a friend for a gift.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,340px),1fr))', gap: 20 }}>
          {mine.map((c) => (
            <GiftCard key={c.id} href={`/wallet/card/?id=${c.id}`} number={c.number} amountKobo={c.balanceKobo}
              label={c.status === 'frozen' ? 'Frozen · contact Jesam' : 'Available balance'} dim={c.status === 'frozen'} from={c.giftFrom} />
          ))}
        </div>
      )}

      {sent.length > 0 && (
        <section className="panel" style={{ marginTop: 24 }} aria-label="Gifts you’ve sent">
          <h2 style={{ fontSize: 28 }}>Gifts you’ve sent</h2>
          {sentMsg && <p className="hint">{sentMsg}</p>}
          {sent.map((g) => (
            <div key={g.id} className="line">
              <div className="m"><b>{naira(g.amountKobo)} to {g.holderName}</b><span>{g.phoneHint} · {g.claimed ? 'Claimed' : 'Waiting to be claimed'}</span></div>
              {!g.claimed && <button className="btn ghost sm" onClick={() => resend(g.id)}>Remind them</button>}
            </div>
          ))}
        </section>
      )}

      {claiming && (
        <Dialog title="Claim your gift" onClose={() => setClaiming(null)}>
          <p className="hint" style={{ fontSize: 15 }}>{naira(claiming.balanceKobo)} from {claiming.giftFrom}. Choose a 4-digit PIN — you’ll type it at the counter to approve each purchase.</p>
          <form className="stack" onSubmit={claim}>
            <PinInput value={pin} onChange={setPin} label="New PIN" autoFocus autoComplete="new-password" />
            <PinInput value={pin2} onChange={setPin2} label="Type it again" autoComplete="new-password" />
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn" disabled={busy || pin.length !== 4 || pin2.length !== 4}>{busy ? 'Claiming…' : 'Claim gift'}</button>
          </form>
        </Dialog>
      )}
    </main>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['customer']}><Wallet /></Guard></>;
}
