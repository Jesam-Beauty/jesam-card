// Run the real Cloud Functions handlers against an in-memory Firestore and fake Paystack/Termii.
const Module = require('module');
const crypto = require('crypto');
const store = new Map();
class Ts { constructor(ms){this.ms=ms} toMillis(){return this.ms} toDate(){return new Date(this.ms)} static fromMillis(m){return new Ts(m)} static now(){return new Ts(Date.now())} static fromDate(d){return new Ts(d.getTime())} }
const DEL = Symbol('del');
function apply(path, d, merge){ const cur = merge ? {...(store.get(path)||{})} : {}; for (const [k,v] of Object.entries(d)) { if (k.includes('.')) { const [a,b]=k.split('.'); cur[a]={...(cur[a]||{})}; if(v===DEL) delete cur[a][b]; else cur[a][b]=v; } else if (v===DEL) delete cur[k]; else cur[k]=v; } store.set(path, cur); }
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
const fakeBcrypt = { hash: async (p)=>'h:'+p, compare: async (p,h)=>h==='h:'+p };
const origLoad = Module._load;
Module._load = function(req, ...rest){
  if(req==='firebase-admin/firestore') return { getFirestore:()=>fakeDb, Timestamp:Ts, FieldValue:{ delete:()=>DEL } };
  if(req==='firebase-admin/app') return { initializeApp(){} };
  if(req==='firebase-admin/auth') return { getAuth:()=>({ setCustomUserClaims: async()=>{}, createUser: async(u)=>({uid:'staff1', email:u.email}), updateUser: async()=>{}, revokeRefreshTokens: async()=>{} }) };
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
  console.log('SMS sent:', sentSms.length, '—', sentSms.map(s=>s.sms.slice(0,60)).join(' | '));
  console.log('ALL FUNCTION TESTS PASSED');
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });
