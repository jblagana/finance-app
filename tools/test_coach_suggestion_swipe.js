'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const storage={};
let cycle='2026-12-15',rendered=0,toast,changes=0;
const store={getItem:k=>storage[k]??null,setItem:(k,v)=>{storage[k]=v;}};
const ctx=vm.createContext({localStorage:store,insightsData:()=>({cycle:{start:cycle},today:'2026-12-26'}),renderCoach:()=>{rendered++;},snack:(msg,undo,kind)=>{toast={msg,undo,kind};}});
const start=app.indexOf('  var COACH_SUGGESTION_DISMISS');
const end=app.indexOf('  function renderCoach() {',start);
assert.ok(start>=0 && end>start,'suggestion-only dismiss helpers exist');
vm.runInContext(app.slice(start,end),ctx);
const a={cls:'warn',suggestionKey:'pace:Food'};
const b={cls:'warn',suggestionKey:'recurring:Demo',act:'make_plan'};
assert.equal(ctx.coachSuggestionKey(a),'pace:Food');
assert.equal(ctx.coachSuggestionKey(b),'recurring:Demo');
for(const r of [{...a,cls:'bad'},{...a,group:'cards'},{...a,act:'prepay'},{...a,act:'salary'},{...a,act:'pay_plan'},{cls:'warn',tag:'Tightest month'},{cls:'warn',tag:'Salary'}]) assert.equal(ctx.coachSuggestionKey(r),'','critical, red, grouped or noneligible action rows never dismiss');
assert.equal(ctx.coachDismissCycle({cycle:{start:cycle},monthPrefix:'2027-01'}),cycle);
assert.equal(ctx.coachDismissCycle({cycle:null,monthPrefix:'2027-01',today:'2027-01-02'}),'2027-01-01');
ctx.dismissCoachSuggestion(cycle,'pace:Food');
assert.equal(rendered,1);
assert.equal(toast.msg,'Suggestion dismissed');
assert.equal(toast.kind,'suggestion');
assert.ok(ctx.coachSuggestionHidden(cycle,'pace:Food'));
assert.ok(!ctx.coachSuggestionHidden(cycle,'recurring:Demo'),'independent suggestions');
let fresh=vm.createContext({localStorage:store,insightsData:ctx.insightsData,renderCoach:ctx.renderCoach,snack:ctx.snack});
vm.runInContext(app.slice(start,end),fresh);
assert.ok(fresh.coachSuggestionHidden(cycle,'pace:Food'),'reload preserves current cycle');
toast.undo();
assert.ok(!ctx.coachSuggestionHidden(cycle,'pace:Food'),'undo restores');
ctx.dismissCoachSuggestion(cycle,'pace:Food');
ctx.dismissCoachSuggestion(cycle,'recurring:Demo');
assert.ok(ctx.coachSuggestionHidden(cycle,'pace:Food'));
toast.undo();
assert.ok(ctx.coachSuggestionHidden(cycle,'pace:Food')&&!ctx.coachSuggestionHidden(cycle,'recurring:Demo'),'undo does not alter other dismissals');
cycle='2027-01-15';
assert.ok(!ctx.coachSuggestionHidden(cycle,'pace:Food'),'next salary cycle shows relevant suggestion again');
function makeEl(){
  const ev={};const row={style:{}};const dismiss={};
  let swiping=false;
  const el={offsetWidth:320,classList:{add(x){if(x==='swiping')swiping=true;},remove(x){if(x==='swiping')swiping=false;}},
    querySelector(sel){return sel==='.dig'?row:sel==='.dig-dismiss'?dismiss:null;},addEventListener(k,f){ev[k]=f;},
    setPointerCapture(){this.captured=true;},releasePointerCapture(){this.captured=false;}};
  const action=(x,y,id=1)=>({clientX:x,clientY:y,pointerId:id,button:0,isPrimary:true,target:row,cancelable:true,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}});
  ctx.wireCoachSuggestionSwipe(el,()=>{changes++;});
  return {el,ev,row,dismiss,action,get swiping(){return swiping;}};
}
const fake=makeEl();
function gesture(dx,dy,finish='pointerup'){
  fake.ev.pointerdown(fake.action(180,100));
  const move=fake.action(180+dx,100+dy);
  fake.ev.pointermove(move);
  move.type=finish;fake.ev[finish](move);
  return move;
}
let e=gesture(-30,90);
assert.equal(changes,0);assert.ok(!e.prevented,'vertical scroll untouched');
e=gesture(-120,3);
assert.equal(changes,1);assert.ok(e.prevented,'horizontal swipe is handled');
const click={detail:1,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};
fake.ev.click(click);assert.ok(click.prevented&&click.stopped,'swipe cannot activate plan/navigation');
gesture(-40,2);assert.equal(changes,1,'short swipe does not dismiss');
gesture(120,2);assert.equal(changes,1,'right swipe never dismisses');
gesture(-140,0,'pointercancel');assert.equal(changes,1,'cancelled swipe never dismisses');
fake.ev.pointerdown(fake.action(180,100));fake.ev.pointerup(fake.action(180,100));const tap={detail:1,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};fake.ev.click(tap);assert.ok(!tap.prevented,'normal tap still navigates or makes plan');
fake.dismiss.onclick({stopPropagation(){}});assert.equal(changes,2,'separate accessible fallback dismisses');
assert.ok(html.includes('touch-action:pan-y'),'vertical scrolling permitted');
assert.match(app,/class="dig-dismiss"[^>]+aria-label="Dismiss suggestion"/);
assert.match(app,/renderHomeDues\(d, rows\)/);
assert.match(app,/if \(rw.group\) return; \/\/ grouped rows/);
assert.match(app,/data-coach-suggestion/);
assert.match(app,/data-makeplan=/);
assert.match(app,/data-payplan=/);
assert.match(app,/data-' \+ rw.act \+ '=/);
assert.match(app,/data-skipplan=/);
assert.match(app,/suggestionKey: 'pace:'/);
assert.match(app,/suggestionKey: 'recurring:'/);
// Exercise the actual Home render, not just the extracted gesture helper.
const state={plans:[]}, body={innerHTML:'',querySelectorAll:()=>[],querySelector:()=>null};
const els={coach:{style:{}},coachHead:{},coachSub:{},digBody:body};
const d={today:'2027-01-26',monthPrefix:'2027-01',cycle:{start:cycle,end:'2027-02-14',expected:0},
 free:-100,freeNet:-100,weekCost:200,prepayIn:3,prepayAmt:0,items:[],freeAfterPace:-100,daily:50,meal:100};
