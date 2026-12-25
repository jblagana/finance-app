'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const start=app.indexOf('  function pdHead('),end=app.indexOf('  // v74.47: plans file',start);
assert.ok(start>=0&&end>start);
const body={innerHTML:'',querySelectorAll:()=>[],querySelector:()=>null};
const pot={id:'synthetic-pot',name:'Test Goal',kind:'goal',repeat:'monthly',date:'2026-11-19',amount:500,goal:4000,potAdds:{'2026-12-10':500,'2026-12-11':500},overrides:{}};
const it={p:pot,balance:1000,held:1000,goal:4000,auto:[{date:'2026-12-19',amount:500,ahead:false}],next:{date:'2027-01-19',amount:500},cut:'2026-12-25'};
const uses=[{person:'a',who:'Person <A>',d:'2026-12-25',a:300,note:'Long <note> that must wrap independently'},{person:'b',who:'Person B',d:'2026-12-24',a:250},{person:'a',who:'Person <A>',d:'2026-12-23',a:-100}];
const esc=x=>String(x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
const ctx=vm.createContext({byId:id=>id==='pdBody'?body:{},planDetId:pot.id,planById:()=>pot,todayISO:()=> '2026-12-25',pesoFull:v=>'₱'+Number(v).toFixed(2),pesoShort:v=>'₱'+v,dayMonth:x=>x,
 isGoalPlan:p=>p.kind==='goal',cmPer:()=> 'monthly on the 19th',planCurrent:p=>p,savingData:()=>({items:[it]}),potGlyphSolid:()=>'<svg class="potglyph"></svg>',cmInitial:()=> 'T',
 planLinkedTxns:()=>[],owedPotUses:()=>uses,owedPotLeft:pid=>pid==='a'?200:250,potDates:()=>['2026-12-12'],resolveOccurrence:()=>({skip:true}),planOccurrences:()=>['2027-01-19'],esc,Date,Math,Number,Object,String});
vm.runInContext(app.slice(start,end),ctx);
ctx.renderPlanDetail();
const out=body.innerHTML;
assert.ok(out.includes('Awaiting repayment')&&out.includes('₱450.00')&&out.includes('Person &lt;A>')&&out.includes('₱200'),'repayment grouped once per person and independent total');
assert.ok(out.includes('Next top-up')&&out.includes('Automatic')&&out.includes('2027-01-19'),'next top-up is compact and date preserved');
assert.ok(out.includes('data-pot-older')&&out.includes('View older entries')&&!out.includes('<details class="pdpotolder" open'),'older history is collapsed by default');
const [recent,older]=out.split('data-pot-older');
assert.equal((recent.match(/class="pdpotentry"/g)||[]).length,4,'four recent history rows visible');
assert.equal((older.match(/class="pdpotentry"/g)||[]).length,3,'all older rows retained, including skips');
assert.ok(out.includes('data-potskip="synthetic-pot|2026-12-19"')&&out.includes('data-unskip="synthetic-pot|2026-12-12"'),'skip/unskip retained');
assert.ok(out.includes('Long &lt;note>')&&out.includes('pdpotamt'),'escaped note separate from amount');
assert.ok(out.includes('pdpotmenu')&&out.includes('data-editp="synthetic-pot"')&&out.includes('data-delp="synthetic-pot"')&&!out.includes('class="pdfoot"'),'management actions confined to header menu');
assert.ok(out.includes('data-potuse="synthetic-pot"')&&out.includes('data-potextra="synthetic-pot"'),'both primary actions remain');
assert.ok(/\.pdpotamt\{[^}]*white-space:nowrap/.test(html),'amount stays on one line');
it.balance=-500;it.held=0;ctx.renderPlanDetail();
assert.ok(body.innerHTML.includes('Pot balance · shortfall')&&body.innerHTML.includes('first cover the')&&body.innerHTML.includes('₱-500.00'),'shortfall warning remains');
it.balance=1000;it.held=1000;it.goal=0;it.next=null;ctx.renderPlanDetail();
assert.ok(body.innerHTML.includes('no goal')&&!body.innerHTML.includes('Next top-up')&&!body.innerHTML.includes('cmpbar wide'),'uncapped pot and absent next top-up supported');
// Large history stays fully reachable, and the native expandable region stays open on repaint.
for(let i=1;i<=20;i++) pot.potAdds['2026-11-'+String(i).padStart(2,'0')]=10;
body.querySelector=sel=>sel==='[data-pot-older]'?{open:true,getAttribute:()=>pot.id}:null;
ctx.renderPlanDetail();
assert.ok(body.innerHTML.includes('<details class="pdpotolder" open data-pot-older="synthetic-pot"'),'expanded history survives same-pot repaint');
assert.equal((body.innerHTML.match(/class="pdpotentry"/g)||[]).length,27,'no old 12-row cap');
console.log('Compact pot detail regression passed');
