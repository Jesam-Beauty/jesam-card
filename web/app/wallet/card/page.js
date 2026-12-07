'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { doc, onSnapshot } from 'firebase/firestore';
import { db, call, errText } from '@/lib/firebase';
import { Guard } from '@/lib/auth';
import { Header, GiftCard, CardQR, Dialog, PinInput } from '@/components/ui';
import { naira, when, TYPE_LABEL, METHOD_LABEL, digits } from '@/lib/fmt';

function CardPage() {
  const id = useSearchParams().get('id');
  const [card, setCard] = useState(undefined);
  const [hist, setHist] = useState(null);
  const [topup, setTopup] = useState(false);
  const [amt, setAmt] = useState('10000');
  const [pinDlg, setPinDlg] = useState(false);
  const [pins, setPins] = useState({ old: '', a: '', b: '' });
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadHist = useCallback(() => { call('cardHistory', { cardId: id }).then(setHist).catch(() => setHist([])); }, [id]);
  useEffect(() => {
    if (!id) return;
    return onSnapshot(doc(db, 'cards', id), (s) => { setCard(s.exists() ? s.data() : null); loadHist(); }, () => setCard(null));
  }, [id, loadHist]);

  async function doTopup(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try { const r = await call('createPayment', { purpose: 'topup', cardId: id, amountNaira: Number(digits(amt)) }); window.location.assign(r.authorizationUrl); }
    catch (x) { setErr(errText(x)); setBusy(false); }
  }
  async function changePin(e) {
    e.preventDefault(); setErr('');
    if (pins.a !== pins.b) return setErr('The new PINs don’t match.');
    setBusy(true);
    try { await call('changePin', { cardId: id, oldPin: pins.old, newPin: pins.a }); setPinDlg(false); setPins({ old: '', a: '', b: '' }); setMsg('PIN changed.'); }
    catch (x) { setErr(errText(x)); }
    setBusy(false);
  }

  if (card === undefined) return <main><p className="hint">Loading…</p></main>;
  if (card === null) return <main><div className="panel empty">Card not found. <Link href="/wallet/">Back to my cards</Link></div></main>;
  const frozen = card.status === 'frozen';
  return (
    <main>
      <div className="split">
        <div className="stack">
          <div><p className="eyebrow"><Link href="/wallet/">My cards</Link> › Card</p><h1 className="h1">{naira(card.balanceKobo)} available</h1></div>
          {frozen && <p className="err">This card is frozen. Please contact Jesam Beauty.</p>}
          {msg && <p className="hint okc">{msg}</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button className="btn" disabled={frozen} onClick={() => { setTopup(true); setErr(''); }}>Top up</button>
            <button className="btn ghost" onClick={() => { setPinDlg(true); setErr(''); }}>Change PIN</button>
          </div>
          <section className="panel" aria-label="Activity">
            <h2 style={{ fontSize: 28 }}>Activity</h2>
            {hist === null ? <p className="hint">Loading…</p> : hist.length === 0 ? <p className="empty">No activity yet.</p> : hist.map((h) => (
              <div key={h.id} className="line">
                <div className="m"><b>{TYPE_LABEL[h.type]}{h.branchName ? ` · ${h.branchName}` : ''}</b><span>{when(h.at)} · {METHOD_LABEL[h.method]} · balance {naira(h.balanceAfterKobo)}</span></div>
                <div className={'v ' + (h.amountKobo > 0 ? 'okc' : '')}>{h.amountKobo > 0 ? '+' : '−'}{naira(Math.abs(h.amountKobo))}</div>
              </div>
            ))}
          </section>
        </div>
        <aside className="side">
          <GiftCard number={card.number} amountKobo={card.balanceKobo} label={frozen ? 'Frozen' : 'Available balance'} dim={frozen} from={card.giftFrom} />
          {!frozen && <CardQR number={card.number} />}
        </aside>
      </div>

      {topup && (
        <Dialog title="Top up" onClose={() => setTopup(false)}>
          <form className="stack" onSubmit={doTopup}>
            <div className="chips">{[5000, 10000, 20000, 50000].map((v) => <button type="button" key={v} className="chip" aria-pressed={Number(digits(amt)) === v} onClick={() => setAmt(String(v))}>{naira(v * 100)}</button>)}</div>
            <label className="fld">Amount (₦)<input inputMode="numeric" value={amt} onChange={(e) => setAmt(e.target.value)} /></label>
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn" disabled={busy}>{busy ? 'Opening Paystack…' : `Pay ${naira(Number(digits(amt)) * 100)}`}</button>
          </form>
        </Dialog>
      )}
      {pinDlg && (
        <Dialog title="Change PIN" onClose={() => setPinDlg(false)}>
          <form className="stack" onSubmit={changePin}>
            <PinInput value={pins.old} onChange={(v) => setPins({ ...pins, old: v })} label="Current PIN" autoFocus autoComplete="current-password" />
            <PinInput value={pins.a} onChange={(v) => setPins({ ...pins, a: v })} label="New PIN" autoComplete="new-password" />
            <PinInput value={pins.b} onChange={(v) => setPins({ ...pins, b: v })} label="New PIN again" autoComplete="new-password" />
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn" disabled={busy}>Save PIN</button>
          </form>
        </Dialog>
      )}
    </main>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['customer']}><Suspense fallback={null}><CardPage /></Suspense></Guard></>;
}
