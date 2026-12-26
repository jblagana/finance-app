'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const start = src.indexOf('  function tourPlacement(');
const end = src.indexOf('  var tourRun', start);
assert(start >= 0 && end > start, 'Tour placement must reserve top and bottom safe regions');
const ctx = vm.createContext({});
vm.runInContext(src.slice(start,end),ctx);
const rect = (top,bottom) => ({top,bottom});
const bounds = {top:120,bottom:764};
function check(r,b,h,side) {
  const p=ctx.tourPlacement(r,b,h);
  assert.equal(p.side,side);
  assert(p.top >= b.top && p.top+p.height <= b.bottom, 'popup stays within visible safe area');
  if(side==='below') assert(p.top >= r.bottom+14,'popup does not cover highlighted target');
  if(side==='above') assert(p.top+p.height <= r.top-14,'popup does not cover highlighted target');
  return p;
}
assert.equal(check(rect(180,250),bounds,160,'below').height,160);
check(rect(286,324),bounds,160,'below');
check(rect(780,839),bounds,160,'above');
check(rect(80,112),bounds,160,'below'); // settings shortcut in the header
check(rect(610,688),bounds,160,'above'); // cycle selector near bottom
check(rect(198,280),{top:132,bottom:420},210,'below'); // capped panel, never overlapped
check(rect(150,320),{top:132,bottom:345},210,'none'); // no usable side: standalone safe panel
check(rect(140,210),{top:184,bottom:570},180,'below'); // visual viewport offset
assert.match(html,/id="heroTourSummary"/,'Only the label and amount should be highlighted');
assert.match(html,/id="tourInsets"/,'Measure safe-area insets from CSS');
assert.match(html,/id="tourSkip"/,'Skip is reachable on later tour steps');
assert.match(src,/visualViewport\.addEventListener\('resize',/,'Update when visual viewport changes');
assert.match(src,/heroOn \? byId\('heroTourSummary'\)/,'Use the compact target on populated Home');
console.log('Tour safe-area and nonoverlap regressions passed');
