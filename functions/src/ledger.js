// The money engine. Every naira that moves goes through postEntry() inside a
// Firestore transaction, together with the card's balance update.
//
// Rules this file enforces:
//  - Amounts are whole kobo integers (₦1 = 100 kobo).
//  - Ledger entries are created once and never changed or deleted.
//    The entry's document id IS its reference, so a retry can never post twice.
//  - Each entry stores the previous entry's hash, making a per-card chain.
//    If anyone edits or deletes an entry, the daily integrity check breaks.
//  - A card's balance on the card document must always equal the sum of its entries.

const crypto = require('crypto');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

const db = () => getFirestore();

const DEFAULT_SETTINGS = {
  minLoadKobo: 500000, // ₦5,000 first load
  minTopupKobo: 100000, // ₦1,000 top-up
  maxBalanceKobo: 50000000, // ₦500,000 per card
  pinMaxAttempts: 5,
  pinLockMinutes: 30,
  allowSelfPinReset: true, // customers may reset their PIN in the app after a fresh SMS check
};

async function getSettings(tx) {
  const ref = db().doc('settings/app');
  const snap = tx ? await tx.get(ref) : await ref.get();
  return { ...DEFAULT_SETTINGS, ...(snap.exists ? snap.data() : {}) };
}

function entryHash(prevHash, e) {
  const canonical = JSON.stringify([
    prevHash || '', e.cardId, e.seq, e.type, e.amountKobo, e.balanceBeforeKobo,
    e.balanceAfterKobo, e.reference, e.createdAtMs,
  ]);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Write a ledger entry and update the card. Call ONLY inside a transaction,
 * AFTER all tx.get() reads (Firestore requires reads before writes).
 * `card` is the card's current data, `cardRef` its reference.
 */
function postEntry(tx, { cardRef, card, settings, type, amountKobo, channel, method, reference, extra = {}, allowOverMax = false }) {
  if (!Number.isInteger(amountKobo) || amountKobo === 0) throw new Error('BAD_AMOUNT');
  const before = card.balanceKobo || 0;
  const after = before + amountKobo;
  if (after < 0) throw new Error('INSUFFICIENT_BALANCE');
  // allowOverMax: money already received online must always be credited, even if it
  // takes the card past the limit (e.g. two top-ups paid at the same time).
  if (amountKobo > 0 && type !== 'reversal' && !allowOverMax && after > settings.maxBalanceKobo) throw new Error('MAX_BALANCE');

  const now = Date.now();
  const entry = {
    reference,
    cardId: cardRef.id,
    cardNumber: card.number,
    holderName: card.holderName,
    seq: (card.entryCount || 0) + 1,
    type, // load | topup | redemption | reversal
    amountKobo,
    balanceBeforeKobo: before,
    balanceAfterKobo: after,
    channel, // online | in_store | system
    method, // paystack | cash | pos | bank_transfer | gift_card | correction
    paymentRef: null,
    branchId: null,
    branchName: null,
    performedBy: null,
    performedByName: null,
    reversesEntryId: null,
    reason: null,
    ...extra,
    createdAtMs: now,
    createdAt: Timestamp.fromMillis(now),
  };
  entry.prevHash = card.lastEntryHash || '';
  entry.hash = entryHash(entry.prevHash, entry);

  tx.create(db().doc(`ledger/${reference}`), entry); // create() fails if it already exists
  const cardUpdate = {
    balanceKobo: after,
    entryCount: entry.seq,
    lastEntryHash: entry.hash,
    lastActivityAt: entry.createdAt,
  };
  if (amountKobo > 0 && type !== 'reversal') cardUpdate.loadedKobo = (card.loadedKobo || 0) + amountKobo;
  if (type === 'redemption') cardUpdate.spentKobo = (card.spentKobo || 0) - amountKobo;
  if (type === 'reversal') cardUpdate.reversedKobo = (card.reversedKobo || 0) + amountKobo;
  tx.update(cardRef, cardUpdate);
  return entry;
}

function audit(tx, actor, action, target, details = {}) {
  const ref = db().collection('audit').doc();
  const doc = {
    actorUid: actor?.uid || 'system',
    actorName: actor?.name || actor?.email || actor?.phone || 'system',
    action,
    target,
    details,
    at: Timestamp.now(),
  };
  if (tx) tx.create(ref, doc);
  else return ref.create(doc);
}

/** Recompute every card from its entries and check the hash chain. */
async function integrityCheck() {
  const problems = [];
  let cards = 0;
  let entries = 0;
  let liability = 0;
  const cardsSnap = await db().collection('cards').get();
  for (const c of cardsSnap.docs) {
    cards++;
    const card = c.data();
    const led = await db().collection('ledger').where('cardId', '==', c.id).orderBy('seq').get();
    let bal = 0;
    let prev = '';
    let expectSeq = 1;
    for (const d of led.docs) {
      entries++;
      const e = d.data();
      if (e.seq !== expectSeq) problems.push({ card: card.number, entry: d.id, problem: `Missing or out-of-order entry (expected #${expectSeq}, found #${e.seq})` });
      expectSeq = e.seq + 1;
      if (e.balanceBeforeKobo !== bal) problems.push({ card: card.number, entry: d.id, problem: 'Opening balance does not follow the previous entry' });
      bal += e.amountKobo;
      if (e.balanceAfterKobo !== bal) problems.push({ card: card.number, entry: d.id, problem: 'Recorded balance does not match the running total' });
      if (e.prevHash !== prev || entryHash(prev, e) !== e.hash) problems.push({ card: card.number, entry: d.id, problem: 'Fingerprint broken — this entry was changed, or one before it was removed' });
      prev = e.hash;
    }
    if ((card.entryCount || 0) !== led.size) problems.push({ card: card.number, entry: null, problem: `Card says ${card.entryCount || 0} entries, ledger has ${led.size}` });
    if ((card.balanceKobo || 0) !== bal) problems.push({ card: card.number, entry: null, problem: `Card balance ${card.balanceKobo} kobo ≠ ledger total ${bal} kobo` });
    if ((card.lastEntryHash || '') !== prev) problems.push({ card: card.number, entry: null, problem: 'Last fingerprint on card does not match the ledger' });
    liability += bal;
  }
  return { ok: problems.length === 0, cards, entries, liabilityKobo: liability, problems, checkedAt: new Date().toISOString() };
}

module.exports = { db, getSettings, postEntry, audit, integrityCheck, entryHash, DEFAULT_SETTINGS };
