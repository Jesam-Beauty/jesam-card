export const naira = (kobo) => '₦' + ((kobo || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });
export const pretty = (n = '') => `JB ${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
export const mask = (n = '') => `JB •••• •••• ${n.slice(8)}`;
export const digits = (s) => String(s || '').replace(/\D/g, '');
export const when = (ms) => new Date(ms).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const daysAgo = (n) => { const d = new Date(Date.now() - n * 864e5); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const newRef = (prefix) => `${prefix}-${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(3)).join('').slice(0, 20)}`;
export const TYPE_LABEL = { load: 'New card', topup: 'Top-up', redemption: 'Purchase', reversal: 'Correction' };
export const METHOD_LABEL = { paystack: 'Paystack', cash: 'Cash', pos: 'POS', bank_transfer: 'Bank transfer', gift_card: 'Gift card', correction: 'Correction' };
export function ngPhone(p) {
  let d = digits(p);
  if (d.startsWith('0') && d.length === 11) d = '234' + d.slice(1);
  return /^234\d{10}$/.test(d) ? '+' + d : null;
}
