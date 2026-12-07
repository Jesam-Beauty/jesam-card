'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth, homeFor } from '@/lib/auth';
import { Header, GiftCard } from '@/components/ui';

export default function Home() {
  const { loading, user, role } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!loading && user) router.replace(homeFor(role)); }, [loading, user, role, router]);
  return (
    <>
      <Header />
      <main>
        <div className="split">
          <div>
            <p className="eyebrow">The Jesam Gift Card</p>
            <h1 className="h1">Give the gift of <em>beautiful</em> hair.</h1>
            <p className="lede">Load any amount, spend it at any Jesam Beauty store, and top it up whenever you like. Every purchase comes straight off your balance, and you get an SMS receipt each time.</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              <Link className="btn" href="/login/">Sign in with your phone</Link>
              <Link className="btn ghost" href="/login/">Received a gift? Claim it</Link>
            </div>
            <p className="hint" style={{ marginTop: 28 }}>Jesam staff: <Link href="/staff/login/">sign in here</Link>.</p>
          </div>
          <aside className="side"><GiftCard amountKobo={2500000} label="Gift card" /></aside>
        </div>
      </main>
    </>
  );
}
