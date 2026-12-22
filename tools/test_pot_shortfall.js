'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
const ctx = vm.createContext({
  state: {plans: [{id:'pot',name:'Debt',kind:'goal',repeat:'monthly',amount:5000,goal:44000}],
    owed:{people:[
      {id:'a',entries:[{dir:'ipf',amt:5000,pot:{id:'pot',amt:5000}}]},
      {id:'b',entries:[{dir:'ipf',amt:5000,pot:{id:'pot',amt:5000}}]},
      {id:'c',entries:[{dir:'ipf',amt:2000,pot:{id:'pot',amt:2000}}]}
    ]}},
  todayISO:()=> '2026-12-22', isGoalPlan:()=>true, planLinkedTxns:()=>[], cycleData:()=>null,
  potDates:()=>['2026-11-19','2026-12-19'], resolveOccurrence:(p,d)=>d==='2026-12-19'?{skip:true}:{amount:10000},
  r2:n=>Math.round(n*100)/100, evalExpr:s=>s?Number(s):null
});
for(const [start,end] of [['  function owedPotUses(', '  function planById('], ['  function owedPotList(', '  function owedHalfFill(']]) {
  const lo=src.indexOf(start),hi=src.indexOf(end,lo);
  assert.ok(lo>=0&&hi>lo);
  vm.runInContext(src.slice(lo,hi),ctx);
}
const pot=()=>ctx.savingData().items[0];
const form=(amount, edit='')=>({getAttribute:k=>({'data-ow-for':'a','data-ow-edit':edit}[k]||''),querySelector:s=>({value:s==='.oent-amt'?String(amount):''})});
assert.equal(pot().balance,-2000,'show the real negative balance after a skipped top-up');
assert.equal(pot().held,0,'never reserve a negative amount of free cash');
assert.equal(ctx.savingData().total,0);
const pick=ctx.owedPotCalc(form(3000),'tmb');
assert.equal(pick.amt,3000);
assert.equal(pick.before,-2000,'preview starts at true balance');
assert.equal(pick.after,1000,'repayment first covers shortfall');
assert.equal(pick.shortfallCovered,2000);
assert.equal(pick.newlyHeld,1000);
ctx.state.owed.people[0].entries.push({id:'return',dir:'tmb',amt:3000,pot:{id:'pot',amt:3000}});
assert.equal(pot().balance,1000);
assert.equal(pot().held,1000);
assert.equal(ctx.savingData().total,1000);
const edited=ctx.owedPotCalc(form(3000,'return'),'tmb');
assert.equal(edited.before,-2000);
assert.equal(edited.after,1000);
assert.equal(edited.amt,3000);
const another=ctx.owedPotCalc(form(1000),'tmb');
assert.equal(another.before,1000);
assert.equal(another.after,2000);
assert.equal(another.shortfallCovered,0);
assert.equal(another.newlyHeld,1000);
console.log('Pot shortfall and repayment preview regression passed');
