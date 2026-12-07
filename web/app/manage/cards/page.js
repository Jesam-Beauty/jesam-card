'use client';
import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, orderBy, query, limit } from 'firebase/firestore';
import { db, call, errText } from '@/lib/firebase';
import { Guard } from '@/lib/auth';
import { Header, Dialog } from '@/components/ui';
import { naira, pretty, when, digits, TYPE_LABEL, METHOD_LABEL } from '@/lib/fmt';

function Cards() {
  const [cards, setCards] = useState(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  useEffect(() => onSnapshot(query(collection(db, 'cards'), orderBy('createdAt', 'desc'), limit(2000)), (s) => setCards(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setCards([])), []);
  const list = useMemo(() => {
    if (!cards) return [];
    const t = q.trim().toLowerCase(); const n = digits(q);
    return cards.filter((c) => !t || c.holderName?.toLowerCase().includes(t) || (n && (c.number.includes(n) || c.holderPhone?.includes(n)))).slice(0, 200);
  }, [cards, q]);

  return (
    <main>
      <div className="ph"><div><p className="eyebrow">Cards</p><h1 className="h1">Every card, every naira.</h1></div>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number or phone" aria-label="Search cards" style={{ height: 46, border: '1px solid var(--ln)', borderRadius: 999, background: 'var(--sf)', padding: '0 18px', width: 'min(320px,100%)' }} />
      </div>
      <div className="panel" style={{ marginTop: 24 }}>
        {cards === null ? <p className="hint">Loading…</p> : list.length === 0 ? <p className="empty">{q ? 'No cards match.' : 'No cards yet.'}</p> : (
          <div className="scroll"><table><thead><tr><th>Card</th><th>Holder</th><th>Status</th><th className="n">Loaded</th><th className="n">Spent</th><th className="n">Balance</th><th /></tr></thead>
            <tbody>{list.map((c) => (
              <tr key={c.id}><td style={{ whiteSpace: 'nowrap' }}>{pretty(c.number)}</td><td>{c.holderName}<div className="hint">{c.holderPhone}{c.giftFrom ? ` · gift from ${c.giftFrom}` : ''}</div></td>
                <td><span className={'pill ' + c.status}>{c.status}</span></td><td className="n">{naira(c.loadedKobo)}</td><td className="n">{naira(c.spentKobo)}</td>
                <td className="n" style={{ fontWeight: 500 }}>{naira(c.balanceKobo)}</td><td className="n"><button className="btn ghost sm" onClick={() => setOpen(c)}>Open</button></td></tr>
            ))}</tbody></table></div>
        )}
      </div>
      {open && <CardDetail card={cards.find((c) => c.id === open.id) || open} onClose={() => setOpen(null)} />}
    </main>
  );
}

function CardDetail({ card, onClose }) {
  const [hist, setHist] = useState(null);
  const [action, setAction] = useState(null); // {kind:'status'|'reverse', entry?}
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => call('cardHistory', { cardId: card.id }).then(setHist).catch(() => setHist([]));
  useEffect(() => { load(); }, [card.id, card.balanceKobo]); // eslint-disable-line react-hooks/exhaustive-deps
  const reversed = new Set((hist || []).filter((h) => h.reversesEntryId).map((h) => h.reversesEntryId));

  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      if (action.kind === 'status') await call('setCardStatus', { cardId: card.id, status: card.status === 'frozen' ? 'active' : 'frozen', reason });
      else {
        const r = await call('reverseEntry', { entryId: action.entry.id, reason });
        if (r.paystackRefundNeeded) alertRefund();
      }
      setAction(null); setReason(''); load();
    } catch (x) { setErr(errText(x)); }
    setBusy(false);
  }
  const [refundNote, setRefundNote] = useState(false);
  function alertRefund() { setRefundNote(true); }

  return (
    <Dialog title={pretty(card.number)} onClose={onClose}>
      <p className="hint" style={{ fontSize: 15 }}>{card.holderName} · {card.holderPhone} · <span className={'pill ' + card.status}>{card.status}</span></p>
      <div className="rcpt">
        <div><span className="hint">Loaded</span><span>{naira(card.loadedKobo)}</span></div>
        <div><span className="hint">Spent</span><span>{naira(card.spentKobo)}</span></div>
        <div><span className="hint">Corrections</span><span>{naira(card.reversedKobo || 0)}</span></div>
        <div><span className="eyebrow" style={{ margin: 0 }}>Balance</span><span className="nb">{naira(card.balanceKobo)}</span></div>
      </div>
      {refundNote && <p className="err">This reversed an online Paystack payment. Refund the customer in your Paystack dashboard too, so the books match.</p>}
      {card.status !== 'unclaimed' && !action && <button className={'btn sm ' + (card.status === 'frozen' ? '' : 'danger')} onClick={() => { setAction({ kind: 'status' }); setErr(''); }}>{card.status === 'frozen' ? 'Unfreeze card' : 'Freeze card'}</button>}
      {action && (
        <form className="stack panel" onSubmit={submit}>
          <b>{action.kind === 'status' ? (card.status === 'frozen' ? 'Unfreeze this card' : 'Freeze this card') : `Reverse ${TYPE_LABEL[action.entry.type].toLowerCase()} of ${naira(Math.abs(action.entry.amountKobo))}`}</b>
          {action.kind === 'reverse' && <p className="hint">This posts the opposite amount. The original stays on record, with your name and reason.</p>}
          <label className="fld">Reason (required, kept permanently)<textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} style={{ fontFamily: 'inherit', fontStyle: 'normal', fontSize: 16 }} /></label>
          {err && <p className="err" role="alert">{err}</p>}
          <div style={{ display: 'flex', gap: 10 }}><button className="btn sm" disabled={busy || reason.trim().length < (action.kind === 'status' ? 5 : 10)}>Confirm</button><button type="button" className="btn ghost sm" onClick={() => setAction(null)}>Cancel</button></div>
        </form>
      )}
      <h3 style={{ fontSize: 22, marginTop: 8 }}>Ledger</h3>
      {hist === null ? <p className="hint">Loading…</p> : hist.length === 0 ? <p className="hint">No entries.</p> : hist.map((h) => (
        <div key={h.id} className="line" style={{ alignItems: 'flex-start' }}>
          <div className="m"><b>#{h.seq} {TYPE_LABEL[h.type]} · {METHOD_LABEL[h.method]}</b>
            <span>{when(h.at)}{h.branchName ? ` · ${h.branchName}` : ''}{h.performedByName ? ` · ${h.performedByName}` : ''}</span>
            {h.reason && <span>Reason: {h.reason}</span>}
            {h.type !== 'reversal' && !reversed.has(h.id) && !action && <button className="btn ghost sm" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={() => { setAction({ kind: 'reverse', entry: h }); setErr(''); setReason(''); }}>Reverse…</button>}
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
