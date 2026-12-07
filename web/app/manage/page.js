'use client';
import { useEffect, useState } from 'react';
import { call, errText } from '@/lib/firebase';
import { Guard } from '@/lib/auth';
import { Header } from '@/components/ui';
import { naira, when, daysAgo, today, TYPE_LABEL, METHOD_LABEL } from '@/lib/fmt';

const RANGES = [['Today', 0], ['7 days', 6], ['30 days', 29], ['90 days', 89]];

function Overview() {
  const [range, setRange] = useState(29);
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { setD(null); setErr(''); call('dashboard', { from: daysAgo(range), to: today() }).then(setD).catch((x) => setErr(errText(x))); }, [range]);
  const label = range === 0 ? 'today' : `last ${range + 1} days`;
  const bm = d ? Math.max(1, ...Object.values(d.byBranch)) : 1;
  return (
    <main>
      <div className="ph">
        <div><p className="eyebrow">Overview</p><h1 className="h1">Good day, Jesam.</h1></div>
        <div className="seg" role="group" aria-label="Period">{RANGES.map(([l, v]) => <button key={v} type="button" aria-pressed={range === v} onClick={() => setRange(v)}>{l}</button>)}</div>
      </div>
      {err && <p className="err">{err}</p>}
      {!d && !err && <p className="hint" style={{ marginTop: 16 }}>Loading…</p>}
      {d && (
        <>
          <div className="kpis">
            <div className="kpi hero"><span>Unspent balance (owed to customers)</span><b>{naira(d.liabilityKobo)}</b><small>{d.active} active · {d.unclaimed} unclaimed gifts · {d.frozen} frozen</small></div>
            <div className="kpi"><span>Loaded {label}</span><b>{naira(d.loadedKobo)}</b><small>{d.newCards} new cards · Paystack fees {naira(d.paystackFeesKobo)}</small></div>
            <div className="kpi"><span>Spent in store {label}</span><b>{naira(d.spentKobo)}</b><small>{d.purchases} purchases{d.purchases ? ` · avg ${naira(Math.round(d.spentKobo / d.purchases))}` : ''}</small></div>
            <div className="kpi"><span>Corrections {label}</span><b>{naira(Math.abs(d.reversalsKobo))}</b><small>Every correction is listed in Finance › Audit</small></div>
          </div>
          <div className="grid2">
            <div className="panel">
              <div className="ph"><h2>Latest transactions</h2></div>
              {d.recent.length === 0 ? <p className="empty">No transactions in this period.</p> : (
                <div className="scroll"><table><thead><tr><th>Time</th><th>Card</th><th>Customer</th><th>Type</th><th>Where · who</th><th className="n">Amount</th></tr></thead>
                  <tbody>{d.recent.map((e) => (
                    <tr key={e.id}><td>{when(e.at)}</td><td style={{ whiteSpace: 'nowrap' }}>•••• {e.number.slice(8)}</td><td>{e.holderName}</td>
                      <td><span className={'pill ' + e.type}>{TYPE_LABEL[e.type]}</span></td>
                      <td>{e.branchName || 'Online'}{e.performedByName ? ` · ${e.performedByName}` : ''}</td>
                      <td className={'n ' + (e.amountKobo > 0 ? 'okc' : '')}>{e.amountKobo > 0 ? '+' : '−'}{naira(Math.abs(e.amountKobo))}</td></tr>
                  ))}</tbody></table></div>
              )}
            </div>
            <div className="stack">
              <div className="panel"><h2 style={{ fontSize: 26, fontWeight: 600 }}>Spent by branch</h2>
                <div className="bars">{Object.keys(d.byBranch).length === 0 ? <p className="hint">No purchases yet.</p> : Object.entries(d.byBranch).sort((a, b) => b[1] - a[1]).map(([b, v]) => (
                  <div key={b}><div className="t"><span style={{ fontWeight: 500 }}>{b}</span><span>{naira(v)}</span></div><div className="tr"><i style={{ width: `${Math.round((v / bm) * 100)}%` }} /></div></div>
                ))}</div>
              </div>
              <div className="panel"><h2 style={{ fontSize: 26, fontWeight: 600 }}>Money in, by method</h2>
                {Object.keys(d.byMethod).length === 0 ? <p className="hint">None yet.</p> : Object.entries(d.byMethod).map(([m, v]) => <div key={m} className="ph" style={{ fontSize: 15 }}><span>{METHOD_LABEL[m]}</span><span>{naira(v)}</span></div>)}
              </div>
            </div>
          </div>
        </>
      )}
    </main>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['manager', 'owner']}><Overview /></Guard></>;
}
