# Jesam Beauty Gift Card

A reloadable gift card for Jesam Beauty: customers buy, gift and top up cards online with Paystack and pay with them in store. The front desk scans and charges at the till, and management sees every naira.

Built on **Firebase** (Auth, Firestore, Cloud Functions), **Vercel** (website hosting), **Paystack** (payments) and **Termii** (SMS receipts and gift messages).

---

## Who sees what

| Person | Signs in with | Sees |
|---|---|---|
| Customer | Phone number + SMS code | **My cards**: balance, QR code, history, top up, change PIN, reset a forgotten PIN (after a fresh SMS code), claim gifts, see gifts they've sent and remind the recipient. Cards bought for them at a counter appear automatically. **Buy a card**: for themselves or as a gift. |
| Front desk | Email + password (created by the owner) | **Till**: scan or type a card, charge a purchase (the customer enters their PIN), take an in-store top-up, **sell a new card to a walk-in customer** (for themselves or as a gift) and print it. **My day**: their own takings. |
| Manager | Email + password (created by the owner) | Overview; **Cards**: scan or search, freeze, unlock, reset a PIN or activate a gift at the counter (after checking ID), replace a lost card, change the holder's name or phone, resend a gift SMS, print a card, corrections with optional **Paystack refund**; Finance; Staff (front desk only); Till at any branch |
| Owner | Email + password | Everything, plus adding managers and branches and changing card rules. Chooses the branch they're working at to use the till. |

## How money is kept honest

1. **Only the server moves money.** Phones and tills can't write to cards, the ledger, payments or the audit log; the database rules (`firestore.rules`) block it. Every change goes through a Cloud Function in a single all-or-nothing transaction.
2. **Kobo, not decimals.** Every amount is stored as a whole number of kobo, so there are no rounding errors.
3. **An append-only ledger.** Every load, top-up, purchase and correction is a permanent entry. Its ID is its reference, so a retry or a double tap can never post twice.
4. **Fingerprinted history.** Each entry stores a SHA-256 fingerprint of itself plus the previous entry, so each card's history is a chain. If anyone edits or deletes a record directly in the database, the **Ledger check** finds it. The check runs automatically every night at 23:30 Lagos time and texts the owner if anything is wrong.
5. **The balance always equals the history.** The card's balance is updated in the same transaction as its ledger entry, and the nightly check recomputes every balance from scratch.
6. **Paystack is verified server-to-server.** A card is credited only after the server asks Paystack directly. The amount must match exactly, in NGN, and is credited once per reference. Webhooks must carry a valid Paystack signature. A job runs every 15 minutes to settle any payment the customer's browser didn't finish.
7. **Corrections never erase anything.** Only a manager or the owner can reverse an entry, and they must give a written reason. The reversal posts the opposite amount, and the original stays visible. An entry can be reversed only once. Reversing an online payment can refund the customer through Paystack in the same step; the card is debited first so the money can't be spent twice, and a failed refund is flagged in **Paystack check** with a **Retry** button.
7a. **Money received is never lost.** If an online payment would take a card past the maximum balance (two top-ups paid at once), it's still credited and flagged in the audit log rather than left uncredited.
8. **PINs are protected.** PINs are hashed with bcrypt and stored where no app can read them. Five wrong PINs lock the card for 30 minutes (configurable), and every wrong attempt is logged. Staff never choose a customer's PIN: at the counter the customer types it on the device. A forgotten PIN is reset either in the app after a fresh SMS code (the owner can switch this off) or at the counter by a manager after checking ID. Either way the customer gets an SMS.
9. **Everything is audited.** Card lookups, wrong PINs, freezes, corrections, staff changes, rule changes and exports all go to an audit log that nobody can edit.
10. **Daily reconciliation.**
    - **End of day** shows each staff member's cash, POS and transfer takings (new cards and top-ups) to hand over, net of any manager corrections.
    - **Paystack check** compares every online payment with what was credited and refunded, and shows the expected settlement after fees and refunds.
    - **Export** downloads the full ledger as a CSV for the accountant.
11. **Receipts and alerts:** the customer gets an SMS for every purchase and top-up, ending with "Not you? Call us now", and for every PIN reset, card replacement or phone-number change.
12. **Lost cards.** A manager replaces the card: it gets a new number at once and the old number is refused at the till. The balance, PIN and history stay.

> **Accounting note:** money loaded onto cards is owed to customers until it's spent, so it's a **liability** (deferred revenue), not sales. The Overview shows it as "Unspent balance". Revenue is recognised when a card is used in store. Confirm the treatment with your accountant.

---

## Accounts you need

