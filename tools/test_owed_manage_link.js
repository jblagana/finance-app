'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const start = app.indexOf('  function connStatusHTML(');
const end = app.indexOf('  function connShowJoin(', start);
assert.ok(start >= 0 && end > start);
const utilityStart = app.indexOf('  function esc('), utilityEnd = app.indexOf('  function syncDateLabel(', utilityStart);
const title = {textContent:''}, body = {innerHTML:''};
let person;
const ctx = vm.createContext({
  byId(id) { return {connTitle:title, connBody:body, connSheet:{classList:{contains:()=>true}}}[id]; },
  connFind: id => id === person.id ? person : null,
  connInviteLink: () => 'synthetic-invite',
  qrSvg: () => '<svg role="img"></svg>',
  connPreBal: () => 0, connRelay: () => 'https://example.invalid',
  state: {owed:{me:'Test'}}, Date
});
vm.runInContext(app.slice(utilityStart, utilityEnd) + app.slice(start, end), ctx);
function render(conn) {
  person = {id:'peer-1',name:'A <B>',conn};
  ctx.connOpenSheet(person.id);
  return body.innerHTML;
}
function ordered(html, ...labels) {
  let prev = -1;
  for (const label of labels) {
    const pos = html.indexOf(label);
    assert.ok(pos > prev, 'Expected '+label+' after the preceding visible section/control');
    prev = pos;
  }
}
const linked = {st:'linked', at:'2026-12-18T00:00:00Z', seen:'2026-12-25T11:10:00Z', err:'<Network error>', out:[{t:'e'},{t:'ok'}], in:[]};
let h = render(linked);
assert.equal(title.textContent, 'Manage link', 'linked person opens the Manage link sheet');
ordered(h, 'A &lt;B&gt;', 'Linked', '2 updates not sent', 'Last checked', '&lt;Network error&gt;', 'data-cn-sync="peer-1"', 'Sharing &amp; privacy', 'Your share, accounts, other people, balances', 'Manage', 'data-cn-unlink="peer-1"', 'Keeps existing entries in both books');
assert.ok(h.includes('Dec 18, 2026') && h.includes('Check now'), 'sharing date and manual retry are intact');
assert.ok(!h.includes('<Network error>') && !h.includes('A <B>'), 'untrusted text is escaped');
assert.ok(h.includes('cn-manage-card') && h.includes('cn-manage-danger'), 'delivery and destructive action have separate groups');
h = render({st:'linked',out:[],in:[]});
assert.ok(h.includes('No updates waiting to send') && h.includes('Not checked yet'), 'zero queue is distinct from a successful check');
assert.ok(h.includes('data-cn-sync="peer-1"') && h.includes('Disconnect'), 'active actions remain even with empty queue');
h = render({st:'ended',out:[{t:'e'}],at:'2026-12-18T00:00:00Z'});
assert.ok(h.includes('Disconnected') && h.includes('Remove link') && h.includes('data-cn-unlink="peer-1"'), 'ended links still removable');
assert.ok(!h.includes('data-cn-sync') && !h.includes('Retries when online'), 'ended links do not offer unavailable sync');
h = render({st:'invited',exp:Date.now()+3600000});
assert.ok(title.textContent==='Connect with A <B>' && h.includes('Share link') && h.includes('Copy link') && h.includes('Cancel invite') && h.includes('24 hours'), 'active invitations keep all actions and expiry');
h = render({st:'invited',exp:Date.now()-1000});
assert.ok(h.includes('expired') && h.includes('Start over') && !h.includes('data-cn-share'), 'expired invite restart retained');
h = render(null);
assert.ok(title.textContent==='Connect with A <B>' && h.includes('Make invite link') && h.includes('connMe'), 'unlinked invite creation preserved');
console.log('Owed Manage link rendering regression passed');
