'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const p={id:'one',repeat:'monthly',date:'2026-12-25',name:'Bill',amount:4500,overrides:{}};
let paid=0;
const context=vm.createContext({isFinite, Number, Math, r2:n=>Math.round(n*100)/100,planRefAlive:r=>r.planId==='one',planById:()=>p,isGoalPlan:()=>false,
 resolveOccurrence:()=>({name:p.name,amount:p.amount,skip:false}),findPaidTxn:()=>({amount:paid}),
 planGridDates:()=>['2026-12-25','2027-01-25'],planDateAt:(_,d)=>d,cloneObj:o=>JSON.parse(JSON.stringify(o))});
const a=app.indexOf('  function planPaymentPreview('), b=app.indexOf('  // v75.06: payments still to make on a plan',a);
assert.ok(a>=0&&b>a);vm.runInContext(app.slice(a,b),context);
const ref={planId:'one',date:'2026-12-25'};
const over=context.planPaymentPreview(ref,5000);
assert.ok(over,'overpayment should prompt options rather than silently changing plan');
assert.equal(over.excess,500);assert.equal(over.shortfall,0);
assert.equal(context.planPaymentOverride(over,'partial'),null);
assert.equal(context.planPaymentOverride(over,'this').plan.overrides[ref.date].amount,5000);
assert.equal(context.planPaymentOverride(over,'following').plan.overrides[ref.date].applyFrom,ref.date);
assert.deepEqual(p.overrides,{});
paid=1000;
assert.equal(context.planPaymentPreview(ref,4000).total,5000,'previous payments count to actual total');
assert.equal(context.planPaymentPreview(ref,4000).excess,500);
assert.equal(context.planPaymentPreview(ref,3500),null,'exact remainder is unchanged');
assert.equal(context.planPaymentPreview(ref,3000).shortfall,500);
paid=4500;assert.equal(context.planPaymentPreview(ref,500),null,'fully paid occurrence not adjusted by an additional entry');
console.log('Excess plan payment preview regression passed');
