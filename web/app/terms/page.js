import Link from 'next/link';
import { Header } from '@/components/ui';

export const metadata = { title: 'Card terms · Jesam Gift Card' };

// Plain-language card terms. Items in [brackets] must be completed by Jesam Beauty,
// and the whole page should be reviewed by a lawyer before launch.
export default function Terms() {
  return (
    <>
      <Header />
      <main className="legal">
        <p className="eyebrow">Card terms</p>
        <h1 className="h1">Jesam Gift Card terms</h1>
        <p className="ph-note">Draft for review. Last updated [date]. Issued by [Jesam Beauty legal name], RC [number], [registered address].</p>

        <h2>1. What the card is</h2>
        <p>The Jesam Gift Card is a prepaid card for buying products and services at Jesam Beauty stores. The balance is shown in naira in the app, and every purchase is taken from it.</p>

        <h2>2. Loading and topping up</h2>
        <ul>
          <li>You can load or top up a card online with Paystack, or at the counter with cash, POS or bank transfer.</li>
          <li>The minimum first load, minimum top-up and maximum balance are shown when you pay and may change from time to time.</li>
          <li>Money is added to the card only once the payment is confirmed.</li>
        </ul>

        <h2>3. Spending</h2>
        <ul>
          <li>Show your card or its QR code at the counter and type your 4-digit PIN to approve each purchase. You get an SMS receipt.</li>
          <li>If a purchase costs more than the balance, pay the difference another way.</li>
          <li>The balance can’t be exchanged for cash, except where the law requires it or as set out in section 7.</li>
        </ul>

        <h2>4. Your PIN and security</h2>
        <ul>
          <li>Keep your PIN secret. Jesam staff will never ask you to tell them your PIN; you type it yourself.</li>
          <li>After [5] wrong PINs the card locks for a short time to protect your money.</li>
          <li>If you forget your PIN, reset it in the app after confirming an SMS code, or at any store with your ID.</li>
          <li>If you see a transaction you didn’t make, call us at once on [phone number].</li>
        </ul>

        <h2>5. Gifts</h2>
        <ul>
          <li>A gift card belongs to the person it was sent to. They claim it by signing in with the phone number it was sent to, or at a store with their ID.</li>
          <li>Unclaimed gifts stay available. [State any period after which unclaimed gifts are handled differently.]</li>
        </ul>

        <h2>6. Lost or stolen cards</h2>
        <p>Tell us as soon as possible. We can freeze the card and issue a replacement with the same balance. We aren’t responsible for purchases approved with the correct PIN before you told us.</p>

        <h2>7. Refunds and corrections</h2>
        <ul>
          <li>Card purchases follow Jesam Beauty’s normal returns policy; refunds of card purchases go back onto the card.</li>
          <li>If we take money by mistake, we correct it. Corrections are recorded permanently and shown in your card history.</li>
          <li>[State whether and how an unused balance can be refunded, e.g. within [14] days of an online purchase.]</li>
        </ul>

        <h2>8. Expiry</h2>
        <p>[State whether card balances expire. If they don’t, say so: “Your balance does not expire.”]</p>

        <h2>9. Changes and contact</h2>
        <p>We may update these terms and will show the new version here. Questions: [email] · [phone] · [address]. See also our <Link href="/privacy/">privacy notice</Link>.</p>
      </main>
    </>
  );
}
