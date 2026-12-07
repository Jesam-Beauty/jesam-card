#!/usr/bin/env node
// A stand-in for Paystack, for testing on the Firebase emulators only.
// It answers /transaction/initialize, /transaction/verify and /refund like Paystack, shows a
// checkout page with "Pay" / "Fail" buttons, and sends a signed charge.success webhook.
//
//   node scripts/fake-paystack.js
//
// Point the functions emulator at it with PAYSTACK_API_URL=http://127.0.0.1:4010 in
// functions/.env.local (ignored outside the emulator), and use the same secret as
// functions/.secret.local. Use real Paystack test keys before going live.
const http = require('http');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 4010);
const SECRET = process.env.PAYSTACK_SECRET_KEY || 'sk_test_emulator';
const WEBHOOK = process.env.WEBHOOK_URL || 'http://127.0.0.1:5001/demo-jesam/europe-west1/paystackWebhook';
const txs = new Map();

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const readBody = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => ok(b)); });
const authed = (req) => req.headers.authorization === `Bearer ${SECRET}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function webhook(tx) {
  const body = JSON.stringify({ event: 'charge.success', data: { reference: tx.reference, amount: tx.paid, currency: 'NGN', status: 'success' } });
  const sig = crypto.createHmac('sha512', SECRET).update(body).digest('hex');
  try {
    const r = await fetch(WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-paystack-signature': sig }, body });
    console.log(`webhook ${tx.reference} -> ${r.status}`);
  } catch (e) { console.log(`webhook ${tx.reference} failed: ${e.message}`); }
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split('/').filter(Boolean);

  if (req.method === 'POST' && url.pathname === '/transaction/initialize') {
    if (!authed(req)) return send(res, 401, { status: false, message: 'Invalid key' });
    const b = JSON.parse(await readBody(req));
    if (b.currency !== 'NGN' || !Number.isInteger(b.amount) || !b.email || !b.reference) return send(res, 400, { status: false, message: 'Bad request' });
    if (txs.has(b.reference)) return send(res, 400, { status: false, message: 'Duplicate Transaction Reference' });
    txs.set(b.reference, { reference: b.reference, amount: b.amount, email: b.email, callback: b.callback_url, status: 'abandoned', paid: null, paidAt: null });
    console.log(`initialize ${b.reference} ₦${b.amount / 100} ${b.email}`);
    const authorization_url = `http://${req.headers.host.replace(/^[^:]+/, 'localhost')}/checkout/${b.reference}`;
    return send(res, 200, { status: true, message: 'Authorization URL created', data: { authorization_url, access_code: 'ac_' + b.reference, reference: b.reference } });
  }

  if (req.method === 'GET' && parts[0] === 'transaction' && parts[1] === 'verify') {
    if (!authed(req)) return send(res, 401, { status: false, message: 'Invalid key' });
    const tx = txs.get(decodeURIComponent(parts[2] || ''));
    if (!tx) return send(res, 400, { status: false, message: 'Transaction reference not found' });
    const amount = tx.paid ?? tx.amount;
    return send(res, 200, { status: true, message: 'Verification successful', data: {
      id: 1, status: tx.status, reference: tx.reference, amount, currency: 'NGN', channel: 'card', gateway_response: tx.status === 'success' ? 'Successful' : 'Declined',
      paid_at: tx.paidAt, fees: Math.min(Math.round(amount * 0.015) + (amount >= 250000 ? 10000 : 0), 200000),
    } });
  }

  if (req.method === 'POST' && url.pathname === '/refund') {
    if (!authed(req)) return send(res, 401, { status: false, message: 'Invalid key' });
    const b = JSON.parse(await readBody(req));
    const tx = txs.get(String(b.transaction));
    if (!tx || tx.status !== 'success') return send(res, 400, { status: false, message: 'Transaction not found or not successful' });
    const amount = b.amount ?? tx.paid;
    if ((tx.refunded || 0) + amount > tx.paid) return send(res, 400, { status: false, message: 'Refund amount exceeds transaction amount' });
    tx.refunded = (tx.refunded || 0) + amount;
    console.log(`refund ${tx.reference} ₦${amount / 100}`);
    // Paystack processes refunds later and reports the result by webhook.
    setTimeout(async () => {
      const body = JSON.stringify({ event: 'refund.processed', data: { status: 'processed', transaction_reference: tx.reference, amount, currency: 'NGN' } });
      const sig = crypto.createHmac('sha512', SECRET).update(body).digest('hex');
      try { const r = await fetch(WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-paystack-signature': sig }, body }); console.log(`refund webhook ${tx.reference} -> ${r.status}`); } catch (e) { console.log('refund webhook failed', e.message); }
    }, 1500);
    return send(res, 200, { status: true, message: 'Refund has been queued for processing', data: { id: Date.now(), status: 'pending', amount, currency: 'NGN', transaction: { reference: tx.reference } } });
  }

  if (req.method === 'GET' && parts[0] === 'checkout' && txs.has(parts[1])) {
    const tx = txs.get(parts[1]);
    return send(res, 200, `<!doctype html><meta name=viewport content="width=device-width"><title>Fake Paystack</title>
<body style="font-family:sans-serif;max-width:420px;margin:40px auto">
<h2>Fake Paystack checkout</h2><p>Emulator testing only. Pay <b id=amt>₦${(tx.amount / 100).toLocaleString('en-NG')}</b> for ${esc(tx.email)}</p>
<form method=post action="/checkout/${esc(tx.reference)}/pay"><button id=pay>Pay</button></form>
<form method=post action="/checkout/${esc(tx.reference)}/underpay"><button id=underpay>Pay ₦100 less (amount mismatch)</button></form>
<form method=post action="/checkout/${esc(tx.reference)}/fail"><button id=fail>Decline</button></form>`, 'text/html');
  }

  if (req.method === 'POST' && parts[0] === 'checkout' && txs.has(parts[1])) {
    const tx = txs.get(parts[1]);
    if (parts[2] === 'fail') tx.status = 'failed';
    else { tx.status = 'success'; tx.paid = parts[2] === 'underpay' ? tx.amount - 10000 : tx.amount; tx.paidAt = new Date().toISOString(); }
    console.log(`checkout ${tx.reference} ${parts[2]}`);
    if (tx.status === 'success' && url.searchParams.get('webhook') !== 'no') await webhook(tx);
    const back = new URL(tx.callback); back.searchParams.set('trxref', tx.reference); back.searchParams.set('reference', tx.reference);
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }

  send(res, 404, { status: false, message: 'Not found' });
}).listen(PORT, () => console.log(`Fake Paystack on http://127.0.0.1:${PORT} (webhook -> ${WEBHOOK})`));
