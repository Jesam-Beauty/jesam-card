// Run the real Cloud Functions handlers against an in-memory Firestore and fake Paystack/Termii.
const Module = require('module');
const crypto = require('crypto');
const store = new Map();
class Ts { constructor(ms){this.ms=ms} toMillis(){return this.ms} toDate(){return new Date(this.ms)} static fromMillis(m){return new Ts(m)} static now(){return new Ts(Date.now())} static fromDate(d){return new Ts(d.getTime())} }
const DEL = Symbol('del');
function apply(path, d, merge){ const cur = merge ? {...(store.get(path)||{})} : {}; for (const [k,v] of Object.entries(d)) { if (k.includes('.')) { const [a,b]=k.split('.'); cur[a]={...(cur[a]||{})}; if(v===DEL) delete cur[a][b]; else cur[a][b]=v; } else if (v===DEL) delete cur[k]; else if (v && v.__union) cur[k]=[...new Set([...(cur[k]||[]), ...v.__union])]; else if (merge && v && typeof v==='object' && !(v instanceof Ts) && !Array.isArray(v) && cur[k] && typeof cur[k]==='object') cur[k]={...cur[k],...v}; else cur[k]=v; } store.set(path, cur); }
function docRef(path){ return { id: path.split('/').pop(), path, get: async()=>snap(path),
  create: async(d)=>{ if(store.has(path)) throw new Error('ALREADY_EXISTS'); store.set(path,{...d}); },
  set: async(d,o)=>apply(path,d,o&&o.merge), update: async(d)=>{ if(!store.has(path)) throw new Error('NOT_FOUND'); apply(path,d,true); } }; }
function snap(path){ const d=store.get(path); return { id:path.split('/').pop(), exists:!!d, data:()=>d && JSON.parse(JSON.stringify(d,(k,v)=>v)) && {...d}, ref:docRef(path) }; }
function collection(c){ const q=(filters=[],ord=null)=>({ where:(f,op,v)=>q([...filters,[f,op,v]],ord), orderBy:(f,dir)=>q(filters,[f,dir]), limit:()=>q(filters,ord),
  get: async()=>{ let docs=[...store.keys()].filter(k=>k.startsWith(c+'/')&&k.split('/').length===2).map(snap);
    const val=(x)=>x instanceof Ts? x.ms : x;
    for(const [f,op,v] of filters) docs=docs.filter(d=>{ const a=val(d.data()[f]), b=val(v); return op==='=='?a===b: op==='<'?a<b: op==='>='?a>=b: true; });
    if(ord) docs.sort((a,b)=>(val(a.data()[ord[0]])-val(b.data()[ord[0]]))*(ord[1]==='desc'?-1:1)); return { docs, size:docs.length, forEach:(f)=>docs.forEach(f) }; },
  doc:(id)=>docRef(c+'/'+(id||crypto.randomBytes(6).toString('hex'))), add: async(d)=>{ const r=docRef(c+'/'+crypto.randomBytes(6).toString('hex')); await r.create(d); return r; } }); return q(); }
const fakeDb = { doc: docRef, collection,
  runTransaction: async (fn) => { const writes=[]; let wrote=false; const tx={ get:async(r)=>{ if(wrote) throw new Error('READ_AFTER_WRITE'); return snap(r.path); },
    create:(r,d)=>{wrote=true; writes.push(()=>{ if(store.has(r.path)) throw new Error('ALREADY_EXISTS'); store.set(r.path,{...d}); })},
    set:(r,d,o)=>{wrote=true; writes.push(()=>apply(r.path,d,o&&o.merge))},
    update:(r,d)=>{wrote=true; writes.push(()=>{ if(!store.has(r.path)) throw new Error('NOT_FOUND'); apply(r.path,d,true); })} };
    const out=await fn(tx); writes.forEach(w=>w()); return out; } };
