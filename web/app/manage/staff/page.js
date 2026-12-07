'use client';
import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { db, call, errText } from '@/lib/firebase';
import { Guard, useAuth } from '@/lib/auth';
import { Header } from '@/components/ui';
import { naira } from '@/lib/fmt';

function Staff() {
  const { role, user } = useAuth();
  const isOwner = role === 'owner';
  const [staff, setStaff] = useState(null);
  const [branches, setBranches] = useState([]);
  const [settings, setSettings] = useState(null);
  const [f, setF] = useState({ name: '', email: '', password: '', role: 'front_desk', branchId: '' });
  const [branchName, setBranchName] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const a = onSnapshot(query(collection(db, 'users'), where('role', 'in', ['front_desk', 'manager', 'owner'])), (s) => setStaff(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setStaff([]));
    const b = onSnapshot(collection(db, 'branches'), (s) => setBranches(s.docs.map((d) => ({ id: d.id, ...d.data() }))));
    const c = onSnapshot(doc(db, 'settings/app'), (s) => setSettings(s.data() || {}));
    return () => { a(); b(); c(); };
  }, []);
  const bname = (id) => branches.find((b) => b.id === id)?.name || '—';

  async function run(fn) { setErr(''); setMsg(''); setBusy(true); try { await fn(); } catch (x) { setErr(errText(x)); } setBusy(false); }
  const add = (e) => { e.preventDefault(); run(async () => { await call('createStaff', f); setMsg(`${f.name} can now sign in with ${f.email}. Share the password privately.`); setF({ ...f, name: '', email: '', password: '' }); }); };

  return (
    <main>
      <p className="eyebrow">Staff & settings</p>
      <h1 className="h1">The team.</h1>
      {msg && <p className="hint okc" style={{ marginTop: 16 }}>{msg}</p>}
      {err && <p className="err" style={{ marginTop: 16 }} role="alert">{err}</p>}
      <div className="grid2" style={{ marginTop: 24 }}>
        <div className="panel">
          <h2 style={{ fontSize: 26, fontWeight: 600 }}>Staff accounts</h2>
          {staff === null ? <p className="hint">Loading…</p> : (
            <div className="scroll"><table><thead><tr><th>Name</th><th>Role</th><th>Branch</th><th>Status</th><th /></tr></thead>
              <tbody>{staff.map((s) => (
                <tr key={s.id}><td>{s.name}<div className="hint">{s.email}</div></td><td>{s.role.replace('_', ' ')}</td>
                  <td>{s.role === 'owner' ? (s.id === user.uid ? (
                    <select value={s.branchId || ''} disabled={busy} onChange={(e) => run(() => call('setMyBranch', { branchId: e.target.value }))} aria-label="Branch you work at" style={{ height: 36, borderRadius: 10, border: '1px solid var(--ln)', background: 'var(--bg)' }}>
                      <option value="" disabled>Choose</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>) : '—') : (
                    <select value={s.branchId || ''} disabled={busy || (s.role === 'manager' && !isOwner)} onChange={(e) => run(() => call('updateStaff', { uid: s.id, branchId: e.target.value }))} aria-label={`Branch for ${s.name}`} style={{ height: 36, borderRadius: 10, border: '1px solid var(--ln)', background: 'var(--bg)' }}>
                      <option value="" disabled>Choose</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>)}</td>
                  <td><span className={'pill ' + (s.active === false ? 'frozen' : 'active')}>{s.active === false ? 'disabled' : 'active'}</span></td>
                  <td className="n">{s.role !== 'owner' && (s.role !== 'manager' || isOwner) && <button className={'btn sm ' + (s.active === false ? 'ghost' : 'danger')} disabled={busy} onClick={() => run(() => call('updateStaff', { uid: s.id, active: s.active === false }))}>{s.active === false ? 'Enable' : 'Disable'}</button>}</td></tr>
              ))}</tbody></table></div>
          )}
        </div>
        <form className="panel" onSubmit={add}>
          <h2 style={{ fontSize: 26, fontWeight: 600 }}>Add staff</h2>
          <label className="fld">Full name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="fld">Email (their login)<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="fld">Temporary password (10+ characters)<input type="text" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          <div className="row2">
            <label className="fld">Role<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="front_desk">Front desk</option>{isOwner && <option value="manager">Manager</option>}</select></label>
            <label className="fld">Branch<select value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}><option value="">Choose</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
          </div>
          <p className="hint">Front desk can only use the till. Managers can also see finance, freeze cards and make corrections.</p>
          <button className="btn" disabled={busy}>Create account</button>
        </form>
      </div>

      {isOwner && (
        <div className="grid2">
          <div className="panel">
            <h2 style={{ fontSize: 26, fontWeight: 600 }}>Branches</h2>
            <p>{branches.map((b) => b.name).join(' · ') || 'None yet.'}</p>
            <form style={{ display: 'flex', gap: 10 }} onSubmit={(e) => { e.preventDefault(); run(async () => { await call('addBranch', { name: branchName }); setBranchName(''); }); }}>
              <input value={branchName} onChange={(e) => setBranchName(e.target.value)} placeholder="New branch name" aria-label="New branch name" style={{ flex: 1, height: 44, borderRadius: 12, border: '1px solid var(--ln)', background: 'var(--bg)', padding: '0 12px' }} />
              <button className="btn sm" disabled={busy}>Add</button>
            </form>
          </div>
          {settings && <Limits settings={settings} run={run} busy={busy} />}
        </div>
      )}
    </main>
  );
}

