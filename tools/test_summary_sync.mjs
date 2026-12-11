import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const fromSource = (path) => import('data:text/javascript;base64,' + readFileSync(new URL(path, import.meta.url)).toString('base64'));
const origin = 'https://jblagana.github.io';
const endpoint = 'https://my-finai.example.workers.dev/summary';
const token = 'a'.repeat(64);
const day = '2026-12-11';
const payload = {version:1, weeks: ['2026-11-16','2026-11-23','2026-11-30','2026-12-07'].map(d => [d, 100, 0, 0, 0, 0, 0, 0])};

test('weekly spending contains only fixed totals and excludes transfers, future rows and other people’s expenses', async () => {
  const summary = (await import("../summary.js")).default;
  const expense = {kind:'card_charge', date:'2026-12-07', amount:10.20, category:'Food', account:'secret bank', note:'secret note'};
  const rows = [expense, {...expense, id:'mine', amount:2.01}, {...expense, id:'theirs', amount:250}, {...expense, category:'Sensitive custom label', amount:3.45},
    {...expense, date:'2026-12-06', amount:2.50}, {...expense, date:'2026-12-12', amount:400}, {...expense, date:'2026-11-15', amount:400},
    {...expense, kind:'card_payment'}, {...expense, kind:'cash_in'}, {...expense, category:'Move'}, {...expense, xfer:'a'},
    {...expense, note:'Owed · friend · theirs'}, {...expense, note:'Owed · friend · you paid back'}];
  const got = summary.build(rows, {mine:{mine:true,dir:'ipf'},theirs:{mine:false,leg:'ipf'}}, day);
  assert.deepEqual(got, {version:1,weeks:[
    ['2026-11-16',0,0,0,0,0,0,0],['2026-11-23',0,0,0,0,0,0,0],['2026-11-30',250,0,0,0,0,0,0],['2026-12-07',1221,0,0,0,0,0,345]
  ]});
  assert.doesNotMatch(JSON.stringify(got), /secret|custom|mine|theirs/);
  assert.equal(summary.build([], {}, '2027-01-04').weeks[0][0], '2026-12-14');
  assert.equal(summary.endpoint(endpoint), endpoint);
  for (const bad of ['http://example.com/summary','https://example.com/summary?t=secret','https://user:pass@example.com/summary','https://example.com/conn','https://example.com/summary#x']) assert.equal(summary.endpoint(bad),'');
});

function request(body, key=token, from=origin) {
  return new Request(endpoint, {method:'POST', headers:{origin:from, 'content-type':'application/json'}, body:JSON.stringify({token:key,...body})});
}
const {publicKey, privateKey} = generateKeyPairSync('rsa', {modulusLength:2048});
const env = {ALLOWED_ORIGIN:origin, SUMMARY_WRITE_TOKEN:token, SUMMARY_SHEET_ID:'privateSheetId_42',
  SUMMARY_GOOGLE_SERVICE_ACCOUNT:JSON.stringify({client_email:'fixture@example.iam.gserviceaccount.com', private_key:privateKey.export({type:'pkcs8',format:'pem'})})};

test('relay validates, authenticates, and only writes raw aggregate rows to the configured Sheet', async (t) => {
  const worker = (await fromSource('../worker/worker.js')).default;
  const calls = [];
  t.mock.method(globalThis,'fetch', async (url, options) => {
    calls.push({url,options});
    if (url === 'https://oauth2.googleapis.com/token') {
      const assertion = new URLSearchParams(options.body).get('assertion');
      const [head,claims,sig] = assertion.split('.');
      assert.ok(verify('RSA-SHA256',Buffer.from(head+'.'+claims),publicKey,Buffer.from(sig,'base64url')));
      assert.equal(JSON.parse(Buffer.from(claims,'base64url')).aud,url);
      return Response.json({access_token:'fixture-access'});
    }
    return Response.json({updatedRows:6});
  });
  assert.equal((await worker.fetch(request(payload),{ALLOWED_ORIGIN:origin})).status,503);
  assert.equal((await worker.fetch(request(payload,'b'.repeat(64)),env)).status,401);
  assert.equal((await worker.fetch(request(payload,token,'https://unrelated.example'),env)).status,403);
  assert.equal((await worker.fetch(request({...payload, note:'private'}),env)).status,400);
  assert.equal((await worker.fetch(request({...payload,weeks:[['2026-12-07',1]]}),env)).status,400);
  assert.equal(calls.length,0);
  const response = await worker.fetch(request(payload),env);
  assert.equal(response.status,200);
  assert.match((await response.json()).syncedAt,/T.*Z$/);
  assert.equal(calls.length,2);
  const write = calls[1];
  assert.match(write.url,/privateSheetId_42\/values\/.*valueInputOption=RAW$/);
  assert.equal(write.options.method,'PUT');
  const values = JSON.parse(write.options.body).values;
  assert.equal(values[1].at(-1),'Total (PHP)');
  assert.deepEqual(values.at(-1), ['2026-12-07',1,0,0,0,0,0,0,1]);
});
