'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
global.window=global;
global.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
global.window.FinApp={
  planWindowTotal:()=>({items:[{planId:'internet',name:'Internet',date:'2000-01-01',amount:499.50}]}),merchantCatFor:()=>null,
  insightsData:()=>({freeNet:1200,cycleDaysLeft:10}),
  cycleProjection:()=>({planShare:2499.50,planCount:2,planItems:[]}),
  planOccurrences:p=>[p.date],planCurrent:p=>({name:p.name,amount:p.amount})
};
require(path.join(__dirname,'../chat.js'));
const C=window.__financeChat;
const css=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const app=fs.readFileSync(path.join(__dirname,'../chat.js'),'utf8');
const ctx={
  eff:{cards:[], cash:{accounts:[],total:1200,free:1200},floor:0,prepay_day:14,month:'2026-12',obligations:{debts:[],one_offs:[]}},
  base:{budgets:{},salary:25000,accounts:[],debts:{}},txns:[],at:new Date().toISOString(),
  plans:[{name:'<Long professional development fund>',amount:12345.67,kind:'goal',repeat:'monthly',date:'2099-01-15'},
         {id:'internet',name:'Internet',amount:499.50,date:'2000-01-01'}]
};
const r=C.handle('show my plans',ctx);
assert.equal(r.__path,'rule:intentPlanList');
assert.match(r.html,/class="c-plan-title">Internet<\/span>\s*<span class="c-plan-meta late">[^<]*one-off · overdue/,'name leads on its own line; date and status are secondary');
assert.ok(r.html.includes('&lt;Long professional development fund&gt;'),'plan titles escaped');
assert.ok(r.html.indexOf('Internet')<r.html.indexOf('&lt;Long'),'date order preserved');
assert.match(r.html,/class="c-plan-amount">PHP 12,345.67/);
assert.match(r.html,/class="c-plan-count">2 due/);
assert.ok(r.html.includes('PHP 2,499.50'));
assert.deepEqual(r.actions,[{label:'Open Committed',act:'open_tab',payload:{tab:'money'}}]);
assert.equal(C.pesoHtml('<b>PHP 1,250.00</b> and PHP -5,006.64 · Credit Limit (PHP)'),'<b>₱1,250.00</b> and −₱5,006.64 · Credit Limit (PHP)');
const historical='<div class="kv"><span class="k">Long label</span><b>PHP 1,250.00 <span class="note">floor PHP -5,006.64</span></b></div>';
const transformed=C.chatMoneyHtml(historical);
assert.match(transformed,/<span class="c-money">₱1,250.00<\/span>/);
assert.match(transformed,/<span class="c-money">−₱5,006.64<\/span>/);
assert.equal(C.chatMoneyHtml('<b title="PHP 20.00">PHP 20.00</b>'),'<b title="PHP 20.00"><span class="c-money">₱20.00</span></b>');
assert.match(C.chatMoneyHtml('− ₱12,500.00 today'),/<span class="c-money">− ₱12,500.00<\/span>/);
assert.match(C.chatMoneyHtml('**PHP 7,000.00**'),/\*\*<span class="c-money">₱7,000.00<\/span>\*\*/,'formatting preserved');
assert.match(css,/\.msg\.user\{[^}]*width:fit-content;[^}]*max-width:min\(/,'short user bubbles fit content with a responsive cap');
assert.match(css,/\.msg\.bot\{\s*max-width:86%/,'bot restored to original width');
assert.match(css,/\.c-money\{[^}]*white-space:nowrap/);
assert.match(css,/\.msg \.c-plan-row\{[^}]*display:flex;[^}]*flex-wrap:wrap/);
assert.ok(app.includes("esc(m.text) + '</div>' : chatMoneyHtml(m.html)"),'actual message render transforms old and new bot amounts; user text stays escaped');
console.log('Chat readability regression passed');
