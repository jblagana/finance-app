'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8'), chat=fs.readFileSync(path.join(__dirname,'../chat.js'),'utf8');
function chunk(a,b){let start=source.indexOf(a), end=source.indexOf(b,start+1);assert.ok(start>=0&&end>start);return source.slice(start,end);}
const state={base:{budgets:{Food:1000,Transpo:1000,Lifestyle:1000}},txns:[{note:'Angkas',category:'Transpo'},{note:'angkas',category:'Transpo'},{note:'Cafe',category:'Food'},{note:'cafe',category:'Food'}]};
const options=['','Food','Transpo','Lifestyle'].map(value=>({value,textContent:value||'Unsorted'}));
function field(props){return Object.assign({value:'',style:{},listeners:{},addEventListener(k,f){this.listeners[k]=f;},dispatchEvent(e){if(this.listeners[e.type])this.listeners[e.type]();}},props);}
const category=field({id:'f_category',options}), note=field({id:'f_note'}), hint={hidden:true,textContent:''};
const chips={innerHTML:'',getAttribute(k){return k==='data-for'?'f_category':k==='data-dots'?'1':'';},querySelectorAll(){return [];}};
let counter=0;
const ctx=vm.createContext({state,addMode:'spend',editingTxn:null,document:{querySelectorAll:()=>[chips]},Event:class {constructor(type){this.type=type;}},
  byId:id=>({f_category:category,f_note:note,autoCatHint:hint}[id]||null),
  esc:x=>String(x).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;'),
  mlTile:()=>({fg:'#fff'}),renderSalaryCoverage(){counter++;},updatePlanLinkChip(){}});
vm.runInContext(chunk('  function normMerchant(', '  // v68 item 9:')+
  chunk('  function renderAddChips()', '  // v74.24 look upgrade: the keypad')+
  chunk("    var noteEl = byId('f_note'); // v68 item 1", "    var dtEl2 ="),ctx);
function input(s){note.value=s;note.dispatchEvent({type:'input'});}
function choose(s){category.value=s;category.dispatchEvent({type:'change'});}
function pressed(v){return new RegExp('data-v="'+v+'" aria-pressed="true"').test(chips.innerHTML);}
ctx.renderAddChips();
input('Angkas');
assert.equal(category.value,'Transpo');
assert.ok(pressed('Transpo')&&!pressed(''),'visible category chips follow the inferred value');
assert.equal(hint.hidden,false,'inference is marked');
input('Cafe');assert.equal(category.value,'Food');assert.ok(pressed('Food'));
input('unknown');assert.equal(category.value,'');assert.ok(pressed('')&&hint.hidden);
input('Angkas');choose('Lifestyle');input('Cafe');assert.equal(category.value,'Lifestyle');assert.ok(hint.hidden,'manual category wins');
ctx.resetAutoCategory();choose('');input('Angkas');assert.equal(category.value,'','explicit Unsorted also wins');
ctx.resetAutoCategory();input('Angkas');assert.equal(category.value,'Transpo');
ctx.resetAutoCategory();assert.equal(category.value,'');assert.ok(hint.hidden,'inferred choice and badge are session-only');
ctx.addMode='moneyin';input('Angkas');assert.equal(category.value,'');
ctx.addMode='prepay';input('Angkas');assert.equal(category.value,'');
ctx.addMode='spend';ctx.editingTxn={id:'edit'};input('Angkas');assert.equal(category.value,'');
ctx.editingTxn=null;state.planLinkRef={planId:'plan'};input('Angkas');assert.equal(category.value,'');
state.planLinkRef=null;
state.merchantMap={blocked:{angkas:1}};input('Angkas');assert.equal(category.value,'');
state.merchantMap={deleted:{angkas:1}};input('Angkas');assert.equal(category.value,'');
state.merchantMap={};
assert.equal(ctx.merchantCatFor('angkas ride'),null,'no substring inference');
state.txns.push({note:'tie',category:'Food'},{note:'tie',category:'Food'},{note:'tie',category:'Transpo'},{note:'tie',category:'Transpo'});
assert.equal(ctx.merchantCatFor('tie'),null,'ambiguous learned mapping abstains');
const chatCtx={base:state.base,txns:[],eff:{cards:[{name:'Maya CC',balance:0,limit:3000}],cash:{accounts:[{name:'Cash',value:100},{name:'Bank A',value:500}],total:600,free:600},floor:0,prepay_day:14,month:'2026-12',obligations:{debts:[],one_offs:[]}},at:new Date().toISOString()};
const sandbox=vm.createContext({window:{FinApp:{merchantCatFor:ctx.merchantCatFor}},localStorage:{getItem:()=>null}});
vm.runInContext(chat,sandbox);
function expense(cmd){const r=sandbox.window.__financeChat.handle(cmd,chatCtx), a=(r.actions||[]).find(x=>x.act==='log_expense');assert.ok(a,'expense action for '+cmd);return a.payload;}
assert.equal(expense('log 80 angkas').category,'Transpo');
let cash=expense('log 80 angkas cash');assert.equal(cash.category,'Transpo');assert.equal(cash.note,'angkas cash','original note preserved');
assert.equal(expense('log 80 angkas via bank a').category,'Transpo');
state.txns.push({note:'angkas cash',category:'Transpo'});
assert.equal(expense('log 80 angkas cash').category,'Transpo','same prior category does not disable suffix fallback');
state.txns.pop();
state.txns.push({note:'angkas cash',category:'Food'});
assert.equal(expense('log 80 angkas cash').category,'','conflicting full note abstains');
state.txns.pop();
chatCtx.eff.cash.accounts=[];
state.base.budgets.Transpo=0;
assert.equal(expense('log 80 angkas cash').category,'Transpo','default Cash and zero-budget category still match');
chatCtx.eff.cash.accounts=[{name:'Cash',value:100},{name:'Bank A',value:500}];
state.base.budgets.Transpo=1000;
assert.equal(expense('log 80 angkas cashmere').category,'','no suffix substring match');
assert.equal(expense('log 80 angkas food cash').category,'Food','explicit budget wins');
state.merchantMap={blocked:{angkas:1}};assert.equal(expense('log 80 angkas cash').category,'');
state.merchantMap={deleted:{'angkas cash':1}};assert.equal(expense('log 80 angkas cash').category,'','exact blocked/hidden note cannot fall back');
state.merchantMap={};state.txns.push({note:'angkas cash',category:'Lifestyle'},{note:'angkas cash',category:'Lifestyle'});assert.equal(expense('log 80 angkas cash').category,'Lifestyle','exact first');
const row=ctx.learnedCategoryRowHTML();assert.equal((row.match(/data-nv="mm"/g)||[]).length,1);assert.ok(row.includes('Learned categories')&&row.includes('matches')&&row.includes('Manage'));assert.ok(!row.includes('angkas'),'merchant list lives only in drilldown');
console.log('Learned category UI and chat regression passed');
