// Paystack and Termii (SMS) — the only outside services the server talks to.
const crypto = require('crypto');

const EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';
// Local testing only: the emulator may point at a stand-in Paystack (scripts/fake-paystack.js).
// Deployed functions always talk to the real Paystack.
const PAYSTACK = (EMULATOR && process.env.PAYSTACK_API_URL) || 'https://api.paystack.co';

async function paystackInit(secret, { email, amountKobo, reference, callbackUrl, metadata }) {
  const res = await fetch(`${PAYSTACK}/transaction/initialize`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      amount: amountKobo,
      currency: 'NGN',
      reference,
      callback_url: callbackUrl,
      channels: ['card', 'bank', 'ussd', 'bank_transfer'],
      metadata,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.status) throw new Error(`Paystack initialize failed: ${json.message || res.status}`);
  return json.data; // { authorization_url, access_code, reference }
}

/** Ask Paystack directly whether a payment succeeded. Never trust the browser. */
async function paystackVerify(secret, reference) {
  const res = await fetch(`${PAYSTACK}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  const json = await res.json();
  if (!res.ok || !json.status) throw new Error(`Paystack verify failed: ${json.message || res.status}`);
  return json.data; // { status, amount, currency, fees, paid_at, channel, reference, ... }
}

/** Refund a Paystack payment (all of it, or `amountKobo`). Paystack processes it asynchronously. */
async function paystackRefund(secret, { reference, amountKobo, note }) {
  const res = await fetch(`${PAYSTACK}/refund`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction: reference, amount: amountKobo, currency: 'NGN', merchant_note: note ? String(note).slice(0, 200) : undefined }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.status) throw new Error(`Paystack refund failed: ${json.message || res.status}`);
  return json.data; // { status: 'pending' | 'processing' | 'processed' | ..., id, amount, ... }
}

function paystackSignatureValid(secret, rawBody, signature) {
  if (!signature || !rawBody) return false;
  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Send an SMS through Termii. Failures are logged, never block a transaction. */
async function sendSms({ baseUrl, apiKey, senderId, channel }, to, text) {
  if (!apiKey || !baseUrl) {
    if (EMULATOR) console.log(`[SMS not sent: Termii not configured] to ${to}: ${text}`);
    return { skipped: true };
  }
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: String(to).replace(/\D/g, ''), from: senderId, sms: text, type: 'plain', channel: channel || 'dnd', api_key: apiKey }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) console.error('Termii error', res.status, json);
    return json;
  } catch (e) {
    console.error('Termii send failed', e);
    return { error: String(e) };
  }
}

module.exports = { paystackInit, paystackVerify, paystackRefund, paystackSignatureValid, sendSms };
