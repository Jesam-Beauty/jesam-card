'use client';
import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db, call, errText } from '@/lib/firebase';
import { Guard } from '@/lib/auth';
import { Header } from '@/components/ui';
import EndOfDay from '@/components/EndOfDay';
import { naira, when, today, daysAgo } from '@/lib/fmt';

const TABS = [['eod', 'End of day'], ['recon', 'Paystack check'], ['integrity', 'Ledger check'], ['export', 'Export'], ['audit', 'Audit log']];
const dateInput = { height: 42, borderRadius: 12, border: '1px solid var(--ln)', background: 'var(--bg)', padding: '0 12px' };

function Recon() {
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(today());
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [n, setN] = useState(0);
  const [msg, setMsg] = useState('');
  useEffect(() => { setD(null); setErr(''); call('reconciliation', { from, to }).then(setD).catch((x) => setErr(errText(x))); }, [from, to, n]);
  async function retry(reference) {
    setMsg('');
    try { const r = await call('retryRefund', { reference }); setMsg(r.ok ? 'Refund sent to Paystack.' : `Paystack refused the refund again: ${r.refund.error}`); setN((x) => x + 1); } catch (x) { setMsg(errText(x)); }
  }
  return (
    <div className="stack">
      <p className="hint" style={{ fontSize: 15 }}>Every Paystack payment against what was credited to cards. “Expected settlement” is what should reach Jesam’s bank from Paystack after fees and refunds — compare it with your Paystack settlement report.</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={dateInput} aria-label="From" /><input type="date" value={to} max={today()} onChange={(e) => setTo(e.target.value)} style={dateInput} aria-label="To" /></div>
      {err && <p className="err">{err}</p>}
      {!d && !err && <p className="hint">Loading…</p>}
      {d && <>
        <div className="kpis" style={{ margin: 0 }}>
          <div className="kpi"><span>Paid by customers</span><b>{naira(d.totals.paidKobo)}</b></div>
          <div className="kpi"><span>Credited to cards</span><b className={d.totals.paidKobo === d.totals.creditedKobo ? '' : 'badc'}>{naira(d.totals.creditedKobo)}</b></div>
          <div className="kpi"><span>Paystack fees</span><b>{naira(d.totals.feesKobo)}</b></div>
          {d.totals.refundedKobo > 0 && <div className="kpi"><span>Refunded</span><b>{naira(d.totals.refundedKobo)}</b></div>}
          <div className="kpi hero"><span>Expected settlement</span><b>{naira(d.totals.expectedSettlementKobo)}</b><small>{d.totals.problems ? `${d.totals.problems} item(s) need attention` : 'No problems found'}</small></div>
        </div>
        {msg && <p className="hint">{msg}</p>}
        <div className="panel"><div className="scroll"><table><thead><tr><th>Date</th><th>Reference</th><th>For</th><th>Status</th><th className="n">Paid</th><th className="n">Fee</th><th className="n">Credited</th><th>Refund</th><th>Problem</th></tr></thead>
          <tbody>{d.rows.length === 0 ? <tr><td colSpan={9} className="empty">No payments in this period.</td></tr> : d.rows.map((r) => (
            <tr key={r.reference}><td>{when(r.at)}</td><td style={{ fontSize: 12 }}>{r.reference}</td><td>{r.purpose === 'topup' ? 'Top-up' : 'New card'}</td><td><span className={'pill ' + r.status}>{r.status}</span></td>
              <td className="n">{naira(r.amountKobo)}</td><td className="n">{naira(r.feesKobo)}</td><td className="n">{naira(r.creditedKobo)}</td>
              <td>{r.refundStatus ? <span className={'pill ' + (r.refundStatus === 'failed' ? 'failed' : 'reversal')}>{r.refundStatus === 'failed' ? 'failed' : `${r.refundStatus} · ${naira(r.refundedKobo)}`}</span> : ''}</td>
              <td className="badc">{r.problem || ''}{r.refundStatus === 'failed' && <div><button className="btn ghost sm" style={{ marginTop: 6 }} onClick={() => retry(r.reference)}>Retry refund</button></div>}</td></tr>
          ))}</tbody></table></div></div>
      </>}
    </div>
  );
}