const dueRows=[
 {...a,tag:'Pace · Food',text:'Food pace',r:'PHP 80'},
 {...b,tag:'Looks recurring',text:'Demo subscription',r:'make it a plan',payload:{name:'Demo',amount:100,repeat:'monthly'}},
 {cls:'bad',tag:'Cash floor',text:'Below floor',r:'below floor'},
 {cls:'warn',tag:'Tightest month',text:'Close to cash floor',r:'PHP 400'},
 {cls:'warn',group:'cards',kind:'cardpay',tag:'Card payment',text:'Card payment due',amt:200,r:'PHP 200',act:'prepay',payload:{name:'Card',card:'Card',date:d.today,amount:200}},
 {cls:'warn',group:'plans',kind:'plan',tag:'Plan due',text:'Utility bill',amt:300,r:'PHP 300',act:'pay_plan',payload:{name:'Utility',planId:'synthetic',date:d.today,amount:300}},
 {cls:'warn',tag:'Salary',text:'Late salary',r:'PHP 500',act:'salary',payload:{date:d.today,amount:500}},
];
const context=vm.createContext({localStorage:{getItem:()=>null,setItem(){}},byId:id=>els[id]||null,insightsData:()=>d,
 coachRows:()=>({rows:dueRows,alerts:[],floor:100,cycEnd:d.cycle.end}),renderHomeDues:()=>{},coachGroupOpen:{},
 r2:n=>Math.round(n*100)/100,money:n=>'PHP '+Number(n).toFixed(2),esc:x=>String(x??'').replace(/"/g,'&quot;'),
 diffDays:(a,b)=>(Date.parse(b)-Date.parse(a))/86400000,chipAttr:()=> 'synthetic',state,idbPut:()=>Promise.resolve(),STORE_META:'meta',
 snack:(_,undo)=>{context.undo=undo;}});
vm.runInContext(app.slice(start, app.indexOf('  function renderHomeDues(d, rows)')),context);
context.renderCoach();
assert.equal((body.innerHTML.match(/data-coach-suggestion=/g)||[]).length,2,'only explicitly eligible yellow ungrouped rows are wrapped');
assert.ok(body.innerHTML.includes('data-makeplan="Demo|100|monthly"'),'recurring action preserved');
const head=els.coachHead.textContent;
context.dismissCoachSuggestion(cycle, b.suggestionKey);
assert.ok(!body.innerHTML.includes('Demo subscription'));
assert.ok(body.innerHTML.includes('Food pace'));
for(const x of ['Below floor','Close to cash floor','Card payment due','Utility bill','Late salary','data-payplan=','data-prepay=','data-salary=','data-skipplan=','data-coachgrp="cards"','data-coachgrp="plans"']) assert.ok(body.innerHTML.includes(x),x+' remains untouched');
assert.equal(els.coachHead.textContent,head);
context.undo();
assert.ok(body.innerHTML.includes('data-makeplan="Demo|100|monthly"'),'Undo restores the actual row');
assert.equal(state.plans.length,0,'dismiss is not make-plan');

console.log('Coach suggestion swipe / local cycle dismissal / Undo regression passed');
