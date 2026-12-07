'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { signOut } from 'firebase/auth';
import QRCode from 'qrcode';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/lib/auth';
import { naira, pretty } from '@/lib/fmt';

const TABS = {
  customer: [['/wallet/', 'My cards'], ['/wallet/buy/', 'Buy a card']],
  front_desk: [['/till/', 'Till'], ['/till/day/', 'My day']],
  manager: [['/manage/', 'Overview'], ['/manage/cards/', 'Cards'], ['/manage/finance/', 'Finance'], ['/manage/staff/', 'Staff'], ['/till/', 'Till']],
};
TABS.owner = TABS.manager;

export function Header() {
  const { user, role } = useAuth();
  const path = usePathname();
  const router = useRouter();
  const tabs = user ? TABS[role] || TABS.customer : [];
  return (
    <header className="top">
      <Link className="brand" href="/">
        <img className="lg-l" src="/emblem-black.png" alt="" />
        <img className="lg-d" src="/emblem-white.png" alt="" />
        <span><b>JESAM</b><small>GIFT CARD</small></span>
      </Link>
      {tabs.length > 0 && (
        <nav className="tabs" aria-label="Sections">
          {tabs.map(([href, label]) => <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>{label}</Link>)}
        </nav>
      )}
      {user && (
        <div className="who-am-i">
          <span>{user.phoneNumber || user.email}</span>
          <button className="btn ghost sm" onClick={async () => { await signOut(auth); router.replace('/'); }}>Sign out</button>
        </div>
      )}
    </header>
  );
}

export function GiftCard({ number, amountKobo, label, from, dim, href }) {
  const inner = (
    <>
      <div className="r"><div className="wm">JESAM<small>BEAUTY</small></div><img src="/emblem-white.png" alt="" /></div>
      <div className="r">
        <div><div className="lb">{label}</div><div className="amt">{naira(amountKobo)}</div></div>
        <div className="no">{from && <i>from {from}</i>}{number ? pretty(number) : 'JB •••• •••• ••••'}</div>
      </div>
    </>
  );
  const cls = 'gc' + (dim ? ' dim' : '');
  return href ? <Link className={cls} href={href}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

export function CardQR({ number }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL('JB:' + number, { width: 280, margin: 1, color: { dark: '#0E0D0C', light: '#FFFDF9' } }).then(setSrc); }, [number]);
  return (
    <div className="qr">
      {src ? <img src={src} alt={`QR code for card ${pretty(number)}`} /> : <div style={{ width: 140, height: 140 }} />}
      <div><strong>Pay in store</strong><p>Show this code at the counter. You’ll approve each purchase with your PIN.</p></div>
    </div>
  );
}

export function Tick() {
  return <div className="tick"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#D4B98C" strokeWidth="1.6" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></div>;
}

export function Dialog({ title, children, onClose }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div><h2 style={{ fontSize: 30 }}>{title}</h2>{children}</div>
    </div>
  );
}

export function PinInput({ value, onChange, label = 'PIN', autoFocus, autoComplete = 'off' }) {
  return (
    <label className="fld">{label}
      <input type="password" inputMode="numeric" maxLength={4} autoComplete={autoComplete} autoFocus={autoFocus}
        value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="••••" />
    </label>
  );
}

/** A credit-card-sized card face with the QR code, for printing on card stock or a card printer. */
export function PrintableCard({ number, holderName }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL('JB:' + number, { width: 360, margin: 1, color: { dark: '#0E0D0C', light: '#FFFFFF' } }).then(setSrc); }, [number]);
  function print() {
    document.body.classList.add('printing-card');
    const done = () => { document.body.classList.remove('printing-card'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 1000);
  }
  return (
    <div className="stack" style={{ alignItems: 'center' }}>
      <div className="print-card" aria-label={`Printable card ${pretty(number)}`}>
        <div className="pc-l">
          <div className="pc-wm">JESAM<small>BEAUTY GIFT CARD</small></div>
          <div className="pc-no">{pretty(number)}</div>
          {holderName && <div className="pc-name">{holderName}</div>}
          <div className="pc-note">Show at the counter · pay with your PIN</div>
        </div>
        {src && <img src={src} alt="" />}
      </div>
      <button type="button" className="btn ghost sm" onClick={print}>Print card</button>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="foot">
      <span>© {new Date().getFullYear()} Jesam Beauty</span>
      <Link href="/terms/">Card terms</Link>
      <Link href="/privacy/">Privacy</Link>
    </footer>
  );
}
