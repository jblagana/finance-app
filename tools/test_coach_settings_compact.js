// Coach settings: proposed B preserves consent, controls and actual availability.
// Synthetic DOM/storage only. No live credentials or financial records.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const settings = html.split('data-sp="worker">')[1].split('<!-- ===== page: Backup')[0];
assert.ok(settings.includes('id="aiStatusTitle"'), 'availability status comes first');
assert.ok(settings.indexOf('id="aiStatusTitle"') < settings.indexOf('id="aiRemoteToggle"'));
assert.ok(settings.includes('>Chat</h2>') && settings.includes('>Privacy</h2>') && settings.includes('>More</h2>'));
assert.ok(!settings.includes('Home notes may run automatically'), 'obsolete automatic notes claim removed');
assert.ok(settings.includes('Home uses local rules') && settings.includes('Off = local chat only'), 'local mode is accurate');
for (const disclosure of ['questions','recent chat','draft changes','balances','bills','account names','selected provider','Worker','no financial data']) assert.ok(settings.includes(disclosure), 'keeps '+disclosure+' disclosure');
for (const id of ['aiRemoteToggle','aiForceOnline','aiShare','aiByoProvider','aiRemoteUrl','aiByoBase','aiByoModel','aiByoKey','aiLegacy','aiRemoteTest','aiSave','aiRemoteTestNote','aiForget','aiUsage','aiCounts','aiLimit','aiSetLimit','aiLimitNote','setNumCoach']) assert.equal(settings.match(new RegExp('id="'+id+'"','g')).length,1, id+' remains exactly once');
const store = {'fin.ai.share.2':'1','fin.ai.remote.v1':'1','fin.ai.remote.url.v1':'https://demo.example.workers.dev/?t=SYNTHETIC_SECRET'};
const elements = {};
const node = id=>elements[id] || (elements[id]={textContent:'',style:{},className:'',value:'',checked:false,setAttribute(){},addEventListener(){}});
Object.defineProperty(global,'navigator',{value:{onLine:true},configurable:true});
global.window = global;
global.FinApp={};
global.localStorage={getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v;},removeItem:k=>{delete store[k];}};
global.document={readyState:'complete',getElementById:node,querySelector:()=>null,addEventListener(){}};
let events={};
global.addEventListener=(name,fn)=>{events[name]=fn;};
global.fetch=()=>{throw Error('unexpected network access from settings display');};
eval(fs.readFileSync(path.join(__dirname,'../ai.js'),'utf8'));
function status(title, detail) {
  assert.equal(node('aiStatusTitle').textContent,title);
  assert.match(node('aiRemoteNote').textContent,detail);
  assert.ok(!node('aiRemoteNote').textContent.includes('SYNTHETIC_SECRET'),'never exposes Worker token');
}
status('Online available',/demo\.example\.workers\.dev.*on demand/);
assert.ok(node('aiStatusTitle').className.endsWith(' on'));
node('aiShare').checked=false; node('aiShare').onchange();
status('Local only',/sharing/i);
assert.ok(!FinAI.remoteAvailable());
node('aiShare').checked=true; node('aiShare').onchange();
FinAI.setRemoteEnabled(false);status('Local only',/off/i);
FinAI.setRemoteEnabled(true);status('Online available',/on demand/);
navigator.onLine=false;events.offline();status('Online unavailable',/offline/i);
navigator.onLine=true;events.online();status('Online available',/on demand/);
store['fin.ai.limit.2']='0';FinAI.refreshLed();status('Online paused',/budget/i);
delete store['fin.ai.limit.2'];delete store['fin.ai.remote.url.v1'];FinAI.refreshLed();status('Local only',/save a connection/i);
assert.equal(store['fin.ai.share.2'],'1','status repaint never changes stored consent');
console.log('Coach settings compact test passed (no network, no privacy changes)');
