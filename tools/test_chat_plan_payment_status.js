'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const state={plans:[
 {id:'paid',name:'Paid example',amount:860,date:'2000-11-05'},
 {id:'partial',name:'Partial example',amount:800,date:'2000-11-06'},
 {id:'skipped',name:'Skipped example',amount:300,date:'2000-11-07',overrides:{'2000-11-07':{skip:true}}},
 {id:'rec',name:'Rent example',amount:4000,date:'2000-11-01',repeat:'monthly',dates:['2000-11-01','2000-12-01','2099-01-01'],overrides:{'2000-12-01':{skip:true}}},
 {id:'other',name:'Rent example',amount:111,date:'2000-11-09'},
 {id:'end',name:'Completed series',amount:100,date:'2000-10-01',repeat:'monthly',dates:['2000-10-01'],count:1},
 {id:'goal',name:'Savings example',amount:900,date:'2000-11-01',kind:'goal'}
],txns:[{amount:860,planRef:{planId:'paid',date:'2000-11-05'}},{amount:250,planRef:{planId:'partial',date:'2000-11-06'}},{amount:150,planRef:{planId:'partial',date:'2000-11-06'}},{amount:4000,planRef:{planId:'rec',date:'2000-11-01'}},{amount:100,planRef:{planId:'end',date:'2000-10-01'}}]};
function chunk(a,b){let i=src.indexOf(a),j=src.indexOf(b,i+1);assert.ok(i>=0&&j>i);return src.slice(i,j);}
const today='2026-12-26';
const resolve=(p,d)=>({name:p.name,amount:p.amount,skip:!!p.overrides?.[d]?.skip});
const test=vm.createContext({state,todayISO:()=>today,isGoalPlan:p=>p.kind==='goal',planAllDates:p=>p.dates||[p.date],resolveOccurrence:resolve,r2:v=>Math.round(v*100)/100});
vm.runInContext(chunk('  var paidIdx = null,','  function coachRows(')+chunk('  function planWindowTotal(', '  // v75.47'),test);
global.window=global;global.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
global.FinApp={planWindowTotal:test.planWindowTotal,findPaidTxn:test.findPaidTxn,resolveOccurrence:resolve,planOccurrences:p=>(p.dates||[p.date]).filter(d=>!p.repeat||d>=today),planCurrent:p=>({name:p.name,amount:p.amount}),insightsData:()=>({freeNet:500,cycleDaysLeft:10}),cycleProjection:()=>({planShare:511,planCount:2,planItems:[]}),merchantCatFor:()=>null};
require(path.join(__dirname,'../chat.js'));
const ctx={plans:state.plans,txns:state.txns,eff:{cards:[],cash:{accounts:[],total:500,free:500},floor:0,prepay_day:14,month:'2026-12',obligations:{debts:[],one_offs:[]}},base:{budgets:{},accounts:[],salary:25000},at:new Date().toISOString()};
const result=window.__financeChat.handle('show my plans',ctx);
const html=result.html;
assert.ok(!html.includes('Paid example'),'fully linked paid one-off stays out of open plans');
assert.ok(!html.includes('Skipped example'),'skipped one-off stays out of open plans');
assert.ok(!html.includes('Completed series'),'fully resolved series stays out of open plans');
assert.match(html,/Your plans · 4/);
assert.match(html,/Partial example.*?c-plan-meta late[^>]*>[^<]*partly paid[^<]*overdue.*?PHP 400\.00/s);
assert.match(html,/Rent example.*?PHP 111\.00/s,'a separate same-name unpaid old plan remains');
const recRows=[...html.matchAll(/<div class="kv c-plan-row">(.*?)<\/b><\/div>/gs)].map(m=>m[1]);
assert.ok(recRows.some(r=>r.includes('Rent example')&&r.includes('2099')&&!r.includes('overdue')&&r.includes('PHP 4,000.00')),'paid/skipped earlier recurring dates advance');
assert.ok(recRows.some(r=>r.includes('Savings example')&&r.includes('saving for')&&!r.includes('overdue')),'saving goals are not overdue bills');
assert.match(html,/PHP 511\.00/,'cycle total unchanged');
assert.deepEqual(result.actions,[{label:'Open Committed',act:'open_tab',payload:{tab:'money'}}]);
console.log('Coach plan payment status regression passed');
