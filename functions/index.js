// Jesam Beauty Gift Card — Cloud Functions (the only code allowed to move money)
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { setGlobalOptions } = require('firebase-functions/v2');
const { defineSecret, defineString } = require('firebase-functions/params');
const functionsV1 = require('firebase-functions/v1');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

initializeApp();
const { db, getSettings, postEntry, audit, integrityCheck } = require('./src/ledger');
const { paystackInit, paystackVerify, paystackRefund, paystackSignatureValid, sendSms } = require('./src/services');

const REGION = 'europe-west1';
setGlobalOptions({ region: REGION, maxInstances: 10 });

const PAYSTACK_SECRET_KEY = defineSecret('PAYSTACK_SECRET_KEY');
const TERMII_API_KEY = defineSecret('TERMII_API_KEY');
const APP_URL = defineString('APP_URL'); // e.g. https://gift.jesambeauty.com
const TERMII_BASE_URL = defineString('TERMII_BASE_URL', { default: '' });
const TERMII_SENDER_ID = defineString('TERMII_SENDER_ID', { default: 'JesamBeauty' });
const OWNER_EMAIL = defineString('OWNER_EMAIL');
const OWNER_PHONE = defineString('OWNER_PHONE', { default: '' });

const SMS_SECRETS = [TERMII_API_KEY];
const PAY_SECRETS = [PAYSTACK_SECRET_KEY, TERMII_API_KEY];

// ---------- helpers ---------------------------------------------------
const naira = (kobo) => '₦' + (kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });
const pretty = (n) => `JB ${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
const mask = (n) => `JB •••• •••• ${n.slice(8)}`;
const digits = (s) => String(s || '').replace(/\D/g, '');
const sms = (to, text) => sendSms({ baseUrl: TERMII_BASE_URL.value(), apiKey: TERMII_API_KEY.value(), senderId: TERMII_SENDER_ID.value() }, to, text);
const fail = (code, msg) => { throw new HttpsError(code, msg); };

function toKobo(amountNaira) {
  const n = Number(amountNaira);
  if (!Number.isInteger(n) || n <= 0) fail('invalid-argument', 'Enter a whole naira amount.');
  return n * 100;
}

function ngPhone(p) {
  let d = digits(p);
  if (d.startsWith('0') && d.length === 11) d = '234' + d.slice(1);
  if (!/^234\d{10}$/.test(d)) fail('invalid-argument', 'Enter a valid Nigerian phone number.');
  return '+' + d;
}

const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || ''));
const cleanName = (s, max = 60) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
const actorOf = (me) => ({ uid: me.uid, name: me.name, email: me.email });

const WEAK_PINS = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '1212', '0123']);
function checkPin(pin) {
  if (!/^\d{4}$/.test(String(pin || ''))) fail('invalid-argument', 'The PIN must be 4 digits.');
  if (WEAK_PINS.has(pin)) fail('invalid-argument', 'That PIN is too easy to guess. Choose another.');
}

function requireUser(req) {
  if (!req.auth) fail('unauthenticated', 'Please sign in.');
  return req.auth;
}

/** Staff must have the role claim AND an active profile with a branch. */
async function requireStaff(req, roles = ['front_desk', 'manager', 'owner']) {
  const a = requireUser(req);
  if (!roles.includes(a.token.role)) fail('permission-denied', 'You do not have access to this.');
  const p = await db().doc(`users/${a.uid}`).get();
  if (!p.exists || p.data().active === false) fail('permission-denied', 'This staff account is not active.');
  return { uid: a.uid, role: a.token.role, ...p.data() };
}

const errMsg = {
  INSUFFICIENT_BALANCE: 'Not enough balance on the card.',
  MAX_BALANCE: 'A card can hold at most the maximum balance set by Jesam.',
  BAD_AMOUNT: 'That amount is not valid.',
};
function rethrow(e) {
  if (e instanceof HttpsError) throw e;
  if (errMsg[e.message]) fail('failed-precondition', errMsg[e.message]);
  if (e.code === 6 || /ALREADY_EXISTS/.test(String(e))) fail('already-exists', 'This was already recorded.');
  console.error(e);
  fail('internal', 'Something went wrong. Nothing was charged. Please try again.');
}

// ---------- profiles --------------------------------------------------
// Creates a customer profile for new sign-ins. It only ever CREATES: createStaff may have
// written the staff profile first, and this trigger must never overwrite its role or branch.
exports.onUserCreated = functionsV1.region(REGION).auth.user().onCreate(async (user) => {
  try {
    await db().doc(`users/${user.uid}`).create({
      name: user.displayName || '', phone: user.phoneNumber || null, email: user.email || null,
      role: 'customer', active: true, branchId: null, createdAt: Timestamp.now(),
    });
  } catch (e) {
    if (e.code !== 6 && !/ALREADY_EXISTS/.test(String(e))) throw e;
  }
});

exports.updateMyName = onCall(async (req) => {
  const a = requireUser(req);
  const name = String(req.data?.name || '').trim().slice(0, 60);
  if (name.length < 2) fail('invalid-argument', 'Enter your name.');
  await db().doc(`users/${a.uid}`).set({ name }, { merge: true });
  return { ok: true };
});

// The owner account is created once: sign in with OWNER_EMAIL, then call this.
exports.bootstrapOwner = onCall(async (req) => {
  const a = requireUser(req);
  const settingsRef = db().doc('settings/app');
  const s = await settingsRef.get();
  if (s.exists && s.data().ownerUid) fail('failed-precondition', 'The owner is already set up.');
  if (!a.token.email || a.token.email.toLowerCase() !== OWNER_EMAIL.value().toLowerCase()) fail('permission-denied', 'Only the owner email can do this.');
  await getAuth().setCustomUserClaims(a.uid, { role: 'owner' });
  await db().doc(`users/${a.uid}`).set({ role: 'owner', active: true, email: a.token.email }, { merge: true });
  await settingsRef.set({ ownerUid: a.uid }, { merge: true });
  await audit(null, { uid: a.uid, email: a.token.email }, 'owner_bootstrapped', `user:${a.uid}`);
  return { ok: true };
});

// ---------- online payments (Paystack) --------------------------------
exports.createPayment = onCall({ secrets: PAY_SECRETS }, async (req) => {
  const a = requireUser(req);
  const d = req.data || {};
  const settings = await getSettings();
  const amountKobo = toKobo(d.amountNaira);
  const reference = 'JB' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(4).toString('hex').toUpperCase();
  const buyer = (await db().doc(`users/${a.uid}`).get()).data() || {};
  const buyerName = String(d.buyerName || buyer.name || '').trim().slice(0, 60);
  if (buyerName.length < 2) fail('invalid-argument', 'Enter your name.');
  if (!buyer.name) await db().doc(`users/${a.uid}`).set({ name: buyerName }, { merge: true });
  const details = { buyerName };
  let cardId = null;

  if (d.purpose === 'new_card') {
    if (amountKobo < settings.minLoadKobo || amountKobo > settings.maxBalanceKobo) fail('invalid-argument', `Choose between ${naira(settings.minLoadKobo)} and ${naira(settings.maxBalanceKobo)}.`);
    if (d.gift) {
      details.gift = true;
      details.holderName = String(d.gift.name || '').trim().slice(0, 60);
      details.holderPhone = ngPhone(d.gift.phone);
      details.giftMessage = String(d.gift.message || '').trim().slice(0, 240);
      if (details.holderName.length < 2) fail('invalid-argument', 'Enter the recipient’s name.');
    } else {
      if (!a.token.phone_number) fail('failed-precondition', 'Sign in with your phone number to buy a card.');
      checkPin(d.pin);
      details.gift = false;
      details.holderName = buyerName;
      details.holderPhone = a.token.phone_number;
      details.pinHash = await bcrypt.hash(String(d.pin), 10);
    }
  } else if (d.purpose === 'topup') {
    const card = await db().doc(`cards/${d.cardId}`).get();
    if (!card.exists || card.data().ownerUid !== a.uid) fail('permission-denied', 'You can only top up your own card.');
    if (card.data().status === 'frozen') fail('failed-precondition', 'This card is frozen. Please contact Jesam Beauty.');
    if (amountKobo < settings.minTopupKobo) fail('invalid-argument', `The minimum top-up is ${naira(settings.minTopupKobo)}.`);
    if (card.data().balanceKobo + amountKobo > settings.maxBalanceKobo) fail('invalid-argument', `A card can hold at most ${naira(settings.maxBalanceKobo)}.`);
    cardId = d.cardId;
  } else fail('invalid-argument', 'Unknown payment type.');

  await db().doc(`payments/${reference}`).create({
    reference, purpose: d.purpose, customerUid: a.uid, customerPhone: a.token.phone_number || null,
    cardId, amountKobo, status: 'pending', details, createdAt: Timestamp.now(),
  });

  const given = String(d.email || '').trim();
  if (given && !isEmail(given)) fail('invalid-argument', 'That email address doesn’t look right. Leave it empty if you don’t want an email receipt.');
  const email = given || `${digits(a.token.phone_number || a.uid)}@customers.jesambeauty.com`;
  const init = await paystackInit(PAYSTACK_SECRET_KEY.value(), {
    email, amountKobo, reference, callbackUrl: `${APP_URL.value().replace(/\/$/, '')}/wallet/paid/`,
    metadata: { purpose: d.purpose, cardId, customerUid: a.uid },
  });
  return { authorizationUrl: init.authorization_url, reference };
});

/** Credit a verified Paystack payment exactly once. Safe to call many times. */
async function applyVerifiedPayment(reference, v) {
  if (v.status !== 'success') {
    const ref = db().doc(`payments/${reference}`);
    await db().runTransaction(async (tx) => {
      const p = await tx.get(ref);
      if (p.exists && p.data().status === 'pending' && ['failed', 'reversed'].includes(v.status)) tx.update(ref, { status: 'failed', paystackStatus: v.status });
    });
    return { ok: false, status: v.status };
  }
  let result;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = String(100000000000 + crypto.randomInt(0, 899999999999));
    try {
      result = await db().runTransaction(async (tx) => {
        const payRef = db().doc(`payments/${reference}`);
        const pay = await tx.get(payRef);
        if (!pay.exists) throw new Error('PAYMENT_NOT_FOUND');
        const p = pay.data();
        if (p.status === 'success') return { ok: true, already: true, cardId: p.cardId };
        if (p.status !== 'pending' && p.status !== 'failed') return { ok: false, status: p.status };
        const settings = await getSettings(tx);
        const paidKobo = Number(v.amount);
        const summary = { amount: paidKobo, currency: v.currency, channel: v.channel || null, paidAt: v.paid_at || null, gatewayResponse: v.gateway_response || null, id: v.id || null };
        if (v.currency !== 'NGN' || paidKobo !== p.amountKobo) {
          tx.update(payRef, { status: 'amount_mismatch', paystack: summary });
          audit(tx, null, 'payment_amount_mismatch', `payment:${reference}`, { expected: p.amountKobo, paid: paidKobo, currency: v.currency });
          return { ok: false, status: 'amount_mismatch' };
        }
        let cardRef;
        let card;
        if (p.purpose === 'new_card') {
          const numRef = db().doc(`cardNumbers/${candidate}`);
          if ((await tx.get(numRef)).exists) throw new Error('RETRY_NUMBER');
          cardRef = db().collection('cards').doc();
          const d = p.details;
          card = {
            number: candidate, ownerUid: d.gift ? null : p.customerUid, holderName: d.holderName, holderPhone: d.holderPhone,
            status: d.gift ? 'unclaimed' : 'active', giftFrom: d.gift ? d.buyerName : null, giftMessage: d.gift ? d.giftMessage : null,
            buyerUid: p.customerUid, balanceKobo: 0, loadedKobo: 0, spentKobo: 0, reversedKobo: 0, entryCount: 0, lastEntryHash: '',
            failedPinAttempts: 0, lockedUntil: null, createdAt: Timestamp.now(),
          };
          tx.create(cardRef, card);
          tx.create(numRef, { cardId: cardRef.id });
          tx.create(db().doc(`cardSecrets/${cardRef.id}`), { pinHash: d.gift ? null : d.pinHash });
        } else {
          cardRef = db().doc(`cards/${p.cardId}`);
          const cs = await tx.get(cardRef);
          card = cs.data();
        }
        const entry = postEntry(tx, {
          cardRef, card, settings, type: p.purpose === 'new_card' ? 'load' : 'topup', amountKobo: p.amountKobo,
          channel: 'online', method: 'paystack', reference: `PS-${reference}`, allowOverMax: true,
          extra: { paymentRef: reference, performedBy: p.customerUid, performedByName: p.details.buyerName },
        });
        if (entry.balanceAfterKobo > settings.maxBalanceKobo) {
          audit(tx, null, 'card_over_limit', `card:${cardRef.id}`, { number: card.number, balanceKobo: entry.balanceAfterKobo, limitKobo: settings.maxBalanceKobo, paymentRef: reference });
        }
        tx.update(payRef, {
          status: 'success', cardId: cardRef.id, paystack: summary, feesKobo: Number(v.fees || 0),
          paidAt: v.paid_at ? Timestamp.fromDate(new Date(v.paid_at)) : Timestamp.now(), 'details.pinHash': FieldValue.delete(),
        });
        return { ok: true, cardId: cardRef.id, card: { ...card, balanceKobo: entry.balanceAfterKobo }, purpose: p.purpose, details: p.details, amountKobo: p.amountKobo, phone: p.customerPhone };
      });
      break;
    } catch (e) {
      if (e.message === 'RETRY_NUMBER') continue;
      throw e;
    }
  }
  if (result?.ok && !result.already) {
    const c = result.card;
    const url = APP_URL.value();
    if (result.purpose === 'new_card' && result.details.gift) {
      await sms(c.holderPhone, `${result.details.buyerName} sent you a ${naira(result.amountKobo)} Jesam Beauty gift card!${result.details.giftMessage ? ` "${result.details.giftMessage}"` : ''} Sign in at ${url} with this phone number to claim it.`);
      if (result.phone) await sms(result.phone, `Payment received: ${naira(result.amountKobo)} gift card for ${c.holderName}. We've sent it to them by SMS. Ref ${reference}`);
    } else if (result.purpose === 'new_card') {
      await sms(c.holderPhone, `Your Jesam Beauty gift card ${mask(c.number)} is ready with ${naira(result.amountKobo)}. Ref ${reference}`);
    } else {
      await sms(c.holderPhone, `Top-up received: +${naira(result.amountKobo)} on ${mask(c.number)}. New balance ${naira(c.balanceKobo)}. Ref ${reference}`);
    }
  }
  return result;
}

