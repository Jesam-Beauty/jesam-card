'use client';
import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, orderBy, query, limit } from 'firebase/firestore';
import { db, call, errText } from '@/lib/firebase';
import { Guard } from '@/lib/auth';
import { Header, Dialog, PinInput, PrintableCard } from '@/components/ui';
import Scanner from '@/components/Scanner';
import { naira, pretty, when, digits, ngPhone, TYPE_LABEL, METHOD_LABEL } from '@/lib/fmt';

const isLocked = (c) => !!(c.lockedUntil && c.lockedUntil.toMillis && c.lockedUntil.toMillis() > Date.now());

function Cards() {
  const [cards, setCards] = useState(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [scan, setScan] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => onSnapshot(query(collection(db, 'cards'), orderBy('createdAt', 'desc'), limit(5000)), (s) => setCards(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setCards([])), []);
  const list = useMemo(() => {
    if (!cards) return [];
    const t = q.trim().toLowerCase(); const n = digits(q);
    return cards.filter((c) => !t || c.holderName?.toLowerCase().includes(t) || (n && (c.number.includes(n) || c.holderPhone?.includes(n) || (c.previousNumbers || []).some((p) => p.includes(n))))).slice(0, 200);
  }, [cards, q]);

  function scanned(number) {
    setScan(false); setMsg('');
    const c = (cards || []).find((x) => x.number === number);
    if (c) return setOpen(c);
    const old = (cards || []).find((x) => (x.previousNumbers || []).includes(number));
    setMsg(old ? `That card (${pretty(number)}) was replaced. Showing the card it belongs to now.` : `No card with number ${pretty(number)}.`);
    if (old) setOpen(old);
  }

  return (
    <main>
      <div className="ph"><div><p className="eyebrow">Cards</p><h1 className="h1">Every card, every naira.</h1></div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number or phone" aria-label="Search cards" style={{ height: 46, border: '1px solid var(--ln)', borderRadius: 999, background: 'var(--sf)', padding: '0 18px', width: 'min(320px,100%)' }} />
          <button className="btn ghost sm" style={{ height: 46 }} onClick={() => { setScan(true); setMsg(''); }}>Scan card</button>
        </div>
      </div>
      {scan && <div className="panel" style={{ marginTop: 24, maxWidth: 520 }}><Scanner onResult={scanned} onClose={() => setScan(false)} /></div>}
      {msg && <p className="hint" style={{ marginTop: 16 }}>{msg}</p>}
      <div className="panel" style={{ marginTop: 24 }}>
        {cards === null ? <p className="hint">Loading…</p> : list.length === 0 ? <p className="empty">{q ? 'No cards match.' : 'No cards yet.'}</p> : (
          <div className="scroll"><table><thead><tr><th>Card</th><th>Holder</th><th>Status</th><th className="n">Loaded</th><th className="n">Spent</th><th className="n">Balance</th><th /></tr></thead>
            <tbody>{list.map((c) => (
              <tr key={c.id}><td style={{ whiteSpace: 'nowrap' }}>{pretty(c.number)}</td><td>{c.holderName}<div className="hint">{c.holderPhone}{c.giftFrom ? ` · gift from ${c.giftFrom}` : ''}{c.soldInStore ? ' · sold in store' : ''}</div></td>
                <td><span className={'pill ' + c.status}>{c.status}</span>{isLocked(c) && <> <span className="pill frozen">locked</span></>}</td><td className="n">{naira(c.loadedKobo)}</td><td className="n">{naira(c.spentKobo)}</td>
                <td className="n" style={{ fontWeight: 500 }}>{naira(c.balanceKobo)}</td><td className="n"><button className="btn ghost sm" onClick={() => setOpen(c)}>Open</button></td></tr>
            ))}</tbody></table></div>
        )}
      </div>
      {open && <CardDetail card={(cards || []).find((c) => c.id === open.id) || open} onClose={() => setOpen(null)} />}
    </main>
  );
}

const ACTION_TITLE = {
  status: (c) => (c.status === 'frozen' ? 'Unfreeze this card' : 'Freeze this card'),
  unlock: () => 'Unlock this card',
  pin: (c) => (c.status === 'unclaimed' ? 'Activate this gift at the counter' : 'Reset the PIN at the counter'),
  replace: () => 'Replace a lost or damaged card',
  holder: () => 'Change the holder’s name or phone',
};

function CardDetail({ card, onClose }) {
  const [hist, setHist] = useState(null);
  const [action, setAction] = useState(null); // {kind, entry?}
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState(true);
  const [pins, setPins] = useState({ a: '', b: '', id: false });
  const [holder, setHolder] = useState({ name: card.holderName, phone: card.holderPhone });
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [print, setPrint] = useState(false);
  const load = () => call('cardHistory', { cardId: card.id }).then(setHist).catch(() => setHist([]));
  useEffect(() => { load(); }, [card.id, card.balanceKobo]); // eslint-disable-line react-hooks/exhaustive-deps
  const reversed = new Set((hist || []).filter((h) => h.reversesEntryId).map((h) => h.reversesEntryId));
  const locked = isLocked(card);
  const start = (kind, entry) => { setAction({ kind, entry }); setErr(''); setNote(''); setReason(''); setRefund(true); setPins({ a: '', b: '', id: false }); setHolder({ name: card.holderName, phone: card.holderPhone }); };

  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const k = action.kind;
      if (k === 'status') { await call('setCardStatus', { cardId: card.id, status: card.status === 'frozen' ? 'active' : 'frozen', reason }); setNote(card.status === 'frozen' ? 'Card unfrozen.' : 'Card frozen.'); }
      if (k === 'unlock') { await call('unlockCard', { cardId: card.id, reason }); setNote('Card unlocked.'); }
      if (k === 'pin') {
        if (pins.a !== pins.b) throw new Error('The two PINs don’t match.');
        const r = await call('resetPinAtCounter', { cardId: card.id, newPin: pins.a, idChecked: pins.id });
        setNote(r.activated ? 'Gift activated with the customer’s PIN.' : 'New PIN set. The customer was sent an SMS.');
      }
      if (k === 'replace') { const r = await call('replaceCard', { cardId: card.id, reason }); setNote(`New card number ${pretty(r.number)}. The old number no longer works.`); setPrint(true); }
      if (k === 'holder') {
        if (!ngPhone(holder.phone)) throw new Error('Enter a valid Nigerian phone number.');
        await call('updateCardHolder', { cardId: card.id, holderName: holder.name, holderPhone: holder.phone, reason }); setNote('Holder details updated.');
      }
      if (k === 'reverse') {
        const isOnline = action.entry.method === 'paystack';
        const r = await call('reverseEntry', { entryId: action.entry.id, reason, refund: isOnline && refund });
        if (r.refund) setNote(r.refund.status === 'failed' ? `Reversed, but the Paystack refund failed (${r.refund.error}). Retry it in Finance › Paystack check, or refund in the Paystack dashboard.` : 'Reversed. Paystack is refunding the customer; it usually arrives within a few days.');
        else if (r.paystackRefundNeeded) setNote('Reversed. You chose not to refund through Paystack: if the customer should get their money back, refund them in the Paystack dashboard.');
        else setNote('Reversed.');
      }
      setAction(null); setReason(''); load();
    } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }
  async function resend() {
    setErr(''); setNote('');
    try { await call('resendGift', { cardId: card.id }); setNote('Gift SMS sent again.'); } catch (x) { setErr(errText(x)); }
  }

  const minReason = action?.kind === 'reverse' ? 10 : 5;
  const needsReason = ['status', 'unlock', 'replace', 'holder', 'reverse'].includes(action?.kind);
  const formOk = !busy && (!needsReason || reason.trim().length >= minReason) && (action?.kind !== 'pin' || (pins.id && pins.a.length === 4 && pins.b.length === 4));

  return (
    <Dialog title={pretty(card.number)} onClose={onClose}>
      <p className="hint" style={{ fontSize: 15 }}>{card.holderName} · {card.holderPhone} · <span className={'pill ' + card.status}>{card.status}</span>{locked && <> <span className="pill frozen">locked until {when(card.lockedUntil.toMillis())}</span></>}</p>
      {card.giftFrom && <p className="hint">Gift from {card.giftFrom}{card.giftMessage ? ` · “${card.giftMessage}”` : ''}</p>}
      {(card.previousNumbers || []).length > 0 && <p className="hint">Replaced numbers (no longer work): {card.previousNumbers.map(pretty).join(', ')}</p>}
      <div className="rcpt">
        <div><span className="hint">Loaded</span><span>{naira(card.loadedKobo)}</span></div>
        <div><span className="hint">Spent</span><span>{naira(card.spentKobo)}</span></div>
        <div><span className="hint">Corrections</span><span>{naira(card.reversedKobo || 0)}</span></div>
        <div><span className="eyebrow" style={{ margin: 0 }}>Balance</span><span className="nb">{naira(card.balanceKobo)}</span></div>
      </div>
      {note && <p className="hint okc" role="status">{note}</p>}
      {err && !action && <p className="err" role="alert">{err}</p>}
      {!action && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {card.status !== 'unclaimed' && <button className={'btn sm ' + (card.status === 'frozen' ? '' : 'danger')} onClick={() => start('status')}>{card.status === 'frozen' ? 'Unfreeze card' : 'Freeze card'}</button>}
          {locked && <button className="btn sm" onClick={() => start('unlock')}>Unlock</button>}
          {card.status !== 'frozen' && <button className="btn ghost sm" onClick={() => start('pin')}>{card.status === 'unclaimed' ? 'Activate gift…' : 'Reset PIN…'}</button>}
          {card.status === 'unclaimed' && <button className="btn ghost sm" onClick={resend}>Resend gift SMS</button>}
          <button className="btn ghost sm" onClick={() => start('replace')}>Replace card…</button>
          <button className="btn ghost sm" onClick={() => start('holder')}>Edit holder…</button>
          <button className="btn ghost sm" onClick={() => setPrint((p) => !p)}>{print ? 'Hide print view' : 'Print card'}</button>
        </div>
      )}
      {print && !action && <PrintableCard number={card.number} holderName={card.holderName} />}
      {action && (
        <form className="stack panel" onSubmit={submit}>
          <b>{action.kind === 'reverse' ? `Reverse ${TYPE_LABEL[action.entry.type].toLowerCase()} of ${naira(Math.abs(action.entry.amountKobo))}` : ACTION_TITLE[action.kind](card)}</b>
          {action.kind === 'reverse' && <p className="hint">This posts the opposite amount. The original stays on record, with your name and reason.</p>}
          {action.kind === 'reverse' && action.entry.method === 'paystack' && (
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 15 }}><input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2 }} />
              <span>Also refund {naira(action.entry.amountKobo)} to the customer through Paystack<br /><span className="hint">Paystack returns the money to the card or account they paid with.</span></span></label>
          )}
          {action.kind === 'replace' && <p className="hint">Use this when a card is lost, stolen or damaged. The card gets a new number at once; the old one stops working. The balance, PIN and history stay. The customer is sent an SMS.</p>}
          {action.kind === 'holder' && (
            <div className="row2">
              <label className="fld">Holder’s name<input value={holder.name} onChange={(e) => setHolder({ ...holder, name: e.target.value })} /></label>
              <label className="fld">Holder’s phone<input type="tel" value={holder.phone} onChange={(e) => setHolder({ ...holder, phone: e.target.value })} /></label>
            </div>
          )}
          {action.kind === 'holder' && holder.phone !== card.holderPhone && <p className="hint">Changing the phone moves the card to that number in the app. Both numbers get an SMS.</p>}
          {action.kind === 'pin' && (
            <>
              <p className="hint">The customer must be at the counter. Check their ID matches <b>{card.holderName}</b>, then hand them the device to type a new PIN. Staff must not see or choose the PIN.</p>
              <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 15 }}><input type="checkbox" checked={pins.id} onChange={(e) => setPins({ ...pins, id: e.target.checked })} style={{ width: 20, height: 20 }} /> I checked their ID and the name matches</label>
              <div className="row2">
                <PinInput value={pins.a} onChange={(v) => setPins({ ...pins, a: v })} label="Customer: new PIN" autoComplete="new-password" />
                <PinInput value={pins.b} onChange={(v) => setPins({ ...pins, b: v })} label="Type it again" autoComplete="new-password" />
              </div>
            </>
          )}
          {needsReason && <label className="fld">Reason (required, kept permanently)<textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} style={{ fontFamily: 'inherit', fontStyle: 'normal', fontSize: 16 }} /></label>}
          {err && <p className="err" role="alert">{err}</p>}
          <div style={{ display: 'flex', gap: 10 }}><button className="btn sm" disabled={!formOk}>{busy ? 'Working…' : 'Confirm'}</button><button type="button" className="btn ghost sm" onClick={() => { setAction(null); setErr(''); }}>Cancel</button></div>
        </form>
      )}
      <h3 style={{ fontSize: 22, marginTop: 8 }}>Ledger</h3>
      {hist === null ? <p className="hint">Loading…</p> : hist.length === 0 ? <p className="hint">No entries.</p> : hist.map((h) => (
        <div key={h.id} className="line" style={{ alignItems: 'flex-start' }}>
          <div className="m"><b>#{h.seq} {TYPE_LABEL[h.type]} · {METHOD_LABEL[h.method]}</b>
            <span>{when(h.at)}{h.branchName ? ` · ${h.branchName}` : ''}{h.performedByName ? ` · ${h.performedByName}` : ''}</span>
            {h.reason && <span>Reason: {h.reason}</span>}
            {h.type !== 'reversal' && !reversed.has(h.id) && !action && <button className="btn ghost sm" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={() => start('reverse', h)}>Reverse…</button>}
            {reversed.has(h.id) && <span className="badc">Reversed</span>}
          </div>
          <div className={'v ' + (h.amountKobo > 0 ? 'okc' : '')}>{h.amountKobo > 0 ? '+' : '−'}{naira(Math.abs(h.amountKobo))}<div className="hint">bal {naira(h.balanceAfterKobo)}</div></div>
        </div>
      ))}
    </Dialog>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['manager', 'owner']}><Cards /></Guard></>;
}