1. **Firebase project** on the **Blaze (pay-as-you-go)** plan, which Cloud Functions and scheduled jobs require. Set a budget alert in Google Cloud Billing.
2. **Paystack business account** with live keys. This needs your CAC documents and settlement bank account.
3. **Termii account** with an approved sender ID (e.g. `JesamBeauty`) and some credit. Note the **Base URL** shown on your Termii dashboard.
4. **Vercel account** (the free Hobby plan is for non-commercial use, so a business should use **Pro**). It hosts the website only; everything that moves money runs on Firebase.
5. **A domain** such as `gift.jesambeauty.com`.

## Setup, step by step

You need Node.js 22 and the Firebase CLI (`npm i -g firebase-tools`).

### 1. Create the Firebase project
- In the Firebase console, create the project and upgrade it to **Blaze**.
- **Firestore:** create the database in production mode. Use the location `europe-west1` or the nearest available to Nigeria, and keep it consistent with the functions region.
- **Authentication › Sign-in method:** enable **Phone** and **Email/Password**.
- **Authentication › Settings › Authorized domains:** add your domain and your Vercel address (e.g. `jesam-card.vercel.app`). Sign-in is refused on any domain not listed.
- **Project settings › Your apps:** add a **Web app** and copy its config.

### 2. Configure
```bash
firebase login
firebase use --add            # pick your project
cp web/.env.example web/.env.local   # paste the web app config values
```
Set the server secrets. They're stored in Google Secret Manager, never in code:
```bash
firebase functions:secrets:set PAYSTACK_SECRET_KEY   # sk_live_... (use sk_test_... first)
firebase functions:secrets:set TERMII_API_KEY
```
Create `functions/.env` for the non-secret settings:
```
APP_URL=https://gift.jesambeauty.com
OWNER_EMAIL=owner@jesambeauty.com
OWNER_PHONE=+2348030000000
TERMII_BASE_URL=https://YOUR-BASE-URL.api.termii.com
TERMII_SENDER_ID=JesamBeauty
```