// Called by the payment page after Paystack redirects back.
exports.confirmPayment = onCall({ secrets: PAY_SECRETS }, async (req) => {
  const a = requireUser(req);
  const reference = String(req.data?.reference || '');
  const p = await db().doc(`payments/${reference}`).get();
  if (!p.exists || p.data().customerUid !== a.uid) fail('not-found', 'Payment not found.');
  if (p.data().status === 'success') return { ok: true, cardId: p.data().cardId, purpose: p.data().purpose };
  try {
    const v = await paystackVerify(PAYSTACK_SECRET_KEY.value(), reference);
    const r = await applyVerifiedPayment(reference, v);
    return { ok: !!r?.ok, status: r?.status || v.status, cardId: r?.cardId || null, purpose: p.data().purpose };
  } catch (e) { rethrow(e); }
});

// Paystack calls this directly. The signature proves it really came from Paystack.
exports.paystackWebhook = onRequest({ secrets: PAY_SECRETS }, async (req, res) => {
  if (req.method !== 'POST') return res.status(405).send('POST only');
  if (!paystackSignatureValid(PAYSTACK_SECRET_KEY.value(), req.rawBody, req.get('x-paystack-signature'))) {
    console.warn('Rejected webhook with bad signature');
    return res.status(401).send('bad signature');
  }
  const event = req.body || {};
  try {
    if (/^refund\./.test(event.event || '')) {
      const ref = event.data?.transaction_reference || event.data?.transaction?.reference;
      const status = String(event.data?.status || event.event.split('.')[1] || '');
      if (ref && status) {
        const pRef = db().doc(`payments/${ref}`);
        const p = await pRef.get();
        if (p.exists && p.data().refund) await pRef.set({ refund: { status: status === 'failed' ? 'failed' : status, updatedAt: Timestamp.now(), ...(status === 'failed' ? { error: 'Paystack reported the refund failed' } : {}) } }, { merge: true });
      }
    } else if (event.event === 'charge.success' && event.data?.reference) {
      const exists = await db().doc(`payments/${event.data.reference}`).get();
      if (exists.exists) {
        // Re-check with Paystack rather than trusting the webhook body alone.
        const v = await paystackVerify(PAYSTACK_SECRET_KEY.value(), event.data.reference);
        await applyVerifiedPayment(event.data.reference, v);
      }
    }
    res.status(200).send('ok');
  } catch (e) {
    console.error('webhook error', e);
    res.status(500).send('retry');
  }
});

// Safety net: every 15 minutes, settle any payment the customer or webhook didn't finish.
exports.settlePendingPayments = onSchedule({ schedule: 'every 15 minutes', timeZone: 'Africa/Lagos', secrets: PAY_SECRETS }, async () => {
  const cutoff = Timestamp.fromMillis(Date.now() - 10 * 60 * 1000);
  const snap = await db().collection('payments').where('status', '==', 'pending').where('createdAt', '<', cutoff).limit(50).get();
  for (const d of snap.docs) {
    try {
      const v = await paystackVerify(PAYSTACK_SECRET_KEY.value(), d.id);
      if (v.status === 'success' || v.status === 'failed' || v.status === 'reversed') await applyVerifiedPayment(d.id, v);
      else if (Date.now() - d.data().createdAt.toMillis() > 24 * 3600 * 1000) await d.ref.update({ status: 'abandoned' });
    } catch (e) {
      if (/not found/i.test(String(e.message)) && Date.now() - d.data().createdAt.toMillis() > 24 * 3600 * 1000) await d.ref.update({ status: 'abandoned' });
      else console.error('settle', d.id, e.message);
    }
  }
});

// ---------- customer card actions -------------------------------------
exports.claimCard = onCall(async (req) => {
  const a = requireUser(req);
  checkPin(req.data?.pin);
  const cardRef = db().doc(`cards/${req.data?.cardId}`);
  const pinHash = await bcrypt.hash(String(req.data.pin), 10);
  await db().runTransaction(async (tx) => {
    const c = await tx.get(cardRef);
    if (!c.exists || c.data().status !== 'unclaimed' || c.data().holderPhone !== a.token.phone_number) fail('permission-denied', 'This gift isn’t addressed to your phone number.');
    tx.update(cardRef, { ownerUid: a.uid, status: 'active', claimedAt: Timestamp.now() });
    tx.set(db().doc(`cardSecrets/${cardRef.id}`), { pinHash });
    audit(tx, { uid: a.uid, phone: a.token.phone_number }, 'card_claimed', `card:${cardRef.id}`);
  });
  return { ok: true };
});

exports.changePin = onCall(async (req) => {
  const a = requireUser(req);
  checkPin(req.data?.newPin);
  const id = String(req.data?.cardId || '');
  const c = await db().doc(`cards/${id}`).get();
  if (!c.exists || c.data().ownerUid !== a.uid) fail('permission-denied', 'Not your card.');
  const sec = await db().doc(`cardSecrets/${id}`).get();
  if (!(await bcrypt.compare(String(req.data.oldPin || ''), sec.data()?.pinHash || ''))) fail('permission-denied', 'Your current PIN is wrong.');
  await db().doc(`cardSecrets/${id}`).set({ pinHash: await bcrypt.hash(String(req.data.newPin), 10) });
  await c.ref.update({ failedPinAttempts: 0, lockedUntil: null });
  await audit(null, { uid: a.uid, phone: a.token.phone_number }, 'pin_changed', `card:${id}`);
  return { ok: true };
});

exports.cardHistory = onCall(async (req) => {
  const a = requireUser(req);
  const id = String(req.data?.cardId || '');
  const c = await db().doc(`cards/${id}`).get();
  const isMgr = ['manager', 'owner'].includes(a.token.role);
  if (!c.exists || (c.data().ownerUid !== a.uid && !isMgr)) fail('permission-denied', 'Not your card.');
  const snap = await db().collection('ledger').where('cardId', '==', id).orderBy('seq', 'desc').limit(200).get();
  return snap.docs.map((d) => {
    const e = d.data();
    return {
      id: d.id, seq: e.seq, type: e.type, amountKobo: e.amountKobo, balanceAfterKobo: e.balanceAfterKobo, method: e.method,
      branchName: e.branchName, at: e.createdAtMs, reason: isMgr ? e.reason : null, performedByName: isMgr ? e.performedByName : null,
      reversesEntryId: e.reversesEntryId,
    };
  });
});

// ---------- front desk (till) -----------------------------------------
async function findCardByNumber(number) {
  const n = digits(number);
  if (n.length !== 12) fail('invalid-argument', 'Card numbers have 12 digits.');
  const m = await db().doc(`cardNumbers/${n}`).get();
  if (!m.exists) fail('not-found', 'No card with that number.');
  if (m.data().retired) fail('failed-precondition', 'This card was replaced and no longer works. Ask the customer for their new card, or check Manage › Cards.');
  return { number: n, cardId: m.data().cardId };
}

exports.tillLookup = onCall(async (req) => {
  const me = await requireStaff(req);
  const { cardId } = await findCardByNumber(req.data?.number);
  const c = (await db().doc(`cards/${cardId}`).get()).data();
  await audit(null, { uid: me.uid, name: me.name, email: me.email }, 'card_lookup', `card:${cardId}`, { branchId: me.branchId });
  const p = String(c.holderPhone || '');
  return {
    cardId, number: c.number, holderName: c.holderName, status: c.status, balanceKobo: c.balanceKobo,
    phoneHint: p ? `•••• ${p.slice(-4)}` : '', giftFrom: c.giftFrom || null,
    locked: !!(c.lockedUntil && c.lockedUntil.toMillis() > Date.now()),
  };
});

const REF_RE = /^[A-Z]{2}-[A-Za-z0-9-]{16,64}$/;

exports.tillCharge = onCall({ secrets: SMS_SECRETS }, async (req) => {
  const me = await requireStaff(req);
  if (!me.branchId) fail('failed-precondition', 'Your account has no branch. Ask the owner to set one.');
  const amountKobo = toKobo(req.data?.amountNaira);
  const reference = String(req.data?.reference || '');
  if (!REF_RE.test(reference) || !reference.startsWith('RD-')) fail('invalid-argument', 'Bad reference.');
  const pin = String(req.data?.pin || '');
  const { cardId } = await findCardByNumber(req.data?.number);
  const branch = (await db().doc(`branches/${me.branchId}`).get()).data() || {};
  const pinHashDoc = await db().doc(`cardSecrets/${cardId}`).get();
  const pinOk = pinHashDoc.exists && pinHashDoc.data().pinHash ? await bcrypt.compare(pin, pinHashDoc.data().pinHash) : false;

  let out;
  try {
    out = await db().runTransaction(async (tx) => {
      const ledgerRef = db().doc(`ledger/${reference}`);
      const cardRef = db().doc(`cards/${cardId}`);
      const [prior, cs, settings] = await Promise.all([tx.get(ledgerRef), tx.get(cardRef), getSettings(tx)]);
      if (prior.exists) { const e = prior.data(); return { ok: true, repeat: true, reference, amountKobo: -e.amountKobo, balanceBeforeKobo: e.balanceBeforeKobo, balanceAfterKobo: e.balanceAfterKobo, holderName: e.holderName }; }
      const c = cs.data();
      if (c.status === 'frozen') return { ok: false, error: 'This card is frozen. Ask a manager.' };
      if (c.status !== 'active') return { ok: false, error: 'This gift hasn’t been claimed yet. The customer must sign in and set a PIN first.' };
      if (c.lockedUntil && c.lockedUntil.toMillis() > Date.now()) return { ok: false, error: 'Too many wrong PINs. The card is locked for now — try again later.' };
      if (!pinOk) {
        const attempts = (c.failedPinAttempts || 0) + 1;
        const lock = attempts >= settings.pinMaxAttempts;
        tx.update(cardRef, { failedPinAttempts: lock ? 0 : attempts, lockedUntil: lock ? Timestamp.fromMillis(Date.now() + settings.pinLockMinutes * 60000) : null });
        audit(tx, { uid: me.uid, name: me.name, email: me.email }, 'pin_failed', `card:${cardId}`, { branchId: me.branchId, attempts });
        return { ok: false, error: lock ? `Wrong PIN. The card is now locked for ${settings.pinLockMinutes} minutes.` : `Wrong PIN. ${settings.pinMaxAttempts - attempts} attempt(s) left.` };
      }
      if (c.balanceKobo < amountKobo) return { ok: false, error: `Not enough balance. The card has ${naira(c.balanceKobo)}.`, balanceKobo: c.balanceKobo };
      if (c.failedPinAttempts) tx.update(cardRef, { failedPinAttempts: 0, lockedUntil: null });
      const e = postEntry(tx, {
        cardRef, card: c, settings, type: 'redemption', amountKobo: -amountKobo, channel: 'in_store', method: 'gift_card', reference,
        extra: { branchId: me.branchId, branchName: branch.name || null, performedBy: me.uid, performedByName: me.name || me.email },
      });
      return { ok: true, reference, amountKobo, balanceBeforeKobo: e.balanceBeforeKobo, balanceAfterKobo: e.balanceAfterKobo, holderName: c.holderName, holderPhone: c.holderPhone, number: c.number };
    });
  } catch (e) { rethrow(e); }
  if (out.ok && !out.repeat) await sms(out.holderPhone, `Jesam Beauty: ${naira(out.amountKobo)} paid with card ${mask(out.number)} at ${branch.name || 'our store'}. Balance ${naira(out.balanceAfterKobo)}. Ref ${reference.slice(0, 15)}. Not you? Call us now.`);
  delete out.holderPhone;
  return out;
});

exports.tillTopup = onCall({ secrets: SMS_SECRETS }, async (req) => {
  const me = await requireStaff(req);
  if (!me.branchId) fail('failed-precondition', 'Your account has no branch. Ask the owner to set one.');
  const amountKobo = toKobo(req.data?.amountNaira);
  const method = String(req.data?.method || '');
  if (!['cash', 'pos', 'bank_transfer'].includes(method)) fail('invalid-argument', 'Choose how the customer paid.');
  const reference = String(req.data?.reference || '');
  if (!REF_RE.test(reference) || !reference.startsWith('TU-')) fail('invalid-argument', 'Bad reference.');
  const { cardId } = await findCardByNumber(req.data?.number);
  const branch = (await db().doc(`branches/${me.branchId}`).get()).data() || {};
  let out;
  try {
    out = await db().runTransaction(async (tx) => {
      const ledgerRef = db().doc(`ledger/${reference}`);
      const cardRef = db().doc(`cards/${cardId}`);
      const [prior, cs, settings] = await Promise.all([tx.get(ledgerRef), tx.get(cardRef), getSettings(tx)]);
      if (prior.exists) return { ok: true, repeat: true, reference, balanceAfterKobo: prior.data().balanceAfterKobo };
      const c = cs.data();
      if (c.status === 'frozen') return { ok: false, error: 'This card is frozen. Ask a manager.' };
      if (amountKobo < settings.minTopupKobo) return { ok: false, error: `The minimum top-up is ${naira(settings.minTopupKobo)}.` };
      const e = postEntry(tx, {
        cardRef, card: c, settings, type: 'topup', amountKobo, channel: 'in_store', method, reference,
        extra: { branchId: me.branchId, branchName: branch.name || null, performedBy: me.uid, performedByName: me.name || me.email },
      });
      return { ok: true, reference, amountKobo, balanceBeforeKobo: e.balanceBeforeKobo, balanceAfterKobo: e.balanceAfterKobo, holderName: c.holderName, holderPhone: c.holderPhone, number: c.number };
    });
  } catch (e) { rethrow(e); }
  if (out.ok && !out.repeat) await sms(out.holderPhone, `Jesam Beauty: +${naira(out.amountKobo)} added to card ${mask(out.number)} at ${branch.name || 'our store'}. Balance ${naira(out.balanceAfterKobo)}. Ref ${reference.slice(0, 15)}.`);
  delete out.holderPhone;
  return out;
});

// ---------- management ------------------------------------------------
exports.setCardStatus = onCall(async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const { cardId, status } = req.data || {};
  const reason = String(req.data?.reason || '').trim();
  if (!['active', 'frozen'].includes(status) || reason.length < 5) fail('invalid-argument', 'Give a reason of at least 5 characters.');
  const ref = db().doc(`cards/${cardId}`);
  await db().runTransaction(async (tx) => {
    const c = await tx.get(ref);
    if (!c.exists || c.data().status === 'unclaimed') fail('failed-precondition', 'This card can’t be changed.');
    tx.update(ref, { status, failedPinAttempts: 0, lockedUntil: null });
    audit(tx, { uid: me.uid, name: me.name, email: me.email }, `card_${status}`, `card:${cardId}`, { reason, number: c.data().number });
  });
  return { ok: true };
});

// Corrections never edit history: they post the exact opposite amount, with a reason.
exports.reverseEntry = onCall({ secrets: PAY_SECRETS }, async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const entryId = String(req.data?.entryId || '');
  const reason = String(req.data?.reason || '').trim();
  const wantRefund = req.data?.refund === true;
  if (reason.length < 10) fail('invalid-argument', 'Explain the correction (at least 10 characters).');
  let out;
  try {
    out = await db().runTransaction(async (tx) => {
      const origRef = db().doc(`ledger/${entryId}`);
      const markRef = db().doc(`reversals/${entryId}`);
      const [o, mark, settings] = await Promise.all([tx.get(origRef), tx.get(markRef), getSettings(tx)]);
      if (!o.exists) fail('not-found', 'Entry not found.');
      if (mark.exists) fail('already-exists', 'This entry has already been reversed.');
      const e = o.data();
      if (e.type === 'reversal') fail('failed-precondition', 'A correction can’t itself be reversed. Post a new transaction instead.');
      if (wantRefund && !(e.method === 'paystack' && e.paymentRef)) fail('invalid-argument', 'Only online Paystack payments can be refunded through Paystack.');
      const cardRef = db().doc(`cards/${e.cardId}`);
      const c = (await tx.get(cardRef)).data();
      if (e.amountKobo > 0 && c.balanceKobo < e.amountKobo) fail('failed-precondition', `The card only has ${naira(c.balanceKobo)} left, so this ${naira(e.amountKobo)} can’t be taken back in full. Reverse the purchases made with it first, or handle the difference outside the app.`);
      const r = postEntry(tx, {
        cardRef, card: c, settings, type: 'reversal', amountKobo: -e.amountKobo, channel: 'system', method: 'correction', reference: `RV-${entryId}`,
        extra: {
          reversesEntryId: entryId, reason, branchId: e.branchId, branchName: e.branchName, performedBy: me.uid, performedByName: me.name || me.email,
          reversedType: e.type, reversedMethod: e.method, reversedChannel: e.channel, reversedPerformedBy: e.performedBy, reversedPerformedByName: e.performedByName,
        },
      });
      tx.create(markRef, { reversalId: `RV-${entryId}`, by: me.uid, at: Timestamp.now() });
      audit(tx, actorOf(me), 'entry_reversed', `ledger:${entryId}`, { reason, amountKobo: -e.amountKobo, card: c.number, paystackRefund: e.method === 'paystack' ? (wantRefund ? 'requested' : 'not requested') : null });
      return { ok: true, balanceAfterKobo: r.balanceAfterKobo, paystackRefundNeeded: e.method === 'paystack' && !wantRefund, paymentRef: e.paymentRef, refundKobo: e.amountKobo };
    });
  } catch (e) { rethrow(e); }
  // The card is debited first, so the money can't be spent while Paystack processes the refund.
  if (wantRefund) {
    const refund = await requestRefund(me, out.paymentRef, out.refundKobo, reason);
    out.refund = { status: refund.status, error: refund.error };
  }
  delete out.refundKobo;
  return out;
});

