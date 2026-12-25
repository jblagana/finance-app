'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const chat=fs.readFileSync(path.join(__dirname,'../chat.js'),'utf8');
const start=app.indexOf('  var RENDER_BY_KEY = {'),end=app.indexOf('  // ---------- IndexedDB',start);
assert.ok(start>=0&&end>start);
const bus=app.slice(start,end);
let requests=0,coach=0,mood=0;
const context={console,histCheck:()=>{}};
for(const name of new Set(bus.match(/\b(?:render|seed|update|recon)[A-Z]\w*/g)||[])) {const fn=()=>{if(name==='renderCoachNote')requests++;if(name==='renderCoach')coach++;if(name==='renderMood')mood++;};fn.toString=()=>name;context[name]=fn;}
vm.createContext(context);vm.runInContext(bus,context);
for(const key of ['ui','txn','snap','adj','plan','owed'])context.emit(key);
assert.equal(requests,0,'automatic view/data updates must not invoke the remote-note path');
assert.ok(coach>0&&mood>0,'local rule coach and mood still repaint');
assert.ok(!app.includes('FAI.note(snap.text)')&&!html.includes('id="coachNoteRefresh"'),'no Home AI note call or refresh control');
assert.ok(html.includes('id="coachHead"')&&html.includes('id="coachSub"')&&html.includes('id="askFinBtn"'),'local note and explicit chat entry remain');
assert.ok(chat.includes('FAI.generate(res.prompt')&&chat.includes('window.FinAI.generate(routerPrompt'),'user-triggered online chat remains');
console.log('No-background-Coach regression passed');