function Integrity() {
  const [runs, setRuns] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => onSnapshot(query(collection(db, 'integrityChecks'), orderBy('checkedAt', 'desc'), limit(10)), (s) => setRuns(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setRuns([])), []);
  async function run() { setBusy(true); setErr(''); try { await call('runIntegrityCheck'); } catch (x) { setErr(errText(x)); } setBusy(false); }
  const last = runs?.[0];
  return (
    <div className="stack">
      <p className="hint" style={{ fontSize: 15 }}>Recomputes every card from its full history and checks each entry’s fingerprint. If any record was altered or removed, it shows here. This also runs automatically every night at 11:30pm and texts the owner if anything is wrong.</p>
      <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={run} disabled={busy}>{busy ? 'Checking every card…' : 'Run check now'}</button>
      {err && <p className="err">{err}</p>}
      {last && (
        <div className="panel">
          <h3 style={{ fontSize: 24 }} className={last.ok ? 'okc' : 'badc'}>{last.ok ? 'All records check out' : `${last.problems.length} problem(s) found`}</h3>
          <p className="hint">{when(Date.parse(last.checkedAt))} · {last.cards} cards · {last.entries} entries · total owed to customers {naira(last.liabilityKobo)}{last.nightly ? ' · nightly run' : ''}</p>
          {!last.ok && <div className="scroll"><table><thead><tr><th>Card</th><th>Entry</th><th>Problem</th></tr></thead><tbody>{last.problems.map((p, i) => <tr key={i}><td>{p.card}</td><td style={{ fontSize: 12 }}>{p.entry || '—'}</td><td>{p.problem}</td></tr>)}</tbody></table></div>}
        </div>
      )}
      {runs && runs.length > 1 && <p className="hint">Earlier: {runs.slice(1).map((r) => `${when(Date.parse(r.checkedAt))} ${r.ok ? '✓' : '✗'}`).join(' · ')}</p>}
    </div>
  );
}

function Export() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function go() {
    setBusy(true); setMsg('');
    try {
      const r = await call('exportLedger', { from, to });
      const url = URL.createObjectURL(new Blob(['﻿' + r.csv], { type: 'text/csv' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `jesam-ledger-${from}-to-${to}.csv` });
      a.click(); URL.revokeObjectURL(url);
      setMsg(`Downloaded ${r.rows} entries.`);
    } catch (x) { setMsg(errText(x)); }
    setBusy(false);
  }
  return (
    <div className="stack">
      <p className="hint" style={{ fontSize: 15 }}>The full ledger as a spreadsheet for your accountant: every entry with its date, card, staff, branch, balances, reason and fingerprint. Each export is recorded in the audit log.</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={dateInput} aria-label="From" /><input type="date" value={to} max={today()} onChange={(e) => setTo(e.target.value)} style={dateInput} aria-label="To" /></div>
      <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={go} disabled={busy}>{busy ? 'Preparing…' : 'Download CSV'}</button>
      {msg && <p className="hint">{msg}</p>}
    </div>
  );
}

function Audit() {
  const [rows, setRows] = useState(null);
  useEffect(() => onSnapshot(query(collection(db, 'audit'), orderBy('at', 'desc'), limit(300)), (s) => setRows(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setRows([])), []);
  return (
    <div className="stack">
      <p className="hint" style={{ fontSize: 15 }}>Who did what, and when: card lookups, wrong PINs, freezes, corrections, staff changes, settings changes and exports. Nobody can edit or delete these.</p>
      <div className="panel"><div className="scroll"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead>
        <tbody>{rows === null ? <tr><td colSpan={4} className="hint">Loading…</td></tr> : rows.map((r) => (
          <tr key={r.id}><td style={{ whiteSpace: 'nowrap' }}>{when(r.at.toMillis())}</td><td>{r.actorName}</td><td>{r.action.replace(/_/g, ' ')}</td>
            <td style={{ fontSize: 13 }}>{Object.entries(r.details || {}).filter(([, v]) => v !== null && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(' · ')}</td></tr>
        ))}</tbody></table></div></div>
    </div>
  );
}

function Finance() {
  const [tab, setTab] = useState('eod');
  return (
    <main>
      <p className="eyebrow">Finance</p>
      <h1 className="h1">Open books.</h1>
      <div className="seg" role="tablist" style={{ margin: '24px 0', overflowX: 'auto' }}>{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'eod' && <EndOfDay />}
      {tab === 'recon' && <Recon />}
      {tab === 'integrity' && <Integrity />}
      {tab === 'export' && <Export />}
      {tab === 'audit' && <Audit />}
    </main>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['manager', 'owner']}><Finance /></Guard></>;
}