exports.createStaff = onCall(async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const { name, email, password, role, branchId } = req.data || {};
  if (!['front_desk', 'manager'].includes(role)) fail('invalid-argument', 'Choose a role.');
  if (role === 'manager' && me.role !== 'owner') fail('permission-denied', 'Only the owner can add managers.');
  if (String(password || '').length < 10) fail('invalid-argument', 'Use a password of at least 10 characters.');
  if (!String(name || '').trim()) fail('invalid-argument', 'Enter the staff member’s name.');
  if (!isEmail(email)) fail('invalid-argument', 'Enter a valid email address.');
  const b = branchId ? await db().doc(`branches/${branchId}`).get() : null;
  if (!b || !b.exists) fail('invalid-argument', 'Choose a branch.');
  let u;
  try {
    u = await getAuth().createUser({ email: String(email).trim().toLowerCase(), password, displayName: cleanName(name) });
  } catch (e) {
    if (e.code === 'auth/email-already-exists') fail('already-exists', 'An account with that email already exists.');
    if (e.code === 'auth/invalid-password') fail('invalid-argument', 'That password is too weak.');
    if (e.code === 'auth/invalid-email') fail('invalid-argument', 'Enter a valid email address.');
    throw e;
  }
  await getAuth().setCustomUserClaims(u.uid, { role });
  await db().doc(`users/${u.uid}`).set({ name: cleanName(name), email: u.email, phone: null, role, branchId, active: true, createdAt: Timestamp.now(), createdBy: me.uid });
  await audit(null, { uid: me.uid, name: me.name, email: me.email }, 'staff_created', `user:${u.uid}`, { role, branch: b.data().name, email: u.email });
  return { ok: true, uid: u.uid };
});

exports.updateStaff = onCall(async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const { uid, active, branchId } = req.data || {};
  const ref = db().doc(`users/${uid}`);
  const t = await ref.get();
  if (!t.exists || !['front_desk', 'manager'].includes(t.data().role)) fail('not-found', 'Staff member not found.');
  if (t.data().role === 'manager' && me.role !== 'owner') fail('permission-denied', 'Only the owner can change managers.');
  const update = {};
  if (typeof active === 'boolean') {
    update.active = active;
    await getAuth().updateUser(uid, { disabled: !active });
    if (!active) await getAuth().revokeRefreshTokens(uid);
  }
  if (branchId) {
    if (!(await db().doc(`branches/${branchId}`).get()).exists) fail('invalid-argument', 'Unknown branch.');
    update.branchId = branchId;
  }
  await ref.update(update);
  await audit(null, { uid: me.uid, name: me.name, email: me.email }, 'staff_updated', `user:${uid}`, update);
  return { ok: true };
});

exports.addBranch = onCall(async (req) => {
  const me = await requireStaff(req, ['owner']);
  const name = String(req.data?.name || '').trim().slice(0, 40);
  if (name.length < 2) fail('invalid-argument', 'Enter a branch name.');
  const ref = await db().collection('branches').add({ name, active: true, createdAt: Timestamp.now() });
  await audit(null, { uid: me.uid, name: me.name, email: me.email }, 'branch_added', `branch:${ref.id}`, { name });
  return { ok: true, id: ref.id };
});

exports.updateSettings = onCall(async (req) => {
  const me = await requireStaff(req, ['owner']);
  const allowed = ['minLoadKobo', 'minTopupKobo', 'maxBalanceKobo', 'pinMaxAttempts', 'pinLockMinutes', 'allowSelfPinReset'];
  const LIMITS = {
    minLoadKobo: [10000, 100000000, 'Minimum first load must be between ₦100 and ₦1,000,000.'],
    minTopupKobo: [10000, 100000000, 'Minimum top-up must be between ₦100 and ₦1,000,000.'],
    maxBalanceKobo: [100000, 1000000000, 'Maximum balance must be between ₦1,000 and ₦10,000,000.'],
    pinMaxAttempts: [3, 10, 'Wrong PINs before lock must be between 3 and 10.'],
    pinLockMinutes: [5, 1440, 'Lock time must be between 5 minutes and 24 hours.'],
  };
  const update = {};
  for (const k of allowed) if (req.data?.[k] !== undefined) {
    if (k === 'allowSelfPinReset') { update[k] = req.data[k] === true; continue; }
    const v = Number(req.data[k]);
    const [lo, hi, msg] = LIMITS[k];
    if (!Number.isInteger(v) || v < lo || v > hi) fail('invalid-argument', msg);
    update[k] = v;
  }
  const before = await getSettings();
  const next = { ...before, ...update };
  if (next.minLoadKobo > next.maxBalanceKobo || next.minTopupKobo > next.maxBalanceKobo) fail('invalid-argument', 'The minimums can’t be higher than the maximum balance.');
  await db().doc('settings/app').set(update, { merge: true });
  await audit(null, { uid: me.uid, name: me.name, email: me.email }, 'settings_changed', 'settings:app', { before: Object.fromEntries(allowed.map((k) => [k, before[k]])), after: update });
  return { ok: true };
});

// ---------- working branch (owner and managers) ------------------------
// Front desk staff are placed in a branch by management. The owner and managers can
// choose the branch they are working at, so they can use the till anywhere.
exports.setMyBranch = onCall(async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const branchId = String(req.data?.branchId || '');
  const b = branchId ? await db().doc(`branches/${branchId}`).get() : null;
  if (!b || !b.exists) fail('invalid-argument', 'Choose a branch.');
  await db().doc(`users/${me.uid}`).set({ branchId }, { merge: true });
  await audit(null, actorOf(me), 'working_branch_set', `user:${me.uid}`, { branch: b.data().name });
  return { ok: true };
});

// ---------- card care (managers) ----------------------------------------
async function branchNameOf(me) {
  if (!me.branchId) return null;
  const b = await db().doc(`branches/${me.branchId}`).get();
  return b.exists ? b.data().name : null;
}

exports.unlockCard = onCall(async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const cardId = String(req.data?.cardId || '');
  const reason = cleanName(req.data?.reason, 200);
  if (reason.length < 5) fail('invalid-argument', 'Give a reason of at least 5 characters.');
  const ref = db().doc(`cards/${cardId}`);
  await db().runTransaction(async (tx) => {
    const c = await tx.get(ref);
    if (!c.exists) fail('not-found', 'Card not found.');
    tx.update(ref, { failedPinAttempts: 0, lockedUntil: null });
    audit(tx, actorOf(me), 'card_unlocked', `card:${cardId}`, { reason, number: c.data().number });
  });
  return { ok: true };
});

// At the counter, after checking the customer's ID: the CUSTOMER types a new PIN on the
// till. Also activates an unclaimed gift for a recipient who can't use the app.
exports.resetPinAtCounter = onCall({ secrets: SMS_SECRETS }, async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const cardId = String(req.data?.cardId || '');
  const pin = String(req.data?.newPin || '');
  checkPin(pin);
  if (req.data?.idChecked !== true) fail('failed-precondition', 'Check the customer’s ID first.');
  const ref = db().doc(`cards/${cardId}`);
  const pinHash = await bcrypt.hash(pin, 10);
  const branch = await branchNameOf(me);
  const r = await db().runTransaction(async (tx) => {
    const c = await tx.get(ref);
    if (!c.exists) fail('not-found', 'Card not found.');
    const d = c.data();
    if (d.status === 'frozen') fail('failed-precondition', 'This card is frozen. Unfreeze it first.');
    const activating = d.status === 'unclaimed';
    tx.update(ref, {
      failedPinAttempts: 0, lockedUntil: null,
      ...(activating ? { status: 'active', claimedAt: Timestamp.now(), activatedInStoreBy: me.uid } : {}),
    });
    tx.set(db().doc(`cardSecrets/${cardId}`), { pinHash });
    audit(tx, actorOf(me), activating ? 'gift_activated_at_counter' : 'pin_reset_at_counter', `card:${cardId}`, { number: d.number, branch, idChecked: true });
    return { activating, number: d.number, phone: d.holderPhone, balanceKobo: d.balanceKobo };
  });
  await sms(r.phone, r.activating
    ? `Jesam Beauty: your gift card ${mask(r.number)} (${naira(r.balanceKobo)}) was activated at ${branch || 'our store'}. Not you? Call us now.`
    : `Jesam Beauty: the PIN for card ${mask(r.number)} was reset at ${branch || 'our store'}. Not you? Call us now.`);
  return { ok: true, activated: r.activating };
});