### 3. Deploy the server (Firebase)
```bash
cd functions && npm install && cd ..
firebase deploy --only firestore,functions
```
This publishes the database rules and indexes and the Cloud Functions. (`firebase.json` still has a `hosting` section, used only by the local emulators. Don't run a plain `firebase deploy`; the website lives on Vercel.)

### 4. Deploy the website (Vercel)
1. In Vercel, choose **Add New › Project** and import the `jesam-card` GitHub repository.
2. Set **Root Directory** to `web`. Vercel detects Next.js; leave the build settings at their defaults.
3. Under **Environment Variables**, add the values from Firebase console › Project settings › Your apps:
   ```
   NEXT_PUBLIC_FIREBASE_API_KEY
   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN       your-project.firebaseapp.com
   NEXT_PUBLIC_FIREBASE_PROJECT_ID
   NEXT_PUBLIC_FIREBASE_APP_ID
   NEXT_PUBLIC_FUNCTIONS_REGION           europe-west1
   ```
   Don't set `NEXT_PUBLIC_USE_EMULATORS`. These values are public by design (they end up in the browser); the database rules and functions are what protect the data.
4. Click **Deploy**. If a variable is missing, the build stops with "Firebase web config is missing".
5. Every push to the production branch (`main`) redeploys the site automatically; other branches get preview URLs. Preview URLs aren't in Firebase's authorized domains, so sign-in only works on the production address.

The security headers (no framing, camera allowed for the QR scanner) are set in `web/vercel.json`.

### 5. Connect your domain and Paystack
- **Domain:** in **Vercel › Project › Settings › Domains**, add `gift.jesambeauty.com` and follow the DNS steps. Add the same domain to **Firebase › Authentication › Authorized domains**.
- **APP_URL:** set `APP_URL` in `functions/.env` to the website address (the custom domain, or the `.vercel.app` address until it's ready) and run `firebase deploy --only functions`. Paystack sends customers back to `APP_URL/wallet/paid/`, and SMS messages link to it.
- **Paystack webhook:** in **Paystack › Settings › API Keys & Webhooks**, set the webhook URL to
  ```
  https://europe-west1-<your-project-id>.cloudfunctions.net/paystackWebhook
  ```
  `firebase deploy` prints the exact URL. You don't need to set a callback URL; the app sends it with each payment. The same webhook receives Paystack's refund updates (`refund.processed`, `refund.failed`).

### 6. Create the owner and staff
1. In **Firebase console › Authentication › Users › Add user**, create the owner with the `OWNER_EMAIL` address and a strong password.
2. Go to `/staff/login/`, sign in, and press **Set up as owner**. This works once only.
3. In **Manage › Staff**, add branches (e.g. Lekki, Ikeja, Abuja) and adjust the card rules if needed.
4. Add front desk staff and managers, each with their branch. Share passwords privately, and ask staff to reset them with "Forgot password?".

### 7. Test before going live
Use Paystack **test keys** (`sk_test_…`) first.
- [ ] Buy a card for yourself with a test card. Check the SMS and balance.
- [ ] Send a gift to a second phone. Sign in with it, claim the gift and set a PIN.
- [ ] At the till, scan the QR code, charge ₦8,000 and enter the PIN. Check the SMS and new balance.
- [ ] Try a wrong PIN, and try charging more than the balance. Both must be refused.
- [ ] Do a cash top-up and check it appears in **My day**.
- [ ] As a manager, reverse a charge with a reason and check the audit log.
- [ ] Run **Finance › Ledger check**. It must say "All records check out".
- [ ] Check **Finance › Paystack check**: paid must equal credited.

Then switch to the live key (`firebase functions:secrets:set PAYSTACK_SECRET_KEY`, then `firebase deploy --only functions`) and do one real ₦5,000 purchase end to end.

## Day-to-day routine (recommended)
- **Each evening,** every front-desk staff member opens **My day** and hands over the cash, POS and transfer totals shown. The manager confirms them in **Finance › End of day**.
- **Each week,** the manager checks **Finance › Paystack check** against the Paystack settlement report.
- **Each month,** export the ledger for the accountant and record the unspent balance as a liability.
- Act on any nightly SMS alert the same day.

## Running locally
Everything runs on the Firebase emulators under the demo project `demo-jesam`. It needs no Firebase login, no real keys and no network. You need Java 11+ for the Firestore emulator.

```bash
# one-time: emulator-only secrets (git-ignored)
printf 'PAYSTACK_SECRET_KEY=sk_test_emulator\nTERMII_API_KEY=unused-in-emulator\n' > functions/.secret.local

cd web && npm run build:emulator && cd ..   # site wired to the emulators (web/.env.emulator)
node scripts/fake-paystack.js &             # stand-in Paystack on :4010
firebase emulators:start --project demo-jesam
```
Then open http://localhost:5000.
- **Customer sign-in:** use any +234 number. The SMS code appears in the Emulator UI at http://127.0.0.1:4000/auth.
- **Owner:** create `owner@jesam.test` in that Auth tab, then use `/staff/login/` › **Set up as owner**.
- **Payments** go to the fake Paystack checkout. It has Pay, Pay-less (amount mismatch) and Decline buttons, and it sends a signed webhook, like Paystack does.
- **SMS:** nothing is sent. Each message is printed in the emulator log as `[SMS not sent: …]`.
- **Live reload:** use `cd web && npm run dev:emulator` (http://localhost:3000) instead of the build. If you sign in there, set `APP_URL=http://localhost:3000` in `functions/.env.demo-jesam` so Paystack sends you back to the right place.

The emulator settings live in `functions/.env.demo-jesam`. `PAYSTACK_API_URL` and the SMS logging take effect only inside the emulator; deployed functions always call the real Paystack and Termii.

The fake Paystack doesn't replace the Paystack **test keys** step in section 7. Before going live, run the checklist once on a real project with `sk_test_…`.

## Project layout
```
firestore.rules            who can read what (nobody writes money from the app)
firestore.indexes.json     database indexes
functions/index.js         every money action, reports, scheduled jobs
functions/src/ledger.js    the ledger engine: postEntry, fingerprints, integrity check
functions/src/services.js  Paystack and Termii
scripts/fake-paystack.js   stand-in Paystack for the local emulators
web/app/                   the website: /wallet (customers), /till (front desk), /manage (management)
```

## Notes and limits
- Customers need a Nigerian phone number (+234) to sign in.
- Paystack requires an email on each payment. If the customer doesn't give one, a placeholder based on their phone number is used.
- Firebase bills phone sign-in per SMS. Check current Firebase Authentication pricing for Nigeria.
- Physical cards: **Print card** (at the till after a sale, or in Manage › Cards) prints a credit-card-sized card (85.6 × 54 mm) with the number and QR code (content `JB:<12-digit number>`), for card stock or a card printer.
- Walk-in customers without smartphones: sell them a card at the till. They pay by showing the card and typing their PIN; gift recipients without the app are activated at the counter by a manager after an ID check.
- **Card terms** (`/terms/`) and **Privacy** (`/privacy/`) are drafts with [bracketed] placeholders. Fill them in and have a lawyer review them before launch.