class HttpsError extends Error { constructor(code,msg){super(msg);this.code=code;} }
const handlers = {};
const sentSms = [];
let paystackState = {};
const refunds = [];
const fakeBcrypt = { hash: async (p)=>'h:'+p, compare: async (p,h)=>h==='h:'+p };
const origLoad = Module._load;
Module._load = function(req, ...rest){
  if(req==='firebase-admin/firestore') return { getFirestore:()=>fakeDb, Timestamp:Ts, FieldValue:{ delete:()=>DEL, arrayUnion:(...v)=>({__union:v}) } };
  if(req==='firebase-admin/app') return { initializeApp(){} };
  if(req==='firebase-admin/auth') return { getAuth:()=>({ setCustomUserClaims: async()=>{}, updateUser: async()=>{}, revokeRefreshTokens: async()=>{},
    createUser: async(u)=>{ if(u.email==='dup@jesam.com'){ const e=new Error('exists'); e.code='auth/email-already-exists'; throw e; } return {uid:'staff1', email:u.email}; },
    getUserByPhoneNumber: async(p)=>{ if(p==='+2348035556666') return {uid:'cust3'}; const e=new Error('no user'); e.code='auth/user-not-found'; throw e; } }) };
  if(req==='firebase-functions/v2/https') return { HttpsError, onCall:(o,h)=>h||o, onRequest:(o,h)=>h||o };
  if(req==='firebase-functions/v2/scheduler') return { onSchedule:(o,h)=>h };
  if(req==='firebase-functions/v2') return { setGlobalOptions(){} };
  if(req==='firebase-functions/params') return { defineSecret:(n)=>({value:()=>'sk_test_x'}), defineString:(n,o)=>({value:()=> n==='APP_URL'?'https://gift.example.com': n==='OWNER_EMAIL'?'owner@jesam.com': n==='TERMII_BASE_URL'?'https://termii.test':'x'}) };
  if(req==='firebase-functions/v1') return { region:()=>({ auth:{ user:()=>({ onCreate:(h)=>h }) } }) };
  if(req==='bcryptjs') return fakeBcrypt;
  return origLoad.call(this, req, ...rest);
};
global.fetch = async (url, opts={}) => {
  if (url.includes('/transaction/initialize')) { const b=JSON.parse(opts.body); paystackState[b.reference]={amount:b.amount}; return { ok:true, json: async()=>({status:true,data:{authorization_url:'https://checkout.paystack.com/x',reference:b.reference}}) }; }
  if (url.includes('/transaction/verify/')) { const ref=decodeURIComponent(url.split('/').pop()); const s=paystackState[ref]; return { ok:true, json: async()=>({status:true,data:{status:s.status||'success',amount:s.paid??s.amount,currency:'NGN',fees:Math.min(Math.round(s.amount*0.015)+10000,200000),paid_at:new Date().toISOString(),reference:ref}}) }; }
  if (url.includes('/refund')) { const b=JSON.parse(opts.body); if (global.refundFails) return { ok:false, status:400, json: async()=>({status:false,message:'Transaction has been fully reversed'}) }; refunds.push(b); return { ok:true, json: async()=>({status:true,data:{status:'pending',id:77,amount:b.amount}}) }; }
  if (url.includes('/api/sms/send')) { sentSms.push(JSON.parse(opts.body)); return { ok:true, json: async()=>({message:'ok'}) }; }
  throw new Error('unexpected fetch '+url);
};
const F = require('../index.js');
const L = require('../src/ledger.js');
const assert = require('assert');
const cust = { auth:{ uid:'cust1', token:{ phone_number:'+2348031112222' } } };
const friend = { auth:{ uid:'cust2', token:{ phone_number:'+2348033334444' } } };
const desk = { auth:{ uid:'desk1', token:{ role:'front_desk', email:'funmi@jesam.com' } } };
const mgr = { auth:{ uid:'mgr1', token:{ role:'manager', email:'m@jesam.com' } } };
(async () => {
  store.set('branches/b1',{name:'Lekki'}); store.set('users/desk1',{name:'Funmi A.',role:'front_desk',branchId:'b1',active:true}); store.set('users/mgr1',{name:'Mgr',role:'manager',branchId:'b1',active:true});
  store.set('users/cust1',{name:'Adaeze'});
  // 1) Buy a ₦25,000 card for self
  const p1 = await F.createPayment({ ...cust, data:{ purpose:'new_card', amountNaira:25000, buyerName:'Adaeze O.', pin:'2580' } });
  const r1 = await F.confirmPayment({ ...cust, data:{ reference:p1.reference } });
  assert.ok(r1.ok); const card = store.get('cards/'+r1.cardId); assert.equal(card.balanceKobo, 2500000);
  assert.equal(store.get('payments/'+p1.reference).details.pinHash, undefined, 'PIN hash removed from payment');
  // webhook + confirm again must not double credit
  await F.confirmPayment({ ...cust, data:{ reference:p1.reference } });
  const body = JSON.stringify({event:'charge.success',data:{reference:p1.reference}}); const sig = crypto.createHmac('sha512','sk_test_x').update(body).digest('hex');
  const res = { code:0, status(c){this.code=c;return this;}, send(){return this;} };
  await F.paystackWebhook({ method:'POST', rawBody:Buffer.from(body), body:JSON.parse(body), get:()=>sig }, res); assert.equal(res.code,200);
  await F.paystackWebhook({ method:'POST', rawBody:Buffer.from(body), body:JSON.parse(body), get:()=>'forged' }, res); assert.equal(res.code,401);
  assert.equal(store.get('cards/'+r1.cardId).balanceKobo, 2500000); console.log('✓ card bought once, webhook replay + forged webhook ignored');
  // 2) Till: wrong PIN, then ₦8,000 charge, then double-tap same reference
  const w = await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:8000, pin:'1111', reference:'RD-aaaaaaaaaaaaaaaaaaaa' } });
  assert.equal(w.ok,false); assert.match(w.error,/Wrong PIN/);
  const c1 = await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:8000, pin:'2580', reference:'RD-bbbbbbbbbbbbbbbbbbbb' } });
  assert.ok(c1.ok); assert.equal(c1.balanceAfterKobo, 1700000);
  const c2 = await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:8000, pin:'2580', reference:'RD-bbbbbbbbbbbbbbbbbbbb' } });
  assert.ok(c2.repeat); assert.equal(store.get('cards/'+r1.cardId).balanceKobo, 1700000); console.log('✓ ₦25,000 − ₦8,000 = ₦17,000; double tap charged once');
  const big = await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:20000, pin:'2580', reference:'RD-cccccccccccccccccccc' } });
  assert.equal(big.ok,false); console.log('✓ over-balance charge refused:', big.error);
  // 3) Customer can't use the till; front desk can't reverse
  await assert.rejects(F.tillCharge({ ...cust, data:{ number:card.number, amountNaira:1, pin:'2580', reference:'RD-dddddddddddddddddddd' } }), /access/);
  await assert.rejects(F.reverseEntry({ ...desk, data:{ entryId:'RD-bbbbbbbbbbbbbbbbbbbb', reason:'testing reversal rights' } }), /access/);
  // 4) Cash top-up ₦10,000, then manager reverses the ₦8,000 charge (twice → refused)
  const t = await F.tillTopup({ ...desk, data:{ number:card.number, amountNaira:10000, method:'cash', reference:'TU-eeeeeeeeeeeeeeeeeeee' } }); assert.equal(t.balanceAfterKobo, 2700000);
  const rv = await F.reverseEntry({ ...mgr, data:{ entryId:'RD-bbbbbbbbbbbbbbbbbbbb', reason:'Customer was charged for the wrong item' } }); assert.equal(rv.balanceAfterKobo, 3500000);
  await assert.rejects(F.reverseEntry({ ...mgr, data:{ entryId:'RD-bbbbbbbbbbbbbbbbbbbb', reason:'Customer was charged for the wrong item' } }), /already/);
  console.log('✓ cash top-up + manager correction (once only) — balance', store.get('cards/'+r1.cardId).balanceKobo/100);
  // 5) PIN lockout after 5 wrong tries
  for (let i=0;i<5;i++) await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:100, pin:'9999', reference:'RD-ffffffffffffffffff'+i } });
  const locked = await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:100, pin:'2580', reference:'RD-gggggggggggggggggggg' } });
  assert.equal(locked.ok,false); assert.match(locked.error,/locked/); console.log('✓ card locks after 5 wrong PINs');
  // 6) Gift: Adaeze sends ₦50,000 to a friend; friend claims and sets PIN
  const p2 = await F.createPayment({ ...cust, data:{ purpose:'new_card', amountNaira:50000, buyerName:'Adaeze O.', gift:{ name:'Ngozi', phone:'08033334444', message:'Happy birthday!' } } });
  const r2 = await F.confirmPayment({ ...cust, data:{ reference:p2.reference } });
  const g = store.get('cards/'+r2.cardId); assert.equal(g.status,'unclaimed'); assert.equal(g.holderPhone,'+2348033334444');
  await assert.rejects(F.claimCard({ ...cust, data:{ cardId:r2.cardId, pin:'2468' } }), /addressed/);
  await F.claimCard({ ...friend, data:{ cardId:r2.cardId, pin:'2468' } }); assert.equal(store.get('cards/'+r2.cardId).ownerUid,'cust2');
  console.log('✓ gift claimed only by the phone it was sent to');
  // 7) Underpayment is caught
  const p3 = await F.createPayment({ ...friend, data:{ purpose:'topup', cardId:r2.cardId, amountNaira:20000, buyerName:'Ngozi' } });
  paystackState[p3.reference].paid = 100000;
  const r3 = await F.confirmPayment({ ...friend, data:{ reference:p3.reference } });
  assert.equal(r3.ok,false); assert.equal(store.get('payments/'+p3.reference).status,'amount_mismatch'); assert.equal(store.get('cards/'+r2.cardId).balanceKobo, 5000000);
  console.log('✓ amount mismatch is not credited and is flagged');
  // 8) Integrity + reconciliation + end of day
  const ic = await L.integrityCheck(); assert.ok(ic.ok, JSON.stringify(ic.problems)); console.log('✓ integrity check clean — owed to customers ₦'+ic.liabilityKobo/100);
  const day = new Date(Date.now()+3600e3).toISOString().slice(0,10);
  const rec = await F.reconciliation({ ...mgr, data:{ from:day, to:day } }); console.log('✓ reconciliation: paid ₦'+rec.totals.paidKobo/100+', credited ₦'+rec.totals.creditedKobo/100+', problems '+rec.totals.problems);
  assert.equal(rec.totals.paidKobo, rec.totals.creditedKobo); assert.equal(rec.totals.problems,1);
  const eod = await F.endOfDay({ ...desk, data:{ day } }); console.log('✓ end of day rows:', eod.rows.map(r=>`${r.type}/${r.method} ${r.count}× ₦${r.totalKobo/100}`).join(', '));
  const dash = await F.dashboard({ ...mgr, data:{ from:day, to:day } }); console.log('✓ dashboard: liability ₦'+dash.liabilityKobo/100+', loaded ₦'+dash.loadedKobo/100+', spent ₦'+dash.spentKobo/100);
  const csv = await F.exportLedger({ ...mgr, data:{ from:day, to:day } }); console.log('✓ CSV rows:', csv.rows);
  await features(card, r2);
  console.log('SMS sent:', sentSms.length, '—', sentSms.map(s=>s.sms.slice(0,60)).join(' | '));
  console.log('ALL FUNCTION TESTS PASSED');
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });

// ---------- new features and bug fixes ----------
async function features(card, r2) {
  const F = require('../index.js');
  const L = require('../src/ledger.js');
  const owner = { auth:{ uid:'own1', token:{ role:'owner', email:'owner@jesam.com' } } };
  const desk = { auth:{ uid:'desk1', token:{ role:'front_desk', email:'funmi@jesam.com' } } };
  const mgr = { auth:{ uid:'mgr1', token:{ role:'manager', email:'m@jesam.com' } } };
  const cust = { auth:{ uid:'cust1', token:{ phone_number:'+2348031112222' } } };
  const now = () => Math.floor(Date.now()/1000);
  const friendFresh = { auth:{ uid:'cust2', token:{ phone_number:'+2348033334444', auth_time: now() } } };
  const friendStale = { auth:{ uid:'cust2', token:{ phone_number:'+2348033334444', auth_time: now() - 3600 } } };
  const cust4 = { auth:{ uid:'cust4', token:{ phone_number:'+2348037778888' } } };
  const rf = (p) => p + '-' + crypto.randomBytes(10).toString('hex');
  const day = new Date(Date.now()+3600e3).toISOString().slice(0,10);
  store.set('users/own1', { role:'owner', active:true, email:'owner@jesam.com' });
  const cid = store.get('cardNumbers/'+card.number).cardId;

  // A) The owner has no branch until they pick one, then can use the till
  await assert.rejects(F.tillTopup({ ...owner, data:{ number:card.number, amountNaira:1000, method:'cash', reference:rf('TU') } }), /branch/);
  await assert.rejects(F.setMyBranch({ ...desk, data:{ branchId:'b1' } }), /access/);
  await F.setMyBranch({ ...owner, data:{ branchId:'b1' } });
  assert.ok((await F.tillTopup({ ...owner, data:{ number:card.number, amountNaira:1000, method:'cash', reference:rf('TU') } })).ok);
  console.log('✓ owner chooses a working branch and can use the till');

  // B) Locked card: front desk can't unlock, a manager can
  assert.match((await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:100, pin:'2580', reference:rf('RD') } })).error, /locked/);
  await assert.rejects(F.unlockCard({ ...desk, data:{ cardId:cid, reason:'customer present' } }), /access/);
  await F.unlockCard({ ...mgr, data:{ cardId:cid, reason:'Customer present with ID' } });
  assert.ok((await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:100, pin:'2580', reference:rf('RD') } })).ok);
  console.log('✓ manager unlocks a locked card');

  // C) PIN reset at the counter needs the ID check; old PIN stops working
  await assert.rejects(F.resetPinAtCounter({ ...mgr, data:{ cardId:cid, newPin:'3579' } }), /ID/);
  await assert.rejects(F.resetPinAtCounter({ ...desk, data:{ cardId:cid, newPin:'3579', idChecked:true } }), /access/);
  await F.resetPinAtCounter({ ...mgr, data:{ cardId:cid, newPin:'3579', idChecked:true } });
  assert.equal((await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:100, pin:'2580', reference:rf('RD') } })).ok, false);
  assert.ok((await F.tillCharge({ ...desk, data:{ number:card.number, amountNaira:100, pin:'3579', reference:rf('RD') } })).ok);
  assert.ok(sentSms.some((m) => /PIN .* was reset at Lekki/.test(m.sms)));
  console.log('✓ PIN reset at the counter (ID checked, customer SMS sent)');

  // D) Self-service PIN reset needs a fresh SMS verification and can be switched off
  await assert.rejects(F.resetMyPin({ ...friendStale, data:{ cardId:r2.cardId, newPin:'4826' } }), /confirm your phone/);
  await assert.rejects(F.resetMyPin({ ...friendFresh, data:{ cardId:cid, newPin:'4826' } }), /Not your card/);
  await F.resetMyPin({ ...friendFresh, data:{ cardId:r2.cardId, newPin:'4826' } });
  const fr = store.get('cards/'+r2.cardId).number;
  assert.ok((await F.tillCharge({ ...desk, data:{ number:fr, amountNaira:100, pin:'4826', reference:rf('RD') } })).ok);
  store.set('settings/app', { ...(store.get('settings/app')||{}), allowSelfPinReset:false });
  await assert.rejects(F.resetMyPin({ ...friendFresh, data:{ cardId:r2.cardId, newPin:'5937' } }), /turned off/);
  store.set('settings/app', { ...store.get('settings/app'), allowSelfPinReset:true });
  console.log('✓ self-service PIN reset: fresh SMS required, owner can turn it off');

  // E) Walk-in sale for the customer: PIN set at the till, linked when they sign in, idempotent
  const nref = rf('NC');
  const low = await F.tillSellCard({ ...desk, data:{ holderName:'Bisi', holderPhone:'08037778888', amountNaira:100, method:'cash', pin:'1357', reference:rf('NC') } });
  assert.equal(low.ok, false);
  const sale = await F.tillSellCard({ ...desk, data:{ holderName:'Bisi Ade', holderPhone:'08037778888', amountNaira:20000, method:'cash', pin:'1357', reference:nref } });
  const again = await F.tillSellCard({ ...desk, data:{ holderName:'Bisi Ade', holderPhone:'08037778888', amountNaira:20000, method:'cash', pin:'1357', reference:nref } });
  assert.ok(sale.ok && again.repeat && again.number === sale.number);
  assert.equal(store.get('cards/'+sale.cardId).ownerUid, null);
  assert.equal((await F.linkMyCards({ ...cust4, data:{} })).linked, 1);
  assert.equal(store.get('cards/'+sale.cardId).ownerUid, 'cust4');
  assert.ok((await F.tillCharge({ ...desk, data:{ number:sale.number, amountNaira:5000, pin:'1357', reference:rf('RD') } })).ok);
  const known = await F.tillSellCard({ ...desk, data:{ holderName:'Kemi', holderPhone:'08035556666', amountNaira:10000, method:'pos', pin:'1357', reference:rf('NC') } });
  assert.equal(store.get('cards/'+known.cardId).ownerUid, 'cust3');
  console.log('✓ in-store sale: card works at once, joins the customer’s app account, never sold twice');

  // F) Walk-in gift: unclaimed until claimed or activated at the counter
  const gs = await F.tillSellCard({ ...desk, data:{ holderName:'Tolu', holderPhone:'08039990000', amountNaira:15000, method:'bank_transfer', gift:{ buyerName:'Bisi Ade', message:'Enjoy!' }, reference:rf('NC') } });
  assert.equal(store.get('cards/'+gs.cardId).status, 'unclaimed');
  assert.match((await F.tillCharge({ ...desk, data:{ number:gs.number, amountNaira:100, pin:'1357', reference:rf('RD') } })).error, /claimed/);
  const act = await F.resetPinAtCounter({ ...mgr, data:{ cardId:gs.cardId, newPin:'8642', idChecked:true } });
  assert.ok(act.activated);
  assert.ok((await F.tillCharge({ ...desk, data:{ number:gs.number, amountNaira:1000, pin:'8642', reference:rf('RD') } })).ok);
  console.log('✓ in-store gift: recipient SMS, activated at the counter with ID');

  // G) Lost card: new number, old number refused, balance kept
  const before = store.get('cards/'+cid).balanceKobo;
  const rep = await F.replaceCard({ ...mgr, data:{ cardId:cid, reason:'Customer lost the card' } });
  await assert.rejects(F.tillLookup({ ...desk, data:{ number:card.number } }), /replaced/);
  const lk = await F.tillLookup({ ...desk, data:{ number:rep.number } });
  assert.equal(lk.balanceKobo, before); assert.equal(lk.cardId, cid);
  console.log('✓ replaced card: old number refused, new number carries the balance');

  // H) Move a card to another phone: it leaves the old app account
  await F.updateCardHolder({ ...mgr, data:{ cardId:sale.cardId, holderName:'Bisi Adeyemi', holderPhone:'08030001111', reason:'Customer changed number' } });
  assert.equal(store.get('cards/'+sale.cardId).ownerUid, null); assert.equal(store.get('cards/'+sale.cardId).holderPhone, '+2348030001111');
  console.log('✓ holder phone change unlinks the old account; both numbers notified');

  // I) Gifts sent: list without balance, resend with a rate limit, buyer only
  const pg = await F.createPayment({ ...cust, data:{ purpose:'new_card', amountNaira:10000, buyerName:'Adaeze O.', gift:{ name:'Chi', phone:'08031234567' } } });
  const rg = await F.confirmPayment({ ...cust, data:{ reference:pg.reference } });
  const mine = await F.myGifts({ ...cust, data:{} });
  const sentG = mine.find((x) => x.id === rg.cardId);
  assert.ok(sentG && sentG.claimed === false && sentG.balanceKobo === undefined);
  await F.resendGift({ ...cust, data:{ cardId:rg.cardId } });
  await assert.rejects(F.resendGift({ ...cust, data:{ cardId:rg.cardId } }), /few minutes/);
  await assert.rejects(F.resendGift({ ...friendFresh, data:{ cardId:rg.cardId } }), /only resend/);
  console.log('✓ gifts sent: listed without balances, reminder rate-limited, buyer only');

  // J) Paystack refunds on reversal, refund failure + retry, refund webhook
  const pr = await F.createPayment({ ...cust, data:{ purpose:'new_card', amountNaira:10000, buyerName:'Adaeze O.', pin:'2580' } });
  const rr = await F.confirmPayment({ ...cust, data:{ reference:pr.reference } });
  const rv1 = await F.reverseEntry({ ...mgr, data:{ entryId:'PS-'+pr.reference, reason:'Customer asked for a refund', refund:true } });
  assert.equal(rv1.refund.status, 'pending'); assert.equal(refunds.length, 1); assert.equal(refunds[0].amount, 1000000);
  assert.equal(store.get('cards/'+rr.cardId).balanceKobo, 0);
  await assert.rejects(F.reverseEntry({ ...mgr, data:{ entryId:'RD-bbbbbbbbbbbbbbbbbbbb', reason:'refund a till purchase', refund:true } }), /already|Only online/);
  const pf = await F.createPayment({ ...cust, data:{ purpose:'new_card', amountNaira:7000, buyerName:'Adaeze O.', pin:'2580' } });
  await F.confirmPayment({ ...cust, data:{ reference:pf.reference } });
  global.refundFails = true;
  const rv2 = await F.reverseEntry({ ...mgr, data:{ entryId:'PS-'+pf.reference, reason:'Duplicate purchase by mistake', refund:true } });
  assert.equal(rv2.refund.status, 'failed');
  let rec = await F.reconciliation({ ...mgr, data:{ from:day, to:day } });
  assert.ok(rec.rows.find((r) => r.reference === pf.reference).problem.includes('Refund failed'));
  global.refundFails = false;
  assert.ok((await F.retryRefund({ ...mgr, data:{ reference:pf.reference } })).ok);
  const wb = JSON.stringify({ event:'refund.processed', data:{ status:'processed', transaction_reference:pr.reference } });
  const res = { code:0, status(c){this.code=c;return this;}, send(){return this;} };
  await F.paystackWebhook({ method:'POST', rawBody:Buffer.from(wb), body:JSON.parse(wb), get:()=>crypto.createHmac('sha512','sk_test_x').update(wb).digest('hex') }, res);
  assert.equal(store.get('payments/'+pr.reference).refund.status, 'processed');
  rec = await F.reconciliation({ ...mgr, data:{ from:day, to:day } });
  assert.equal(rec.totals.refundedKobo, 1700000);
  console.log('✓ refunds: sent to Paystack, failure flagged + retried, webhook updates status; settlement ₦'+rec.totals.expectedSettlementKobo/100);

  // K) Money paid online is credited even if it takes the card past the limit
  const pt = await F.createPayment({ ...friendFresh, data:{ purpose:'topup', cardId:r2.cardId, amountNaira:440000, buyerName:'Ngozi' } });
  await F.tillTopup({ ...desk, data:{ number:fr, amountNaira:20000, method:'cash', reference:rf('TU') } });
  const over = await F.confirmPayment({ ...friendFresh, data:{ reference:pt.reference } });
  assert.ok(over.ok); assert.ok(store.get('cards/'+r2.cardId).balanceKobo > 50000000);
  assert.ok([...store.entries()].some(([k, v]) => k.startsWith('audit/') && v.action === 'card_over_limit'));
  console.log('✓ paid online but over the limit: credited (not lost) and flagged in the audit log');

  // L) End of day: counter money includes card sales and is reduced by reversals
  const e1 = await F.endOfDay({ ...desk, data:{ day } });
  const funmi = (e) => e.handover.find((h) => h.staff === 'Funmi A.');
  const cash1 = funmi(e1).cash;
  await F.reverseEntry({ ...mgr, data:{ entryId:'TU-eeeeeeeeeeeeeeeeeeee', reason:'Top-up entered twice by mistake' } });
  const e2 = await F.endOfDay({ ...desk, data:{ day } });
  assert.equal(funmi(e2).cash, cash1 - 1000000);
  assert.ok(funmi(e2).pos === 1000000 && funmi(e2).bank_transfer === 1500000, JSON.stringify(funmi(e2)));
  console.log('✓ end of day handover: cash ₦'+funmi(e2).cash/100+' after a ₦10,000 reversal, transfer ₦'+funmi(e2).bank_transfer/100);

  // M) Staff creation errors are readable; settings have sane bounds
  await assert.rejects(F.createStaff({ ...owner, data:{ name:'Dup', email:'dup@jesam.com', password:'longenough1', role:'front_desk', branchId:'b1' } }), /already exists/);
  await assert.rejects(F.createStaff({ ...owner, data:{ name:'Bad', email:'not-an-email', password:'longenough1', role:'front_desk', branchId:'b1' } }), /valid email/);
  await assert.rejects(F.updateSettings({ ...owner, data:{ pinMaxAttempts:1 } }), /between 3 and 10/);
  await assert.rejects(F.updateSettings({ ...owner, data:{ minLoadKobo:60000000 } }), /minimums/);
  await assert.rejects(F.createPayment({ ...cust, data:{ purpose:'new_card', amountNaira:10000, buyerName:'A O', pin:'2580', email:'bad@' } }), /email/);
  console.log('✓ readable staff errors, settings bounds, email check');

  // N) CSV export neutralises spreadsheet formulas in names
  await F.updateCardHolder({ ...mgr, data:{ cardId:gs.cardId, holderName:'=HYPERLINK("http://x")', holderPhone:'08039990000', reason:'formula injection test' } });
  await F.tillTopup({ ...desk, data:{ number:gs.number, amountNaira:1000, method:'cash', reference:rf('TU') } });
  const csv = await F.exportLedger({ ...mgr, data:{ from:day, to:day } });
  assert.ok(csv.csv.includes(`"'=HYPERLINK(""http://x"")"`) && !/,=HYPERLINK/.test(csv.csv));
  console.log('✓ CSV export is safe to open in Excel');

  // O) The sign-up trigger never overwrites a staff profile
  store.set('users/staff9', { role:'front_desk', branchId:'b1', name:'Seyi' });
  await F.onUserCreated({ uid:'staff9', email:'seyi@jesam.com' });
  assert.equal(store.get('users/staff9').role, 'front_desk'); assert.equal(store.get('users/staff9').branchId, 'b1');
  console.log('✓ sign-up trigger keeps staff role and branch');

  const ic = await L.integrityCheck(); assert.ok(ic.ok, JSON.stringify(ic.problems));
  console.log('✓ integrity check still clean after all of it — '+ic.cards+' cards, '+ic.entries+' entries');
}