// Customer resets their own PIN in the app. Requires a fresh SMS verification (last 5 minutes),
// and the owner can turn it off in Staff › Card rules.
exports.resetMyPin = onCall({ secrets: SMS_SECRETS }, async (req) => {
  const a = requireUser(req);
  const settings = await getSettings();
  if (settings.allowSelfPinReset === false) fail('failed-precondition', 'PIN reset in the app is turned off. Visit any Jesam Beauty store with your ID and we’ll reset it for you.');
  const authAge = Date.now() / 1000 - Number(a.token.auth_time || 0);
  if (!a.token.phone_number || authAge > 300) fail('failed-precondition', 'REVERIFY: For your security, confirm your phone number again.');
  const pin = String(req.data?.newPin || '');
  checkPin(pin);
  const cardId = String(req.data?.cardId || '');
  const ref = db().doc(`cards/${cardId}`);
  const c = await ref.get();
  if (!c.exists || c.data().ownerUid !== a.uid) fail('permission-denied', 'Not your card.');
  if (c.data().status !== 'active') fail('failed-precondition', 'This card is frozen. Please contact Jesam Beauty.');
  await db().doc(`cardSecrets/${cardId}`).set({ pinHash: await bcrypt.hash(pin, 10) });
  await ref.update({ failedPinAttempts: 0, lockedUntil: null });
  await audit(null, { uid: a.uid, phone: a.token.phone_number }, 'pin_reset_in_app', `card:${cardId}`, { number: c.data().number });
  await sms(c.data().holderPhone, `Jesam Beauty: the PIN for card ${mask(c.data().number)} was changed in the app. Not you? Call us now.`);
  return { ok: true };
});

// Lost or stolen card: issue a new number. The old number stops working at once;
// the balance and full history stay with the card.
exports.replaceCard = onCall({ secrets: SMS_SECRETS }, async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const cardId = String(req.data?.cardId || '');
  const reason = cleanName(req.data?.reason, 200);
  if (reason.length < 5) fail('invalid-argument', 'Give a reason of at least 5 characters.');
  const ref = db().doc(`cards/${cardId}`);
  let r;
  for (let attempt = 0; attempt < 5 && !r; attempt++) {
    const candidate = String(100000000000 + crypto.randomInt(0, 899999999999));
    try {
      r = await db().runTransaction(async (tx) => {
        const c = await tx.get(ref);
        if (!c.exists) fail('not-found', 'Card not found.');
        const newNum = db().doc(`cardNumbers/${candidate}`);
        if ((await tx.get(newNum)).exists) throw new Error('RETRY_NUMBER');
        const d = c.data();
        tx.create(newNum, { cardId });
        tx.set(db().doc(`cardNumbers/${d.number}`), { cardId, retired: true, retiredAt: Timestamp.now() });
        tx.update(ref, { number: candidate, previousNumbers: FieldValue.arrayUnion(d.number), failedPinAttempts: 0, lockedUntil: null });
        audit(tx, actorOf(me), 'card_replaced', `card:${cardId}`, { reason, oldNumber: d.number, newNumber: candidate });
        return { number: candidate, old: d.number, phone: d.holderPhone };
      });
    } catch (e) { if (e.message !== 'RETRY_NUMBER') { rethrow(e); } }
  }
  if (!r) fail('unavailable', 'Please try again.');
  await sms(r.phone, `Jesam Beauty: your card ${mask(r.old)} has been replaced by ${mask(r.number)}. The old card no longer works. Not you? Call us now.`);
  return { ok: true, number: r.number };
});

// Correct the holder's name or move the card to another phone number.
exports.updateCardHolder = onCall({ secrets: SMS_SECRETS }, async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const cardId = String(req.data?.cardId || '');
  const holderName = cleanName(req.data?.holderName);
  const holderPhone = ngPhone(req.data?.holderPhone);
  const reason = cleanName(req.data?.reason, 200);
  if (holderName.length < 2) fail('invalid-argument', 'Enter the holder’s name.');
  if (reason.length < 5) fail('invalid-argument', 'Give a reason of at least 5 characters.');
  const ref = db().doc(`cards/${cardId}`);
  const r = await db().runTransaction(async (tx) => {
    const c = await tx.get(ref);
    if (!c.exists) fail('not-found', 'Card not found.');
    const d = c.data();
    const phoneChanged = d.holderPhone !== holderPhone;
    // A new phone number means a new owner in the app: they see it once they sign in with that number.
    tx.update(ref, { holderName, holderPhone, ...(phoneChanged ? { ownerUid: null } : {}) });
    audit(tx, actorOf(me), 'card_holder_changed', `card:${cardId}`, { reason, number: d.number, nameBefore: d.holderName, nameAfter: holderName, phoneBefore: d.holderPhone, phoneAfter: holderPhone });
    return { phoneChanged, oldPhone: d.holderPhone, number: d.number, status: d.status };
  });
  if (r.phoneChanged) {
    await sms(r.oldPhone, `Jesam Beauty: card ${mask(r.number)} has been moved to another phone number. Not you? Call us now.`);
    await sms(holderPhone, `Jesam Beauty: gift card ${mask(r.number)} is now linked to this number. Sign in at ${APP_URL.value()} to ${r.status === 'unclaimed' ? 'claim it' : 'see it'}.`);
  }
  return { ok: true };
});

// ---------- gifts ---------------------------------------------------------
async function giftSms(card) {
  await sms(card.holderPhone, `${card.giftFrom} sent you a ${naira(card.balanceKobo)} Jesam Beauty gift card!${card.giftMessage ? ` "${card.giftMessage}"` : ''} Sign in at ${APP_URL.value()} with this phone number to claim it, or visit any Jesam Beauty store with your ID.`);
}

// The buyer (or a manager) can text an unclaimed gift to its recipient again, at most every 10 minutes.
exports.resendGift = onCall({ secrets: SMS_SECRETS }, async (req) => {
  const a = requireUser(req);
  const cardId = String(req.data?.cardId || '');
  const ref = db().doc(`cards/${cardId}`);
  const isMgr = ['manager', 'owner'].includes(a.token.role);
  const card = await db().runTransaction(async (tx) => {
    const c = await tx.get(ref);
    if (!c.exists) fail('not-found', 'Card not found.');
    const d = c.data();
    if (d.buyerUid !== a.uid && !isMgr) fail('permission-denied', 'You can only resend gifts you sent.');
    if (d.status !== 'unclaimed') fail('failed-precondition', 'This gift has already been claimed.');
    if (d.lastGiftSmsAt && Date.now() - d.lastGiftSmsAt.toMillis() < 10 * 60000) fail('resource-exhausted', 'A reminder was sent a few minutes ago. Please try again later.');
    tx.update(ref, { lastGiftSmsAt: Timestamp.now(), giftSmsCount: (d.giftSmsCount || 1) + 1 });
    audit(tx, { uid: a.uid, phone: a.token.phone_number, email: a.token.email }, 'gift_resent', `card:${cardId}`, { number: d.number });
    return d;
  });
  await giftSms(card);
  return { ok: true };
});

// Gifts this customer has sent, without revealing the recipient's balance once claimed.
exports.myGifts = onCall(async (req) => {
  const a = requireUser(req);
  const snap = await db().collection('cards').where('buyerUid', '==', a.uid).get();
  return snap.docs.filter((d) => d.data().giftFrom).map((d) => {
    const c = d.data();
    const p = String(c.holderPhone || '');
    return {
      id: d.id, holderName: c.holderName, phoneHint: p ? `•••• ${p.slice(-4)}` : '', amountKobo: c.loadedKobo || 0,
      claimed: c.status !== 'unclaimed', at: c.createdAt?.toMillis?.() || null,
    };
  }).sort((x, y) => (y.at || 0) - (x.at || 0));
});

// Cards sold in store (or moved to this number) appear in the app once the customer signs in.
exports.linkMyCards = onCall(async (req) => {
  const a = requireUser(req);
  if (!a.token.phone_number) return { linked: 0 };
  const snap = await db().collection('cards').where('holderPhone', '==', a.token.phone_number).get();
  let linked = 0;
  for (const d of snap.docs) {
    if (d.data().ownerUid || d.data().status === 'unclaimed') continue;
    const ok = await db().runTransaction(async (tx) => {
      const c = await tx.get(d.ref);
      if (c.data().ownerUid || c.data().holderPhone !== a.token.phone_number || c.data().status === 'unclaimed') return false;
      tx.update(d.ref, { ownerUid: a.uid });
      audit(tx, { uid: a.uid, phone: a.token.phone_number }, 'card_linked', `card:${d.id}`, { number: c.data().number });
      return true;
    });
    if (ok) linked++;
  }
  return { linked };
});