function Limits({ settings, run, busy }) {
  const s = { minLoadKobo: 500000, minTopupKobo: 100000, maxBalanceKobo: 50000000, pinMaxAttempts: 5, pinLockMinutes: 30, allowSelfPinReset: true, ...settings };
  const [v, setV] = useState({ minLoad: s.minLoadKobo / 100, minTopup: s.minTopupKobo / 100, maxBal: s.maxBalanceKobo / 100, tries: s.pinMaxAttempts, lock: s.pinLockMinutes, selfReset: s.allowSelfPinReset !== false });
  const save = (e) => { e.preventDefault(); run(() => call('updateSettings', { minLoadKobo: Number(v.minLoad) * 100, minTopupKobo: Number(v.minTopup) * 100, maxBalanceKobo: Number(v.maxBal) * 100, pinMaxAttempts: Number(v.tries), pinLockMinutes: Number(v.lock), allowSelfPinReset: v.selfReset })); };
  const field = (k, label) => <label className="fld">{label}<input inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/\D/g, '') })} /></label>;
  return (
    <form className="panel" onSubmit={save}>
      <h2 style={{ fontSize: 26, fontWeight: 600 }}>Card rules</h2>
      <div className="row2">{field('minLoad', 'Minimum first load (₦)')}{field('minTopup', 'Minimum top-up (₦)')}</div>
      {field('maxBal', 'Maximum balance per card (₦)')}
      <div className="row2">{field('tries', 'Wrong PINs before lock (3–10)')}{field('lock', 'Lock time (minutes)')}</div>
      <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 15 }}><input type="checkbox" checked={v.selfReset} onChange={(e) => setV({ ...v, selfReset: e.target.checked })} style={{ width: 20, height: 20, marginTop: 2 }} />
        <span>Customers can reset a forgotten PIN in the app<br /><span className="hint">They must confirm a fresh SMS code first, and get an SMS when it changes. Turn off to require a store visit with ID.</span></span></label>
      <p className="hint">Now: {naira(s.minLoadKobo)} min load · {naira(s.maxBalanceKobo)} max. Changes are recorded in the audit log.</p>
      <button className="btn" disabled={busy}>Save rules</button>
    </form>
  );
}

export default function Page() {
  return <><Header /><Guard roles={['manager', 'owner']}><Staff /></Guard></>;
}
