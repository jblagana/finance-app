'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../app.js'),'utf8');
const start = code.indexOf('  var CONN_RESEND_MS');
const stop = code.indexOf('  // ---------- v75.29', start);
const liveStart = code.indexOf('  function connLiveStart()');
const liveEnd = code.indexOf('  // a message from the friend', liveStart);
assert(start >= 0 && stop > start && liveStart > stop && liveEnd > liveStart);
const entries = Array.from({length:5}, (_,n) => ({cid:'entry'+n,cv:2,cr:'same'+n,cst:'wait',csent:Date.now()}));
entries.push({cid:'confirmed',cst:'ok'}, {id:'private'}, {cid:'declined',cst:'no'});
const p = {id:'one',entries,conn:{side:'a',st:'linked',relay:'mock',out:entries.slice(0,2).map(e=>({...e}))}};
const received = new Map();
let poll, pulls=0, liveWrites=0, saves=0, failSend=false;
const ctx = vm.createContext({
  connFind:()=>p, connLive:()=>true, state:{owed:{people:[p]}}, connAnyLive:()=>true,
  connEntryMsg:e=>({cid:e.cid,cv:e.cv,cr:e.cr,t:'e'}), connQueue:(_,m)=>p.conn.out.push(m),
  queuePaymentQRs:()=>false,paymentQRProfile:()=>({revision:0}),connSeal:(_,m)=>Promise.resolve(m),
  connOther:()=> 'b', connFsSend:()=>{liveWrites++}, saveOwed:()=>{saves++;return Promise.resolve()},emitOwed:()=>{},
  connCall:(_,m)=>{
    if(m.op==='pull'){pulls++;return Promise.resolve({msgs:[]});}
    if(failSend) return Promise.reject(Error('temporary'));
    received.set(m.msg.cid,m.msg);return Promise.resolve({});
  },
  document:{visibilityState:'visible'}, window:{crypto:{}}, crypto:{subtle:{}},
  cloudAuthSettled:()=>Promise.resolve(),cloudFb:{auth:{currentUser:{}}},
  connFsWatch:()=>{}, connFsOk:true, connPollT:null, setInterval:fn=>{poll=fn;return 1},
  setTimeout:()=>0,clearTimeout:()=>{}
});
vm.runInContext(code.slice(start,stop)+code.slice(liveStart,liveEnd),ctx);
(async()=>{
  await ctx.connSync('one',true);
  assert.equal(received.size,5,'Check now must send all five waiting entries, not just the two still queued');
  assert.equal(liveWrites,5);
  assert.equal(p.conn.out.length,0);
  for (const e of entries.slice(0,5)) {
    assert.equal(received.get(e.cid).cv,e.cv);
    assert.equal(received.get(e.cid).cr,e.cr);
  }
  failSend=true;
  const priorSaves=saves;
  await ctx.connSync('one',true);
  assert.equal(p.conn.out.length,5,'temporary failure must leave original retries queued');
  assert.ok(saves>priorSaves,'new retry queue must be persisted after a failure');
  failSend=false;
  await ctx.connSync('one');
  assert.equal(received.size,5,'retry uses existing entry IDs');
  assert.equal(p.conn.out.length,0);
  ctx.connLiveStart();
  const priorPulls=pulls;
  await poll();
  assert.equal(pulls,priorPulls+1,'a healthy live listener cannot permanently disable relay polling');
  console.log('Owed retry regression passed');
})().catch(e=>{console.error(e);process.exitCode=1});