// ---------- in-store card sale ----------------------------------------------
// A walk-in customer pays at the counter (cash, POS or transfer) and gets a card straight away.
// For themselves: they type a PIN on the till. As a gift: the recipient gets an SMS and claims it.
exports.tillSellCard = onCall({ secrets: SMS_SECRETS }, async (req) => {
  const me = await requireStaff(req);
  if (!me.branchId) fail('failed-precondition', 'Choose the branch you’re working at first.');
  const d = req.data || {};
  const reference = String(d.reference || '');
  if (!REF_RE.test(reference) || !reference.startsWith('NC-')) fail('invalid-argument', 'Bad reference.');
  const amountKobo = toKobo(d.amountNaira);
  const method = String(d.method || '');
  if (!['cash', 'pos', 'bank_transfer'].includes(method)) fail('invalid-argument', 'Choose how the customer paid.');
  const holderName = cleanName(d.holderName);
  if (holderName.length < 2) fail('invalid-argument', d.gift ? 'Enter the recipient’s name.' : 'Enter the customer’s name.');
  const holderPhone = ngPhone(d.holderPhone);
  const gift = !!d.gift;
  const buyerName = gift ? cleanName(d.gift.buyerName) : holderName;
  if (gift && buyerName.length < 2) fail('invalid-argument', 'Enter the buyer’s name.');
  const giftMessage = gift ? String(d.gift.message || '').trim().slice(0, 240) : null;
  let pinHash = null;
  if (!gift) { checkPin(String(d.pin || '')); pinHash = await bcrypt.hash(String(d.pin), 10); }
  const branchName = await branchNameOf(me);
  let ownerUid = null;
  if (!gift) { try { ownerUid = (await getAuth().getUserByPhoneNumber(holderPhone)).uid; } catch { ownerUid = null; } }

  let out;
  for (let attempt = 0; attempt < 5 && !out; attempt++) {
    const candidate = String(100000000000 + crypto.randomInt(0, 899999999999));
    try {
      out = await db().runTransaction(async (tx) => {
        const ledgerRef = db().doc(`ledger/${reference}`);
        const numRef = db().doc(`cardNumbers/${candidate}`);
        const [prior, settings, num] = await Promise.all([tx.get(ledgerRef), getSettings(tx), tx.get(numRef)]);
        if (prior.exists) { const e = prior.data(); return { ok: true, repeat: true, reference, number: e.cardNumber, cardId: e.cardId, holderName: e.holderName, amountKobo: e.amountKobo, balanceAfterKobo: e.balanceAfterKobo, gift }; }
        if (amountKobo < settings.minLoadKobo || amountKobo > settings.maxBalanceKobo) return { ok: false, error: `Choose between ${naira(settings.minLoadKobo)} and ${naira(settings.maxBalanceKobo)}.` };
        if (num.exists) throw new Error('RETRY_NUMBER');
        const cardRef = db().collection('cards').doc();
        const card = {
          number: candidate, ownerUid, holderName, holderPhone, status: gift ? 'unclaimed' : 'active',
          giftFrom: gift ? buyerName : null, giftMessage: gift ? giftMessage : null, buyerUid: null,
          soldInStore: true, soldBy: me.uid, soldAtBranch: branchName,
          balanceKobo: 0, loadedKobo: 0, spentKobo: 0, reversedKobo: 0, entryCount: 0, lastEntryHash: '',
          failedPinAttempts: 0, lockedUntil: null, createdAt: Timestamp.now(),
        };
        tx.create(cardRef, card);
        tx.create(numRef, { cardId: cardRef.id });
        tx.create(db().doc(`cardSecrets/${cardRef.id}`), { pinHash });
        const e = postEntry(tx, {
          cardRef, card, settings, type: 'load', amountKobo, channel: 'in_store', method, reference,
          extra: { branchId: me.branchId, branchName, performedBy: me.uid, performedByName: me.name || me.email },
        });
        audit(tx, actorOf(me), 'card_sold_in_store', `card:${cardRef.id}`, { number: candidate, amountKobo, method, gift, branch: branchName });
        return { ok: true, reference, number: candidate, cardId: cardRef.id, holderName, amountKobo, balanceAfterKobo: e.balanceAfterKobo, gift, card };
      });
    } catch (e) { if (e.message !== 'RETRY_NUMBER') rethrow(e); }
  }
  if (!out) fail('unavailable', 'Please try again.');
  if (out.ok && !out.repeat) {
    if (gift) await giftSms({ ...out.card, balanceKobo: out.amountKobo });
    else await sms(holderPhone, `Jesam Beauty: your gift card ${mask(out.number)} is ready with ${naira(out.amountKobo)}. Pay in store with your PIN. See your balance at ${APP_URL.value()} by signing in with this number.`);
  }
  delete out.card;
  return out;
});

// ---------- Paystack refunds ---------------------------------------------
async function requestRefund(me, reference, amountKobo, note) {
  const payRef = db().doc(`payments/${reference}`);
  let refund;
  try {
    const r = await paystackRefund(PAYSTACK_SECRET_KEY.value(), { reference, amountKobo, note });
    refund = { status: r.status || 'pending', paystackId: r.id || null, amountKobo, requestedAt: Timestamp.now(), by: me.uid, error: null };
  } catch (e) {
    console.error('refund', reference, e.message);
    refund = { status: 'failed', paystackId: null, amountKobo, requestedAt: Timestamp.now(), by: me.uid, error: String(e.message).slice(0, 200) };
  }
  await payRef.set({ refund }, { merge: true });
  await audit(null, actorOf(me), refund.status === 'failed' ? 'refund_failed' : 'refund_requested', `payment:${reference}`, { amountKobo, status: refund.status, error: refund.error });
  return refund;
}

exports.retryRefund = onCall({ secrets: PAY_SECRETS }, async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const reference = String(req.data?.reference || '');
  const p = await db().doc(`payments/${reference}`).get();
  if (!p.exists || !p.data().refund) fail('not-found', 'No refund on this payment.');
  if (p.data().refund.status !== 'failed') fail('failed-precondition', 'This refund is already with Paystack.');
  const refund = await requestRefund(me, reference, p.data().refund.amountKobo, 'Retry');
  return { ok: refund.status !== 'failed', refund: { status: refund.status, error: refund.error } };
});

