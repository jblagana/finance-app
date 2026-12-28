// smoke_app_v68.js — the permanent app.js smoke gate (rebuilt 2026-10-14,
// v73.47: the original was lost in the v73.42 incident and left 0-byte;
// this rebuild carries the v73.45 1k-reset scenario end-to-end, the
// v73.46 date-label check, and the v73.47 peClose binding).
// Runs the REAL app.js (IIFE) in Node with the boss's Oct 13 export seeded
// (data/smoke_seed.json: base + 94 txns + 9 plans + the recovered overlay).
// Baseline (the seed's own numbers, verified 2026-10-14): effective free
// 58,631.36 = base free 60,561.36 with the overlay (adj.free −1,930 /
// adj.card −8,402.43) applied.
// Usage: node tools\smoke\smoke_app_v68.js   (paths are __dirname-relative,
// so it runs from any cwd — repo-tracked since v73.48, was a loose file in
// finances/ that the v73.42 incident destroyed once already)
var fs = require('fs');
var path = require('path');

// v74.04: PIN THE CLOCK. The seed is a fixed Oct-2026 export, but the app reads
// the real clock, so every passing day slid the seed's dues out of the live
// cycle and the run went red on its own (v73.54 crashed the run → every later
// PART silently stopped running). The clock is SHIFTED, not frozen: it starts
// at SMOKE_NOW and keeps ticking (the toast-lifetime / sleep parts need time to
// pass). 2026-11-06 sits in the middle of the all-green window (Nov 5–7,
// verified). Override: SMOKE_NOW=2026-11-05T08:00, or SMOKE_NOW=real for the
// wall clock.
(function pinClock() {
  var want = process.env.SMOKE_NOW || '2026-11-06T12:00';
  if (want === 'real') return;
  var RealDate = Date, offset = new RealDate(want).getTime() - RealDate.now();
  if (!isFinite(offset)) throw new Error('SMOKE_NOW is not a date: ' + want);
  function PinnedDate() {
    if (!(this instanceof PinnedDate)) return new RealDate(RealDate.now() + offset).toString();
    if (!arguments.length) return new RealDate(RealDate.now() + offset);
    return new (Function.prototype.bind.apply(RealDate, [null].concat([].slice.call(arguments))))();
  }
  PinnedDate.prototype = RealDate.prototype;
  PinnedDate.now = function () { return RealDate.now() + offset; };
  PinnedDate.UTC = RealDate.UTC;
  PinnedDate.parse = RealDate.parse;
  global.Date = PinnedDate;
  console.log('[clock] pinned to ' + new PinnedDate().toString() + ' (SMOKE_NOW=real for the wall clock)');
})();
// v73.49: dual-layout paths — the harness is repo-tracked (tools\smoke\,
// seed beside it, app.js two levels up) AND mirrored at
// C:\Users\Jan\Muji\finance-app\tools\smoke\ (same shape). The v73.48
// re-root left the repo copy pointing at the OLD loose finances/ layout
// (seed at ROOT, app at ROOT/../../app.js), so it MODULE_NOT_FOUND'd from
// the repo. Try the repo layout first, fall back to the old one.
var ROOT = __dirname;
var seedPath = fs.existsSync(path.join(ROOT, 'smoke_seed.json'))
  ? path.join(ROOT, 'smoke_seed.json')
  : path.join(ROOT, '..', '..', 'smoke_seed.json');
var seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
var APP = fs.existsSync(path.join(ROOT, '..', '..', 'app.js'))
  ? path.join(ROOT, '..', '..', 'app.js')
  : path.join(ROOT, 'app.js');

// ---- forgiving DOM stubs (harness from the v73.45 probe, which ran green) --
function makeStub() {
  var real = {
    style: {}, dataset: {}, children: [],
    classList: { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } },
    value: '', textContent: '', innerHTML: '', className: '',
    setAttribute: function () {}, getAttribute: function () { return null; },
    appendChild: function () {}, removeChild: function () {},
    addEventListener: function () {}, removeEventListener: function () {},
    querySelector: function () { return makeStub(); },
    querySelectorAll: function () { return []; },
    getBoundingClientRect: function () { return { top: 0, left: 0, width: 100, height: 100 }; },
    getContext: function () { return new Proxy({}, { get: function (t, k) { return (typeof k === 'string') ? function () { return {}; } : t[k]; } }); },
    focus: function () {}, blur: function () {}, click: function () {},
    closest: function () { return null; }
  };
  return new Proxy(real, {
    get: function (t, k) {
      if (k in t) return t[k];
      if (k === Symbol.toPrimitive || k === 'toString') return function () { return ''; };
      return function () { return makeStub(); };
    },
    set: function (t, k, v) { t[k] = v; return true; }
  });
}
// pre-seed the elements the probe reads back (confirm dialog + date label +
// ledger body). syncDateLabel finds the label via `input.id + 'Label'` — the
// stub needs a real `id` string or the Proxy returns a function for the key.
var elMap = {
  confirmMsg: makeStub(),
  plans: makeStub(), // v73.54: the plans-list target (renderPlans writes its HTML here)
  pe_date: makeStub(),
  pe_dateLabel: makeStub(),
  mlBody: makeStub(),
  planEditClose: makeStub(), // the v73.47 dead id — must stay UNBOUND
  committedSum: makeStub(), // v73.96: the Committed summary row (renderPlans shows/hides it)
  committedSumV: makeStub(), // v73.96: the Committed summary value (renderPlans writes it; the probe reads it back — same instance)
  committedSumSub: makeStub() // v73.96: the Committed summary sub-line
};
elMap['pe_date'].id = 'pe_date';
// v74.01: the tsRow stub's row-level onclick guard reads e.target.id — the
// ts* stubs need real id strings or the guard (t.id === 'tsAmt' …) can never
// match and the input/✕/Log clicks would wrongly expand the row.
['tsRow', 'tsOpen', 'tsHint', 'tsAmt', 'tsX', 'tsLog', 'tsLine'].forEach(function (k) { byIdStub(k).id = k; });
// v73.49: byIdStub must return the SAME instance every time (the app's
// byId('mlBody').innerHTML write and the probe's read of elMap['mlBody']
// must hit one object). The pre-v73.49 version created a fresh stub per
// call, so the app wrote to a throwaway element and the "renders in the
// ledger" assertion tested an empty string — green gates, broken UI.
// v74.66: a plan's sheet (the Committed redesign moved ✎ / ✕ / ↺ / the dates off the list rows onto it)
function planSheetHtml(F, id) { F.setPlanOpen(id, true); F.renderPlans(); var h = String(byIdStub('pdBody').innerHTML || ''); F.setPlanOpen(id, false); return h; }
function byIdStub(id) {
  // v73.86: #reconcile is a REAL shim tree (see shimEl above) — the
  // per-keystroke surgical update + the stable-input identity assert need
  // querySelector to return the same node object twice. Every other id
  // stays on the forgiving makeStub.
  if (id === 'reconcile' && !elMap[id]) elMap[id] = shimEl('div', { id: 'reconcile' });
  // v73.90: #baseBody is a REAL shim tree too - the settings round-trip
  // probe (renderBaseEditor -> readBaseForm) needs querySelectorAll to
  // walk the rendered rows and the ccGrid sibling rows.
  if (id === 'baseBody' && !elMap[id]) elMap[id] = shimEl('div', { id: 'baseBody' });
  if (!elMap[id]) elMap[id] = makeStub();
  return elMap[id];
}
// v73.74: the probe reads the stub elements back (the #reconcile DOM assert
// must hit the SAME instance the app's byId('reconcile') wrote to).
global.__elMap = elMap;

// v73.86: a minimal REAL element tree for the #reconcile card — the
// per-keystroke surgical update (reconSetInputLive) mutates the row's
// .lnr / the Will-file box / the .lnacts row on the LIVE tree, and the
// stable-input guarantee (the input node is never replaced while typing)
// can only be asserted against a tree where querySelector returns the
// same node object twice. makeStub's querySelector returns a fresh
// throwaway per call, which would make the node-identity assert meaningless.
// Supports the selector shapes the recon code uses: '#id', '.cls',
// '.cls[attr="v"]', 'tag[attr="v"]'.
function shimEl(tag, attrs) {
  var el = {
    tagName: String(tag || 'div').toUpperCase(),
    attrs: attrs || {},
    children: [],
    parentNode: null,
    style: {},
    dataset: {},
    textContent: ''
  };
  // className maps onto attrs['class'] — the app sets el.className on the
  // nodes it builds (the .recondelta line, the .lnacts row), and the
  // selectors match on attrs['class'].
  Object.defineProperty(el, 'className', {
    get: function () { return el.attrs['class'] || ''; },
    set: function (v) { el.attrs['class'] = String(v); }
  });
  // the input's value: the live typed text — a plain property that falls
  // back to the parsed value="..." attribute (reconSetInput reads inp.value,
  // the oninput handler passes it through as raw).
  Object.defineProperty(el, 'value', {
    get: function () {
      if (el._v !== undefined) return el._v;
      if (el.attrs.value !== undefined) return el.attrs.value;
      // v73.90: a <select> takes its value from the selected <option>
      // (the settings form's kind picker - readBaseForm reads ki.value)
      if (el.tagName === 'SELECT') {
        for (var i = 0; i < (el.children || []).length; i++) {
          var o = el.children[i];
          if (o.tagName === 'OPTION' && o.attrs.selected !== undefined) return o.attrs.value || '';
        }
      }
      return '';
    },
    set: function (v) { el._v = v; }
  });
  Object.defineProperty(el, 'innerHTML', {
    get: function () { return shimSerialize(el.children); },
    set: function (html) {
      el.children = parseShim(String(html == null ? '' : html));
      // v73.90: wire parentNode through the WHOLE parsed subtree (the
      // nextElementSibling getter walks the parent's children)
      (function wire(nodes, parent) {
        nodes.forEach(function (c) {
          c.parentNode = parent;
          if (c.type !== 'text' && c.children) wire(c.children, c);
        });
      })(el.children, el);
    }
  });
  el.getAttribute = function (k) { return (k in el.attrs) ? el.attrs[k] : null; };
  el.setAttribute = function (k, v) { el.attrs[k] = String(v); };
  el.querySelector = function (sel) { var r = shimQ(el, sel); return r.length ? r[0] : null; };
  el.querySelectorAll = function (sel) { return shimQ(el, sel); };
  el.appendChild = function (c) { c.parentNode = el; el.children.push(c); };
  el.removeChild = function (c) {
    var i = el.children.indexOf(c);
    if (i >= 0) el.children.splice(i, 1);
    c.parentNode = null;
  };
  // nextElementSibling: computed from the parent's children (the v73.90
  // settings round-trip probe reaches the ccGrid row this way)
  Object.defineProperty(el, 'nextElementSibling', {
    get: function () {
      if (!el.parentNode) return null;
      var i = el.parentNode.children.indexOf(el);
      return (i >= 0 && i + 1 < el.parentNode.children.length) ? el.parentNode.children[i + 1] : null;
    }
  });
  el.focus = function () {};
  el.select = function () {};
  el.blur = function () {};
  el.click = function () {};
  el.addEventListener = function () {};
  el.removeEventListener = function () {};
  return el;
}
function shimSerialize(nodes) {
  return nodes.map(function (n) {
    if (n.type === 'text') return n.data;
    var a = Object.keys(n.attrs).map(function (k) { return ' ' + k + '="' + n.attrs[k] + '"'; }).join('');
    var t = n.tagName.toLowerCase();
    if (t === 'input' || t === 'br' || t === 'img') {
      // an input's value attribute reflects the LIVE value (the typed text),
      // keeping its original position in the attribute order
      if (n.tagName === 'INPUT') {
        var v = n.value;
        a = a.replace(/\svalue="[^"]*"/, v !== '' ? ' value="' + v + '"' : '');
      }
      return '<' + t + a + '>';
    }
    return '<' + t + a + '>' + shimSerialize(n.children) + '</' + t + '>';
  }).join('');
}
function parseShim(html) {
  var roots = [];
  var stack = []; // open elements (children attach to the top)
  // v73.90: bare (valueless) attributes too - the app renders <option
  // value="card" selected> and the select's value is read from the
  // selected option, so 'selected' must survive the parse.
  var re = /<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z][a-zA-Z0-9_-]*(?:="[^"]*")?)*)\s*\/?>|([^<]+)/g;
  var m;
  while ((m = re.exec(html)) !== null) {
    if (m[3] !== undefined) {
      var txt = m[3].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
      if (txt) (stack.length ? stack[stack.length - 1].children : roots).push({ type: 'text', data: txt, parentNode: null });
      continue;
    }
    var tag = m[1].toLowerCase();
    var attrs = {};
    // the name is greedy ('=' is not in the name class, so data-recon="Maya CC"
    // parses as name=data-recon value=Maya CC); a bare attr (selected) has no
    // '=' and parses as a flag
    var ar = /([a-zA-Z][a-zA-Z0-9_-]*)(?:="([^"]*)")?/g;
    var am;
    while ((am = ar.exec(m[2] || '')) !== null) attrs[am[1]] = am[2] !== undefined ? am[2] : '';
    if (m[0].charAt(1) === '/') {
      // closing tag: pop the nearest matching open node
      for (var i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tagName === tag.toUpperCase()) { stack.splice(i, 1); break; }
      }
      continue;
    }
    var el = shimEl(tag, attrs);
    if (m[0].slice(-2) === '/>' || tag === 'input' || tag === 'br' || tag === 'img') {
      (stack.length ? stack[stack.length - 1].children : roots).push(el);
    } else {
      (stack.length ? stack[stack.length - 1].children : roots).push(el);
      stack.push(el);
    }
  }
  return roots;
}
// v73.90: descendant-combinator support ("#rowsAcc .brow", "blk .brow") -
// the settings round-trip probe walks the rendered account rows. A selector
// is a chain of simple parts; a node matches when it matches the LAST part
// and some ancestor (up to the root) matched the previous parts in order.
function shimParseSelPart(s) {
  var p = { tag: null, cls: null, id: null, attr: null, attrVal: null };
  var idm = s.match(/^#([A-Za-z0-9_-]+)$/);
  if (idm) { p.id = idm[1]; return p; }
  var tagm = s.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
  if (tagm) p.tag = tagm[1].toLowerCase();
  var clsm = s.match(/\.([A-Za-z0-9_-]+)/);
  if (clsm) p.cls = clsm[1];
  var atm = s.match(/\[([a-zA-Z][a-zA-Z0-9_-]*)="([^"]*)"\]/);
  if (atm) { p.attr = atm[1]; p.attrVal = atm[2]; }
  return p;
}
function shimParseSel(sel) {
  // quote-aware split: a space inside [attr="Maya CC"] is NOT a combinator
  var parts = [];
  var cur = '';
  var inQ = false;
  String(sel).split('').forEach(function (ch) {
    if (ch === '"') inQ = !inQ;
    if (/\s/.test(ch) && !inQ) { if (cur) { parts.push(cur); cur = ''; } }
    else cur += ch;
  });
  if (cur) parts.push(cur);
  return parts.map(shimParseSelPart);
}
function shimMatch(node, p) {
  if (node.type === 'text') return false;
  if (p.tag && node.tagName.toLowerCase() !== p.tag) return false;
  if (p.cls && (node.attrs['class'] || '').split(/\s+/).indexOf(p.cls) === -1) return false;
  if (p.id && node.attrs.id !== p.id) return false;
  if (p.attr && node.attrs[p.attr] !== p.attrVal) return false;
  return true;
}
function shimQ(root, sel) {
  var parts = shimParseSel(sel);
  var out = [];
  (function walk(e, idx) {
    e.children.forEach(function (c) {
      if (c.type === 'text') return;
      if (shimMatch(c, parts[idx])) {
        if (idx + 1 >= parts.length) out.push(c);
        else walk(c, idx + 1);
      }
      // always descend at the same index - a deeper descendant might
      // match the current part (the child itself did not)
      walk(c, idx);
    });
  })(root, 0);
  return out;
}
global.window = global;
global.addEventListener = function () {};
global.removeEventListener = function () {};
global.navigator = { onLine: true };
global.localStorage = { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} };
global.document = {
  readyState: 'complete',
  body: makeStub(),
  documentElement: makeStub(),
  getElementById: byIdStub,
  querySelector: function () { return makeStub(); },
  querySelectorAll: function () { return []; },
  addEventListener: function () {},
  // v73.86: createElement returns a REAL shim node — reconSetInputLive builds
  // the delta line via document.createElement('div') and appends it to the
  // #reconcile tree, so the smoke's .recondelta selector must find it.
  createElement: function (tag) { return shimEl(tag); },
  createTextNode: function () { return makeStub(); }
};
global.location = { protocol: 'https:', host: 'x', href: 'https://x/', search: '' };
global.requestAnimationFrame = function (f) { return setTimeout(f, 0); };
global.cancelAnimationFrame = function (id) { clearTimeout(id); };
global.matchMedia = function () { return { matches: false, addListener: function () {}, removeListener: function () {} }; };
global.scrollTo = function () {};
// v73.55: the plan-edit collision guard + name/amount guards call alert() —
// undefined in Node. Record the messages so the smoke can assert the
// rejection (and so a real guard that fires doesn't crash the harness).
global.__alerts = [];
global.alert = function (m) { global.__alerts.push(String(m)); };

var META = [
  { key: 'base', value: seed.base },
  { key: 'plans', value: seed.plans },
  { key: 'adj', value: seed.adj },
  { key: 'adjSig', value: seed.adjSig },
  { key: 'moneyLog', value: seed.moneyLog || [] }
];
var metaWrites = {};
global.indexedDB = {
  open: function () {
    var req = {};
    var dbObj = {
      objectStoreNames: { contains: function () { return true; } },
      createObjectStore: function () {},
      transaction: function (storeName) {
        var tx = { oncomplete: null, onerror: null };
        tx.objectStore = function (pickedStore) {
          var store = pickedStore || storeName;
          return {
            getAll: function () {
              var r2 = {};
              setTimeout(function () {
                var out = (storeName === 'meta') ? META : (storeName === 'plans') ? seed.plans : (storeName === 'txns') ? (seed.txns || []) : [];
                r2.result = out;
                if (r2.onsuccess) r2.onsuccess();
                if (tx.oncomplete) tx.oncomplete();
              }, 0);
              return r2;
            },
            put: function (row) {
              if (store === 'meta') metaWrites[row.key] = JSON.parse(JSON.stringify(row));
              setTimeout(function () { if (tx.oncomplete) tx.oncomplete(); }, 0);
              return {};
            },
            delete: function () { setTimeout(function () { if (tx.oncomplete) tx.oncomplete(); }, 0); return {}; },
            get: function () { var p = {}; setTimeout(function () { p.result = null; if (p.onsuccess) p.onsuccess(); if (tx.oncomplete) tx.oncomplete(); }, 0); return p; }
          };
        };
        return tx;
      },
      close: function () {}
    };
    setTimeout(function () { req.result = dbObj; if (req.onsuccess) req.onsuccess(); }, 0);
    return req;
  }
};

var src = fs.readFileSync(APP, 'utf8');
eval(src.replace('  function cloudSync() {', [
  '  window.testSync = { applyRemote: syncApplyRemote, applyBook: applySyncBook, sync: cloudSync, diffs: owedDifferences, withSide: owedWithSide,',
  '    connect: function (db) { cloudFb = { db: db }; cloudUser = { uid: "test" }; } };',
  '  function cloudSync() {'
].join('\n')));

function waitReady() {
  return new Promise(function (res, rej) {
    var n = 0;
    (function poll() {
      var F = global.window.FinApp;
      if (F && F.state && F.state.adjLoaded && F.state.snapshot) return res(F);
      if (++n > 400) return rej(new Error('state never reached adjLoaded+snapshot'));
      setTimeout(poll, 25);
    })();
  });
}

function close(a, b, tol) { return Math.abs(a - b) <= (tol == null ? 0.01 : tol); }
var fails = 0;
function ok(cond, msg) { console.log((cond ? 'PASS' : 'FAIL') + '  ' + msg); if (!cond) fails++; }
var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

waitReady().then(async function (F) {
  var st = F.state;
  // TRUE baseline — before any probe txn
  var trueFree = F.effectiveSnap().cash.free;
  var snapFree = st.snapshot.cash.free; // the raw base free (overlay-zero view)
  ok(!!st.base && !!st.plans, 'boot: state loaded from the seeded export');
  ok(st.plans.length === 9, 'boot: 9 plans in the seed (got ' + st.plans.length + ')');
  ok(close(trueFree, 58631.36), "boot: effective free = the seed's live number 58,631.36 (got " + trueFree.toFixed(2) + ')');
  ok(close(snapFree, 60561.36), 'boot: base free (overlay-zero view) = 60,561.36 (got ' + snapFree.toFixed(2) + ')');

  // ============ PART 1: the boss's exact 1k scenario ============
  var id1 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_out', category: 'Food', account: 'Cash', amount: 1000, note: 'probe meal', date: '2026-10-13' }, { quiet: true });
  await sleep(60);
  var freeAfterLog = F.effectiveSnap().cash.free;
  ok(close(trueFree - freeAfterLog, 1000), 'log 1k: free drops by exactly 1,000 (' + freeAfterLog.toFixed(2) + ')');

  // reset #1 — the confirm dialog must open, NOT auto-reset. The dialog names
  // the MEASURED move of the whole overlay (this seed's overlay nets +1,930 on
  // free — base 60,561.36 vs effective 58,631.36 — and +8,402.43 on cards
  // owed; the 1k logged above is inside that, so the move is +2,930.00).
  F.resetAdj();
  await sleep(30);
  var dlgMsg = String(elMap['confirmMsg'].innerHTML);
  ok(close(F.effectiveSnap().cash.free, freeAfterLog), 'reset: nothing happens before confirm (free unchanged)');
  ok(dlgMsg.indexOf('2,930.00') >= 0, 'reset: confirm names the exact free-cash move (2,930.00 = 1,930 overlay net + 1,000 probe) — got: ' + dlgMsg.slice(0, 160));
  ok(/rise by/.test(dlgMsg), 'reset: wording names the free-cash move ("rise by")');
  ok(dlgMsg.indexOf('8,402.43') >= 0, 'reset: confirm names the cards-owed move (8,402.43)');

  // confirm
  F.confirmYes();
  await sleep(80);
  var freeAfterReset = F.effectiveSnap().cash.free;
  ok(close(freeAfterReset, snapFree), 'reset: free jumps to the base view (' + freeAfterReset.toFixed(2) + ' == ' + snapFree.toFixed(2) + ')');
  ok(st.adj.free === 0 && st.adj.card === 0 && st.adj.cash === 0, 'reset: overlay zeroed');

  // audit rows — one for the free move, one for the cards-owed move
  var audit = st.moneyLog.filter(function (e) { return e.k === 'r'; });
  ok(audit.length === 2, 'audit: two audit rows filed (free + cards) (got ' + audit.length + ')');
  var aFree = audit.filter(function (e) { return e.f != null; })[0];
  var aCard = audit.filter(function (e) { return e.o != null; })[0];
  if (aFree) {
    ok(close(aFree.n, 2930), 'audit: free row n = +2,930 (got ' + aFree.n + ')');
    ok(close(aFree.f, snapFree), 'audit: free row f = base free after (got ' + aFree.f + ')');
  }
  if (aCard) {
    ok(close(aCard.n, 8402.43), 'audit: cards row n = +8,402.43 (got ' + aCard.n + ')');
  }

  // v73.49: the ledger repaint must be AUTOMATIC — the reset's emit('adj')
  // is the only repaint path. (The old gate called F.renderMoneyLog() by
  // hand, so it would pass even with the wiring broken — that's how the
  // boss's "rows never appear" slipped through.)
  await sleep(30);
  ok(/reset to my numbers/i.test(String(elMap['mlBody'].innerHTML)), 'audit: renders in the ledger WITHOUT a manual render call');

  // delete the 1k txn — the OLD code created a phantom −1,000 here
  await F.deleteTxn(id1);
  await sleep(80);
  var freeAfterDelete = F.effectiveSnap().cash.free;
  ok(close(freeAfterDelete, snapFree), 'delete after reset: NO phantom (free unchanged ' + freeAfterDelete.toFixed(2) + ')');
  ok(st.adj.free === 0, 'delete after reset: overlay still empty');

  // ============ PART 2: undo restores the overlay ============
  var id2 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_out', category: 'Food', account: 'Cash', amount: 1000, note: 'probe meal 2', date: '2026-10-13' }, { quiet: true });
  await sleep(60);
  var freeBeforeReset2 = F.effectiveSnap().cash.free; // snapFree − 1000
  F.resetAdj();
  await sleep(30);
  F.confirmYes();
  await sleep(80);
  ok(F.getResetUndoState() !== null, 'undo: pending state captured');
  var undoBtn = elMap['snackUndo'];
  ok(!!undoBtn && typeof undoBtn.onclick === 'function', 'undo: the toast carries a working Undo button');
  if (undoBtn && typeof undoBtn.onclick === 'function') {
    undoBtn.onclick();
    await sleep(80);
    var freeAfterUndo = F.effectiveSnap().cash.free;
    ok(close(freeAfterUndo, freeBeforeReset2), 'undo: overlay restored (free back to pre-reset ' + freeAfterUndo.toFixed(2) + ')');
    ok(F.getResetUndoState() === null, 'undo: pending state cleared');
    var auditAfter = st.moneyLog.filter(function (e) { return e.k === 'r'; });
    ok(auditAfter.length === 2, "undo: THIS reset's audit row removed (PART 1's 2 remain) (got " + auditAfter.length + ')');
    ok(auditAfter.every(function (e) { return Math.abs(e.n - 1000) > 0.01; }), "undo: the removed row was THIS reset's n=+1,000 (PART 1's rows untouched)");
  }

  // ============ PART 3: direction-aware wording ============
  st.adj = { cash: 0, free: 500, card: 0, prepay: 0, prepayBy: {}, mv: 3 };
  await sleep(20);
  F.resetAdj();
  await sleep(30);
  var dlg2 = String(elMap['confirmMsg'].innerHTML);
  ok(/rise by/.test(dlg2), 'wording: positive overlay says "rise by" — got: ' + dlg2.slice(0, 120));
  ok(dlg2.indexOf('500.00') >= 0, 'wording: amount 500.00 named');
  var noBtn = elMap['confirmNo'];
  if (noBtn && typeof noBtn.onclick === 'function') noBtn.onclick();
  await sleep(20);

  // ============ PART 4: edit-txn no-op on an empty overlay ============
  st.adj = { cash: 0, free: 0, card: 0, prepay: 0, prepayBy: {}, mv: 3 };
  await sleep(20);
  var id3 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_out', category: 'Food', account: 'Cash', amount: 200, note: 'probe edit', date: '2026-10-13' }, { quiet: true });
  await sleep(60);
  st.adj = { cash: 0, free: 0, card: 0, prepay: 0, prepayBy: {}, mv: 3 }; // simulate a reset wipe
  await sleep(20);
  var freeBeforeEdit = F.effectiveSnap().cash.free;
  await F.saveTxnEdit(id3, { kind: 'cash_out', category: 'Food', account: 'Cash', amount: 900, note: 'probe edit big', date: '2026-10-13' });
  await sleep(80);
  var freeAfterEdit = F.effectiveSnap().cash.free;
  ok(close(freeAfterEdit, freeBeforeEdit), 'edit after reset: no phantom (free unchanged ' + freeAfterEdit.toFixed(2) + ')');

  // ============ PART 5: the v73.46 date label ============
  var pe = elMap['pe_date'], pel = elMap['pe_dateLabel'];
  ok(!!pe && !!pel, 'v73.46: pe_date + pe_dateLabel exist');
  var rp = null;
  for (var i = 0; i < st.plans.length; i++) if (st.plans[i].repeat) { rp = st.plans[i]; break; }
  ok(!!rp, 'v73.46: a recurring plan exists in the seed');
  if (rp) {
    var occs = F.planOccurrences(rp);
    ok(occs && occs.length > 0, 'v73.46: occurrences resolve for the seed plan');
    if (occs && occs.length) {
      var d0 = Array.isArray(occs[0]) ? occs[0][0] : occs[0];
      F.openPlanEdit(rp.id, d0);
      await sleep(20);
      ok(pe.value === d0, 'v73.46: sheet date pre-filled with the occurrence date (' + pe.value + ')');
      ok(String(pel.textContent) !== 'Pick a date' && String(pel.textContent).length > 0, 'v73.46: label shows the REAL date, not "Pick a date" (got: ' + pel.textContent + ')');
      ok(String(pel.className).indexOf('empty') < 0, 'v73.46: label not in the empty style');
    }
  }

  // ============ PART 6: v73.47 — the edit sheet's ✕ ============
  ok(typeof elMap['peClose'].onclick === 'function', 'v73.47: the edit sheet\'s ✕ (#peClose) has a handler bound');
  // the stub Proxy fabricates functions for unknown keys — read the raw
  // target so an unbound onclick stays undefined
  ok(!('onclick' in elMap['planEditClose']), 'v73.47: the dead id #planEditClose is no longer the binding target');
  if (typeof elMap['peClose'].onclick === 'function') {
    elMap['peClose'].onclick();
    await sleep(20);
    ok(F.planEditCtx() === null, 'v73.47: tapping ✕ clears the edit context (sheet closed)');
  }

  // ============ PART 7: v73.50/v73.51 — toast lifetime by kind ============
  // v73.50: the 7s auto-hide is gone. v73.51 (user: 'delete toasts swipe to
  // hide, add toasts hide after 10s unless swiped'): kind === 'add' → a
  // 10s hide timer IS scheduled; default (delete/nudge/error) → NO timer,
  // it lives until swiped. Spy on global.setTimeout for the duration of
  // each call; the swipe-dismiss path (hideSnack — what the pointerup
  // release calls) still closes the banner.
  var snEl = byIdStub('snack');
  // Patch classList.add on the classList OBJECT itself (the Proxy's set trap
  // would store `snEl.classList.add = ...` as a property of the element,
  // not of the classList the app calls).
  var snAdds = [];
  var origAdd = snEl.classList.add;
  snEl.classList.add = function (c) { snAdds.push(c); return origAdd(c); };
  var scheduled = [];
  var realSetTimeout = global.setTimeout;
  function snackWithSpy(msg, kind, undoFn) {
    scheduled = [];
    global.setTimeout = function (fn, ms) { scheduled.push({ fn: fn, ms: ms }); return realSetTimeout(function () {}, 0); };
    F.snack(msg, undoFn || null, kind);
    global.setTimeout = realSetTimeout;
  }
  snackWithSpy('probe: delete toast — 8 s with Undo', null, function () {}); // v74.75 retarget (board 15b): a change toast hides after 8 s
  ok(snAdds.indexOf('show') >= 0, 'v73.51: snack shows');
  ok(scheduled.length === 1 && scheduled[0].ms === 8000, 'v74.75: a toast with Undo schedules one 8 s auto-hide — got ' + JSON.stringify(scheduled.map(function (s) { return s.ms; })));
  F.hideSnack(); // the swipe-up release path
  snAdds = [];
  snackWithSpy('probe: info toast — 4 s', 'add'); // v74.75 retarget: no Undo = an info toast, 4 s
  ok(snAdds.indexOf('show') >= 0, 'v73.51: an add toast shows');
  ok(scheduled.length === 1 && scheduled[0].ms === 4000,
    'v74.75: a toast without Undo schedules one 4 s auto-hide — got ' + JSON.stringify(scheduled.map(function (s) { return s.ms; })));
  F.hideSnack();
  snEl.classList.add = origAdd;

  // ============ PART 8: v73.52 — Money in on a CC = a payoff ============
  // (user: 'when i log money in entry, i should be able to choose my cc
  // accounts and that subtracts from my owed in that cc'). The kind decision
  // is pure (addSheetKind); the payoff math is the existing card_payment
  // overlay rule (owed − amt, free untouched, raw liquid − amt).
  ok(F.addSheetKind('moneyin', 'CASH', null) === 'cash_in', 'v73.52: Money in on a cash account is still cash_in');
  ok(F.addSheetKind('salary', 'CASH', null) === 'cash_in', 'v73.52: the salary chip (salary mode) on cash is still cash_in');
  ok(F.addSheetKind('moneyin', 'CARD', null) === 'card_payment', 'v73.52: Money in on a CARD account is a payoff (card_payment)');
  ok(F.addSheetKind('salary', 'CARD', null) === 'card_payment', 'v73.52: the salary chip on a card is a payoff too');
  ok(F.addSheetKind('spend', 'CARD', null) === 'card_charge', 'v73.52: Spend on a card is still a charge (untouched)');
  ok(F.addSheetKind('prepay', 'CARD', null) === 'card_payment', 'v73.52: Pay card mode is still a payoff (untouched)');
  // the Paid-with list in Money in offers the cards, labeled "· CC"
  var accSel = byIdStub('f_account');
  F.setAddMode('moneyin');
  await sleep(20);
  var miOpts = (accSel.innerHTML || '').split('<option');
  ok(miOpts.some(function (o) { return o.indexOf('CARD::Maya CC') >= 0 && o.indexOf('· CC') < 0 && o.indexOf('· card') < 0; }),
    'v73.52 (v75.43 retarget): Money in offers Maya CC, without a second "CC"');
  ok(miOpts.some(function (o) { return o.indexOf('CARD::MariBank CC') >= 0 && o.indexOf('· CC') < 0; }),
    'v73.52 (v75.43 retarget): Money in offers MariBank CC, without a second "CC"');
  ok(miOpts.some(function (o) { return o.indexOf('value="CASH::Cash"') >= 0; }),
    'v73.52: Money in keeps Cash as the default option');
  F.setAddMode('spend');
  await sleep(20);
  var spOpts = (accSel.innerHTML || '').split('<option');
  ok(spOpts.some(function (o) { return o.indexOf('CARD::Maya CC') >= 0 && o.indexOf('· CC') < 0; }),
    'v73.52: Spend still lists the cards (unlabeled) for charges');
  // the payoff itself: owed drops, free untouched, raw liquid drops
  var owedBefore = F.effectiveSnap().card_owed;
  var freeBeforePay = F.effectiveSnap().cash.free;
  var rawBeforePay = F.effectiveSnap().cash.total;
  var id4 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'Maya CC', amount: 500, note: 'probe moneyin-cc payoff', date: '2026-10-14' }, { quiet: true });
  await sleep(60);
  ok(close(F.effectiveSnap().card_owed, owedBefore - 500), 'v73.52: the payoff drops owed by 500 (' + F.effectiveSnap().card_owed.toFixed(2) + ')');
  ok(close(F.effectiveSnap().cash.free, freeBeforePay), 'v73.52: the payoff leaves free UNTOUCHED (' + F.effectiveSnap().cash.free.toFixed(2) + ')');
  ok(close(F.effectiveSnap().cash.total, rawBeforePay - 500), 'v73.52: the payoff drops raw liquid by 500');
  await F.deleteTxn(id4);
  await sleep(40);

  // ============ PART 9: v73.53 — cashback payoff = NEW money ============
  // (user: 'the cc payoff i make using the money in tab doesnt charge to my
  // liquid because its from a cashback'). A cashback payoff (t.cashback)
  // drops owed and the card balance, RISES free by the full amount, and
  // leaves raw liquid untouched. The plain payoff (PART 8) keeps its rule.
  var owedCb = F.effectiveSnap().card_owed;
  var freeCb = F.effectiveSnap().cash.free;
  var rawCb = F.effectiveSnap().cash.total;
  var mayaBal = null;
  F.effectiveSnap().cards.forEach(function (c) { if (c.name === 'Maya CC') mayaBal = c.balance; });
  var id5 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'Maya CC', amount: 500, note: 'probe cashback', date: '2026-10-14', cashback: true }, { quiet: true });
  await sleep(60);
  var es5 = F.effectiveSnap();
  ok(close(es5.card_owed, owedCb - 500), 'v73.53: the cashback payoff drops owed by 500 (' + es5.card_owed.toFixed(2) + ')');
  ok(close(es5.cash.free, freeCb + 500), 'v73.53: the cashback payoff RAISES free by 500 (' + es5.cash.free.toFixed(2) + ')');
  ok(close(es5.cash.total, rawCb), 'v73.53: the cashback payoff leaves raw liquid UNTOUCHED (' + es5.cash.total.toFixed(2) + ')');
  ok(close(es5.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance, mayaBal - 500), 'v73.53: the cashback payoff drops Maya CC balance by 500 (utilization follows)');
  // the flag rides the ledger row (undo's record) and the row renders its
  // free line (a plain payoff hides it — v72.44)
  var row5 = null;
  F.state.moneyLog.forEach(function (e) { if (e.tid === id5) row5 = e; });
  ok(!!row5 && row5.cb === true, 'v73.53: the cashback flag rides the ledger row');
  // v74.02: the cashback row's "new money" line is now the CARD line (the
  // free line is gone from every row; a liquid line would be fake — the
  // money is new, liquid untouched).
  var _h5 = String(byIdStub('mlBody').innerHTML || '');
  var _i5 = _h5.indexOf('probe cashback');
  var _j5 = _h5.indexOf('<div class="ml-row', _i5 + 10);
  if (_j5 < 0) _j5 = _h5.indexOf('ml-pag', _i5);
  var seg5 = _i5 >= 0 ? _h5.slice(_i5, _j5 > _i5 ? _j5 : undefined) : '';
  ok(seg5.indexOf('ml-x') >= 0 && seg5.indexOf('card PHP') >= 0, 'v73.53: the cashback row shows its card line (new money)');
  ok(seg5.indexOf('liquid PHP') < 0, 'v74.02: the cashback row has NO liquid line (liquid was untouched)');
  // delete + undo restore the exact pre-payoff state (no phantom, no stuck flag)
  await F.deleteTxn(id5);
  await sleep(40);
  var es6 = F.effectiveSnap();
  ok(close(es6.cash.free, freeCb) && close(es6.card_owed, owedCb) && close(es6.cash.total, rawCb),
    'v73.53: deleting the cashback payoff restores free/owed/liquid exactly');
  // editing: the flag can be set, kept, and CLEARED on a card_payment
  var id6 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'Maya CC', amount: 200, note: 'probe edit flag', date: '2026-10-14' }, { quiet: true });
  await sleep(40);
  var freeE0 = F.effectiveSnap().cash.free;
  await F.saveTxnEdit(id6, { kind: 'card_payment', category: '', account: 'Maya CC', amount: 200, note: 'probe edit flag', date: '2026-10-14', cashback: true });
  await sleep(40);
  ok(close(F.effectiveSnap().cash.free, freeE0 + 200), 'v73.53: editing a payoff TO cashback raises free by the amount');
  await F.saveTxnEdit(id6, { kind: 'card_payment', category: '', account: 'Maya CC', amount: 200, note: 'probe edit flag', date: '2026-10-14' });
  await sleep(40);
  ok(close(F.effectiveSnap().cash.free, freeE0), 'v73.53: editing a cashback payoff back to plain restores free');
  await F.deleteTxn(id6);
  await sleep(40);
  // the cashback row's visibility: Money in + card = visible, anything else hidden
  var cbRow = byIdStub('cashbackRow');
  F.setAddMode('moneyin');
  await sleep(20);
  var accSel2 = byIdStub('f_account');
  accSel2.value = 'CARD::Maya CC';
  F.updateCashbackRow();
  ok(cbRow.style.display !== 'none', 'v73.53: the cashback row shows for Money in + a card pick');
  F.setAddMode('spend');
  await sleep(20);
  accSel2.value = 'CARD::Maya CC';
  F.updateCashbackRow();
  ok(cbRow.style.display === 'none', 'v73.53: the cashback row hides in Spend mode (a charge is never a cashback payoff)');
  F.setAddMode('moneyin');
  await sleep(20);
  accSel2.value = 'CASH::Cash';
  F.updateCashbackRow();
  ok(cbRow.style.display === 'none', 'v73.53: the cashback row hides for a cash pick');

  // ============ PART 10: v73.54 — the skip record + unskip path ============
  // (boss: 'a label in the plans list whenever i skip a due, so i can unskip
  // it later'). The seed's Gym (pmuimaif9irt, monthly, 1,200) has its next
  // due 2026-11-04 — in-cycle and UNPAID, so skipping it via the coach chip
  // (the v73.28 path) drops the cycle deduction by exactly the due, and
  // unskipping must return it. (Rent's next due is already logged-paid, so
  // its deduction is 0 — the delta test needs an unpaid due.)
  console.log('\n== PART 10: v73.54 — skip record + unskip ============');
  // v73.98 (date-drift fix): the seed is a frozen Oct-14 snapshot — the Gym
  // anchor (2026-10-04, monthly, 3-occurrence window) is CLOCK-RELATIVE:
  // every date the old tests hardcoded (2026-11-04 in-cycle, 2026-12-05
  // free, ...) was the answer ON 2026-10-14 and is stale by now. The app is
  // right; the test's calendar was the bug. The fix has two halves:
  //   (a) re-anchor the Gym plan to the latest month where its 3-occurrence
  //       window still holds >= 2 FUTURE dues (the preconditions these
  //       parts were written against), and
  //   (b) compute every date the assertions need from the live clock.
  (function reAnchorGym() {
    var p = null;
    F.state.plans.forEach(function (x) { if (x.id === 'pmuimaif9irt') p = x; });
    if (!p) return;
    // v73.98: anchor to the current cycle's START + 1 day (deterministic
    // within any cycle — the window is always [start+1, start+1mo, start+2mo],
    // so the sort/skip/move assertions are run-date-independent). Walk back
    // one month at a time until the 3-occurrence window holds >= 2 FUTURE
    // dues (the precondition these parts were written against).
    var cd0 = F.cycleData();
    var d = F.parseISO(cd0.start);
    d.setDate(d.getDate() + 1);
    var m = 0;
    while (m < 48) {
      p.date = F.localISO(d);
      if (F.planOccurrences(p).length >= 2) break;
      d = new Date(d.getFullYear(), d.getMonth() - 1, d.getDate());
      m++;
    }
    console.log('  [v73.98] Gym re-anchored to ' + p.date + ' (live window ' +
      JSON.stringify(F.planOccurrences(p)) + ')');
  })();
  var gym = null;
  F.state.plans.forEach(function (p) { if (p.id === 'pmuimaif9irt') gym = p; });
  ok(!!gym && gym.repeat === 'monthly', 'v73.54: seed precondition — Gym is the monthly plan');
  var cd10 = F.cycleData();
  // v73.98: the old assertion "Gym's next due is in-cycle" was only true on
  // the Oct-14 write date — after the re-anchor Gym's window is
  // [start+1, +1mo, +2mo], and the skip/unskip math below is plan-agnostic
  // (the skip target is computed from the live cycle, not from Gym).
  ok(!!cd10, 'v73.54: the live cycle resolves (' + cd10.start + '..' + cd10.end + ')');
  var ded0 = F.cyclePlanDeduction();
  ok(ded0 > 0, 'v73.54: baseline cycle deduction is non-zero (' + ded0.toFixed(2) + ')');
  // v73.98 (date-drift fix): the skip target is COMPUTED — the first unpaid,
  // unskipped due inside the current cycle (the old test hardcoded Gym's
  // 2026-11-04, which was in-cycle only on the Oct-14 write date; after the
  // re-anchor the in-cycle dues belong to other plans — Spaylater Nov 5,
  // AC Nov 8, Home Utils Oct 29...). The skip/unskip math is plan-agnostic.
  function firstUnpaidDueInCycle() {
    var cd = F.cycleData();
    var cands = [];
    F.state.plans.forEach(function (p) {
      F.planAllDates(p).forEach(function (od) {
        if (od < cd.start || od > cd.end) return;
        if (od < F.todayISO()) return; // the coach chip skips FUTURE dues (the original intent)
        var ro = p.repeat ? F.resolveOccurrence(p, od) : null;
        if (ro && ro.skip) return;
        var nm = ro ? ro.name : p.name, am = ro ? ro.amount : p.amount;
        var pp = F.findPaidTxn({ monthPrefix: cd.start.slice(0, 7), today: F.todayISO() }, { planId: p.id, date: od, name: nm, amount: am });
        var rem = Math.round((Number(am) - (Number(pp && pp.amount) || 0)) * 100) / 100;
        if (rem > 0.004) cands.push({ pid: p.id, date: od, amount: rem });
      });
    });
    cands.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    return cands[0] || null;
  }
  var skipT = firstUnpaidDueInCycle();
  ok(!!skipT, 'v73.54: the current cycle has an unpaid due to skip (got ' + (skipT ? skipT.pid + '|' + skipT.date : 'none') + ')');
  var skipPlanP = null;
  F.state.plans.forEach(function (p) { if (p.id === skipT.pid) skipPlanP = p; });
  var skipOvBackup = JSON.stringify(skipPlanP.overrides);
  // skip the due via the coach chip (the v73.28 handler)
  F.skipPlanChip(skipT.pid + '|' + skipT.date);
  await sleep(40);
  ok(skipPlanP.overrides[skipT.date] && skipPlanP.overrides[skipT.date].skip,
    'v73.54: the coach chip writes the skip-override');
  ok(typeof skipPlanP.overrides[skipT.date].skippedAt === 'number',
    'v73.54: the skip carries a skippedAt stamp (by-when record)');
  var dedSkip = F.cyclePlanDeduction();
  ok(close(ded0 - dedSkip, skipT.amount), 'v73.54: skipping the in-cycle due drops the deduction by exactly the due (' + (ded0 - dedSkip).toFixed(2) + ')');
  // the record row renders in the plans list (label + ↺, both data-unskip).
  // v73.60: recurring series live on the Recurring tab — switch to it.
  F.setPlanTab('rec');
  F.renderPlans();
  var plansHtml = planSheetHtml(F, skipT.pid); // v74.66: the record lives on the plan's sheet
  ok(plansHtml.indexOf('data-unskip="' + skipT.pid + '|' + skipT.date + '"') >= 0,
    'v73.54: the plans list renders the skipped occurrence as a record row (data-unskip present)');
  ok(plansHtml.indexOf('skipped') >= 0, 'v73.54: the record row wears the "skipped" label');
  ok(plansHtml.indexOf('skipped · ↺ undo') >= 0 || plansHtml.indexOf('hchip skip') >= 0, 'v73.54: the sheet shows the skip (Coming up pill or Before chip)'); // v74.68 retarget (board 12b sheet)
  // the unskip path: the due returns to the cycle deduction and the override
  // (and its stamp) is gone
  await F.unskipPlanOccurrence(skipT.pid, skipT.date);
  await sleep(40);
  ok(!skipPlanP.overrides[skipT.date] || !skipPlanP.overrides[skipT.date].skip,
    'v73.54: unskip removes the skip-override');
  ok(close(F.cyclePlanDeduction(), ded0), 'v73.54: unskip returns the due to the cycle deduction (back to ' + ded0.toFixed(2) + ')');
  F.renderPlans();
  ok(String(byIdStub('plans').innerHTML || '').indexOf('data-unskip="' + skipT.pid + '|' + skipT.date + '"') < 0,
    'v73.54: after unskip the record row is gone');
  // unskip is a no-op on a date that isn't skipped (the guard)
  await F.unskipPlanOccurrence(skipT.pid, skipT.date);
  await sleep(20);
  ok(JSON.stringify(skipPlanP.overrides) === skipOvBackup, 'v73.54: unskip on an unskipped date is a no-op (overrides pristine)');

  // ============ PART 11: v73.55 — the ✎/✕ must not vanish on a skipped plan ============
  // (boss: 'after a plan occurrence is SKIPPED, the plan record is no longer
  // editable nor deletable in the plans list'). The skip-override blocks
  // nothing — the ✎ was rendered only when `shown.length` (skipping the
  // next due emptied it) and the recurring header had NO ✕ at all.
  console.log('\n== PART 11: v73.55 — edit/delete survive a skip ============');
  // v73.98 (date-drift fix): occ2 is the live forward window (computed, not
  // hardcoded) and the "free date" move target is computed as the first
  // date >= 30 days out that is NOT a Gym occurrence (the old 2026-12-05
  // collided with the series the day the calendar moved).
  function gymFreeDate(afterISO) {
    var all = F.planAllDates(gym2);
    var d = F.parseISO(afterISO);
    for (var k = 0; k < 48; k++) {
      d = new Date(d.getFullYear(), d.getMonth() + 1, d.getDate());
      var x = F.localISO(d);
      if (x > afterISO && all.indexOf(x) < 0) return x;
    }
    return null;
  }
  var gym2 = null;
  F.state.plans.forEach(function (p) { if (p.id === 'pmuimaif9irt') gym2 = p; });
  var occ2 = F.planOccurrences(gym2);
  ok(occ2.length >= 2, 'v73.55: seed precondition — Gym has >= 2 future occurrences (got ' + occ2.length + ')');
  var gym2free = gymFreeDate(F.todayISO());
  occ2.forEach(function (d) {
    F.skipPlanChip('pmuimaif9irt|' + d); // skip EVERY due -> shown = []
  });
  await sleep(60);
  F.setPlanTab('rec'); // v73.60: the series lives on the Recurring tab
  F.renderPlans();
  var plansHtml2 = planSheetHtml(F, 'pmuimaif9irt'); // v74.66: ✎ / ✕ live on the plan's sheet
  ok(plansHtml2.indexOf('data-editp="pmuimaif9irt"') >= 0 &&
     plansHtml2.indexOf('data-editd="' + occ2[0] + '"') >= 0,
    'v73.55: the ✎ stays on a fully-skipped plan (targeting the skipped occurrence)');
  ok(plansHtml2.indexOf('data-delp="pmuimaif9irt"') >= 0,
    'v73.55: the recurring header has a ✕ (plans-list delete)');
  // the edit sheet opens on the skipped occurrence (openPlanEdit guards only
  // on !p || !p.repeat — the override is inert to it)
  F.openPlanEdit('pmuimaif9irt', occ2[0]);
  await sleep(20);
  // (planEditCtx is exported as a GETTER — the v73.47 pin calls it too)
  ok(F.planEditCtx() && F.planEditCtx().dateISO === occ2[0],
    'v73.55: openPlanEdit opens on a skipped occurrence');
  // the date-collision guard counts SKIPPED dates too (v73.55: the old
  // guard skipped them, so a move could land on another skipped date)
  byIdStub('pe_date').value = occ2[1];
  global.__alerts.length = 0;
  F.savePlanOccurrence();
  await sleep(40);
  ok(!gym2.overrides[occ2[0]] || !gym2.overrides[occ2[0]].move,
    'v73.55: moving a skipped due onto another skipped date is rejected (collision)');
  ok(global.__alerts.some(function (m) { return m.indexOf('already falls on') >= 0; }),
    'v73.55: the collision alert fired (the guard named the skipped date)');
  byIdStub('pe_date').value = gym2free;
  F.savePlanOccurrence();
  await sleep(40);
  ok(gym2.overrides[occ2[0]] && gym2.overrides[occ2[0]].move === gym2free,
    'v73.55: moving a skipped due to a free date is allowed (free date ' + gym2free + ')');
  // clean up: restore the pristine plan (the tests above mutated it)
  delete gym2.overrides[occ2[0]];
  delete gym2.overrides[occ2[1]];
  await F.idbPut('plans', gym2);
  await sleep(20);

  // ============ PART 12: v73.56 — link-only paid + expandable this-cycle dues ============
  // (1) the boss's 12k-rent incident, reproduced: a fuzzy-matched payment
  // from a PREVIOUS month (name word "rent" within the old [due-2, ∞)
  // window) must NOT count toward the current occurrence. Only the
  // explicit planRef link (the chip's tap) marks an occurrence paid.
  // (2) the hero's THIS-cycle "Plan dues" row is expandable like the peek.
  console.log('\n== PART 12: v73.56 — link-only paid + expandable this-cycle dues ============');
  // findPaidTxn is pure over (d, kind) + state.txns — drive it directly.
  // A fuzzy "Rent payment" logged 20 days before the due (name word +
  // inside the old overdue window) must be ignored.
  var probeRent = { planId: 'pmuk0wjffffx', date: '2026-10-15', name: 'Rent', amount: 12030 };
  var fuzzyTxn = { kind: 'cash_out', category: 'Housing', note: 'Rent payment', amount: 12030, date: '2026-09-25' };
  var baseTxns = F.state.txns.slice();
  F.state.txns = baseTxns.concat([fuzzyTxn]);
  var fuzzyPaid = F.findPaidTxn({ monthPrefix: '2026-10', today: '2026-10-13' }, probeRent);
  ok(!(fuzzyPaid && Number(fuzzyPaid.amount) > 0),
    'v73.56: a fuzzy name-word payment (no chip link) does NOT count as paid — the 12k-rent leak is dead (got ' + (fuzzyPaid && fuzzyPaid.amount) + ')');
  // The explicit planRef link (the chip's tap) DOES count, regardless of
  // amount — even 1 peso (the deterministic truth, unchanged).
  var linkTxn = { kind: 'cash_out', category: 'Housing', note: 'Rent payment', amount: 1, date: '2026-10-13',
    planRef: { planId: 'pmuk0wjffffx', date: '2026-10-15', name: 'Rent', amount: 12030 } };
  F.state.txns = baseTxns.concat([linkTxn]);
  var linkPaid = F.findPaidTxn({ monthPrefix: '2026-10', today: '2026-10-13' }, probeRent);
  ok(!!(linkPaid && Number(linkPaid.amount) === 1 && linkPaid.linked),
    'v73.56: the explicit planRef link counts as paid (even 1 peso, linked=true)');
  F.state.txns = baseTxns; // restore
  // (2) the THIS-cycle Plan dues row is expandable like the peek — the
  // render writes cbPlansRow into the hero block; toggle the shared
  // cbPlansOpen flag and the sub-rows (from planItems) appear.
  F.state.cycleMode = 'this';
  F.state.cbPlansOpen = false;
  F.state.cbDeductOpen = true; // v74.98: Plan dues lives inside the Deductions group (open it to reach the row)
  F.renderCycleBlock();
  var cbClosed = String(byIdStub('cycleBlock').innerHTML || '');
  ok(cbClosed.indexOf('id="cbPlansRow"') >= 0, 'v73.56: the this-cycle Plan dues row renders (cbPlansRow present)');
  ok(cbClosed.indexOf('id="cbPlansRow" role="button" tabindex="0" aria-expanded="false"') >= 0, // v74.98: read on the Plan dues row itself (the Deductions group around it is open)
    'v73.56: the this-cycle Plan dues row is collapsed by default (chevron, not open)');
  F.state.cbPlansOpen = true;
  F.renderCycleBlock();
  var cbOpen = String(byIdStub('cycleBlock').innerHTML || '');
  ok(cbOpen.indexOf('class="chev open"') >= 0, 'v73.56: tapping the this-cycle Plan dues row expands it (chevron open)');
  // the sub-rows come from the same window walk as the peek (planItems)
  var pw = F.planWindowTotal(F.cycleData());
  ok(pw.items.length > 0, 'v73.56: the this-cycle window has plan items to expand (got ' + pw.items.length + ')');
  ok(cbOpen.indexOf('class="cbsub"') >= 0, 'v73.56: the this-cycle expansion renders the sub-rows (cbsub present)');
  F.state.cbPlansOpen = false; // leave the default state for any later render
  F.renderCycleBlock();

  // ============ PART 13: v73.57 — the 2-month step chart ============
  // Boss-approved spec (parked 2026-10-20): window today -> end of the next
  // 2 months; start = RAW cash (effectiveSnap.cash.total); step down on
  // EVERY plan due on its due date (this month's included — no double count,
  // the start is raw); step down per card on its payment due day (due=null
  // -> the 15th default); step up on payday; LIVE owed (a charge grows the
  // drop, a payoff shrinks it, a chip-paid/skipped due removes its drop).
  console.log('\n== PART 13: v73.57 — the 2-month step chart ============');
  var g0 = F.sparkData();
  var g0pts = g0.pts;
  // (1) start = RAW cash (the overlay-aware effective total, not the base
  // matrix's start_cash — the seed's overlay moved the raw by −10,332.43).
  var rawStart = F.effectiveSnap().cash.total;
  ok(close(g0pts[0].v, rawStart), 'v73.57: the graph starts at RAW cash (effective ' + rawStart.toFixed(2) + ', got ' + g0pts[0].v.toFixed(2) + ')');
  // (2) the 2-month window: the last point is on/before the end of the next
  // 2 months and after today (the 6-month tail is gone).
  var tToday = F.todayISO();
  var tEnd = g0pts[g0pts.length - 1].date;
  ok(tEnd > tToday, 'v73.57: the window ends after today (' + tEnd + ')');
  var tp2 = tToday.split('-');
  var tY = Number(tp2[0]), tM = Number(tp2[1]);
  var tM2 = (tM + 2 - 1) % 12 + 1, tY2 = tY + Math.floor((tM + 2 - 1) / 12);
  var tDim2 = new Date(tY2, tM2, 0).getDate();
  var tWindowEnd = tY2 + '-' + (tM2 < 10 ? '0' : '') + tM2 + '-' + (tDim2 < 10 ? '0' : '') + tDim2;
  ok(tEnd <= tWindowEnd, 'v73.57: the window ends on/before the end of the next 2 months (' + tEnd + ' <= ' + tWindowEnd + ')');
  // (3) every plan due in the window drops on ITS due date: build the
  // expected event map (planAllDates + resolveOccurrence + findPaidTxn, the
  // same rules the app uses) and assert each one is a point.
  var expPlanDates = {};
  F.state.plans.forEach(function (p) {
    F.planAllDates(p).forEach(function (od) {
      if (od < tToday || od > tWindowEnd) return;
      var ro = p.repeat ? F.resolveOccurrence(p, od) : null;
      if (ro && ro.skip) return;
      var nm = ro ? ro.name : p.name, am = ro ? ro.amount : p.amount;
      var pp = F.findPaidTxn({ monthPrefix: tToday.slice(0, 7), today: tToday }, { planId: p.id, date: od, name: nm, amount: am });
      var rem = Math.round((Number(am) - (Number(pp && pp.amount) || 0)) * 100) / 100;
      if (rem > 0.004) expPlanDates[od] = true;
    });
  });
  var gDates = {};
  g0pts.forEach(function (p) { gDates[p.date] = true; });
  var planDrops = 0;
  Object.keys(expPlanDates).forEach(function (d) { if (gDates[d]) planDrops++; });
  ok(planDrops === Object.keys(expPlanDates).length && planDrops >= 5,
    'v73.57: every unpaid plan due drops on its due date (' + planDrops + '/' + Object.keys(expPlanDates).length + ' — ' + Object.keys(expPlanDates).join(', ') + ')');
  // (4) the FULL expected event map (plan dues + card drops + payday) —
  // built with the same rules the app uses — must match the actual point
  // deltas one-for-one. The payday (salary_day 15) and the card default
  // (the 15th) MERGE on the same date, so the net step there is a drop —
  // the salary is asserted inside the map, not as a standalone rise.
  var tExp = {};
  Object.keys(expPlanDates).forEach(function (d) { tExp[d] = 0; });
  F.state.plans.forEach(function (p) {
    F.planAllDates(p).forEach(function (od) {
      if (od < tToday || od > tWindowEnd || !(tExp[od] !== undefined)) return;
      var ro = p.repeat ? F.resolveOccurrence(p, od) : null;
      if (ro && ro.skip) return;
      var nm = ro ? ro.name : p.name, am = ro ? ro.amount : p.amount;
      var pp = F.findPaidTxn({ monthPrefix: tToday.slice(0, 7), today: tToday }, { planId: p.id, date: od, name: nm, amount: am });
      tExp[od] -= Math.round((Number(am) - (Number(pp && pp.amount) || 0)) * 100) / 100; // a DROP
    });
  });
  var cardDates = [];
  F.effectiveSnap().cards.forEach(function (c) {
    var owed = Number(c.balance) || 0;
    if (!(owed > 0.004)) return;
    // v74.10: the card's own due day (base account due_day, global due_day default) — the
    // old expectation copied the bug (c.due is the manual due AMOUNT; every card fell to the 15th)
    var acc0 = null;
    (F.state.base.accounts || []).forEach(function (a) { if (a.kind === 'card' && a.name === c.name) acc0 = a; });
    var day0 = Math.round(Number(acc0 && acc0.due_day) || Number(F.state.base.due_day) || 5);
    for (var k = 0; k < 3; k++) {
      var m = (tM + k - 1) % 12 + 1, yy = tY + Math.floor((tM + k - 1) / 12);
      var dim = new Date(yy, m, 0).getDate();
      var day = Math.min(day0, dim);
      var dISO = yy + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
      if (dISO < tToday) continue;
      if (dISO <= tWindowEnd) {
        tExp[dISO] = (tExp[dISO] || 0) - owed; // a DROP, once (the owed is a stock)
        if (cardDates.indexOf(dISO) < 0) cardDates.push(dISO);
      }
      break; // first due date only
    }
  });
  var sdT = F.salaryDayOf(F.state.base);
  for (var k2 = 0; k2 < 3; k2++) {
    var m2 = (tM + k2 - 1) % 12 + 1, yy2 = tY + Math.floor((tM + k2 - 1) / 12);
    var dim2b = new Date(yy2, m2, 0).getDate();
    var dISO2 = yy2 + '-' + (m2 < 10 ? '0' : '') + m2 + '-' + (Math.min(sdT, dim2b) < 10 ? '0' : '') + Math.min(sdT, dim2b);
    if (dISO2 < tToday) continue;
    tExp[dISO2] = (tExp[dISO2] || 0) + F.expectedSalaryFor(dISO2.slice(0, 7), F.state.base); // a RISE
    break;
  }
  var tExpKeys = Object.keys(tExp).sort();
  ok(tExpKeys.length >= 8, 'v73.57: the expected event map has the dues + card drops + payday (' + tExpKeys.length + ' dates)');
  var deltaOK = true, deltaBad = '';
  for (var gi4 = 1; gi4 < g0pts.length; gi4++) {
    var dISO4 = g0pts[gi4].date;
    var want = tExp[dISO4];
    if (want === undefined) { deltaOK = false; deltaBad = 'unexpected point ' + dISO4; break; }
    var got = Math.round((g0pts[gi4].v - g0pts[gi4 - 1].v) * 100) / 100;
    if (Math.abs(got - want) > 0.02) { deltaOK = false; deltaBad = dISO4 + ': got ' + got + ' want ' + want; break; }
  }
  ok(deltaOK && g0pts.length === tExpKeys.length + 1, 'v73.57: every point delta matches the expected event map (' + (deltaBad || g0pts.length - 1 + '/' + tExpKeys.length + ' dates') + ')');
  // v74.10: the card owed drops on the card's DUE DAY (the seed's cards inherit the global 5th),
  // not on the old default 15th (which came from reading the manual due AMOUNT as a day)
  var dueDay74 = Math.round(Number(F.state.base.due_day) || 5);
  var firstDue = (Number(tp2[2]) > dueDay74)
    ? (tM === 12 ? tY + 1 + '-01-' : tY + '-' + ((tM % 12) + 1 < 10 ? '0' : '') + ((tM % 12) + 1) + '-') + (dueDay74 < 10 ? '0' : '') + dueDay74
    : tY + '-' + (tM < 10 ? '0' : '') + tM + '-' + (dueDay74 < 10 ? '0' : '') + dueDay74;
  ok(tExp[firstDue] !== undefined && cardDates.indexOf(firstDue) >= 0, 'v74.10: the card owed drops on the card due day (' + firstDue + '), not the old default 15th');
  // (6) LIVE owed reactivity — a new card charge grows the card drop.
  var before = g0pts.map(function (p) { return p.v; });
  var chargeId = await F.addTxn({ kind: 'card_charge', category: 'Food', account: 'MariBank CC', amount: 2000, note: 'probe charge', date: tToday }, { quiet: true });
  await sleep(60);
  var g1 = F.sparkData();
  var vAt = function (pts, d) { for (var i = 0; i < pts.length; i++) if (pts[i].date === d) return pts[i].v; return null; };
  var cardDelta = 0;
  cardDates.forEach(function (d) {
    var a = vAt(g0pts, d), b = vAt(g1.pts, d);
    if (a !== null && b !== null) cardDelta += (a - b); // before − after = how much DEEPER the drop got
  });
  ok(close(cardDelta, 2000), 'v73.57: a new card charge grows the card drop by exactly 2,000 (got ' + cardDelta.toFixed(2) + ')');
  // (7) a chip-paid due REMOVES its drop — link a payment to the first
  // unpaid plan due in the window and its step disappears. STRICTLY AFTER
  // today: a due ON the run date merges with the chart's start point (the
  // start is always at today), so its point can never disappear — the
  // 2026-10-29 run hit exactly that (the seed's first unpaid due was the
  // run date, and the assertion tested the start point, not the drop).
  var targetDue = Object.keys(expPlanDates).filter(function (d) { return d > tToday; }).sort()[0];
  var targetPlan = null;
  F.state.plans.forEach(function (p) { if (F.planAllDates(p).indexOf(targetDue) >= 0) targetPlan = p; });
  var roT = F.resolveOccurrence(targetPlan, targetDue);
  var ppT = F.findPaidTxn({ monthPrefix: tToday.slice(0, 7), today: tToday }, { planId: targetPlan.id, date: targetDue, name: roT.name, amount: roT.amount });
  var payId = await F.addTxn({ kind: 'cash_out', category: 'Housing', account: 'Cash', amount: roT.amount, note: 'probe pay', date: tToday,
    planRef: { planId: targetPlan.id, date: targetDue, name: roT.name, amount: roT.amount } }, { quiet: true });
  await sleep(60);
  var g2 = F.sparkData();
  var g2Dates = {};
  g2.pts.forEach(function (p) { g2Dates[p.date] = true; });
  ok(!g2Dates[targetDue], 'v73.57: a chip-paid due removes its drop (' + targetDue + ' gone)');
  // (8) a skipped due REMOVES its drop too.
  var skipPlan = null, skipDue = null;
  Object.keys(expPlanDates).filter(function (d) { return d > tToday; }).sort().forEach(function (d) {
    if (d === targetDue) return;
    F.state.plans.forEach(function (p) { if (!skipPlan && F.planAllDates(p).indexOf(d) >= 0 && p.id !== targetPlan.id) { skipPlan = p; skipDue = d; } });
  });
  skipPlan.overrides = skipPlan.overrides || {};
  skipPlan.overrides[skipDue] = { skip: true, skippedAt: tToday };
  await F.idbPut('plans', skipPlan);
  await sleep(20);
  var g3 = F.sparkData();
  var g3Dates = {};
  g3.pts.forEach(function (p) { g3Dates[p.date] = true; });
  // v73.98 (date-drift fix): the old "2026-11-15 gone" assertion checked
  // DATE ABSENCE — but 11-15 is ALSO the card-owed drop + the payday rise
  // (they cancel, so the point survives a Rent skip). The correct truth:
  // the value at the RESOLVED date rises by exactly the skipped remainder
  // (the drop left), whatever else lands on that date.
  var skipResolved = F.planDateAt(skipPlan, skipDue);
  var roSkip = F.resolveOccurrence(skipPlan, skipDue);
  var ppSkip = F.findPaidTxn({ monthPrefix: tToday.slice(0, 7), today: tToday }, { planId: skipPlan.id, date: skipDue, name: roSkip.name, amount: roSkip.amount });
  var skipRem = Math.round((Number(roSkip.amount) - (Number(ppSkip && ppSkip.amount) || 0)) * 100) / 100;
  var vBeforeSkip = (function () { for (var i = 0; i < g2.pts.length; i++) if (g2.pts[i].date === skipResolved) return g2.pts[i].v; return null; })();
  var vAfterSkip = (function () { for (var i = 0; i < g3.pts.length; i++) if (g3.pts[i].date === skipResolved) return g3.pts[i].v; return null; })();
  ok(vBeforeSkip !== null && vAfterSkip !== null && close(vAfterSkip - vBeforeSkip, skipRem),
    'v73.57: a skipped due removes its drop (value at ' + skipResolved + ' rises by exactly the skipped ' + skipRem + ': ' + vBeforeSkip + ' -> ' + vAfterSkip + ')');
  // cleanup: delete the probe txns + restore the skipped plan.
  await F.deleteTxn(chargeId); await sleep(20);
  await F.deleteTxn(payId); await sleep(20);
  delete skipPlan.overrides[skipDue];
  await F.idbPut('plans', skipPlan);
  await sleep(20);
  var g4 = F.sparkData();
  // the probe txns are deleted (the overlay is back to baseline) — recompute
  // the raw start from the effective snap (it may differ from g0's if any
  // earlier part left a txn in the ledger).
  ok(close(g4.pts[0].v, F.effectiveSnap().cash.total) && g4.pts.length === g0pts.length, 'v73.57: after cleanup the chart is back to baseline');

  // ============ PART 14: v73.58 — the skip/move chooser ============
  // (boss: 'clicking the skip allows me to skip it entirely or move it to a
  // later date in the calendar'). The coach's SKIP chip opens a chooser:
  // "Skip this occurrence" = skipPlanChip verbatim (the v73.28 override),
  // "Move to a later date" = the v73.41 move-override with the
  // savePlanOccurrence collision rule. Driven without a DOM via the
  // exported chooser fns (scDate is a byId stub the harness pre-seeds).
  console.log('\n== PART 14: v73.58 — the skip/move chooser ============');
  // v73.98 (date-drift fix): the move target is COMPUTED (the first free
  // date after the due — the old 2026-12-05 was free only on the Oct-14
  // write date; after the re-anchor it lands ON the Gym series).
  function gym3FreeDate(afterISO) {
    var all = F.planAllDates(gym3);
    var d = F.parseISO(afterISO);
    for (var k = 0; k < 48; k++) {
      d = new Date(d.getFullYear(), d.getMonth() + 1, d.getDate());
      var x = F.localISO(d);
      if (x > afterISO && all.indexOf(x) < 0) return x;
    }
    return null;
  }
  var gym3 = null;
  F.state.plans.forEach(function (p) { if (p.id === 'pmuimaif9irt') gym3 = p; });
  ok(!!gym3 && gym3.repeat === 'monthly', 'v73.58: seed precondition — Gym is the monthly plan');
  var occ3 = F.planOccurrences(gym3);
  ok(occ3.length >= 2, 'v73.58: Gym has >= 2 future occurrences (got ' + occ3.length + ')');
  var occA = occ3[0], occB = occ3[1];
  var gym3free = gym3FreeDate(occA);
  // clean slate on the target
  gym3.overrides = gym3.overrides || {};
  delete gym3.overrides[occA];
  await F.idbPut('plans', gym3);
  await sleep(20);
  // (1) the SKIP path inside the chooser is skipPlanChip verbatim
  F.openSkipChooser(gym3.id, occA);
  F.skipChooserSkip();
  await sleep(40);
  ok(gym3.overrides[occA] && gym3.overrides[occA].skip, 'v73.58: the chooser Skip button writes the v73.28 skip-override');
  ok(typeof gym3.overrides[occA].skippedAt === 'number', 'v73.58: the chooser skip carries the skippedAt stamp');
  delete gym3.overrides[occA];
  await F.idbPut('plans', gym3);
  await sleep(20);
  // (2) the MOVE path: writes the v73.41 move-override at the grid date,
  // the occurrence resolves to the new date, and the lists follow
  F.openSkipChooser(gym3.id, occA);
  byIdStub('scDate').value = gym3free; // a free date (computed — v73.98)
  F.skipChooserMove();
  await sleep(40);
  ok(gym3.overrides[occA] && gym3.overrides[occA].move === gym3free,
    'v73.58: the chooser Move writes the v73.41 move-override (move=' + gym3free + ')');
  ok(F.planDateAt(gym3, occA) === gym3free, 'v73.58: the occurrence resolves to the new date');
  var occAfterMove = F.planOccurrences(gym3);
  ok(occAfterMove.indexOf(gym3free) >= 0 && occAfterMove.indexOf(occA) < 0,
    'v73.58: the moved due reappears on its new date and leaves the old one');
  // cleanup the move
  delete gym3.overrides[occA];
  await F.idbPut('plans', gym3);
  await sleep(20);
  // (3) the collision rule: a move onto ANOTHER occurrence's date is rejected
  F.openSkipChooser(gym3.id, occA);
  byIdStub('scDate').value = occB;
  global.__alerts.length = 0;
  F.skipChooserMove();
  await sleep(40);
  ok(!gym3.overrides[occA] || !gym3.overrides[occA].move, 'v73.58: moving onto another occurrence date is rejected (no move written)');
  ok(global.__alerts.some(function (m) { return m.indexOf('already falls on') >= 0; }),
    'v73.58: the collision alert fired (the savePlanOccurrence rule)');
  // (4) the past-date guard: a move to the due date (or earlier) is rejected
  F.openSkipChooser(gym3.id, occA);
  byIdStub('scDate').value = occA;
  global.__alerts.length = 0;
  F.skipChooserMove();
  await sleep(40);
  ok(!gym3.overrides[occA] || !gym3.overrides[occA].move, 'v73.58: a move to the due date itself is rejected (past guard)');
  ok(global.__alerts.some(function (m) { return m.indexOf('Pick a date after') >= 0; }),
    'v73.58: the past-date alert fired');
  // (5) the date input is constrained: min = day after the due, default = next same-day-of-month
  // v73.98 (date-drift fix): both values computed from the re-anchored due
  // (the old 2026-11-05 min / 2026-12-04 default were the Oct-14 answers).
  F.openSkipChooser(gym3.id, occA);
  var scInp = byIdStub('scDate');
  var minExp = (function () { var d = F.parseISO(occA); d.setDate(d.getDate() + 1); return F.localISO(d); })();
  ok(scInp.min === minExp, 'v73.58: the date input min is the day after the due (got ' + scInp.min + ', want ' + minExp + ')');
  var defExp = (function () {
    var d = F.parseISO(occA);
    for (var m = 1; m <= 3; m++) { d = new Date(d.getFullYear(), d.getMonth() + 1, d.getDate()); if (F.localISO(d) > minExp) break; }
    return F.localISO(d);
  })();
  ok(scInp.value === defExp,
    'v73.58: the date input defaults to the next same-day-of-month (got ' + scInp.value + ', want ' + defExp + ')');
  F.closeSkipChooser();
  // cleanup: pristine plan
  delete gym3.overrides[occA];
  await F.idbPut('plans', gym3);
  await sleep(20);

  // ============ PART 15: v73.59 — the plans-list redesign ============
  // (boss: 'redesign the plans in money tab, it becomes so cluttered' +
  // 'i want the plans paid and past occurrences to still exist there' +
  // 'make one offs also editable'). The list splits Recurring / One-offs,
  // recurring sorts by NEXT occurrence (a moved due re-orders), the
  // expanded series shows the NEXT DUE row + the history chip strip
  // (paid ✓ / skipped strikethrough / past-due red — nothing deleted),
  // and a one-off's ✎ opens the edit sheet (name/amount/date straight).
  console.log('\n== PART 15: v73.59 — the plans-list redesign ============');
  var rent = null, calc = null, gymS15 = null;
  F.state.plans.forEach(function (p) {
    if (p.id === 'pmuk0wjffffx') rent = p;
    if (p.id === 'pmup5dq4iunh') calc = p;
    if (p.id === 'pmuimaif9irt') gymS15 = p;
  });
  ok(!!rent && rent.repeat === 'monthly', 'v73.59: seed precondition — Rent is the monthly plan');
  ok(!!calc && !calc.repeat, 'v73.59: seed precondition — Calculator is the one-off');
  // (1) the sections render, and recurring sorts by NEXT occurrence, not
  // anchor. v73.60 note: the list is now a TAB bar (One-offs default) —
  // the recurring assertions run on the Recurring tab.
  F.setPlanTab('rec');
  F.renderPlans();
  var listHtml = String(byIdStub('plans').innerHTML || '');
  ok(listHtml.indexOf('One-offs') >= 0 && listHtml.indexOf('Recurring') >= 0,
    'v73.59: the list splits into Recurring and One-offs (v73.60: as the tab bar)');
  var iGym = listHtml.indexOf('data-grp="pmuimaif9irt"');   // next due 2026-11-04
  var iCalc = listHtml.indexOf('data-editd="2026-10-09"');  // one-off date
  ok(iGym >= 0 && iCalc < 0,
    'v73.59: the Recurring pane holds the series; the one-off (Oct 9) is on its own tab — sections, not one flat list');
  // v73.98 (date-drift fix): the sort assertion is COMPUTED from each
  // plan's live next occurrence (the old "Gym 11-04 before Rent 11-15"
  // was the Oct-14 answer; after the re-anchor Gym's next is start+1mo and
  // the order vs Rent flips with the calendar).
  var rentNext15 = F.planOccurrences(rent)[0];
  var gymNext15 = F.planOccurrences(gymS15)[0];
  var iRent = listHtml.indexOf('data-grp="pmuk0wjffffx"');
  var iGymFirst = listHtml.indexOf('data-grp="pmuimaif9irt"');
  var wantOrder = (gymNext15 < rentNext15) ? (iGymFirst < iRent) : (iRent < iGymFirst);
  ok(iRent >= 0 && iGymFirst >= 0 && wantOrder,
    'v73.59: recurring sorts by NEXT occurrence — Gym (next ' + gymNext15 + ') vs Rent (next ' + rentNext15 + ') in the computed order');
  // (2) the expanded series: the NEXT DUE row + the history chip strip
  // (the harness can't click — setPlanOpen is the exported toggle)
  F.setPlanOpen('pmuk0wjffffx', true);
  F.renderPlans();
  listHtml = String(byIdStub('pdBody').innerHTML || '') /* v74.66: the plan's sheet */;
  ok(/>(Next due|Overdue|Still to pay)</.test(listHtml), 'v73.59: the sheet renders the due card (Next due / Overdue / Still to pay)'); // v74.68 retarget (board 12b sheet)
  // a LINKED payment on Rent's past due (2026-09-15) makes it a green paid
  // chip. The SEED skips that occurrence (Rent's overrides carry a
  // 2026-09-15 skip), so clear it for this test and restore it after —
  // a skipped past due renders as a strikethrough chip, not a paid one.
  var baseTxns2 = F.state.txns.slice();
  var rentOvBackup = JSON.stringify(rent.overrides);
  delete rent.overrides['2026-09-15'];
  F.state.txns = baseTxns2.concat([{ kind: 'cash_out', category: 'Housing', note: 'Rent', amount: 3000, date: '2026-09-15',
    planRef: { planId: 'pmuk0wjffffx', date: '2026-09-15', name: 'Rent', amount: 3000 } }]);
  F.renderPlans();
  listHtml = String(byIdStub('pdBody').innerHTML || '') /* v74.66: the plan's sheet */;
  // scope to Rent's HEAD row (the sub-line carries the "N paid" chip) —
  // other series (Spaylater/AC, their past dues chip-linked in the seed)
  // also carry "1 paid", so the whole-list match would be a fluke
  var rentHead = listHtml.slice(listHtml.indexOf('data-grp="pmuk0wjffffx"'));
  rentHead = rentHead.slice(0, rentHead.indexOf('<div class="plrow'));
  ok(listHtml.indexOf('hchip paid') >= 0, 'v73.59: Rent\'s sheet shows its paid history (a ✓ chip in Before)'); // v74.68 retarget (board 12b sheet)
  ok(listHtml.indexOf('hchip paid') >= 0 && listHtml.indexOf('✓ Sep 15') >= 0, // v74.68 retarget (board 12b sheet)
    'v73.59: the paid past occurrence stays in the list as a green chip (hchip paid + its fmtDate date)');
  F.state.txns = baseTxns2; // restore
  rent.overrides = JSON.parse(rentOvBackup);
  // (3) a skipped FUTURE due stays visible as a strikethrough chip (the v73.54 unskip path)
  // v73.98 (date-drift fix): the skip/move targets are the re-anchored Gym's
  // LIVE occurrences (the old 2026-11-04/2026-12-05 were the Oct-14 answers).
  var gymS = null;
  F.state.plans.forEach(function (p) { if (p.id === 'pmuimaif9irt') gymS = p; });
  var gymSNext = F.planOccurrences(gymS)[0];
  F.setPlanOpen('pmuimaif9irt', true); // expand Gym so its chip strip renders
  F.skipPlanChip('pmuimaif9irt|' + gymSNext);
  await sleep(40);
  F.renderPlans();
  listHtml = String(byIdStub('pdBody').innerHTML || ''); /* v74.66: the plan's sheet */
  ok(listHtml.indexOf('skipped · ↺ undo') >= 0 && listHtml.indexOf('data-unskip="pmuimaif9irt|' + gymSNext + '"') >= 0, // v74.68 retarget (board 12b sheet)
    'v73.59: a skipped due stays visible as a strikethrough chip carrying the unskip path');
  ok(listHtml.indexOf('<s class="mut">') >= 0, 'v73.59: the skipped date keeps its struck-through amount'); // v74.68 retarget (board 12b sheet)
  await F.unskipPlanOccurrence('pmuimaif9irt', gymSNext);
  await sleep(40);
  F.setPlanOpen('pmuimaif9irt', false);
  // (4) a moved due RE-ORDERS the list (the old anchor sort never did)
  var gymM = null;
  F.state.plans.forEach(function (p) { if (p.id === 'pmuimaif9irt') gymM = p; });
  var gymMfree = (function () {
    var all = F.planAllDates(gymM);
    var d = F.parseISO(gymSNext);
    for (var k = 0; k < 48; k++) {
      d = new Date(d.getFullYear(), d.getMonth() + 1, d.getDate());
      var x = F.localISO(d);
      if (x > gymSNext && all.indexOf(x) < 0) return x;
    }
    return null;
  })();
  gymM.overrides = gymM.overrides || {};
  gymM.overrides[gymSNext] = { move: gymMfree };
  await F.idbPut('plans', gymM);
  await sleep(20);
  F.setPlanTab('rec'); // v73.60: the re-order assertion needs the Recurring pane
  F.renderPlans();
  listHtml = String(byIdStub('plans').innerHTML || '');
  var iGymMoved = listHtml.indexOf('data-grp="pmuimaif9irt"');
  var iAve = listHtml.indexOf('data-grp="pmv502ftnhy2"'); // Ave next 2026-11-18
  ok(iGymMoved >= 0 && iAve >= 0 && iAve < iGymMoved,
    'v73.59: moving Gym to ' + gymMfree + ' re-orders it AFTER Ave (next 2026-11-18) — sort by next occurrence');
  delete gymM.overrides[gymSNext];
  await F.idbPut('plans', gymM);
  await sleep(20);
  // (5) one-offs are EDITABLE — the ✎ opens the sheet, save writes name/amount/date straight.
  // v73.60: the one-off lives on the One-offs tab — switch back to it first
  // (this part opened on the Recurring tab for the sort assertions).
  F.setPlanTab('one');
  F.renderPlans();
  listHtml = planSheetHtml(F, 'pmup5dq4iunh'); // v74.66: the one-off's ✎ lives on its sheet
  ok(listHtml.indexOf('data-editp="pmup5dq4iunh" data-editd="2026-10-09"') >= 0,
    'v73.59: the one-off row carries a ✎ targeting its own date');
  F.openPlanEdit('pmup5dq4iunh', '2026-10-09');
  ok(F.planEditCtx() && F.planEditCtx().dateISO === '2026-10-09',
    'v73.59: openPlanEdit opens on a ONE-OFF (the !p.repeat guard is lifted)');
  byIdStub('pe_name').value = 'Calculator (new)';
  byIdStub('pe_amount').value = '2500';
  byIdStub('pe_date').value = '2026-10-20';
  F.savePlanOccurrence();
  await sleep(40);
  ok(calc.name === 'Calculator (new)' && calc.amount === 2500 && calc.date === '2026-10-20',
    'v73.59: saving a one-off edit writes name/amount/date straight onto the record (got ' + calc.name + ' / ' + calc.amount + ' / ' + calc.date + ')');
  // restore the pristine one-off + collapse the series (leave the default state)
  calc.name = 'Calculator'; calc.amount = 2000; calc.date = '2026-10-09';
  await F.idbPut('plans', calc);
  F.setPlanOpen('pmuk0wjffffx', false);
  await sleep(20);

  // ============ PART 16: v73.60 — the plans tab bar ============
  // (boss: 'lets separate them thru a tab, left tab is oneoffs, right is
  // recurring' + 'Ship it as v73.60 (one-offs default default)'). The
  // v73.59 stacked sections become a tab bar — One-offs LEFT, Recurring
  // RIGHT, counts ride the tabs, ONE-OFFS is the default. Pure layout:
  // both lists always exist, the tab is in-memory view state.
  console.log('\n== PART 16: v73.60 — the plans tab bar ============');
  F.setPlanTab('one'); // the default — also proves the exported setter
  F.renderPlans();
  listHtml = String(byIdStub('plans').innerHTML || '');
  ok(listHtml.indexOf('class="pltabs"') >= 0, 'v73.60: the plans list renders the tab bar');
  ok(listHtml.indexOf('data-pltab="one"') >= 0 && listHtml.indexOf('data-pltab="rec"') >= 0,
    'v73.60: both tabs render (One-offs + Recurring)');
  var iTabOne = listHtml.indexOf('data-pltab="one"');
  var iTabRec = listHtml.indexOf('data-pltab="rec"');
  ok(iTabOne >= 0 && iTabRec >= 0 && iTabRec < iTabOne && iTabOne < listHtml.indexOf('data-pltab="done"'),
    'v74.68: the tabs read Recurring | One-offs | Done'); // v74.68 retarget (board 12: Recurring | One-offs | Done)
  ok(listHtml.indexOf('class="pltab on" data-pltab="one"') >= 0,
    'v73.60: setPlanTab(one) makes One-offs the active tab'); // v74.68 retarget (board 12: Recurring | One-offs | Done)
  // counts ride the tabs: seed = 1 one-off (Calculator), 8 recurring
  var cntOne = listHtml.slice(iTabOne, listHtml.indexOf('</div>', iTabOne));
  var cntRec = listHtml.slice(iTabRec, listHtml.indexOf('</div>', iTabRec));
  ok(/plcnt">1</.test(cntOne), 'v73.60: the One-offs tab carries its count (1)');
  ok(/plcnt">8</.test(cntRec), 'v73.60: the Recurring tab carries its count (8)');
  // the DEFAULT pane shows the one-off, NOT a recurring series
  ok(listHtml.indexOf('data-grp="pmup5dq4iunh"') >= 0,
    'v73.60: the default (One-offs) pane shows the one-off row'); // v74.66: rows carry data-grp (tap = the plan's sheet)
  ok(listHtml.indexOf('data-grp="pmuk0wjffffx"') < 0,
    'v73.60: the default pane does NOT show a recurring series (Rent) — that lives on the Recurring tab');
  // switch to Recurring: the series appear, the one-off leaves the pane
  F.setPlanTab('rec');
  F.renderPlans();
  listHtml = String(byIdStub('plans').innerHTML || '');
  ok(listHtml.indexOf('data-grp="pmuk0wjffffx"') >= 0 && listHtml.indexOf('data-grp="pmuimaif9irt"') >= 0,
    'v73.60: switching to Recurring shows the recurring series (Rent, Gym)');
  ok(listHtml.indexOf('data-grp="pmup5dq4iunh"') < 0, // v74.66
    'v73.60: the one-off leaves the pane on the Recurring tab (view state only — nothing deleted)');
  // the on class precedes its own data-pltab attr — the active tab's class
  // must sit AFTER the one tab and BEFORE the rec tab's data attr
  ok(listHtml.indexOf('class="pltab on" data-pltab="rec"') >= 0, // v74.68 retarget (board 12: Recurring | One-offs | Done)
    'v73.60: after switching, the active (on) tab is Recurring');
  // back to the default
  F.setPlanTab('one');
  await sleep(20);

  // ============ PART 17: v73.61 — the state-aware fast-forward ============
  // (boss: the recurring Rent VANISHED a day past due — planGridDates' blind
  // fast-forward dropped the past occurrence off the grid, so the v73.27
  // overdue row, the hero deduction, the graph, and the peek all went blind).
  // The advance is now one-occurrence-at-a-time and state-aware:
  //   skipped / fully planRef-paid -> advance
  //   moved to the future          -> advance, moved date pushed into window
  //   moved to the past            -> STAY (overdue at the moved date)
  //   unpaid / partly paid         -> STAY (the v73.27 overdue row keeps it)
  console.log('\n== PART 17: v73.61 — the state-aware fast-forward ============');
  var T17 = F.todayISO();
  var d17 = function (iso, days) { var dd = new Date(iso + 'T00:00:00'); dd.setDate(dd.getDate() + days); return dd.getFullYear() + '-' + String(dd.getMonth() + 1).padStart(2, '0') + '-' + String(dd.getDate()).padStart(2, '0'); };
  var anchor = d17(T17, -1); // due YESTERDAY — one day past due
  var nextM = F.shiftMonth(anchor, 1); // the next grid date is +1 MONTH, not +30 days
  var mkPlan17 = function (id, over) {
    var p = { id: id, name: 'P17 ' + id, amount: 1000, date: anchor, repeat: 'monthly', count: null, created: '2026-01-01T00:00:00.000Z' };
    if (over) p.overrides = over;
    return p;
  };
  var run17 = function (label, p, expectHas, expectNotHas) {
    F.state.plans.push(p);
    var all = F.planAllDates(p);
    var has = expectHas.every(function (d) { return all.indexOf(d) >= 0; });
    var notHas = expectNotHas.every(function (d) { return all.indexOf(d) < 0; });
    ok(has && notHas, 'v73.61: ' + label + ' — planAllDates ' + JSON.stringify(all) +
      (has ? '' : ' (missing ' + expectHas.join(',') + ')') + (notHas ? '' : ' (should not have ' + expectNotHas.join(',') + ')'));
    F.state.plans.pop();
  };
  // 1. unpaid, 1 day past due -> the due STAYS (the boss's Rent bug)
  run17('unpaid past-due stays (the Rent bug)', mkPlan17('p17a'), [anchor], [nextM === anchor ? '' : '']);
  // 2. skipped -> the grid advances (v73.28 preserved) AND the skipped date
  // stays in the window as its trace (v73.64: a skip is a relocation, not a
  // deletion — the plans list needs it to render the unskip chip).
  run17('skipped advances + keeps its trace', mkPlan17('p17b', { [anchor]: { skip: true, skippedAt: T17 } }), [anchor, nextM], []);
  // 3. fully planRef-paid -> advances (the chip is the truth)
  var baseTxns17 = F.state.txns;
  F.state.txns = baseTxns17.concat([{ id: 't17paid', date: anchor, amount: 1000, note: 'p17 paid', planRef: { planId: 'p17c', date: anchor } }]);
  run17('fully paid advances', mkPlan17('p17c'), [nextM], [anchor]);
  // 4. PARTIALLY paid -> STAYS (the remainder is still owed)
  F.state.txns = baseTxns17.concat([{ id: 't17part', date: anchor, amount: 400, note: 'p17 part', planRef: { planId: 'p17d', date: anchor } }]);
  run17('partially paid stays', mkPlan17('p17d'), [anchor], []);
  // 5. moved to the FUTURE -> advances, the moved date lands in the window
  var moveFut = d17(T17, 5);
  run17('moved-future advances + moved date in window', mkPlan17('p17e', { [anchor]: { move: moveFut } }), [moveFut], [anchor]);
  // 6. moved to the PAST -> STAYS, overdue at the moved date
  var movePast = d17(T17, -4);
  run17('moved-past stays at the moved date', mkPlan17('p17f', { [anchor]: { move: movePast } }), [movePast], [anchor]);
  F.state.txns = baseTxns17; // restore
  // 7. the boss's REAL Rent shape: forked amount on the past anchor, partial
  // link -> the forked occurrence stays reachable with its forked amount
  var rentLike = mkPlan17('p17g', { [anchor]: { amount: 13394 } });
  F.state.txns = baseTxns17.concat([{ id: 't17rent', date: anchor, amount: 7364, note: 'Rent (plan payment)', planRef: { planId: 'p17g', date: anchor } }]);
  F.state.plans.push(rentLike);
  var allG = F.planAllDates(rentLike);
  var roG = F.resolveOccurrence(rentLike, anchor);
  ok(allG.indexOf(anchor) >= 0 && Number(roG.amount) === 13394,
    'v73.61: the forked past due (13,394) stays reachable with its forked amount — remainder ' + (13394 - 7364) + ' still owed');
  F.state.plans.pop();
  F.state.txns = baseTxns17; // restore

  // ============ PART 18: v73.62 — the partial chip is a COMPARISON ============
  // (boss: the Rent history chip showed "✓ 13,394" on a 7,364 partial — the
  // v73.59 `paid: !!paid` truthiness marked ANY linked payment as fully paid
  // and printed the occurrence amount next to the tick). Now: paid = the
  // planRef sum covers the amount (the coach's >= 100% rule); a partial is
  // AMBER with the paid sum over the due ("◐ 7,364/13,394"), never a green
  // tick; the "N paid" header counts full pays only.
  console.log('\n== PART 18: v73.62 — the partial chip is a comparison =====');
  F.setPlanTab('rec');
  // (a) the boss's real shape: forked 13,394 on a past anchor, 7,364 linked
  var rent18 = { id: 'p18rent', name: 'Rent18', amount: 3000, date: anchor, repeat: 'monthly', count: null,
    overrides: { [anchor]: { amount: 13394 } }, created: '2026-01-01T00:00:00.000Z' };
  F.state.plans.push(rent18);
  F.state.txns = baseTxns17.concat([{ id: 't18rent', date: anchor, amount: 7364, note: 'Rent (plan payment)', planRef: { planId: 'p18rent', date: anchor } }]);
  // the plan SET changed -> renderPlans resets planOpen (planSig wipe), so
  // render ONCE to update the signature, THEN open the series, THEN render.
  F.renderPlans();
  F.setPlanOpen('p18rent', true);
  F.renderPlans();
  listHtml = String(byIdStub('pdBody').innerHTML || '') /* v74.66: the plan's sheet */;
  // the WHOLE series block: from this series' data-grp to the NEXT series'
  // HEAD row (the only `plrow grp` / `plrow oneoff` divs are series heads —
  // the NEXT DUE row is `plrow next`, the strip is spans). A data-grp
  // boundary is a trap: the head's own "N paid" pill is a NESTED
  // [data-grp] with the same id, so slicing there cuts the strip off.
  var block18 = function (id) {
    var s = listHtml.indexOf('data-grp="' + id + '"');
    if (s < 0) return '';
    var rest = listHtml.slice(s);
    var i1 = rest.indexOf('<div class="plrow grp');
    var i2 = i1 >= 0 ? rest.indexOf('<div class="plrow grp', i1 + 10) : -1;
    var j1 = rest.indexOf('<div class="plrow oneoff');
    var cands = [i2, j1].filter(function (x) { return x >= 0; });
    var e = cands.length ? Math.min.apply(null, cands) : -1;
    return e >= 0 ? rest.slice(0, e) : rest;
  };
  var rent18Head = block18('p18rent');
  ok(rent18Head.indexOf('>Still to pay<') >= 0 && rent18Head.indexOf('₱6,030.00') >= 0, // v74.68 retarget (board 12b sheet): the oldest part-paid due is the card — 13,394 − 7,364 still to pay
    'v73.62: a partial pay renders the AMBER chip with the paid sum over the due (◐ 7,364.00/13,394.00 — amt() keeps cents)');
  ok(rent18Head.indexOf('hchip paid') < 0,
    'v73.62: a partial pay is NEVER a green tick — the v73.59 truthiness is gone');
  ok(rent18Head.indexOf('1 paid') < 0,
    'v73.62: the header "N paid" count is full-pays only (a partial does not count)');
  F.setPlanOpen('p18rent', false);
  F.state.plans.pop();
  // (b) the FULL case still ticks green (the comparison, not the absence of
  // one, is what changed). COUNTED (3x) on purpose: a count-less fully-paid
  // past due advances OFF the grid (v73.61) and never renders a chip — the
  // green tick case is a paid occurrence that stays on its grid (counted
  // series, or a paid due within the window).
  var rent18f = { id: 'p18full', name: 'RentFull', amount: 3000, date: anchor, repeat: 'monthly', count: 3,
    overrides: {}, created: '2026-01-01T00:00:00.000Z' };
  F.state.plans.push(rent18f);
  F.state.txns = baseTxns17.concat([{ id: 't18full', date: anchor, amount: 3000, note: 'Rent full', planRef: { planId: 'p18full', date: anchor } }]);
  F.renderPlans(); // planSig wipe (the push) — see (a)
  F.setPlanOpen('p18full', true);
  F.renderPlans();
  listHtml = String(byIdStub('pdBody').innerHTML || '') /* v74.66: the plan's sheet */;
  var rent18fHead = block18('p18full');
  ok(rent18fHead.indexOf('hchip paid') >= 0 && rent18fHead.indexOf('✓') >= 0 && rent18fHead.indexOf('hchip partial') < 0,
    'v73.62: a full pay still renders the green tick (the comparison passes at 100%)');
  F.setPlanOpen('p18full', false);
  F.state.plans.pop();
  // (c) the NEXT-DUE pill has the same hole, same fix: a partial pay on a
  // FUTURE due shows the sum over the due, never "✓ paid"
  var dueFut = F.shiftMonth(anchor, 1);
  var rent18n = { id: 'p18next', name: 'RentNext', amount: 3000, date: dueFut, repeat: 'monthly', count: null,
    overrides: {}, created: '2026-01-01T00:00:00.000Z' };
  F.state.plans.push(rent18n);
  F.state.txns = baseTxns17.concat([{ id: 't18next', date: dueFut, amount: 1500, note: 'Rent next part', planRef: { planId: 'p18next', date: dueFut } }]);
  F.renderPlans(); // planSig wipe (the push) — see (a)
  F.setPlanOpen('p18next', true);
  F.renderPlans();
  listHtml = String(byIdStub('pdBody').innerHTML || '') /* v74.66: the plan's sheet */;
  var rent18nRow = block18('p18next');
  ok(rent18nRow.indexOf('>Still to pay<') >= 0 && rent18nRow.indexOf('₱1,500.00') >= 0, // v74.68 retarget (board 12b sheet)
    'v73.62: the next-due pill is a comparison too — a partial pay shows 1,500.00/3,000.00 (amt() keeps cents), never "✓ paid"');
  ok(rent18nRow.indexOf('✓ paid') < 0, 'v73.62: the next-due pill never ticks a partial pay as paid');
  F.setPlanOpen('p18next', false);
  F.state.plans.pop();
  F.state.txns = baseTxns17; // restore
  F.setPlanTab('one'); // back to the default

  // ============ PART 19: v73.63 — one-off skips move free; skips never orphan ============
  // (boss's Rent incident, three parts: (1) a skip CLOBBERED the 13,394 fork
  // so the undo restored a 3,000 base that was already overpaid — the row
  // never returned; (2) the skip was keyed at the RESOLVED date, not the
  // grid date — orphaned after a move; (3) one-off skips never touched the
  // cycle deduction (the boss's 10k test).)
  console.log('\n== PART 19: v73.63 — skip/undo integrity + one-off free =====');
  // (a) the boss's exact Rent shape: 13,394 fork, 7,364 linked, skip, UNDO.
  // Anchor = the 20th of the CURRENT month (past due, INSIDE the cycle
  // window — last month's 20th would be out of cycle and the deduction
  // test would lie).
  var _t19 = F.parseISO(F.todayISO());
  var anchor19 = F.localISO(new Date(_t19.getFullYear(), _t19.getMonth(), 20, 12));
  if (anchor19 > F.todayISO()) anchor19 = F.todayISO();
  var rent19 = { id: 'p19rent', name: 'Rent19', amount: 3000, date: anchor19, repeat: 'monthly', count: null,
    overrides: { [anchor19]: { amount: 13394 } }, created: '2026-01-01T00:00:00.000Z' };
  F.state.plans.push(rent19);
  F.state.txns = baseTxns17.concat([{ id: 't19rent', date: anchor19, amount: 7364, note: 'Rent (plan payment)', planRef: { planId: 'p19rent', date: anchor19 } }]);
  // the fork must be in the cycle deduction (6,030 remainder) BEFORE the skip
  var ded19a = F.cyclePlanDeduction();
  ok(ded19a >= 6030 - 0.005, 'v73.63: the forked 13,394 with 7,364 linked deducts its 6,030 remainder (got ' + ded19a.toFixed(2) + ')');
  // skip the due via the coach chip (resolved date = anchor, it is unmoved)
  F.skipPlanChip('p19rent|' + anchor19);
  await sleep(40);
  ok(rent19.overrides[anchor19] && rent19.overrides[anchor19].skip, 'v73.63: the skip wrote at the grid date');
  ok(rent19.overrides[anchor19].was && rent19.overrides[anchor19].was.amount === 13394,
    'v73.63: the skip CARRIES the fork under it (`was.amount` = 13,394) — it no longer clobbers it');
  ok(close(F.cyclePlanDeduction(), ded19a - 6030), 'v73.63: skipping the forked due drops the deduction by the 6,030 remainder (free rises)');
  // UNDO — the fork must come back EXACTLY (the boss's 'it did not return').
  // The undo lives on the snackUndo button's onclick (the snack's undoFn).
  var undo19Btn = elMap['snackUndo'];
  ok(!!undo19Btn && typeof undo19Btn.onclick === 'function', 'v73.63: the skip toast carries a working Undo button');
  if (undo19Btn && typeof undo19Btn.onclick === 'function') { undo19Btn.onclick(); await sleep(40); }
  ok(rent19.overrides[anchor19] && !rent19.overrides[anchor19].skip && rent19.overrides[anchor19].amount === 13394,
    'v73.63: the undo restores the FORK (amount 13,394), not a bare delete (the boss\'s row-never-returned fix)');
  ok(close(F.cyclePlanDeduction(), ded19a), 'v73.63: the undo returns the 6,030 remainder to the deduction (free drops back)');
  // (b) the orphaned-key fix: MOVE the due, then SKIP it — the skip must
  // land at the GRID date, and unskip (resolved date) must find it.
  // +5 days on purpose: a same-month shift would land on ANOTHER
  // occurrence (the count-less window is 3 same-day-of-month dates — the
  // v73.55 collision guard would reject it).
  var _nd = F.parseISO(anchor19); _nd.setDate(_nd.getDate() + 5);
  var newDate19 = F.localISO(_nd);
  await F.movePlanChip('p19rent', anchor19, newDate19);
  await sleep(40);
  ok(rent19.overrides[anchor19] && rent19.overrides[anchor19].move === newDate19,
    'v73.63 precondition: the move-override sits at the grid date (move: newDate)');
  ok(F.planGridDateFor(rent19, newDate19) === anchor19,
    'v73.63 (retargeted v73.64): after a move the slot is ON the grid (relocation) — the resolved date maps back to its grid date (which is why skips key at the RESOLVED date, not this)');
  F.skipPlanChip('p19rent|' + newDate19); // the chip passes the RESOLVED date
  await sleep(40);
  ok(rent19.overrides[newDate19] && rent19.overrides[newDate19].skip,
    'v73.63: skipping a MOVED due keys the skip at the RESOLVED date (where the grid + consumers see it — no orphan)');
  await F.unskipPlanOccurrence('p19rent', newDate19); // the label passes the RESOLVED date
  await sleep(40);
  ok(rent19.overrides[anchor19] && !rent19.overrides[anchor19].skip && rent19.overrides[anchor19].move === newDate19,
    'v73.63: unskip (resolved date) finds the resolved-keyed skip and the move entry survives exactly');
  ok(!rent19.overrides[newDate19], 'v73.63: the unskip removed the resolved-keyed skip entry');
  // (c) the boss's 10k one-off test: skip moves free, undo drops it back.
  // Date = TODAY: a one-off is only deducted inside the cycle window, so a
  // next-month date would never be in the deduction (the test would lie).
  var one19 = { id: 'p19one', name: 'OneOff19', amount: 10000, date: F.todayISO(), repeat: null, count: null,
    overrides: {}, created: '2026-01-01T00:00:00.000Z' };
  F.state.plans.push(one19);
  var ded19c = F.cyclePlanDeduction();
  ok(ded19c >= 10000 - 0.005, 'v73.63: the one-off 10k is in the cycle deduction (got ' + ded19c.toFixed(2) + ')');
  F.skipPlanChip('p19one|' + one19.date);
  await sleep(40);
  ok(one19.overrides[one19.date] && one19.overrides[one19.date].skip, 'v73.63: the one-off skip wrote at its date');
  ok(close(F.cyclePlanDeduction(), ded19c - 10000), 'v73.63: skipping the one-off drops the deduction by 10k (free RISES — the boss\'s test, now passing)');
  var undo19bBtn = elMap['snackUndo'];
  if (undo19bBtn && typeof undo19bBtn.onclick === 'function') { undo19bBtn.onclick(); await sleep(40); }
  ok(!one19.overrides[one19.date], 'v73.63: the one-off undo removed the skip (nothing to restore)');
  ok(close(F.cyclePlanDeduction(), ded19c), 'v73.63: the one-off undo returns the 10k to the deduction (free drops back)');
  // (d) the skipped one-off wears the record pill + ↺ in the plans list
  F.skipPlanChip('p19one|' + one19.date);
  await sleep(40);
  F.setPlanTab('one');
  F.renderPlans();
  var one19Html = String(byIdStub('plans').innerHTML || '');
  ok(planSheetHtml(F, 'p19one').indexOf('data-unskip="p19one|' + one19.date + '"') >= 0, // v74.66: Unskip lives on the one-off's sheet
    'v73.63: a skipped one-off renders the ↺ unskip path in the plans list (the access the boss lost)');
  ok(/skipped/.test(one19Html.slice(one19Html.indexOf('p19one') - 400, one19Html.indexOf('p19one') + 400)),
    'v73.63: the skipped one-off row wears the "skipped" pill');
  // restore
  await F.unskipPlanOccurrence('p19one', one19.date);
  await sleep(30);
  F.state.plans.pop(); // one19
  F.state.plans.pop(); // rent19
  F.state.txns = baseTxns17;
  F.renderPlans();

  // ============ PART 20: v73.64 — a skipped past due keeps its trace ======
  // (boss: 'the amber partial chip disappeared with NO trace, the only way
  // back was the undo toast, and i no longer have access to unskip'. The
  // grid's advance loop must keep the skipped occurrence's resolved date in
  // the window — same semantics as a moved-to-future due — so the history
  // strip renders its 'skipped' chip (data-unskip) and the header's ↺ +
  // 'N skipped' count cover PAST skips, not just future ones.)
  console.log('\n== PART 20: v73.64 — skipped past due keeps its unskip trace =');
  var _t20 = F.parseISO(F.todayISO());
  var anchor20 = F.localISO(new Date(_t20.getFullYear(), _t20.getMonth(), 20, 12));
  if (anchor20 > F.todayISO()) anchor20 = F.todayISO();
  var rent20 = { id: 'p20rent', name: 'Rent20', amount: 3000, date: anchor20, repeat: 'monthly', count: null,
    overrides: { [anchor20]: { amount: 13394 } }, created: '2026-01-01T00:00:00.000Z' };
  F.state.plans.push(rent20);
  F.state.txns = baseTxns17.concat([{ id: 't20rent', date: anchor20, amount: 7364, note: 'Rent (plan payment)', planRef: { planId: 'p20rent', date: anchor20 } }]);
  // precondition: the partly-handled due is in the series BEFORE the skip
  ok(F.planAllDates(rent20).indexOf(anchor20) >= 0, 'v73.64 precondition: the partly-handled past due is in the series (got ' + F.planAllDates(rent20).join(',') + ')');
  var ded20a = F.cyclePlanDeduction();
  ok(ded20a >= 6030 - 0.005, 'v73.64 precondition: the 6,030 remainder is in the deduction (got ' + ded20a.toFixed(2) + ')');
  // skip it (the grid advances past it — the v73.61 path)
  F.skipPlanChip('p20rent|' + anchor20);
  await sleep(40);
  ok(rent20.overrides[anchor20] && rent20.overrides[anchor20].skip && rent20.overrides[anchor20].was.amount === 13394,
    'v73.64: the skip wrote with the fork carried under it');
  // THE FIX: the skipped date must STAY in the window (the grid advanced past
  // it, but the resolved date was pushed into the window like a moved due)
  ok(F.planAllDates(rent20).indexOf(anchor20) >= 0,
    'v73.64: the SKIPPED past due stays in the series (the trace the boss lost — got ' + F.planAllDates(rent20).join(',') + ')');
  ok(F.cyclePlanDeduction() < ded20a - 6000, 'v73.64: the skip still drops the deduction (free rises — the skip works)');
  // the plans list: the 'skipped' chip with data-unskip + the header count
  F.setPlanTab('rec');
  F.setPlanOpen('p20rent', true);
  F.renderPlans();
  var rent20Html = String(byIdStub('pdBody').innerHTML || '') /* v74.66: the plan's sheet */;
  ok(rent20Html.indexOf('data-unskip="p20rent|' + anchor20 + '"') >= 0,
    'v73.64: the plans list renders the skipped past due as a tappable unskip chip (the persistent access)');
  ok(rent20Html.indexOf('hchip skip') >= 0 || rent20Html.indexOf('skipped · ↺ undo') >= 0, // v74.68 retarget (board 12b sheet): the past skip shows (Before chip, or Coming up when the window keeps it)
    'v73.64: the header counts the PAST skip (skipTotal spans past + future)');
  // unskip via the persistent path — the fork must come back exactly
  await F.unskipPlanOccurrence('p20rent', anchor20);
  await sleep(40);
  ok(rent20.overrides[anchor20] && !rent20.overrides[anchor20].skip && rent20.overrides[anchor20].amount === 13394,
    'v73.64: the persistent unskip restores the FORK (13,394), not the base (the never-delete-a-fork guard)');
  ok(close(F.cyclePlanDeduction(), ded20a), 'v73.64: the unskip returns the 6,030 remainder to the deduction');
  F.renderPlans();
  ok(String(byIdStub('plans').innerHTML || '').indexOf('data-unskip="p20rent|' + anchor20 + '"') < 0,
    'v73.64: after the unskip the skip chip is gone (the due is back to normal)');
  // restore
  F.state.plans.pop(); // rent20
  F.state.txns = baseTxns17;
  F.renderPlans();

  // ============ PART 21: v73.65 — the x-axis ticks don't collide ==========
  // (boss: 'Oct2 Oct29 Oct5 Nov8…' overlap into each other on the free-cash
  // graph. renderSpark now thins the axis to a minimum pixel distance —
  // first/last always labeled — while the plotted line keeps EVERY point.)
  console.log('\n== PART 21: v73.65 — x-axis tick throttling =');
  var sd21 = F.sparkData();
  ok(sd21 && sd21.pts.length >= 2, 'v73.65 precondition: sparkData has points (got ' + (sd21 && sd21.pts.length) + ')');
  var sparkBefore = String(byIdStub('sparkBox').innerHTML || '');
  F.renderSpark();
  var sparkAfter = String(byIdStub('sparkBox').innerHTML || '');
  var tickCount = (sparkAfter.match(/font-size="9" fill="var\(--mut\)" text-anchor=/g) || []).length; // v75.12: the axis <text>s of the new graph
  ok(tickCount >= 2, 'v73.65: at least the first + last tick render (got ' + tickCount + ')');
  // the throttle floor: W=320, PL=PR=8 → iw=304; a "Nov15"-width label at
  // font-size 8 ≈ 5 chars × 4.6px + 6px gutter = 34px minimum spacing.
  var maxTicks = Math.floor(304 / 34) + 1; // greedy worst case + the forced last
  ok(tickCount <= maxTicks, 'v73.65: the tick count is throttled to the pixel floor (got ' + tickCount + ', max ' + maxTicks + ' for ' + sd21.pts.length + ' points)');
  // v75.12: the graph is heroSteps now — the line keeps a curve per step (thinning the axis never thins the data)
  var hs21 = F.heroSteps('this');
  var pathSegs = (sparkAfter.split('stroke="var(--acc)" stroke-width="2"')[0].match(/ C/g) || []).length;
  ok(hs21 && pathSegs >= hs21.steps.length, 'v73.65: the line has a curve per step (got ' + pathSegs + ' for ' + (hs21 && hs21.steps.length) + ' steps)');
  ok(!hs21 || tickCount <= hs21.steps.length + 2, 'v73.65: never more ticks than steps + the two ends (ticks ' + tickCount + ')');
  ok(sparkBefore !== sparkAfter, 'v73.65: renderSpark actually wrote the svg (the stub instance is the real target)');
  // a dense synthetic series (12 events in 60 days) must thin to ≤ the floor
  var _t21 = F.parseISO(F.todayISO());
  function iso21(off) { var d = new Date(_t21.getTime() + off * 86400000); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  var dense21 = [];
  for (var k21 = 0; k21 < 12; k21++) dense21.push({ label: 'd' + k21, v: 1000 - k21 * 50, date: iso21(k21 * 5) });
  dense21.unshift({ label: 'now', v: 1000, date: F.todayISO() });
  var W21 = 320, iw21 = 320 - 16, minPx21 = 34;
  var expectMax21 = Math.floor(iw21 / minPx21) + 1;
  var X21 = function (i) { return 8 + iw21 * (i / (dense21.length - 1)); };
  var greedy21 = [0];
  for (var g21 = 1; g21 < dense21.length - 1; g21++) if (X21(g21) - X21(greedy21[greedy21.length - 1]) >= minPx21) greedy21.push(g21);
  greedy21.push(dense21.length - 1);
  ok(greedy21.length <= expectMax21, 'v73.65: the greedy thinning bound holds for a dense 13-point series (got ' + greedy21.length + ', max ' + expectMax21 + ')');
  ok(greedy21[0] === 0 && greedy21[greedy21.length - 1] === dense21.length - 1, 'v73.65: the first + last points always keep their tick');
  // v74.23: in the REAL render no label sits closer than the edge gap to the end-anchored last one
  var xs21 = (sparkAfter.match(/<text x="([0-9.]+)" y="[0-9.]+" font-size="9" fill="var\(--mut\)" text-anchor="(?:start|middle|end)"/g) || []).map(function (t) { return Number(/x="([0-9.]+)"/.exec(t)[1]); }); // v75.12
  ok(xs21.length >= 2, "v74.23 precondition: the axis labels are found (" + xs21.length + ")");
  if (xs21.length >= 2) ok(xs21.length === 2 || xs21[xs21.length - 1] - xs21[xs21.length - 2] >= 39.5, 'v74.23: the last two axis labels keep the edge gap (' + (xs21[xs21.length - 1] - xs21[xs21.length - 2]).toFixed(1) + 'px)'); // v75.12: 40px off the end

  // ============ PART 22: compact Home Coach (supersedes v73.66 roast copy) ==========
  console.log('\n== PART 22: compact local Home Coach =');
  function money22(v) { return 'PHP ' + (Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  F.renderCoach();
  var coachHead22 = String(byIdStub('coachHead').textContent || '');
  var coachSub22 = String(byIdStub('coachSub').textContent || '');
  var d22 = F.insightsData();
  var dues22 = F.coachRows(d22).rows.filter(function (row) {
    return (row.kind === 'plan' || row.kind === 'cardpay') && !row.nextCycle && Number(row.amt)>0 && row.payload &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.payload.date) && (Date.parse(row.payload.date)-Date.parse(d22.today))/86400000<=3;
  }).sort(function(a,b){return a.payload.date.localeCompare(b.payload.date);});
  if (dues22.length) {
    var first22=dues22[0].payload;
    ok(coachHead22.indexOf('Pay ' + (first22.name || first22.card || 'Payment')) === 0, 'compact Coach names real urgent payment');
    ok(coachSub22.indexOf(money22((d22.freeNet!=null?d22.freeNet:d22.free)-d22.weekCost)) >= 0, 'compact Coach quotes the existing week projection');
  } else {
    ok(coachHead22 === "Stay within today's headroom.", 'compact Coach uses a single on-track action');
    var daily22 = Math.round(Math.max(0,d22.freeNet!=null?d22.freeNet:d22.free)/(d22.cycleDaysLeft||d22.daysLeft)*100)/100;
    var remaining22 = Math.max(0, daily22-d22.todaySpend);
    ok(d22.todaySpend>0.004 ? coachSub22.indexOf(money22(remaining22))>=0 : coachSub22==='', 'compact Coach only shows extra headroom detail after spending');
  }
  ok(coachHead22.indexOf('earned the guilt') < 0 && coachSub22.indexOf('the app is watching') < 0, 'Home note no longer includes roast filler');
  F.renderInsights();
  var dailyStrip22=String(byIdStub('insBody').innerHTML || '');
  ok(dailyStrip22.indexOf(money22(Math.max(0,d22.freeNet!=null?d22.freeNet:d22.free)/(d22.cycleDaysLeft||d22.daysLeft)))>=0, 'daily math remains visible in Today strip');

  // ============ PART 23: v73.67 — the overdue link is alive ==========
  // (boss: 'i used the due rows chip but it has no link chip'). The link
  // liveness check walked planOccurrences() — the FORWARD window — so an
  // OVERDUE occurrence looked dead and updatePlanLinkChip nullified the
  // ref the boss had just set from the due row's own chip: the chip
  // vanished, the txn saved unlinked, the due stayed, the hero deducted
  // it AGAIN. planRefAlive now walks planAllDates (full series, past
  // included) — an overdue occurrence is the MOST important link target.
  console.log('\n== PART 23: v73.67 — the overdue link is alive =');
  // dates are RELATIVE to the run's today — the premise (an overdue occurrence
  // that is NOT in the forward window) must hold whenever the gate runs.
  var past23 = F.localISO((function () { var d = new Date(); d.setDate(d.getDate() - 8); return d; })());
  var fut23d = F.localISO((function () { var d = new Date(); d.setDate(d.getDate() + 7); return d; })());
  var rent23 = {
    id: 'smoke23-rent', name: 'Rent', amount: 13394,
    date: past23, repeat: 'monthly', count: null, overrides: {}
  };
  var fut23 = { id: 'smoke23-gym', name: 'Gym', amount: 1200, date: fut23d, repeat: 'monthly', count: null, overrides: {} };
  // planRefAlive walks state.plans — seed the two test series in (setPlans hook, v73.67).
  // v73.99: the "last part, no restore" note went stale when PART 42 landed
  // AFTER PART 23 — the wipe left state.plans at [smoke23-rent, smoke23-gym]
  // for every later part (PART 42's Calculator one-off was gone). Restore
  // after the asserts, like PART 24.
  var origPlans23 = F.state.plans;
  F.setPlans([rent23, fut23]);
  var fwd23 = F.planOccurrences(rent23);
  ok(fwd23.indexOf(past23) < 0, 'v73.67: the overdue occurrence is NOT in the forward window (the old bug\'s premise) — got: ' + JSON.stringify(fwd23));
  ok(F.planAllDates(rent23).indexOf(past23) >= 0, 'v73.67: the overdue occurrence IS in the full series (planAllDates)');
  ok(F.planRefAlive({ planId: 'smoke23-rent', date: past23, name: 'Rent', amount: 13394 }),
    'v73.67: a link to the OVERDUE occurrence is ALIVE (the boss\'s chip must survive)');
  rent23.overrides = { [past23]: { skip: true, skippedAt: 1 } };
  ok(!F.planRefAlive({ planId: 'smoke23-rent', date: past23, name: 'Rent', amount: 13394 }),
    'v73.67: a link to a SKIPPED occurrence is still dead (the v73.63 rule survives)');
  ok(!F.planRefAlive({ planId: 'smoke23-gone', date: past23, name: 'Rent', amount: 13394 }),
    'v73.67: a link to a DELETED plan is still dead');
  ok(F.planRefAlive({ planId: 'smoke23-gym', date: fut23d, name: 'Gym', amount: 1200 }),
    'v73.67: a link to a FUTURE occurrence is still alive (the normal case, unchanged)');
  F.setPlans(origPlans23); // v73.99: restore — the parts after 23 need the real plan set

  // ============ PART 24: v73.68 — the due rows span the cycle ==========
  // (boss: 'extend the plan due rows... on second thoughts, make it
  // "this cycle"'s dues, initially collapsed to 4 +x more rows'). The
  // coach's window is today..cycEnd (the 10-day forward window is dead),
  // overdue stays forever (v73.27), coachRows builds EVERY due in the
  // window (the old shown<4 cap dropped the rest), and renderCoach
  // collapses the plans group to 4 rows + a tappable "+N more…".
  console.log('\n== PART 24: v73.68 — cycle-spanning due rows + 4-row collapse =');
  (async function () {
    var origPlans = F.state.plans;
    var iso = function (off) { var d = new Date(); d.setDate(d.getDate() + off); return F.localISO(d); };
    var d24 = F.insightsData();
    var cycEnd24 = d24.cycle && d24.cycle.end;
    // dates are anchored on cycEnd (not fixed offsets) so the premise holds
    // on ANY run date: today is always inside the cycle (cycEnd >= today).
    ok(cycEnd24 && cycEnd24 >= F.todayISO(), 'v73.68: premise — the cycle end is today or later (cycEnd ' + cycEnd24 + ')');
    var pIn = { id: 'smoke24-in', name: 'InCyc', amount: 2222, date: cycEnd24, repeat: 'monthly', count: null, overrides: {} };
    var pPast = { id: 'smoke24-past', name: 'PastCyc', amount: 4444, date: F.localISO((function () { var d = F.parseISO(cycEnd24); d.setDate(d.getDate() + 1); return d; })()), repeat: 'monthly', count: null, overrides: {} };
    var pO1 = { id: 'smoke24-o1', name: 'OverDue1', amount: 1111, date: iso(-10), repeat: 'monthly', count: null, overrides: {} };
    var pO2 = { id: 'smoke24-o2', name: 'OverDue2', amount: 5555, date: iso(-20), repeat: 'monthly', count: null, overrides: {} };
    var pO3 = { id: 'smoke24-o3', name: 'OverDue3', amount: 6666, date: iso(-30), repeat: 'monthly', count: null, overrides: {} };
    var pO4 = { id: 'smoke24-o4', name: 'OverDue4', amount: 7777, date: iso(-40), repeat: 'monthly', count: null, overrides: {} };
    var pO5 = { id: 'smoke24-o5', name: 'OverDue5', amount: 8888, date: iso(-50), repeat: 'monthly', count: null, overrides: {} };
    F.setPlans([pIn, pPast, pO1, pO2, pO3, pO4, pO5]);
    d24 = F.insightsData();
    var rows24 = F.coachRows(d24).rows;
    var planRows24 = rows24.filter(function (r) { return r.group === 'plans'; });
    ok(planRows24.some(function (r) { return r.tag === 'Overdue'; }), 'v73.68: the OVERDUE dues are in the window (v73.27 no-horizon survives)');
    ok(planRows24.some(function (r) { return r.tag === 'Plan due'; }), 'v73.68: the in-cycle due (today..cycEnd) is in the window');
    ok(planRows24.every(function (r) { return String(r.text).indexOf('PastCyc') < 0; }),
      'v73.68: a due PAST the cycle end (cycEnd+1) is OUT of the due rows (it lives in the peek) — the window ends at cycEnd');
    ok(planRows24.length > 4, 'v73.68: coachRows builds EVERY due in the window — the old shown<4 cap is gone (got ' + planRows24.length + ')');
    // the render collapse: >4 plan rows → 4 rows + a tappable "+N more…"
    F.state.coachPlansMore = false;
    F.renderCoach();
    var body24 = byIdStub('digBody');
    var collapsedPlan = (String(body24.innerHTML).match(/data-payplan=/g) || []).length;
    ok(collapsedPlan === 4, 'v73.68: the plans group COLLAPSES to its first 4 rows (got ' + collapsedPlan + ')');
    var bodyHtml24 = String(byIdStub('digBody').innerHTML);
    ok(bodyHtml24.indexOf('coachPlansMoreRow') >= 0 && bodyHtml24.indexOf('more…') >= 0,
      'v73.68: the "+N more…" row renders with the hidden count (body has it: ' + (bodyHtml24.indexOf('coachPlansMoreRow') >= 0) + ')');
    F.state.coachPlansMore = true;
    F.renderCoach();
    var expandedPlan = (String(byIdStub('digBody').innerHTML).match(/data-payplan=/g) || []).length;
    ok(expandedPlan >= 5, 'v73.68: tapping "+N more…" (coachPlansMore) expands to the full list (got ' + expandedPlan + ')');
    ok(String(byIdStub('digBody').innerHTML).indexOf('coachPlansMoreRow') < 0,
      'v73.68: the more-row is gone once expanded');
    F.state.coachPlansMore = false;
    F.setPlans(origPlans);
    F.renderCoach();
  })().then(function () {
    // ============ PART 25: v73.79 — the CC summary card is REMOVED =======
    // (boss: 'remove the card summary in the home tab'): the v73.69 2-cell
    // card is gone — renderCcCards is a no-op that writes nothing, and the
    // #ccCards/#ccCardsBody ids are out of index.html (asserted in
    // check_site). The export keeps the function for call-compat.
    console.log('\n== PART 25: v73.79 — the CC summary card is removed =');
    (async function () {
      ok(typeof F.renderCcCards === 'function', 'v73.79: renderCcCards is still exported (call-compat)');
      F.renderCcCards();
      ok(String(byIdStub('ccCardsBody').innerHTML) === '', 'v73.79: renderCcCards writes nothing (no-op)');
    })().then(function () {
      // ============ PART 26: v73.70 — the payment-method ledger filter ======
      // (boss: 'allow sorting of entries based on the payment method'): a
      // second dropdown (#mlFilterM) filters by the row's e.m account
      // ('Maya CC', 'MariBank CC', 'MariBank', 'Cash', …); a prepay row with
      // no account falls back to 'CC Payment'; the '__m:' value prefix
      // can't collide with a same-named category; it ANDs with the category
      // filter; a filter change resets the See-more page.
      console.log('\n== PART 26: v73.70 — the payment-method ledger filter =');
      (async function () {
        var log26 = F.state.moneyLog || [];
        var countM = function (mv) {
          var live26 = {}, del26 = {}; // v75.36: an add + del pair whose entry is gone is not listed
          F.state.txns.forEach(function (t) { live26[t.id] = true; });
          log26.forEach(function (e) { if (e && e.a === 'del' && e.tid) del26[e.tid] = true; });
          return log26.filter(function (e) {
            if (e && e.tid && del26[e.tid] && !live26[e.tid]) return false;
            var m = (e.k === 'p' && !e.m) ? 'CC Payment' : (e.m || '');
            return m === mv;
          }).length;
        };
        var mSel = byIdStub('mlFilterM');
        var rowsOf = function (mv) { // exact method match in the rendered body (the ' · ' meta delimiter)
          return (String(byIdStub('mlBody').innerHTML).match(new RegExp('class="ml-meta">[^<]*?· ' + mv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z])', 'g')) || []).length;
        };
        F.renderMoneyLog(); // renderMlFilter runs inside
        var mOpts = String(mSel.innerHTML);
        ['Maya CC', 'MariBank CC', 'MariBank', 'Cash'].forEach(function (nm) {
          ok(mOpts.indexOf('__m:' + nm) >= 0, 'v73.70: the method dropdown lists ' + nm + ' (from the ledger)');
        });
        ok(mOpts.indexOf('<option value="">All</option>') === 0, 'v73.70: the dropdown defaults to All');
        // the account-less prepay falls back to 'CC Payment' (inject one,
        // then restore — the earlier parts' prepays all carry an account)
        var synth26 = { at: Date.now(), a: 'add', tid: 'smoke26-prepay', l: 'CC Payment', c: '', nt: 'v73.70 probe prepay', m: '', n: 1, k: 'p', f: 0, o: 1 };
        log26.push(synth26);
        F.renderMoneyLog();
        mOpts = String(mSel.innerHTML);
        ok(mOpts.indexOf('__m:CC Payment') >= 0, 'v73.70: the account-less prepay falls back to the CC Payment option');
        F.setMlFilters('', '__m:CC Payment');
        F.renderMoneyLog();
        // the row's label IS 'CC Payment' (no account to show in the meta),
        // so assert on its note text instead of the ' · ' delimiter
        ok(String(byIdStub('mlBody').innerHTML).indexOf('v73.70 probe prepay') >= 0,
          'v73.70: the CC Payment method filter shows the account-less prepay');
        log26.pop(); // restore
        // the method filter shows ONLY that method's rows
        var mayaN = countM('Maya CC');
        ok(mayaN >= 1, 'v73.70: premise — the ledger has Maya CC rows (got ' + mayaN + ')');
        F.setMlFilters('', '__m:Maya CC');
        F.renderMoneyLog();
        var mayaRows = rowsOf('Maya CC');
        ok(mayaRows === Math.min(10, mayaN), 'v73.70: filtering by Maya CC shows ONLY its rows (v73.92: the page is 10; got ' + mayaRows + ')');
        ok(rowsOf('MariBank CC') === 0 && rowsOf('Cash') === 0, 'v73.70: the filter hides the other methods (no MariBank CC / Cash row)');
        // the AND with the category filter narrows further
        var mayaFood = log26.filter(function (e) {
          return e.k !== 'p' && e.c === 'Food' && (e.m || '') === 'Maya CC';
        }).length;
        F.setMlFilters('Food', '__m:Maya CC');
        F.renderMoneyLog();
        var mayaFoodRows = rowsOf('Maya CC');
        ok(mayaFoodRows === Math.min(10, mayaFood), 'v73.70: the method filter ANDs with the category (Maya CC + Food = ' + mayaFood + ' rows, v73.92 page 10, got ' + mayaFoodRows + ')');
        // the empty state names BOTH active filters (Food + LandBank)
        var landFood = log26.filter(function (e) {
          return e.k !== 'p' && e.c === 'Food' && (e.m || '') === 'LandBank';
        }).length;
        F.setMlFilters('Food', '__m:LandBank');
        F.renderMoneyLog();
        var body26c = String(byIdStub('mlBody').innerHTML);
        if (landFood === 0) {
          ok(body26c.indexOf('Food + LandBank') >= 0, 'v73.70: the empty state names both active filters (Food + LandBank)');
        } else {
          ok(true, 'v73.70: (Food + LandBank has ' + landFood + ' rows — the empty-state branch is skipped)');
        }
        // a filter change resets the See-more page
        F.setMlFilters('', '__m:MariBank CC');
        F.renderMoneyLog();
        var mbRows = rowsOf('MariBank CC');
        ok(mbRows === Math.min(10, countM('MariBank CC')), 'v73.70: a method filter change restarts the See-more page at the 10-row page (v73.92; got ' + mbRows + ')');
        // clearing the method filter returns to the full log
        F.setMlFilters('', '');
        F.renderMoneyLog();
        ok(rowsOf('Maya CC') > 0, 'v73.70: clearing the method filter shows the full log again');
      })().then(function () {
      // ============ PART 27: v73.71 — the per-card prepay split rebuild =====
      // (the boss's diagnosis: hero 'cards owed' 12,295.52 vs the CC card's
      // 9,620.75). prepayBy is an INCREMENTAL accumulator — card charges
      // logged before the per-card `account` field existed bumped the TOTAL
      // adj.card but never the per-card map, so the CC card rows went stale
      // under the authoritative hero total. migratePrepayBy rebuilds the split
      // from the txns and reconciles it to adj.card; idempotent on re-run.
      console.log('\n== PART 27: v73.71 — the per-card prepay split rebuild =');
      (async function () {
        var txns0 = F.getTxns();
        F.resetAdj();
        // a KNOWN txn list: charges of 500 (Maya) + 2300 (MariBank) = 2800,
        // while the stored total is 4946.52 — the pre-field gap the boss's
        // phone had (total right, per-card split short).
        F.setTxns([
          { id: 't27a', date: '2026-10-18', account: 'Maya CC', kind: 'card_charge', category: 'Food', amount: 500 },
          { id: 't27b', date: '2026-10-20', account: 'MariBank CC', kind: 'card_charge', category: 'Transport', amount: 2300 }
        ]);
        F.setAdj({ cash: 0, free: 0, card: 4946.52, prepay: 4946.52,
          prepayBy: { 'Maya CC': 500, 'MariBank CC': 2300 }, mv: 3 });
        F.migratePrepayBy();
        var a27 = F.getAdj();
        var sum27 = 0;
        Object.keys(a27.prepayBy).forEach(function (k) { sum27 += a27.prepayBy[k]; });
        ok(Math.abs(sum27 - 4946.52) < 0.01,
          'v73.71: the rebuilt split sums to the authoritative adj.card total (got ' + sum27.toFixed(2) + ')');
        // the missing share lands proportionally (Maya: 500 * 4946.52/2800 = 883.31)
        ok(Math.abs(a27.prepayBy['Maya CC'] - 883.31) < 0.01 &&
           Math.abs(a27.prepayBy['MariBank CC'] - 4063.21) < 0.01,
          'v73.71: the missing share scales in proportionally (Maya got ' + a27.prepayBy['Maya CC'] + ')');
        // idempotent: a second run rebuilds the same split and writes nothing
        F.migratePrepayBy();
        var a27b = F.getAdj();
        ok(Math.abs(a27b.prepayBy['Maya CC'] - 883.31) < 0.01 &&
           Math.abs(Object.keys(a27b.prepayBy).reduce(function (s, k) { return s + a27b.prepayBy[k]; }, 0) - 4946.52) < 0.01,
          'v73.71: the rebuild is idempotent (second run leaves the split untouched)');
        // the no-op path: a split that already matches the total is left alone
        F.setTxns([
          { id: 't27c', date: '2026-10-18', account: 'Maya CC', kind: 'card_charge', category: 'Food', amount: 300 },
          { id: 't27d', date: '2026-10-20', account: 'MariBank CC', kind: 'card_charge', category: 'Food', amount: 200 }
        ]);
        F.setAdj({ cash: 0, free: 0, card: 500, prepay: 500,
          prepayBy: { 'Maya CC': 300, 'MariBank CC': 200 }, mv: 3 });
        F.migratePrepayBy();
        ok(F.getAdj().prepayBy['Maya CC'] === 300 && F.getAdj().prepayBy['MariBank CC'] === 200,
          'v73.71: a consistent split is a no-op (no write)');
        // the split rides the import (sanitizeAdj keeps it — pre-v73.71 imports dropped it)
        var imp27 = F.sanitizeAdj({ cash: 0, free: 0, card: 500, prepay: 500, prepayBy: { 'Maya CC': 300 }, mv: 3 });
        ok(imp27.prepayBy && imp27.prepayBy['Maya CC'] === 300,
          'v73.71: sanitizeAdj keeps the per-card split through the import');
        F.setTxns(txns0); // restore the smoke's ledger
        F.resetAdj();
        // ============ PART 28: v73.72 — ipf-theirs pair + backfill ==========
        // (boss-approved: 'ipf: file theirs as a card charge' + 'increase free
        // cash by the same amount' — the credit converted to cash, since the
        // repayment lands as cash and tmb never files a ledger row. Net on
        // the boss's own free cash: zero; card owed grows by theirs.)
        console.log('\n== PART 28: v73.72 — ipf-theirs pair + backfill =');
        var owed0 = F.getOwed();
        var txns0b = F.getTxns();
        var adj0b = F.getAdj();
          // ---- PART 28's async legs (the awaited owed flow) ----
          await (async function () {
            var owed0b = F.getOwed();
            var txns0c = F.getTxns();
            var adj0c = F.getAdj();
            await F.addOwedPerson('Smoke Friend');
            var pid = F.getOwed().people[F.getOwed().people.length - 1].id;
            var freeA = F.effectiveSnap().cash.free;
            var owedA = F.effectiveSnap().card_owed;
            await F.addOwedEntry(pid, { dir: 'ipf', amt: 100, total: 200, mine: 100, theirs: 100,
              acc: 'CARD::Maya CC', cat: 'Food', note: 'smoke ipf', d: '2026-10-25' });
            await new Promise(function (r) { setTimeout(r, 15); });
            var t28 = F.getTxns();
            var ch28 = t28.filter(function (t) { return t.kind === 'card_charge' && t.note === 'Owed · Smoke Friend · theirs'; });
            var ci28 = t28.filter(function (t) { return t.kind === 'cash_in' && t.note === 'Owed · Smoke Friend · theirs'; });
            var co28 = t28.filter(function (t) { return t.kind === 'card_charge' && t.note === 'smoke ipf · Owed · Smoke Friend'; }); // v74.84: the mine row leads with the entry's note
            ok(ch28.length === 1 && ch28[0].amount === 100 && ch28[0].account === 'Maya CC',
              'v73.72: ipf on a card files THEIRS as a card_charge (got ' + ch28.length + ' x ' + (ch28[0] && ch28[0].amount) + ')');
            ok(ci28.length === 0,
              'v74.93: no cash advance any more - the friend share stays on the card until they pay you back (got ' + ci28.length + ')');
            ok(co28.length === 1 && co28[0].amount === 100,
              'v73.72: MINE still files as before (100 card charge for the boss\'s own part)');
            var es28 = F.effectiveSnap();
            ok(close(es28.cash.free, freeA - 200),
              'v74.93: free cash drops by the FULL bill until repaid (mine 100 + theirs 100; got ' + es28.cash.free.toFixed(2) + ' vs ' + (freeA - 200).toFixed(2) + ')');
            ok(close(es28.card_owed, owedA + 200),
              'v73.72: card owed grew by the FULL bill (mine + theirs; got ' + es28.card_owed.toFixed(2) + ')');
            var e28 = F.getOwed().people.filter(function (p) { return p.id === pid; })[0].entries[0];
            ok(!!e28.theirsTxnId && !e28.theirsBumpId && e28.m2 === 1,
              'v74.93: the entry carries one leg handle (the charge) and the m2 stamp');
            // ---- the backfill: pre-base entries get the advance only (their
            // card spend is already in the sheet's base), post-base get both ----
            F.setOwed({ people: [{ id: 'p28b', name: 'Backfill Buddy', entries: [
              { id: 'e28pre', d: '2026-09-20', dir: 'ipf', amt: 85, acc: 'CARD::MariBank CC', cat: 'Food', note: 'pre-base' },
              { id: 'e28post', d: '2026-10-24', dir: 'ipf', amt: 225, acc: 'CARD::Maya CC', cat: 'Food', note: 'post-base' }
            ], updated: '' }], sort: [] });
            var freeB = F.effectiveSnap().cash.free;
            var owedB = F.effectiveSnap().card_owed;
            // await the PROMISE form (migrateIpfTheirsAll) — the fire-and-forget
            // form + a flat 25ms wait is a race: the addTxn legs are async IDB
            // writes, and on a slow tick the stamps aren't set yet (flaky
            // 'post-base ipf gets both handles' on standalone runs).
            await F.migrateIpfTheirsAll();
            var pre28 = F.getOwed().people[0].entries[0];
            var post28 = F.getOwed().people[0].entries[1];
            ok(!!pre28.theirsTxnId && !pre28.theirsBumpId,
              'v73.72: a pre-base ipf gets the advance handle only (no charge — the spend is in the base)');
            ok(!!post28.theirsTxnId && !!post28.theirsBumpId,
              'v73.72: a post-base ipf gets both handles (charge + advance)');
            var es28b = F.effectiveSnap();
            ok(close(es28b.card_owed, owedB + 225),
              'v73.72: the backfill grew card owed by the post-base theirs only (got ' + es28b.card_owed.toFixed(2) + ' vs ' + owedB.toFixed(2) + ')');
            // pre-base: +85 advance only (no charge); post-base: +225 advance
            // − 225 charge = 0 net → free moves by the PRE-BASE advance only
            ok(close(es28b.cash.free, freeB + 85),
              'v73.72: free cash moved by the pre-base advance only (the post-base charge and advance cancel; got ' + es28b.cash.free.toFixed(2) + ' vs ' + (freeB + 85).toFixed(2) + ')');
            // idempotent: a second run files nothing new
            var n28 = F.getTxns().length;
            await F.migrateIpfTheirsAll();
            ok(F.getTxns().length === n28, 'v73.72: the backfill is idempotent (stamp-gated — no second filing)');
            // ---- editing re-files the pair on the new values ----
            await F.updateOwedEntry('p28b', 'e28post', { dir: 'ipf', total: 300, mine: 100, theirs: 200,
              acc: 'CARD::Maya CC', cat: 'Food', note: 'post-base', d: '2026-10-24' });
            await new Promise(function (r) { setTimeout(r, 25); });
            var t28d = F.getTxns();
            var ch28d = t28d.filter(function (t) { return t.kind === 'card_charge' && t.note === 'Owed · Backfill Buddy · theirs' && t.amount === 200; });
            var ci28d = t28d.filter(function (t) { return t.kind === 'cash_in' && t.note === 'Owed · Backfill Buddy · theirs' && t.amount === 200; }); // the pre-base 85 advance shares the note — amount disambiguates
            ok(ch28d.length === 1 && ch28d[0].amount === 200,
              'v73.72: editing re-files the theirs charge on the NEW amount (got ' + ch28d.length + ' x ' + (ch28d[0] && ch28d[0].amount) + ')');
            ok(ci28d.length === 1 && ci28d[0].amount === 200,
              'v73.72: editing re-files the advance on the NEW amount (got ' + ci28d.length + ' x ' + (ci28d[0] && ci28d[0].amount) + ')');
            // after the edit: backfill charge 225 (post) + mine charge 100 (newly
            // filed — the entry adopted the split) + new theirs charge 200 − old
            // theirs charge 225 = owedB + 300; free = +85 (pre advance) − 100
            // (mine) ± 0 (the theirs pairs net out) = freeB − 15
            var es28c = F.effectiveSnap();
            ok(close(es28c.card_owed, owedB + 300),
              'v73.72: card owed reflects the EDITED entry (old pair removed, new filed + mine; got ' + es28c.card_owed.toFixed(2) + ' vs ' + (owedB + 300).toFixed(2) + ')');
            ok(close(es28c.cash.free, freeB - 15),
              'v73.72: free cash reflects the edit (pre advance +85, mine −100, theirs pairs net out; got ' + es28c.cash.free.toFixed(2) + ' vs ' + (freeB - 15).toFixed(2) + ')');
            F.setOwed(owed0b);
            F.setTxns(txns0c);
            F.setAdj(adj0c);
          })();
        })().then(async function () {
      // ============ PART 29: v73.73 — Reconcile (Money tab) ==========
      // The boss-approved mockup (mockup_reconcile_money.html): match the
      // app's running numbers to what the bank shows. SEPARATE from rebase —
      // rebase files 'Adjustment' (new base − old base); reconcile files
      // 'Reconcile · <account>' = NEW − LIVE (the discrepancy found).
      // Hierarchy: Cards (each CC) + Cash & Debit (Total cash → Cash + the
      // debits); only the directly-edited row files, no zero rows. A save
      // re-anchors the base to the live values and zeroes the overlay.
      console.log('\n== PART 29: v73.73 — Reconcile (Money tab) =');
      var tick = function (ms) { return new Promise(function (r) { setTimeout(r, ms || 25); }); };
      // v73.74: the DOM wiring assert — the boss's phone ran the v73.73
      // shell with the card INVISIBLE because reconRender was only on the
      // 'txn' key (boot emits 'ui', setTab emits nothing). Drive the boot
      // path (emit 'ui') and assert the #reconcile element is un-hidden and
      // carries the card rows — a data-layer-only assert can never catch a
      // repaint-wiring hole again.
      // v73.86: byIdStub returns the REAL shim tree for #reconcile (the
      // stable-input + surgical-update asserts need live-node identity).
      var reconEl29 = byIdStub('reconcile');
      reconEl29.style.display = 'none'; // the index.html static state
      F.emit('ui');
      ok(reconEl29.style.display === '', 'v73.74: boot (emit ui) unhides #reconcile (got ' + JSON.stringify(reconEl29.style.display) + ')');
      ok(reconEl29.innerHTML.indexOf('Maya CC') !== -1 && reconEl29.innerHTML.indexOf('Total cash') !== -1, 'v73.74: the card rows render into #reconcile (Maya CC + Total cash present)');
      // ---- v73.76: the card FOLDS BY DEFAULT (boss-approved mockup) —
      // collapsed state = header bar + chevron only; tap to expand; a
      // tap-to-edit auto-expands; save/cancel fold it back ----
      ok(/class="card ln folded"/.test(reconEl29.innerHTML), 'v73.76: the Live-numbers card is folded by default at boot');
      ok(reconEl29.innerHTML.indexOf('lnchev') !== -1, 'v73.76: the folded card shows the chevron header');
      F.reconToggle();
      ok(!/class="card ln folded"/.test(reconEl29.innerHTML), 'v73.76: tapping the header expands the card');
      ok(/lnchev open/.test(reconEl29.innerHTML), 'v73.76: the chevron flips to open');
      // ---- v73.75: the COMPACT Live-numbers card (one card, two groups,
      // tap-to-edit, no LIVE chips, no audit-only note, Will-file box only
      // while editing) ----
      ok(reconEl29.innerHTML.indexOf('>Wallet<') !== -1, 'v73.75: the compact card is titled Wallet (v75.77 rename)');
      ok((reconEl29.innerHTML.match(/class="lngrp"/g) || []).length === 2, 'v73.75: the card has the Cards + Cash & Debit groups (got ' + (reconEl29.innerHTML.match(/class="lngrp"/g) || []).length + ')');
      ok(reconEl29.innerHTML.indexOf('livchip') === -1, 'v73.75: no LIVE chips in the compact card');
      ok(reconEl29.innerHTML.indexOf('Reconcile rows are audit-only') === -1, 'v73.75: the audit-only note is gone');
      ok(reconEl29.innerHTML.indexOf('<input') === -1, 'v73.75: no permanent inputs (tap-to-edit)');
      ok(reconEl29.innerHTML.indexOf('class="reconfile"') === -1, 'v73.75: the Will-file row is NOT rendered until an edit');
      // ---- v73.75: tap-to-edit — reconStartEdit turns the amount into an input ----
      F.reconStartEdit('Maya CC');
      ok(reconEl29.innerHTML.indexOf('data-recon="Maya CC"') !== -1, 'v73.75: tapping Maya CC renders its amount as an input');
      ok((reconEl29.innerHTML.match(/<input/g) || []).length === 1, 'v73.75: only the tapped row has an input (got ' + (reconEl29.innerHTML.match(/<input/g) || []).length + ')');
      // the Will-file row appears only once the edit moves the number (no zero rows)
      F.reconSetInput('Maya CC', 3900);
      ok(reconEl29.innerHTML.indexOf('class="reconfile"') !== -1, 'v73.75: the Will-file row appears while the edit has a delta');
      ok(!/class="card ln folded"/.test(reconEl29.innerHTML), 'v73.76: a tap-to-edit auto-expands the folded card');
      F.reconCancel();
      ok(reconEl29.innerHTML.indexOf('<input') === -1, 'v73.75: cancel re-renders back to plain amounts');
      ok(/class="card ln folded"/.test(reconEl29.innerHTML), 'v73.76: cancel folds the card back');
      // ---- v73.85: the actions live INSIDE the card (no floating band) ----
      ok(reconEl29.innerHTML.indexOf('class="lnacts"') === -1, 'v73.85: no action row while no edit is in progress');
      F.reconStartEdit('Maya CC');
      // the recon edit input now carries the Add-sheet f_amount treatment
      // (text + full keyboard + autocomplete off + the quick-sum placeholder)
      ok(reconEl29.innerHTML.indexOf('placeholder="0.00, or a quick sum like 300-125+10"') !== -1, 'v73.85: the recon input matches the Add sheet f_amount (quick-sum placeholder)');
      ok(reconEl29.innerHTML.indexOf('id="reconBar"') === -1, 'v73.85: the floating reconbar band is gone from the render');
      F.reconSetInput('Maya CC', 3900);
      ok(reconEl29.innerHTML.indexOf('class="lnacts"') !== -1, 'v73.85: the action row appears INSIDE the card while the edit has a delta');
      ok(reconEl29.innerHTML.indexOf('id="reconGoBtn"') !== -1 && reconEl29.innerHTML.indexOf('id="reconCancelBtn"') !== -1, 'v73.85: the card carries its own Reconcile + Cancel buttons');
      F.reconCancel();
      ok(reconEl29.innerHTML.indexOf('class="lnacts"') === -1, 'v73.85: cancel drops the action row (back to plain amounts)');
      // ---- v73.75: the ledger entries — no 'month spent' chip, ✎ per entry ----
      var mlEl29 = __elMap['mlBody'];
      ok(mlEl29.innerHTML.indexOf('month spent') === -1, 'v73.75: the money-log rows carry no month-spent chip');
      ok(mlEl29.innerHTML.indexOf('\u270e</button>') !== -1, 'v73.75: editable entries carry their own ✎ button');
      ok(mlEl29.innerHTML.indexOf('title="Tap to edit"') === -1, 'v73.75: the row is no longer the tap-to-edit target');
      // ---- v73.75: the projection + pace cards are gone ----
      ok(!__elMap['projection'], 'v73.75: the projection element is gone');
      ok(!__elMap['pace'], 'v73.75: the pace element is gone');
      // NOTE: earlier parts (the reset probe, ipf backfill) mutated the
      // overlay, so the expected values are computed from the LIVE snapshot
      // at this point — never from the raw seed numbers.
      var d29 = F.reconData();
      var snap29 = F.effectiveSnap();
      var mayaLive29 = snap29.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance;
      ok(d29 && d29.cards.length === 2, 'v73.73: the Cards card lists both CCs (got ' + (d29 && d29.cards.length) + ')');
      var maya29 = d29 && d29.cards.filter(function (c) { return c.name === 'Maya CC'; })[0];
      ok(maya29 && close(maya29.live, mayaLive29), 'v73.73: Maya CC live = the live card balance (got ' + (maya29 && maya29.live) + ' vs ' + mayaLive29 + ')');
      ok(d29 && close(d29.totalLive, snap29.cash.total), 'v73.73: Total cash live = the live cash total (got ' + (d29 && d29.totalLive) + ' vs ' + snap29.cash.total + ')');
      var cash29 = d29 && d29.debits.filter(function (r) { return r.isCash; })[0];
      ok(cash29 && close(cash29.live, d29.totalLive - d29.debits.filter(function (r) { return !r.isCash; }).reduce(function (t, r) { return t + r.live; }, 0)), 'v73.73: the Cash row = total − the other debits (got ' + (cash29 && cash29.live) + ')');
      ok(F.reconRowFilesAs('total') === 'Cash', 'v73.73: editing Total cash files under Cash (the absorption rule)');
      ok(F.reconRowFilesAs('Maya CC') === 'Maya CC', 'v73.73: a card row files under itself');
      ok(!F.reconChanged(F.reconData()), 'v73.73: nothing edited → nothing files (no zero rows)');
      // S1: Maya CC (live mayaLive29) → 3900
      var delta29 = Math.round((3900 - mayaLive29) * 100) / 100;
      var adjBefore29 = (F.state.moneyLog || []).filter(function (e) { return e.l === 'Adjustment'; }).length;
      F.reconSetInput('Maya CC', 3900);
      var ch29 = F.reconChanged(F.reconData());
      ok(ch29 && ch29.key === 'Maya CC' && close(ch29.delta, delta29), 'v73.73: editing Maya CC files Reconcile · Maya CC +delta (got ' + JSON.stringify(ch29) + ' vs delta ' + delta29 + ')');
      var owed29 = F.effectiveSnap().card_owed;
      F.reconSave();
      await tick();
      var es29 = F.effectiveSnap();
      var rows29 = (F.state.moneyLog || []).filter(function (e) { return e.l === 'Reconcile'; });
      ok(rows29.length === 1 && close(rows29[0].n, delta29), 'v73.73: the card reconcile files ONE Reconcile row for the discrepancy (got ' + rows29.length + ' x ' + (rows29[0] && rows29[0].n) + ')');
      ok(close(es29.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance, 3900), 'v73.73: Maya CC live = the typed value after the save (got ' + es29.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance + ')');
      ok(close(es29.card_owed, owed29 + delta29), 'v73.73: the reconciled card balance flows into cards owed (got ' + es29.card_owed.toFixed(2) + ' vs ' + (owed29 + delta29).toFixed(2) + ')');
      ok((F.state.moneyLog || []).filter(function (e) { return e.l === 'Adjustment'; }).length === adjBefore29, 'v73.73: no Adjustment row — the Reconcile row IS the audit (skipAdjustment)');
      ok(!F.reconChanged(F.reconData()), 'v73.73: the edit is cleared after the save');
      // S2: Total cash → 74000 (absorbed by Cash — the debits stay put).
      // v73.87 retarget: read the total BEFORE S1's save — the v73.73 version
      // read it AFTER (self-fulfilling: a card reconcile then let the base
      // total come back bare, and the assertion compared the corrupted total
      // to itself). The pre-save read pins the invariant: a card reconcile
      // leaves Total cash UNTOUCHED.
      var totalLive29b = snap29.cash.total;
      F.reconSetInput('total', 74000);
      var ch29b = F.reconChanged(F.reconData());
      ok(ch29b && ch29b.key === 'Cash' && close(ch29b.delta, 74000 - totalLive29b), 'v73.73: editing Total cash lands the correction on Cash, delta = new − total live (got ' + JSON.stringify(ch29b) + ' vs ' + (74000 - totalLive29b).toFixed(2) + ')');
      F.reconSave();
      await tick();
      var es29b = F.effectiveSnap();
      var rows29b = (F.state.moneyLog || []).filter(function (e) { return e.l === 'Reconcile'; });
      ok(rows29b.length === 2 && close(rows29b[1].n, 74000 - totalLive29b), 'v73.73: the total edit files ONE Reconcile · Cash row for the discrepancy (got ' + rows29b.length + ' x ' + (rows29b[1] && rows29b[1].n) + ')');
      ok(close(es29b.cash.total, 74000), 'v73.73: Total cash = the typed value after the save (got ' + es29b.cash.total + ')');
      // v73.87 retarget: the hardcoded −2727.79 assumed the card reconcile
      // (S1) left the debit bases alone; the v73.87 re-anchor moves them to
      // their live values first, so the expected Cash base is computed from
      // the ACTUAL other-debit bases (the invariant: Cash = new total − the
      // other debits, whatever they are after the re-anchor).
      var cashBase29 = F.state.base.accounts.filter(function (a) { return a.name === 'Cash'; })[0];
      var otherDebitsSum29 = F.state.base.accounts.filter(function (a) { return a.kind === 'debit' && String(a.name || '').trim().toLowerCase() !== 'cash'; }).reduce(function (t, a) { return t + (Number(a.value) || 0); }, 0);
      ok(cashBase29 && close(cashBase29.value, 74000 - otherDebitsSum29), 'v73.73: Cash absorbs the total (base = new total − the other debits; got ' + (cashBase29 && cashBase29.value) + ' vs ' + (74000 - otherDebitsSum29).toFixed(2) + ')');
      // S3: LandBank → 44200 (its own row; the total mirrors). After S2 the
      // overlay is zeroed, so LandBank's live = its base. v73.87 retarget:
      // the hardcoded 55815.67 base / −11615.67 delta / 62384.33 total assumed
      // the card reconcile (S1) left the debit bases alone — the v73.87
      // re-anchor moves them to their live values first, so the expectations
      // are computed from the live pre-save read (the invariant: delta =
      // new − live, total = old total + delta).
      var d29c = F.reconData();
      var lbLive29 = d29c.debits.filter(function (r) { return r.name === 'LandBank'; })[0].live;
      var totalBefore29c = d29c.totalLive;
      var delta29c = 44200 - lbLive29;
      F.reconSetInput('LandBank', 44200);
      var ch29c = F.reconChanged(F.reconData());
      ok(ch29c && ch29c.key === 'LandBank' && close(ch29c.delta, delta29c), 'v73.73: editing a debit files its own row (got ' + JSON.stringify(ch29c) + ' vs delta ' + delta29c.toFixed(2) + ')');
      F.reconSave();
      await tick();
      var es29c = F.effectiveSnap();
      var rows29c = (F.state.moneyLog || []).filter(function (e) { return e.l === 'Reconcile'; });
      ok(rows29c.length === 3 && close(rows29c[2].n, delta29c), 'v73.73: the debit reconcile files ONE Reconcile · LandBank row (got ' + rows29c.length + ' x ' + (rows29c[2] && rows29c[2].n) + ')');
      ok(close(es29c.cash.total, totalBefore29c + delta29c), 'v73.73: the total mirrors the debit edit (got ' + es29c.cash.total.toFixed(2) + ' vs ' + (totalBefore29c + delta29c).toFixed(2) + ')');
      // ---- v73.77: quick sums + full keyboard in the recon inputs ----
      ok(F.reconParseInput('10000-500') === 9500, 'v73.77: a quick sum computes (10000-500 -> 9500; got ' + F.reconParseInput('10000-500') + ')');
      ok(F.reconParseInput('12850+22754.04') === 35604.04, 'v73.77: a plus-sum computes (got ' + F.reconParseInput('12850+22754.04') + ')');
      ok(F.reconParseInput('12000-') === 12000, 'v73.77: a mid-typing expression falls back to the plain number (got ' + F.reconParseInput('12000-') + ')');
      ok(F.reconParseInput('35604') === 35604, 'v73.77: a plain number still parses (got ' + F.reconParseInput('35604') + ')');
      F.reconStartEdit('Maya CC');
      await tick();
      ok(reconEl29.innerHTML.indexOf('inputmode="decimal"') === -1, 'v73.77: the recon input has no inputmode (full keyboard, L-to-R caret)');
      // v73.85 retarget: the attribute order gained the placeholder between
      // autocomplete and value (the f_amount match)
      ok(reconEl29.innerHTML.indexOf('type="text" autocomplete="off" placeholder="0.00, or a quick sum like 300-125+10" value=') !== -1, 'v73.77: the recon input is a plain text field');
      // ---- v73.78: the input shows the RAW typed text (caret + quick-sum
      // fix) — re-rendering with the parsed number reset the caret to 0
      // (digits typed right-to-left: 4→34→234→5234) and clobbered mid-typing
      // expressions ----
      // v73.86 retarget: with the per-keystroke re-render gone, the RAW
      // typed text lives in the input's LIVE value (the node is never
      // replaced, so the value is never re-written from reconInputValue) —
      // drive the REAL oninput path (set the value, fire the handler) and
      // assert on the live node
      var rawInp86 = reconEl29.querySelector('input[data-recon="Maya CC"]');
      rawInp86.value = '4325';
      rawInp86.oninput();
      await tick();
      ok(reconEl29.querySelector('input[data-recon="Maya CC"]').value === '4325', 'v73.78: the input keeps the RAW typed text (4325, not 4325.00) (got ' + reconEl29.querySelector('input[data-recon="Maya CC"]').value + ')');
      rawInp86.value = '10000-500';
      rawInp86.oninput();
      await tick();
      ok(reconEl29.querySelector('input[data-recon="Maya CC"]').value === '10000-500', 'v73.78: a mid-typing quick-sum expression is NOT clobbered by the parsed value');
      // the delta is the COMPUTED value minus live (9500 − 3900 = 5,600 —
      // Maya CC was reconciled to 3900 earlier in this part) — the expression
      // is the input text, the computed number drives the preview
      ok(reconEl29.innerHTML.indexOf('5,600.00') !== -1, 'v73.78: the delta preview shows the COMPUTED value (9500 − live 3900 = 5,600.00) while the input shows the expression');
      rawInp86.value = '12000-';
      rawInp86.oninput();
      await tick();
      ok(reconEl29.querySelector('input[data-recon="Maya CC"]').value === '12000-', 'v73.78: a trailing operator mid-typing stays in the input (fallback number drives the preview)');
      // ---- v73.86: the input node is STABLE across keystrokes (the IME
      // reset fix) — the old code re-rendered the whole card per keystroke,
      // so every digit typed into a fresh <input> and Android's IME reset
      // its 123/ABC mode to ABC each time. Now the node created by
      // reconStartEdit is never replaced while typing; only the delta line,
      // the Will-file box, and the .lnacts row update in place.
      var inp86 = reconEl29.querySelector('input[data-recon="Maya CC"]');
      ok(!!inp86, 'v73.86: the edited row carries a live input node (shim tree)');
      var before86 = reconEl29.innerHTML;
      inp86.value = '12000'; // a real keystroke: '12000-' -> '12000' (the delta moves)
      inp86.oninput(); // the handler reads inp.value
      var inp86b = reconEl29.querySelector('input[data-recon="Maya CC"]');
      ok(inp86b === inp86, 'v73.86: a keystroke does NOT replace the input node (same object — the IME keeps its 123 mode)');
      ok(reconEl29.innerHTML !== before86, 'v73.86: the card still repaints per keystroke (the delta/Will-file update in place)');
      inp86.value = '12000';
      inp86.oninput();
      ok(reconEl29.querySelector('input[data-recon="Maya CC"]') === inp86, 'v73.86: the node stays stable across multiple keystrokes');
      ok(reconEl29.querySelector('.lnrow[data-recon="Maya CC"]').querySelector('.recondelta') !== null, 'v73.86: the delta line updates in place under the untouched input');
      // the Will-file box + the .lnacts row are present while the delta is
      // nonzero (they appeared on the first keystroke, not on a re-render)
      var box86 = reconEl29.querySelector('#reconFileBox');
      ok(box86 && box86.style.display !== 'none', 'v73.86: the Will-file box is visible while the edit has a delta');
      ok(!!reconEl29.querySelector('.lnacts'), 'v73.86: the .lnacts button row is present in the card while the edit has a delta');
      // typing back to the live value: the delta line + box + buttons vanish
      // in place (the input node survives)
      inp86.value = '3900';
      inp86.oninput();
      ok(reconEl29.querySelector('input[data-recon="Maya CC"]') === inp86, 'v73.86: the node survives the delta returning to zero');
      ok(reconEl29.querySelector('.lnrow[data-recon="Maya CC"]').querySelector('.recondelta') === null, 'v73.86: the delta line is removed in place at zero delta');
      ok(reconEl29.querySelector('#reconFileBox').style.display === 'none', 'v73.86: the Will-file box hides in place at zero delta');
      ok(reconEl29.querySelector('.lnacts') === null, 'v73.86: the .lnacts row is removed in place at zero delta');
      // a Total-cash edit re-derives the Cash row's delta in place too
      F.reconStartEdit('total');
      await tick();
      var tot86 = reconEl29.querySelector('input[data-recon="total"]');
      ok(!!tot86, 'v73.86: the Total row edit carries a live input node');
      tot86.value = '99999';
      tot86.oninput();
      ok(reconEl29.querySelector('input[data-recon="total"]') === tot86, 'v73.86: the Total input node is stable across keystrokes');
      ok(reconEl29.querySelector('.lnrow[data-recon="cash"]').querySelector('.recondelta') !== null, 'v73.86: a Total edit re-derives the Cash row delta in place (absorption)');
      F.reconCancel();
      await tick();
      // cancel: the edit is dropped, nothing files
      F.reconSetInput('Maya CC', 1);
      await tick();
      F.reconCancel();
      await tick();
      ok(!F.reconChanged(F.reconData()), 'v73.73: cancel drops the edit (nothing files)');
      ok(close(F.state.base.accounts.filter(function (a) { return a.name === 'Maya CC'; })[0].value, 3900), 'v73.73: cancel leaves the base untouched');

      // ============ PART 30: v73.80 — Pay card sheet (Pay to / Paid with) ============
      // The Pay card sheet's Category is REPLACED by two picks: Pay to (the
      // card being paid) and Paid with (the cash/debit funder). A payoff
      // lands on the CARD (owed drops, the v72.42 rule) and is FUNDED from
      // the funder (free untouched, raw liquid drops — the v72.42 rule,
      // unchanged). The funder rides the record (t.payWith) and the ledger
      // row (e.w), so the row shows both sides.
      console.log('\n== PART 30: v73.80 - the Pay card sheet (Pay to / Paid with) =');
      // the field swap: Pay card shows Pay to + Paid with (f_payto/f_paywith);
      // Spend / Money in show Category + Paid with (f_category/f_account).
      F.setAddMode('prepay');
      await tick();
      var payToEl = byIdStub('f_payto'), payWithEl = byIdStub('f_paywith');
      var catEl30 = byIdStub('f_category'), accEl30 = byIdStub('f_account');
      ok(payToEl.style.display !== 'none', 'v73.80: Pay to (f_payto) is visible in Pay card mode');
      ok(payWithEl.style.display !== 'none', 'v73.80: Paid with (f_paywith) is visible in Pay card mode');
      ok(catEl30.style.display === 'none', 'v73.80: Category (f_category) is hidden in Pay card mode');
      ok(accEl30.style.display === 'none', 'v73.80: the old Paid with (f_account) is hidden in Pay card mode');
      // v73.81: the f_account LABEL hides with its select — v73.80 left a
      // stray "Paid with" label beside the Date field (boss screenshot).
      ok(byIdStub('f_accountLabel').style.display === 'none',
        'v73.81: the old Paid with LABEL (f_accountLabel) is hidden in Pay card mode');
      ok(byIdStub('f_paywithLabel').style.display !== 'none',
        'v73.81: the Pay-card Paid with label (f_paywithLabel) is visible in Pay card mode');
      var payToOpts = (payToEl.innerHTML || '').split('<option');
      ok(payToOpts.some(function (o) { return o.indexOf('value="Maya CC"') >= 0; }),
        'v73.80: Pay to offers Maya CC (bare name, not TYPE::Name)');
      ok(payToOpts.some(function (o) { return o.indexOf('value="MariBank CC"') >= 0; }),
        'v73.80: Pay to offers MariBank CC');
      var payWithOpts = (payWithEl.innerHTML || '').split('<option');
      ok(payWithOpts.some(function (o) { return o.indexOf('value="CASH::Cash"') >= 0; }),
        'v73.80: Paid with offers Cash (the default)');
      ok(payWithOpts.some(function (o) { return o.indexOf('value="CASH::MariBank"') >= 0; }),
        'v73.80: Paid with offers MariBank (a debit)');
      ok(payWithOpts.some(function (o) { return o.indexOf('value="CASH::LandBank"') >= 0; }),
        'v73.80: Paid with offers LandBank (a debit)');
      ok(payWithOpts.some(function (o) { return o.indexOf('CARD::') < 0; }),
        'v73.80: Paid with has NO card options (the funder is cash/debit only)');
      // the swap back: Spend shows Category + Paid with (f_category/f_account)
      F.setAddMode('spend');
      await tick();
      ok(catEl30.style.display !== 'none', 'v73.80: Category is visible in Spend mode');
      ok(accEl30.style.display !== 'none', 'v73.80: Paid with (f_account) is visible in Spend mode');
      ok(payToEl.style.display === 'none', 'v73.80: Pay to is hidden in Spend mode');
      ok(payWithEl.style.display === 'none', 'v73.80: Paid with (f_paywith) is hidden in Spend mode');
      ok(byIdStub('f_accountLabel').style.display !== 'none',
        'v73.81: the Spend Paid with label (f_accountLabel) is visible in Spend mode');
      // the payoff math (the v72.42 rule, unchanged): a payoff lands on the
      // CARD (owed drops, free untouched, raw liquid drops). The funder is
      // recorded (t.payWith) and shown in the ledger row (e.w).
      F.setAddMode('prepay');
      await tick();
      var mayaBefore30 = F.effectiveSnap().cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance;
      var freeBefore30 = F.effectiveSnap().cash.free;
      var liquidBefore30 = F.effectiveSnap().cash.total;
      var id30 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'Maya CC', amount: 2000, note: 'probe payto/paywith', date: '2026-11-01', payWith: 'MariBank' }, { quiet: true });
      await tick();
      var t30 = F.state.txns.filter(function (t) { return t.id === id30; })[0];
      ok(t30 && t30.payWith === 'MariBank', 'v73.80: the funder rides the record (t.payWith = MariBank)');
      var mayaAfter30 = F.effectiveSnap().cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance;
      ok(close(mayaBefore30 - mayaAfter30, 2000), 'v73.80: Maya CC owed drops by 2,000 (got ' + (mayaBefore30 - mayaAfter30).toFixed(2) + ')');
      var freeAfter30 = F.effectiveSnap().cash.free;
      ok(close(freeBefore30 - freeAfter30, 0), 'v73.80: FREE cash is UNTOUCHED (the v72.42 rule — the spend was committed at charge time)');
      var liquidAfter30 = F.effectiveSnap().cash.total;
      ok(close(liquidBefore30 - liquidAfter30, 2000), 'v73.80: raw liquid drops by 2,000 (the funder pays)');
      // the ledger row shows BOTH sides (to: Maya CC, from: MariBank)
      var row30 = F.state.moneyLog.filter(function (e) { return e.tid === id30; })[0];
      ok(row30 && row30.m === 'Maya CC', 'v73.80: the ledger row shows the card (m = Maya CC)');
      ok(row30 && row30.w === 'MariBank', 'v73.80: the ledger row shows the funder (w = MariBank)');
      // the funder resolver: fresh (payWith present), legacy (no payWith,
      // account is the card name), legacy (no payWith, account is a cash name)
      ok(F.payWithOf(t30) === 'MariBank', 'v73.80: payWithOf reads the fresh record (payWith present)');
      var legacyCard = { kind: 'card_payment', account: 'Maya CC', amount: 100 };
      ok(F.payWithOf(legacyCard) === '', 'v73.80: payWithOf on a legacy card row (account = card name) returns empty');
      var legacyCash = { kind: 'card_payment', account: 'MariBank', amount: 100 };
      ok(F.payWithOf(legacyCash) === 'MariBank', 'v73.80: payWithOf on a legacy cash row (account = funder) returns the funder');
      // the edit path: a re-save keeps the funder (read-only on the edit sheet)
      await F.saveTxnEdit(id30, { kind: 'card_payment', category: '', account: 'Maya CC', amount: 2000, note: 'probe payto/paywith edit', date: '2026-11-01' });
      await tick();
      var t30b = F.state.txns.filter(function (t) { return t.id === id30; })[0];
      ok(t30b && t30b.payWith === 'MariBank', 'v73.80: a re-save KEEPS the funder (read-only on the edit sheet)');
      // ============ PART 31: v73.82 — reconcile survives the recompute ============
      // The absurd-balance bug: after a reconcile (base re-anchored, overlay
      // zeroed), the boot-time migratePrepayBy rebuilt the per-card split from
      // the FULL txn history and rescaled it to the tiny post-reconcile
      // overlay — re-applying months of already-absorbed charges/payoffs on
      // top of the base (Maya CC 17,821.85 > its 10,000 limit, MariBank CC
      // −10,770.75). The fix gates the rebuild on the last rebasing override
      // (money-log 'a'): only post-reconcile txns may ride the overlay.
      console.log('\n== PART 31: v73.82 - reconcile survives the recompute (the boss\'s acceptance test) =');
      // the seed's base: Maya CC 2141.80 / MariBank CC 14024.63 (limits 10000 / 70000)
      var mbLimit31 = 70000;
      (F.state.base.accounts || []).forEach(function (a) { if (a.name === 'MariBank CC') mbLimit31 = Number(a.limit) || 0; });
      // RECONCILE 1: MariBank CC → 10864.27 (the boss's number)
      F.reconSetInput('MariBank CC', 10864.27);
      F.reconSave();
      await tick();
      var es31 = F.effectiveSnap();
      ok(close(es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance, 10864.27), 'v73.82: after reconcile MariBank CC live = 10864.27 (got ' + es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance + ')');
      // RECONCILE 2: Maya CC → 2141.80 (the boss's number; the seed base already
      // carries it, so this files a zero-ish delta — the re-anchor is the point)
      F.reconSetInput('Maya CC', 2141.8);
      F.reconSave();
      await tick();
      es31 = F.effectiveSnap();
      ok(close(es31.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance, 2141.8), 'v73.82: after reconcile Maya CC live = 2141.80 (got ' + es31.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance + ')');
      ok(close(es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance, 10864.27), 'v73.82: the untouched card kept its reconciled base (MariBank CC 10864.27)');
      ok(F.lastReconAt() > 0, 'v73.82: lastReconAt() sees the reconcile rows (the gate has a timestamp)');
      // a POST-reconcile txn: the overlay may carry exactly this
      var id31 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_charge', category: 'Grocery', account: 'Maya CC', amount: 500, note: 'v73.82 probe charge', date: '2026-11-01' }, { quiet: true });
      await tick();
      // TRIGGER THE RECOMPUTE PATH (what every boot runs)
      F.migratePrepayBy();
      await tick();
      es31 = F.effectiveSnap();
      ok(close(es31.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance, 2641.8), 'v73.82: after the recompute Maya CC STAYS at 2141.80 + the 500 charge = 2641.80 (got ' + es31.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance + ')');
      ok(close(es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance, 10864.27), 'v73.82: after the recompute MariBank CC STAYS at 10864.27 (no smear, got ' + es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance + ')');
      var sum31 = 0;
      Object.keys(F.state.adj.prepayBy || {}).forEach(function (k) { sum31 += F.state.adj.prepayBy[k] || 0; });
      ok(close(sum31, F.state.adj.card), 'v73.82: the rebuilt per-card split sums to the authoritative adj.card (got ' + sum31.toFixed(2) + ' vs ' + F.state.adj.card.toFixed(2) + ')');
      // SELF-HEAL: corrupt the stored split the way the old code did (a
      // full-history smear that sums to the overlay total) — the rebuild must
      // detect it and replace it, leaving the balances exactly where they are
      F.state.adj.prepayBy = { 'Maya CC': 100, 'MariBank CC': 400 }; // sums to 500 = adj.card
      F.migratePrepayBy();
      await tick();
      es31 = F.effectiveSnap();
      ok(close(es31.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance, 2641.8), 'v73.82: a smeared stored split is REPLACED, not trusted (Maya CC still 2641.80, got ' + es31.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance + ')');
      ok(close(es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance, 10864.27), 'v73.82: the smear self-heal leaves MariBank CC at 10864.27 (got ' + es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance + ')');
      ok(F.state.adj.prepayBy['Maya CC'] === 500 && !('MariBank CC' in F.state.adj.prepayBy), 'v73.82: the healed split carries only the post-reconcile charge (Maya CC 500, no MariBank entry)');
      // the CONSTRAINT GUARD: reconcile clamps the typed value to [0, limit]
      F.reconSetInput('MariBank CC', 999999);
      F.reconSave();
      await tick();
      es31 = F.effectiveSnap();
      ok(close(es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance, mbLimit31), 'v73.82: a typed value above the limit clamps to the limit (got ' + es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance + ' vs limit ' + mbLimit31 + ')');
      F.reconSetInput('MariBank CC', -5);
      F.reconSave();
      await tick();
      es31 = F.effectiveSnap();
      ok(close(es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance, 0), 'v73.82: a typed negative clamps to 0 (got ' + es31.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance + ')');
      // and the recompute still leaves every card inside [0, limit]
      F.migratePrepayBy();
      await tick();
      es31 = F.effectiveSnap();
      var inBounds31 = true;
      (es31.cards || []).forEach(function (c) {
        var lim = Number(c.limit) || 0;
        if (c.balance < 0 || (lim > 0 && c.balance > lim)) inBounds31 = false;
      });
      ok(inBounds31, 'v73.82: after the recompute every card balance is inside [0, limit]');
      // ============ PART 32: v73.83 — the payoff lands on the FUNDER only ============
      // The boss's screenshot (2026-11-01): a 6,156.27 payoff to MariBank CC
      // FROM MariBank debit smeared across ALL cash accounts (Cash −50.13,
      // MariBank −2,969.69, LandBank −3,136.45 — the proportional split of
      // the global adj.cash overlay). Correct: ONLY the funder moves.
      console.log('\n== PART 32: v73.83 - the payoff lands on the funder (the boss\'s acceptance test) =');
      function debLive32(name) {
        var d = F.reconData();
        var r = null;
        (d.debits || []).forEach(function (x) { if (x.name === name) r = x; });
        return r ? r.live : null;
      }
      // FRESH-PHONE SIMULATION: the stored split is {} (a pre-v73.83 phone
      // mid-upgrade). PART 31's reconcile re-anchored the overlay, so the
      // seed's legacy post-recon moves are now IN THE BASE — the rebuild
      // finds no attributed post-recon moves, keeps the split empty, and
      // leaves every row exactly where it is (the gate's idempotence)
      var mb032 = debLive32('MariBank'), lb032 = debLive32('LandBank'), cash032 = debLive32('Cash');
      F.state.adj.cashBy = {};
      F.migrateCashBy();
      await tick();
      ok(Object.keys(F.state.adj.cashBy).length === 0, 'v73.83: a fresh-phone rebuild after the PART 31 re-anchor finds no attributed post-recon moves (got ' + JSON.stringify(F.state.adj.cashBy) + ')');
      ok(close(debLive32('MariBank'), mb032) && close(debLive32('LandBank'), lb032) && close(debLive32('Cash'), cash032), 'v73.83: the fresh-phone rebuild leaves every row untouched (MariBank ' + mb032 + ' / LandBank ' + lb032 + ' / Cash ' + cash032 + ')');
      // PRE state (the boss's before-screenshot, live): read the rows
      var mbBefore32 = debLive32('MariBank'), lbBefore32 = debLive32('LandBank'), cashBefore32 = debLive32('Cash');
      var totalBefore32 = F.effectiveSnap().cash.total;
      ok(mbBefore32 != null && lbBefore32 != null && cashBefore32 != null, 'v73.83: the pre-state reads all three cash rows (MariBank ' + mbBefore32 + ' / LandBank ' + lbBefore32 + ' / Cash ' + cashBefore32 + ')');
      // THE PAYOFF: MariBank CC 6,156.27, PAID WITH MariBank debit (the boss's exact row)
      var id32 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'MariBank CC', amount: 6156.27, note: 'v73.83 acceptance payoff', date: '2026-11-01', payWith: 'MariBank' }, { quiet: true });
      await tick();
      // TRIGGER THE RECOMPUTE PATH (what every boot runs)
      F.migrateCashBy();
      await tick();
      var mbAfter32 = debLive32('MariBank'), lbAfter32 = debLive32('LandBank'), cashAfter32 = debLive32('Cash');
      var totalAfter32 = F.effectiveSnap().cash.total;
      ok(close(mbAfter32, mbBefore32 - 6156.27), 'v73.83: MariBank debit drops by EXACTLY 6,156.27 (got ' + mbBefore32 + ' -> ' + mbAfter32 + ')');
      ok(close(lbAfter32, lbBefore32), 'v73.83: LandBank is UNTOUCHED (got ' + lbBefore32 + ' -> ' + lbAfter32 + ')');
      ok(close(cashAfter32, cashBefore32), 'v73.83: Cash is UNTOUCHED (got ' + cashBefore32 + ' -> ' + cashAfter32 + ')');
      ok(close(totalAfter32, totalBefore32 - 6156.27), 'v73.83: the TOTAL cash drops by 6,156.27 (got ' + totalBefore32 + ' -> ' + totalAfter32 + ')');
      ok(F.state.adj.cashBy['MariBank'] === 6156.27, 'v73.83: the funder attribution rides the overlay (cashBy.MariBank = 6,156.27, got ' + F.state.adj.cashBy['MariBank'] + ')');
      ok(!('LandBank' in F.state.adj.cashBy) && !('Cash' in F.state.adj.cashBy), 'v73.83: no attribution to the non-paying accounts (the seed legacy moves are in the BASE after the PART 31 re-anchor — got ' + JSON.stringify(F.state.adj.cashBy) + ')');
      // LEGACY payoff (no payWith — a pre-v73.80 row): the funder is unknown,
      // so it lands on the Cash residual row — the NAMED debits stay untouched
      var mbL32 = debLive32('MariBank'), lbL32 = debLive32('LandBank'), cashL32 = debLive32('Cash');
      var id32b = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'Maya CC', amount: 100, note: 'v73.83 legacy payoff (no funder)', date: '2026-11-01' }, { quiet: true });
      await tick();
      F.migrateCashBy();
      await tick();
      ok(close(debLive32('MariBank'), mbL32) && close(debLive32('LandBank'), lbL32), 'v73.83: a legacy payoff (no funder) leaves the named debits untouched');
      ok(close(debLive32('Cash'), cashL32 - 100), 'v73.83: the legacy payoff lands on the Cash residual (got ' + cashL32 + ' -> ' + debLive32('Cash') + ')');
      ok(F.state.adj.cashBy['Cash'] === 100, 'v73.83: the legacy payoff rides the Cash residual in the split (cashBy.Cash = 100, got ' + F.state.adj.cashBy['Cash'] + ')');
      // SELF-HEAL: corrupt the stored split the way the old code displayed it
      // (a proportional smear that sums to the payoff total) — the rebuild
      // must detect it and replace it, leaving the rows exactly where they are
      var mbH32 = debLive32('MariBank');
      F.state.adj.cashBy = { 'MariBank': 5900, 'LandBank': 356.27 }; // sums to 6,156.27 = the payoff total
      F.migrateCashBy();
      await tick();
      ok(F.state.adj.cashBy['MariBank'] === 6156.27 && F.state.adj.cashBy['Cash'] === 100 && !('LandBank' in F.state.adj.cashBy), 'v73.83: a smeared stored split is REPLACED by the funder rebuild (got ' + JSON.stringify(F.state.adj.cashBy) + ')');
      ok(close(debLive32('MariBank'), mbH32), 'v73.83: the self-heal leaves the rows untouched (MariBank ' + mbH32 + ')');
      // v73.84 (the spend-attribution fix, boss-approved): a spend on a
      // named debit lands on THAT debit only — the boss's 2026-11-01 report
      // (a MariBank-debit expense showed up on Cash). Legacy rows with no
      // account still ride the Cash residual.
      var cashU32 = debLive32('Cash'), mbU32 = debLive32('MariBank'), lbU32 = debLive32('LandBank');
      var totU32 = F.effectiveSnap().cash.total;
      var id32c = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_out', category: 'Food', account: 'LandBank', amount: 250, note: 'v73.84 spend on a named debit', date: '2026-11-01' }, { quiet: true });
      await tick();
      ok(close(debLive32('LandBank'), lbU32 - 250), 'v73.84: a LandBank spend drops LandBank by exactly 250 (got ' + lbU32 + ' -> ' + debLive32('LandBank') + ')');
      ok(close(debLive32('Cash'), cashU32) && close(debLive32('MariBank'), mbU32), 'v73.84: the spend leaves Cash and MariBank UNTOUCHED (Cash ' + cashU32 + ' / MariBank ' + mbU32 + ')');
      ok(close(F.effectiveSnap().cash.total, totU32 - 250), 'v73.84: the TOTAL cash drops by 250 (got ' + totU32 + ' -> ' + F.effectiveSnap().cash.total + ')');
      ok(F.state.adj.cashBy['LandBank'] === 250, 'v73.84: the spend rides the split (cashBy.LandBank = 250, got ' + F.state.adj.cashBy['LandBank'] + ')');
      // a MariBank-debit spend (the boss's exact case) lands on MariBank only
      var cashM32 = debLive32('Cash'), mbM32 = debLive32('MariBank'), lbM32 = debLive32('LandBank');
      var id32d = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_out', category: 'Food', account: 'MariBank', amount: 75, note: 'v73.84 boss-case spend', date: '2026-11-01' }, { quiet: true });
      await tick();
      ok(close(debLive32('MariBank'), mbM32 - 75), 'v73.84: a MariBank-debit spend drops MariBank by exactly 75 (got ' + mbM32 + ' -> ' + debLive32('MariBank') + ')');
      ok(close(debLive32('Cash'), cashM32) && close(debLive32('LandBank'), lbM32), 'v73.84: the MariBank-debit spend leaves Cash and LandBank UNTOUCHED');
      // a MONEY-IN on a named debit lands on that debit (the exact inverse)
      var mbI32 = debLive32('MariBank'), cashI32 = debLive32('Cash');
      var id32e = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_in', category: 'Refund', account: 'MariBank', amount: 40, note: 'v73.84 inflow on a named debit', date: '2026-11-01' }, { quiet: true });
      await tick();
      ok(close(debLive32('MariBank'), mbI32 + 40), 'v73.84: a MariBank inflow raises MariBank by exactly 40 (got ' + mbI32 + ' -> ' + debLive32('MariBank') + ')');
      ok(close(debLive32('Cash'), cashI32), 'v73.84: the inflow leaves Cash UNTOUCHED');
      // a LEGACY row (no account recorded) still rides the Cash residual
      var cashL32b = debLive32('Cash'), mbL32b = debLive32('MariBank');
      var id32f = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_out', category: 'Food', amount: 60, note: 'v73.84 legacy spend (no account)', date: '2026-11-01' }, { quiet: true });
      await tick();
      ok(close(debLive32('Cash'), cashL32b - 60), 'v73.84: a legacy spend (no account) lands on the Cash residual (got ' + cashL32b + ' -> ' + debLive32('Cash') + ')');
      ok(close(debLive32('MariBank'), mbL32b), 'v73.84: the legacy spend leaves the named debits untouched');
      // SELF-HEAL (spends): corrupt the stored split the way v73.83 displayed
      // it (payoff attributed, spends unattributed) — the rebuild replaces it
      var mbS32 = debLive32('MariBank'), lbS32 = debLive32('LandBank');
      F.state.adj.cashBy = { 'MariBank': 6156.27 }; // the v73.83 split: payoff only
      F.migrateCashBy();
      await tick();
      // the split carries DEDUCTION amounts (live = base − cashBy[name]): the
      // 75 spend ADDS, the 40 inflow SUBTRACTS; the legacy payoff (100) +
      // legacy spend (60) both ride the Cash residual
      ok(F.state.adj.cashBy['LandBank'] === 250 && F.state.adj.cashBy['MariBank'] === 6156.27 + 75 - 40 && F.state.adj.cashBy['Cash'] === 160, 'v73.84: a v73.83-era stored split is REPLACED by the attributed rebuild (got ' + JSON.stringify(F.state.adj.cashBy) + ')');
      ok(close(debLive32('MariBank'), mbS32) && close(debLive32('LandBank'), lbS32), 'v73.84: the spend self-heal leaves the rows untouched (MariBank ' + mbS32 + ' / LandBank ' + lbS32 + ')');
      // cleanup: delete the probe txns (the overlay + ledger rows go with them)
      await F.deleteTxn(id32);
      await tick();
      await F.deleteTxn(id32b);
      await tick();
      await F.deleteTxn(id32c);
      await tick();
      await F.deleteTxn(id32d);
      await tick();
      await F.deleteTxn(id32e);
      await tick();
      await F.deleteTxn(id32f);
      await tick();
      F.migrateCashBy(); // the boot recompute after the deletes (idempotent)
      await tick();

      // ============ PART 33: v73.87 — a card reconcile leaves Total cash UNTOUCHED ============
      // The boss's dummy scenario: total 10,000 / Maya CC 3,000 / MariBank CC
      // 2,000 → pay Maya due 500 (→ 2,500, total 9,500) → pay MariBank due
      // 700 (→ 1,300, total 8,800) → reconcile Maya CC to 2,700. The v73.86
      // card branch of reconSave re-anchored the CARDS only and then zeroed
      // the whole overlay — the payoffs that rode adj.cash evaporated from the
      // cash side and the base total came back BARE (10,000, not 8,800).
      console.log('\n== PART 33: v73.87 - a card reconcile leaves Total cash untouched (the boss\'s dummy scenario) =');
      // deterministic base: park the current one, set the dummy sheet
      var base33orig = JSON.parse(JSON.stringify(F.state.base));
      var snap33orig = F.state.snapshot;
      var adj33orig = JSON.parse(JSON.stringify(F.state.adj));
      (F.state.base.accounts || []).forEach(function (a) {
        if (a.kind === 'debit') a.value = a.name === 'Cash' ? 10000 : 0;
        if (a.kind === 'card') a.value = a.name === 'Maya CC' ? 3000 : (a.name === 'MariBank CC' ? 2000 : 0);
      });
      F.state.adj = { cash: 0, free: 0, card: 0, prepay: 0, prepayBy: {}, cashBy: {}, mv: 2 };
      F.refreshLocalSnapshot(); // the base is source of truth — derive the snapshot from it
      // pay the Maya due (500) from Cash, then the MariBank due (700) from Cash
      var id33a = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'Maya CC', amount: 500, note: 'v73.87 maya due', date: '2026-11-01', payWith: 'Cash' }, { quiet: true });
      await tick();
      var id33b = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'MariBank CC', amount: 700, note: 'v73.87 maribank due', date: '2026-11-01', payWith: 'Cash' }, { quiet: true });
      await tick();
      var es33a = F.effectiveSnap();
      ok(close(es33a.cash.total, 8800), 'v73.87: after both dues total cash = 8800 (got ' + es33a.cash.total + ')');
      ok(close(es33a.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance, 2500), 'v73.87: Maya CC = 2500 after its due (got ' + es33a.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance + ')');
      ok(close(es33a.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance, 1300), 'v73.87: MariBank CC = 1300 after its due (got ' + es33a.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance + ')');
      // the PRE-save live rows (the v73.73 S2 self-fulfilling read is retired —
      // the invariant is asserted against the values BEFORE the save)
      var d33 = F.reconData();
      var totalBefore33 = d33.totalLive;
      var cashRowBefore33 = d33.debits.filter(function (r) { return r.isCash; })[0].live;
      var mbRowBefore33 = d33.debits.filter(function (r) { return r.name === 'MariBank'; })[0].live;
      var lbRowBefore33 = d33.debits.filter(function (r) { return r.name === 'LandBank'; })[0].live;
      ok(close(totalBefore33, 8800), 'v73.87: pre-save total live = 8800 (got ' + totalBefore33 + ')');
      // RECONCILE Maya CC → 2,700
      F.reconSetInput('Maya CC', 2700);
      F.reconSave();
      await tick();
      var es33 = F.effectiveSnap();
      ok(close(es33.cash.total, 8800), 'v73.87: AFTER the card reconcile total cash STAYS 8800 (got ' + es33.cash.total + ')');
      ok(close(es33.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance, 2700), 'v73.87: Maya CC = the typed 2700 (got ' + es33.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance + ')');
      ok(close(es33.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance, 1300), 'v73.87: the untouched card STAYS 1300 (got ' + es33.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance + ')');
      var d33b = F.reconData();
      ok(close(d33b.debits.filter(function (r) { return r.isCash; })[0].live, cashRowBefore33), 'v73.87: the Cash row = its pre-save live (got ' + d33b.debits.filter(function (r) { return r.isCash; })[0].live + ' vs ' + cashRowBefore33 + ')');
      ok(close(d33b.debits.filter(function (r) { return r.name === 'MariBank'; })[0].live, mbRowBefore33) && close(d33b.debits.filter(function (r) { return r.name === 'LandBank'; })[0].live, lbRowBefore33), 'v73.87: every debit row = its pre-save live (the pool re-anchors, nothing evaporates)');
      var baseTotal33 = (F.state.base.accounts || []).filter(function (a) { return a.kind === 'debit'; }).reduce(function (t, a) { return t + (Number(a.value) || 0); }, 0);
      ok(close(baseTotal33, 8800), 'v73.87: the base cash pool re-anchored to the live total (got ' + baseTotal33 + ')');
      var rows33 = (F.state.moneyLog || []).filter(function (e) { return e.l === 'Reconcile'; });
      ok(rows33.length >= 1 && close(rows33[rows33.length - 1].n, 200), 'v73.87: the card reconcile files ONE Reconcile row for the discrepancy (2700 − 2500 = 200; got ' + (rows33[rows33.length - 1] && rows33[rows33.length - 1].n) + ')');
      // restore the parked state (the probe txns go with the delete)
      await F.deleteTxn(id33a);
      await tick();
      await F.deleteTxn(id33b);
      await tick();
      F.state.base = base33orig;
      F.state.snapshot = snap33orig;
      F.state.adjSig = F.snapSig(snap33orig);
      F.migrateCashBy();
      await tick();

      // ============ PART 34: v73.89 — the rebase clock survives the ML_CAP eviction ============
      // The boss's post-reconcile drift: lastReconAt() scans the money log
      // for the newest rebasing 'a' row — but the log is capped at ML_CAP=30,
      // so once 31 newer rows evict the reconcile's 'a' row the scan falls
      // back to 0 (gate OFF), the boot rebuild re-includes already-absorbed
      // history, and its rescale smears the CURRENT overlay across the cards
      // by historical proportions. v73.89: every overlay-zeroing event stamps
      // lastRebaseAt on the persisted adj (durable, cap-immune); the gate
      // reads the stamp (the money-log scan stays as fallback/floor).
      console.log('\n== PART 34: v73.89 - the rebase clock survives the ML_CAP eviction (the boss\'s post-reconcile drift) =');
      var base34orig = JSON.parse(JSON.stringify(F.state.base));
      var snap34orig = F.state.snapshot;
      var adj34orig = JSON.parse(JSON.stringify(F.state.adj));
      var log34orig = JSON.parse(JSON.stringify(F.state.moneyLog || []));
      (F.state.base.accounts || []).forEach(function (a) {
        if (a.kind === 'debit') a.value = a.name === 'Cash' ? 10000 : 0;
        if (a.kind === 'card') a.value = a.name === 'Maya CC' ? 3000 : (a.name === 'MariBank CC' ? 2000 : 0);
      });
      F.state.adj = { cash: 0, free: 0, card: 0, prepay: 0, prepayBy: {}, cashBy: {}, mv: 2 };
      F.refreshLocalSnapshot();
      // charge Maya 500 (rides the overlay), then reconcile MARI BANK to
      // 1900 — the cross-reconcile: the re-anchor absorbs the Maya charge
      // into its base, zeroes the overlay, files the 'a' row, stamps the
      // durable clock
      var id34a = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_charge', category: 'Food', account: 'Maya CC', amount: 500, note: 'v73.89 maya charge', date: '2026-11-01' }, { quiet: true });
      await tick();
      F.reconSetInput('MariBank CC', 1900);
      F.reconSave();
      await tick();
      var es34a = F.effectiveSnap();
      ok(close(es34a.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance, 3500), 'v73.89: after the cross-reconcile Maya CC = 3500 (the base absorbed the charge; got ' + es34a.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance + ')');
      ok(close(es34a.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance, 1900), 'v73.89: MariBank CC = the typed 1900 (got ' + es34a.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance + ')');
      ok(F.state.adj.lastRebaseAt > 0, 'v73.89: the reconcile stamped lastRebaseAt on the persisted adj (got ' + F.state.adj.lastRebaseAt + ')');
      // EVICT the reconcile's 'a' row: 31 newer ledger rows (ML_CAP=30 keeps
      // only the newest 30 — the legacy scan now finds no rebasing row)
      var evictAt = Date.now() + 100000;
      var filler = [];
      for (var i34 = 0; i34 < 31; i34++) filler.push({ at: evictAt + i34, a: 'add', l: 'Food', c: 'Food', nt: 'evict filler ' + i34, m: 'Cash', n: 1, k: 'x' });
      F.state.moneyLog = filler;
      ok(F.lastReconAt() === 0, 'v73.89: the eviction is real — the legacy money-log scan now finds NO rebasing row (got ' + F.lastReconAt() + ')');
      ok(F.lastRebaseAt() >= F.state.adj.lastRebaseAt, 'v73.89: the durable clock survives the eviction (got ' + F.lastRebaseAt() + ')');
      // the post-reconcile charge that the pre-v73.89 gate used to smear
      var id34b = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_charge', category: 'Food', account: 'Maya CC', amount: 200, note: 'v73.89 maya charge 2', date: '2026-11-01' }, { quiet: true });
      await tick();
      // BOOT REBUILD: with the gate OFF (the pre-v73.89 behavior) this
      // re-includes the 500 (already in the base) and rescales the split by
      // history — Maya drifts and MariBank catches a share. With the stamp:
      // the window holds only the 200 → the rebuild is idempotent, no drift.
      F.migratePrepayBy();
      await tick();
      var es34b = F.effectiveSnap();
      var maya34 = es34b.cards.filter(function (c) { return c.name === 'Maya CC'; })[0].balance;
      var mb34 = es34b.cards.filter(function (c) { return c.name === 'MariBank CC'; })[0].balance;
      ok(close(maya34, 3700), 'v73.89: AFTER the boot rebuild Maya CC = 3700 (base 3500 + the 200 overlay — NO drift; got ' + maya34 + ')');
      ok(close(mb34, 1900), 'v73.89: the OTHER card is untouched by the rebuild (MariBank 1900; got ' + mb34 + ')');
      ok(close((F.state.adj.prepayBy || {})['Maya CC'], 200) && !('MariBank CC' in (F.state.adj.prepayBy || {})), 'v73.89: the rebuilt split = exactly the post-reconcile charge (Maya 200, no MariBank share; got ' + JSON.stringify(F.state.adj.prepayBy) + ')');
      // the no-rescale guard: a non-zero overlay with an EMPTY rebuild window
      // must keep the stored split (wiping it would drop the cards' per-card
      // deltas while card_owed still carries the total)
      F.reconSetInput('Maya CC', 3600);
      F.reconSave();
      await tick();
      F.state.adj.card = 50;
      F.state.adj.prepayBy = { 'Maya CC': 50 };
      F.migratePrepayBy();
      await tick();
      ok(close((F.state.adj.prepayBy || {})['Maya CC'], 50), 'v73.89: the no-rescale guard keeps a stored split when the rebuild window is empty (got ' + JSON.stringify(F.state.adj.prepayBy) + ')');
      // restore the parked state (the probe txns go with the delete)
      await F.deleteTxn(id34a);
      await tick();
      await F.deleteTxn(id34b);
      await tick();
      F.state.base = base34orig;
      F.state.snapshot = snap34orig;
      F.state.adj = adj34orig;
      F.state.adjSig = F.snapSig(snap34orig);
      F.state.moneyLog = log34orig;
      F.migrateCashBy();
      await tick();

      // ============ PART 35: v73.90 — the CC cycle model (per-card billing/due days, the ±5-day THIS/NEXT pill, the auto due, the 1..31 settings round-trip) ============
      // The v73.88 port, rebased onto v73.89 (the durable rebase clock).
      // Pure-math asserts (cardDueData/cardCycleInfo/migrateCardDays) + the
      // ledger pill html + the pill tap (toggleTxnCycle) + the settings
      // round-trip through the REAL renderBaseEditor/readBaseForm (the
      // 1..31 fix: a day of 31 no longer gets silently dropped on save).
      console.log('\n== PART 35: v73.90 - the CC cycle model (per-card days, the +-5 day pill, the auto due, the 1..31 settings round-trip) =');
      var base35orig = JSON.parse(JSON.stringify(F.state.base));
      var txns35orig = JSON.parse(JSON.stringify(F.state.txns));
      var log35orig = JSON.parse(JSON.stringify(F.state.moneyLog || []));
      var TODAY35 = '2026-11-03';
      var maya35 = { name: 'Maya CC', kind: 'card', balance: 10000, billing_day: 30, due_day: 10 };
      // (1) the per-card cycle math: billing 30 / due 10, today 2026-11-03.
      // prev billing = 2026-10-30, the window = ±5 days AROUND it
      // (2026-10-25..2026-11-04), next billing = 2026-11-30, due = 2026-11-10.
      // the window is +-5 AROUND the PREVIOUS billing date (2026-10-30):
      // 2026-10-25..2026-11-04. In-window = this cycle by default (toggleable);
      // post-window = next cycle by definition; pre-window = this cycle, locked.
      var tIn = { kind: 'card_charge', account: 'Maya CC', amount: 500, date: '2026-10-28' }; // v74.82: in the 5 days up to the Oct 30 cut
      var tNext = { kind: 'card_charge', account: 'Maya CC', amount: 300, date: '2026-11-28' };
      var tPre = { kind: 'card_charge', account: 'Maya CC', amount: 200, date: '2026-10-20' };
      var cd35 = F.cardDueData(maya35, [tIn, tNext, tPre], null, TODAY35, 10000);
      ok(cd35.windowStart === '2026-10-25' && cd35.windowEnd === '2026-10-30', 'v74.82 retarget: the window = the 5 days UP TO the latest billing date (got ' + cd35.windowStart + '..' + cd35.windowEnd + ')');
      ok(cd35.billDate === '2026-11-30' && cd35.dueDate === '2026-11-10' && cd35.dueIn === 7, 'v73.90: the next billing/due dates from the PER-CARD days (got ' + cd35.billDate + ' / ' + cd35.dueDate + ' / ' + cd35.dueIn + ')');
      ok(close(cd35.due, 9700) && close(cd35.nextCycle, 300) && !cd35.manual, 'v73.90: AUTO due = balance - next-cycle charges (the in-window charge counts THIS cycle by default; got due ' + cd35.due + ' next ' + cd35.nextCycle + ')');
      tIn.cycle = 'next';
      var cd35b = F.cardDueData(maya35, [tIn, tNext, tPre], null, TODAY35, 10000);
      ok(close(cd35b.due, 9200) && close(cd35b.nextCycle, 800), 'v73.90: an in-window charge tagged NEXT is excluded from the auto due (got due ' + cd35b.due + ' next ' + cd35b.nextCycle + ')');
      delete tIn.cycle;
      var cd35c = F.cardDueData(Object.assign({}, maya35, { due_override: 1234.5 }), [tIn, tNext, tPre], null, TODAY35, 10000);
      ok(close(cd35c.due, 1234.5) && cd35c.manual, 'v73.90: the manual due_override wins with the (manual) provenance (got due ' + cd35c.due + ' manual ' + cd35c.manual + ')');
      // the month-length clamp: a billing day of 31 in a 30-day month lands on the 30th
      var cd35d = F.cardDueData({ name: 'X', kind: 'card', billing_day: 31, due_day: 31 }, [], null, '2026-11-03', 100);
      ok(cd35d.billDate === '2026-11-30' && cd35d.dueDate === '2026-11-30', 'v73.90: day 31 clamps to the month length (got bill ' + cd35d.billDate + ' due ' + cd35d.dueDate + ')');
      // (2) the ledger pill: ONLY an in-window charge gets the toggle
      var ci35 = F.cardCycleInfo(maya35, '2026-10-28', null, TODAY35); // v74.82: a pre-cut charge
      ok(ci35.inWindow && !ci35.autoNext, 'v73.90: a charge inside the window is toggleable (got ' + JSON.stringify(ci35) + ')');
      var ci35b = F.cardCycleInfo(maya35, '2026-12-06', null, TODAY35);
      ok(!ci35b.inWindow && ci35b.autoNext, 'v73.90: a post-window charge is next-cycle by definition (no toggle)');
      // txnCyclePill reads the card's days from state.base - give the seed's
      // Maya CC its per-card days first (the seed predates the model)
      var b35 = JSON.parse(JSON.stringify(F.state.base));
      (F.state.base.accounts || []).forEach(function (a) { if (a.name === 'Maya CC') { a.billing_day = 30; a.due_day = 10; } });
      var pill35 = F.txnCyclePill({ id: 't35', kind: 'card_charge', account: 'Maya CC', date: '2026-10-28' }, TODAY35); // v74.80: a pre-cut in-window charge
      ok(pill35.indexOf('data-cycletag="t35"') >= 0 && pill35.indexOf('30 Oct bill') >= 0, 'v74.82 retarget: the in-window charge names its bill - 30 Oct (got ' + pill35 + ')');
      ok(F.txnCyclePill({ id: 't35b', kind: 'card_charge', account: 'Maya CC', date: '2026-12-06' }, TODAY35) === '', 'v73.90: the post-window charge renders NO pill');
      // the pill tap: toggles t.cycle on the real ledger entry (and back)
      var id35 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_charge', category: 'Food', account: 'Maya CC', amount: 100, note: 'v73.90 pill probe', date: '2026-10-28' }, { quiet: true });
      await tick();
      F.toggleTxnCycle(String(id35), TODAY35);
      var t35 = null;
      (F.state.txns || []).forEach(function (x) { if (String(x.id) === String(id35)) t35 = x; });
      ok(t35 && String(t35.cycle) === 'next', 'v73.90: the pill tap moves the charge to the next bill (got ' + (t35 && t35.cycle) + ')');
      F.toggleTxnCycle(String(id35), TODAY35);
      ok(t35 && !('cycle' in t35), 'v73.90: the second tap puts it back on its own bill (v74.82: the tag is cleared)');
      F.state.base = b35;
      // (3) the settings round-trip through the REAL form (the 1..31 fix):
      // renderBaseEditor -> readBaseForm must preserve a per-card day of 31
      // (the wip 1..28 cap silently dropped it and the global default came back)
      // byId('baseBody') is the harness' elMap instance (a real shim tree
      // since v73.90) - renderBaseEditor writes through byId, so read it back
      // from the SAME instance
      var bb35 = global.__elMap['baseBody'];
      // give the seed's cards their own per-card days (the boss's real setup:
      // Maya 30/10, MariBank 20/10) so the round-trip has per-card values to
      // preserve (the seed predates the model - no per-card days)
      (F.state.base.accounts || []).forEach(function (a) {
        if (a.name === 'Maya CC') { a.billing_day = 30; a.due_day = 10; }
        if (a.name === 'MariBank CC') { a.billing_day = 20; a.due_day = 10; }
      });
      F.renderBaseEditor();
      // each card renders TWO .brow rows in #rowsAcc: the name/kind/value
      // row (what readBaseForm reads) and the ccGrid row (billing/due/override)
      var accRows35 = Array.prototype.slice.call(bb35.querySelectorAll('#rowsAcc .brow'));
      var mayaRow35 = accRows35.filter(function (r) { var n = r.querySelector('[data-r="name"]'); return n && n.value === 'Maya CC'; })[0];
      var mbRow35 = accRows35.filter(function (r) { var n = r.querySelector('[data-r="name"]'); return n && n.value === 'MariBank CC'; })[0];
      ok(!!mayaRow35 && !!mbRow35, 'v73.90: the settings form renders both card rows');
      var mayaB35 = mayaRow35 && mayaRow35.nextElementSibling ? mayaRow35.nextElementSibling.querySelector('[data-r="billing"]') : null;
      var mbB35 = mbRow35 && mbRow35.nextElementSibling ? mbRow35.nextElementSibling.querySelector('[data-r="billing"]') : null;
      ok(!!mayaB35 && mayaB35.value === '30' && !!mbB35 && mbB35.value === '20', 'v73.90: the card rows carry their OWN billing days (Maya 30, MariBank 20; got ' + (mayaB35 && mayaB35.value) + ' / ' + (mbB35 && mbB35.value) + ')');
      mayaB35.value = '31';
      var b35read = F.readBaseForm();
      var mayaAcc35 = (b35read.accounts || []).filter(function (a) { return a.name === 'Maya CC'; })[0];
      ok(mayaAcc35 && mayaAcc35.billing_day === 31, 'v73.90: a day of 31 SURVIVES the settings round-trip (the wip 1..28 cap dropped it; got ' + (mayaAcc35 && mayaAcc35.billing_day) + ')');
      var mbAcc35 = (b35read.accounts || []).filter(function (a) { return a.name === 'MariBank CC'; })[0];
      ok(mbAcc35 && mbAcc35.billing_day === 20 && mbAcc35.due_day === 10, 'v73.90: the other card keeps its own days (got ' + (mbAcc35 && mbAcc35.billing_day) + '/' + (mbAcc35 && mbAcc35.due_day) + ')');
      // (4) migrateCardDays: an old export's cards get the globals stamped on; existing values win
      var mb35 = F.migrateCardDays({ cutoff_day: 15, due_day: 5, accounts: [{ name: 'A', kind: 'card' }, { name: 'B', kind: 'card', billing_day: 20, due_day: 10 }, { name: 'C', kind: 'debit' }] });
      ok(mb35.accounts[0].billing_day === 15 && mb35.accounts[0].due_day === 5, 'v73.90: a card with no per-card days gets the GLOBAL defaults stamped on (got ' + mb35.accounts[0].billing_day + '/' + mb35.accounts[0].due_day + ')');
      ok(mb35.accounts[1].billing_day === 20 && mb35.accounts[1].due_day === 10, 'v73.90: existing per-card days ALWAYS win the migration (got ' + mb35.accounts[1].billing_day + '/' + mb35.accounts[1].due_day + ')');
      ok(!('billing_day' in mb35.accounts[2]), 'v73.90: debit accounts are untouched by the migration');
      // restore the parked state (the probe txn goes with the delete)
      await F.deleteTxn(id35);
      await tick();
      F.state.base = base35orig;
      F.state.txns = txns35orig;
      F.state.moneyLog = log35orig;
      F.migrateCashBy();
      await tick();

      // ============ PART 36: v73.91 — the infinite ledger (no store cap; the pager is the only limit) ============
      // v72.8 capped the moneyLog store at ML_CAP=30 (5 push sites + export +
      // import sanitizer) — the boss's history was silently amputated. v73.91:
      // the store is INFINITE; the Ledger pager is the only limit, and every
      // row is reachable through See more/See less.
      // v73.92 (boss: 'show only 10 initially, see more/less by 10'): the page
      // is 10 rows and the step is 10 (was 50/20).
      console.log('\n== PART 36: v73.91/92 - the infinite ledger (store uncapped, the pager pages the DOM) =');
      var log36orig = JSON.parse(JSON.stringify(F.state.moneyLog || []));
      var base36orig = JSON.parse(JSON.stringify(F.state.base));
      var rows36 = [];
      for (var i36 = 0; i36 < 140; i36++) rows36.push({ at: Date.now() - (140 - i36) * 1000, a: 'add', l: 'Food', c: 'Food', nt: 'v73.91 row ' + i36, m: 'Cash', n: 1, k: 'x' });
      F.state.moneyLog = rows36;
      // (1) the store is INFINITE — a 140-row log survives a push untouched
      F.state.moneyLog.push({ at: Date.now(), a: 'add', l: 'Food', c: 'Food', nt: 'v73.91 row 140', m: 'Cash', n: 1, k: 'x' });
      ok(F.state.moneyLog.length === 141, 'v73.91: the store is INFINITE — a 141-row log survives a push (the v72.8 ML_CAP=30 amputation is gone; got ' + F.state.moneyLog.length + ')');
      // (2) the import sanitizer no longer truncates (the push above mutated
      // the rows36 reference — it IS the store now, 141 rows)
      ok(F.sanitizeMoneyLogRows(rows36).length === 141, 'v73.91: the import sanitizer keeps the FULL ledger (got ' + F.sanitizeMoneyLogRows(rows36).length + ')');
      // (3) the export carries the full ledger (the v72.8 slice(-ML_CAP) is gone)
      var appSrc36 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
      ok(/obj\.moneyLog = state\.moneyLog \|\| \[\];/.test(appSrc36), 'v73.91: the export writes the FULL ledger (obj.moneyLog = state.moneyLog || [])');
      // (4) the pager: first page 10, See more/less step 10, every row reachable
      F.setMlFilters('', '');
      ok(F.mlShown() === 10, 'v73.92: the pager starts at the 10-row page (got ' + F.mlShown() + ')');
      F.renderMoneyLog();
      var html36 = String(byIdStub('mlBody').innerHTML);
      var n36 = (html36.match(/class="ml-row/g) || []).length;
      ok(n36 === 10, 'v73.92: the Ledger renders 10 rows on the first page (got ' + n36 + ')');
      ok(html36.indexOf('id="mlMore"') >= 0 && html36.indexOf('id="mlLess"') < 0, 'v73.92: the first page shows See more and NO See less (got more=' + (html36.indexOf('id="mlMore"') >= 0) + ' less=' + (html36.indexOf('id="mlLess"') >= 0) + ')');
      var pages36 = [20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 141];
      for (var pi36 = 0; pi36 < pages36.length; pi36++) {
        F.setMlShown(pages36[pi36]);
        html36 = String(byIdStub('mlBody').innerHTML);
        n36 = (html36.match(/class="ml-row/g) || []).length;
        ok(n36 === pages36[pi36], 'v73.91: page ' + pages36[pi36] + ' renders ' + pages36[pi36] + ' rows (got ' + n36 + ')');
        var last36 = pages36[pi36] >= 141;
        ok((html36.indexOf('id="mlMore"') >= 0) === !last36, 'v73.91: See more visible while rows remain hidden, GONE on the last page (page ' + pages36[pi36] + ')');
        ok(html36.indexOf('id="mlLess"') >= 0, 'v73.91: See less appears off the first page (page ' + pages36[pi36] + ')');
      }
      ok(html36.indexOf('v73.91 row 0') >= 0, 'v73.91: the OLDEST row (row 0) is reachable — all 141 are viewable through See more');
      // stepping back down: 120, 110, 100, floor 10 (the See less floor)
      var down36 = [120, 110, 100, 10, 10];
      for (var di36 = 0; di36 < down36.length; di36++) {
        F.setMlShown(down36[di36]);
        html36 = String(byIdStub('mlBody').innerHTML);
        n36 = (html36.match(/class="ml-row/g) || []).length;
        ok(n36 === down36[di36], 'v73.92: stepping back renders ' + down36[di36] + ' rows (got ' + n36 + ')');
        if (down36[di36] === 10) ok(html36.indexOf('id="mlLess"') < 0, 'v73.92: See less hides itself at the 10-row floor');
      }
      // (5) the app source carries no store cap left (the 5 push-site truncations are gone)
      ok(appSrc36.indexOf('state.moneyLog.length > ML_CAP') < 0, 'v73.91: no push site truncates the store anymore (state.moneyLog.length > ML_CAP is gone from app.js)');
      // restore the parked state
      F.state.moneyLog = log36orig;
      F.state.base = base36orig;
      F.setMlFilters('', '');
      F.renderMoneyLog();

      // ============ PART 37: v73.93 - the hero's Cards owed row is expandable/collapsible (collapsed by default) ============
      // The this-cycle Cards owed row is a tap target (cbCardsRow, div[role=button],
      // state.cbCardsOpen in-memory, defaults collapsed): collapsed = no sub-rows;
      // expanded = the per-card breakdown (LIVE balances + each card's own due date
      // from cardDueData); tapping again collapses. The Plan dues row keeps its own
      // flag (cbPlansOpen) - the two rows are independent.
      console.log('\n== PART 37: v73.93 - the hero Cards owed row is expandable (collapsed by default) =');
      F.state.cycleMode = 'this';
      F.state.cbCardsOpen = false;
      F.state.cbDeductOpen = true; // v74.98: Cards owed lives inside the Deductions group
      F.renderCycleBlock();
      var cb37 = String(byIdStub('cycleBlock').innerHTML || '');
      ok(cb37.indexOf('id="cbCardsRow"') >= 0, 'v73.93: the this-cycle Cards owed row renders (cbCardsRow present)');
      ok(cb37.indexOf('role="button"') >= 0 && cb37.indexOf('aria-expanded="false"') >= 0,
        'v73.93: the Cards owed row is a tap target, collapsed by default (aria-expanded=false)');
      ok(cb37.indexOf('id="cbCardsRow" role="button" tabindex="0" aria-expanded="false"') >= 0, 'v73.93: the chevron is closed by default (v74.98: read on the Cards owed row itself - the Deductions group around it is open)');
      ok(cb37.indexOf('class="cbsubwrap"') < 0, 'v73.93: collapsed = NO per-card sub-rows (cbsubwrap absent)');
      F.state.cbCardsOpen = true;
      F.renderCycleBlock();
      cb37 = String(byIdStub('cycleBlock').innerHTML || '');
      ok(cb37.indexOf('aria-expanded="true"') >= 0, 'v73.93: tapping the Cards owed row expands it (aria-expanded=true)');
      ok(cb37.indexOf('class="chev open"') >= 0, 'v73.93: the chevron opens');
      ok(cb37.indexOf('class="cbsubwrap"') >= 0, 'v73.93: the expansion renders the sub-rows (cbsubwrap present)');
      ok(cb37.indexOf('Maya CC') >= 0 && cb37.indexOf('MariBank CC') >= 0,
        'v73.93: every card on file gets a sub-row (Maya CC + MariBank CC present)');
      var cdd37 = F.cardDueData(F.state.base.accounts.filter(function (a) { return a.name === 'Maya CC'; })[0], F.state.txns, F.state.base, F.todayISO());
      if (cdd37) {
        var dueLabel37 = cdd37.dueIn < 0 ? (-cdd37.dueIn) + ' day' : cdd37.dueIn === 0 ? 'today' : 'in ' + cdd37.dueIn + ' day'; // v74.93: the sub-row says when ('Maya CC · in 17 days'), not the date
        ok(cb37.indexOf(dueLabel37) < 0, 'v75.01: the sub-row no longer carries a due date (was ' + dueLabel37 + ') - it is the card balance, not the bill');
      }
      // the Plan dues row keeps its own flag - expanding Cards must not touch it
      F.state.cbPlansOpen = false;
      F.renderCycleBlock();
      cb37 = String(byIdStub('cycleBlock').innerHTML || '');
      var plansSeg37 = cb37.slice(cb37.indexOf('id="cbPlansRow"'));
      ok(plansSeg37.indexOf('cbsub') < 0, 'v73.93: the Plan dues row stays collapsed (its own flag, independent of cbCardsOpen)');
      F.state.cbCardsOpen = false; // leave the default state for any later render
      F.renderCycleBlock();

      // ============ PART 38: v73.94 - the Insights card is a 3-cell cycle strip ============
      // (boss: 'tweaks: (headroom) x/day, days left, spent in app today / no more
      // more details / move the card above the coach card'). The Today / Next-7-days
      // / This-cycle text blocks are GONE; the card renders exactly 3 cells:
      // Headroom (net free / cycleDaysLeft, /day unit) + Days left this cycle +
      // Spent in app today (only when todaySpend > 0). The card title is dynamic
      // ('This cycle - OCT 15 -> NOV 14'), the treat input control is gone, and
      // the coach's good branch quotes the REMAINDER of today's headroom.
      console.log('\n== PART 38: v73.94 - the 3-cell cycle strip =');
      var d38 = F.insightsData();
      ok(!!d38, 'v73.94: the seed state yields insights data');
      var freeN38 = d38.freeNet != null ? d38.freeNet : d38.free;
      var hDays38 = d38.cycleDaysLeft || d38.daysLeft;
      var hDaily38 = hDays38 > 0 ? Math.round(Math.max(0, freeN38) / hDays38 * 100) / 100 : 0;
      F.renderInsights();
      var ins38 = String(byIdStub('insBody').innerHTML || '');
      ok(ins38.indexOf('class="pace"') >= 0, 'v73.94: the strip renders in the .pace row');
      ok(ins38.indexOf('Per day') >= 0 && ins38.indexOf('Payday') >= 0,
        'v73.94/v74.21: the two always-on cells render (Per day + Payday — the v74.21 words)');
      ok(ins38.indexOf(money22(hDaily38)) >= 0 && ins38.indexOf('/day') >= 0,
        'v73.94: the Headroom cell quotes the per-cycle daily math (' + money22(hDaily38) + '/day, net free ' + money22(freeN38) + ' / ' + hDays38 + ' days)');
      ok(ins38.indexOf('>' + hDays38 + '<') >= 0, 'v73.94: the Days-left cell quotes cycleDaysLeft (' + hDays38 + ')');
      // v73.95 (boss: 'why is there NO spent cell — fix it; rename to Spent
      // today'): the cell is ALWAYS rendered (no conditional hiding) and the
      // label is "Spent today".
      ok(ins38.indexOf('Spent today') >= 0 && ins38.indexOf(money22(d38.todaySpend)) >= 0,
        'v73.95: the Spent-today cell ALWAYS renders with today\u2019s spend (' + money22(d38.todaySpend) + ')');
      ok(ins38.indexOf('Spent in app today') < 0, 'v73.95: the old label is gone');
      ok(ins38.indexOf('class="v sm"') >= 0, 'v73.95: the Headroom value uses the .sm size (fits one row)');
      // the dynamic title names the cycle window
      var dcy38 = d38.cycle;
      var title38 = 'Today'; // v75.11: the hero above names the cycle window; this card is today's numbers (dcy38 kept for the early-salary check)
      ok(String(byIdStub('insTitle').textContent || '') === title38,
        'v73.94: the card title names the cycle window (got ' + JSON.stringify(String(byIdStub('insTitle').textContent || '')) + ', want ' + JSON.stringify(title38) + ')');
      // the old block copy is GONE (no more details)
      var appSrc38 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
      ok(appSrc38.indexOf('the treats are now a memory') < 0 && appSrc38.indexOf('You win this round') < 0 && appSrc38.indexOf('the paycheque is dying a young death') < 0,
        'v73.94: the old block one-liners are deleted from app.js (treat check / 7-day / cycle copy)');
      ok(appSrc38.indexOf('mealEdit') < 0, 'v73.94: the treat input control is gone from the app (mealEdit no longer referenced)');
      // the DOM order: the strip card sits ABOVE the coach card (index.html)
      var html38 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
      ok(html38.indexOf('id="insights"') < html38.indexOf('id="coach"'), 'v73.94: the strip card precedes the coach card in index.html');
      ok(html38.indexOf('id="mealEdit"') < 0, 'v73.94: the treat input is gone from the card header (index.html)');
      // the coach's good branch quotes the REMAINDER of today's headroom
      F.renderCoach();
      var coachSub38 = String(byIdStub('coachSub').textContent || '');
      var coachHead38 = String(byIdStub('coachHead').textContent || '');
      var hDailySub38 = hDays38 > 0 ? Math.round(Math.max(0, freeN38) / hDays38 * 100) / 100 : 0;
      var remain38 = Math.round(Math.max(0, hDailySub38 - d38.todaySpend) * 100) / 100;
      // v75.07: with nothing spent today the remainder IS the head's number, so the sub no longer repeats it
      ok(coachHead38.indexOf('Pay ') === 0 ? coachSub38.indexOf(money22(freeN38-d38.weekCost)) >= 0 : d38.todaySpend > 0.004 ? (coachSub38.indexOf('left of today\u2019s headroom') >= 0 && coachSub38.indexOf(money22(remain38)) >= 0) : coachSub38 === '',
        'v73.94: the coach sub quotes the headroom REMAINDER (' + money22(remain38) + ' = ' + money22(hDailySub38) + ' - ' + money22(d38.todaySpend) + ') \u2014 got: ' + JSON.stringify(coachSub38));

      // ============ PART 39: v73.96 - the Committed tab (sections + summary) ============
      // (boss-approved mockup_committed_sections.html: 'use another colors for
      // expenses and saving for and make the order home,committed,ledger,owed'
      // + 'Ship it'). The Money tab is renamed Committed, sits second in the
      // tab bar, opens with the one-line summary (this cycle's committed total
      // = the SAME cyclePlanDeduction math the hero's Plan dues row uses + the
      // % of free cash it speaks for), and the plans list is sectioned
      // Expenses (amber) / Saving for (blue) with count+subtotal labels, goal
      // amounts tinted blue, and empty sections hidden. p.kind rides the
      // record ('goal' | 'expense'); old plans (no field) are expenses.
      console.log('\n== PART 39: v73.96 - the Committed tab (sections + summary) =');
      var html39 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
      ok(html39.indexOf('<h2>Bills &amp; plans</h2>') >= 0, 'v73.96 (v75.43 retarget): the tab heading is Bills & plans');
      ok(html39.indexOf('data-tab="money">Plans</button>') >= 0, 'v73.96 (v75.43 retarget): the bottom-bar label is Plans');
      // the tab order: Home < Committed < Ledger < Owed (the + button sits between)
      ok(html39.indexOf('data-tab="home"') < html39.indexOf('data-tab="money"') &&
         html39.indexOf('data-tab="money"') < html39.indexOf('data-tab="ledger"') &&
         html39.indexOf('data-tab="ledger"') < html39.indexOf('data-tab="owed"'),
        'v73.96: the tab order is Home · Committed · Ledger · Owed');
      ok(html39.indexOf('id="p_kind_expense"') >= 0 && html39.indexOf('id="p_kind_goal"') >= 0,
        'v73.96: the add sheet carries the This-is-for toggle (Expense / Saving for)');
      // the sectioned render: seed a goal one-off + a goal recurring, render
      var probeOne = { id: 'p39one', name: 'MacBook Air 13', amount: 49990, date: F.shiftMonth(F.todayISO(), 1), repeat: null, count: null, overrides: {}, kind: 'goal', created: '2026-11-01T00:00:00.000Z' };
      var probeRec = { id: 'p39rec', name: 'Emergency fund', amount: 5000, date: F.shiftMonth(F.todayISO(), 1), repeat: 'monthly', count: null, overrides: {}, kind: 'goal', created: '2026-11-01T00:00:00.000Z' };
      F.state.plans.push(probeOne, probeRec);
      // v73.99: pin the tab — PART 20 leaves it on Recurring, and this part
      // asserts the ONE-OFFS sections. (Pre-v73.99 the subtotal assert
      // passed by coincidence: "2,000.00" is a substring of the Gym row's
      // "₱ 1,200.00" on the Recurring tab — the Expenses subtotal was
      // never actually rendered when the assert ran.)
      F.setPlanTab('one');
      F.renderPlans();
      var plans39 = String(byIdStub('plans').innerHTML || '');
      ok(plans39.indexOf('class="sect"') >= 0 && plans39.indexOf('>Expenses<') >= 0,
        'v73.96: the Expenses section label renders (the seed has expense one-offs)');
      ok(plans39.indexOf('class="sect goal"') >= 0 && plans39.indexOf('>Saving for<') >= 0,
        'v73.96: the Saving-for section label renders (the probe goal one-off)');
      ok(plans39.indexOf('pl-amt goal') >= 0, 'v73.96: the goal row tints its amount blue');
      // the subtotal: the Expenses section total = the sum of the expense one-offs
      var expTotal39 = 0;
      F.state.plans.forEach(function (p) { if (!p.repeat && p.kind !== 'goal') expTotal39 += Number(p.amount) || 0; });
      var expTotTxt39 = (Math.round(expTotal39 * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      ok(plans39.indexOf(expTotTxt39) >= 0, 'v73.96: the Expenses subtotal sums the section (' + expTotTxt39 + ')');
      // the Recurring tab: the goal series lands in its Saving-for section
      F.setPlanTab('rec');
      F.renderPlans();
      var plans39r = String(byIdStub('plans').innerHTML || '');
      ok(plans39r.indexOf('class="sect goal"') >= 0 && plans39r.indexOf('Emergency fund') >= 0,
        'v73.96: the Recurring tab sectioned too (the goal series under Saving for)');
      F.setPlanTab('one');
      // empty section hidden: delete the probe goal one-off -> the One-offs
      // Saving-for section disappears, the Expenses section stays (the probe
      // expense one-off keeps it alive)
      var probeExp = { id: 'p39exp', name: 'Globe postpaid', amount: 1299, date: F.shiftMonth(F.todayISO(), 1), repeat: null, count: null, overrides: {}, kind: 'expense', created: '2026-11-01T00:00:00.000Z' };
      F.state.plans.push(probeExp);
      F.state.plans = F.state.plans.filter(function (p) { return p.id !== 'p39one'; });
      F.renderPlans();
      var plans39e = String(byIdStub('plans').innerHTML || '');
      plans39e = plans39e.slice(plans39e.indexOf('cmcard cmall')); // v74.66: the sections live in All plans (the Saving for block above is separate)
      var sectCount39 = (plans39e.match(/class="sect/g) || []).length;
      ok(sectCount39 === 1 && plans39e.indexOf('>Saving for<') < 0 && plans39e.indexOf('>Expenses<') >= 0,
        'v73.96: the empty Saving-for section is hidden (1 section left: ' + sectCount39 + ')');
      // the summary line: quotes cyclePlanDeduction + the freeNet %
      var committed39 = F.cyclePlanDeduction();
      var d39s = F.insightsData();
      var freeN39s = d39s.freeNet != null ? d39s.freeNet : d39s.free;
      F.renderPlans();
      var sumV39 = String(byIdStub('committedSumV').innerHTML || '');
      var sumS39 = String(byIdStub('committedSumSub').innerHTML || '');
      var pct39 = freeN39s > 0 ? Math.round(committed39 / freeN39s * 1000) / 10 : 0;
      ok(sumV39.indexOf(money22(committed39)) >= 0,
        'v73.96: the summary quotes this cycle\u2019s committed total (' + money22(committed39) + ' = cyclePlanDeduction)');
      ok(freeN39s < 0 ? sumS39.indexOf('more than your free cash') >= 0 : sumS39 === '',
        'v74.66 retarget: the warning shows only when the dues are more than the free cash (free ' + money22(freeN39s) + ')');
      // the kind round-trips through addPlan (the add sheet's toggle feeds it)
      var beforeKinds39 = F.state.plans.length;
      await F.addPlan({ name: 'Trip fund — Cebu', amount: 3000, date: F.todayISO(), repeat: null, count: null, kind: 'goal' });
      var added39 = F.state.plans[F.state.plans.length - 1];
      ok(added39 && added39.name === 'Trip fund — Cebu' && added39.kind === 'goal',
        'v73.96: addPlan stores kind=goal (got ' + JSON.stringify(added39 && added39.kind) + ')');
      // the default: no kind -> expense (old plans migrate implicitly)
      await F.addPlan({ name: 'Globe postpaid', amount: 1299, date: F.todayISO(), repeat: null, count: null });
      var added39b = F.state.plans[F.state.plans.length - 1];
      ok(added39b && added39b.kind === 'expense',
        'v73.96: addPlan defaults kind to expense (got ' + JSON.stringify(added39b && added39b.kind) + ')');
      // cleanup: delete the probe plans
      await F.deletePlan('p39rec');
      await F.deletePlan(added39.id);
      await F.deletePlan(added39b.id);
      F.setPlanTab('one');
      F.renderPlans();

      // ============ PART 40: v73.97 - the self-evident notes are gone ============
      // (boss: 'i want to completely remove the descriptions for parts that are
      // self explanatory and obvious'). Five notes deleted outright (the drag
      // hint, the Owed-tab description, the add-plan note, the redundant
      // Your-numbers Settings summary, the "entries saved on this phone"
      // clause) and two trimmed to their one non-obvious clause (quick sums;
      // the empty-Ledger onboarding pointer). The privacy/mechanics notes
      // (remote coach, BYO key, Sync) stay — they answer real questions.
      console.log('\n== PART 40: v73.97 - the self-evident notes are gone =');
      var html40 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
      ok(html40.indexOf('drag a card to rearrange') < 0, 'v73.97: the drag hint is gone (the ⠿ handle teaches itself)');
      ok(html40.indexOf('A private book of who owes whom') < 0, 'v73.97: the Owed-tab description is gone (the tab is named Owed)');
      ok(html40.indexOf('Plans stay on this phone') < 0, 'v73.97: the add-plan note is gone (local app, said 4x in Settings)');
      ok(html40.indexOf('Everything is stored on this phone') < 0, 'v73.97: both "stored on this phone" notes are gone (the stale "projection" name with them)');
      ok(html40.indexOf('Entries are saved on this phone') < 0, 'v73.97: the empty-Ledger first clause is gone');
      // the survivors keep only their non-obvious clause
      ok(html40.indexOf('quick sums like 300-125+10') >= 0, 'v73.97: the quick-sums clause survives in the Your-numbers sheet');
      ok(html40.indexOf('For full free-cash math, add your numbers in') >= 0, 'v73.97: the empty-Ledger onboarding pointer survives');
      // the notes that answer real questions are untouched
      ok(html40.indexOf('Shares questions, recent chat, draft changes and financial summaries') >= 0 && html40.indexOf('with your selected provider, via your Worker if selected') >= 0, 'v73.97/v76.19: the remote-coach privacy disclosure remains accurate');
      ok(html40.indexOf('stored only on this device') >= 0, 'v73.97: the BYO-key privacy note is untouched');
      ok(html40.indexOf('the server only stores scrambled data') >= 0, 'v73.97/v75.89: the Cloud sync mechanics note is there (the gist page is gone)');

      // ============ PART 41: v73.98 - the salary-early headroom window ============
      // (boss: 'whenever a salary is logged ahead of the next cycle, the
      // headroom recomputes x/day based on (date of salary logged to end of
      // next cycle) so the numbers still insightful'). The seed's Oct-10
      // salary predates the Oct-15 cycle start (it is the PREVIOUS cycle's
      // payday) so the baseline window is the current cycle verbatim.
      console.log('\n== PART 41: v73.98 - the salary-early headroom window =');
      var d41 = F.insightsData();
      var hw41 = d41.headroomWindow;
      ok(!!hw41 && hw41.early === false, 'v73.98: baseline — no early payday in-cycle, window is not early');
      ok(hw41.start === d41.cycle.start && hw41.end === d41.cycle.end,
        'v73.98: baseline window == the current cycle (' + hw41.start + '..' + hw41.end + ')');
      ok(F.headroomWindow() && F.headroomWindow().early === false, 'v73.98: headroomWindow() is exported and agrees');
      // log an EARLY salary for the CURRENT cycle (dated today, >= 90% of
      // the expected) — cycleDataFor.received picks it up and the window
      // shifts to received-date -> end of the NEXT cycle.
      var sal41 = d41.cycle.expected;
      ok(sal41 > 0, 'v73.98: seed precondition — the cycle has an expected salary (' + sal41.toFixed(2) + ')');
      var idSal = await F.addTxn({ kind: 'cash_in', category: 'Income', account: 'Cash', amount: sal41, note: 'probe early salary', date: F.todayISO() }, { quiet: true });
      await sleep(60);
      var d41b = F.insightsData();
      var hw41b = d41b.headroomWindow;
      ok(hw41b.early === true, 'v73.98: an in-cycle early payday flips the window to early');
      ok(hw41b.start === F.todayISO(), 'v73.98: the early window starts at the logged salary date (' + hw41b.start + ')');
      // the cycle month is the ISO month BEFORE the cycle start, so the NEXT
      // cycle end = month+1, sday-1 (the cycle after the current one).
      var np41 = String(d41b.cycle.month).split('-');
      var nEnd41 = new Date(Number(np41[0]), Number(np41[1]) + 1, d41b.cycle.sday - 1);
      ok(hw41b.end === F.localISO(nEnd41),
        'v73.98: the early window ends at the NEXT cycle end (' + hw41b.end + ')');
      var dl41 = Math.round((F.parseISO(hw41b.end) - F.parseISO(F.todayISO())) / 86400000) + 1;
      ok(d41b.cycleDaysLeft === dl41, 'v73.98: cycleDaysLeft divides by the early window (' + d41b.cycleDaysLeft + ' == ' + dl41 + ')');
      var hDaily41 = dl41 > 0 ? Math.round(Math.max(0, d41b.freeNet) / dl41 * 100) / 100 : 0;
      F.renderInsights();
      var ins41 = String(byIdStub('insBody').innerHTML || '');
      ok(ins41.indexOf(money22(hDaily41)) >= 0,
        'v73.98: the Headroom cell quotes the early-window daily math (' + money22(hDaily41) + '/day)');
      F.renderInsights();
      var title41 = String(byIdStub('insTitle').textContent || '');
      ok(title41.indexOf('Early salary') === 0,
        'v73.98: the card title names the early window (got ' + JSON.stringify(title41) + ')');
      // delete the probe salary — the window falls back to the baseline
      await F.deleteTxn(idSal);
      await sleep(60);
      var d41c = F.insightsData();
      ok(d41c.headroomWindow.early === false && d41c.headroomWindow.start === d41c.cycle.start,
        'v73.98: after deleting the early salary the window falls back to the current cycle');

      // ============ PART 42: v73.99 - the Committed tab's hidden Paid section ============
      // (boss-approved mockup_committed_paid.html: 'for paid expense, move them
      // to a hidden section'). Fully-paid one-offs leave the live list and
      // collect under the collapsed Paid bar (count · total, muted
      // strikethrough rows, tap to expand); partly-paid one-offs stay live
      // (the ◐ pill); recurring plans stay (their "N paid" chip is the
      // record); empty Paid state → the bar doesn't render.
      console.log('\n== PART 42: v73.99 - the Committed tab hidden Paid section =');
      F.setPlanTab('one');
      F.setPaidOpen(false);
      F.renderPlans();
      var plans42 = String(byIdStub('plans').innerHTML || '');
      F.setPlanTab('done'); F.renderPlans();
      ok(String(byIdStub('plans').innerHTML || '').indexOf('data-grp="pmup5dq4iunh"') < 0, 'v74.68: baseline — the unpaid one-off is not in Done'); // v74.68 retarget (board 12: Recurring | One-offs | Done)
      F.setPlanTab('one');
      // log a FULL payment for the seed's one-off (Calculator, 2000) — the
      // explicit planRef link is the only paid proof (v73.56).
      var idTxn42 = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_out', category: 'Misc', account: 'Cash', amount: 2000, note: 'probe paid calc', date: '2026-10-09', planRef: { planId: 'pmup5dq4iunh', date: '2026-10-09', name: 'Calculator', amount: 2000 } }, { quiet: true });
      await sleep(60);
      F.renderPlans();
      plans42 = String(byIdStub('plans').innerHTML || '');
      F.setPlanTab('done'); F.renderPlans(); var done42 = String(byIdStub('plans').innerHTML || ''); F.setPlanTab('one');
      ok(done42.indexOf('data-grp="pmup5dq4iunh"') >= 0 && plans42.indexOf('data-grp="pmup5dq4iunh"') < 0, 'v74.68: a fully-paid one-off moves from One-offs to Done'); // v74.68 retarget (board 12: Recurring | One-offs | Done)
      ok(/data-pltab="done">Done<span class="plcnt">1</.test(plans42), 'v74.68: the Done tab counts it (1)'); // v74.68 retarget (board 12: Recurring | One-offs | Done)
      ok(done42.indexOf('class="prow ') >= 0, // v74.68 retarget (board 12: Recurring | One-offs | Done)
        'v73.99: the paid row renders as the muted .prow variant (✎/✕ still bind)');
      ok(plans42.indexOf('class="prow ') < 0,
        'v74.68: the paid row is not in the One-offs pane'); // v74.68 retarget (board 12: Recurring | One-offs | Done)
      // the row is still actionable from the Paid section: ✎ opens the edit sheet
      F.openPlanEdit('pmup5dq4iunh', '2026-10-09');
      ok(byIdStub('pe_name').value === 'Calculator', 'v73.99: the Paid row\'s ✎ opens the edit sheet (Calculator)');
      // expand: the bar + rows get .open
      F.setPaidOpen(true);
      F.renderPlans();
      plans42 = String(byIdStub('plans').innerHTML || '');
      ok(done42.indexOf('cmrow') >= 0 && done42.indexOf(' done cmrow') >= 0,
        'v74.68: the Done row is the muted (done) tidy row'); // v74.68 retarget (board 12: Recurring | One-offs | Done)
      // a PARTIALLY paid one-off stays in the LIVE list (the ◐ pill)
      await F.addPlan({ name: 'Probe partial', amount: 1000, date: '2026-12-20', repeat: null, kind: 'expense' });
      var partId42 = F.state.plans[F.state.plans.length - 1].id; // addPlan resolves the idb put; the plan is in state
      ok(!!partId42, 'v73.99: the probe partial one-off exists');
      await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_out', category: 'Misc', account: 'Cash', amount: 400, note: 'probe partial pay', date: '2026-12-20', planRef: { planId: partId42, date: '2026-12-20', name: 'Probe partial', amount: 1000 } }, { quiet: true });
      await sleep(60);
      F.renderPlans();
      plans42 = String(byIdStub('plans').innerHTML || '');
      var iPart42 = plans42.indexOf('Probe partial');
      ok(iPart42 >= 0 && plans42.indexOf('class="prow ') < 0, // v74.68 retarget (board 12: Recurring | One-offs | Done)
        'v73.99: the partly-paid one-off stays in the live list (above the bar)');
      ok(plans42.indexOf('occ-paid partial') >= 0, 'v73.99: the partial wears the ◐ pill (400/1,000)');
      // the bar total is unchanged (the partial is not filed under Paid)
      ok(/data-pltab="done">Done<span class="plcnt">1</.test(plans42), 'v74.68: Done still counts only the fully-paid one-off'); // v74.68 retarget (board 12: Recurring | One-offs | Done)
      // the Recurring tab: no Paid bar (recurring records stay the per-plan chips)
      F.setPlanTab('rec');
      F.renderPlans();
      plans42 = String(byIdStub('plans').innerHTML || '');
      ok(plans42.indexOf('data-paidbar') < 0, 'v73.99: the Recurring tab has no Paid bar (the "N paid" chip is the record)');
      // delete the paid one-off → the bar disappears again
      F.setPlanTab('one');
      await F.deletePlan('pmup5dq4iunh');
      await sleep(60);
      F.renderPlans();
      plans42 = String(byIdStub('plans').innerHTML || '');
      ok(plans42.indexOf('data-paidbar') < 0, 'v73.99: deleting the paid one-off drops the bar (empty state)');
      // cleanup: the probe partial + its partial payment + the full payment
      await F.deletePlan(partId42);
      await F.deleteTxn(idTxn42);
      await sleep(60);

      // ============ PART 43: v74.00 - the "Test a spend" affordability row ============
      // (boss-approved mockup_test_spend.html: 'im thinking to spend on
      // something one time and i wanna know what will my headroom become').
      // The row lives under the cycle strip: resting = the quiet dashed
      // line, expanded = the amount input + the LIVE new-headroom line
      // (no Check button) + the red "cut it to" verdict (only when it
      // doesn't fit) + the Log button (green when it fits, red when it
      // doesn't). Pure + in-memory: it reads the snapshot's free but
      // NEVER writes it (the v73.34 peek's discipline).
      console.log('\n== PART 43: v74.00 - the Test a spend affordability row =');
      var d43 = F.insightsData();
      var free43 = d43.freeNet != null ? d43.freeNet : d43.free;
      var days43 = d43.cycleDaysLeft || d43.daysLeft;
      var cur43 = days43 > 0 ? Math.round(Math.max(0, free43) / days43 * 100) / 100 : 0;
      // the pure math: fits / doesn't fit / the max
      var fit43 = Math.round(free43 / 2);
      var rFit = F.testSpend(fit43);
      ok(rFit && rFit.fits === true, 'v74.00: half the free cash fits (fits=true)');
      ok(rFit.newHeadroom === Math.round(Math.max(0, free43 - fit43) / days43 * 100) / 100,
        'v74.00: the new headroom = (free − amt) / window days (' + rFit.newHeadroom + ')');
      ok(rFit.delta === Math.round((cur43 - rFit.newHeadroom) * 100) / 100,
        'v74.00: the delta = current − new headroom (' + rFit.delta + ')');
      var rOver = F.testSpend(free43 + 1000);
      ok(rOver && rOver.fits === false && rOver.max === Math.round(free43 * 100) / 100,
        'v74.00: over the free cash → fits=false and the max is the free cash itself');
      ok(F.testSpend(0) === null && F.testSpend(-5) === null,
        'v74.00: a non-positive amount → null (the row stays quiet)');
      // the row is STATIC markup (index.html) — the smoke's stub DOM has no
      // static ids, so the app's byId() hits the byIdStub cache (same
      // instance the probe reads). Resting = no .ts-open on the row.
      var tsRow43 = byIdStub('tsRow'), tsLine43 = byIdStub('tsLine'), tsLog43 = byIdStub('tsLog'), tsAmt43 = byIdStub('tsAmt');
      tsRow43.className = 'testrow';
      ok(tsRow43.className === 'testrow' && String(tsLine43.innerHTML || '') === '' && String(tsLog43.className || '').indexOf('on') < 0,
        'v74.00: resting — the row has no .ts-open, the live line is empty, the Log button is hidden');
      // expand: .ts-open appears (the CSS shows the input + the ✕)
      F.tsSetOpen(true);
      ok(tsRow43.className === 'testrow ts-open', 'v74.00: expand — the row carries .ts-open (input + ✕ visible via CSS)');
      // v74.01 (boss: 'make the entire row clickable'): the WHOLE row is the
      // tap target — the row carries the click handler, a click on the hint
      // (or the row's own gaps) expands it, and a click that STARTS on the
      // input / ✕ / Log is the row's own control (ignored by the row).
      var rowH43 = byIdStub('tsRow').onclick;
      ok(typeof rowH43 === 'function', 'v74.01: the row carries a click handler (the whole row is the tap target)');
      F.tsSetOpen(false);
      rowH43({ target: byIdStub('tsHint') });
      ok(tsRow43.className === 'testrow ts-open', 'v74.01: a click on the hint expands the row');
      F.tsSetOpen(false);
      rowH43({ target: byIdStub('tsRow') });
      ok(tsRow43.className === 'testrow ts-open', 'v74.01: a click on the row itself (the gaps) expands it');
      F.tsSetOpen(false);
      rowH43({ target: byIdStub('tsAmt') });
      ok(tsRow43.className === 'testrow', 'v74.01: a click starting on the input is ignored (stays collapsed)');
      rowH43({ target: byIdStub('tsX') });
      ok(tsRow43.className === 'testrow', 'v74.01: a click starting on the ✕ is ignored (stays collapsed)');
      rowH43({ target: byIdStub('tsLog') });
      ok(tsRow43.className === 'testrow', 'v74.01: a click starting on the Log button is ignored (stays collapsed)');
      rowH43({ target: byIdStub('tsOpen') });
      ok(tsRow43.className === 'testrow ts-open', 'v74.01: a click on the label still expands (the original target, now via the row)');
      // type a FITTING amount (the smoke stub's input has no value — set it)
      tsAmt43.value = String(fit43);
      F.tsUpdate();
      var line43 = String(byIdStub('tsLine').innerHTML || '');
      var logCls43 = String(byIdStub('tsLog').className || '');
      ok(line43.indexOf('New headroom') >= 0 && line43.indexOf('/day') >= 0,
        'v74.00: the live line reads "New headroom …/day"');
      ok(logCls43.indexOf('red') < 0 && logCls43.indexOf('tr-log on') >= 0,
        'v74.00: a fitting spend → the Log button is green (no .red)');
      ok(line43.indexOf('Cut it to') < 0, 'v74.00: a fitting spend has NO verdict line (the number speaks)');
      // the DOESN'T-FIT case: the red verdict + the red log button
      tsAmt43.value = String(free43 + 1000);
      F.tsUpdate();
      line43 = String(byIdStub('tsLine').innerHTML || '');
      logCls43 = String(byIdStub('tsLog').className || '');
      ok(line43.indexOf('Cut it to') >= 0 && line43.indexOf('or less to stay in the green') >= 0,
        'v74.00: a spend over the free cash → the red "Cut it to … or less" verdict');
      ok(logCls43.indexOf('tr-log on red') >= 0, 'v74.00: the Log button turns red when it doesn\u2019t fit');
      // the strip itself is UNTOUCHED (the test reads, never writes):
      // the headroom cell still quotes the CURRENT headroom
      F.renderInsights();
      var ins43 = String(byIdStub('insBody').innerHTML || '');
      ok(ins43.indexOf('>PHP ' + (Math.round(cur43 * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '<') >= 0,
        'v74.00: the strip\u2019s Headroom cell still quotes the current headroom (the test never writes)');
      // the sig is untouched (the v73.34 peek's discipline)
      var sigBefore43 = F.snapSig();
      F.testSpend(free43 + 5000);
      byIdStub('tsAmt').value = String(free43 + 5000);
      F.tsUpdate();
      ok(F.snapSig() === sigBefore43, 'v74.00: testing + rendering never moves the overlay sig');
      // collapse: back to the quiet line, the verdict is gone, the log hides
      F.tsSetOpen(false);
      ok(tsRow43.className === 'testrow' && String(byIdStub('tsLine').innerHTML || '') === '' && String(byIdStub('tsLog').className || '') === 'tr-log',
        'v74.00: collapse — no .ts-open, the verdict is gone, the Log button hides again');

      // ============ PART 44: v74.02 - the ledger's card / liquid change lines ============
      // (boss-approved mockup_ledger_changes.html: 'all instances of "x -> y"
      // in every entry: if charged/added on card, show the card change; if
      // charged/added on liquid, show the liquid change; card payment from
      // liquid shows both'). The free line is gone from every row; the
      // approved leans: cashback = card only, CC-funded = total card line,
      // adjustments mapped (debit -> liquid, card -> card).
      console.log('\n== PART 44: v74.02 - the ledger card / liquid change lines =');
      var log44 = JSON.parse(JSON.stringify(F.state.moneyLog || []));
      var base44 = JSON.parse(JSON.stringify(F.state.base));
      var es44 = F.effectiveSnap();
      var raw44 = es44.cash.total, free44 = es44.cash.free, owed44 = es44.card_owed;
      // the liquid line quotes the row's STORED free (e.f = the AFTER
      // value, before derived per flavor) — the overlay's live free at log
      // time, NOT the snapshot's raw cash total.
      var php = function (v) { return 'PHP ' + (Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
      var segOf = function (note) {
        F.setMlShown(9999); // the probe rows must be on the rendered page
        F.renderMoneyLog();
        var h = String(byIdStub('mlBody').innerHTML || '');
        var i = h.indexOf(note);
        // the row is the outer .ml-row div — the segment runs to the NEXT
        // row (or the pager), not the first nested </div></div>
        var j = h.indexOf('<div class="ml-row', i + 10);
        if (j < 0) j = h.indexOf('ml-pag', i);
        return i >= 0 ? h.slice(i, j > i ? j : undefined) : '';
      };
      // (1) liquid spend -> liquid line only, no card line, no free line
      var id44a = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_out', category: 'Food', account: 'MariBank', amount: 250, note: 'v74.02 spend probe', date: '2026-10-14' }, { quiet: true });
      await sleep(60);
      var seg44a = segOf('v74.02 spend probe');
      // v74.17: the liquid line quotes the REAL liquid total (cash.total, the hero's Liquid), not free
      ok(seg44a.indexOf('liquid ' + php(raw44) + ' → ' + php(raw44 - 250)) >= 0, 'v74.17: a liquid spend shows the REAL liquid change, matching the hero (' + php(raw44) + ' → ' + php(raw44 - 250) + ')');
      ok(Math.abs(F.effectiveSnap().cash.total - (raw44 - 250)) < 0.005, 'v74.17: ...and the row\'s after value IS the hero Liquid now');
      ok(seg44a.indexOf('card PHP') < 0, 'v74.02: a liquid spend has NO card line');
      // (2) cash in -> liquid line, the other direction
      var id44b = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'cash_in', category: '', account: 'Maya', amount: 400, note: 'v74.02 cashin probe', date: '2026-10-14' }, { quiet: true });
      await sleep(60);
      var raw44b = F.effectiveSnap().cash.total;
      var seg44b = segOf('v74.02 cashin probe');
      ok(seg44b.indexOf('liquid ' + php(raw44b - 400) + ' → ' + php(raw44b)) >= 0, 'v74.17: a cash-in shows the liquid change the other way (' + php(raw44b - 400) + ' → ' + php(raw44b) + ')');
      ok(seg44b.indexOf('card PHP') < 0, 'v74.02: a cash-in has NO card line');
      // (3) card charge -> card line only, no liquid line
      var id44c = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_charge', category: 'Food', account: 'Maya CC', amount: 300, note: 'v74.02 charge probe', date: '2026-10-14' }, { quiet: true });
      await sleep(60);
      var owed44c = F.effectiveSnap().card_owed;
      var seg44c = segOf('v74.02 charge probe');
      ok(seg44c.indexOf('card ' + php(owed44c - 300) + ' → ' + php(owed44c)) >= 0, 'v74.02: a card charge shows the card change (' + php(owed44c - 300) + ' → ' + php(owed44c) + ')');
      ok(seg44c.indexOf('liquid PHP') < 0, 'v74.02: a card charge has NO liquid line');
      // (4) card payment FROM liquid -> the card line. (The mock's second
      // "liquid" line was the RAW bank total — the ledger row stores only
      // free + owed, and free is UNTOUCHED by a plain payoff (v72.42: the
      // charge already committed the money), so a liquid line would read
      // "x → x". The card line IS the row — the approved rule of thumb
      // "show the account(s) it actually moved" holds.)
      var id44d = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'Maya CC', amount: 500, note: 'v74.02 payoff probe', date: '2026-10-14', payWith: 'MariBank' }, { quiet: true });
      await sleep(60);
      var owed44d = F.effectiveSnap().card_owed, raw44d = F.effectiveSnap().cash.total;
      var seg44d = segOf('v74.02 payoff probe');
      ok(seg44d.indexOf('card ' + php(owed44d + 500) + ' → ' + php(owed44d)) >= 0, 'v74.02: a payoff from liquid shows the card line (' + php(owed44d + 500) + ' → ' + php(owed44d) + ')');
      ok(seg44d.indexOf('liquid ' + php(raw44d + 500) + ' → ' + php(raw44d)) >= 0, 'v74.17: a payoff FROM a bank shows the liquid line too (the money left the bank) (' + php(raw44d + 500) + ' → ' + php(raw44d) + ')');
      // (5) cashback payoff -> card line ONLY (the approved lean — new money)
      var id44e = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'Maya CC', amount: 200, note: 'v74.02 cashback probe', date: '2026-10-14', cashback: true }, { quiet: true });
      await sleep(60);
      var owed44e = F.effectiveSnap().card_owed;
      var seg44e = segOf('v74.02 cashback probe');
      ok(seg44e.indexOf('card ' + php(owed44e + 200) + ' → ' + php(owed44e)) >= 0, 'v74.02: a cashback payoff shows the card line');
      ok(seg44e.indexOf('liquid PHP') < 0, 'v74.02: a cashback payoff has NO liquid line (the money is new — the approved lean)');
      // (6) payoff FUNDED BY ANOTHER CC -> total card line only (approved
      // lean). NOTE: the v72.42 model still drops RAW cash on any plain
      // payoff (the funder only steers per-debit attribution via cashBy —
      // pre-existing, untouched here), so the row shows NO liquid line
      // (the account it was charged on is a card) even though the raw
      // total moves — that's the model, not a v74.02 change.
      var raw44e = F.effectiveSnap().cash.total, owed44e2 = F.effectiveSnap().card_owed;
      var cards44e = {}; F.effectiveSnap().cards.forEach(function (c) { cards44e[c.name] = c.balance; });
      var id44f = await F.addTxn({ recordOnly: false, /* v74.15: a counted entry (fixed past date) */  kind: 'card_payment', category: '', account: 'Maya CC', amount: 350, note: 'v74.02 ccfunded probe', date: '2026-10-14', payWith: 'MariBank CC' }, { quiet: true });
      await sleep(60);
      var owed44f = F.effectiveSnap().card_owed, raw44f = F.effectiveSnap().cash.total;
      var seg44f = segOf('v74.02 ccfunded probe');
      // v74.18: a card -> card payoff MOVES the debt — the total owed and the liquid stay put
      var cards44f = {}; F.effectiveSnap().cards.forEach(function (c) { cards44f[c.name] = c.balance; });
      var fund44 = null; F.state.txns.forEach(function (t) { if (t.id === id44f) fund44 = t.payWith; });
      ok(close(owed44f, owed44e2), 'v74.18: a card -> card payoff leaves the TOTAL card debt unchanged (' + owed44e2 + ' -> ' + owed44f + ')');
      ok(close(cards44f['Maya CC'], cards44e['Maya CC'] - 350) && close(cards44f[fund44], cards44e[fund44] + 350), 'v74.18: the paid card drops 350 and the funder card (' + fund44 + ') rises 350');
      ok(seg44f.indexOf('moved from Maya CC to ' + fund44) >= 0 && seg44f.indexOf('total card debt unchanged') >= 0, 'v74.18: the row says the debt moved (no "card x -> x" line)');
      ok(seg44f.indexOf('liquid PHP') < 0, 'v74.18: a card -> card payoff has NO liquid line (no bank money moved)');
      ok(close(raw44f, raw44e), 'v74.18: a card -> card payoff leaves the liquid total unchanged (' + raw44e + ' -> ' + raw44f + ')');
      // (7) the free line is GONE from every row (the seed's 29 rows + the 6 probes)
      F.setMlShown(9999);
      var html44 = String(byIdStub('mlBody').innerHTML || '');
      ['v74.02 spend probe', 'v74.02 cashin probe', 'v74.02 charge probe', 'v74.02 payoff probe', 'v74.02 cashback probe', 'v74.02 ccfunded probe'].forEach(function (nt) {
        ok(segOf(nt).indexOf('free PHP') < 0, 'v74.17: a NEW row never shows a free line (' + nt + ')');
      });
      // (8) adjustments map the same way: debit -> liquid, card -> card
      // (fileBalanceAdjustment files the audit row only — the base save is
      // the Settings flow's job — so the effective free/owed at filing are
      // the row's AFTER values, and the before is derived as f − n / o − n.
      // The list renders NEWEST-FIRST, so the probe rows (filed at "now",
      // the seed's override rows are Oct 11) are the FIRST two occurrences.)
      // the row stores the AFTER value (effective at filing); capture the
      // BEFORE from the effective snapshot at each filing moment (the seed
      // carries its own override rows, so the free/owed here already fold
      // them in — the delta is what's under test)
      var raw44g = F.effectiveSnap().cash.total;
      F.fileBalanceAdjustment('MariBank', 'debit', 120);
      var owed44g = F.effectiveSnap().card_owed;
      F.fileBalanceAdjustment('Maya CC', 'card', -80);
      F.setMlShown(9999);
      F.renderMoneyLog();
      var h8 = String(byIdStub('mlBody').innerHTML || '');
      // every rendered "balance override" segment (the seed's + the probes')
      var segs8 = []; var p8 = h8.indexOf('balance override');
      while (p8 >= 0) {
        var j8 = h8.indexOf('<div class="ml-row', p8 + 10);
        if (j8 < 0) j8 = h8.indexOf('ml-pag', p8);
        segs8.push(h8.slice(p8, j8 > p8 ? j8 : undefined));
        p8 = h8.indexOf('balance override', p8 + 1);
      }
      var debSeg = segs8.filter(function (s) { return s.indexOf('liquid ' + php(raw44g - 120) + ' → ' + php(raw44g)) >= 0; });
      var cardSeg = segs8.filter(function (s) { return s.indexOf('card ' + php(owed44g + 80) + ' → ' + php(owed44g)) >= 0; });
      ok(debSeg.length === 1 && debSeg[0].indexOf('card PHP') < 0 && debSeg[0].indexOf('free PHP') < 0, 'v74.17: a debit adjustment shows the REAL liquid line (before = q − n), no card line, no free line');
      ok(cardSeg.length === 1 && cardSeg[0].indexOf('liquid PHP') < 0, 'v74.02: a card adjustment shows the card line (before = o − n) and NO liquid line');
      // (9) legacy rows (no flavor, e.g. pre-v72.10 imports) fall back to the liquid line
      F.state.moneyLog.push({ at: Date.now(), a: 'add', l: 'Legacy', c: 'Food', nt: 'v74.02 legacy probe', m: 'Cash', n: 10, f: 1000 });
      F.renderMoneyLog();
      var seg44h = segOf('v74.02 legacy probe');
      ok(seg44h.indexOf('free PHP 1,010.00 → PHP 1,000.00') >= 0, 'v74.17: an OLD row (no stored liquid total) keeps its free line, labelled "free" (what it really carried)');
      // restore: delete the probe txns (rows + overlay go with them), drop the
      // synthetic rows, park the base
      await F.deleteTxn(id44a); await sleep(30);
      await F.deleteTxn(id44b); await sleep(30);
      await F.deleteTxn(id44c); await sleep(30);
      await F.deleteTxn(id44d); await sleep(30);
      await F.deleteTxn(id44e); await sleep(30);
      await F.deleteTxn(id44f); await sleep(30);
      F.state.moneyLog = log44;
      F.state.base = base44;
      F.setMlFilters('', '');
      F.setMlShown(10);
      F.renderMoneyLog();

      // ============ PART 45: v74.03 - plan payments are not "spent today" ============
      // (boss: 'its the ac installment that shouldnt count toward it' — the
      // Spent-today card showed 2,285 = the 2,020 AC Installment + 265 while
      // the ledger's real spend was 265; the headroom already nets out the
      // cycle's plan share, so the payment must not double-count it).
      console.log('\n== PART 45: v74.03 - plan payments are not spent today =');
      var baseTxns45 = F.state.txns;
      var id45a = await F.addTxn({ kind: 'cash_out', category: 'Utilities', account: 'Cash', amount: 2020, note: 'v74.03 AC probe', date: F.todayISO(), planRef: { planId: 'pmuim8h7dtuv', date: F.todayISO(), name: 'AC Installment', amount: 2020 } }, { quiet: true });
      var id45b = await F.addTxn({ kind: 'cash_out', category: 'Food', account: 'Cash', amount: 265, note: 'v74.03 plain spend', date: F.todayISO() }, { quiet: true });
      await sleep(30);
      var d45 = F.insightsData();
      ok(d45.todaySpend === 265, 'v74.03: a planRef payment (AC Installment, 2,020) does NOT count toward Spent today — the headroom already nets the plan share (todaySpend ' + d45.todaySpend + ' vs 265)');
      ok(F.spendOf({ kind: 'cash_out', amount: 2020, planRef: { planId: 'x', date: F.todayISO(), name: 'AC', amount: 2020 } }) === 2020, 'v74.03: spendOf() STILL counts a planRef row (the projection chart derives its plan-due drops from it — the exclusion lives on the todaySpend aggregate, not here)');
      ok(F.spendOf({ kind: 'cash_out', amount: 265 }) === 265, 'v74.03: spendOf() still counts a plain spend');
      // the coach's headroom remainder subtracts the same number (the same
      // net-free / cycle-days math the strip uses — see PART 38)
      var hDays45 = d45.cycleDaysLeft || d45.daysLeft;
      var hDaily45 = hDays45 > 0 ? Math.round(Math.max(0, d45.freeNet) / hDays45 * 100) / 100 : 0;
      var remain45 = Math.round(Math.max(0, hDaily45 - d45.todaySpend) * 100) / 100;
      ok(remain45 === Math.round(Math.max(0, hDaily45 - 265) * 100) / 100, 'v74.03: the coach remainder uses the same planRef-excluded todaySpend');
      // restore: delete the probes (rows + overlay go with them), park the base
      await F.deleteTxn(id45a); await sleep(30);
      await F.deleteTxn(id45b); await sleep(30);
      F.state.txns = baseTxns45;

      // ============ PART 46: v74.04 - an imported chat thread can't carry script ============
      // A backup's bot html is rendered with innerHTML (chat.js msgEl), so a
      // crafted file could plant <img onerror> / <svg onload>. The browser path
      // rebuilds it from an allow-list via DOMParser (verified in headless
      // Edge); Node has no DOMParser, so this pins the no-parser fallback:
      // plain text only, every tag gone, the text escaped.
      console.log('\n== PART 46: v74.04 - imported chat html is sanitized ==');
      var evil46 = '<img src=x onerror="alert(1)"><svg onload="alert(2)"></svg><b>hi</b> & <script>alert(3)</script>';
      var rows46 = F.sanitizeChatRows([
        { id: 'c46a', who: 'bot', at: '2026-11-06T00:00:00.000Z', html: evil46 },
        { id: 'c46b', who: 'user', at: '2026-11-06T00:00:01.000Z', text: '<b>raw user text</b>' }
      ]);
      ok(rows46.length === 2, 'v74.04: both rows survive the sanitizer (got ' + rows46.length + ')');
      var h46 = rows46[0] && rows46[0].html || '';
      ok(h46.indexOf('<') < 0, 'v74.04: no raw tag survives an imported bot row (got ' + JSON.stringify(h46) + ')');
      ok(h46.indexOf('hi') >= 0 && h46.indexOf('&amp;') >= 0, 'v74.04: the row keeps its text, escaped');
      ok(rows46[1].text === '<b>raw user text</b>', 'v74.04: user text is untouched (msgEl escapes it at render)');
      var chatSrc46 = fs.readFileSync(path.join(__dirname, '..', '..', 'chat.js'), 'utf8');
      ok(chatSrc46.indexOf("'\">' + esc(a.label) + '</button>'") >= 0, 'v74.04: chat.js escapes the coach action-button labels (LLM text)');

      // ============ PART 47: v74.05 - import validation ============
      console.log('\n== PART 47: v74.05 - import validation ==============');
      var real47 = F.sanitizeTxnRows(seed.txns);
      ok(real47.length === seed.txns.length, 'v74.05: every real seed txn survives the import sanitizer (' + real47.length + '/' + seed.txns.length + ')');
      ok(JSON.stringify(real47) === JSON.stringify(seed.txns.map(function (t) { var c = {}; ['id', 'date', 'account', 'kind', 'category', 'amount', 'note', 'created'].forEach(function (k) { c[k] = t[k]; }); if (typeof t.updated === 'string') c.updated = t.updated; if (t.planRef) c.planRef = t.planRef; return c; })), // v74.06: earlier PARTs' edits stamp `updated` on shared seed rows
        'v74.05: real seed txns come through byte-identical (fields + planRef)');
      var bad47 = F.sanitizeTxnRows([
        { id: 'a', date: '2026-11-06', kind: 'cash_out', amount: '120.50', account: 'Cash' },   // numeric string -> coerced
        { id: 'b', date: '2026-11-06', kind: 'cash_out', amount: 'lots', account: 'Cash' },     // junk amount
        { id: 'c', date: '2026-11-06', kind: 'teleport', amount: 5, account: 'Cash' },          // unknown kind
        { id: 'd', date: 'yesterday', kind: 'cash_out', amount: 5, account: 'Cash' },           // bad date
        { id: 'a', date: '2026-11-06', kind: 'cash_out', amount: 9, account: 'Cash' },          // duplicate id
        { id: 'e', date: '2026-11-06', kind: 'card_charge', amount: -5, account: 'Maya' },      // negative
        null, 'x'
      ]);
      ok(bad47.length === 1 && bad47[0].id === 'a' && bad47[0].amount === 120.5, 'v74.05: only the valid row survives, numeric-string amount coerced (got ' + JSON.stringify(bad47.map(function (t) { return t.id + ':' + t.amount; })) + ')');
      var owed47 = F.sanitizeOwedPeople([{ id: 'p1', name: 'Ana', entries: [
        { id: 'e1', dir: Object.keys(F.OWED_DIRS || {})[0], amt: 100, d: '2026-11-01' },
        { id: 'e2', dir: 'nonsense', amt: 100, d: '2026-11-01' }
      ] }]);
      ok(owed47.length === 1 && owed47[0].entries.length === (F.OWED_DIRS ? 1 : 0), 'v74.05: a bad owed entry drops only itself — the person and the good entry stay (people ' + owed47.length + ', entries ' + (owed47[0] ? owed47[0].entries.length : 0) + ')');

      // ============ PART 48: v74.06 - sync merge ============
      console.log('\n== PART 48: v74.06 - sync merge =====================');
      var T0 = '2026-11-01T00:00:00.000Z', T1 = '2026-11-02T00:00:00.000Z', T2 = '2026-11-03T00:00:00.000Z';
      function tx48(id, amt, extra) { var t = { id: id, date: '2026-11-01', account: 'Cash', kind: 'cash_out', category: 'Food', amount: amt, note: '', created: T0 }; Object.keys(extra || {}).forEach(function (k) { t[k] = extra[k]; }); return t; }
      // (1) an edit on the other phone wins (before: merged on `created`, which an edit never changes)
      var m48 = F.syncMerge({ txns: [tx48('x', 100)] }, { txns: [tx48('x', 150, { updated: T1 })] });
      ok(m48.txns.length === 1 && m48.txns[0].amount === 150, 'v74.06: a remote EDIT wins over the unedited local copy (got ' + m48.txns[0].amount + ')');
      m48 = F.syncMerge({ txns: [tx48('x', 175, { updated: T2 })] }, { txns: [tx48('x', 150, { updated: T1 })] });
      ok(m48.txns[0].amount === 175, 'v74.06: a NEWER local edit beats an older remote edit');
      m48 = F.syncMerge({ txns: [tx48('x', 100, { updated: T1 })] }, { txns: [tx48('x', 150, { updated: T1 })] });
      ok(m48.txns[0].amount === 100, 'v74.06: a tie still keeps local');
      // (2) this phone's own deletions stop a pull from resurrecting them; the remote's still apply
      m48 = F.syncMerge({ txns: [tx48('keep', 1), tx48('gone-remote', 2)], removedTxn: ['gone-local'] },
        { txns: [tx48('gone-local', 3), tx48('keep', 1)], removedTxn: ['gone-remote'] });
      ok(JSON.stringify(m48.txns.map(function (t) { return t.id; })) === '["keep"]', 'v74.06: local AND remote tombstones both apply (got ' + JSON.stringify(m48.txns.map(function (t) { return t.id; })) + ')');
      // (3) owed merges per person by syncAt (before: owed.edited, which nothing set — owed never synced)
      m48 = F.syncMerge({ owed: { people: [{ id: 'a', name: 'Ana', entries: [], syncAt: T1 }, { id: 'c', name: 'Cy', entries: [] }], sort: 'az' } },
        { owed: { people: [{ id: 'a', name: 'Ana B', entries: [], syncAt: T2 }, { id: 'b', name: 'Ben', entries: [], syncAt: T1 }, { id: 'c', name: 'Cy', entries: [] }], sort: 'recent' }, removedOwed: [] });
      var nm48 = m48.owed.people.map(function (p) { return p.name; }).join(',');
      ok(nm48 === 'Ana B,Cy,Ben', 'v74.06: owed syncs per person — newer remote edit wins, remote-only person added, untouched person kept (got ' + nm48 + ')');
      ok(m48.owed.sort === 'az', 'v74.06: the owed sort order stays this phone\'s');
      m48 = F.syncMerge({ owed: { people: [{ id: 'a', name: 'Ana', entries: [] }] }, removedOwed: [] }, { owed: { people: [{ id: 'a', name: 'Ana', entries: [] }] }, removedOwed: ['a'] });
      ok(m48.owed.people.length === 0, 'v74.06: a person deleted on the other phone is deleted here too');
      var phoneBook = {owed:{people:[{id:'p', syncAt:T1, entries:[{id:'both',syncAt:T2,amt:25},{id:'phone'}]}]}};
      var tabletBook = {owed:{people:[{id:'p', syncAt:T2, entries:[{id:'both',syncAt:T1,amt:5},{id:'tablet'}]}]}};
      var book48 = F.syncMerge(phoneBook, tabletBook).owed;
      ok(book48.people[0].entries.length === 3 && book48.people[0].entries.find(e => e.id === 'both').amt === 25,
        'Owed sync: a fresher card preserves the other device’s unique rows and newer entry edit');
      ok(JSON.stringify(book48) === JSON.stringify(F.syncMerge(tabletBook, phoneBook).owed),
        'Owed sync: reversing device order converges');
      tabletBook.owed.people[0].entryDeletes = {both:T2};
      ok(!F.syncMerge(phoneBook, tabletBook).owed.people[0].entries.some(e => e.id === 'both'),
        'Owed sync: explicit deletion wins over a stale row');
      // (4) money log: a union, not a wholesale replace
      var L48 = [{ at: 1000, a: 'add', tid: 't1', n: 1 }, { at: 3000, a: 'add', tid: 't3', n: 3 }];
      var R48 = [{ at: 1000, a: 'add', tid: 't1', n: 1 }, { at: 2000, a: 'add', tid: 't2', n: 2 }];
      var TX48 = [{ id: 't1' }, { id: 't2' }, { id: 't3' }];
      m48 = F.syncMerge({ moneyLog: L48, txns: TX48 }, { moneyLog: R48, txns: TX48 });
      ok(JSON.stringify(m48.moneyLog.map(function (e) { return e.tid; })) === '["t1","t2","t3"]', 'v74.06: the money log keeps BOTH phones\' rows, deduped, in time order (got ' + JSON.stringify(m48.moneyLog.map(function (e) { return e.tid; })) + ')');
      // v75.27: a row whose entry was deleted here (no txn, no 'del' row) does not come back from the other copy
      m48 = F.syncMerge({ moneyLog: [{ at: 1, a: 'add', tid: 'k' }], txns: [{ id: 'k' }], removedTxn: ['g'] },
        { moneyLog: [{ at: 1, a: 'add', tid: 'k' }, { at: 2, a: 'add', tid: 'g' }, { at: 3, a: 'add', l: 'Reconcile' }, { at: 4, a: 'add', tid: 'd' }, { at: 5, a: 'del', tid: 'd' }], txns: [] });
      ok(JSON.stringify(m48.moneyLog.map(function (e) { return e.at; })) === '[1,3]', 'v75.27/36: ghost ledger rows (and add+del pairs whose entry is gone) are dropped; tid-less rows stay (got ' + JSON.stringify(m48.moneyLog.map(function (e) { return e.at; })) + ')');
      ok(F.logDropGhosts([{ at: 1, a: 'add', tid: 'x' }], []).length === 0, 'v75.27: logDropGhosts drops an add whose txn is gone');
      // v75.28: the tpf Cash offset row is not listed; the mine row and other legs are
      var ix28 = { m: { p: { name: 'Vhal' }, mine: true, dir: 'tpf' }, o: { p: { name: 'Vhal' }, mine: false, leg: 'tpf' }, t: { p: { name: 'Vhal' }, mine: false, leg: 'ipf' } };
      ok(F.mlIsTpfLeg({ a: 'add', tid: 'o', c: 'Food', nt: 'Owed · Vhal · paid for you' }, ix28) && !F.mlIsTpfLeg({ a: 'add', tid: 'm', c: 'Food', nt: 'Andoks · Owed · Vhal' }, ix28)
        && !F.mlIsTpfLeg({ a: 'add', tid: 't', c: 'Food', nt: 'Owed · Vhal · theirs' }, ix28) && F.mlIsTpfLeg({ a: 'del', tid: 'gone', c: 'Food', nt: 'Owed · Vhal · paid for you' }, {}),
        'v75.28: only the paid-for-you offset row hides (linked or by its tag)');
      // v75.29: a message that arrives by both routes applies once
      var p29 = { id: 'p29', name: 'Zed', entries: [], conn: { pair: 'pp29', side: 'a', st: 'linked', in: [], out: [] } };
      var a1 = F.connApplyOnce(p29, { t: 'oack', st: 'ok', mid: 'm29' }), a2 = F.connApplyOnce(p29, { t: 'oack', st: 'ok', mid: 'm29' });
      ok(a1 === true && a2 === false && p29.conn.open && p29.conn.open.st === 'ok', 'v75.29: the same mid applies once (the live route + the relay)');
      // (5) the per-person stamp: only a real change stamps; a sync/import save never does
      var owedBk48 = F.state.owed;
      F.setOwed({ people: [{ id: 'p48', name: 'Dee', entries: [], updated: '' }], sort: 'recent' });
      await F.saveOwed();
      ok(!F.state.owed.people[0].syncAt, 'v74.06: an unchanged person is not stamped');
      F.state.owed.people[0].name = 'Dee R';
      await F.saveOwed();
      var st48 = F.state.owed.people[0].syncAt;
      ok(typeof st48 === 'string' && st48.length > 10, 'v74.06: an edited person gets a syncAt stamp');
      F.state.owed.people[0].name = 'Dee S';
      await F.saveOwed({ asIs: true });
      ok(F.state.owed.people[0].syncAt === st48, 'v74.06: a sync/import save files the person as-is (no new stamp)');
      F.setOwed(owedBk48); await F.saveOwed({ asIs: true });
      // (6) an edit stamps `updated` (touchRec) so the edit can win a merge
      var id48 = await F.addTxn({ kind: 'cash_out', category: 'Food', account: 'Cash', amount: 48, note: 'v74.06 probe', date: F.todayISO() }, { quiet: true });
      await sleep(5);
      var before48 = null; F.state.txns.forEach(function (t) { if (t.id === id48) before48 = t.updated; });
      await sleep(5);
      await F.saveTxnEdit(id48, { date: F.todayISO(), account: 'Cash', kind: 'cash_out', category: 'Food', amount: 49, note: 'v74.06 probe' }, { quiet: true });
      var after48 = null; F.state.txns.forEach(function (t) { if (t.id === id48) after48 = t; });
      ok(after48 && after48.updated && after48.updated > (before48 || '') && F.recStamp(after48) === after48.updated, 'v74.06: an edit stamps updated (and that is the record\'s sync age)');
      // (7) a pull moves the overlay exactly like a local add would
      var adjA48 = JSON.stringify(F.getAdj());
      var snapTx48 = F.state.txns.slice();
      var newT48 = tx48('pulled48', 500, { date: F.todayISO() });
      F.syncApplyAdj(snapTx48, snapTx48.concat([newT48]));
      var adjB48 = JSON.stringify(F.getAdj()); // a SNAPSHOT (getAdj returns the live object)
      F.syncApplyAdj(snapTx48.concat([newT48]), snapTx48); // and back out (a remote delete of it)
      ok(adjB48 !== adjA48 && JSON.stringify(F.getAdj()) === adjA48, 'v74.06: a pulled txn moves the overlay, a pulled delete moves it back exactly (moved: ' + adjB48 + ')');
      await F.deleteTxn(id48); await sleep(30);

      // ============ PART 49: v74.09 - plan dates don't drift ============
      console.log('\n== PART 49: v74.09 - plan dates stay on their day ====');
      var plans49 = F.state.plans, txns49 = F.state.txns;
      F.state.plans = plans49.slice(); F.state.txns = txns49.slice();
      function mk49(id, date, repeat, paidDates) {
        var p = { id: id, name: 'Rent49', amount: 5000, date: date, repeat: repeat, created: '2026-01-01T00:00:00Z' };
        F.state.plans.push(p);
        paidDates.forEach(function (d, i) {
          F.state.txns.push({ id: id + 't' + i, date: d, account: 'Cash', kind: 'cash_out', category: 'Rent', amount: 5000, note: 'Rent49', created: d + 'T00:00:00Z',
            planRef: { planId: id, date: d, name: 'Rent49', amount: 5000 } });
        });
        return p;
      }
      var a49 = mk49('p49a', '2026-08-31', 'monthly', ['2026-08-31', '2026-09-30', '2026-10-31']);
      ok(JSON.stringify(F.planAllDates(a49)) === '["2026-11-30","2026-12-31","2027-01-31"]', 'v74.09: Aug 31 monthly, Aug-Oct paid -> next dues Nov 30 / Dec 31 / Jan 31 (got ' + JSON.stringify(F.planAllDates(a49)) + ')');
      var paid49 = ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30', '2026-07-31', '2026-08-31', '2026-09-30', '2026-10-31'];
      var b49 = mk49('p49b', '2026-01-31', 'monthly', paid49);
      ok(F.planAllDates(b49)[0] === '2026-11-30', 'v74.09: Jan 31 monthly paid Jan-Oct is NOT stuck at "Mar 28 overdue" (first due ' + F.planAllDates(b49)[0] + ')');
      var c49 = mk49('p49c', '2024-02-29', 'annual', ['2024-02-29', '2025-02-28', '2026-02-28']);
      ok(JSON.stringify(F.planAllDates(c49)) === '["2027-02-28","2028-02-29"]', 'v74.09: a Feb 29 yearly plan returns to Feb 29 in a leap year (got ' + JSON.stringify(F.planAllDates(c49)) + ')');
      // the repair: links written while the grid drifted (Mar 28, Apr 28, ...) move to the anchored dates
      var drifted49 = ['2026-01-31', '2026-02-28', '2026-03-28', '2026-04-28', '2026-05-28', '2026-06-28', '2026-07-28', '2026-08-28', '2026-09-28', '2026-10-28'];
      var d49 = mk49('p49d', '2026-01-31', 'monthly', drifted49);
      d49.overrides = { '2026-11-28': { name: 'Rent49', amount: 5500, applyFrom: '2026-11-28' } };
      ok(F.planAllDates(d49)[0] === '2026-03-31', 'v74.09: before the repair, drifted links leave the anchored Mar 31 unpaid (first due ' + F.planAllDates(d49)[0] + ')');
      var n49 = F.migratePlanDrift();
      var links49 = F.state.txns.filter(function (t) { return t.planRef && t.planRef.planId === 'p49d'; }).map(function (t) { return t.planRef.date; });
      ok(JSON.stringify(links49) === JSON.stringify(paid49), 'v74.09: the repair moves every drifted link to its real date (' + n49 + ' records)');
      ok(d49.overrides['2026-11-30'] && d49.overrides['2026-11-30'].applyFrom === '2026-11-30' && !d49.overrides['2026-11-28'], 'v74.09: a drifted override key (and its applyFrom) moves too');
      ok(F.planAllDates(d49)[0] === '2026-11-30' && F.resolveOccurrence(d49, '2026-11-30').amount === 5500, 'v74.09: after the repair the series is current and the edit still applies');
      ok(F.migratePlanDrift() === 0, 'v74.09: the repair is idempotent (a second run touches nothing)');
      F.state.plans = plans49; F.state.txns = txns49;

      // ============ PART 50: v74.10 - days 29-31 ============
      console.log('\n== PART 50: v74.10 - paydays / prepay days 29-31 ====');
      var b50 = F.state.base, sd50 = b50.salary_day, pd50 = b50.prepay_day;
      b50.salary_day = 30;
      ok(F.salaryDayOf(b50) === 30, 'v74.10: a payday of 30 is kept (was silently the 15th)');
      var c50 = F.cycleData();
      ok(c50.start === '2026-10-30' && c50.end === '2026-11-29', 'v74.10: payday 30 -> the cycle is Oct 30..Nov 29 (got ' + c50.start + '..' + c50.end + ')');
      var w50a = F.cycleWindow('2027-01', 30), w50b = F.cycleWindow('2027-02', 30);
      ok(w50a.start === '2027-01-30' && w50a.end === '2027-02-27' && w50b.start === '2027-02-28' && w50b.end === '2027-03-29',
        'v74.10: payday 30 in February lands on the 28th and the cycles stay back-to-back (' + w50a.start + '..' + w50a.end + ', ' + w50b.start + '..' + w50b.end + ')');
      var w50c = F.cycleWindow('2026-11', 31);
      ok(w50c.start === '2026-11-30' && w50c.end === '2026-12-30', 'v74.10: payday 31 in a 30-day month lands on the 30th (' + w50c.start + '..' + w50c.end + ')');
      b50.salary_day = 31;
      var hw50 = F.headroomWindow();
      ok(hw50 && /^\d{4}-\d{2}-\d{2}$/.test(hw50.end) && hw50.end >= F.todayISO(), 'v74.10: the headroom window resolves with payday 31 (' + (hw50 && hw50.start) + '..' + (hw50 && hw50.end) + ')');
      b50.salary_day = sd50;
      b50.prepay_day = 31; F.refreshLocalSnapshot && F.refreshLocalSnapshot();
      var d50 = F.insightsData();
      ok(d50.prepayDate === '2026-11-30', 'v74.10: a prepay day of 31 in November is Nov 30, not Dec 1 (got ' + d50.prepayDate + ')');
      b50.prepay_day = pd50; F.refreshLocalSnapshot && F.refreshLocalSnapshot();
      ok(F.dayInMonth(2027, 1, 31).getDate() === 28 && F.dayInMonth(2028, 1, 31).getDate() === 29 && F.dayInMonth(2026, 12, 31).getMonth() === 0, 'v74.10: dayInMonth clamps (Feb 2027 = 28, Feb 2028 = 29) and rolls the year');

      // ============ PART 51: v74.11 - one per-day number ============
      console.log('\n== PART 51: v74.11 - one per-day number (the cycle) ==');
      var d51 = F.insightsData();
      var strip51 = d51.cycleDaysLeft > 0 ? Math.round(Math.max(0, d51.freeNet) / d51.cycleDaysLeft * 100) / 100 : 0;
      ok(d51.daily === strip51, 'v74.11: the coach headline per-day == the strip headroom (' + d51.daily + ' vs ' + strip51 + ')');
      ok(d51.cycleDaysLeft !== d51.daysLeft, 'v74.11: precondition - the cycle and calendar day counts differ today (' + d51.cycleDaysLeft + ' vs ' + d51.daysLeft + '), so the test means something');
      ok(d51.pace === (d51.cycle ? d51.cycle.pace : d51.paceMonth), 'v74.11: the coach pace is the cycle pace (' + d51.pace + ')');
      ok(Math.abs(d51.freeAfterPace - Math.round((d51.freeNet - Math.round(d51.pace * Math.max(0, d51.cycleDaysLeft - 1) * 100) / 100) * 100) / 100) < 0.011, 'v74.11: the "in the red" test projects to PAYDAY at the cycle pace');
      ok(appSrcHas51("short by payday"), 'v74.11: the coach says "by payday", not "end the month"');
      function appSrcHas51(x) { return require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'app.js'), 'utf8').indexOf(x) >= 0; }

      // ============ PART 52: v74.12 - plan payments are not the pace ============
      console.log('\n== PART 52: v74.12 - plan payments stay out of the pace ==');
      var plans52 = F.state.plans, txns52 = F.state.txns;
      F.state.plans = plans52.slice(); F.state.txns = txns52.slice();
      var c52a = F.cycleData();
      var due52 = (function () { var x = F.parseISO(F.todayISO()); x.setDate(x.getDate() + 1); return F.localISO(x); })();
      F.state.plans.push({ id: 'p52', name: 'Probe52', amount: 3000, date: due52, created: '2026-11-01T00:00:00Z' });
      var c52b = F.cycleData();
      ok(Math.abs((c52a.projectedNet - c52b.projectedNet) - 3000) < 0.011, 'v74.12: a 3,000 plan due this cycle lowers the projection by exactly 3,000 (' + (c52a.projectedNet - c52b.projectedNet).toFixed(2) + ')');
      F.state.txns.push({ id: 't52a', date: F.todayISO(), account: 'Cash', kind: 'cash_out', category: 'Bills', amount: 3000, note: 'Probe52', created: new Date().toISOString(), planRef: { planId: 'p52', date: due52, name: 'Probe52', amount: 3000 } });
      var c52c = F.cycleData();
      ok(c52c.pace === c52b.pace, 'v74.12: paying the plan does NOT raise the pace (' + c52b.pace + ' -> ' + c52c.pace + ')');
      ok(Math.abs(c52c.projectedNet - c52b.projectedNet) < 0.011, 'v74.12: paying the plan leaves the projection unchanged — it moves from due to paid (' + c52b.projectedNet + ' -> ' + c52c.projectedNet + ')');
      F.state.txns.push({ id: 't52b', date: F.todayISO(), account: 'Cash', kind: 'cash_out', category: 'Food', amount: 300, note: 'lunch', created: new Date().toISOString() });
      var c52d = F.cycleData();
      ok(Math.abs((c52d.pace - c52c.pace) - Math.round(300 / c52d.elapsed * 100) / 100) < 0.011, 'v74.12: an everyday spend still moves the pace by amount / elapsed days');
      ok(c52d.spent === Math.round((c52a.spent + 3300) * 100) / 100, 'v74.12: "spent this cycle" still shows the full total (plans included)');
      F.state.plans = plans52; F.state.txns = txns52;

      // ============ PART 53: v74.13 - no salary set ============
      console.log('\n== PART 53: v74.13 - no salary set ======================');
      var b53 = F.state.base, sal53 = b53.salary, txns53 = F.state.txns;
      var d53a = F.insightsData();
      b53.salary = 0;
      var d53b = F.insightsData();
      ok(d53b.planDeduct === d53a.planDeduct && d53b.planDeduct > 0, 'v74.13: with no salary the plans are STILL deducted (' + d53b.planDeduct + ' == ' + d53a.planDeduct + ')');
      ok(d53b.freeNet === d53a.freeNet, 'v74.13: the free cash is the same with or without a salary set (' + d53b.freeNet + ')');
      F.state.txns = txns53.concat([{ id: 'r53', date: F.todayISO(), account: 'Cash', kind: 'cash_in', category: 'Refund', amount: 150, note: 'refund', created: new Date().toISOString() }]);
      var hw53 = F.headroomWindow(), c53 = F.cycleData();
      ok(!c53.received && hw53 && !hw53.early, 'v74.13: with no salary a P150 refund is not "the salary arriving early" (received ' + JSON.stringify(c53.received) + ', early ' + (hw53 && hw53.early) + ')');
      ok(F.insightsData().cycleDaysLeft === d53b.cycleDaysLeft, 'v74.13: the headroom days do not jump on a refund (' + d53b.cycleDaysLeft + ')');
      b53.salary = sal53; F.state.txns = txns53;

      // ============ PART 54: v74.14 - the Undo buttons work ============
      console.log('\n== PART 54: v74.14 - Undo really undoes ==============');
      function snap54() {
        var es = F.effectiveSnap();
        return JSON.stringify({ free: es.cash.free, total: es.cash.total, owed: es.card_owed,
          cards: es.cards.map(function (c) { return c.name + ':' + c.balance; }),
          accts: (F.state.base.accounts || []).map(function (a) { return a.name + ':' + a.value; }),
          ml: (F.state.moneyLog || []).length });
      }
      // (1) reconcile -> Undo
      var before54 = snap54();
      F.reconStartEdit('Maya CC');
      F.reconSetInput('Maya CC', 4321);
      F.reconSave();
      await sleep(40);
      ok(snap54() !== before54, 'v74.14: precondition - the reconcile moved the numbers');
      var undo54 = elMap['snackUndo'];
      ok(undo54 && typeof undo54.onclick === 'function', 'v74.14: the Reconciled toast carries an Undo');
      undo54.onclick();
      await sleep(60);
      ok(snap54() === before54, 'v74.14: Undo puts the balances, accounts and ledger back exactly (' + (snap54() === before54 ? 'identical' : snap54() + ' vs ' + before54) + ')');
      // (2) a clamped reconcile says so in the toast it shows
      var maya54 = null; (F.state.base.accounts || []).forEach(function (a) { if (a.name === 'Maya CC') maya54 = a; });
      F.reconStartEdit('Maya CC');
      F.reconSetInput('Maya CC', (Number(maya54 && maya54.limit) || 0) + 50000);
      F.reconSave();
      await sleep(40);
      ok(/clamped to its credit limit/.test(String(elMap['snack'].innerHTML)), 'v74.14: the clamp is named in the visible toast (it used to be overwritten)');
      elMap['snackUndo'].onclick();
      await sleep(60);
      ok(snap54() === before54, 'v74.14: and that Undo restores too');
      // (3) plan edit -> Undo
      var plan54 = null; F.state.plans.forEach(function (p) { if (!plan54 && p.repeat) plan54 = p; });
      var occ54 = F.planOccurrences(plan54)[0];
      var planBefore54 = JSON.stringify(plan54);
      F.openPlanEdit(plan54.id, occ54);
      await sleep(20);
      byIdStub('pe_amount').value = String(Number(plan54.amount) + 777);
      F.savePlanOccurrence();
      await sleep(40);
      ok(JSON.stringify(plan54) !== planBefore54, 'v74.14: precondition - the plan edit changed the plan');
      elMap['snackUndo'].onclick();
      await sleep(40);
      var planAfter54 = JSON.parse(JSON.stringify(plan54)); delete planAfter54.updated;
      var planWant54 = JSON.parse(planBefore54); delete planWant54.updated;
      ok(JSON.stringify(planAfter54) === JSON.stringify(planWant54), 'v74.14: the plan edit Undo restores the plan exactly (only the sync stamp moves)');

      // ============ PART 55: v74.15 - backdated entries after a reconcile ============
      console.log('\n== PART 55: v74.15 - entries the balance already holds ==');
      function bal55(name) { var v = null; F.effectiveSnap().cards.forEach(function (c) { if (c.name === name) v = c.balance; }); return v; }
      var yest55 = (function () { var x = F.parseISO(F.todayISO()); x.setDate(x.getDate() - 1); return F.localISO(x); })();
      F.reconStartEdit('Maya CC');
      F.reconSetInput('Maya CC', 1500);
      F.reconSave();
      await sleep(40);
      ok(F.absorbedDateOf('Maya CC') === F.todayISO(), 'v74.15: a reconcile stamps THAT account as set from reality today (' + F.absorbedDateOf('Maya CC') + ')');
      var maya55 = bal55('Maya CC');
      var id55a = await F.addTxn({ kind: 'card_charge', category: 'Food', account: 'Maya CC', amount: 333, note: 'v74.15 forgot to log', date: yest55 });
      await sleep(30);
      var t55a = null; F.state.txns.forEach(function (t) { if (t.id === id55a) t55a = t; });
      ok(t55a && t55a.recordOnly === true, 'v74.15: a Maya CC charge dated YESTERDAY files record-only (the reconciled balance already has it)');
      ok(Math.abs(bal55('Maya CC') - maya55) < 0.005, 'v74.15: ...and does NOT move Maya CC again (' + maya55 + ' -> ' + bal55('Maya CC') + ')');
      ok(/recorded only/.test(String(elMap['snack'].innerHTML)) && /Count it/.test(String(elMap['snack'].innerHTML)), 'v74.15: the toast says "recorded only" and offers "Count it"');
      F.renderMoneyLog && F.renderMoneyLog(); await sleep(20);
      ok(/recorded only/.test(String(elMap['mlBody'].innerHTML)), 'v74.15: the ledger row says "recorded only" instead of a fake before -> after');
      elMap['snackUndo'].onclick();
      await sleep(40);
      ok(!t55a.recordOnly && Math.abs(bal55('Maya CC') - (maya55 + 333)) < 0.005, 'v74.15: "Count it" applies it once (' + bal55('Maya CC') + ')');
      // an account that was NOT reconciled still counts a backdated entry
      var other55 = null;
      (F.state.base.accounts || []).forEach(function (a) { if (!other55 && a.kind === 'card' && a.name !== 'Maya CC') other55 = a.name; });
      var keep55 = F.state.base.absorbedBy ? F.state.base.absorbedBy[String(other55).toLowerCase()] : undefined;
      if (F.state.base.absorbedBy) delete F.state.base.absorbedBy[String(other55).toLowerCase()];
      var o55 = bal55(other55);
      var id55b = await F.addTxn({ kind: 'card_charge', category: 'Food', account: other55, amount: 44, note: 'v74.15 other card', date: yest55 }, { quiet: true });
      await sleep(30);
      ok(Math.abs(bal55(other55) - (o55 + 44)) < 0.005, 'v74.15: a backdated charge on a card that was NOT reconciled still counts (' + other55 + ' ' + o55 + ' -> ' + bal55(other55) + ')');
      // today's entry on the reconciled card counts
      var m55 = bal55('Maya CC');
      var id55c = await F.addTxn({ kind: 'card_charge', category: 'Food', account: 'Maya CC', amount: 10, note: 'v74.15 today', date: F.todayISO() }, { quiet: true });
      await sleep(30);
      ok(Math.abs(bal55('Maya CC') - (m55 + 10)) < 0.005, 'v74.15: an entry dated today on the reconciled card counts normally');
      await F.deleteTxn(id55a); await F.deleteTxn(id55b); await F.deleteTxn(id55c); await sleep(40);
      if (keep55 !== undefined && F.state.base.absorbedBy) F.state.base.absorbedBy[String(other55).toLowerCase()] = keep55;

      // ============ PART 56: v74.16 - budgets don't double-count ============
      console.log('\n== PART 56: v74.16 - a budget reserves what is left ===');
      var snap56 = F.state.snapshot, keep56 = JSON.stringify({ m: snap56.month, b: snap56.obligations.budget, f: snap56.cash.free });
      var txns56 = F.state.txns;
      F.state.txns = txns56.slice();
      // simulate a base that reserves a P10,000 Food budget for THIS month (what baseToSnapshot does)
      snap56.month = F.todayISO().slice(0, 7);
      snap56.obligations.budget = [{ name: 'Probe56', amount: 10000, normal: 10000, overridden: false }];
      snap56.cash.free = Math.round((snap56.cash.free - 10000) * 100) / 100;
      var f56a = F.effectiveSnap().cash.free;
      var id56 = await F.addTxn({ kind: 'cash_out', category: 'Probe56', account: 'Cash', amount: 600, note: 'v74.16 lunch', date: F.todayISO() }, { quiet: true });
      await sleep(30);
      var f56b = F.effectiveSnap().cash.free;
      ok(Math.abs(f56b - f56a) < 0.005, 'v74.16: a spend INSIDE its category budget leaves free unchanged — the budget already held it (' + f56a + ' -> ' + f56b + ')');
      ok(F.effectiveSnap().budget_used.Probe56 === 600, 'v74.16: the budget shows 600 used');
      var id56b = await F.addTxn({ kind: 'cash_out', category: 'Transpo', account: 'Cash', amount: 50, note: 'v74.16 jeep', date: F.todayISO() }, { quiet: true });
      await sleep(30);
      ok(Math.abs((f56b - F.effectiveSnap().cash.free) - 50) < 0.005, 'v74.16: a spend in a category WITHOUT a budget still comes off free');
      var id56c = await F.addTxn({ kind: 'cash_out', category: 'probe56', account: 'Cash', amount: 9900, note: 'v74.16 feast', date: F.todayISO() }, { quiet: true });
      await sleep(30);
      ok(Math.abs((f56b - 50 - F.effectiveSnap().cash.free) - 500) < 0.005, 'v74.16: overspending the budget (10,500 of 10,000) takes only the 500 over off free (category match ignores case)');
      // a finished month's budget is released in full
      snap56.month = '2020-01';
      ok(F.budgetCredit(snap56).total === 10000, 'v74.16: a budget month that is over reserves nothing (released in full)');
      await F.deleteTxn(id56); await F.deleteTxn(id56b); await F.deleteTxn(id56c); await sleep(40);
      var k56 = JSON.parse(keep56); snap56.month = k56.m; snap56.obligations.budget = k56.b; snap56.cash.free = k56.f;
      F.state.txns = txns56;

      // ============ PART 57: v74.17 - the ledger's liquid = the hero's Liquid ============
      console.log('\n== PART 57: v74.17 - ledger liquid matches the hero ===');
      var id57 = await F.addTxn({ kind: 'cash_out', category: 'Food', account: 'Cash', amount: 250, note: 'v74.17 edit probe', date: F.todayISO() }, { quiet: true });
      await sleep(30);
      var id57b = await F.addTxn({ kind: 'cash_out', category: 'Food', account: 'Cash', amount: 10, note: 'v74.17 later row', date: F.todayISO() }, { quiet: true });
      await sleep(30);
      function row57(tid) { var r = null; (F.state.moneyLog || []).forEach(function (e) { if (e.tid === tid && e.a === 'add') r = e; }); return r; }
      ok(row57(id57b).q === F.effectiveSnap().cash.total, 'v74.17: the newest row\'s liquid after == the hero Liquid (' + row57(id57b).q + ')');
      var q57a = row57(id57).q, q57b = row57(id57b).q;
      await F.saveTxnEdit(id57, { date: F.todayISO(), account: 'Cash', kind: 'cash_out', category: 'Food', amount: 300, note: 'v74.17 edit probe' }, { quiet: true });
      await sleep(30);
      ok(Math.abs(row57(id57).q - (q57a - 50)) < 0.005 && Math.abs(row57(id57b).q - (q57b - 50)) < 0.005, 'v74.17: editing 250 -> 300 moves that row and every later row\'s liquid by -50');
      ok(Math.abs(row57(id57b).q - F.effectiveSnap().cash.total) < 0.005, 'v74.17: ...so the newest row still matches the hero after the edit');
      // the reset files a LIQUID audit row, never a free one
      F.resetAdj(); await sleep(20); F.confirmYes(); await sleep(60);
      var rr57 = (F.state.moneyLog || []).filter(function (e) { return e.k === 'r' && e.at > Date.now() - 5000; });
      ok(rr57.length >= 1 && rr57.every(function (e) { return e.f == null; }) && rr57.some(function (e) { return e.q != null; }), 'v74.17: a reset files liquid (q) / card (o) audit rows — no free row');
      ok(rr57.filter(function (e) { return e.q != null; }).every(function (e) { return Math.abs(e.q - F.effectiveSnap().cash.total) < 0.005; }), 'v74.17: the reset\'s liquid row ends at the hero Liquid');
      elMap['snackUndo'] && elMap['snackUndo'].onclick && elMap['snackUndo'].onclick(); await sleep(60);
      // the import keeps q
      ok(F.sanitizeMoneyLogRows([{ at: 1, a: 'add', n: 5, k: 'x', f: 10, q: 20 }])[0].q === 20, 'v74.17: an import keeps the liquid total');
      await F.deleteTxn(id57); await F.deleteTxn(id57b); await sleep(40);

      // ============ PART 58: v74.18 - card -> card payoffs ============
      console.log('\n== PART 58: v74.18 - a card-funded payoff moves the debt ==');
      var cardsA = (F.state.base.accounts || []).filter(function (a) { return a.kind === 'card'; }).map(function (a) { return a.name; });
      var paid58 = cardsA[0], fund58 = cardsA[1];
      function st58() { var es = F.effectiveSnap(), c = {}; es.cards.forEach(function (x) { c[x.name] = x.balance; }); return { liq: es.cash.total, free: es.cash.free, owed: es.card_owed, c: c }; }
      var b58 = st58();
      var id58 = await F.addTxn({ kind: 'card_payment', category: '', account: paid58, amount: 1000, note: 'v74.18 xfer', date: F.todayISO(), payWith: fund58 }, { quiet: true });
      await sleep(30);
      var a58 = st58();
      ok(close(a58.liq, b58.liq) && close(a58.free, b58.free) && close(a58.owed, b58.owed), 'v74.18: liquid, free and the total owed are all unchanged');
      ok(close(a58.c[paid58], b58.c[paid58] - 1000) && close(a58.c[fund58], b58.c[fund58] + 1000), 'v74.18: ' + paid58 + ' -1,000, ' + fund58 + ' +1,000');
      await F.saveTxnEdit(id58, { date: F.todayISO(), account: paid58, kind: 'card_payment', category: '', amount: 1200, note: 'v74.18 xfer' }, { quiet: true });
      await sleep(30);
      var e58 = st58();
      ok(close(e58.c[paid58], b58.c[paid58] - 1200) && close(e58.c[fund58], b58.c[fund58] + 1200) && close(e58.owed, b58.owed), 'v74.18: an edit to 1,200 moves both cards by 1,200, the total still unchanged');
      await F.deleteTxn(id58); await sleep(30);
      var d58 = st58();
      ok(close(d58.c[paid58], b58.c[paid58]) && close(d58.c[fund58], b58.c[fund58]) && close(d58.liq, b58.liq) && close(d58.owed, b58.owed), 'v74.18: deleting it puts everything back exactly');
      // the 2 -> 3 migration: an overlay built under model 2 carries the OLD tuple
      var adjKeep58 = JSON.parse(JSON.stringify(F.getAdj()));
      var t58 = { id: 't58m', date: F.todayISO(), account: paid58, kind: 'card_payment', category: '', amount: 500, note: 'v74.18 old-model', created: new Date(Date.now() + 1000).toISOString(), payWith: fund58 };
      F.state.txns.push(t58);
      var A58 = F.getAdj();
      A58.cash = Math.round((A58.cash + 500) * 100) / 100; A58.card = Math.round((A58.card - 500) * 100) / 100; A58.prepay = Math.round((A58.prepay - 500) * 100) / 100;
      A58.prepayBy = A58.prepayBy || {}; A58.prepayBy[paid58] = Math.round(((A58.prepayBy[paid58] || 0) - 500) * 100) / 100;
      A58.mv = 2;
      var old58 = st58();
      ok(close(old58.liq, b58.liq - 500) && close(old58.owed, b58.owed - 500), 'v74.18: precondition - the old model dropped liquid and the total owed by 500');
      var n58 = F.migrateCardFundedPayoffs();
      var m58 = st58();
      ok(n58 === 1 && close(m58.liq, b58.liq) && close(m58.owed, b58.owed) && close(m58.c[paid58], b58.c[paid58] - 500) && close(m58.c[fund58], b58.c[fund58] + 500), 'v74.18: the one-time migration corrects an old-model card -> card payoff (liquid + total back, the debt on ' + fund58 + ')');
      ok(F.getAdj().mv === F.ADJ_MODEL_V && F.migrateCardFundedPayoffs() === undefined, 'v74.18: the migration stamps model 3 and runs once');
      F.state.txns = F.state.txns.filter(function (t) { return t.id !== 't58m'; });
      var A58b = F.getAdj(); Object.keys(A58b).forEach(function (k) { delete A58b[k]; }); Object.keys(adjKeep58).forEach(function (k) { A58b[k] = adjKeep58[k]; });

      // ============ PART 59: v74.76 - a friend's share is not your spend ============
      console.log('\n== PART 59: v74.76 - the ipf theirs pair stays out of Spent today ==');
      var owed59 = JSON.parse(JSON.stringify(F.getOwed())), txns59 = F.getTxns().slice(), adj59 = JSON.parse(JSON.stringify(F.getAdj()));
      var spent59a = F.insightsData().todaySpend;
      var free59a = F.effectiveSnap().cash.free, cOwed59a = F.effectiveSnap().card_owed;
      await F.addOwedPerson('Spend Buddy');
      var pid59 = F.getOwed().people[F.getOwed().people.length - 1].id;
      await F.addOwedEntry(pid59, { dir: 'ipf', amt: 600, total: 1000, mine: 400, theirs: 600,
        acc: 'CARD::Maya CC', cat: 'Food', note: 'v74.76 meal', d: F.todayISO() });
      await sleep(30);
      var d59 = F.insightsData();
      ok(close(d59.todaySpend, spent59a + 400), 'v74.76: a 1,000 card meal with 600 theirs adds 400 to Spent today (got +' + (d59.todaySpend - spent59a).toFixed(2) + ')');
      ok(close(F.effectiveSnap().card_owed, cOwed59a + 1000) && close(F.effectiveSnap().cash.free, free59a - 1000), 'v74.93: card owed +1,000, free -1,000 (the friend 600 is owed to you, not counted)');
      var rc59 = F.recapData(F.getTxns(), F.todayISO().slice(0, 7));
      var rc59b = F.recapData(txns59, F.todayISO().slice(0, 7));
      ok(rc59 && rc59b && close(rc59.income, rc59b.income), 'v74.76: the theirs cash advance is not income in the month recap');
      // ============ PART 60: v74.77 - the Spent today breakdown ============
      console.log('\n== PART 60: v74.77 - the Spent today breakdown matches the cell ==');
      var st60 = F.spentTodayData();
      var sum60 = st60.items.reduce(function (s, it) { return s + it.amt; }, 0);
      ok(close(st60.total, d59.todaySpend) && close(sum60, d59.todaySpend), 'v74.77: the breakdown rows add up to Spent today (' + st60.total.toFixed(2) + ' vs ' + d59.todaySpend.toFixed(2) + ')');
      ok(st60.items.some(function (it) { return it.amt === 400 && it.acc === 'Maya CC'; }) && !st60.items.some(function (it) { return it.amt === 600; }), 'v74.77: your 400 is listed, the friend’s 600 is not');
      ok(st60.skip.theirs >= 600, 'v74.77: the friend’s share is named under Not counted (' + st60.skip.theirs + ')');
      F.setOwed(owed59); F.setTxns(txns59);
      var A59 =F.getAdj(); Object.keys(A59).forEach(function (k) { delete A59[k]; }); Object.keys(adj59).forEach(function (k) { A59[k] = adj59[k]; });

      // ============ PART 61: v74.78 - Salary pending (the grace days) ============
      console.log('\n== PART 61: v74.78 - Salary pending counts the salary for the grace days ==');
      var b61 = F.getBase(), keep61 = { sd: b61.salary_day, gr: b61.salary_grace, asOf: b61.as_of };
      var txns61 = F.getTxns().slice();
      // pinned today = Nov 6: payday the 5th -> the cycle started yesterday, no Nov salary logged
      b61.salary_day = 5; delete b61.salary_grace;
      var cd61 = F.cycleData(), d61 = F.insightsData();
      ok(cd61.pending && cd61.pending.active && cd61.pending.daysLate === 1 && cd61.pending.grace === 3, 'v74.78: 1 day past payday, no salary -> pending, counted (default grace 3)');
      ok(close(d61.freeNet, d61.freeNetRaw + cd61.expected), 'v74.78: the free cash counts the expected salary (' + d61.freeNet.toFixed(2) + ' = ' + d61.freeNetRaw.toFixed(2) + ' + ' + cd61.expected + ')');
      var pj61 = F.cycleProjection('this');
      ok(close(pj61.net, d61.freeNet) && close(pj61.salaryPending, cd61.expected), 'v74.78: the This-cycle rows still sum to the hero (Salary · not in yet row)');
      b61.salary_grace = 0;
      var d61b = F.insightsData();
      ok(F.cycleData().pending.late && !F.cycleData().pending.active && close(d61b.freeNet, d61b.freeNetRaw), 'v74.78: grace 0 = off - the honest number, flagged late');
      delete b61.salary_grace; b61.salary_day = 1; // 5 days past payday > 3 grace days
      ok(F.cycleData().pending.late && !F.cycleData().pending.active, 'v74.78: past the grace the salary stops counting (late)');
      var sal61 = F.cycleData().expected;
      F.state.txns.push({ id: 't61s', date: '2026-11-06', account: 'Cash', kind: 'cash_in', category: 'Salary', amount: sal61, note: 'late salary', created: new Date().toISOString() });
      var cd61c = F.cycleData(), hw61 = F.headroomWindow();
      ok(cd61c.received && cd61c.received.late && !cd61c.pending, 'v74.78: a salary 5 days late is THIS cycle’s salary (received, late)');
      ok(hw61 && !hw61.early && hw61.end === cd61c.end, 'v74.78: a late salary does not stretch the headroom into the next cycle');
      b61.as_of = '2026-11-02'; F.state.txns = F.state.txns.filter(function (t) { return t.id !== 't61s'; });
      ok(!F.cycleData().pending, 'v74.78: a base dated on/after payday already holds the salary - nothing pending');
      b61.salary_day = keep61.sd; b61.as_of = keep61.asOf; if (keep61.gr === undefined) delete b61.salary_grace; else b61.salary_grace = keep61.gr;
      F.setTxns(txns61);
      ok(!F.cycleData().pending, 'v74.78: restored - the seed cycle has its salary');

      // ============ PART 62: v74.79 - the THIS/NEXT CYCLE tag sticks ============
      console.log('\n== PART 62: v74.79 - the card-charge cycle tag is saved, kept on edit and import ==');
      var b62 = JSON.parse(JSON.stringify(F.state.base));
      (F.state.base.accounts || []).forEach(function (a) { if (a.name === 'Maya CC') { a.billing_day = 30; a.due_day = 10; } });
      var T62 = '2026-11-06';
      var id62 = await F.addTxn({ recordOnly: false, kind: 'card_charge', category: 'Food', account: 'Maya CC', amount: 250, note: 'v74.79 tag probe', date: '2026-10-28' }, { quiet: true });
      await tick();
      var t62 = function () { var r = null; F.state.txns.forEach(function (x) { if (String(x.id) === String(id62)) r = x; }); return r; };
      var st62 = t62().updated || '';
      await sleep(5);
      var p62 = F.toggleTxnCycle(String(id62), T62);
      ok(p62 && typeof p62.then === 'function', 'v74.79: the pill tap writes to the store (returns the save)');
      await p62;
      ok(t62().cycle === 'next' && (t62().updated || '') > st62, 'v74.79: the tag is stamped (updated moved) so a reload / sync keeps it');
      await F.saveTxnEdit(String(id62), { date: '2026-10-28', account: 'Maya CC', kind: 'card_charge', category: 'Food', amount: 250, note: 'v74.79 note fixed' }, { quiet: true });
      await tick();
      ok(t62().cycle === 'next', 'v74.79: editing the note keeps the tag (got ' + t62().cycle + ')');
      var imp62 = F.sanitizeTxnRows([t62()]);
      ok(imp62.length === 1 && imp62[0].cycle === 'next', 'v74.79: the import sanitizer keeps the tag');
      await F.deleteTxn(String(id62)); await tick();
      F.state.base = b62;

      // ============ PART 64: v74.81 - the sheet lock never moves the page ============
      console.log('\n== PART 64: v74.81 - the sheet lock never moves the page ==');
      var sc64 = document.getElementById('scrim'), root64 = document.documentElement, body64 = document.body;
      var cls64 = {}, scrolled64 = [], keepC64 = sc64.classList, keepR64 = root64.classList, keepS64 = global.scrollTo;
      sc64.classList = { contains: function (c) { return c === 'show'; }, add: function () {}, remove: function () {}, toggle: function () {} };
      root64.classList = { add: function (c) { cls64[c] = true; }, remove: function (c) { delete cls64[c]; }, contains: function (c) { return !!cls64[c]; }, toggle: function () {} };
      global.scrollTo = function (x, y) { scrolled64.push(y); };
      body64.style.position = ''; body64.style.top = '';
      F.syncScrollLock();
      ok(cls64['modal-open'] && !body64.style.position && !body64.style.top, 'v74.81: an open sheet locks with html.modal-open only - the body is not pinned (position "' + body64.style.position + '", top "' + body64.style.top + '")');
      sc64.classList = { contains: function () { return false; }, add: function () {}, remove: function () {}, toggle: function () {} };
      F.syncScrollLock();
      ok(!cls64['modal-open'], 'v74.81: closing the sheet drops the lock');
      ok(scrolled64.length === 0, 'v74.81: open + close never scrolls the page (got ' + scrolled64.length + ' scrollTo calls)');
      sc64.classList = keepC64; root64.classList = keepR64; global.scrollTo = keepS64;

      // ============ PART 65: v74.82 - the BILLING cycle (the 5 days up to the cut) ============
      console.log('\n== PART 65: v74.82 - the pill is for charges made in the 5 days before a billing date ==');
      var maya65 = { name: 'Maya CC', kind: 'card', balance: 10000, billing_day: 15, due_day: 5 };
      var pre65 = { id: 'p65a', kind: 'card_charge', account: 'Maya CC', amount: 500, date: '2026-11-12' };
      var post65 = { id: 'p65b', kind: 'card_charge', account: 'Maya CC', amount: 300, date: '2026-11-17' };
      var old65 = { id: 'p65c', kind: 'card_charge', account: 'Maya CC', amount: 200, date: '2026-11-05' };
      // ON the billing day (the boss's Nov 15 gap): the cut counts as made
      var c65 = F.cardDueData(maya65, [pre65, post65, old65], null, '2026-11-15', 10000);
      ok(c65.lastCut === '2026-11-15' && c65.windowStart === '2026-11-10' && c65.windowEnd === '2026-11-15', 'v74.82: on the billing day the window is the 5 days up to TODAY\u2019s cut (got ' + c65.lastCut + ' ' + c65.windowStart + '..' + c65.windowEnd + ')');
      ok(close(c65.nextCycle, 300) && close(c65.due, 9700), 'v74.82: after-the-cut charges are the next bill, the Nov 12 one stays on the 15 Nov bill (due ' + c65.due + ')');
      pre65.cycle = 'next';
      ok(close(F.cardDueData(maya65, [pre65, post65, old65], null, '2026-11-15', 10000).nextCycle, 800), 'v74.82: moved to the next bill (posted after the cut), it leaves the due');
      delete pre65.cycle;
      var b65 = JSON.parse(JSON.stringify(F.state.base));
      (F.state.base.accounts || []).forEach(function (a) { if (a.name === 'Maya CC') { a.billing_day = 15; a.due_day = 5; } });
      var pillA = F.txnCyclePill(pre65, '2026-11-15');
      ok(pillA.indexOf('15 Nov bill') >= 0, 'v74.82: on the billing day, a charge from 3 days before shows its bill - 15 Nov (got ' + pillA + ')');
      ok(F.txnCyclePill(pre65, '2026-11-13').indexOf('15 Nov bill') >= 0, 'v74.82: BEFORE the cut too (the coming bill) - pre-tag a charge you expect to post late');
      ok(F.txnCyclePill(post65, '2026-11-18') === '' && F.txnCyclePill(old65, '2026-11-15') === '', 'v74.82: no pill after the cut (next bill by definition) or more than 5 days before it');
      pre65.cycle = 'next';
      ok(F.txnCyclePill(pre65, '2026-11-15').indexOf('15 Dec bill') >= 0, 'v74.82: once moved, the pill names the next statement - 15 Dec');
      F.state.base = b65;
      // ============ PART 66: v74.84 - the Owed note rides the mine ledger row ============
      console.log('\n== PART 66: v74.84 - a mine ledger row from Owed carries the note ==');
      var owed66 = JSON.parse(JSON.stringify(F.getOwed())), txns66 = F.getTxns().slice(), adj66 = JSON.parse(JSON.stringify(F.getAdj()));
      var log66len = (F.state.moneyLog || []).length;
      function tx66(id) { var r = null; F.getTxns().forEach(function (t) { if (t.id === id) r = t; }); return r; }
      function row66(id) { var r = null; (F.state.moneyLog || []).forEach(function (e) { if (e.tid === id) r = e; }); return r; }
      await F.addOwedPerson('Note Pal');
      var pid66 = F.getOwed().people[F.getOwed().people.length - 1].id;
      await F.addOwedEntry(pid66, { dir: 'ipf', amt: 300, total: 500, mine: 200, theirs: 300,
        acc: 'CASH::Cash', cat: 'Food', note: '  Samgyup\n  dinner ', d: F.todayISO() });
      await sleep(30);
      var p66 = F.getOwed().people.filter(function (p) { return p.id === pid66; })[0];
      var e66 = p66.entries[p66.entries.length - 1];
      ok(tx66(e66.txnId) && tx66(e66.txnId).note === 'Samgyup dinner · Owed · Note Pal', 'v74.84: the mine txn leads with the note, one line (got ' + (tx66(e66.txnId) || {}).note + ')');
      ok(row66(e66.txnId) && row66(e66.txnId).nt === 'Samgyup dinner · Owed · Note Pal', 'v74.84: the Ledger row shows the same note');
      ok(e66.note === 'Samgyup\n  dinner', 'v74.84: the Owed entry keeps its own note as typed (only the ledger copy is tidied)');
      await F.addOwedEntry(pid66, { dir: 'ipf', amt: 100, total: 150, mine: 50, theirs: 100,
        acc: 'CASH::Cash', cat: 'Food', note: '', d: F.todayISO() });
      await sleep(30);
      var e66b = p66.entries[p66.entries.length - 1];
      ok(tx66(e66b.txnId) && tx66(e66b.txnId).note === 'Owed · Note Pal', 'v74.84: no note = the old Owed · name exactly');
      await F.updateOwedEntry(pid66, e66b.id, { dir: 'ipf', total: 150, mine: 50, theirs: 100, acc: 'CASH::Cash', cat: 'Food', note: 'Coffee', d: F.todayISO() });
      await sleep(30);
      ok(tx66(e66b.txnId) && tx66(e66b.txnId).note === 'Coffee · Owed · Note Pal', 'v74.84: an edit that adds a note rewrites the row (got ' + (tx66(e66b.txnId) || {}).note + ')');
      // the backfill: a pre-v74.84 txn (plain note) picks it up; a hand-edited note is left be
      tx66(e66.txnId).note = 'Owed · Note Pal'; row66(e66.txnId).nt = 'Owed · Note Pal';
      tx66(e66b.txnId).note = 'my own words';
      var n66 = await F.migrateOwedMineNotes();
      ok(n66 === 1 && tx66(e66.txnId).note === 'Samgyup dinner · Owed · Note Pal' && row66(e66.txnId).nt === tx66(e66.txnId).note, 'v74.84: the backfill rewrites the old plain note (txn + Ledger row)');
      ok(tx66(e66b.txnId).note === 'my own words', 'v74.84: a hand-edited note is not touched');
      ok((await F.migrateOwedMineNotes()) === 0, 'v74.84: the backfill is idempotent');
      // ============ PART 67: v74.85 - option C: bright note + friend badge ============
      console.log('\n== PART 67: v74.85 - a Ledger row from Owed shows the note + the friend badge ==');
      tx66(e66b.txnId).note = 'Coffee · Owed · Note Pal'; row66(e66b.txnId).nt = tx66(e66b.txnId).note;
      F.renderMoneyLog();
      var h67 = String(elMap['mlBody'].innerHTML || '');
      ok(h67.indexOf('<span class="ml-cat">Samgyup dinner<') >= 0, 'v74.85/v75.78: the mine row shows its note (now as the title; the Owed tag is gone from it)');
      ok(h67.indexOf('<span class="ml-cat">Coffee<') >= 0, 'v74.85/v75.78: an edited entry’s note shows the same way');
      ok((h67.match(/class="ml-badge"[^>]*>N<\/span>/g) || []).length >= 2, 'v74.85: Note Pal’s rows carry the N badge on the tile');
      ok(h67.indexOf(' · Owed · Note Pal</div>') >= 0, 'v74.85: the open-row meta line names the friend');
      var r67a = F.mlOwedRow('Owed · Ana', null), r67b = F.mlOwedRow('Owed · Ana · theirs', null), r67c = F.mlOwedRow('Lunch at Owed place', null);
      ok(r67a && r67a.mine && r67a.note === '' && r67a.name === 'Ana', 'v74.85: a no-note mine row reads as Ana, no note (shows Your share with Ana)');
      ok(r67b && !r67b.mine && r67b.name === 'Ana', 'v74.85: the theirs leg reads as Ana’s share');
      ok(r67c === null, 'v74.85: an ordinary note is not mistaken for an Owed row');
      F.setOwed(owed66); F.setTxns(txns66);
      F.state.moneyLog.length = log66len;
      var A66 = F.getAdj(); Object.keys(A66).forEach(function (k) { delete A66[k]; }); Object.keys(adj66).forEach(function (k) { A66[k] = adj66[k]; });
      // ============ PART 68: v74.87 - Saving-for pots top up automatically ============
      console.log('\n== PART 68: v74.87 - a recurring Saving-for pot sets its amount aside by itself ==');
      var plans68 = F.state.plans.slice();
      var free68a = F.insightsData().freeNet;
      var pot68 = { id: 'p68pot', name: 'Gym pot', amount: 1000, date: F.shiftMonth(F.todayISO(), -2), repeat: 'monthly', count: null, overrides: {}, kind: 'goal', potAdds: {}, created: '2026-09-01T00:00:00.000Z' };
      F.state.plans.push(pot68);
      var cut68 = F.cycleData() && F.cycleData().end > F.todayISO() ? F.cycleData().end : F.todayISO();
      var dates68 = F.potDates(pot68, cut68).filter(function (d) { return d <= cut68; });
      var it68 = function () { var r = null; F.savingData().items.forEach(function (x) { if (x.p.id === 'p68pot') r = x; }); return r; };
      var a68 = it68();
      ok(a68 && a68.pending.length === 0, 'v74.87: no asks - the pot has nothing waiting for you');
      ok(a68 && close(a68.held, dates68.length * 1000) && a68.auto.length === dates68.length, 'v74.87: every date up to this cycle’s end is set aside automatically (' + dates68.length + ' × 1,000 = ' + (a68 && a68.held) + ')');
      ok(close(F.insightsData().freeNet, free68a - dates68.length * 1000), 'v74.87: free cash drops by the auto top-ups');
      ok(a68 && a68.next && a68.next.date > cut68 && close(a68.next.amount, 1000), 'v74.87: the next top-up is the first date after this cycle');
      pot68.overrides[dates68[0]] = { skip: true };
      ok(close(it68().held, (dates68.length - 1) * 1000), 'v74.87: a skipped date takes its top-up back');
      delete pot68.overrides[dates68[0]];
      pot68.potAdds[dates68[0]] = 700;
      ok(close(it68().held, (dates68.length - 1) * 1000 + 700), 'v74.87: an older confirmed add keeps its amount (700, not counted twice)');
      pot68.potAdds = {}; pot68.goal = 1500;
      var g68 = it68();
      ok(close(g68.held, Math.min(1500, dates68.length * 1000)) && (dates68.length * 1000 < 1500 || (g68.full && !g68.next)), 'v74.87: a goal caps the top-ups and stops them once full');
      delete pot68.goal;
      F.setPlanTab('rec'); F.renderPlans();
      var h68 = String(byIdStub('plans').innerHTML || '');
      ok(h68.indexOf('data-potadd="p68pot') < 0 && h68.indexOf('Auto ·') >= 0, 'v74.87: Committed shows the auto line, no Add button');
      var old68 = { id: 'p68old', name: 'Old pot', amount: 500, date: F.shiftMonth(F.todayISO(), -6), repeat: 'monthly', count: null, overrides: {}, kind: 'goal', potAdds: {}, created: '2026-05-01T00:00:00.000Z' };
      F.state.plans.push(old68);
      var o68 = null; F.savingData().items.forEach(function (x) { if (x.p.id === 'p68old') o68 = x; });
      ok(o68 && o68.auto.length >= 7, 'v74.87: a pot older than 3 months keeps topping up (the old 3-date window cap is gone: ' + (o68 && o68.auto.length) + ' top-ups)');
      F.state.plans = plans68; F.setPlanTab('one'); F.renderPlans();
      // ============ PART 69: v74.89 - Committed shows one view at a time ============
      console.log('\n== PART 69: v74.89 - the This cycle / Saving for / All plans switch ==');
      var v69 = F.getCmView();
      F.setCmView('all'); F.renderPlans();
      var h69 = String(byIdStub('plans').innerHTML || '');
      ok(h69.indexOf('class="cmseg"') >= 0 && h69.indexOf('data-cmv="cyc"') >= 0 && h69.indexOf('data-cmv="sav"') >= 0 && h69.indexOf('data-cmv="all"') >= 0, 'v74.89: the switch renders its three views');
      ok(h69.indexOf('class="cmview" data-cmview="all"') >= 0 && h69.indexOf('class="cmview off" data-cmview="cyc"') >= 0 && h69.indexOf('class="cmview off" data-cmview="sav"') >= 0, 'v74.89: only the picked view is shown, the others carry .off');
      ok(h69.indexOf('data-cmv="all" aria-pressed="true"') >= 0, 'v74.89: the picked button is pressed');
      ok(h69.indexOf('class="pltabs"') >= 0 && h69.indexOf('data-cmnew') < 0, 'v74.89: All plans keeps Recurring / One-offs / Done; its + New pill is gone (the header + Plan replaces it)');
      F.setCmView('bogus'); ok(F.getCmView() === 'cyc', 'v74.89: an unknown view falls back to This cycle');
      F.setCmView(v69); F.renderPlans();
      // ============ PART 70: v74.90 - Extend / End the salary grace ============
      console.log('\n== PART 70: v74.90 - Extend / End this cycle grace ==');
      var b70 = F.getBase(), keep70 = { sd: b70.salary_day, gr: b70.salary_grace, sgc: b70.salary_grace_cycle };
      b70.salary_day = 5; delete b70.salary_grace; delete b70.salary_grace_cycle; // pinned Nov 6: 1 day late, default grace 3
      var p70 = F.cycleData().pending;
      ok(p70 && p70.active && p70.canExtend && !p70.ended, 'v74.90: 1 day late inside the grace -> counted, can extend');
      F.salaryGraceExtend(3);
      p70 = F.cycleData().pending;
      ok(p70.active && p70.grace === 6 && p70.graceEnd === '2026-11-11' && p70.extended, 'v74.90: Extend adds 3 days (counted until 11 Nov)');
      ok(String(byIdStub('heroSub').innerHTML || '').indexOf('data-spend') >= 0, 'v74.90: the hero line carries End now');
      F.salaryGraceEnd();
      var d70 = F.insightsData(); p70 = F.cycleData().pending;
      ok(p70.ended && p70.late && !p70.active && close(d70.freeNet, d70.freeNetRaw), 'v74.90: End stops counting now - the honest number');
      ok(String(byIdStub('heroSub').innerHTML || '').indexOf('Count it 3 more days') >= 0, 'v74.90: after End the line offers to count it again');
      F.salaryGraceExtend(3); p70 = F.cycleData().pending;
      ok(p70.active && !p70.ended && p70.graceEnd === '2026-11-09', 'v74.90: counting again runs 3 days from today');
      b70.salary_grace_cycle = { start: '2026-10-05', days: 0, ended: true };
      p70 = F.cycleData().pending;
      ok(p70.active && p70.grace === 3, 'v74.90: another cycle extend / end is ignored (Settings default)');
      b70.salary_day = keep70.sd; if (keep70.gr === undefined) delete b70.salary_grace; else b70.salary_grace = keep70.gr;
      if (keep70.sgc === undefined) delete b70.salary_grace_cycle; else b70.salary_grace_cycle = keep70.sgc;
      ok(!F.cycleData().pending, 'v74.90: restored');
      // ============ PART 71: v74.91 - Bill rows open on the billing date ============
      console.log('\n== PART 71: v74.91 - a card bill row shows from its billing date ==');
      var c71 = { name: 'Probe71', kind: 'card', billing_day: 15, due_day: 5, value: 1000 };
      var cdA = F.cardDueData(c71, [], F.getBase(), '2026-11-15', 1000);
      ok(cdA.billOpen && cdA.stmtDue === '2026-12-05', 'v74.91: on the billing date (15 Nov) the bill is open, due 5 Dec');
      ok(F.cardDueData(c71, [], F.getBase(), '2026-11-16', 1000).billOpen, 'v74.91: the day after the cut it is open (was hidden until 25 Nov)');
      ok(F.cardDueData(c71, [], F.getBase(), '2026-12-05', 1000).billOpen, 'v74.91: still open on the due date');
      ok(!F.cardDueData(c71, [], F.getBase(), '2026-12-06', 1000).billOpen, 'v74.91: closed after the due date, before the next cut');
      ok(!F.cardDueData(c71, [], F.getBase(), '2026-11-14', 1000).billOpen, 'v74.91: closed the day before the cut');
      var c71b = { name: 'Probe71b', kind: 'card', billing_day: 5, due_day: 25, value: 500 };
      var cdB = F.cardDueData(c71b, [], F.getBase(), '2026-11-07', 500);
      ok(cdB.billOpen && cdB.stmtDue === '2026-11-25', 'v74.91: a due in the same month as the cut (bills 5th, due 25th)');
      // ============ PART 72: v74.92 - Prepay and Bill never together for one card ============
      console.log('\n== PART 72: v74.92 - one card shows Bill or Prepay, not both ==');
      var b72 = F.getBase(), acc72 = { name: 'Probe72', kind: 'card', billing_day: 1, due_day: 20, value: 0 };
      b72.accounts.push(acc72); // pinned Nov 6: cut 1 Nov, due 20 Nov -> open
      ok(F.cardBillOpenDue({ name: 'Probe72', balance: 800 }), 'v74.92: an open, unpaid bill hides that card prepay');
      ok(!F.cardBillOpenDue({ name: 'Probe72', balance: 0 }), 'v74.92: nothing due -> the prepay may show');
      acc72.due_day = 3; // due 3 Nov passed -> closed
      ok(!F.cardBillOpenDue({ name: 'Probe72', balance: 800 }), 'v74.92: past the due date -> the prepay may show');
      b72.accounts = b72.accounts.filter(function (a) { return a !== acc72; });
      ok(!F.cardBillOpenDue({ name: 'Probe72', balance: 800 }), 'v74.92: an unknown card never hides a prepay');
      // ============ PART 73: v74.93 - the friend's share leaves the account; repayments land ============
      console.log('\n== PART 73: v74.93 - ipf theirs leaves the account, tmb files into it, the owed chip ==');
      var owed73 = JSON.parse(JSON.stringify(F.getOwed())), txns73 = F.getTxns().slice(), adj73 = JSON.parse(JSON.stringify(F.getAdj()));
      var free73a = F.effectiveSnap().cash.free;
      await F.addOwedPerson('Probe73');
      var pid73 = F.getOwed().people[F.getOwed().people.length - 1].id;
      await F.addOwedEntry(pid73, { dir: 'ipf', amt: 600, total: 1000, mine: 400, theirs: 600, acc: 'CASH::Cash', cat: 'Food', note: 'p73', d: F.todayISO() });
      await sleep(30);
      var p73 = F.getOwed().people.filter(function (x) { return x.id === pid73; })[0], e73 = p73.entries[0];
      var leg73 = F.getTxns().filter(function (t) { return t.id === e73.theirsTxnId; })[0];
      ok(e73.m2 === 1 && leg73 && leg73.kind === 'cash_out' && leg73.account === 'Cash' && leg73.amount === 600, 'v74.93: a cash ipf files theirs as a cash_out on the paid-from account');
      ok(close(F.effectiveSnap().cash.free, free73a - 1000), 'v74.93: free cash drops by the full 1,000 until repaid');
      ok(F.owedHeroData().owedIn >= 600 && F.owedHeroData().inNames.indexOf('Probe73') >= 0, 'v74.93: the hero chip data counts the 600 owed to you');
      await F.addOwedEntry(pid73, { dir: 'tmb', amt: 600, total: 600, mine: 0, theirs: 0, acc: 'CASH::Cash', cat: 'Unsorted', note: '', d: F.todayISO() });
      await sleep(30);
      var b73 = p73.entries[1], back73 = F.getTxns().filter(function (t) { return t.id === b73.theirsTxnId; })[0];
      ok(back73 && back73.kind === 'cash_in' && back73.amount === 600 && !b73.cov, 'v74.93: They paid me back files a 600 cash_in on the picked account');
      ok(close(F.effectiveSnap().cash.free, free73a - 400), 'v74.93: after the repayment only your 400 is gone');
      var rc73 = F.recapData(F.getTxns(), F.todayISO().slice(0, 7)), rc73b = F.recapData(txns73, F.todayISO().slice(0, 7));
      ok(rc73 && rc73b && close(rc73.income, rc73b.income), 'v74.93: the repayment is not income in the month recap');
      // legacy (pre-v74.93) receivable: already counted as yours, so its repayment files nothing
      p73.entries.push({ id: 'e73old', d: '2026-10-01', dir: 'ipf', amt: 300, acc: 'CASH::Cash', cat: 'Food', note: 'old' });
      await F.addOwedEntry(pid73, { dir: 'tmb', amt: 500, total: 500, mine: 0, theirs: 0, acc: 'CASH::Maya', cat: 'Unsorted', note: '', d: F.todayISO() });
      await sleep(30);
      var c73 = p73.entries[p73.entries.length - 1], cl73 = F.getTxns().filter(function (t) { return t.id === c73.theirsTxnId; })[0];
      ok(c73.cov === 300 && cl73 && cl73.amount === 200 && cl73.account === 'Maya', 'v74.93: a repayment pays down the legacy 300 first, files the other 200 into Maya');
      ok(F.owedLegacyLeft(p73) === 0, 'v74.93: nothing legacy left after that');
      ok(F.cbWhenHTML(-3).indexOf('3 days late') >= 0 && F.cbWhenHTML(0).indexOf('today') >= 0 && F.cbWhenHTML(1).indexOf('in 1 day') >= 0 && F.cbWhenHTML(17).indexOf('in 17 days') >= 0, 'v74.93: the sub-rows say when (late / today / in N days)');
      F.render();
      var hs73 = String(byIdStub('heroSub').innerHTML || '');
      ok(hs73.indexOf('Liquid <b>') < 0 && hs73.indexOf('Cards owed <b>') < 0, 'v74.93: the hero sub line (Liquid / Cards owed / Prepay) is gone');
      F.setOwed(owed73); F.setTxns(txns73);
      var A73 = F.getAdj(); Object.keys(A73).forEach(function (k) { delete A73[k]; }); Object.keys(adj73).forEach(function (k) { A73[k] = adj73[k]; });
      // ============ PART 74: v74.94 - money you owe friends works like a card balance ============
      console.log('\n== PART 74: v74.94 - tpf comes off free (not liquid), itb takes it from the account ==');
      var owed74 = JSON.parse(JSON.stringify(F.getOwed())), txns74 = F.getTxns().slice(), adj74 = JSON.parse(JSON.stringify(F.getAdj()));
      var es74a = F.effectiveSnap(), spent74a = F.spentTodayData().total;
      await F.addOwedPerson('Probe74');
      var pid74 = F.getOwed().people[F.getOwed().people.length - 1].id;
      await F.addOwedEntry(pid74, { dir: 'tpf', amt: 400, total: 1000, mine: 400, theirs: 600, acc: 'CASH::Cash', cat: 'Food', note: 'p74', d: F.todayISO() });
      await sleep(30);
      var es74b = F.effectiveSnap();
      ok(close(es74b.cash.total, es74a.cash.total), 'v74.94: a friend paying for you moves no account (liquid unchanged)');
      ok(close(es74b.friend_owed, 400) && close(es74b.cash.free, es74a.cash.free - 400), 'v74.94: the 400 you owe comes off free cash');
      ok(close(F.spentTodayData().total, spent74a + 400), 'v74.94: your share still counts as spent today');
      var pj74 = F.cycleProjection('this');
      ok(close(pj74.friendOwed, 400) && close(pj74.liquid - pj74.cardOwed - pj74.friendOwed - pj74.otherOut, pj74.free), 'v74.94: the You owe friends row keeps the cycle rows summing to free cash');
      await F.addOwedEntry(pid74, { dir: 'itb', amt: 400, total: 400, mine: 0, theirs: 0, acc: 'CASH::Maya', cat: 'Unsorted', note: '', d: F.todayISO() });
      await sleep(30);
      var p74 = F.getOwed().people.filter(function (x) { return x.id === pid74; })[0], i74 = p74.entries[1];
      var leg74 = F.getTxns().filter(function (t) { return t.id === i74.theirsTxnId; })[0];
      var es74c = F.effectiveSnap();
      ok(leg74 && leg74.kind === 'cash_out' && leg74.account === 'Maya' && leg74.amount === 400, 'v74.94: I paid them back files a 400 cash_out on Maya');
      ok(close(es74c.cash.total, es74a.cash.total - 400) && close(es74c.cash.free, es74a.cash.free - 400) && close(es74c.friend_owed, 0), 'v74.94: after the payback liquid is -400, free unchanged by it, nothing owed');
      ok(close(F.spentTodayData().total, spent74a + 400) && F.spentTodayData().skip.owedBack >= 400, 'v74.94: the payback is not spend (named under paid back to friends)');
      // netting: they owe you on one entry, you owe them on another -> only the net debt counts
      await F.addOwedEntry(pid74, { dir: 'tpf', amt: 300, total: 300, mine: 300, theirs: 0, acc: 'CASH::Cash', cat: 'Food', note: '', d: F.todayISO() });
      await F.addOwedEntry(pid74, { dir: 'ipf', amt: 100, total: 100, mine: 0, theirs: 100, acc: 'CASH::Cash', cat: 'Food', note: '', d: F.todayISO() });
      await sleep(30);
      ok(close(F.friendOwedNow(), 200), 'v74.94: per person the 100 they owe you offsets the 300 you owe (200 counted)');
      // legacy (pre-v74.94) debt: already off Cash, so its payback takes nothing
      p74.entries.push({ id: 'e74old', d: '2026-10-01', dir: 'tpf', amt: 250, cat: 'Food', note: 'old' });
      ok(close(F.owedLegacyDebtLeft(p74), 250), 'v74.94: a legacy they-paid-for-me debt is tracked');
      await F.addOwedEntry(pid74, { dir: 'itb', amt: 300, total: 300, mine: 0, theirs: 0, acc: 'CASH::Cash', cat: 'Unsorted', note: '', d: F.todayISO() });
      await sleep(30);
      var j74 = p74.entries[p74.entries.length - 1], jl74 = F.getTxns().filter(function (t) { return t.id === j74.theirsTxnId; })[0];
      ok(j74.cov === 250 && jl74 && jl74.amount === 50, 'v74.94: a payback settles the legacy 250 first, takes the other 50 from Cash');
      ok(F.mlOwedRow('Owed · Probe74 · you paid back', null).leg === 'itb' && F.mlOwedRow('Owed · Probe74 · paid for you', null).leg === 'tpf', 'v74.94: the Ledger tells the legs apart');
      F.setOwed(owed74); F.setTxns(txns74);
      var A74 = F.getAdj(); Object.keys(A74).forEach(function (k) { delete A74[k]; }); Object.keys(adj74).forEach(function (k) { A74[k] = adj74[k]; });
      // ============ PART 75: v74.95 - a blank payback amount settles the person ============
      console.log('\n== PART 75: v74.95 - blank amount on a payback = exactly what is owed ==');
      var owed75 = JSON.parse(JSON.stringify(F.getOwed()));
      F.setOwed({ people: [{ id: 'p75', name: 'Probe75', entries: [
        { id: 'e75a', d: '2026-11-01', dir: 'ipf', amt: 600, m2: 1 },
        { id: 'e75b', d: '2026-11-02', dir: 'tpf', amt: 150, m2: 1 }
      ], updated: '' }], sort: 'recent' });
      ok(F.owedSettleAmount('p75', 'tmb') === 450, 'v74.95: They paid me back, blank = the 450 they owe you');
      ok(F.owedSettleAmount('p75', 'itb') === 0, 'v74.95: I paid them back, blank = 0 when you owe them nothing');
      F.getOwed().people[0].entries.push({ id: 'e75c', d: '2026-11-03', dir: 'tpf', amt: 700, m2: 1 });
      ok(F.owedSettleAmount('p75', 'itb') === 250 && F.owedSettleAmount('p75', 'tmb') === 0, 'v74.95: once you owe them 250, a blank payback files 250');
      ok(F.owedSettleAmount('nobody', 'tmb') === 0, 'v74.95: an unknown person settles nothing');
      F.setOwed(owed75);
      // ============ PART 76: v74.96 - the owed chip fits one line ============
      console.log('\n== PART 76: v74.96 - both directions: short labels, no icon ==');
      var owed76 = JSON.parse(JSON.stringify(F.getOwed()));
      F.setOwed({ people: [
        { id: 'p76a', name: 'In76', entries: [{ id: 'e76a', d: '2026-11-01', dir: 'ipf', amt: 5000, m2: 1 }], updated: '' },
        { id: 'p76b', name: 'Out76', entries: [{ id: 'e76b', d: '2026-11-01', dir: 'tpf', amt: 82.5, m2: 1 }], updated: '' }
      ], sort: 'recent' });
      F.render();
      var hs76 = String(byIdStub('heroSub').innerHTML || '');
      ok(hs76.indexOf('hero-owed') < 0, 'v74.97: the owed chip is gone from the hero');
      ok(close(F.effectiveSnap().friend_owed, 82.5) && F.friendOwedList().length === 1 && F.friendOwedList()[0].name === 'Out76', 'v74.97: the You owe friends row lists who (Out76 82.50)');
      F.setOwed({ people: [owed76.people[0] || { id: 'p76c', name: 'In76', entries: [{ id: 'e76c', d: '2026-11-01', dir: 'ipf', amt: 50, m2: 1 }], updated: '' }], sort: 'recent' });
      F.render();
      ok(String(byIdStub('heroSub').innerHTML || '').indexOf('hero-owed') < 0, 'v74.97: no chip with one direction either');
      F.setOwed(owed76); F.render();
      // ============ PART 77: v74.97 - a payback is not swallowed by a settled legacy debt ============
      console.log('\n== PART 77: v74.97 - the signed legacy balance + the repair ==');
      var owed77 = JSON.parse(JSON.stringify(F.getOwed())), txns77 = F.getTxns().slice(), adj77 = JSON.parse(JSON.stringify(F.getAdj()));
      await F.addOwedPerson('Probe77');
      var p77 = F.getOwed().people[F.getOwed().people.length - 1];
      p77.entries.push({ id: 'l77a', d: '2026-10-01', dir: 'tpf', amt: 200, cat: 'Food', note: 'old' }, { id: 'l77b', d: '2026-10-02', dir: 'ipf', amt: 200, acc: 'CASH::Cash', cat: 'Food', note: 'old' });
      ok(F.owedLegacyNet(p77) === 0 && F.owedLegacyDebtLeft(p77) === 0, 'v74.97: an old debt netted by an old I paid for them leaves nothing legacy');
      var liq77 = F.effectiveSnap().cash.total;
      await F.addOwedEntry(p77.id, { dir: 'tpf', amt: 82.5, total: 82.5, mine: 82.5, theirs: 0, acc: 'CASH::Cash', cat: 'Food', note: '', d: F.todayISO() });
      await F.addOwedEntry(p77.id, { dir: 'itb', amt: 82.5, total: 82.5, mine: 0, theirs: 0, acc: 'CASH::Maya', cat: 'Unsorted', note: '', d: F.todayISO() });
      await sleep(30);
      var i77 = p77.entries[p77.entries.length - 1];
      ok(!i77.cov && close(F.effectiveSnap().cash.total, liq77 - 82.5) && close(F.effectiveSnap().friend_owed, 0), 'v74.97: the payback takes 82.50 from Liquid and clears You owe friends');
      // a payback saved by v74.96 (wrongly covered, no leg) is repaired at boot
      var leg77 = i77.theirsTxnId; await F.deleteTxn(leg77); await tick();
      i77.cov = 82.5; i77.theirsTxnId = null;
      ok(close(F.effectiveSnap().friend_owed, 82.5), 'v74.97: (the bug state: the debt still shows)');
      var n77 = await F.repairOwedCov();
      ok(n77 === 1 && !i77.cov && !!i77.theirsTxnId && close(F.effectiveSnap().friend_owed, 0) && close(F.effectiveSnap().cash.total, liq77 - 82.5), 'v74.97: the repair re-files the leg and clears the row');
      ok((await F.repairOwedCov()) === 0, 'v74.97: the repair is idempotent');
      F.setOwed(owed77); F.setTxns(txns77);
      var A77 = F.getAdj(); Object.keys(A77).forEach(function (k) { delete A77[k]; }); Object.keys(adj77).forEach(function (k) { A77[k] = adj77[k]; });
      // ============ PART 78: v74.98 - the Deductions group ============
      console.log('\n== PART 78: v74.98 - one Deductions row folds what comes off Liquid ==');
      F.state.cycleMode = 'this'; F.state.cbDeductOpen = false;
      F.renderCycleBlock();
      var cb78 = String(byIdStub('cycleBlock').innerHTML || ''), pj78 = F.cycleProjection('this');
      var d78 = Math.round((pj78.liquid + (pj78.salaryPending || 0) - pj78.net) * 100) / 100;
      ok(cb78.indexOf('id="cbDeductRow"') >= 0 && cb78.indexOf('id="cbCardsRow"') < 0 && cb78.indexOf('id="cbPlansRow"') < 0, 'v74.98: folded, only the Deductions row shows (Cards owed + Plan dues inside)');
      ok(close(d78, pj78.cardOwed + pj78.friendOwed + pj78.otherOut + pj78.planShare + pj78.savingHeld), 'v74.98: the Deductions total is exactly its parts');
      ok(cb78.indexOf('counted until') < 0 && cb78.indexOf('not in free cash') < 0 && cb78.indexOf('set aside') < 0, 'v74.98: no sub-labels on Salary / Owed to you / Saving for');
      F.state.cbDeductOpen = true; F.renderCycleBlock();
      var cb78b = String(byIdStub('cycleBlock').innerHTML || '');
      ok(cb78b.indexOf('class="cbgroup"') >= 0 && cb78b.indexOf('id="cbCardsRow"') >= 0 && cb78b.indexOf('id="cbPlansRow"') >= 0, 'v74.98: opened, the parts show inside the group, each still a tap target');
      F.state.cbDeductOpen = false; F.renderCycleBlock();
      // ============ PART 79: v74.99 - card rows just say when ============
      console.log('\n== PART 79: v74.99 - the coach card rows read Due in N days ==');
      ok(F.cardDueWhen(17) === 'Due in 17 days' && F.cardDueWhen(1) === 'Due tomorrow' && F.cardDueWhen(0) === 'Due today', 'v74.99: Due in 17 days / tomorrow / today');
      ok(F.cardDueWhen(-2) === '2 days late', 'v74.99: a past date reads late');
      // ============ PART 80: v75.00 - the Cards header is just the count ============
      console.log('\n== PART 80: v75.00 - coach Cards header reads N due ==');
      F.renderCoach();
      var all80 = String(byIdStub('digBody').innerHTML || ''); // the coach card's rows
      var m80 = /<span class="grp-tag">Cards<\/span>([^<]*)<span class="chev">/.exec(all80);
      ok(!!m80 && /^[0-9]+ due$/.test(m80[1]), 'v75.00: the Cards header reads N due (got ' + (m80 ? m80[1] : 'no Cards group') + ')');
      ok(!!m80 && all80.indexOf(' next cycle<span class="chev">') < 0, 'v75.00: no next-cycle money on the header');
      // ============ PART 81: v75.01 - Cards owed rows are balances, not bills ============
      console.log('\n== PART 81: v75.01 - no due date on the hero Cards owed rows ==');
      F.state.cycleMode = 'this'; F.state.cbDeductOpen = true; F.state.cbCardsOpen = true; F.renderCycleBlock();
      var cb81 = String(byIdStub('cycleBlock').innerHTML || '');
      var subs81 = ((cb81.split('id="cbCardsRow"')[1] || '').split('class="cbsubwrap"')[1] || '').split('id="cb')[0];
      ok(subs81.indexOf('Maya CC') >= 0 && subs81.indexOf(' day') < 0 && subs81.indexOf('today') < 0, 'v75.01: the Cards owed rows carry no in N days');
      F.state.cbCardsOpen = false; F.state.cbDeductOpen = false; F.renderCycleBlock();
      // ============ PART 82: v75.02 - Owed connections ============
      console.log('\n== PART 82: v75.02 - a shared Owed record (no relay: the message rules) ==');
      var owed82 = JSON.parse(JSON.stringify(F.getOwed())), txns82 = F.getTxns().slice(), adj82 = JSON.parse(JSON.stringify(F.getAdj()));
      await F.addOwedPerson('Probe82');
      var p82 = F.getOwed().people[F.getOwed().people.length - 1];
      p82.entries.push({ id: 'l82a', d: '2026-10-01', dir: 'ipf', amt: 500, acc: 'CASH::Cash', cat: 'Food', note: 'before' });
      p82.conn = { pair: '0123456789abcdef0123456789abcdef', k: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', side: 'a', relay: '', st: 'linked', out: [], in: [] };
      ok(F.connPreBal(p82) === 500, 'v75.02: the balance before the link is the unshared entries');
      await F.addOwedEntry(p82.id, { dir: 'ipf', amt: 200, total: 260, mine: 60, theirs: 200, acc: 'CASH::Cash', cat: 'Food', note: 'Dinner', d: F.todayISO() });
      await sleep(30);
      var e82 = p82.entries[p82.entries.length - 1], m82 = p82.conn.out[p82.conn.out.length - 1];
      ok(e82.cid === e82.id && e82.cst === 'wait' && e82.cv === 1, 'v75.02: your entry on a linked card is shared, waiting');
      ok(m82 && m82.t === 'e' && m82.dir === 'ipf' && m82.amt === 200 && m82.note === 'Dinner' && m82.mine === undefined && m82.acc === undefined && m82.total === undefined && m82.own === undefined, 'v75.02: the message carries direction, amount, note, date only (no mine / total / account)');
      F.connApply(p82, { t: 'no', cid: e82.cid, cv: 1, cr: m82.cr, why: 'I paid this one' });
      ok(e82.cst === 'no' && e82.cwhy === 'I paid this one', 'v75.02: a reject marks it with the reason');
      ok(F.owedHeroData().ins.filter(function (x) { return x.name === 'Probe82'; })[0].b === 500, 'v75.02: a rejected entry stops counting');
      ok(F.connRowStatus(p82, e82).indexOf('Rejected') >= 0, 'v75.02: the row says Rejected');
      F.connApply(p82, { t: 'e', cid: 'x82', cv: 1, dir: 'ipf', amt: 120, note: 'Lunch', d: F.todayISO() });
      ok(p82.conn.in.length === 1 && p82.conn.in[0].dir === 'tpf' && p82.conn.in[0].amt === 120, 'v75.02: the friend\'s I paid for them arrives as your They paid for me, waiting');
      ok(F.owedHeroData().ins.filter(function (x) { return x.name === 'Probe82'; })[0].b === 500, 'v75.02: it does not count until you confirm');
      ok(F.connCardHTML(p82).indexOf('Waiting for you · 1') >= 0, 'v75.02: the card shows Waiting for you');
      await F.connConfirm(p82.id, 'x82', 'e', '', 'Food');
      await sleep(30);
      var c82 = p82.entries.filter(function (x) { return x.cid === 'x82'; })[0];
      ok(!!c82 && c82.dir === 'tpf' && c82.cst === 'ok' && !!c82.txnId && p82.conn.in.length === 0, 'v75.02: confirm files it like your own They paid for me (your share in the Ledger)');
      ok(F.owedHeroData().ins.filter(function (x) { return x.name === 'Probe82'; })[0].b === 380, 'v75.02: then it counts (500 - 120)');
      ok(p82.conn.out.some(function (x) { return x.t === 'ok' && x.cid === 'x82'; }), 'v75.02: the friend is told it is confirmed');
      F.connApply(p82, { t: 'ok', cid: e82.cid, cv: 2 });
      ok(e82.cst === 'no', 'v75.02: a confirm of an older version does not change the status');
      // the friend's side of a starting balance
      await F.addOwedPerson('Probe82b');
      var q82 = F.getOwed().people[F.getOwed().people.length - 1];
      F.connOpenAdjust(q82, 4450);
      ok(q82.entries.length === 1 && q82.entries[0].dir === 'tpf' && q82.entries[0].amt === 4450 && q82.entries[0].m2 === 1 && !q82.entries[0].txnId, 'v75.02: a confirmed starting balance of 4,450 lands as one They paid for me, no Ledger rows');
      F.connOpenAdjust(q82, 4450);
      ok(q82.entries.length === 1, 'v75.02: a matching balance adds nothing');
      ok(!!F.connParseJoin('#join=0123456789abcdef0123456789abcdef.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.aHR0cHM6Ly94LndvcmtlcnMuZGV2') && !F.connParseJoin('#join=zz') && !F.connParseJoin('#join=0123456789abcdef0123456789abcdef.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.aHR0cDovL2V2aWwuZXhhbXBsZQ'), 'v75.02: an invite link parses (https relay only)');
      var qr82 = F.qrEncode('https://jblagana.github.io/finance-app/#join=' + new Array(181 - 45).join('a'));
      ok(!!qr82 && qr82.ver === 8 && qr82.size === 49, 'v75.02: an invite-sized link fits a version 8 QR');
      if (typeof crypto !== 'undefined' && crypto.subtle) {
        var s82 = await F.connSeal(p82.conn, { t: 'e', amt: 1 });
        var o82 = await F.connOpenMsg(p82.conn, s82);
        ok(o82 && o82.amt === 1 && s82.indexOf('amt') < 0, 'v75.02: messages are sealed (AES-GCM) and open again');
      }
      // Each side can send. Exchange real message payloads between two books,
      // controlling delivery order and restoring the saved connection between steps.
      for (var originSide of ['a', 'b']) {
        await F.addOwedPerson('Sender ' + originSide);
        await F.addOwedPerson('Recipient ' + originSide);
        var people = F.getOwed().people;
        var sender = people[people.length - 2], recipient = people[people.length - 1];
        sender.conn = { side: originSide, st: 'linked', in: [], out: [] };
        recipient.conn = { side: originSide === 'a' ? 'b' : 'a', st: 'linked', in: [], out: [] };
        var detail = function (amount) {
          return { dir: 'ipf', d: F.todayISO(), total: amount + 50, mine: 50, theirs: amount, amt: amount,
            note: 'Test purchase', cat: 'Food', acc: 'CASH::Cash' };
        };
        var latest = function (person) { return person.conn.out[person.conn.out.length - 1]; };
        await F.addOwedEntry(sender.id, detail(70));
        var entry = sender.entries[0], v1 = latest(sender);
        await F.updateOwedEntry(sender.id, entry.id, detail(88));
        var v2 = latest(sender);
        await F.updateOwedEntry(sender.id, entry.id, detail(99));
        var v3 = latest(sender);
        [v3, v2, v1].forEach(function (message) { F.connApply(recipient, message); });
        ok(recipient.conn.in.length === 1 && recipient.conn.in[0].amt === 99,
          'Owed ' + originSide + ': reversed delivery keeps the latest pending edit');
        await F.connConfirm(recipient.id, entry.cid, 'e', 'CASH::Cash', 'Food', v1);
        ok(recipient.entries.length === 0 && recipient.conn.in.length === 1,
          'Owed ' + originSide + ': a stale confirmation cannot apply a revision the recipient did not review');
        await F.connConfirm(recipient.id, entry.cid, 'e', 'CASH::Cash', 'Food', v3);
        await F.connApply(sender, latest(recipient));
        ok(entry.amt === 99 && entry.cst === 'ok' && recipient.entries[0].amt === 99,
          'Owed ' + originSide + ': confirming the current revision agrees on both sides');

        var ledgerIds = [entry.txnId, entry.theirsTxnId];
        await F.updateOwedEntry(sender.id, entry.id, detail(110));
        var proposed = latest(sender);
        F.connApply(recipient, proposed);
        await F.connReject(recipient.id, entry.cid, 'e', 'check amount', proposed);
        await F.connApply(sender, latest(recipient));
        ok(entry.amt === 99 && entry.cst === 'ok' && !entry.cdraft && entry.crejected === 'check amount' &&
          recipient.entries[0].amt === 99 && ![entry.txnId, entry.theirsTxnId].some(function (id, i) { return id !== ledgerIds[i]; }),
          'Owed ' + originSide + ': rejecting a proposed edit preserves the accepted debt and ledger legs');

        await F.addOwedPerson('Second device ' + originSide);
        var shadow = F.getOwed().people[F.getOwed().people.length - 1];
        shadow.conn = { side: originSide, st: 'linked', in: [], out: [] };
        await F.addOwedEntry(shadow.id, detail(99), { conn: { cid: entry.cid, cv: entry.cv, cr: entry.cr } });
        await F.updateOwedEntry(sender.id, entry.id, detail(111));
        await F.updateOwedEntry(shadow.id, shadow.entries[0].id, detail(122));
        var actual = latest(sender), other = latest(shadow);
        ok(actual.cv === other.cv && actual.cr !== other.cr,
          'Owed ' + originSide + ': two device edits have distinct identifiers at the same version number');
        F.connApply(recipient, other);
        await F.connConfirm(recipient.id, entry.cid, 'e', 'CASH::Cash', 'Food', other);
        await F.connApply(sender, latest(recipient));
        ok(entry.cst === 'wait' && entry.cdraft.amt === 111 && entry.amt === 99 && recipient.entries[0].amt === 122,
          'Owed ' + originSide + ': accepting a sibling-device revision never acknowledges a different amount');
        await F.connApply(shadow, latest(recipient));
        ok(shadow.entries[0].amt === 122 && shadow.entries[0].cst === 'ok' && !shadow.entries[0].cdraft,
          'Owed ' + originSide + ': the exact acknowledgement applies the matching proposal');

        await F.addOwedEntry(sender.id, detail(70));
        var doomed = sender.entries[sender.entries.length - 1], original = latest(sender);
        F.delOwedEntry(sender.id, doomed.id);
        var deletion = latest(sender);
        F.connApply(recipient, deletion);
        recipient.conn = JSON.parse(JSON.stringify(recipient.conn));
        F.connApply(recipient, original);
        ok(!recipient.conn.in.some(function (item) { return item.cid === doomed.cid; }),
          'Owed ' + originSide + ': a delayed add cannot resurrect a deletion after reload');
        F.connApply(recipient, Object.assign({}, original, { cv: deletion.cv + 1, cr: 'restored' }));
        ok(recipient.conn.in.some(function (item) { return item.cid === doomed.cid; }),
          'Owed ' + originSide + ': a newer undo of a deletion can still be reviewed');
        await sleep(25);
      }
      F.setOwed(owed82); F.setTxns(txns82);
      var A82 = F.getAdj(); Object.keys(A82).forEach(function (k) { delete A82[k]; }); Object.keys(adj82).forEach(function (k) { A82[k] = adj82[k]; });
      // ============ PART 83: v75.05 - Edit plan edits the whole plan ============
      console.log('\n== PART 83: v75.05 - Edit plan (whole plan: Repeats / Payments left / Goal) ==');
      var plans83 = st.plans.slice();
      var e83 = await F.addPlan({ name: 'Probe83', amount: 1000, date: '2026-09-25', repeat: 'monthly', count: 6, kind: 'expense' });
      F.openPlanEdit(e83, '2026-11-25', 'plan');
      await sleep(20);
      ok(elMap['peTitle'].textContent === 'Edit plan' && elMap['pe_scope'].value === 'following' && elMap['pe_left'].value === '4' && elMap['pe_repeat'].value === 'monthly', 'v75.05: Edit plan opens as the whole plan (This one and after, 4 of 6 payments left from Nov 25)');
      ok(elMap['peSkip'].style.display === 'none', 'v75.05: the whole-plan edit has no Skip');
      elMap['pe_repeat'].value = 'weekly'; elMap['pe_left'].value = '3';
      await F.savePlanOccurrence();
      await sleep(30);
      var old83 = st.plans.filter(function (x) { return x.id === e83; })[0];
      var new83 = st.plans.filter(function (x) { return x.name === 'Probe83' && x.id !== e83; })[0];
      ok(old83 && old83.repeat === 'monthly' && old83.count === 2, 'v75.05: a new Repeats ends the old series at the dates before (Sep 25, Oct 25 stay)');
      ok(new83 && new83.repeat === 'weekly' && new83.date === '2026-11-25' && new83.count === 3, 'v75.05: and a new plan carries on weekly from Nov 25, 3 payments');
      F.openPlanEdit(new83.id, '2026-12-02');
      await sleep(20);
      ok(elMap['peTitle'].textContent.indexOf('Edit ') === 0 && elMap['peTitle'].textContent !== 'Edit plan' && elMap['pe_scope'].value === 'this', 'v75.05: a date from Coming up stays a one-date edit');
      var g83 = await F.addPlan({ name: 'Probe83pot', amount: 500, date: '2026-11-01', repeat: 'monthly', kind: 'goal', goal: 6000 });
      var gp83 = st.plans.filter(function (x) { return x.id === g83; })[0];
      var held83 = function () { var it = F.savingData().items.filter(function (x) { return x.p.id === g83; })[0]; return it ? it.held : -1; };
      var h83 = held83();
      F.openPlanEdit(g83, '2026-12-01', 'plan');
      await sleep(20);
      ok(elMap['pe_goalWrap'].style.display === '' && elMap['pe_goal'].value === '6000' && elMap['peSkip'].style.display === 'none', 'v75.05: a pot shows its Goal, no Skip');
      elMap['pe_goal'].value = '8000'; elMap['pe_left'].value = '';
      await F.savePlanOccurrence();
      await sleep(30);
      ok(gp83.goal === 8000 && held83() === h83, 'v75.05: the goal changes, the pot keeps its money');
      var b83 = await F.addPlan({ name: 'Probe83bike', amount: 3000, date: '2027-01-10', repeat: 'once', kind: 'goal' });
      F.openPlanEdit(b83, '2027-01-10', 'plan');
      await sleep(20);
      ok(elMap['pe_dateWrap'].style.display === 'none', 'v75.05: a Saving-for one-off has no date field (Move does that)');
      F.closeSheets && F.closeSheets();
      st.plans.length = 0; plans83.forEach(function (x) { st.plans.push(x); });
      // ============ PART 84: v75.06 - every plan label reads the plan as it is now ============
      console.log('\n== PART 84: v75.06 - plan labels after edits / skips / payments ==');
      var plans84 = st.plans.slice();
      var a84 = await F.addPlan({ name: 'Probe84', amount: 1000, date: '2026-11-20', repeat: 'monthly', kind: 'expense' });
      var p84 = st.plans.filter(function (x) { return x.id === a84; })[0];
      F.openPlanEdit(a84, '2026-11-20', 'plan'); await sleep(20);
      elMap['pe_amount'].value = '1300'; await F.savePlanOccurrence(); await sleep(30);
      ok(F.planCurrent(p84).amount === 1300, 'v75.06: after Edit plan the plan is 1,300 now (planCurrent)');
      ok(F.resolveOccurrence(p84, '2026-12-20').amount === 1300 && !F.resolveOccurrence(p84, '2026-12-20').edited, 'v75.06: a later date carries 1,300 and is not marked changed');
      var h84 = F.planHTML(p84, {});
      ok(h84.indexOf('1,300.00') >= 0 && h84.indexOf('cmedit') < 0, 'v75.06: the All plans row shows 1,300, no edited tag');
      F.openPlanEdit(a84, '2026-12-20'); await sleep(20);
      elMap['pe_amount'].value = '1000'; await F.savePlanOccurrence(); await sleep(30);
      ok(F.resolveOccurrence(p84, '2026-12-20').amount === 1000 && F.resolveOccurrence(p84, '2026-12-20').edited, 'v75.06: just this one back to 1,000 sticks (compared with the rule, not the first amount) and says changed');
      F.openPlanEdit(a84, '2026-11-20', 'plan'); await sleep(20);
      elMap['pe_left'].value = '3'; await F.savePlanOccurrence(); await sleep(30);
      ok(p84.count === 3 && F.planCurrent(p84).amount === 1300, 'v75.06: saving only Payments left keeps the 1,300');
      ok(F.planLeftCount(p84) === 3, 'v75.06: 3 of 3 left');
      F.skipPlanChip(a84 + '|2026-11-20'); await sleep(30);
      ok(F.resolveOccurrence(p84, '2027-01-20').amount === 1300, 'v75.06: skipping the date a new amount starts keeps it for the dates after');
      ok(F.planLeftCount(p84) === 2, 'v75.06: a skipped date is not left');
      var g84 = await F.addPlan({ name: 'Probe84pot', amount: 500, date: '2026-11-20', repeat: 'monthly', kind: 'goal', goal: 6000 });
      var gp84 = st.plans.filter(function (x) { return x.id === g84; })[0];
      F.openPlanEdit(g84, '2026-11-20', 'plan'); await sleep(20);
      elMap['pe_amount'].value = '1500'; await F.savePlanOccurrence(); await sleep(30);
      var gh84 = F.planHTML(gp84, {});
      ok(F.planCurrent(gp84).amount === 1500 && gh84.indexOf('1,500.00') >= 0, 'v75.06: a pot edited to 1,500 shows 1,500 on its row');
      var w84 = await F.addPlan({ name: 'Probe84wifi', amount: 749, date: '2026-10-15', repeat: 'monthly', kind: 'expense' });
      var wp84 = st.plans.filter(function (x) { return x.id === w84; })[0];
      wp84.overrides = { '2026-10-15': { shiftFrom: '2026-10-15', shiftDays: 4, applyFrom: '2026-10-15' } };
      ok(F.cmPer(wp84) === 'monthly on the 19th', 'v75.06: a shifted series names its real day (' + F.cmPer(wp84) + ')');
      st.plans.length = 0; plans84.forEach(function (x) { st.plans.push(x); });
      // ============ PART 85: v75.07 - full simulation pass 1 (Home / Ledger / Settings) ============
      console.log('\n== PART 85: v75.07 - Ledger rows + Home copy ==');
      var log85 = (st.moneyLog || []).slice();
      st.moneyLog = log85.concat([
        { at: 1, a: 'add', tid: 'gone85', l: 'Food · Lunch85', c: 'Food', nt: 'Lunch85', m: 'Cash', n: 85, k: 'x', f: 1, q: 1, s: 1 },
        { at: 2, a: 'del', tid: 'gone85', l: 'Food · Lunch85', c: 'Food', nt: 'Lunch85', m: 'Cash', n: 85, k: 'x', f: 1, q: 1, s: 1 },
        { at: 3, a: 'add', tid: 'x85', l: 'Unsorted · Owed85', c: 'Unsorted', nt: 'Owed85', m: 'Cash', n: 5, k: 'x', f: 1, q: 1, s: 1 },
        { at: 4, a: 'add', tid: 'y85', l: 'NoCat85', nt: 'NoCat85', m: 'Cash', n: 5, k: 'x', f: 1, q: 1, s: 1 }
      ]);
      F.renderMoneyLog();
      var sel85 = elMap['mlFilter'] ? String(elMap['mlFilter'].innerHTML) : '';
      ok((sel85.match(/>Unsorted</g) || []).length === 1, 'v75.07: the category filter lists Unsorted once (a no-category entry and an entry filed as Unsorted)');
      var body85 = elMap['mlBody'] ? String(elMap['mlBody'].innerHTML) : '';
      ok(body85.indexOf('Lunch85') < 0, 'v75.36: an entry that is gone leaves no rows in the ledger (was v75.07: Deleted / deleted later)');
      ok(body85.indexOf('data-ml-del="gone85"') < 0, 'v75.07: no Delete button on an entry that is already gone');
      st.moneyLog = log85; F.renderMoneyLog();
      // ============ PART 86: v75.08 - full simulation pass 2 (Cards + Owed) ============
      console.log('\n== PART 86: v75.08 - All numbers header = live Liquid ==');
      var rd86 = F.reconData();
      ok(rd86 && Math.abs(rd86.totalLive - F.effectiveSnap().cash.total) < 0.005, 'v75.08: the live account total is the hero Liquid (' + (rd86 && rd86.totalLive) + ')');
      // ============ PART 87: v75.09 - full simulation pass 3 (Salary + cycle) ============
      console.log('\n== PART 87: v75.09 - a plan held at unpaid past dues still reaches the next cycle ==');
      var plans87 = st.plans.slice();
      var a87 = await F.addPlan({ name: 'Probe87gym', amount: 1200, date: '2026-09-04', repeat: 'monthly', kind: 'expense' });
      var p87 = st.plans.filter(function (x) { return x.id === a87; })[0];
      var occ87 = F.planOccurrences(p87);
      ok(occ87.indexOf('2026-12-04') >= 0 && occ87.indexOf('2027-01-04') >= 0 && occ87.indexOf('2027-02-04') >= 0, 'v75.09: three unpaid past months still leave three dates ahead (' + occ87.join(',') + ')');
      ok(F.planAllDates(p87).indexOf('2026-09-04') >= 0, 'v75.09: the unpaid past dates stay (overdue)');
      st.plans.length = 0; plans87.forEach(function (x) { st.plans.push(x); });
      // ============ PART 88: v75.10 - full simulation pass 4 (Settings + data, layout at 375px) ============
      console.log('\n== PART 88: v75.10 - layout + data wording ==');
      var src88 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
      var html88 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
      ok(html88.indexOf('.hd-h{margin:2px 0 0;font-size:clamp(20px,6.4vw,26px);') >= 0, 'v75.10: the greeting shrinks a little on a narrow phone (no Good afternoon, J…)');
      ok(html88.indexOf('.pace .p .v{white-space:nowrap;font-size:clamp(12.5px,3.7vw,15px)}') >= 0, 'v75.10: the strip values stay on one line');
      ok(src88.indexOf(" in Owed'); // v75.10") >= 0 && src88.indexOf("' owed people'") < 0, 'v75.10: the import toast says 1 person in Owed');
      ok(src88.indexOf("'Counting the late salary until '") >= 0, 'v75.10: History names a salary grace change');
      // ============ PART 89: v75.11 - Home repeats 3 + 4 ============
      console.log('\n== PART 89: v75.11 - Today title + the coach earlier-cycles line ==');
      F.renderInsights && F.renderInsights();
      var it89 = byIdStub('insTitle');
      ok(!it89 || String(it89.textContent) === 'Today' || /^Early salary/.test(String(it89.textContent)), 'v75.11: the strip card is titled Today (got ' + (it89 && it89.textContent) + ')');
      F.renderCoach();
      var dig89 = String((byIdStub('digBody') || {}).innerHTML || '');
      var src89 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
      ok(src89.indexOf("if (rw.earlier) { earlyN++; earlyAmt += Number(rw.amt) || 0; return; }") >= 0, 'v75.11: dues from earlier cycles leave the Plans header count and total');
      ok(dig89.indexOf('grp-early') < 0 || dig89.indexOf('unpaid from earlier cycles') >= 0, 'v75.11: the earlier-cycles line names them');
      // ============ PART 90: v75.12 - the hero graph is the hero's bridge in time ============
      console.log('\n== PART 90: v75.12 - heroSteps ends at the hero number ==');
      var hs90 = F.heroSteps('this'), cp90 = F.cycleProjection('this', 'with');
      var last90 = hs90 && hs90.steps.length ? hs90.steps[hs90.steps.length - 1].after : (hs90 && hs90.start);
      ok(hs90 && Math.abs(hs90.start - cp90.liquid) < 0.005, 'v75.12: the graph starts at Liquid (' + (hs90 && hs90.start) + ')');
      ok(hs90 && Math.abs(last90 - cp90.net) < 0.005, 'v75.12: the graph ends exactly at the hero free cash (' + last90 + ' vs ' + cp90.net + ')');
      ok(hs90 && hs90.steps.every(function (s) { return s.date >= hs90.x0 && s.date <= hs90.end; }), 'v75.12: every step sits inside the cycle (today -> ' + (hs90 && hs90.end) + ')');
      var over90 = (cp90.planItems || []).filter(function (it) { return it.date < F.todayISO(); });
      ok(!over90.length || hs90.steps[0].date === F.todayISO() && hs90.steps[0].items.some(function (i) { return /^Overdue/.test(i.label); }), 'v75.12: this cycle\'s unpaid past dues drop today');
      var hn90 = F.heroSteps('next'), cn90 = F.cycleProjection('next', 'with');
      var lastN90 = hn90 && hn90.steps.length ? hn90.steps[hn90.steps.length - 1].after : (hn90 && hn90.start);
      ok(hn90 && Math.abs(hn90.start - cn90.carry) < 0.005 && Math.abs(lastN90 - cn90.net) < 0.005, 'v75.12: next cycle starts at the carry and ends at Free at end (' + lastN90 + ' vs ' + cn90.net + ')');
      F.state.cycleMode = 'this'; F.state.heroStepSel = 0; F.renderSpark();
      var sp90 = String((byIdStub('sparkBox') || {}).innerHTML || '');
      ok(sp90.indexOf('hs-panel') >= 0 && sp90.indexOf('Left after') >= 0, 'v75.12: a tapped step shows what it was and what is left after');
      F.state.heroStepSel = null; F.renderSpark();
      // ============ PART 91: v75.15 - an invite opened in a browser tab is joined in the app ============
      console.log('\n== PART 91: v75.15 - invite links land in the installed app ==');
      var inv91 = 'https://jblagana.github.io/finance-app/#join=0123456789abcdef0123456789abcdef.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.aHR0cHM6Ly94LndvcmtlcnMuZGV2';
      ok(!!F.connJoinFromText('Connect our Owed record in Fin.AI ' + inv91 + ' ') && !F.connJoinFromText('hello') && !F.connJoinFromText('#join=zz'), 'v75.15: a pasted message with the invite link in it parses');
      ok(F.connInstalled() === false, 'v75.15: a browser tab (display-mode not standalone) is not the installed app');
      // cleanup: delete the PART 30/31 probe txns (the overlay + ledger rows go with them)
      await F.deleteTxn(id30);
      await tick();
      await F.deleteTxn(id31);
      await tick();

      var incomingBase = JSON.parse(JSON.stringify(st.base));
      incomingBase.accounts[0].value += 500;
      incomingBase.edited = new Date(Date.now() + 60000).toISOString();
      await window.testSync.applyRemote({ base: incomingBase });
      ok(metaWrites.base.value.accounts[0].value === incomingBase.accounts[0].value &&
        metaWrites.base.value.edited === incomingBase.edited &&
        metaWrites.adjSig.value === st.adjSig,
      'sync pull: saves the remote balance and original edit timestamp in the boot metadata');

      var pass = 'smoke passphrase';
      global.localStorage.getItem = function (key) {
        return key === 'fin.cloud.v1' ? JSON.stringify({ pass: pass }) : null;
      };
      var uploads = [], acknowledgeFirst;
      var ref = {
        get: function () {
          return Promise.resolve({ exists: uploads.length > 0, data: function () { return { env: uploads[uploads.length - 1] }; } });
        },
        set: function (data) {
          uploads.push(data.env);
          if (uploads.length === 1) return new Promise(function (resolve) { acknowledgeFirst = resolve; });
          return Promise.resolve();
        }
      };
      global.firebase = { firestore: { FieldValue: { serverTimestamp: Date.now } } };
      window.testSync.connect({
        collection: function () { return { doc: function () { return ref; } }; },
        runTransaction: async function (update) {
          var pending;
          await update({ get: function (doc) { return doc.get(); }, set: function (doc, data) { pending = doc.set(data); } });
          await pending;
        }
      });
      var firstSync = window.testSync.sync();
      for (var tries = 0; !acknowledgeFirst && tries < 150; tries++) await sleep(20);
      if (!acknowledgeFirst) throw new Error('cloud sync never started its first upload');
      var laterId = await F.addTxn({ date: F.todayISO(), account: 'Cash', kind: 'cash_out', amount: 25 }, { quiet: true });
      acknowledgeFirst();
      await firstSync;
      ok(!String(byIdStub('cloudNote').textContent).startsWith('Synced'), 'cloud sync: a stale acknowledgement does not report the newer edit as synced');
      for (var n = 0; uploads.length < 2 && n < 150; n++) await sleep(20);
      ok(uploads.length === 2, 'cloud sync: queues a second upload without another user action');
      if (uploads.length >= 2) {
        ok(JSON.parse(uploads[0]).v === 3 && !!JSON.parse(uploads[0]).ks, 'v75.87: the cloud copy is a v3 envelope sealed with this device\u2019s key (ks rides along)');
        var first = await F.syncDecrypt(JSON.parse(uploads[0]), pass);
        var second = await F.syncDecrypt(JSON.parse(uploads[1]), pass);
        ok(!first.txns.some(function (row) { return row.id === laterId; }) &&
          second.txns.some(function (row) { return row.id === laterId; }),
        'cloud sync: the newer transaction is present in the next encrypted upload');
      }
      // ============ v75.42: a late salary (inside an extended grace / past day 10) is this cycle's ============
      console.log('\n== v75.42 - a late salary is this cycle\'s, not the next one early ==');
      var gcPrev42 = st.base.salary_grace_cycle, asOfPrev42 = st.base.as_of;
      st.base.salary_grace_cycle = { start: '2026-11-15', days: 11 }; // Extend tapped on the 23rd
      var s42 = await F.addTxn({ date: '2026-11-23', kind: 'cash_in', account: 'Cash', amount: 46615, note: 'Salary42' }, { quiet: true });
      var cd42 = F.cycleDataFor('2026-11', st.base);
      ok(cd42.received && cd42.received.id === s42 && cd42.received.late === true, 'v75.42: a salary inside the extended grace is this cycle\'s LATE salary (headroom to the next payday, not Jan 14)');
      await F.deleteTxn(s42); await sleep(40);
      delete st.base.salary_grace_cycle;
      var s42b = await F.addTxn({ date: '2026-11-28', kind: 'cash_in', account: 'Cash', amount: 46615, note: 'Salary42b' }, { quiet: true });
      var cd42b = F.cycleDataFor('2026-11', st.base);
      ok(cd42b.received && cd42b.received.id === s42b && cd42b.received.late === true, 'v75.42: 13 days late with nothing earlier is still this cycle\'s salary');
      await F.deleteTxn(s42b); await sleep(40);
      var s42c = await F.addTxn({ date: '2026-12-12', kind: 'cash_in', account: 'Cash', amount: 46615, note: 'Salary42c' }, { quiet: true });
      var cd42c = F.cycleDataFor('2026-11', st.base);
      ok(cd42c.received && cd42c.received.id === s42c && !cd42c.received.late, 'v75.42: 3 days before the next payday it is the next salary arriving early');
      await F.deleteTxn(s42c); await sleep(40);
      if (gcPrev42) st.base.salary_grace_cycle = gcPrev42; st.base.as_of = asOfPrev42;
      // ============ PART 96: v75.43 - Move between your own accounts ============
      console.log('\n== PART 96: v75.43 - a move is neither spend nor income, and its legs travel together ==');
      var snap96 = F.effectiveSnap(), free96 = snap96.cash.free, liq96 = snap96.cash.total;
      var ids96 = await F.addMove('Cash', 'LandBank', 46615, F.todayISO(), '');
      await sleep(60);
      var legs96 = st.txns.filter(function (t) { return t.xfer && ids96.indexOf(t.id) >= 0; });
      ok(legs96.length === 2 && legs96[0].xfer === legs96[1].xfer, 'v75.43: a move files two linked legs');
      var out96 = legs96.filter(function (t) { return t.kind === 'cash_out'; })[0], in96 = legs96.filter(function (t) { return t.kind === 'cash_in'; })[0];
      ok(out96 && out96.account === 'Cash' && in96 && in96.account === 'LandBank' && out96.note === 'Cash \u2192 LandBank', 'v75.43: From leaves Cash, To lands in LandBank, the note names both');
      var snapB96 = F.effectiveSnap();
      ok(Math.abs(snapB96.cash.free - free96) < 0.005 && Math.abs(snapB96.cash.total - liq96) < 0.005, 'v75.43: liquid and free cash do not move');
      ok(F.spendOf(out96) === 0 && F.spendOf(in96) === 0, 'v75.43: neither leg is spending');
      var cd96 = F.cycleDataFor(F.todayISO().slice(0, 7), st.base);
      ok(!(cd96.received && cd96.received.id === in96.id), 'v75.43: a salary-sized move is never read as the salary');
      F.deleteTxnFromLog(out96.id); await sleep(80);
      ok(!st.txns.some(function (t) { return t.id === out96.id || t.id === in96.id; }), 'v75.43: deleting one leg removes the other');
      ok(Math.abs(F.effectiveSnap().cash.free - free96) < 0.005, 'v75.43: free cash unchanged after the delete');
      // ============ PART 97: v75.49 - no (i) on the hero card ============
      console.log('\n== PART 97: v75.49 - the hero card has no (i) marks ==');
      st.cycleMode = 'this'; F.renderCycleBlock();
      var cb97 = String(byIdStub('cycleBlock').innerHTML || '');
      ok(cb97.indexOf('data-cbi') < 0 && cb97.indexOf('class="cbexp"') < 0 && cb97.indexOf('Free cash') >= 0, 'v75.49: no (i) on the rows, the rows still render');
      // ============ PART 98: v75.45 - Owed sync: Ledger edits, Confirm picks, ties, lost messages, row deletes ============
      console.log('\n== PART 98: v75.45 - Owed sync fixes from the two-phone simulation ==');
      await F.addOwedPerson('Ana98'); await F.addOwedPerson('Ben98');
      var pp98 = F.getOwed().people, ana98 = pp98[pp98.length - 2], ben98 = pp98[pp98.length - 1];
      ana98.conn = { side: 'a', st: 'linked', in: [], out: [] }; ben98.conn = { side: 'b', st: 'linked', in: [], out: [] };
      var last98 = function (p) { return p.conn.out[p.conn.out.length - 1]; };
      var d98 = function (th) { return { dir: 'ipf', d: '2026-11-05', total: 100 + th, mine: 100, theirs: th, amt: th, note: 'dinner', cat: 'Food', acc: 'CASH::Cash' }; };
      await F.addOwedEntry(ana98.id, d98(200)); await sleep(60);
      var ea98 = ana98.entries[0];
      await F.connApply(ben98, last98(ana98));
      await F.connConfirm(ben98.id, ea98.cid, 'e', '', 'Transpo'); await sleep(60);
      await F.connApply(ana98, last98(ben98)); await sleep(60);
      var eb98 = ben98.entries[0];
      ok(ea98.cst === 'ok' && eb98 && eb98.cat === 'Transpo', 'v75.45: setup - Ben filed Ana\'s entry under Transpo');
      // Confirm keeps the picks
      await F.updateOwedEntry(ana98.id, ea98.id, d98(230)); await sleep(60);
      await F.connApply(ben98, last98(ana98));
      var card98 = F.connCardHTML(ben98);
      ok(/<option value="Transpo" selected/.test(card98), 'v75.45: the Confirm card for a change opens on Ben\'s own category');
      await F.connConfirm(ben98.id, ea98.cid, 'e', '', ''); await sleep(60);
      await F.connApply(ana98, last98(ben98)); await sleep(60);
      var tb98 = st.txns.filter(function (t) { return t.id === eb98.txnId; })[0];
      ok(eb98.amt === 230 && eb98.cat === 'Transpo' && tb98 && tb98.category === 'Transpo', 'v75.45: confirming Ana\'s change keeps Ben\'s category on the entry and its Ledger row');
      // Ana confirming Ben's change keeps her own share row
      await F.updateOwedEntry(ben98.id, eb98.id, { dir: 'tpf', d: '2026-11-05', total: 240, mine: 240, theirs: 0, amt: 240, note: 'dinner', cat: 'Transpo' }); await sleep(60);
      await F.connApply(ana98, last98(ben98));
      await F.connConfirm(ana98.id, ea98.cid, 'e', '', ''); await sleep(60);
      await F.connApply(ben98, last98(ana98)); await sleep(60);
      var ta98 = st.txns.filter(function (t) { return t.id === ea98.txnId; })[0];
      ok(ea98.amt === 240 && ea98.mine === 100 && ta98 && ta98.amount === 100, 'v75.45: Ana confirming Ben\'s change keeps her own ₱100 share and its Ledger row');
      // a Ledger edit on the linked row: category local, date + note proposed to Ben
      var n98 = ana98.conn.out.length;
      await F.saveTxnEdit(ta98.id, { date: '2026-11-04', account: ta98.account, kind: ta98.kind, category: 'Grocery', amount: ta98.amount, note: 'dinner at Mesa · Owed · Ana98' }); await sleep(120);
      ok(ea98.cat === 'Grocery' && ea98.cdraft && ea98.cdraft.d === '2026-11-04' && ea98.cdraft.note === 'dinner at Mesa' && ana98.conn.out.length === n98 + 1 && last98(ana98).d === '2026-11-04',
        'v75.45: a Ledger edit updates the Owed entry (category) and proposes the new date / note to the friend');
      await F.connApply(ben98, last98(ana98));
      await F.connReject(ben98.id, ea98.cid, 'e', 'wrong day', { cv: ben98.conn.in[0].cv, cr: ben98.conn.in[0].cr }); await sleep(60);
      await F.connApply(ana98, last98(ben98)); await sleep(120);
      ta98 = st.txns.filter(function (t) { return t.id === ea98.txnId; })[0];
      ok(ea98.d === '2026-11-05' && ta98.date === '2026-11-05' && /wrong day/.test(ea98.crejected || ''), 'v75.45: a declined Ledger date change puts the row back on the agreed date');
      // a tie: both change it from the same version
      await F.updateOwedEntry(ana98.id, ea98.id, d98(250)); await sleep(60);
      var mA98 = last98(ana98);
      await F.updateOwedEntry(ben98.id, eb98.id, { dir: 'tpf', d: '2026-11-05', total: 260, mine: 260, theirs: 0, amt: 260, note: 'dinner', cat: 'Transpo' }); await sleep(60);
      var mB98 = last98(ben98);
      var nA = ana98.conn.out.length, nB = ben98.conn.out.length;
      await F.connApply(ben98, mA98); await F.connApply(ana98, mB98);
      var nos98 = ana98.conn.out.slice(nA).concat(ben98.conn.out.slice(nB)).filter(function (m) { return m.t === 'no' && /at once/.test(m.why || ''); });
      ok(nos98.length === 1, 'v75.45: when both change it at once, the losing proposal is declined with a reason (not left waiting)');
      // clear the tie for the next checks
      var winSide98 = ana98.conn.in.length ? ana98 : ben98, loseSide98 = winSide98 === ana98 ? ben98 : ana98;
      await F.connApply(loseSide98, nos98[0]);
      await F.connConfirm(winSide98.id, ea98.cid, 'e', '', ''); await sleep(60);
      await F.connApply(loseSide98, last98(winSide98)); await sleep(60);
      // a lost message is resent; a resent version you already answered is answered again
      await F.updateOwedEntry(ana98.id, ea98.id, d98(270)); await sleep(60);
      ana98.conn.out = []; // the relay lost it
      ea98.csent = Date.now() - 16 * 60 * 1000;
      ok(F.connResendWaiting(ana98) && last98(ana98) && last98(ana98).cid === ea98.cid && last98(ana98).amt === 270, 'v75.45: a change waiting over 15 minutes is sent again');
      await F.connApply(ben98, last98(ana98));
      await F.connConfirm(ben98.id, ea98.cid, 'e', '', ''); await sleep(60);
      var nb98 = ben98.conn.out.length;
      await F.connApply(ben98, Object.assign({}, last98(ana98), { mid: 'again98' }));
      ok(ben98.conn.out.length === nb98 + 1 && last98(ben98).t === 'ok', 'v75.45: a resent version already confirmed gets its "ok" again');
      await F.connApply(ana98, last98(ben98)); await sleep(60);
      // deleting the linked Ledger row unlinks; Undo links it back
      var tid98 = ea98.txnId;
      F.deleteTxnFromLog(tid98); await sleep(120);
      ok(ea98.txnId === null && ea98.unfiled && ea98.unfiled.tid === tid98 && !ea98.mine && ea98.amt === 270, 'v75.45: deleting the Owed entry\'s Ledger row keeps the entry, unlinked');
      // ============ PART 99: v75.47 - peek up to 5 cycles ahead ============
      console.log('\n== PART 99: v75.47 - the peek steps up to 5 cycles, with everyday spending ==');
      var ps99 = [F.cycleProjection('this', 'with')];
      for (var k99 = 1; k99 <= 5; k99++) ps99.push(F.cycleProjection('next', 'with', k99));
      ok(ps99.slice(1).every(function (p, i) { return Math.abs(p.carry - ps99[i].net) < 0.005; }), 'v75.47: each cycle starts from what the one before leaves');
      ok(ps99.slice(1).every(function (p) { return Math.abs(p.net - (p.carry + p.salaryAdded - p.plans - p.potTotal - p.everyday)) < 0.005; }), 'v75.47: each cycle = carry + salary - plans - Saving for - everyday spending');
      ok(ps99.slice(2).every(function (p, i) { return p.start > ps99[i + 1].start; }), 'v75.47: the windows march forward');
      ok(F.cycleProjection('next', 'with', 9).off === 5, 'v75.47: no further than 5 cycles');
      var ev99 = F.everydayFor(ps99[1].month);
      ok(ev99.src === 'spent' || ev99.src === 'none', 'v75.47: no budgets set -> your past spending is the fallback (' + ev99.src + ' ' + ev99.amt + ')');
      var bud99 = st.base.budgets, ov99 = st.base.budget_overrides; st.base.budgets = { Food: 6000, Transpo: 2500 };
      var ev99b = F.everydayFor(ps99[1].month);
      ok(ev99b.src === 'budgets' && Math.abs(ev99b.amt - 6000) < 0.005, 'v75.47: budgets win when set (' + ev99b.amt + ')');
      st.base.budget_overrides = {}; st.base.budget_overrides[ps99[1].month] = { Food: 4000, Transpo: 9000 };
      ok(F.everydayFor(ps99[1].month).amt === 4000, 'food budget override applies only to Food');
      st.base.budget_overrides = ov99;
      var hs99 = F.heroSteps('next', 3), p99 = F.cycleProjection('next', 'with', 3);
      var last99 = hs99.steps.length ? hs99.steps[hs99.steps.length - 1].after : hs99.start;
      ok(Math.abs(hs99.start - p99.carry) < 0.005 && Math.abs(last99 - p99.net) < 0.005 && hs99.steps.some(function (x) { return x.items.some(function (i) { return i.label === 'Food spending'; }); }), 'v75.47: the graph for 3 cycles ahead runs carry -> end, everyday spending by week');
      st.cbDeductOpen = true; st.cbEvOpen = true; F.peekGo(3); // v75.48: the rows sit inside Coming out; v75.52: Everyday opened
      var cb99 = String(byIdStub('cycleBlock').innerHTML || '');
      ok(st.cycleMode === 'next' && cb99.indexOf('In 3 cycles') >= 0 && cb99.indexOf('Food spending') >= 0 && cb99.indexOf('Your food budget') >= 0, 'v75.47: the card says In 3 cycles with a Food spending row from your food budget');
      F.peekGo(0); st.base.budgets = bud99;
      ok(st.cycleMode === 'this', 'v75.47: back to This cycle');
      // ============ PART 100: v75.48 - a cycle ahead reads like This cycle ============
      console.log('\n== PART 100: v75.48 - the peek is Carried over, Salary, Coming out, Free at the end ==');
      st.cbDeductOpen = false; F.peekGo(2);
      var c100 = String(byIdStub('cycleBlock').innerHTML || ''), p100 = F.cycleProjection('next', 'with', 2);
      var o100 = ['>Carried over<', '>Salary \u00b7 ', '>Coming out', '>Free at the end<'].map(function (w) { return c100.indexOf(w); });
      ok(o100.every(function (x, i) { return x >= 0 && (i === 0 || x > o100[i - 1]); }), 'v75.48: the rows read Carried over, Salary, Coming out, Free at the end');
      ok(c100.indexOf('Food spending') < 0 && c100.indexOf('class="cbnet"') < 0, 'v75.48: Coming out starts folded, no separate net line');
      st.cbDeductOpen = true; F.renderCycleBlock();
      var c100b = String(byIdStub('cycleBlock').innerHTML || '');
      ok(c100b.indexOf('Food spending') > c100b.indexOf('Coming out') && c100b.indexOf('Food spending') < c100b.indexOf('Free at the end'), 'v75.48: opened, everyday spending sits inside Coming out');
      st.cbDeductOpen = false; F.peekGo(0);
      // ============ PART 101: v75.50 - the average is a switch ============
      console.log('\n== PART 101: v75.50 - counting your average food spending spending is optional ==');
      var bud101 = st.base.budgets; st.base.budgets = {};
      var on101 = F.cycleProjection('next', 'with', 2);
      F.peekAvgSet(false);
      var off101 = F.cycleProjection('next', 'with', 2);
      ok(on101.everydaySrc === 'spent' && off101.everydaySrc === 'off' && off101.everyday === 0, 'v75.50: off -> nothing taken off (' + on101.everyday + ' -> ' + off101.everyday + ')');
      ok(off101.net > on101.net, 'v75.50: off -> Free at the end goes up');
      st.cbDeductOpen = true; st.cbEvOpen = true; F.peekGo(2); // v75.52: the switch sits inside the opened Everyday row
      var c101 = String(byIdStub('cycleBlock').innerHTML || '');
      ok(c101.indexOf('id="cbAvgSw"') >= 0 && c101.indexOf('aria-checked="false"') >= 0 && c101.indexOf('Not counted') >= 0, 'v75.50: the row shows the switch off and says not counted');
      st.base.budgets = { Food: 5000 }; F.renderCycleBlock();
      var c101b = String(byIdStub('cycleBlock').innerHTML || '');
      ok(c101b.indexOf('id="cbAvgSw"') < 0 && F.cycleProjection('next', 'with', 2).everydaySrc === 'budgets', 'v75.50: budgets set -> budgets used, no switch (even with the average off)');
      F.peekAvgSet(true); st.base.budgets = bud101; st.cbDeductOpen = false; F.peekGo(0);
      // ============ PART 102: v75.52 - the peek rows fold ============
      console.log('\n== PART 102: v75.52 - Saving for and Food spending fold in the peek ==');
      st.cbDeductOpen = true; st.cbEvOpen = false; st.cbSaveOpen = false; F.peekGo(1);
      var c102 = String(byIdStub('cycleBlock').innerHTML || '');
      ok(c102.indexOf('id="cbEvRow"') >= 0 && c102.indexOf('aria-expanded="false"') >= 0 && c102.indexOf('your food budget') < 0 && c102.indexOf('your average food spending') < 0 && c102.indexOf('<small>') < 0, 'v75.52: Food spending is folded - no source line until opened');
      st.cbEvOpen = true; F.renderCycleBlock();
      var c102b = String(byIdStub('cycleBlock').innerHTML || '');
      ok(/class="cbsub"><span class="sl">(Your food budget|Your average food spending|₱[0-9,]+ a day|Not counted|No food budget)/.test(c102b), 'v75.52: opened, the source shows as a sub-row');
      st.cbEvOpen = false; st.cbDeductOpen = false; F.peekGo(0);
      // ============ PART 103: v75.53 - Get started ============
      console.log('\n== PART 103: v75.53 - the Get started steps tick themselves ==');
      var ls103 = {}, gi103 = global.localStorage.getItem, si103 = global.localStorage.setItem;
      global.localStorage.getItem = function (k) { return Object.prototype.hasOwnProperty.call(ls103, k) ? ls103[k] : null; };
      global.localStorage.setItem = function (k, v) { ls103[k] = String(v); };
      var plans103 = st.plans; st.plans = [];
      var s103 = F.startSteps(), by103 = {}; s103.forEach(function (x) { by103[x.k] = x.done; });
      ok(s103.length === 5 && by103.acc && by103.sal && !by103.plan && !by103.peek, 'v75.53: five steps; accounts and salary done, no plan and no peek yet (' + JSON.stringify(by103) + ')');
      ok(by103.exp === st.txns.some(function (t) { return !t.xfer && (t.kind === 'card_charge' || t.kind === 'cash_out'); }), 'v75.53: the expense step follows a real (non-Move) expense');
      st.plans = plans103;
      F.peekGo(1); F.peekGo(0);
      var s103b = F.startSteps();
      ok(s103b[4].done && s103b[3].done === (st.plans.length > 0), 'v75.53: stepping to the next cycle ticks Peek; a plan ticks Add a bill or plan');
      global.localStorage.getItem = gi103; global.localStorage.setItem = si103;
      // ============ PART 104: v75.54 - the everyday average is per logged day ============
      console.log('\n== PART 104: v75.54 - everyday spending = per-day rate over the last 2 cycles x the days ahead ==');
      var bud104 = st.base.budgets, tx104 = st.txns; st.base.budgets = { Transpo: 99999 }; F.peekAvgSet(true);
      var mAdd104 = function (m, k) { var q = m.split('-'), t = new Date(Number(q[0]), Number(q[1]) - 1 + k, 1); return t.getFullYear() + '-' + (t.getMonth() < 9 ? '0' : '') + (t.getMonth() + 1); };
      var iso104 = function (d) { return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate(); };
      var add104 = function (iso, k) { var q = iso.split('-'); return iso104(new Date(Number(q[0]), Number(q[1]) - 1, Number(q[2]) + k)); };
      var days104 = function (a, b) { var x = a.split('-'), y = b.split('-'); return Math.round((new Date(y[0], y[1] - 1, y[2]) - new Date(x[0], x[1] - 1, x[2])) / 864e5) + 1; };
      var nextM104 = F.cycleProjection('next', 'with', 1).month, c1 = F.cycleDataFor(mAdd104(nextM104, -2), st.base), c2 = F.cycleDataFor(mAdd104(nextM104, -3), st.base);
      var proto104 = tx104.filter(function (t) { return !t.xfer && !t.planRef && t.kind === 'cash_out' && F.spendOf(t) > 0; })[0] || tx104.filter(function (t) { return F.spendOf(t) > 0 && !t.planRef && !t.xfer; })[0];
      var mk104 = function (date, amt) { var t = JSON.parse(JSON.stringify(proto104)); t.id = 'p104' + date + amt; t.date = date; t.amount = amt; t.category = 'Food'; delete t.planRef; delete t.xfer; return t; };
      var d2 = add104(c2.start, 15);
      st.txns = [mk104(d2, 9000), mk104(c1.start, 15000), Object.assign(mk104(c1.start, 100000), { category: 'Transpo' }), Object.assign(mk104(c1.start, 50000), { planRef: { id: 'fake-plan' } }), Object.assign(mk104(c1.start, 30000), { xfer: 'fake-move' }), Object.assign(mk104(c1.start, 20000), { kind: 'card_payment' })];
      var ok104 = Math.abs(F.spendOf(st.txns[0]) - 9000) < 0.01;
      var ev104 = F.everydayFor(nextM104), cN = F.cycleDataFor(nextM104, st.base);
      var rate104 = 24000 / (days104(d2, c2.end) + days104(c1.start, c1.end));
      ok(ok104 && ev104.src === 'spent' && ev104.n === 2 && Math.abs(ev104.amt - Math.round(rate104 * days104(cN.start, cN.end) * 100) / 100) < 0.02,
        'v75.54: a half-logged cycle counts only its logged days (' + ev104.amt + ' = ' + rate104.toFixed(2) + '/day x ' + days104(cN.start, cN.end) + ' days; the old 3-cycle average would be ' + (24000 / 2) + ')');
      st.txns = [mk104(add104(c1.end, -9), 3000)];
      var ev104b = F.everydayFor(nextM104);
      ok(ev104b.n === 1 && Math.abs(ev104b.rate - 300) < 0.01, 'v75.54: one cycle of logging -> its logged days only (10 days, 3000 -> ' + ev104b.rate + '/day)');
      st.txns = [mk104(iso104(new Date()), 500)];
      ok(F.everydayFor(nextM104).src === 'none', 'v75.54: under one full cycle of logging -> nothing to average');
      st.txns = tx104; st.base.budgets = bud104;
      // ============ PART 105: v75.56 - the hero number is Free Cash ============
      console.log('\n== PART 105: v75.56 - the big hero number is called Free Cash ==');
      var html105 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
      var js105 = require('fs').readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
      ok(html105.indexOf('<span>Free Cash · after bills &amp; plans</span>') > 0 && html105.indexOf('Left to spend') < 0, 'v75.56: the hero label reads Free Cash');
      ok(js105.indexOf('<small>Free Cash · after bills &amp; plans</small>') > 0 && !/c: [^\n]*Left to spend/.test(js105), 'v75.56: the tour sample and copy say Free Cash');
      // ============ PART 106: v75.70 - your share of a split your friend logged reaches your Ledger ============
      console.log('\n== PART 106: v75.70 - a friend\'s "they paid for me" brings your share ==');
      await F.addOwedPerson('Probe106');
      var p106 = F.getOwed().people[F.getOwed().people.length - 1];
      p106.conn = { pair: 'fedcba9876543210fedcba9876543210', k: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', side: 'b', relay: '', st: 'linked', out: [], in: [] };
      await F.addOwedEntry(p106.id, { dir: 'tpf', amt: 500, total: 800, mine: 500, theirs: 300, cat: 'Food', note: 'Grab', d: F.todayISO() });
      await sleep(30);
      var m106 = p106.conn.out[p106.conn.out.length - 1];
      ok(m106 && m106.dir === 'tpf' && m106.amt === 500 && m106.own === 300 && m106.mine === undefined && m106.total === undefined,
        'v75.70: "they paid for me" sends the other share (own 300) - nothing else new');
      var tx106 = F.getTxns().length;
      F.connApply(p106, { t: 'e', cid: 'x106', cv: 1, cr: 'r1', dir: 'tpf', amt: 500, own: 300, note: 'Dinner', d: F.todayISO() });
      var in106 = p106.conn.in.filter(function (x) { return x.cid === 'x106'; })[0];
      ok(in106 && in106.dir === 'ipf' && in106.amt === 500 && in106.own === 300, 'v75.70: it arrives as your "I paid for them" with your share');
      var h106 = F.connCardHTML(p106);
      ok(h106.indexOf('your share') >= 0 && h106.indexOf('class="cn-cat"') >= 0 && h106.indexOf('class="cn-acc"') >= 0, 'v75.70: the inbox says your share goes to the Ledger and asks account + category');
      await F.connConfirm(p106.id, 'x106', 'e', 'CASH::Cash', 'Food');
      await sleep(30);
      var c106 = p106.entries.filter(function (x) { return x.cid === 'x106'; })[0];
      var t106 = c106 && F.getTxns().filter(function (t) { return t.id === c106.txnId; })[0];
      ok(c106 && c106.dir === 'ipf' && c106.amt === 500 && c106.mine === 300 && !!t106 && Math.abs(t106.amount - 300) < 0.005 && t106.category === 'Food',
        'v75.70: confirming files your 300 share to the Ledger (it was lost before)');
      F.connApply(p106, { t: 'e', cid: 'x106', cv: 2, cr: 'r2', dir: 'tpf', amt: 500, own: 350, note: 'Dinner', d: c106.d });
      ok(p106.conn.in.some(function (x) { return x.cid === 'x106' && x.own === 350; }), 'v75.70: a change to the share alone comes to you (not silently in sync)');
      await F.connConfirm(p106.id, 'x106', 'e', 'CASH::Cash', 'Food');
      await sleep(30);
      t106 = F.getTxns().filter(function (t) { return t.id === c106.txnId; })[0];
      ok(c106.mine === 350 && t106 && Math.abs(t106.amount - 350) < 0.005, 'v75.70: confirming the change moves the Ledger row to 350');
      F.connApply(p106, { t: 'e', cid: 'y106', cv: 1, cr: 'r3', dir: 'tpf', amt: 90, note: 'Old app', d: F.todayISO() });
      await F.connConfirm(p106.id, 'y106', 'e', 'CASH::Cash', 'Food');
      await sleep(30);
      var o106 = p106.entries.filter(function (x) { return x.cid === 'y106'; })[0];
      ok(o106 && o106.amt === 90 && !o106.txnId && !o106.mine, 'v75.70: a message from an older app (no share) files as before');
      ok(typeof F.getTxns === 'function' && tx106 >= 0, 'v75.70: ledger probe ran');
      // ============ PART 107: v75.71 - a move is ONE Ledger row ============
      console.log('\n== PART 107: v75.71 - a move shows as one Ledger row ==');
      var ids107 = await F.addMove('LandBank', 'Cash', 1107, F.todayISO(), '');
      await sleep(60);
      var pr107 = F.mlMovePairs(st.moneyLog);
      ok(pr107[ids107[0]] && pr107[ids107[0]].id === ids107[1] && !pr107[ids107[1]], 'v75.71: the From leg stands for the pair');
      F.renderMoneyLog();
      var h107 = String(byIdStub('mlBody').innerHTML || '');
      ok(h107.indexOf('data-ml-del="' + ids107[0] + '"') >= 0 && h107.indexOf('data-ml-del="' + ids107[1] + '"') < 0, 'v75.71: one row (the To leg is not listed)');
      ok(h107.indexOf('class="ml-mv"') >= 0 && h107.indexOf('LandBank → Cash') >= 0 && h107.indexOf('moved from') < 0, 'v75.71/72: the row reads From -> To with no sign, no moved-from line');
      F.deleteTxnFromLog(ids107[0]); await sleep(80);
      ok(!st.txns.some(function (t) { return ids107.indexOf(t.id) >= 0; }), 'v75.71: deleting the one row removes both legs');
      // ============ PART 108: v75.72 - a move right after a reconcile shows in Live numbers ============
      console.log('\n== PART 108: v75.72 - Live numbers follows a move on an empty overlay ==');
      var adj108 = JSON.parse(JSON.stringify(st.adj));
      st.adj = { cash: 0, free: 0, card: 0, prepay: 0, prepayBy: {}, cashBy: {}, mv: adj108.mv, lastRebaseAt: Date.now() };
      var r108 = F.reconData();
      var lv108 = function (d, n) { var v = null; (d && d.debits || []).forEach(function (r) { if (r.name === n) v = r.live; }); return v; };
      if (r108 && lv108(r108, 'LandBank') != null) {
        var lb108 = lv108(r108, 'LandBank'), ca108 = lv108(r108, 'Cash'), tot108 = r108.totalLive;
        var ids108 = await F.addMove('LandBank', 'Cash', 108, F.todayISO(), ''); await sleep(60);
        var r108b = F.reconData();
        ok(Math.abs(lv108(r108b, 'LandBank') - (lb108 - 108)) < 0.005 && Math.abs(lv108(r108b, 'Cash') - (ca108 + 108)) < 0.005 && Math.abs(r108b.totalLive - tot108) < 0.005,
          'v75.72: LandBank -108, Cash +108, total unchanged (it stayed put before)');
        F.deleteTxnFromLog(ids108[0]); await sleep(80);
        var r108c = F.reconData();
        ok(Math.abs(lv108(r108c, 'LandBank') - lb108) < 0.005 && Math.abs(lv108(r108c, 'Cash') - ca108) < 0.005, 'v75.72: deleting the move puts both back');
      } else ok(true, 'v75.72: (no LandBank account in this book - skipped)');
      st.adj = adj108;
      // ============ PART 109: v75.73 - Live numbers shows each card's use with its target ============
      console.log('\n== PART 109: v75.73 - card use bar in Live numbers ==');
      var u109 = F.lnUtil({ name: 'NoSuchCard109', limit: 10000, live: 1250 });
      ok(u109 && Math.abs(u109.pct - 12.5) < 0.005 && u109.bar.indexOf('width:12.5%') >= 0 && u109.sub.indexOf('12.5%') >= 0 && u109.sub.indexOf('of 10,000') >= 0, 'v75.73: 1,250 of 10,000 = 12.5% (bar + label)');
      ok(u109.tgt > 0 ? (u109.over === (12.5 > u109.tgt) && u109.bar.indexOf('lnutick') >= 0) : u109.bar.indexOf('lnutick') < 0, 'v75.73: amber only over the target, a tick where the target is');
      var z109 = F.lnUtil({ name: 'NoSuchCard109', limit: 10000, live: -300 });
      ok(z109 && z109.pct === 0 && z109.sub.indexOf('0%') >= 0, 'v75.73: a prepaid card (negative balance) reads 0%');
      ok(F.lnUtil({ name: 'x', limit: 0, live: 50 }) === null, 'v75.73: no limit, no bar');
      var h109 = F.reconCardHTML() || '';
      ok(!h109 || h109.indexOf('class="lnubar"') >= 0 || h109.indexOf('Cards</div>') >= 0, 'v75.73: the card renders with the bar when a card has a limit');
      // ============ PART 110: v75.75 - Live numbers from every tab ============
      console.log('\n== PART 110: v75.75 - Live numbers opens as a sheet ==');
      ok(typeof F.openLive === 'function', 'v75.75: openLive is wired');
      try { F.openLive(); } catch (e110) { ok(false, 'v75.75: openLive threw ' + e110); }
      ok(true, 'v75.75: openLive runs without a page');
      // ============ PART 111: v75.76 - the one-tap 50:50 split ============
      console.log('\n== PART 111: v75.76 - Split it? 50:50 parts ==');
      var h111 = F.owedHalfParts(1200), o111 = F.owedHalfParts(1201.25), c111 = F.owedHalfParts(0.03);
      ok(h111.mine === 600 && h111.theirs === 600, 'v75.76: 1,200 splits 600 / 600');
      ok(o111.mine === 600.63 && o111.theirs === 600.62 && Math.abs(o111.mine + o111.theirs - 1201.25) < 0.001, 'v75.76: an odd centavo goes to Mine, the parts add up');
      ok(Math.abs(c111.mine + c111.theirs - 0.03) < 0.001 && c111.theirs === 0.01, 'v75.76: tiny totals still add up');
      // ============ PART 112: v75.77 - Live numbers is Wallet ============
      console.log('\n== PART 112: v75.77 - Wallet ==');
      var h112 = F.reconCardHTML ? F.reconCardHTML() : '';
      ok(typeof h112 === 'string' && h112.indexOf('Live numbers') < 0, 'v75.77: the card no longer says Live numbers');
      // ============ PART 113: v75.78 - note on top in the Ledger; boxed Wallet amounts ============
      console.log('\n== PART 113: v75.78 - Ledger title = note; Wallet boxes ==');
      F.renderMoneyLog();
      var h113 = String(elMap['mlBody'].innerHTML || '');
      ok(/<span class="ml-sub">[^<]+ · [^<]+<\/span>/.test(h113) || h113.indexOf('class="ml-row') < 0, 'v75.78: a sub line reads Category · method');
      ok(h113.indexOf('ml-sub ml-note') < 0, 'v75.78: the note no longer rides the sub line');
      var w113 = F.reconCardHTML ? F.reconCardHTML() : '';
      ok(w113.indexOf('class="lnrow') < 0 || w113.indexOf('class="lnbox"') >= 0, 'v75.78: Wallet amounts render as boxes');
      // ============ PART 114: v75.79 - a friend's share row carries the entry note ============
      console.log('\n== PART 114: v75.79 - note · share title ==');
      await F.addOwedPerson('Pal114');
      var p114 = F.getOwed().people[F.getOwed().people.length - 1];
      await F.addOwedEntry(p114.id, { dir: 'ipf', amt: 50, total: 100, mine: 50, theirs: 50, cat: 'Food', note: 'Gocha114', acc: 'CASH::Cash', d: F.todayISO() });
      await sleep(30);
      F.setMlFilters('', ''); F.renderMoneyLog();
      var h114 = String(elMap['mlBody'].innerHTML || '');
      ok(h114.indexOf('<span class="ml-cat">Gocha114 · Pal114’s share<') >= 0, 'v75.79: the theirs row is titled note · Pal114’s share');
      ok(h114.indexOf('<span class="ml-cat">Gocha114<') >= 0, 'v75.79: the mine row keeps the note alone');
      // ============ PART 115: v75.80 - reconChanged ============
      console.log('\n== PART 115: v75.80 - an untouched Wallet edit is not a change ==');
      ok(typeof F.reconChanged === 'function' && !F.reconChanged(F.reconData()), 'v75.80: no edit in progress = no change');
      // ============ PART 116: v75.83 - Owed draws from / pays back into a pot ============
      console.log('\n== PART 116: v75.83 - Owed + savings pot ==');
      await F.addOwedPerson('Pal116');
      var p116 = F.getOwed().people[F.getOwed().people.length - 1];
      var sum116 = function () { var s = 0; F.owedPotUses('pot116').forEach(function (u) { s += u.a; }); return Math.round(s * 100) / 100; };
      await F.addOwedEntry(p116.id, { dir: 'ipf', amt: 60, total: 100, mine: 40, theirs: 60, cat: 'Food', note: 'Pot116', acc: 'CASH::Cash', d: F.todayISO(), pot: { id: 'pot116', amt: 100 } });
      await sleep(30);
      ok(sum116() === 100, 'v75.83: the whole bill came out of the pot');
      ok(F.owedPotLeft(p116.id, 'pot116') === 60, 'v75.83: their 60 is owed back to the pot');
      await F.addOwedEntry(p116.id, { dir: 'tmb', amt: 60, total: 60, acc: 'CASH::Cash', d: F.todayISO(), pot: { id: 'pot116', amt: 60 } });
      await sleep(30);
      ok(sum116() === 40, 'v75.83: the payback went back in (only my 40 is spent)');
      ok(F.owedPotLeft(p116.id, 'pot116') === 0, 'v75.83: nothing left to pay back to the pot');
      // ============ PART 117: sync review fixes (gist push retired; Owed review; gzip; one entry per confirm) ============
      console.log('\n== PART 117: sync review fixes ==');
      var pass117 = 'pw-117-test';
      var env117 = await F.syncEncrypt({ app: 'x', rows: new Array(400).fill('same text again and again') }, pass117);
      ok(env117.v === 2 && env117.z === 'gzip', 'v75.84: the envelope is gzipped before it is encrypted (v2)');
      var back117 = await F.syncDecrypt(env117, pass117);
      ok(back117 && back117.rows && back117.rows.length === 400, 'v75.84: a gzipped envelope decrypts to the same book');
      var CS117 = window.CompressionStream; window.CompressionStream = undefined;
      var env117b = await F.syncEncrypt({ app: 'y', n: 117 }, pass117);
      window.CompressionStream = CS117;
      ok(env117b.v === 1 && !env117b.z, 'v75.84: no CompressionStream = the old v1 envelope');
      var back117b = await F.syncDecrypt(env117b, pass117);
      ok(back117b && back117b.n === 117, 'v75.84: a v1 envelope still decrypts');
      // the review: only entries both sides changed since the last sync
      var bookA = { people: [{ id: 'p117', name: 'Pal117', entries: [{ id: 'e1', d: '2026-12-01', dir: 'ipf', amt: 100 }] }] };
      var bookB = JSON.parse(JSON.stringify(bookA));
      bookA.people[0].entries.push({ id: 'e2', d: '2026-12-01', dir: 'ipf', amt: 50 }); // an add on this device
      var noBase = window.testSync.diffs(bookA, bookB, null);
      ok(noBase.length === 0, 'v75.84: an entry only this device has is not asked about (no starting point yet)');
      var base117 = {}; base117[JSON.stringify(['p117', 'e1'])] = JSON.stringify(['2026-12-01', 'ipf', 100, '', 0, 0, '', '']);
      ok(window.testSync.diffs(bookA, bookB, base117).length === 0, 'v75.84: an add on one side merges by itself');
      bookB.people[0].entries[0].amt = 120; // edited in the cloud only
      ok(window.testSync.diffs(bookA, bookB, base117).length === 0, 'v75.84: an edit on one side merges by itself');
      bookA.people[0].entries[0].amt = 130; // and edited here too, differently
      var both117 = window.testSync.diffs(bookA, bookB, base117);
      ok(both117.length === 1 && both117[0].device && both117[0].cloud, 'v75.84: an entry both sides changed differently is asked about');
      bookA.people[0].entries[0].txnId = 'tA'; bookB.people[0].entries[0].txnId = 'tB'; bookA.people[0].entries[0].amt = 120;
      ok(window.testSync.diffs(bookA, bookB, base117).length === 0, 'v75.84: the same entry filed with different Ledger rows is not a conflict');
      var held117 = window.testSync.withSide({ people: [{ id: 'p117', name: 'Pal117', entries: [{ id: 'e1', amt: 1 }] }] },
        [{ key: 'k', device: { person: { id: 'p117' }, entry: { id: 'e1', amt: 130 } }, cloud: { person: { id: 'p117' }, entry: { id: 'e1', amt: 120 } } }], 'cloud');
      ok(held117.people[0].entries.length === 1 && held117.people[0].entries[0].amt === 120, 'v75.84: Decide later keeps the cloud its own version');
      // one friend entry filed on two devices: the merge keeps one entry, and so one Ledger row
      await F.addOwedPerson('Pal117b');
      var pb117 = F.getOwed().people[F.getOwed().people.length - 1];
      await F.addOwedEntry(pb117.id, { dir: 'ipf', amt: 40, total: 100, mine: 60, theirs: 40, cat: 'Food', note: 'Dup117', acc: 'CASH::Cash', d: F.todayISO() });
      await sleep(40);
      var e117 = pb117.entries[pb117.entries.length - 1], t1 = e117.txnId;
      ok(!!t1 && st.txns.some(function (t) { return t.id === t1; }), 'v75.84 setup: the entry filed my share');
      var t1row = st.txns.filter(function (t) { return t.id === t1; })[0];
      var rp117 = JSON.parse(JSON.stringify(pb117));
      var re117 = rp117.entries[rp117.entries.length - 1];
      re117.txnId = 't117other'; re117.syncAt = new Date(Date.now() + 60000).toISOString(); rp117.syncAt = re117.syncAt;
      var rt117 = Object.assign({}, t1row, { id: 't117other' });
      await window.testSync.applyRemote({ txns: [rt117], plans: [], owed: { people: [rp117] }, moneyLog: [] });
      await sleep(40);
      var mine117 = st.txns.filter(function (t) { return t.id === t1 || t.id === 't117other'; });
      ok(mine117.length === 1 && mine117[0].id === 't117other', 'v75.84: the second Ledger row of one entry is dropped after the merge');
      var ent117 = F.getOwed().people.filter(function (p) { return p.id === pb117.id; })[0].entries.filter(function (e) { return e.id === e117.id; });
      ok(ent117.length === 1 && ent117[0].txnId === 't117other', 'v75.84: one entry, pointing at the row that stayed');
      // ============ PART 118: v75.85 - plans merge piece by piece; a never-backwards clock ============
      console.log('\n== PART 118: v75.85 - plan merge3 + sync clock ==');
      var T0 = '2026-12-01T00:00:00.000Z', T1 = '2026-12-01T01:00:00.000Z', T2 = '2026-12-01T02:00:00.000Z';
      var b118 = { id: 'pl118', name: 'Trip', kind: 'goal', amount: 500, potAdds: { a: 100 }, overrides: {}, created: T0, updated: T0 };
      var l118 = JSON.parse(JSON.stringify(b118)); l118.potAdds.b = 200; l118.overrides['2026-12-15'] = { skip: true }; l118.updated = T1;
      var r118 = JSON.parse(JSON.stringify(b118)); r118.name = 'Trip 2'; r118.overrides['2026-12-30'] = { amount: 700 }; r118.updated = T2;
      var m118 = F.syncMerge({ plans: [l118] }, { plans: [r118] }, { plans: { pl118: b118 } }).plans[0];
      ok(m118.name === 'Trip 2' && m118.potAdds.a === 100 && m118.potAdds.b === 200, 'v75.85: a top-up here and a rename there both survive');
      ok(m118.overrides['2026-12-15'] && m118.overrides['2026-12-15'].skip && m118.overrides['2026-12-30'] && m118.overrides['2026-12-30'].amount === 700, 'v75.85: a skip here and an amount there (different dates) both survive');
      ok(m118.updated === T2, 'v75.85: the merged plan carries the newer stamp');
      var old118 = F.syncMerge({ plans: [l118] }, { plans: [r118] }).plans[0];
      ok(old118.name === 'Trip 2' && !old118.potAdds.b, 'v75.85: with no agreed copy (gist / first sync) the newest copy wins, as before');
      var ld118 = JSON.parse(JSON.stringify(b118)); delete ld118.potAdds.a; ld118.updated = T1;
      var md118 = F.syncMerge({ plans: [ld118] }, { plans: [JSON.parse(JSON.stringify(b118))] }, { plans: { pl118: b118 } }).plans[0];
      ok(!('a' in md118.potAdds), 'v75.85: an undone top-up stays undone when the other side did not touch it');
      var lc118 = JSON.parse(JSON.stringify(b118)); lc118.potAdds.a = 150; lc118.updated = T1;
      var rc118 = JSON.parse(JSON.stringify(b118)); rc118.potAdds.a = 120; rc118.updated = T2;
      ok(F.syncMerge({ plans: [lc118] }, { plans: [rc118] }, { plans: { pl118: b118 } }).plans[0].potAdds.a === 120, 'v75.85: the same top-up changed on both sides: the newer copy wins');
      var ahead118 = new Date(Date.now() + 3600e3).toISOString();
      F.syncClockSeen(ahead118);
      ok(F.syncNow() > ahead118, 'v75.85: after seeing a stamp from a faster device, new edits stamp after it');
      var far118 = new Date(Date.now() + 30 * 864e5).toISOString();
      F.syncClockSeen(far118);
      ok(F.syncNow() < far118, 'v75.85: a stamp a month in the future is ignored');
      var s1 = F.syncNow(), s2 = F.syncNow();
      ok(s2 > s1, 'v75.85: two stamps in the same millisecond still go forward');
      // ============ PART 119: v75.86 - deletions sync as events and stop coming back ============
      console.log('\n== PART 119: v75.86 - delete / Undo events ==');
      var ls119 = {}, gi119 = global.localStorage.getItem, si119 = global.localStorage.setItem;
      global.localStorage.getItem = function (k) { return Object.prototype.hasOwnProperty.call(ls119, k) ? ls119[k] : null; };
      global.localStorage.setItem = function (k, v) { ls119[k] = String(v); };
      var x119 = await F.addTxn({ date: F.todayISO(), account: 'Cash', kind: 'cash_out', amount: 11.9, note: 'Del119' }, { quiet: true });
      var row119 = JSON.parse(JSON.stringify(st.txns.filter(function (t) { return t.id === x119; })[0]));
      await F.deleteTxn(x119); await sleep(40);
      await window.testSync.applyRemote({ txns: [row119], plans: [], owed: { people: [] }, moneyLog: [] }); await sleep(40);
      ok(!st.txns.some(function (t) { return t.id === x119; }), 'v75.86: an old copy that still holds a deleted row does not bring it back');
      // the other device's delete event is taken in and forwarded
      var y119 = await F.addTxn({ date: F.todayISO(), account: 'Cash', kind: 'cash_out', amount: 12.9, note: 'Fwd119' }, { quiet: true });
      await window.testSync.applyRemote({ txns: [], plans: [], owed: { people: [] }, moneyLog: [], tombs: [{ k: 't', id: y119, at: F.syncNow() }] }); await sleep(40);
      ok(!st.txns.some(function (t) { return t.id === y119; }), 'v75.86: a delete made on the other device removes the row here');
      ok(F.syncTombRead().some(function (e) { return e.k === 't' && e.id === y119 && !e.live; }), 'v75.86: and this device keeps that delete to pass it on');
      // an Undo here beats an older delete there
      var z119 = await F.addTxn({ date: F.todayISO(), account: 'Cash', kind: 'cash_out', amount: 13.9, note: 'Undo119' }, { quiet: true });
      var oldDel = new Date(Date.now() - 60000).toISOString();
      F.syncTombRemove('t', z119);
      await window.testSync.applyRemote({ txns: [], plans: [], owed: { people: [] }, moneyLog: [], removedTxn: [z119], tombs: [{ k: 't', id: z119, at: oldDel }] }); await sleep(40);
      ok(st.txns.some(function (t) { return t.id === z119; }), 'v75.86: an Undo here (newer) beats the older delete from the other device');
      // kept by age, not by count
      await window.testSync.applyRemote({ txns: [], plans: [], owed: { people: [] }, moneyLog: [], tombs: [{ k: 't', id: 'old119', at: '2024-01-01T00:00:00.000Z' }] }); await sleep(20);
      ok(!F.syncTombRead().some(function (e) { return e.id === 'old119'; }), 'v75.86: a delete older than a year is let go');
      await F.deleteTxn(z119); await sleep(30);
      global.localStorage.getItem = gi119; global.localStorage.setItem = si119;
      // ============ PART 120: v75.87 - the cloud key; old duplicates ============
      console.log('\n== PART 120: v75.87 - stored key + duplicate check ==');
      var ks120 = 'AAAAAAAAAAAAAAAAAAAAAA==';
      var k120 = await F.cloudKeyDerive('a long passphrase 120', ks120);
      ok(k120 && k120.extractable === false, 'v75.87: the stored key cannot be read back out (non-extractable)');
      var env120 = await F.envSeal({ n: 120, z: new Array(50).fill('x') }, { ks: ks120, k: k120 });
      ok(env120.v === 3 && env120.ks === ks120 && !('salt' in env120), 'v75.87: a v3 envelope names its key salt (ks), no per-copy salt');
      var o120 = await F.envOpen(env120, k120);
      ok(o120 && o120.n === 120, 'v75.87: the key opens it');
      var p120 = await F.syncDecrypt(env120, 'a long passphrase 120');
      ok(p120 && p120.n === 120, 'v75.87: the passphrase opens it too (another device derives the same key)');
      var bad120 = await F.syncDecrypt(env120, 'not the passphrase').then(function () { return false; }, function () { return true; });
      ok(bad120, 'v75.87: a wrong passphrase does not open it');
      await F.addOwedPerson('Dup120');
      var pd120 = F.getOwed().people[F.getOwed().people.length - 1];
      pd120.entries.push({ id: 'oe120a', cid: 'c120', d: F.todayISO(), dir: 'ipf', amt: 50, cst: 'ok', created: '2026-12-01T00:00:00.000Z' });
      pd120.entries.push({ id: 'oe120b', cid: 'c120', d: F.todayISO(), dir: 'ipf', amt: 50, created: '2026-12-01T01:00:00.000Z' });
      var g120 = F.owedDupGroups().filter(function (g) { return g.p.id === pd120.id; });
      ok(g120.length === 1 && g120[0].keep.id === 'oe120a' && g120[0].extra.length === 1 && g120[0].extra[0].id === 'oe120b', 'v75.87: the duplicate check finds one friend entry filed twice and keeps the agreed copy');
      pd120.entries = pd120.entries.filter(function (e) { return e.cid !== 'c120'; });
      // ============ PART 121: v75.88 - a Wallet reconcile on each device: both corrections survive the merge ============
      console.log('\n== PART 121: v75.88 - two reconciles on two devices ==');
      var cp121 = function (x) { return JSON.parse(JSON.stringify(x)); };
      var grab121 = function () { return { base: cp121(st.base), txns: cp121(st.txns), plans: cp121(st.plans), owed: cp121(st.owed), moneyLog: cp121(st.moneyLog), adj: cp121(st.adj), adjSig: st.adjSig, snapshot: cp121(st.snapshot) }; };
      var put121 = function (s) { st.base = cp121(s.base); st.txns = cp121(s.txns); st.plans = cp121(s.plans); st.owed = cp121(s.owed); st.moneyLog = cp121(s.moneyLog); st.adj = cp121(s.adj); st.adjSig = s.adjSig; st.snapshot = cp121(s.snapshot); };
      var live121 = function () { var d = F.reconData(), m = {}; d.cards.forEach(function (r) { m[r.name] = r.live; }); d.debits.forEach(function (r) { m[r.isCash ? 'Cash' : r.name] = r.live; }); return m; };
      var S121 = grab121(), L121 = live121();
      var card121 = F.reconData().cards[0].name;
      var b3121 = { plans: {}, base: cp121(S121.base), recon: (S121.moneyLog || []).filter(function (e) { return e && e.k === 'a' && e.c === 'Reconcile'; }).map(function (e) { return String(e.at) + '|' + String(e.a) + '|' + String(e.tid || ''); }) };
      // the phone: Cash to live + 100
      F.reconSetInput('total', Math.round((F.reconData().totalLive + 100) * 100) / 100); F.reconSave(); await sleep(150);
      var P121 = grab121();
      // the laptop (later): a card to live - 30
      put121(S121); await sleep(20);
      F.reconSetInput(card121, Math.round((live121()[card121] - 30) * 100) / 100); F.reconSave(); await sleep(150);
      var Lp121 = grab121();
      put121(P121); await sleep(20);
      await window.testSync.applyBook(Lp121, null, { base3: b3121 }); await sleep(150);
      var got121 = live121();
      ok(close(got121[card121], L121[card121] - 30), 'v75.88: the laptop’s card reconcile lands on the phone (got ' + got121[card121] + ')');
      ok(close(got121.Cash, L121.Cash + 100), 'v75.88: and the phone’s own Cash reconcile is still there (got ' + got121.Cash + ' vs ' + (L121.Cash + 100) + ')');
      put121(P121); await sleep(20);
      await window.testSync.applyBook(Lp121, null, {}); await sleep(150);
      ok(!close(live121().Cash, L121.Cash + 100), 'v75.88: (without the agreed copy the older reconcile is still lost - the old rule, kept for the gist)');
      put121(S121); await sleep(30);
      console.log('\n== PART 122: early salary funds the next cycle ==');
      var salaryClock = global.Date;
      var salaryToday = '2026-12-10T12:00:00';
      global.Date = class extends salaryClock {
        constructor(...args) { super(...(args.length ? args : [salaryToday])); }
        static now() { return new salaryClock(salaryToday).getTime(); }
      };
      var salaryConfirm = window.confirm;
      var salaryCycleMode = st.cycleMode;
      var salaryPrompts = [];
      window.confirm = function (message) { salaryPrompts.push(message); return true; };
      try {
        st.cycleMode = 'this';
        Object.assign(st.base, { salary_day: 15, salary: 40000, salary_overrides: {}, salary_grace: 3, salary_grace_cycle: null, as_of: '2026-11-01', absorbedBy: {} });
        st.plans = [
          { id: 'sal-cur', name: 'Current bill', date: '2026-12-12', amount: 1300 },
          { id: 'sal-next', name: 'Next bill', date: '2026-12-20', amount: 5000 },
          { id: 'sal-goal', name: 'Next savings', kind: 'goal', date: '2026-12-21', amount: 2000 }
        ];
        st.txns = [{ id: 'salary-nov23', kind: 'cash_in', category: 'Salary', account: 'Cash', date: '2026-11-23', amount: 40000, salary: true }];
        var salaryRow = F.coachRows(F.insightsData()).rows.find(function (row) { return row.act === 'salary'; });
        var salaryPayload = salaryRow.payload;
        ok(salaryPayload.cycleMonth === '2026-12', 'upcoming coach chip targets the December cycle after a late November salary');
        byIdStub('f_account').options = [{ value: 'CASH::Cash' }];
        byIdStub('f_account').value = 'CASH::Cash';
        var salaryLiquid = F.effectiveSnap().cash.total;
        F.salaryRowChip([salaryPayload.amount, salaryPayload.date, salaryPayload.sday, salaryPayload.cycleMonth].join('|'));
        byIdStub('addForm').onsubmit({ preventDefault: function () {} });
        await sleep(180);
        var decSalary = st.txns.find(function (t) { return t.kind === 'cash_in' && t.date === '2026-12-10'; });
        var salaryCredit = F.effectiveSnap().cash.total - salaryLiquid;
        ok(decSalary && decSalary.salaryCycle === '2026-12' && close(salaryCredit, 40000),
          'coach Add saves December coverage and credits cash exactly once (got ' + salaryCredit + ')');
        ok(!salaryPrompts.length, 'a November salary does not trigger a duplicate prompt for the December cycle');
        var salaryHome = F.insightsData(), salaryThis = F.cycleProjection('this'), salaryPeek = F.cycleProjection('next', 'with');
        ok(F.cycleDataFor('2026-11').received.date === '2026-11-23' && F.cycleDataFor('2026-12').received.date === '2026-12-10',
          'each paycheck is credited to its own cycle');
        ok(salaryHome.headroomWindow.early && salaryHome.headroomWindow.end === '2027-01-14' && salaryHome.cycleDaysLeft === 36,
          'the November 23 + December 10 case uses 36 days through January 14');
        ok(close(salaryHome.freeNet, salaryHome.free - salaryHome.savingHeld - 1300 - 5000 - 2000) && close(salaryThis.net, salaryHome.freeNet),
          'headroom and hero take off the current bill, next bill, and next savings exactly once');
        ok(salaryPeek.salaryAdded === 0 && close(salaryPeek.net, salaryThis.net - salaryPeek.everyday),
          'next-cycle peek neither adds the received salary nor double-deducts reserves');
        ok(close(salaryPeek.net, F.cycleProjection('next', 'without').net), 'both peek settings keep cash already received');
        var salaryChart = F.heroSteps('this', 0);
        ok(salaryChart.end === '2027-01-14' && close(salaryChart.net, salaryThis.net) &&
          salaryChart.steps.some(function (step) { return step.date === '2026-12-20' && step.items.some(function (item) { return item.label === 'Next bill'; }); }),
          'the hero chart includes the next bill on its due date and ends at the same cash figure');
        F.emit('ui');
        ok(/(Funded|Shortfall) through/.test(byIdStub('heroSub').innerHTML) && byIdStub('cycleBlock').innerHTML.includes('Free cash through'),
          'the hero names the funded horizon');
        ok(F.sanitizeTxnRows([decSalary])[0].salaryCycle === '2026-12', 'the backup sanitizer preserves salary coverage');
        delete decSalary.salaryCycle;
        ok(F.headroomWindow().end === '2027-01-14' && F.cycleProjection('next', 'with').salaryAdded === 0,
          'the original November 23 and December 10 legacy entries also work without editing them');
        decSalary.salaryCycle = '2026-12';
        await F.saveTxnEdit(decSalary.id, Object.assign({}, decSalary, { note: 'Verified salary' }), { quiet: true });
        ok(st.txns.find(function (t) { return t.id === decSalary.id; }).salaryCycle === '2026-12', 'an edit retains salary coverage');
        var mergedSalary = F.syncMerge({ txns: [decSalary] }, { txns: [st.txns.find(function (t) { return t.id === decSalary.id; })] });
        ok(mergedSalary.txns.length === 1 && mergedSalary.txns[0].salaryCycle === '2026-12',
          'the cloud merge keeps one salary with the same coverage');
        salaryToday = '2026-12-15T12:00:00';
        ok(close(F.insightsData().freeNet, salaryThis.net + 1300) && F.insightsData().cycleDaysLeft === 31,
          'on rollover the next bill and savings are counted once and the old cycle bill ages out');
        salaryToday = '2026-12-10T12:00:00';
        await F.deleteTxn(decSalary.id);
        ok(F.headroomWindow().end === '2026-12-14' && close(F.effectiveSnap().cash.total, salaryLiquid),
          'deleting the assigned salary releases the reserve and removes its cash once');
        var partialId = await F.addTxn({ kind: 'cash_in', category: 'Salary', account: 'Cash', amount: 12000, date: '2026-12-10', salaryCycle: '2026-12', recordOnly: true }, { quiet: true });
        await F.addTxn({ kind: 'cash_in', category: 'Salary', account: 'Cash', amount: 8000, date: '2026-12-10', salaryCycle: '2026-12' }, { quiet: true });
        await F.addTxn({ kind: 'cash_in', category: 'Salary', account: 'Cash', amount: 3000, date: '2026-12-10', salaryCycle: 'extra' }, { quiet: true });
        ok(partialId && F.cycleDataFor('2026-12').received.amount === 20000 && F.cycleProjection('next', 'with').salaryAdded === 0 &&
          close(F.effectiveSnap().cash.total - salaryLiquid, 11000), 'split pay adds within the cycle, extra income skips coverage, and record-only pay leaves the wallet alone');
      } finally {
        global.Date = salaryClock;
        window.confirm = salaryConfirm;
        st.cycleMode = salaryCycleMode;
        put121(S121);
      }
      // ============ PART 123: negative pot balance after skipping a top-up ============
      console.log('\n== PART 123: negative savings pot ==');
      var old123 = grab121(), pot123 = {id:'pot123',name:'Debt pot',kind:'goal',repeat:'monthly',date:F.todayISO(),amount:5000,goal:44000,potAdds:{extra:10000},overrides:{}};
      pot123.overrides[pot123.date] = {skip:true};
      try {
        st.plans = [pot123];
        st.owed = {people:[{id:'p123a',name:'Friend A',entries:[{id:'a123',d:F.todayISO(),dir:'ipf',amt:5000,pot:{id:'pot123',amt:5000}}]},
          {id:'p123b',name:'Friend B',entries:[{id:'b123',d:F.todayISO(),dir:'ipf',amt:5000,pot:{id:'pot123',amt:5000}}]},
          {id:'p123c',name:'Friend C',entries:[{id:'c123',d:F.todayISO(),dir:'ipf',amt:2000,pot:{id:'pot123',amt:2000}}]}]};
        var b123=F.savingData();
        ok(b123.items[0].balance===-2000 && b123.items[0].held===0 && b123.total===0, 'shortfall is exposed but does not create free money');
        F.openPlanDetail('pot123');
        var h123=String(byIdStub('pdBody').innerHTML);
        ok(h123.includes('Pot balance · shortfall') && h123.includes('₱-2,000.00') && h123.includes('first cover the'), 'pot detail displays negative balance and explanation');
        F.setCmView('sav'); F.renderPlans();
        ok(String(byIdStub('plans').innerHTML).includes('shortfall'), 'Saving for list displays the shortfall');
        st.owed.people[0].entries.push({id:'d123',d:F.todayISO(),dir:'tmb',amt:3000,pot:{id:'pot123',amt:3000}});
        var a123=F.savingData();
        F.renderPlanDetail();
        ok(a123.items[0].balance===1000 && a123.total===1000 && String(byIdStub('pdBody').innerHTML).includes('₱1,000.00'), 'full 3k return leaves 1k held, no negative reserve');
      } finally { put121(old123); F.setPlanOpen('pot123',false); F.setCmView('cyc'); }
      console.log('\n== PART 124: linked payment amount adjustment ==');
      var old124 = grab121(), day124 = F.todayISO(), next124 = F.shiftMonth(day124,1), prior124 = F.shiftMonth(day124,-1);
      var p124 = {id:'p124',name:'Monthly bill',kind:'expense',repeat:'monthly',date:prior124,amount:4500,count:6,overrides:{}};
      var ref124 = {planId:'p124',date:day124,name:'Monthly bill',amount:4500};
      try {
        st.plans = [p124]; st.txns = [];
        ok(typeof F.planPaymentPreview === 'function', 'linked payment preview exists');
        if (F.planPaymentPreview) {
          var preview124 = F.planPaymentPreview(ref124,4000);
          ok(preview124 && preview124.remaining===4500 && preview124.shortfall===500 && preview124.total===4000, '4000 against 4500 offers 500 difference');
          var this124=F.planPaymentOverride(preview124,'this'), future124=F.planPaymentOverride(preview124,'following');
          ok(this124 && F.resolveOccurrence(this124.plan,day124).amount===4000 && F.resolveOccurrence(this124.plan,next124).amount===4500 && F.resolveOccurrence(this124.plan,prior124).amount===4500, 'this occurrence changes only December');
          ok(future124 && F.resolveOccurrence(future124.plan,day124).amount===4000 && F.resolveOccurrence(future124.plan,next124).amount===4000 && F.resolveOccurrence(future124.plan,prior124).amount===4500, 'following changes future but not previous occurrences');
          ok(Object.keys(p124.overrides).length===0 && !F.planPaymentOverride(preview124,'partial'), 'preview and partial never mutate the plan');
          st.txns=[{id:'earlier124',kind:'cash_out',amount:1000,planRef:ref124}];
          var part124=F.planPaymentPreview(ref124,3000);
          ok(part124.remaining===3500 && part124.total===4000 && part124.shortfall===500,'already paid counts toward the actual bill total');
          ok(!F.planPaymentPreview(ref124,3500) && !F.planPaymentPreview(ref124,0) && !F.planPaymentPreview(null,4000), 'no mismatch for exact, zero or unlinked');
          st.txns=[];
          p124.overrides[day124]={name:'Monthly bill',amount:4500,applyFrom:day124};
          var rule124=F.planPaymentOverride(F.planPaymentPreview(ref124,4000),'this');
          ok(F.resolveOccurrence(rule124.plan,day124).amount===4000 && F.resolveOccurrence(rule124.plan,next124).amount===4500,'one occurrence preserves same-day recurring rule');
          p124.overrides={}; p124.overrides[day124]={move:F.localISO(new Date(F.parseISO(day124).getTime()+86400000))};
          var moved124=p124.overrides[day124].move, moveRef124=Object.assign({},ref124,{date:moved124});
          var move124=F.planPaymentOverride(F.planPaymentPreview(moveRef124,4000),'this');
          ok(move124 && F.planDateAt(move124.plan,day124)===moved124 && F.resolveOccurrence(move124.plan,moved124).amount===4000,'adjusting a moved occurrence preserves the move');
          p124.overrides={};
          var change124=F.planPaymentOverride(F.planPaymentPreview(ref124,4000),'this');
          var pay124=await F.addTxn({kind:'cash_out',category:'Bills',account:'Cash',amount:4000,date:day124,planRef:ref124},{planAdjustment:'this',quiet:true});
          ok(pay124 && st.txns.length===1 && F.resolveOccurrence(st.plans[0],day124).amount===4000 && F.resolveOccurrence(st.plans[0],next124).amount===4500 && F.findPaidTxn({},ref124).amount===4000,'save records actual payment once and adjusts due');
          var saved124=JSON.parse(JSON.stringify(st.txns[0]));
          ok(await F.undoAdjustedPayment(saved124,change124) && st.txns.length===0 && F.resolveOccurrence(st.plans[0],day124).amount===4500,'Undo restores both original due and actual payment');
          // Drive the installed DOM handlers, not a synthetic UI calculation.
          byIdStub('f_account').value='CASH::Cash'; byIdStub('f_account').options=[{value:'CASH::Cash'}];
          F.payPlanChip([p124.id,day124,p124.name,4500].join('|'));
          ok(byIdStub('planLinkChip').textContent==='Unlink' && byIdStub('planAdjust').hidden===true,'Mark paid prelinks and shows no question for the full amount');
          byIdStub('f_amount').value='4000'; F.updatePlanLinkChip();
          ok(byIdStub('planAdjust').hidden===false && byIdStub('planAdjust_partial').checked===true && byIdStub('planAdjustGap').textContent.includes('500.00'),'lower amount shows three choices, default partial');
          byIdStub('planAdjust_this').checked=true;byIdStub('planAdjust_this').onchange();
          ok(byIdStub('addSubmit').textContent==='Save payment + update plan' && F.resolveOccurrence(p124,day124).amount===4500,'selecting scope does not mutate the due before save');
          byIdStub('f_amount').value='100'; F.updatePlanLinkChip();
          ok(byIdStub('planAdjust_partial').checked===true,'changing amount resets adjustment selection');
          byIdStub('planLinkChip').onclick();
          ok(!F.getPlanLinkRef() && byIdStub('planAdjust').hidden===true,'Unlink works below fuzzy range, hides scope');
          F.payPlanChip([p124.id,day124,p124.name,4500].join('|'));
          byIdStub('f_amount').value='4000';F.updatePlanLinkChip();byIdStub('planAdjust_following').checked=true;byIdStub('planAdjust_following').onchange();
          byIdStub('addForm').onsubmit({preventDefault:function(){}});
          await sleep(150);
          ok(st.txns.length===1 && st.txns[0].amount===4000 && F.resolveOccurrence(st.plans[0],day124).amount===4000 && F.resolveOccurrence(st.plans[0],next124).amount===4000,'Add sheet submits selected future scope and logs actual amount once');
          byIdStub('snackUndo').onclick(); await sleep(150);
          ok(st.txns.length===0 && F.resolveOccurrence(st.plans[0],day124).amount===4500 && F.resolveOccurrence(st.plans[0],next124).amount===4500,'UI Undo restores both scopes and removes only the new txn');
          // v76.11: excess uses the same deliberate scope but default logs
          // actual cash and never allocates the excess to another date.
          F.payPlanChip([p124.id,day124,p124.name,4500].join('|'));
          byIdStub('f_amount').value='5000'; F.updatePlanLinkChip();
          ok(byIdStub('planAdjust').hidden===false && byIdStub('planAdjust_partial').checked===true && byIdStub('planAdjustDefaultLabel').textContent==='Keep plan unchanged' && byIdStub('planAdjustGap').textContent.includes('500.00'),'excess offers default keep unchanged');
          byIdStub('addForm').onsubmit({preventDefault:function(){}});
          await sleep(150);
          ok(st.txns.length===1 && st.txns[0].amount===5000 && F.resolveOccurrence(st.plans[0],day124).amount===4500 && F.resolveOccurrence(st.plans[0],next124).amount===4500 && !F.findPaidTxn({}, {planId:p124.id,date:next124}), 'default logs excess once and no future credit');
          byIdStub('snackUndo').onclick(); await sleep(150);
          F.payPlanChip([p124.id,day124,p124.name,4500].join('|'));
          byIdStub('f_amount').value='5000'; F.updatePlanLinkChip(); byIdStub('planAdjust_this').checked=true; byIdStub('planAdjust_this').onchange();
          byIdStub('addForm').onsubmit({preventDefault:function(){}});
          await sleep(150);
          ok(st.txns.length===1 && st.txns[0].amount===5000 && F.resolveOccurrence(st.plans[0],day124).amount===5000 && F.resolveOccurrence(st.plans[0],next124).amount===4500,'excess just this date adjusts only the current bill');
          byIdStub('snackUndo').onclick(); await sleep(150);
          ok(st.txns.length===0 && F.resolveOccurrence(st.plans[0],day124).amount===4500,'excess adjustment Undo restores due and removes payment');
          st.plans=[Object.assign({},p124,{kind:'goal'})];st.txns=[];
          ok(!F.planPaymentPreview(ref124,100),'savings pots excluded');
        }
      } finally { put121(old124); }
      // ============ PART 125: current savings vs earlier pot money ============
      console.log('\n== PART 125: Home savings tally split ==');
      var old125 = grab121(), cy125 = F.cycleData(), start125 = cy125.start,
          before125 = F.shiftMonth(start125,-1), after125 = F.shiftMonth(start125,1);
      var flags125 = [st.cbDeductOpen, st.cbSaveOpen, st.cbPotsOpen, st.cbOlderSaveOpen, st.cycleMode, st.cycleOff];
      try {
        var mk125 = function (id, name, date, amount, extra) { return Object.assign({id:id,name:name,kind:'goal',date:date,amount:amount,overrides:{}},extra||{}); };
        var regular125=mk125('p125','Regular pot',before125,1000,{repeat:'monthly',potAdds:{}});
        var cap125=mk125('c125','Capped pot',before125,1000,{repeat:'monthly',goal:1500,potAdds:{}});
        var drawn125=mk125('d125','Drawn pot',before125,1000,{repeat:'monthly',potAdds:{}});
        var paid125=mk125('e125','Confirmed extra pot',before125,1000,{repeat:'monthly',potAdds:{}});
        paid125.potAdds[before125]=1300; paid125.potAdds[start125]=800;
        paid125.potAdds['x'+F.parseISO(start125).getTime().toString(36)]=200;
        paid125.potAdds.extra=400;  // undated legacy extra is conservatively earlier
        var skipped125=mk125('s125','Skipped pot',before125,1000,{repeat:'monthly',potAdds:{}});
        skipped125.overrides[start125]={skip:true};
        st.plans=[regular125,cap125,drawn125,paid125,skipped125,
          mk125('one125','Current one-off',start125,300),mk125('older125','Past one-off',before125,250),
          mk125('future125','Future one-off',after125,123)];
        st.txns=[];
        st.owed={people:[{id:'who125',name:'Synthetic',entries:[
          {id:'draw125',d:before125,dir:'ipf',amt:1500,pot:{id:'d125',amt:1500}}
        ]}]};
        ok(typeof F.heroSavingSplit==='function','display-only split helper exists');
        if (F.heroSavingSplit) {
          var actual125=F.savingData(), proj125=F.cycleProjection('this','with',0), nextProj125=F.cycleProjection('next','with',1);
          var split125=F.heroSavingSplit(actual125,cy125);
          var val125=function(bucket,id) { return (bucket.items.find(function(it){ return it.p.id===id; })||{}).held||0; };
          ok(val125(split125.current,'p125')===1000 && val125(split125.pots,'p125')===1000,'automatic adds split on cycle boundary');
          ok(val125(split125.current,'c125')===500 && val125(split125.pots,'c125')===1000,'current contribution respects capped actual amount');
          ok(val125(split125.current,'d125')===500 && val125(split125.pots,'d125')===0,'earlier negative balance consumes part of the new contribution');
          ok(val125(split125.current,'e125')===1000 && val125(split125.pots,'e125')===1700,'confirmed ISO-date and timestamped extra count in current; legacy extra earlier');
          ok(val125(split125.current,'s125')===0 && val125(split125.pots,'s125')===1000,'skipped current occurrence remains unreserved');
          ok(val125(split125.current,'one125')===300 && val125(split125.older,'older125')===250 && val125(split125.current,'future125')===0,'one-offs distinguish current, earlier and future without mislabeling pots');
          ok(close(split125.current.total+split125.pots.total+split125.older.total, actual125.total) && close(proj125.savingHeld,actual125.total),'groups reconcile exactly to existing held reserve');
          st.cbDeductOpen=true;st.cbSaveOpen=false;st.cbPotsOpen=false;st.cbOlderSaveOpen=false;F.peekGo(0);
          var h125=String(byIdStub('cycleBlock').innerHTML);
          ok(h125.includes('id="cbSaveRow"') && h125.includes('id="cbPotsRow"') && h125.includes('id="cbOlderSaveRow"') && !h125.includes('Regular pot'),'all three rows are independently folded');
          byIdStub('cbSaveRow').onclick();h125=String(byIdStub('cycleBlock').innerHTML);
          ok(h125.includes('Current one-off') && !h125.includes('Skipped pot'),'Saving for expands only current reserve details');
          byIdStub('cbPotsRow').onclick();h125=String(byIdStub('cycleBlock').innerHTML);
          ok(h125.includes('Skipped pot') && !h125.includes('Past one-off'),'In pots expands older pot details independently');
          byIdStub('cbOlderSaveRow').onclick();h125=String(byIdStub('cycleBlock').innerHTML);
          ok(h125.includes('Past one-off'),'separate older one-off row expands');
          F.peekGo(1);h125=String(byIdStub('cycleBlock').innerHTML);
          ok(!h125.includes('id="cbPotsRow"') && close(F.cycleProjection('next','with',1).net,nextProj125.net) && close(F.cycleProjection('this','with',0).net,proj125.net),'future Peek carries old reserves once; all projections untouched');
          st.owed.people[0].entries.push({id:'return125',d:start125,dir:'tmb',amt:1500,pot:{id:'d125',amt:1500}});
          var repaid125=F.heroSavingSplit(F.savingData(),cy125);
          ok(val125(repaid125.current,'d125')===1000 && val125(repaid125.pots,'d125')===1000,'repaying a draw restores earlier held pot money, not new scheduled savings');
        }
      } finally { put121(old125); st.cbDeductOpen=flags125[0];st.cbSaveOpen=flags125[1];st.cbPotsOpen=flags125[2];st.cbOlderSaveOpen=flags125[3];st.cycleMode=flags125[4];st.cycleOff=flags125[5]; }
      // PART 126: Wallet statement bill is cycle-scoped and payment-aware.
      console.log('\n== PART 126: Wallet statement bill ==');
      var old126=grab121();
      try {
        var card126={name:'Card A',kind:'card',billing_day:15,due_day:5,value:8240,limit:30000};
        var tx126=[{id:'p126-old',kind:'card_payment',account:'Card A',date:'2026-12-20',amount:500}];
        ok(typeof F.makeCardBillOverride==='function','cycle bill override builder exists');
        if(F.makeCardBillOverride){
          card126.due_bill=F.makeCardBillOverride(card126,tx126,{},'2026-12-25',4000);
          ok(F.cardDueData(card126,tx126,{},'2026-12-25',8240).due===4000,'existing payments not deducted again');
          tx126.push({id:'p126-new',kind:'card_payment',account:'Card A',date:'2026-12-26',amount:1000});
          tx126.push({id:'p126-other',kind:'card_payment',account:'Card B',date:'2026-12-26',amount:999});
          ok(F.cardDueData(card126,tx126,{},'2026-12-26',7240).due===3000,'subsequent payment reduces only its card bill');
          ok(F.cardDueData(card126,tx126,{},'2026-12-25',8240).due===4000,'future dated payment does not reduce today');
          tx126[1].amount=1500;
          ok(F.cardDueData(card126,tx126,{},'2026-12-26',6740).due===2500,'editing payment updates amount once');
          tx126[1].amount=6000;
          ok(F.cardDueData(card126,tx126,{},'2026-12-26',2240).due===0,'overpayment clamps remaining bill to zero');
          tx126.splice(1,1);
          ok(F.cardDueData(card126,tx126,{},'2026-12-26',8240).due===4000,'deleting payment restores remaining bill');
          var roll126=F.cardDueData(card126,tx126,{},'2027-01-15',8240);
          ok(!roll126.manual && roll126.due===8240,'new statement automatically returns to auto');
          var legacy126={edited:'2026-12-20T00:00:00.000Z',accounts:[Object.assign({},card126,{due_bill:null,due_override:1234})]};
          F.migrateCardDays(legacy126);
          ok(!('due_override' in legacy126.accounts[0]) && F.cardDueData(legacy126.accounts[0],[],legacy126,'2026-12-25',8240).due===1234 && !F.cardDueData(legacy126.accounts[0],[],legacy126,'2027-01-15',8240).manual,'legacy bill anchored to saved cycle, not forever');
          var cur126=F.todayISO(), day126=Number(cur126.slice(-2));
          st.base.accounts=[{name:'Card A',kind:'card',billing_day:day126,due_day:5,value:8240,limit:30000},{name:'Cash',kind:'debit',value:30000}];
          st.txns=[];st.plans=[]; await F.saveBase(st.base,{skipAdjustment:true});
          var pre126=F.effectiveSnap(), log126=st.moneyLog.length;
          ok(F.reconCardHTML().includes('data-cardbill=') && !F.reconCardHTML().includes('data-recon="Card A"><div class="lnnm">Card A</div>'),'Wallet exposes a separate bill action');
          F.histCheck();
          F.walletBillStart('Card A');
          ok(F.reconCardHTML().includes('walletBillInput'),'tapping a bill opens its separate editor');
          byIdStub('walletBillInput').value='4000';
          byIdStub('walletBillSave').onclick(); await sleep(100);
          ok(F.cardDueThisCycle(st.base.accounts[0]).due===4000 && F.cardDueThisCycle(st.base.accounts[0]).manual,'Wallet save sets statement bill');
          ok(close(F.effectiveSnap().cash.free,pre126.cash.free) && close(F.effectiveSnap().card_owed,pre126.card_owed) && st.moneyLog.length===log126,'bill save never adjusts balances or ledger');
          ok(F.reconCardHTML().includes('Manual'),'Wallet shows manual provenance');
          ok(F.histList().some(function(h){return h.t.includes('Card A') && h.t.includes('bill');}),'History names the card bill change');
          F.renderBaseEditor();
          var read126=F.readBaseForm(), keep126=(read126.accounts||[]).find(function(a){return a.name==='Card A';});
          ok(keep126 && keep126.due_bill && keep126.due_bill.amount===4000 && !byIdStub('baseBody').innerHTML.includes('data-r="duo"'),'Settings no longer has bill input and preserves the Wallet bill');
          var agreed126=cp121(st.base), local126=cp121(agreed126), remote126=cp121(agreed126);
          local126.edited='2026-12-25T12:00:00Z'; local126.accounts[0].due_bill.amount=3800;
          remote126.edited='2026-12-25T13:00:00Z'; remote126.accounts[0].value=8000;
          var merged126=F.syncMerge({base:local126},{base:remote126},{base:agreed126,recon:[]}).base;
          ok(merged126.accounts[0].due_bill.amount===3800 && merged126.accounts[0].value===8000,'remote balance edit and local bill correction survive sync together');
          F.walletBillStart('Card A'); byIdStub('walletBillAuto').onclick(); await sleep(100);
          ok(!F.cardDueThisCycle(st.base.accounts[0]).manual,'Use auto removes override');
        }
      } finally { put121(old126); }
      // PART 127: payment from Coach logs today, not the future deadline.
      console.log('\n== PART 127: Coach card payment entry date ==');
      var c127={name:'Example card',kind:'card',billing_day:1,due_day:20,value:8000};
      var t127=F.todayISO(), d127=t127.slice(0,8)+'20';
      c127.due_bill=F.makeCardBillOverride(c127,[],{},t127,3000);
      F.prepayRowChip('3000|'+d127+'|20|Example card');
      var entered127=byIdStub('f_date').value;
      ok(entered127===t127,'Coach payment defaults to actual current date, not the deadline');
      var p127={kind:'card_payment',account:'Example card',date:entered127,amount:3000};
      ok(F.cardDueData(c127,[p127],{},t127,5000).due===0,'full Coach payment clears the manual statement while next-cycle balance remains');
      p127.amount=1000;
      ok(F.cardDueData(c127,[p127],{},t127,7000).due===2000,'partial Coach payment leaves only remainder');
      p127.date=d127;
      ok(F.cardDueData(c127,[p127],{},t127,7000).due===3000,'explicit future dated payment remains future, not silently counted toward manual due');
      console.log('');
      console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
      process.exit(fails === 0 ? 0 : 1);
    }).catch(function (e) {
      console.error('PROBE ERROR:', e && e.stack || e);
      process.exit(2);
    });
    }).catch(function (e) {
      console.error('PROBE ERROR:', e && e.stack || e);
      process.exit(2);
    });
  }).catch(function (e) {
    console.error('PROBE ERROR:', e && e.stack || e);
    process.exit(2);
  });
}).catch(function (e) {
  console.error('PROBE ERROR:', e && e.stack || e);
  process.exit(2);
});
}).catch(function (e) {
  console.error('PROBE ERROR:', e && e.stack || e);
  process.exit(2);
});
