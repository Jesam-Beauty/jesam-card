// Minimal in-memory Firestore to exercise ledger.js
const Module = require('module');
const store = new Map();
class Ts { constructor(ms){this.ms=ms} toMillis(){return this.ms} static fromMillis(m){return new Ts(m)} static now(){return new Ts(Date.now())} }
function docRef(path){ return { id: path.split('/').pop(), path,
  get: async()=>snap(path), create: async(d)=>{ if(store.has(path)) throw new Error('ALREADY_EXISTS'); store.set(path,{...d}); } }; }
function snap(path){ const d=store.get(path); return { id:path.split('/').pop(), exists:!!d, data:()=>d && {...d}, ref:docRef(path) }; }
function collection(c){ const q=(filters=[],ord=null)=>({ where:(f,op,v)=>q([...filters,[f,op,v]],ord), orderBy:(f)=>q(filters,f),
  get: async()=>{ let docs=[...store.keys()].filter(k=>k.startsWith(c+'/')&&k.split('/').length===2).map(snap);
    for(const [f,op,v] of filters) docs=docs.filter(d=>d.data()[f]===v);
    if(ord) docs.sort((a,b)=>a.data()[ord]-b.data()[ord]); return { docs, size:docs.length }; },
  doc:(id)=>docRef(c+'/'+(id||Math.random().toString(36).slice(2))) }); return q(); }
const fakeDb = { doc: docRef, collection,
  runTransaction: async (fn) => { const writes=[]; const tx={ get:async(r)=>snap(r.path),
    create:(r,d)=>writes.push(()=>{ if(store.has(r.path)) throw new Error('ALREADY_EXISTS'); store.set(r.path,{...d}); }),
    set:(r,d)=>writes.push(()=>store.set(r.path,{...d})),
    update:(r,d)=>writes.push(()=>{ if(!store.has(r.path)) throw new Error('NOT_FOUND'); store.set(r.path,{...store.get(r.path),...d}); }) };
    const out=await fn(tx); writes.forEach(w=>w()); return out; } };
const origLoad = Module._load;
Module._load = function(req, ...rest){ if(req==='firebase-admin/firestore') return { getFirestore:()=>fakeDb, Timestamp:Ts }; return origLoad.call(this, req, ...rest); };
const L = require('../src/ledger.js');
const assert = require('assert');
(async () => {
  const cardRef = fakeDb.doc('cards/c1');
  store.set('cards/c1', { number:'123456789012', holderName:'Adaeze', balanceKobo:0, entryCount:0, lastEntryHash:'', loadedKobo:0, spentKobo:0 });
  const settings = L.DEFAULT_SETTINGS;
  const post = (type, amt, ref) => fakeDb.runTransaction(async tx => { const c=(await tx.get(cardRef)).data(); return L.postEntry(tx,{cardRef,card:c,settings,type,amountKobo:amt,channel:'in_store',method:'cash',reference:ref}); });
  await post('load', 2500000, 'PS-1');
  await post('redemption', -800000, 'RD-1');
  let c = store.get('cards/c1'); assert.equal(c.balanceKobo, 1700000); assert.equal(c.spentKobo, 800000);
  await assert.rejects(post('redemption', -1800000, 'RD-2'), /INSUFFICIENT_BALANCE/);
  await assert.rejects(post('redemption', -100, 'RD-1'), /ALREADY_EXISTS/); // same reference can't post twice
  await assert.rejects(post('topup', 49000000, 'TU-1'), /MAX_BALANCE/);
  await post('reversal', 800000, 'RV-RD-1');
  c = store.get('cards/c1'); assert.equal(c.balanceKobo, 2500000); assert.equal(c.entryCount, 3);
  let r = await L.integrityCheck(); assert.ok(r.ok, JSON.stringify(r.problems)); assert.equal(r.liabilityKobo, 2500000);
  console.log('clean ledger:', r.ok, r.entries, 'entries, liability', r.liabilityKobo);
  // Tamper: someone edits an amount directly in the database
  const e = store.get('ledger/RD-1'); store.set('ledger/RD-1', { ...e, amountKobo: -80000, balanceAfterKobo: 2420000 });
  r = await L.integrityCheck(); console.log('after tampering:', r.ok, r.problems.map(p=>p.problem));
  assert.ok(!r.ok);
  store.set('ledger/RD-1', e);
  // Tamper: someone deletes an entry
  store.delete('ledger/RD-1'); r = await L.integrityCheck(); console.log('after deletion:', r.ok, r.problems.length, 'problems'); assert.ok(!r.ok);
  console.log('ALL LEDGER TESTS PASSED');
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });
