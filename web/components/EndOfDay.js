'use client';
import { useEffect, useState } from 'react';
import { call, errText } from '@/lib/firebase';
import { naira, today, when, TYPE_LABEL, METHOD_LABEL } from '@/lib/fmt';

/** What was charged and collected on a day. Front desk sees only their own; managers see everyone. */
export default function EndOfDay() {
  const [day, setDay] = useState(today());
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { setData(null); setErr(''); call('endOfDay', { day }).then(setData).catch((x) => setErr(errText(x))); }, [day]);


  return (
    <div className="stack">
      <div className="ph"><h2>End of day</h2><input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} aria-label="Day" style={{ height: 42, borderRadius: 12, border: '1px solid var(--ln)', background: 'var(--bg)', padding: '0 12px' }} /></div>
      {err && <p className="err">{err}</p>}
      {!data && !err && <p className="hint">Loading…</p>}
      {data && (
        <>
          <div className="panel">
            <h3 style={{ fontSize: 22 }}>Money to hand over</h3>
            <p className="hint">Cash, POS and transfers taken at the counter for new cards and top-ups, minus anything a manager reversed. These must match what’s in the till and the bank.</p>
            {(data.handover || []).length === 0 ? <p className="hint">No money taken at the counter.</p> : (
              <div className="scroll"><table><thead><tr><th>Branch · staff</th><th className="n">Cash</th><th className="n">POS</th><th className="n">Transfer</th><th className="n">Total</th></tr></thead>
                <tbody>{data.handover.map((v) => <tr key={v.branch + v.staff}><td>{v.branch} · {v.staff}</td><td className="n">{naira(v.cash)}</td><td className="n">{naira(v.pos)}</td><td className="n">{naira(v.bank_transfer)}</td><td className="n" style={{ fontWeight: 500 }}>{naira(v.cash + v.pos + v.bank_transfer)}</td></tr>)}</tbody></table></div>
            )}
          </div>
          <div className="panel">
            <h3 style={{ fontSize: 22 }}>Summary</h3>
            {data.rows.length === 0 ? <p className="hint">No activity this day.</p> : (
              <div className="scroll"><table><thead><tr><th>Branch</th><th>Staff</th><th>Type</th><th>Method</th><th className="n">Count</th><th className="n">Total</th></tr></thead>
                <tbody>{data.rows.map((r, i) => <tr key={i}><td>{r.branch}</td><td>{r.staff}</td><td>{TYPE_LABEL[r.type]}</td><td>{METHOD_LABEL[r.method]}</td><td className="n">{r.count}</td><td className="n">{naira(Math.abs(r.totalKobo))}</td></tr>)}</tbody></table></div>
            )}
          </div>
          <div className="panel">
            <h3 style={{ fontSize: 22 }}>Every transaction</h3>
            {data.entries.length === 0 ? <p className="hint">None.</p> : (
              <div className="scroll"><table><thead><tr><th>Time</th><th>Card</th><th>Type</th><th>By</th><th className="n">Amount</th></tr></thead>
                <tbody>{data.entries.map((e) => <tr key={e.id}><td>{when(e.at)}</td><td style={{ whiteSpace: 'nowrap' }}>•••• {e.number.slice(8)}</td><td><span className={'pill ' + e.type}>{TYPE_LABEL[e.type]}</span>{e.reason && <div className="hint">{e.reason}</div>}</td><td>{e.staff}</td><td className={'n ' + (e.amountKobo > 0 ? 'okc' : '')}>{e.amountKobo > 0 ? '+' : '−'}{naira(Math.abs(e.amountKobo))}</td></tr>)}</tbody></table></div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
