'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const start = src.indexOf('  function homeDueRow(');
const end = src.indexOf('  function renderInsights(', start);
assert(start >= 0 && end > start, 'Home needs the dues alert and Insights destination');
assert.match(html, /id="heroDues"[^>]+aria-controls="digBody"/);
assert.doesNotMatch(html, /id="insDues"/, 'Do not duplicate the Coach list in Insights');
assert.ok(src.includes("target.setAttribute('tabindex', '-1')"));
assert.match(src, /renderHomeDues\(d, rows\)/, 'Use the same set of rows that Coach renders');
const elem = () => ({hidden:true, classList:{toggle(){},add(){}}, setAttribute(k,v){this[k]=v;}, focus(){this.focused=true;}, scrollIntoView(o){this.scroll=o;}, getBoundingClientRect(){return {height:104};}, style:{}});
const nodes = Object.fromEntries(['heroDues','digBody','topbar'].map(k=>[k,elem()]));
const dueTarget=elem();
let renders=0, selected=false;
nodes.digBody.querySelector=s=>{selected=s==='[data-home-due]';return selected ? {closest:s=>s==='.dig' ? dueTarget : null} : null;};
const row = (kind,date,name,amt,key='name') => ({kind,amt,payload:{date,[key]:name}});
const today='2026-12-21';
const rows = [
  row('plan','2026-12-22','Internet & TV',1299),
  row('cardpay',today,'Card',400,'card'),
  row('plan','2026-12-20','Rent <late>',501),
  row('plan','2026-12-24','Day 3',100),
  row('cardpay','2026-12-25','Day 4',999,'card'),
  row('plan','2026-12-28','Later plan',999),
  row('plan','2026-12-24','Already paid',0),
  row('prepay',today,'Optional prepay',900),
  {...row('plan','2027-01-20','Next cycle',900),nextCycle:true},
];
const ctx=vm.createContext({
  byId:id=>nodes[id], coachGroupOpen:{}, state:{coachPlansMore:false}, renderCoach:()=>{renders++;},r2:n=>Math.round(n*100)/100,
  esc:s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),
  diffDays:(a,b)=>(Date.parse(b)-Date.parse(a))/86400000, dayMonth:s=>s, money:n=>'PHP '+n,
  window:{matchMedia:()=>({matches:false})}
});
vm.runInContext(src.slice(start,end),ctx);
const d={today,rows};
let m=ctx.homeDueSummary(d, rows);
assert.equal(m.total,2300);
assert.equal(m.overdue,1);
assert.equal(m.items.map(x=>x.name).join('|'),'Rent <late>|Card|Internet & TV|Day 3');
assert.equal(ctx.homeDueSummary(null, []).items.length,0);
ctx.renderHomeDues(d, rows);
assert.equal(nodes.heroDues.hidden,false);
assert.match(nodes.heroDues.innerHTML,/4 dues/);
assert.match(nodes.heroDues.innerHTML,/1 overdue/);
assert.equal(ctx.coachGroupOpen.plans,undefined);
assert.equal(ctx.coachGroupOpen.cards,undefined);
nodes.heroDues.onclick();
assert.equal(renders,1);
assert.equal(ctx.coachGroupOpen.plans,true);
assert.equal(ctx.coachGroupOpen.cards,true);
assert.equal(selected,true);
assert.equal(dueTarget.style.scrollMarginTop,'116px');
assert.equal(dueTarget.focused,true);
assert.equal(dueTarget.tabindex,'-1');
assert.equal(dueTarget.scroll.behavior,'smooth');
const many=Array.from({length:6},(_,i)=>row('plan','2026-12-22','Plan '+i,100));
ctx.coachGroupOpen.cards=false;
ctx.renderHomeDues(d,many);
ctx.window.matchMedia=()=>({matches:true});
nodes.heroDues.onclick();
assert.equal(dueTarget.scroll.behavior,'instant');
assert.equal(ctx.coachGroupOpen.cards,false);
assert.equal(ctx.state.coachPlansMore,true);
ctx.renderHomeDues(d,[rows[0]]);
assert.match(nodes.heroDues.innerHTML,/1 upcoming due/);
assert.match(nodes.heroDues.innerHTML,/Tomorrow/);
ctx.renderHomeDues(d,[rows[4],rows[5]]);
assert.equal(nodes.heroDues.hidden,true, "Only due dates outside the window must hide the hero alert");
assert.equal(nodes.heroDues.onclick,null);
console.log('Home dues → Coach regression passed');
