import Link from 'next/link';
import { Header } from '@/components/ui';

export const metadata = { title: 'Privacy · Jesam Gift Card' };

// Privacy notice for the gift card app (Nigeria Data Protection Act 2023).
// Items in [brackets] must be completed by Jesam Beauty and reviewed by a lawyer.
export default function Privacy() {
  return (
    <>
      <Header />
      <main className="legal">
        <p className="eyebrow">Privacy</p>
        <h1 className="h1">How we use your information</h1>
        <p className="ph-note">Draft for review. Last updated [date]. Data controller: [Jesam Beauty legal name], [address]. Contact: [privacy email].</p>

        <h2>What we collect</h2>
        <ul>
          <li><b>Your phone number</b>, to sign you in and send receipts, gift messages and security alerts by SMS.</li>
          <li><b>Your name</b>, and optionally your email for payment receipts.</li>
          <li><b>Card activity</b>: loads, top-ups, purchases, the store and staff member involved, and when.</li>
          <li><b>For gifts</b>: the recipient’s name, phone number and your message, so we can deliver the gift.</li>
          <li>We never see or store your bank card details; Paystack handles online payments. Your PIN is stored only in scrambled (hashed) form that no one can read.</li>
        </ul>

        <h2>Why we use it</h2>
        <p>To run your card (our contract with you), to prevent fraud and keep accurate accounts (our legitimate interests and legal obligations), and to meet tax and accounting rules.</p>

        <h2>Who we share it with</h2>
        <ul>
          <li>Google Firebase (secure hosting and sign-in), Vercel (website hosting), Paystack (online payments) and Termii (SMS delivery), only as needed to provide the service.</li>
          <li>Authorities when the law requires it. We don’t sell your information or use it for third-party advertising.</li>
        </ul>

        <h2>How long we keep it</h2>
        <p>Card transactions are kept for [6] years for accounting and tax purposes. [State other retention periods.]</p>

        <h2>Your rights</h2>
        <p>You can ask to see, correct or delete your information, object to how it’s used, or complain to the Nigeria Data Protection Commission. Some records (such as transactions) must be kept by law. Contact [privacy email].</p>

        <p>See also the <Link href="/terms/">card terms</Link>.</p>
      </main>
    </>
  );
}