// ---------- reports ---------------------------------------------------
const LAGOS_OFFSET = 60 * 60 * 1000; // Nigeria is UTC+1 all year
function dayRange(fromDay, toDay) {
  const start = Date.parse(fromDay + 'T00:00:00Z') - LAGOS_OFFSET;
  const end = Date.parse(toDay + 'T00:00:00Z') - LAGOS_OFFSET + 864e5;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) fail('invalid-argument', 'Bad date range.');
  if (end - start > 370 * 864e5) fail('invalid-argument', 'Choose a range of a year or less.');
  return [start, end];
}
async function entriesBetween(start, end) {
  const snap = await db().collection('ledger').where('createdAtMs', '>=', start).where('createdAtMs', '<', end).orderBy('createdAtMs').get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

exports.dashboard = onCall(async (req) => {
  await requireStaff(req, ['manager', 'owner']);
  const [start, end] = dayRange(req.data?.from, req.data?.to);
  const [entries, cards, pays] = await Promise.all([
    entriesBetween(start, end),
    db().collection('cards').get(),
    db().collection('payments').where('createdAt', '>=', Timestamp.fromMillis(start)).where('createdAt', '<', Timestamp.fromMillis(end)).get(),
  ]);
  const sum = (f) => entries.filter(f).reduce((s, e) => s + e.amountKobo, 0);
  const byBranch = {};
  const byMethod = {};
  for (const e of entries) {
    if (e.type === 'redemption') byBranch[e.branchName || 'Unknown'] = (byBranch[e.branchName || 'Unknown'] || 0) - e.amountKobo;
    if (e.amountKobo > 0 && e.type !== 'reversal') byMethod[e.method] = (byMethod[e.method] || 0) + e.amountKobo;
  }
  let liability = 0; let active = 0; let unclaimed = 0; let frozen = 0;
  cards.forEach((c) => { const d = c.data(); liability += d.balanceKobo || 0; if (d.status === 'active') active++; if (d.status === 'unclaimed') unclaimed++; if (d.status === 'frozen') frozen++; });
  const okPays = pays.docs.map((d) => d.data()).filter((p) => p.status === 'success');
  return {
    liabilityKobo: liability, cards: cards.size, active, unclaimed, frozen,
    loadedKobo: sum((e) => e.amountKobo > 0 && e.type !== 'reversal'),
    spentKobo: -sum((e) => e.type === 'redemption'),
    reversalsKobo: sum((e) => e.type === 'reversal'),
    purchases: entries.filter((e) => e.type === 'redemption').length,
    newCards: entries.filter((e) => e.type === 'load').length,
    paystackFeesKobo: okPays.reduce((s, p) => s + (p.feesKobo || 0), 0),
    byBranch, byMethod,
    recent: entries.slice(-30).reverse().map((e) => ({ id: e.id, at: e.createdAtMs, number: e.cardNumber, holderName: e.holderName, type: e.type, amountKobo: e.amountKobo, balanceAfterKobo: e.balanceAfterKobo, method: e.method, branchName: e.branchName, performedByName: e.performedByName, reason: e.reason })),
  };
});

// End of day: what each person at each branch took in, and the cash they must hand over.
exports.endOfDay = onCall(async (req) => {
  const me = await requireStaff(req);
  const day = String(req.data?.day || '');
  const [start, end] = dayRange(day, day);
  let entries = (await entriesBetween(start, end)).filter((e) => e.channel === 'in_store' || e.type === 'reversal');
  if (me.role === 'front_desk') entries = entries.filter((e) => e.performedBy === me.uid || e.reversedPerformedBy === me.uid);
  // Money taken at the counter (new cards + top-ups), minus any of it reversed by a manager.
  const COUNTER = ['cash', 'pos', 'bank_transfer'];
  const hand = {};
  const add = (branch, staff, method, kobo) => {
    const k = `${branch || '—'}|${staff || '—'}`;
    hand[k] = hand[k] || { branch: branch || '—', staff: staff || '—', cash: 0, pos: 0, bank_transfer: 0 };
    hand[k][method] += kobo;
  };
  for (const e of entries) {
    if (e.channel === 'in_store' && e.amountKobo > 0 && COUNTER.includes(e.method)) add(e.branchName, e.performedByName, e.method, e.amountKobo);
    if (e.type === 'reversal' && e.reversedChannel === 'in_store' && COUNTER.includes(e.reversedMethod)) add(e.branchName, e.reversedPerformedByName, e.reversedMethod, e.amountKobo);
  }
  const rows = {};
  for (const e of entries) {
    const k = [e.branchName || '—', e.performedByName || '—', e.type, e.method].join('|');
    rows[k] = rows[k] || { branch: e.branchName || '—', staff: e.performedByName || '—', type: e.type, method: e.method, count: 0, totalKobo: 0 };
    rows[k].count++; rows[k].totalKobo += e.amountKobo;
  }
  return { day, handover: Object.values(hand), rows: Object.values(rows), entries: entries.map((e) => ({ id: e.id, at: e.createdAtMs, number: e.cardNumber, type: e.type, method: e.method, amountKobo: e.amountKobo, staff: e.performedByName, branch: e.branchName, reason: e.reason })) };
});

// Every Paystack payment vs what was credited. Anything listed under "problem" needs a look.
exports.reconciliation = onCall(async (req) => {
  await requireStaff(req, ['manager', 'owner']);
  const [start, end] = dayRange(req.data?.from, req.data?.to);
  const pays = await db().collection('payments').where('createdAt', '>=', Timestamp.fromMillis(start)).where('createdAt', '<', Timestamp.fromMillis(end)).orderBy('createdAt').get();
  const rows = [];
  for (const d of pays.docs) {
    const p = d.data();
    let credited = 0;
    if (p.status === 'success') {
      const e = await db().doc(`ledger/PS-${d.id}`).get();
      credited = e.exists ? e.data().amountKobo : 0;
    }
    let problem = null;
    if (p.status === 'success' && credited !== p.amountKobo) problem = 'Paid but not credited correctly';
    if (p.status === 'amount_mismatch') problem = 'Customer paid a different amount — check in Paystack and refund';
    if (p.status === 'pending' && Date.now() - p.createdAt.toMillis() > 3600e3) problem = 'Still unconfirmed after 1 hour';
    const rf = p.refund || null;
    if (rf && rf.status === 'failed') problem = 'Refund failed — retry it, or refund in the Paystack dashboard';
    rows.push({ reference: d.id, at: p.createdAt.toMillis(), purpose: p.purpose, amountKobo: p.amountKobo, feesKobo: p.feesKobo || 0, creditedKobo: credited, status: p.status, problem,
      refundStatus: rf ? rf.status : null, refundedKobo: rf && rf.status !== 'failed' ? rf.amountKobo : 0 });
  }
  const ok = rows.filter((r) => r.status === 'success');
  return {
    rows,
    totals: {
      paidKobo: ok.reduce((s, r) => s + r.amountKobo, 0),
      creditedKobo: ok.reduce((s, r) => s + r.creditedKobo, 0),
      feesKobo: ok.reduce((s, r) => s + r.feesKobo, 0),
      refundedKobo: ok.reduce((s, r) => s + r.refundedKobo, 0),
      expectedSettlementKobo: ok.reduce((s, r) => s + r.amountKobo - r.feesKobo - r.refundedKobo, 0),
      problems: rows.filter((r) => r.problem).length,
    },
  };
});

exports.runIntegrityCheck = onCall({ timeoutSeconds: 300, memory: '512MiB' }, async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const r = await integrityCheck();
  await db().doc(`integrityChecks/${Date.now()}`).create({ ...r, by: me.uid });
  return r;
});

exports.exportLedger = onCall({ timeoutSeconds: 120 }, async (req) => {
  const me = await requireStaff(req, ['manager', 'owner']);
  const [start, end] = dayRange(req.data?.from, req.data?.to);
  const entries = await entriesBetween(start, end);
  const head = ['Entry ID', 'Date (Lagos)', 'Card', 'Holder', 'Seq', 'Type', 'Method', 'Channel', 'Amount (NGN)', 'Balance before (NGN)', 'Balance after (NGN)', 'Branch', 'By', 'Paystack ref', 'Reverses', 'Reason', 'Fingerprint'];
  const q = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; // stop Excel running text as a formula
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [head.join(',')].concat(entries.map((e) => [
    e.id, new Date(e.createdAtMs + LAGOS_OFFSET).toISOString().replace('T', ' ').slice(0, 19), e.cardNumber, e.holderName, e.seq, e.type, e.method, e.channel,
    (e.amountKobo / 100).toFixed(2), (e.balanceBeforeKobo / 100).toFixed(2), (e.balanceAfterKobo / 100).toFixed(2), e.branchName, e.performedByName, e.paymentRef, e.reversesEntryId, e.reason, e.hash,
  ].map(q).join(',')));
  await audit(null, { uid: me.uid, name: me.name, email: me.email }, 'ledger_exported', 'ledger', { from: req.data?.from, to: req.data?.to, rows: entries.length });
  return { csv: lines.join('\n'), rows: entries.length };
});

// Nightly: full integrity check + today's reconciliation. Texts the owner if anything is wrong.
exports.nightlyChecks = onSchedule({ schedule: '30 23 * * *', timeZone: 'Africa/Lagos', secrets: SMS_SECRETS, timeoutSeconds: 540, memory: '512MiB' }, async () => {
  const r = await integrityCheck();
  const day = new Date(Date.now() + LAGOS_OFFSET).toISOString().slice(0, 10);
  const [start, end] = dayRange(day, day);
  const pays = await db().collection('payments').where('createdAt', '>=', Timestamp.fromMillis(start)).where('createdAt', '<', Timestamp.fromMillis(end)).get();
  const stuck = pays.docs.filter((d) => ['amount_mismatch'].includes(d.data().status) || (d.data().status === 'pending' && Date.now() - d.data().createdAt.toMillis() > 3600e3)).length;
  await db().doc(`integrityChecks/${Date.now()}`).create({ ...r, nightly: true, paymentProblems: stuck });
  if ((!r.ok || stuck) && OWNER_PHONE.value()) {
    await sms(OWNER_PHONE.value(), `Jesam Gift Card nightly check: ${r.problems.length} ledger problem(s), ${stuck} payment problem(s). Open Manage › Finance to review.`);
  }
});
