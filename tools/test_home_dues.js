'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const start = src.indexOf('  function homeDueSummary(');
const end = src.indexOf('  function renderInsights(', start);
assert(start >= 0 && end > start, 'Home needs the dues alert and Insights destination');
assert.match(html, /id="heroDues"[^>]+aria-controls="insDues"/);
assert.match(html, /<details id="insDues"[^>]+tabindex="-1"/);
const elem = () => ({hidden:true, classList:{toggle(){}}, setAttribute(k,v){this[k]=v;}, focus(){this.focused=true;}, scrollIntoView(o){this.scroll=o;}, getBoundingClientRect(){return {height:104};}, style:{}});
const nodes = Object.fromEntries(['heroDues','insDues','insDuesRows','insDuesLabel','topbar'].map(k=>[k,elem()]));
const row = (kind,date,name,amt,key='name') => ({kind,amt,payload:{date,[key]:name}});
const today='2026-12-21';
const rows = [
  row('plan','2026-12-22','Internet & TV',1299),
  row('cardpay',today,'Card',400,'card'),
  row('plan','2026-12-20','Rent <late>',501),
  row('plan','2026-12-24','Already paid',0),
  row('prepay',today,'Optional prepay',900),
  {...row('plan','2027-01-20','Next cycle',900),nextCycle:true},
];
const ctx=vm.createContext({
  byId:id=>nodes[id], coachRows:d=>({rows:d.rows}),r2:n=>Math.round(n*100)/100,
  esc:s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),
  diffDays:(a,b)=>(Date.parse(b)-Date.parse(a))/86400000, dayMonth:s=>s, money:n=>'PHP '+n,
  window:{matchMedia:()=>({matches:false})}
});
vm.runInContext(src.slice(start,end),ctx);
const d={today,rows};
let m=ctx.homeDueSummary(d);
assert.equal(m.total,2200);
assert.equal(m.overdue,1);
assert.equal(m.items.map(x=>x.name).join('|'),'Rent <late>|Card|Internet & TV');
assert.equal(ctx.homeDueSummary(null).items.length,0);
ctx.renderHomeDues(d);
assert.equal(nodes.heroDues.hidden,false);
assert.match(nodes.heroDues.innerHTML,/3 dues/);
assert.match(nodes.heroDues.innerHTML,/1 overdue/);
assert.match(nodes.insDuesRows.innerHTML,/Rent &lt;late&gt;/);
assert.match(nodes.insDuesRows.innerHTML,/Internet &amp; TV/);
nodes.heroDues.onclick();
assert.equal(nodes.insDues.open,true);
assert.equal(nodes.heroDues['aria-expanded'],'true');
assert.equal(nodes.insDues.style.scrollMarginTop,'116px');
assert.equal(nodes.insDues.focused,true);
assert.equal(nodes.insDues.scroll.behavior,'smooth');
ctx.window.matchMedia=()=>({matches:true});
nodes.heroDues.onclick();
assert.equal(nodes.insDues.scroll.behavior,'instant');
ctx.renderHomeDues({today,rows:[rows[0]]});
assert.match(nodes.heroDues.innerHTML,/1 upcoming due/);
assert.match(nodes.heroDues.innerHTML,/Tomorrow/);
ctx.renderHomeDues({today,rows:[]});
assert.equal(nodes.heroDues.hidden,true);
assert.equal(nodes.insDues.hidden,true);
assert.equal(nodes.insDues.open,false);
assert.equal(nodes.insDuesRows.innerHTML,'');
console.log('Home dues regression passed');
