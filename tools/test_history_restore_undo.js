'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const clone=x=>JSON.parse(JSON.stringify(x));
let state, histList, undo, message, marks=[];
const context={Promise,Date,JSON,Number,console,cloneObj:clone,STORE_PLANS:'plans',STORE_TX:'txns',STORE_META:'meta',
  syncStable:o=>JSON.stringify(o),histFind:id=>histList.find(h=>h.id===id),histPlanJ:p=>p?JSON.stringify(p):'',histBaseJ:b=>JSON.stringify(b),
  planById:id=>state.plans.find(p=>p.id===id),histSave:()=>{},histTakeSnap:()=>{},histMarkUndone:id=>{histList.find(h=>h.id===id).undone=1;},
  byId:()=>null,renderHistory:()=>{},hN:x=>x,esc:x=>x,pesoFull:x=>String(x),syncTombAdd:(kind,id)=>marks.push('del:'+kind+':'+id),syncTombRemove:(kind,id)=>marks.push('restore:'+kind+':'+id),touchRec:x=>x,
  idbPut:()=>Promise.resolve(),idbDel:()=>Promise.resolve(),saveAdj:()=>Promise.resolve(),owedUnlinkTxn:()=>{},emit:()=>{},snack:(text,cb)=>{message=text;undo=cb;},
  confirmAsk:(_t,_l,fn)=>fn(),restoreTxnRow:r=>{state.txns.push(clone(r.t));state.moneyLog.push(...clone(r.removed));state.adj.cash+=r.adjUsed.cash;return Promise.resolve();},
  restoreReconSnapshot:(p)=>{state.base=clone(p.base);state.adj=clone(p.adj);state.adjSig=p.adjSig;state.moneyLog=clone(p.moneyLog);return Promise.resolve();}
};
vm.createContext(context);
vm.runInContext(app.slice(app.indexOf('  function histLatestBase()'),app.indexOf('  function histDayLabel(')),context);
function start(e,patch={}){state={base:{salary:100},adj:{cash:0},adjSig:'s',moneyLog:[],txns:[],plans:[],owed:{people:[]},...patch};histList=[e];context.state=state;context.histList=histList;undo=null;marks=[];}
(async()=>{
 let before={id:'p1',name:'Synthetic plan',amount:400},after={...before,amount:500},e={id:'h1',k:'plan',pid:'p1',name:'Synthetic plan',before,after};
 start(e,{plans:[clone(after)]});await context.histRestore('h1');assert.equal(state.plans[0].amount,400);
 assert.equal(typeof undo,'function','restoring a plan offers Undo');await undo();assert.equal(state.plans[0].amount,500);assert.ok(!e.undone,'the original history row reopens');
 start(e,{plans:[clone(after)]});await context.histRestore('h1');state.plans[0].amount=600;await undo();assert.equal(state.plans[0].amount,600,'stale Undo cannot overwrite newer changes');
 let tx={id:'t1',kind:'cash_out',account:'Cash',category:'Synthetic',amount:35,date:'2026-12-25'};
 let led={id:'h2',k:'led',r:{t:tx,removed:[{tid:'t1',n:35}],adjUsed:{cash:35}}};
 start(led);await context.histRestore('h2');assert.equal(state.txns.length,1);assert.equal(typeof undo,'function');await undo();assert.equal(state.txns.length,0);assert.equal(state.adj.cash,0);assert.ok(!led.undone);assert.ok(marks.includes('del:t:t1'));
 let num={id:'h3',k:'num',t:'Synthetic numbers',before:{base:{salary:80},adj:{cash:2},adjSig:'before',mlLen:0},afterMl:1};
 start(num,{moneyLog:[{n:20}],adj:{cash:7}});await context.histRestore('h3');assert.equal(state.base.salary,80);assert.equal(typeof undo,'function');await undo();assert.equal(state.base.salary,100);assert.equal(state.adj.cash,7);assert.equal(state.moneyLog.length,1);assert.ok(!num.undone);
 const mv1={id:'m1',kind:'cash_out',account:'Cash',amount:25,xfer:'m'},mv2={id:'m2',kind:'cash_in',account:'Bank',amount:25,xfer:'m'};
 const moved={id:'h4',k:'led',r:{t:mv1,removed:[{tid:'m1',n:25}],adjUsed:{cash:25},mate:{t:mv2,removed:[{tid:'m2',n:25}],adjUsed:{cash:-25}}}};
 start(moved);await context.histRestore('h4');assert.equal(state.txns.length,2);assert.equal(state.adj.cash,0);await undo();assert.equal(state.txns.length,0);assert.equal(state.adj.cash,0);assert.ok(marks.includes('del:t:m1')&&marks.includes('del:t:m2'));
 const legacy={id:'h5',k:'led',r:{t:mv1,removed:[],adjUsed:{cash:25}}};start(legacy);await context.histRestore('h5');assert.equal(state.txns.length,0,'missing historical transfer leg is never invented');
 const created={id:'h6',k:'plan',pid:'p1',name:'Synthetic plan',before:null,after};start(created,{plans:[clone(after)]});await context.histRestore('h6');assert.equal(state.plans.length,0);await undo();assert.equal(state.plans[0].amount,500);
 const removed={id:'h7',k:'plan',pid:'p1',name:'Synthetic plan',before,after:null};start(removed);await context.histRestore('h7');assert.equal(state.plans[0].amount,400);await undo();assert.equal(state.plans.length,0);
 console.log('History restore Undo regression passed');
})().catch(err=>{console.error(err);process.exit(1)});
