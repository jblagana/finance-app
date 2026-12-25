/* Fin.AI PWA coach chat — the Coach tab.
 *
 * Rule-based and fully local: it answers from the same data the app's tiles
 * use — the local base snapshot (accounts, salary, debts, budgets, one-offs,
 * sinking) computed on this phone, plus this phone's plans and entries — so it
 * works with no signal and no sheet.
 *
 * It never writes on its own: every change (plan, expense, story-mode base edit)
 * is confirmed with a button and goes through the app's own actions
 * (window.FinApp), so chat-made plans/entries/base changes behave exactly like
 * the forms (same stores, same deficit math, same saveBase recompute).
 *
 * v35 story mode: a casual update ("my salary in october is 25k, water went up
 * to 1800") is parsed into validated change objects, shown as a draft card you
 * can edit line by line, and only on confirm is it applied through
 * FinApp.applyBaseChanges — with a one-tap undo (FinApp.undoBaseStory) that the
 * app keeps in its own meta store. Chat never mutates the app's base directly.
 *
 * v38 ask loop: a "One number short" card remembers its question (pendingAsk).
 * If the very next message is a bare number ("24k"), a named amount
 * ("gcash is 4k"), or a bare month ("october"), it is re-parsed as
 * question + answer through the same story flow and completes the draft;
 * anything else closes the question and routes normally. Nothing is ever
 * written without a confirmed draft.
 *
 * The rule engine owns every command and stays the only writer. v68
 * rules-first: the rule engine runs BEFORE the online coach ALWAYS — every
 * command and story it owns is answered locally. Only an open question that
 * slips past the rules reaches the ONLINE coach (a hosted LLM the user
 * connects in Settings), and only while "let the coach answer questions the
 * rules don't own" is on (Settings, default ON); a reply to an open draft
 * that the rules can't re-parse goes to the coach, which corrects the draft
 * instead of stacking a new one. When the toggle is off or the coach is
 * off / offline / not configured, the fallback card stands in. The
 * deterministic story/semantic scorer (v37) stays — it's part of the rule
 * engine.
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || !window.FinApp) return;

  var F = window.FinApp;

  // v38: the last "One number short" card remembers its question so the very
  // next bare answer can complete it. kind: 'amt' (a number) or 'month'.
  // Cleared on a non-answer, on any action, and on page reload.
  var pendingAsk = null; // { t: <normalized question text>, kind: 'amt' | 'month' }
  // v55: the latest UNCONFIRMED change draft (local story or coach JSON). While
  // it's open, the user's next words are a reply to that draft — the coach
  // corrects or confirms it instead of the engine stacking a new draft.
  // Cleared on confirm / discard / last line dropped; restored on open.
  var openDraft = null; // { say: <coach line>, lines: [<draft row label>, ...] }
  // v46: short coach memory — the last few turns (user text + tag-stripped bot
  // text), rebuilt on every send and folded into the coach prompt so the coach
  // follows the conversation instead of answering each message in isolation.
  var recentHist = [];
  var RX_ANS_AMT = /^(?:it'?s|its|is|about|around|roughly|like|maybe|just|now|total|new)?\s*(?:php|\u20b1|pesos?)?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:k\b|thousand)?\s*(?:php|\u20b1|pesos?)?[?.!]*$/;
  var RX_ANS_NAMED = /^[a-z][a-z'&\- ]{0,39}?\s+(?:is|was|at|of|to|equals|running|sits)(?:\s+(?:at|around|about|roughly))?\s+(?:php|\u20b1|pesos?)?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:k\b|thousand)?\s*(?:php|\u20b1|pesos?)?[?.!]*$/;
  var RX_ANS_MONTH = /^(?:in|for|of|say|its|it'?s|that'?s|the)?\s*(?:next month|last month|this month|january|february|march|april|may|june|july|august|september|october|november|december|sept|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\b\s*[?.!]*$/;
  // v68 item 3: a bare kind word answers the "which one?" account question
  var RX_KIND_ANS = /^(?:a|the|my|its|it'?s|on)?\s*(?:credit\s+)?(?:card|cc|debit|cash|e-?wallet|wallet|gcash)\b\s*[?.!]*$/i;
  // v38: what the remembered question is about (stored name or 'salary'). A
  // named answer like "gcash is 4k" only counts if the name fits this entity,
  // so an off-topic sentence never fills a draft for something else.
  function askEntity(a) {
    var m = / for ([a-z0-9'&\-/ ]+?)\?$/i.exec(a || '');
    if (m) return m[1].trim();
    m = / the ([a-z0-9'&\-/ ]+?) payment for/i.exec(a || '');
    if (m) return m[1].trim();
    return (a || '').indexOf('salary') !== -1 ? 'salary' : null;
  }

  // ---------- small helpers (self-contained; mirror app.js conventions) ----------
  function byId(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function norm(s) {
    var t = String(s == null ? '' : s).toLowerCase().replace(/[’‘]/g, "'");
    t = t
      .replace(/\bu\b/g, 'you')
      .replace(/\bur\b/g, 'your')
      .replace(/\bwhats\b/g, "what's")
      .replace(/\bwhos\b/g, "who's")
      .replace(/\bim\b/g, "i'm")
      .replace(/\bdont\b/g, "don't")
      .replace(/\bcant\b/g, "can't")
      .replace(/\bwont\b/g, "won't")
      .replace(/\bthx\b/g, 'thanks')
      .replace(/\bty\b/g, 'thanks')
      .replace(/\b(pls|plz)\b/g, 'please');
    return t.replace(/\s+/g, ' ').trim();
  }
  function num(s) { return Number(String(s).replace(/,/g, '')) || 0; }
  function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }
  function money(v) {
    var n = Number(v) || 0;
    var sign = n < 0 ? '-' : '';
    return 'PHP ' + sign + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtNum(v) { return Math.round(Number(v) || 0).toLocaleString('en-US'); }
  // v75.20 (the chat mockup): the chat shows the peso sign ('PHP 56,608.36' wrapped at phone width)
  function pesoHtml(h) { return String(h == null ? '' : h).replace(/PHP\s*(-?)\s*(\d)/g, function (m0, sg, d) { return (sg ? '\u2212' : '') + '\u20b1' + d; }); }
  // Display-only currency tokens: keep the complete amount on one line.
  // Only text segments are touched; attributes and existing markup stay intact.
  // Stored chat messages remain unchanged, including older replies.
  function chatMoneyHtml(h) {
    return String(h == null ? '' : h).split(/(<(?:[^>"']|"[^"]*"|'[^']*')*>)/g).map(function (part, i) {
      if (i % 2) return part;
      return pesoHtml(part).replace(/(?:[+−-][ \t]*)?₱[ \t]*(?:\d+(?:,\d{3})*)(?:\.\d+)?/g, function (amount) {
        return '<span class="c-money">' + amount + '</span>';
      });
    }).join('');
  }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONFULL = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  var MOKEY = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  var MONAME = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)(?:uary|ruary|ch|il|ust|tember|ober|ember)?';
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function parseISO(s) { var p = String(s).split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); }
  function addDaysISO(iso, n) { var d = parseISO(iso); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function monthPrev(m) {
    var p = String(m).split('-'); var mm = Number(p[1]) - 1, yy = Number(p[0]);
    if (mm < 1) { mm = 12; yy -= 1; }
    return yy + '-' + pad2(mm);
  }
  function fmtDate(iso) {
    if (!iso) return '';
    var p = String(iso).split('-');
    if (p.length === 3) return MON[Number(p[1]) - 1] + ' ' + Number(p[2]) + ', ' + p[0];
    return iso;
  }
  function monthLabel(m) {
    var p = String(m || '').split('-');
    if (p.length === 2) return MON[Number(p[1]) - 1] + ' ' + p[0];
    return m || '';
  }
  function ordinal(n) {
    n = Number(n) || 0;
    var s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  function whenLabel(iso) {
    var d = Math.round((parseISO(iso) - parseISO(todayISO())) / 86400000);
    if (d === 0) return 'Today';
    if (d === 1) return 'Tomorrow';
    if (d > 1 && d < 7) return 'in ' + d + ' days';
    if (d === -1) return 'Yesterday';
    return fmtDate(iso);
  }

  // ---------- v35: fuzzy matching + month tokens (story mode) ----------
  // Levenshtein distance (capped: longer-than-3 diffs can never match).
  function lev(a, b) {
    var m = a.length, n = b.length;
    if (Math.abs(m - n) > 3) return 99;
    var dp = [], i, j;
    for (i = 0; i <= m; i++) { dp[i] = [i]; }
    for (j = 0; j <= n; j++) dp[0][j] = j;
    for (i = 1; i <= m; i++) {
      for (j = 1; j <= n; j++) {
        // charAt (not a[i-1]): bracket indexing on strings is not portable (JScript)
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      }
    }
    return dp[m][n];
  }
  function cleanTok(s) { return String(s == null ? '' : s).replace(/[^a-z0-9]/g, ''); }
  // true if any token in toks is word-equal or a close typo of word (word is a name word, >= 3 chars)
  // v75.17: everyday words that sit one letter from a short name ('kaya' / Maya, 'have' / Ave,
  // 'pera' / Vera) - they never count as a typo of it (an exact name still matches)
  var FUZZY_NEVER = { kaya: 1, kasi: 1, para: 1, pero: 1, sana: 1, wala: 1, yung: 1, lang: 1, naman: 1, bayad: 1, pera: 1, gastos: 1, ilan: 1, saan: 1, bakit: 1, have: 1, many: 1, much: 1, make: 1, take: 1, save: 1, card: 1, cash: 1, bank: 1, back: 1, paid: 1, said: 1, each: 1, more: 1, maybe: 1, today: 1, month: 1, week: 1, next: 1, last: 1 };
  function fuzzyTokIn(word, toks) {
    var w = cleanTok(String(word || '').toLowerCase());
    if (w.length < 3) return false;
    for (var i = 0; i < toks.length; i++) {
      var tk = cleanTok(toks[i]);
      if (!tk) continue;
      if (tk === w) return true;
      if (FUZZY_NEVER[tk]) continue;
      var max = w.length >= 6 ? 2 : 1;
      if (w.length < 6 && tk.charAt(0) !== w.charAt(0)) continue; // v75.17: a short name's typo keeps its first letter
      if (tk.length >= 3 && Math.abs(tk.length - w.length) <= max && lev(tk, w) <= max) return true;
    }
    return false;
  }
  function curMonthKey() { return todayISO().slice(0, 7); }
  function addMonthsKey(offset) {
    var c = todayISO().split('-');
    var m = Number(c[1]) + offset, y = Number(c[0]);
    while (m < 1) { m += 12; y -= 1; }
    while (m > 12) { m -= 12; y += 1; }
    return y + '-' + pad2(m);
  }
  // "next occurrence" month key: october in September 2026 -> 2026-10, october in November -> 2027-10
  function monthKeyFor(k) {
    var now = todayISO().split('-');
    var y = Number(now[0]), nm = Number(now[1]);
    if (k + 1 < nm) y += 1;
    return y + '-' + pad2(k + 1);
  }
  // first month token in text, exact or a 1-keystroke typo ("septmber", "jane"); null when absent
  function storyMonth(t) {
    var toks = String(t || '').split(/\s+/);
    for (var i = 0; i < toks.length; i++) {
      var tk = cleanTok(toks[i]);
      if (!tk) continue;
      for (var k = 0; k < MON.length; k++) {
        var full = MONFULL[k];
        var ab = full.slice(0, 3);
        if (tk === full || tk === ab) return monthKeyFor(k);
        if (tk.length >= 4 && Math.abs(tk.length - full.length) <= 1 && lev(tk, full) <= 1) return monthKeyFor(k);
        // v37: 3-letter tokens must match an abbreviation exactly ("pay" must NOT read as "may")
        if (tk.length >= 4 && Math.abs(tk.length - 3) <= 1 && lev(tk, ab) <= 1) return monthKeyFor(k);
      }
    }
    if (/\bnext month\b/.test(t)) return addMonthsKey(1);
    return null;
  }
  function isMonthWord(s) {
    var tk = cleanTok(s);
    if (!tk) return false;
    if (tk === 'payday' || tk === 'paydays') return true; // v68 item 2: payday is a timing word, never a name
    for (var k = 0; k < MON.length; k++) {
      var full = MONFULL[k];
      if (tk === full || tk === full.slice(0, 3)) return true;
      if (tk.length >= 4 && Math.abs(tk.length - full.length) <= 1 && lev(tk, full) <= 1) return true;
    }
    return false;
  }

  // ---------- data: read our own copies from IndexedDB (race-free) ----------
  // v73.13: the coach's overlay guard must use the SAME sig as the app — the
  // app's snapSig (raw inputs only; the old 4-comp format with the derived
  // free caused a false rebase on the owed-model upgrade). Reuse F.snapSig /
  // F.normalizeStoredSig so the two can never drift again.
  function snapSig(s) { return F.snapSig ? F.snapSig(s) : ''; }
  function loadCtx() {
    return Promise.all([F.idbAll(F.STORE_META), F.idbAll(F.STORE_PLANS), F.idbAll(F.STORE_TX)]).then(function (res) {
      var snap = null, adj = { cash: 0, free: 0, card: 0, prepay: 0 }, adjSig = '', at = null, base = null;
      (res[0] || []).forEach(function (m) {
        if (m.key === 'snapshot') { snap = m.value; at = m.at; }
        else if (m.key === 'adj') adj = m.value || adj;
        else if (m.key === 'adjSig') adjSig = m.value || '';
        else if (m.key === 'base') base = m.value; // v35: story mode matches names against the stored base
      });
      var eff = null;
      if (snap) {
        // same live-overlay rule as the app: sheet numbers +/- this phone's entries
        var a = (adjSig && adjSig !== snapSig(snap)) ? { cash: 0, free: 0, card: 0, prepay: 0 } : adj;
        eff = JSON.parse(JSON.stringify(snap));
        eff.cash = {
          total: r2((snap.cash ? snap.cash.total : 0) - a.cash),
          free: r2((snap.cash ? snap.cash.free : 0) - a.free),
          accounts: snap.cash ? snap.cash.accounts : []
        };
        eff.card_owed = r2((snap.card_owed || 0) + a.card);
        eff.total_prepay = r2((snap.total_prepay || 0) + a.prepay);
        // v72.33: same live per-card prepay as the app's effectiveSnap — a
        // prepay question about ONE card answers with that card's number
        var byCard = a.prepayBy || {};
        var utilT = base ? (Number(base.card_util_target) || 0) : 0;
        // v72.46: map over eff.cards (the clone) — the v72.33 original mapped
        // over snap.cards and only got away with it because prepay was
        // idempotent; the balance write-back must never touch the store read.
        eff.cards = (eff.cards || []).map(function (c) {
          var bal = (Number(c.balance) || 0) + (Number(byCard[c.name]) || 0);
          var tb = (c.target_balance != null) ? Number(c.target_balance) : r2((Number(c.limit) || 0) * (Number(c.util_target) > 0 ? Number(c.util_target) : utilT)); // v74.45: the card's own target first
          c.prepay = r2(Math.max(0, bal - tb));
          // v72.46: live balance + utilization — the stored util_pct/balance
          // are the sheet as-of; a prepay must move them here too, or the
          // chat's own snapshot + rule answers stay stale.
          c.balance = r2(bal);
          var lim = Number(c.limit) || 0;
          c.util_pct = lim ? r2(bal / lim * 100) : null;
          return c;
        });
      }
      return { snap: snap, eff: eff, base: base, plans: res[1] || [], txns: res[2] || [], at: at };
    });
  }

  // ---------- date parsing ----------
  function findDateSpan(text) {
    var t = ' ' + String(text || '') + ' ';
    var today = todayISO();
    var y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
    function isoOf(yy, mm, dd) { return yy + '-' + pad2(mm) + '-' + pad2(dd); }
    var rules = [
      [new RegExp('(\\d{4})-(\\d{2})-(\\d{2})'), function (mm) { return mm[1] + '-' + mm[2] + '-' + mm[3]; }],
      [new RegExp('\\b' + MONAME + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b'), function (mm) {
        var mo = MOKEY[mm[1].slice(0, 3)], dd = Number(mm[2]), yy = y;
        if (isoOf(yy, mo, dd) < today) yy += 1;
        return isoOf(yy, mo, dd);
      }],
      [new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+' + MONAME + '\\.?\\b'), function (mm) {
        var dd = Number(mm[1]), mo = MOKEY[mm[2].slice(0, 3)], yy = y;
        if (isoOf(yy, mo, dd) < today) yy += 1;
        return isoOf(yy, mo, dd);
      }],
      [new RegExp('\\bthe\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b'), function (mm) {
        var dd = Number(mm[1]); if (dd < 1 || dd > 31) return null;
        var s = isoOf(y, m, dd);
        if (s < today) { m += 1; if (m > 12) { m = 1; y += 1; } s = isoOf(y, m, dd); }
        return s;
      }],
      [new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)\\b'), function (mm) {
        var dd = Number(mm[1]); if (dd < 1 || dd > 31) return null;
        var s = isoOf(y, m, dd);
        if (s < today) { m += 1; if (m > 12) { m = 1; y += 1; } s = isoOf(y, m, dd); }
        return s;
      }],
      [/\btoday\b/, function () { return today; }],
      [/\btomorrow\b|\btmr\b/, function () { return addDaysISO(today, 1); }],
      [/\bnext week\b/, function () { return addDaysISO(today, 7); }],
      [/\bthis week\b|\bsoon\b/, function () { return addDaysISO(today, 1); }],
      [/\bnext month\b/, function () {
        var mm2 = m + 1, yy2 = y; if (mm2 > 12) { mm2 = 1; yy2 += 1; }
        return isoOf(yy2, mm2, 1);
      }],
      [/\bend of (?:the )?month\b|\beom\b/, function () {
        return isoOf(y, m, new Date(y, m, 0).getDate());
      }]
    ];
    var best = null;
    for (var i = 0; i < rules.length; i++) {
      var mm = t.match(rules[i][0]);
      if (mm && mm.index != null && (!best || mm.index < best.index)) {
        best = { index: mm.index, raw: mm[0], iso: rules[i][1](mm) };
      }
    }
    return best && best.iso ? { raw: best.raw, iso: best.iso } : null;
  }

  // ---------- amount parsing ----------
  function findAmount(text) {
    var t = String(text || '');
    var m = t.match(/(?:php|₱|pesos?)\s*([\d][\d,]*(?:\.\d{1,2})?)\s*(k\b)/i);
    if (m) return { raw: m[0], amt: num(m[1]) * 1000 };
    m = t.match(/(?:php|₱|pesos?)\s*([\d][\d,]*(?:\.\d{1,2})?)/i);
    if (m) return { raw: m[0], amt: num(m[1]) };
    m = t.match(/([\d][\d,]*\.\d{1,2})/);
    if (m) return { raw: m[1], amt: num(m[1]) };
    m = t.match(/([\d][\d,]*)\s*(k\b)/i);
    if (m) return { raw: m[0], amt: num(m[1]) * 1000 };
    m = t.match(/([\d][\d,]*)/);
    if (m) return { raw: m[1], amt: num(m[1]) };
    return null;
  }

  // ---------- account / name / category matching ----------
  // v68 item 3: a kind word in the text breaks a name tie — "maya card" vs
  // "maya wallet" — so the match resolves without asking.
  function kindHintIn(t) {
    if (/\b(?:credit\s+)?card\b|\bcc\b/.test(t)) return 'card';
    if (/\b(?:debit|cash|e-?wallet|wallet|gcash)\b/.test(t)) return 'debit';
    return null;
  }
  function findAccounts(text, ctx) {
    var e = ctx.eff;
    var list = [];
    (e.cards || []).forEach(function (c) { list.push({ name: c.name, kind: 'card', balance: c.balance, limit: c.limit }); });
    (e.cash.accounts || []).forEach(function (a) { list.push({ name: a.name, kind: 'debit', balance: a.value, limit: null }); }); // v65
    var t = ' ' + String(text || '').toLowerCase().trim() + ' ';
    var exacts = [];
    for (var i = 0; i < list.length; i++) {
      if (t.indexOf(list[i].name.toLowerCase()) >= 0) exacts.push(list[i]);
    }
    exacts.sort(function (a, b) { return b.name.length - a.name.length; });
    var pool = exacts;
    if (exacts.length === 1) {
      // v68 item 3: "maya" matched exactly, but "maya e-wallet" shares the
      // name — pull the co-candidates in so the multi-kind check can run.
      var baseN = exacts[0].name.toLowerCase();
      for (var k = 0; k < list.length; k++) {
        if (list[k] !== exacts[0] && list[k].name.toLowerCase().indexOf(baseN) >= 0 && pool.indexOf(list[k]) < 0) pool.push(list[k]);
      }
    }
    if (!exacts.length) {
      for (var j = 0; j < list.length; j++) {
        var wds = list[j].name.toLowerCase().split(/[\s/]+/);
        for (var w = 0; w < wds.length; w++) {
          if (wds[w].length >= 4 && t.indexOf(wds[w]) >= 0) {
            if (pool.indexOf(list[j]) < 0) pool.push(list[j]);
            break;
          }
        }
      }
    }
    if (!pool.length) return { exact: null, words: [] };
    if (pool.length > 1) {
      var kinds = [];
      for (var q = 0; q < pool.length; q++) if (kinds.indexOf(pool[q].kind) < 0) kinds.push(pool[q].kind);
      if (kinds.length > 1) {
        var hint = kindHintIn(t);
        if (hint) {
          // the user said which one — take the longest candidate of that kind
          var best = null;
          for (var h = 0; h < pool.length; h++) {
            if (pool[h].kind === hint && (!best || pool[h].name.length > best.name.length)) best = pool[h];
          }
          if (best) return { exact: best, words: [] };
        } else {
          // v68 item 3: the same word is several different kinds and the text
          // doesn't say which — ask instead of guessing. Only when the
          // candidates really share the matched word (not two unrelated
          // accounts in one sentence).
          var byLen = pool.slice().sort(function (a, b) { return a.name.length - b.name.length; });
          var shortN = byLen[0].name.toLowerCase();
          var shared = true;
          for (var s = 1; s < byLen.length; s++) {
            if (byLen[s].name.toLowerCase().indexOf(shortN) < 0) { shared = false; break; }
          }
          if (shared) return { exact: null, words: [], ambiguous: { word: byLen[0].name, cands: pool } };
        }
      }
    }
    if (exacts.length) return { exact: exacts[0], words: [] };
    return { exact: null, words: pool };
  }
  function mentionOf(name, text) {
    var n = String(name || '').toLowerCase().trim();
    if (!n) return false;
    var t = ' ' + String(text || '').trim() + ' ';
    function wb(s) {
      var re = new RegExp('\\b' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
      return re.test(t);
    }
    if (wb(n)) return true;
    var wds = n.split(/[\s/]+/);
    for (var i = 0; i < wds.length; i++) {
      if (wds[i].length >= 4 && wb(wds[i])) return true;
    }
    return false;
  }
  // v63: expense categories come from "Your numbers" — the stored monthly
  // budgets. No fixed list, nothing invented: the message is matched against
  // the budget names (longest match wins); none mentioned → '' (Unsorted).
  function mentionedBudget(t, ctx) {
    var names = Object.keys((ctx && ctx.base && ctx.base.budgets) || {});
    var best = null;
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      if (mentionOf(n, t) && (!best || n.length > best.length)) best = n;
    }
    return best;
  }
  function mentionedCategory(t, txns) {
    var seen = {};
    (txns || []).forEach(function (x) { if (x.category) seen[x.category] = true; });
    var names = Object.keys(seen);
    for (var i = 0; i < names.length; i++) if (mentionOf(names[i], t)) return names[i];
    return null;
  }
  function biggestCash(ctx) {
    var best = null;
    (ctx.eff.cash.accounts || []).forEach(function (a) { if (!best || a.value > best.value) best = a; });
    return best ? { name: best.name, kind: 'debit' } : null; // v65
  }
  function extractWhat(text, am) {
    var t = String(text || '');
    var m = t.match(/\bfor\s+([a-z0-9'\- ]{2,40}?)(?:\s+(?:this|next|on|in|by|today|tomorrow|the)\b|$)/);
    if (m) return m[1].replace(/[\s,;]+$/, '');
    if (am) {
      var idx = t.indexOf(am.raw);
      if (idx >= 0) {
        var tail = t.slice(idx + am.raw.length).replace(/^[^a-z]+/, '').replace(/[,;.]+$/, '').slice(0, 40).trim();
        if (tail && /^[a-z]{2}/.test(tail)) return tail;
        var head = t.slice(0, idx).replace(/^(?:urgent|emergency|unexpected|unplanned)\s*:?\s*/, '').trim();
        if (head && head.length <= 40) return head.replace(/[,;.]+$/, '');
      }
    }
    return '';
  }

  // Only trim an explicitly recognized payment suffix from the lookup key;
  // the original expense note remains untouched. No substring matching, and
  // the account disambiguation flow remains authoritative.
  function merchantLookupAlias(what, fa) {
    if (!what || !fa || fa.ambiguous) return null;
    var names = fa.exact ? [fa.exact.name] : [];
    names = names.concat(['credit card', 'debit card', 'cash', 'cc']);
    names.sort(function(a,b){return b.length-a.length;});
    for (var i = 0; i < names.length; i++) {
      var suffix = String(names[i] || '').trim().toLowerCase();
      if (!suffix) continue;
      var text = String(what).trim();
      if (!text.toLowerCase().endsWith(' ' + suffix)) continue;
      var rest = text.slice(0, -(suffix.length+1)).replace(/\s+(?:paid\s+)?(?:with|via|using|by|on|from|through)$/i, '').trim();
      if (rest) return rest;
    }
    return null;
  }

  // ---------- reply building blocks (reuse the app's tile styling) ----------
  function block(title, inner, verdict, cls) {
    var h = '<div class="c-block"><div class="c-t">' + esc(title) + '</div>';
    if (inner) h += inner;
    if (verdict) h += '<div class="verdict ' + cls + '">' + esc(verdict) + '</div>';
    return h + '</div>';
  }
  function line(html) { return '<div class="ins-line">' + html + '</div>'; }
  function kv(k, v) { return '<div class="kv"><span class="k">' + k + '</span><b>' + v + '</b></div>'; }
  function coachName() {
    try { var n = (localStorage.getItem('fin.name') || '').trim(); if (n) return n; } catch (e) {}
    return '';
  }
  // v47: the per-message "numbers as of …" note is gone — the main chat header
  // (chatFresh) shows the data's as-of time for the whole conversation instead.
  function freshness(ctx) { return ''; }

  // ---------- intents ----------
  // v75.20 (the chat mockup, 'What I can do' proposed): grouped examples, each one a button that sends it
  var HELP_GROUPS = [
    ['Ask', ['How much is free?', 'Kaya ko ba 15k next month?', 'What’s due this week?', 'When is payday?', 'Food this month vs last']],
    ['Log', ['lunch 180 maya cc', 'got 500 from mom', 'undo']],
    ['Plans', ['pay rent', 'add netflix 549 monthly', 'skip gym this month']],
    ['Your numbers', ['maya cc balance is 1,250', 'who owes me?']]
  ];
  function helpHtml() {
    var g = HELP_GROUPS.map(function (gr) {
      return '<div class="fi-grp"><div class="fi-h">' + esc(gr[0]) + '</div><div class="fi-chips">' +
        gr[1].map(function (x) { return '<button type="button" class="fi-chip" data-try="' + esc(x) + '">' + esc(x) + '</button>'; }).join('') +
        '</div></div>';
    }).join('');
    return '<div class="c-block fi"><div class="c-t">What I can do</div>' +
      '<div class="ins-line">I’m <b>Fin</b> — your money coach. Say it your way — English, Taglish, typos are fine. Tap an example to try it.</div>' +
      g +
      '<div class="ins-line fi-foot">Commands and your numbers work offline. Understanding any wording needs the online coach (Settings → Coach). Anything that changes your data is a draft you confirm.</div></div>';
  }
  function intentHelp(t) {
    if (!/^(help|\?+|what can you do|what do you do|what can i ask|how do you work|commands|abilities)\b/.test(t)) return null;
    return { html: helpHtml() };
  }

  // The info panel shows the exact "What I can do" card (intentHelp's own
  // output, so it can never drift from typing help) with a way back.
  function openInfoView() {
    setShortcuts(false);
    var ov = byId('coachOv');
    var view = byId('chatInfoView');
    var body = byId('chatInfoBody');
    if (!ov || !view || !body) return;
    var r = intentHelp('help');
    body.innerHTML = r && r.html ? r.html : '';
    view.hidden = false;
    ov.classList.add('info-open');
  }
  function closeInfoView() {
    var ov = byId('coachOv');
    var view = byId('chatInfoView');
    if (!ov || !view) return;
    view.hidden = true;
    ov.classList.remove('info-open');
  }
  // v69: the 'i' in the header TOGGLES the panel — tap it again to go back
  // (the "Back to chat" button is gone; scrim / Esc still close it too).
  function toggleInfoView() {
    var view = byId('chatInfoView');
    if (view && !view.hidden) closeInfoView();
    else openInfoView();
  }

  var RX_THANKS = /^(?:ok(?:ay)?|okie|sige|noted|got it|nice|cool|great)?[ ,!.]*(?:thanks?|thank you|ty|tnx|thx|salamat(?: po)?)(?: (?:fin|coach|so much|po))*[ !.]*$|^(?:ok(?:ay)?|sige|noted|got it|cool)[ !.]*$/;
  function intentGreet(t, ctx) {
    if (!/^(hi|hiya|hey|hello|yo|um|sup)([!.? ,]*)$/.test(t)
      && !/^good (morning|afternoon|evening)\b/.test(t)
      && !/^(what'?s up|how'?s it going|how are you(?: doing)?|hey there)\b/.test(t)
      && !RX_THANKS.test(t)) return null;
    var n = coachName();
    if (RX_THANKS.test(t)) return { html: block('Anytime', '', null, 'good') }; // v75.18: no call for a thank-you
    var h = block(n ? 'Hey ' + esc(n) : 'Hey',
      line('I’m <b>Fin</b> — your money coach. Ask for <b>status</b>, <b>plans</b> or <b>help</b>. Works offline.'),
      null, 'good');
    return { html: h + freshness(ctx) };
  }

  // v75.13 (boss: 'assess the bot' -> 'fix 1-3'): the chat quoted the raw snapshot free (PHP 57,931 — before this
  // cycle's dues and Saving for) while Home said PHP 32,462. Every free-cash answer and the online coach's numbers
  // now read the hero's own figures (insightsData / cycleProjection), so the bot and Home can't disagree.
  function heroNums() {
    try {
      var d = F.insightsData ? F.insightsData() : null;
      if (!d) return null;
      var p = F.cycleProjection ? F.cycleProjection('this', 'with') : null;
      var days = d.cycleDaysLeft || d.daysLeft || 0;
      var free = d.freeNet != null ? d.freeNet : d.free;
      return { free: r2(free), daily: days > 0 ? r2(Math.max(0, free) / days) : 0, days: days,
        end: d.cycle && d.cycle.end, p: p };
    } catch (eH) { return null; }
  }
  function heroBridge(hn) {
    var p = hn && hn.p; if (!p) return '';
    var h = kv('Liquid', money(p.liquid));
    if (p.salaryPending > 0.004) h += kv('Salary · not in yet', '+ ' + money(p.salaryPending));
    if (p.cardOwed > 0.004) h += kv('Cards owed', '− ' + money(p.cardOwed));
    if (p.friendOwed > 0.004) h += kv('To pay back', '− ' + money(p.friendOwed));
    if (p.otherOut > 0.004) h += kv('Other outflows', '− ' + money(p.otherOut));
    if (p.planShare > 0.004) h += kv('Plan dues · ' + p.planCount + ' this cycle', '− ' + money(p.planShare));
    if (p.savingHeld > 0.004) h += kv('Saving for', '− ' + money(p.savingHeld));
    return h;
  }
  function intentStatus(t, ctx) {
    var e = ctx.eff;
    var hn = heroNums();
    var heroFree = hn ? hn.free : e.cash.free;
    var want = {
      free: /\bfree\b|\bunallocated\b|\bheadroom\b|\bhow much (?:can i |do i )?spend\b|\bcan i spend\b/.test(t),
      cash: /\b(?:liquid )?cash\b|\bbalances?\b|\bhow much (?:money|cash)(?: do i | i )?have\b/.test(t),
      card: /\bcards?\b/.test(t) && /\b(owe|owed|balance|total|due)\b/.test(t),
      prepay: /\bpre-?pay\b|\b14th\b|\bcard (?:payment|due|reset)\b/.test(t),
      util: /\butiliz|\butil\b/.test(t), // v72.46: "util rate" / "what's my util" hit the rule too, not just "utilization"
      all: /\b(status|summary|overview|big picture|how am i doing|where do i stand|recap)\b/.test(t)
    };
    // v70: "hm" is the shorthand for "how much". A bare "hm" (any trailing
    // punctuation) — or a bare "how much" — is the status question: answer
    // with the full "where you stand" picture.
    if (/^(?:hm|how much)[\s?!.,:;-]*$/.test(t)) want.all = true;
    if (!want.free && !want.cash && !want.card && !want.prepay && !want.util && !want.all) return null;
    var floor = e.floor || 0;
    if (want.all) {
      var h = block('Where you stand',
        kv('Liquid cash', money(e.cash.total) + ' <span class="note" style="font-size:11px">floor ' + money(floor) + '</span>') +
        kv('Free cash · after Committed', money(heroFree)) +
        (hn && hn.days ? kv('Per day until payday', money(hn.daily) + ' <span class="note" style="font-size:11px">' + hn.days + ' days</span>') : '') +
        kv('Cards owed', money(e.card_owed)) +
        kv(ordinal(e.prepay_day || 14) + ' prepay', money(e.total_prepay) + ' <span class="note" style="font-size:11px">before the ' + (e.cutoff_day || 15) + '</span>'),
        heroFree < 0 ? 'Free cash is negative — the dues this cycle are more than you have.'
          : (e.cash.total < floor ? 'You’re under the liquidity floor.' : 'On track — free cash is positive.'),
        heroFree < 0 ? 'bad' : (e.cash.total < floor ? 'warn' : 'good'));
      return { html: h + freshness(ctx) };
    }
    var lines = '';
    if (want.free) {
      lines += kv('Free cash · after Committed', money(heroFree));
      // v75.13: 'why is it low' / 'where does it go' gets the same bridge as the hero rows
      if (/\b(why|low|where|how come|breakdown|explain)\b/.test(t)) lines += heroBridge(hn);
    }
    if (want.cash && !(want.free && /\b(why|low|where|how come|breakdown|explain)\b/.test(t))) lines += kv('Liquid cash', money(e.cash.total)); // v75.13: the bridge already starts with Liquid
    if (want.card) lines += kv('Cards owed', money(e.card_owed));
    if (want.prepay) {
      // v72.33: a prepay question about a specific card answers with THAT
      // card's (live) prepay, not the total; no card mentioned = the total
      var ppCards = (e.cards || []).filter(function (c) { return mentionOf(c.name, t); });
      if (ppCards.length) {
        ppCards.forEach(function (c) { lines += kv(c.name + ' prepay', money(c.prepay || 0)); });
      } else {
        lines += kv(ordinal(e.prepay_day || 14) + ' prepay', money(e.total_prepay));
      }
    }
    if (want.util) (e.cards || []).forEach(function (c) {
      if (c.util_pct != null) lines += kv(c.name + ' utilization', c.util_pct + '% of ' + money(c.limit));
    });
    var vcls = 'good', vtxt = '';
    if (want.free) {
      if (heroFree < 0) { vcls = 'bad'; vtxt = 'Free cash is negative — the dues this cycle are more than you have.'; }
      else vtxt = hn && hn.days ? money(hn.daily) + ' a day for the ' + hn.days + ' days to payday — the same number as Home.' : money(heroFree) + ' left to spend this cycle — the same number as Home.';
    } else if (want.cash) {
      if (e.cash.total < floor) { vcls = 'warn'; vtxt = 'Under your ' + money(floor) + ' floor — protect the buffer.'; }
      else vtxt = 'Floor is ' + money(floor) + '.';
    } else if (want.prepay) {
      vtxt = 'Due on the ' + ordinal(e.prepay_day || 14) + ', before the ' + (e.cutoff_day || 15) + ' cutoff — keeps reported utilization just under 10%.';
    } else if (want.card) {
      vtxt = 'Prepay due on the ' + ordinal(e.prepay_day || 14) + ': ' + money(e.total_prepay) + '.';
    }
    return { html: block('Status', lines, vtxt, vcls) + freshness(ctx) };
  }

  function intentDebt(t, ctx) {
    var debts = (ctx.eff.obligations && ctx.eff.obligations.debts) || [];
    var hit = null;
    for (var i = 0; i < debts.length; i++) if (mentionOf(debts[i].name, t)) { hit = debts[i]; break; }
    if (!hit) return null;
    var month = ctx.eff.month || '';
    var upcoming = (hit.schedule || []).filter(function (s) { return s.month >= month; }).slice(0, 6);
    var h = block(hit.name,
      kv('This month (' + monthLabel(month) + ')', Number(hit.this_month) > 0 ? money(hit.this_month) : '—') +
      (hit.balance != null ? kv('Balance left', money(hit.balance)) : '') +
      kv('Next payments', upcoming.length ? upcoming.map(function (s) { return monthLabel(s.month) + ' ' + fmtNum(s.amount); }).join(' · ') : 'none in the plan window'),
      hit.balance != null && hit.balance > 0 ? 'Keep the automatic payment on — the schedule clears it.' : 'On schedule.', 'good');
    return { html: h + freshness(ctx) };
  }

  function intentOneOff(t, ctx) {
    var obs = (ctx.eff.obligations && ctx.eff.obligations.one_offs) || [];
    var hit = null;
    for (var i = 0; i < obs.length; i++) if (mentionOf(obs[i].name, t)) { hit = obs[i]; break; }
    if (!hit && !/one[- ]?off/.test(t)) return null;
    var month = ctx.eff.month || '';
    var rows = obs.filter(function (o) { return o.month >= month; }).sort(function (a, b) { return a.month < b.month ? -1 : 1; });
    var h = block('One-offs coming up',
      rows.length ? rows.map(function (o) { return kv(monthLabel(o.month) + ' · ' + esc(o.name), money(o.amount)); }).join('')
        : line('Nothing beyond this month in the plan.'),
      null, null);
    return { html: h + freshness(ctx) };
  }

  function intentSinking(t, ctx) {
    var funds = ctx.eff.sinking || [];
    var hit = null;
    for (var i = 0; i < funds.length; i++) if (mentionOf(funds[i].name, t)) { hit = funds[i]; break; }
    if (!hit && !/sinking|savings goal|holiday/.test(t)) return null;
    var f = hit || funds[0];
    if (!f) return null;
    var pct = Number(f.goal) > 0 ? Math.min(100, Math.round((Number(f.funded) || 0) / Number(f.goal) * 100)) : 0;
    var h = block(f.name + ' · by ' + (f.deadline ? fmtDate(f.deadline) : '—'),
      kv('Funded', money(f.funded || 0) + ' of ' + money(f.goal || 0) + ' (' + pct + '%)') +
      (Number(f.this_month) > 0 ? kv('This month', money(f.this_month)) : '') +
      ((f.payments || []).length ? kv('Plan', f.payments.map(function (p) { return monthLabel(p.month) + ' ' + fmtNum(p.amount); }).join(' · ')) : ''),
      null, null);
    return { html: h + freshness(ctx) };
  }

  function intentFuture(t, ctx) {
    var m = ctx.snap && ctx.snap.matrix;
    var borrow = /\bborrow\b|\bpartner\b|\bridge\b/.test(t);
    var worst = /\bworst[- ]?case\b|\bemergenc/.test(t);
    var monthWord = t.match(new RegExp('\\b' + MONAME + '\\b'));
    var nextM = /\bnext month\b/.test(t);
    var general = /\b(project|projection|forecast|runway|trajectory|next (?:few )?months|how (?:far|long) (?:will|does)|will i (?:make it|be ok|be fine)|break even|through february|the plan|dips?|worst (?:case|month))\b/.test(t);
    if (!borrow && !worst && !monthWord && !nextM && !general) return null;
    if (borrow && ctx.snap && ctx.snap.bridge) {
      var b = ctx.snap.bridge;
      var h = block('Partner bridge (' + monthLabel(ctx.eff.month) + ')',
        kv('Liquid cash', money(b.cash) + ' <span class="note" style="font-size:11px">floor ' + money(b.floor) + '</span>') +
        kv('Mandatory-only month', money(b.mandatory_only.outflows) + ' out → ends ' + money(b.mandatory_only.end_cash_no_borrow)) +
        kv('Full-living month', money(b.full_living.outflows) + ' out → ends ' + money(b.full_living.end_cash_no_borrow)) +
        (b.full_living.need_borrow ? kv('Borrow to avoid negative', money(b.full_living.borrow_to_avoid_negative)) : '') +
        (b.full_living.borrow_to_keep_floor > 0 ? kv('Borrow to keep the floor', money(b.full_living.borrow_to_keep_floor)) : ''),
        b.mandatory_only.need_borrow
          ? 'Even mandatory-only needs a bridge of ' + money(b.mandatory_only.borrow_to_avoid_negative) + '.'
          : 'Mandatory-only needs no borrowing. Any full-living borrow should be repaid as soon as cash allows.',
        b.mandatory_only.need_borrow ? 'warn' : 'good');
      return { html: h + freshness(ctx) };
    }
    if (!m) {
      return { html: block('Projection', line('I don’t have your numbers yet — add them in Settings → Your numbers and I can project.'), null, null) + freshness(ctx) };
    }
    var target = null;
    if (monthWord) {
      var mo = MOKEY[monthWord[0].slice(0, 3)];
      target = (mo >= 9 ? 2026 : 2027) + '-' + pad2(mo);
    } else if (nextM) {
      var cur = String(ctx.eff.month || todayISO().slice(0, 7)).split('-');
      var cm = Number(cur[1]) + 1, cy = Number(cur[0]);
      if (cm > 12) { cm = 1; cy += 1; }
      target = cy + '-' + pad2(cm);
    }
    var rowB = null;
    if (target) {
      (m.base || []).forEach(function (r) { if (r.comp.month === target) rowB = r; });
    }
    if (target && rowB) {
      var comp = rowB.comp;
      var below = rowB.running < (ctx.eff.floor || 0);
      var h2 = block(monthLabel(target),
        kv('Salary', money(comp.salary)) +
        kv('Committed outflows', money(comp.outflows)) +
        kv('Cash at month end', money(rowB.running)),
        below
          ? 'Base case dips below your ' + money(ctx.eff.floor || 0) + ' floor in ' + monthLabel(target) + ' — that’s the month to protect.'
          : 'Stays above the ' + money(ctx.eff.floor || 0) + ' floor in ' + monthLabel(target) + '.',
        below ? 'warn' : 'good');
      return { html: h2 + freshness(ctx) };
    }
    if (worst || general) {
      var lines = kv('Starting liquid cash', money(m.start_cash));
      (m.base || []).forEach(function (r) {
        lines += kv(monthLabel(r.comp.month), money(r.running));
      });
      var ms = (ctx.snap && ctx.snap.months) || [];
      var winTitle = ms.length >= 2 ? monthLabel(ms[0]) + ' → ' + monthLabel(ms[ms.length - 1]) : '6 months';
      var h3 = block(winTitle + ' · running cash', lines,
        'Liquid cash at the end of each month.', 'good');
      return { html: h3 + freshness(ctx) };
    }
    return null;
  }

  // v75.59: 'last N days' (any N, 'last 7days', 'past 2 weeks', 'last three days') -> N, else 0
  var NUMWORD = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    thirteen: 13, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90 };
  function lastNDays(t) {
    var m = t.match(/\b(?:last|past|previous|prior)\s+(\d{1,3}|[a-z]+)\s*-?\s*(days?|d|weeks?|wks?)\b/);
    if (!m) return 0;
    var n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : (NUMWORD[m[1]] || 0);
    if (/^w/.test(m[2])) n *= 7;
    return n >= 1 && n <= 366 ? n : 0;
  }
  function daysIncl(a, b) { return Math.max(1, Math.round((parseISO(b) - parseISO(a)) / 86400000) + 1); }
  function monthNext1(ym) { var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)); return m === 12 ? (y + 1) + '-01-01' : y + '-' + pad2(m + 1) + '-01'; }

  function intentSpend(t, ctx) {
    if (!/\b(spend|spent|spending)\b/.test(t)) return null;
    // “how much can I spend” is a status question — the ledger needs a time or category cue
    var hasTime = /\b(today|yesterday|week|month)\b/.test(t);
    // v75.59: 'last 7 days' / 'past 10days' / 'last 2 weeks' / 'last three days' - any N, counted back from today
    var nWin = lastNDays(t);
    if (nWin) hasTime = true;
    // v75.59: 'average' / 'avg' / 'per day' / 'daily' = also show the total over the window's calendar days.
    // 'how much can I spend per day' stays a status question (the per-day-until-payday answer).
    var wantAvg = /\b(average|avg|ave|per day|a day|daily|each day)\b/.test(t) && !/\b(can|could|should) i\b/.test(t);
    if (wantAvg && /\b(average|avg|ave)\b/.test(t)) hasTime = true; // 'my average daily spend' = this cycle so far
    var dmS = findDateSpan(t); // v75.13: 'on nov 3', 'last friday' — a single named day
    if (dmS && dmS.iso && !/\b(today|yesterday|week|month)\b/.test(t)) hasTime = true;
    var hasCat = mentionedCategory(t, ctx.txns);
    // v75.19: 'spent on grab this week' - a word that is not a category is looked for in the notes (it was ignored)
    var SPEND_SKIP = { today: 1, yesterday: 1, week: 1, month: 1, last: 1, this: 1, the: 1, my: 1, average: 1, total: 1, it: 1, that: 1, what: 1 };
    var mwM = hasCat ? null : t.match(/\b(?:on|at|sa|for|in) ([a-z][a-z0-9]{2,})\b/);
    var merch = mwM && !SPEND_SKIP[mwM[1]] && !MOKEY[mwM[1].slice(0, 3)] ? mwM[1] : '';
    if (!hasTime && !hasCat && !merch) return null;
    // v75.13: spending = what went out (a cash spend or a card charge); money in and card payments are not
    // spending (the old filter counted the salary, so 'yesterday' answered PHP 179,766 — every entry ever)
    var txns = (ctx.txns || []).filter(function (x) { return (Number(x.amount) || 0) > 0 && (x.kind === 'cash_out' || x.kind === 'card_charge'); });
    var today = todayISO();
    var monthP = today.slice(0, 7);
    var sel = txns, scope = 'all entries';
    function c0Spend() { var cdS = F.cycleData ? F.cycleData() : null; return (cdS && cdS.start) || (monthP + '-01'); }
    if (!hasTime || (wantAvg && !nWin && !/\b(today|yesterday|week|month)\b/.test(t))) { // v75.19: no time named = this cycle (it summed every entry ever: 'food' = PHP 17,742)
      var c0 = c0Spend();
      sel = txns.filter(function (x) { return x.date >= c0 && x.date <= today; });
      scope = 'this cycle (' + fmtDate(c0) + ' →)';
    }
    var avgDays = 0; // the calendar days the average divides by
    if (!hasTime || (wantAvg && !nWin && !/\b(today|yesterday|week|month)\b/.test(t))) avgDays = daysIncl(c0Spend(), today);
    if (nWin) {
      var n0 = addDaysISO(today, -(nWin - 1));
      sel = txns.filter(function (x) { return x.date >= n0 && x.date <= today; });
      scope = nWin === 1 ? 'today' : 'the last ' + nWin + ' days';
      avgDays = nWin;
    }
    else if (/\btoday\b/.test(t)) { sel = txns.filter(function (x) { return x.date === today; }); scope = 'today'; avgDays = 1; }
    else if (/\byesterday\b/.test(t)) { var yd = addDaysISO(today, -1); sel = txns.filter(function (x) { return x.date === yd; }); scope = 'yesterday'; avgDays = 1; } // v75.13
    else if (/\blast week\b/.test(t)) { // v75.13
      var lw0 = addDaysISO(today, -13), lw1 = addDaysISO(today, -7);
      sel = txns.filter(function (x) { return x.date >= lw0 && x.date <= lw1; });
      scope = 'the 7 days before that';
      avgDays = 7;
    }
    else if (/\bthis week\b|\bweek\b/.test(t)) {
      var d7 = addDaysISO(today, -6);
      sel = txns.filter(function (x) { return x.date >= d7 && x.date <= today; });
      scope = 'the last 7 days';
      avgDays = 7;
    }
    else if (/\blast month\b/.test(t)) {
      var lp = monthPrev(monthP);
      sel = txns.filter(function (x) { return String(x.date).slice(0, 7) === lp; });
      scope = 'last month';
      avgDays = daysIncl(lp + '-01', addDaysISO(monthNext1(lp), -1));
    }
    else if (/\bthis month\b|\bmonth\b/.test(t)) {
      sel = txns.filter(function (x) { return String(x.date).slice(0, 7) === monthP; });
      scope = 'this month';
      avgDays = daysIncl(monthP + '-01', today);
    }
    if (dmS && dmS.iso && !nWin && !/\b(today|yesterday|week|month)\b/.test(t)) { sel = txns.filter(function (x) { return x.date === dmS.iso; }); scope = fmtDate(dmS.iso); avgDays = 1; }
    var cat = mentionedCategory(t, txns);
    if (cat) {
      var cl = cat.toLowerCase();
      sel = sel.filter(function (x) {
        var xc = (x.category || '').toLowerCase();
        return xc === cl || xc.indexOf(cl) >= 0 || cl.indexOf(xc) >= 0;
      });
      scope += ' · ' + cat;
    } else if (merch) {
      sel = sel.filter(function (x) { return (String(x.note || '') + ' ' + String(x.category || '')).toLowerCase().indexOf(merch) >= 0; });
      scope += ' · \u201c' + esc(merch) + '\u201d';
    }
    var total = sel.reduce(function (s, x) { return s + (Number(x.amount) || 0); }, 0);
    var showAvg = wantAvg && avgDays > 1; // a one-day window: the total already is the day's spend
    var h = block('Logged in this app',
      sel.length
        ? kv(scope, money(total) + ' <span class="note" style="font-size:11px">(' + sel.length + ' entr' + (sel.length === 1 ? 'y' : 'ies') + ')</span>') +
          (showAvg ? kv('Average per day', '<b>' + money(r2(total / avgDays)) + '</b> <span class="note" style="font-size:11px">over ' + avgDays + ' days</span>') : '')
        : line('Nothing logged ' + scope + ' yet.'),
      showAvg ? 'The average divides by every day in the window, days with no spending included. It counts entries logged in this app.'
        : 'This counts entries logged in this app — everything is stored on this phone.', 'good');
    return { html: h + freshness(ctx) };
  }

  function intentPlanRemove(t, ctx) {
    if (!/\b(remove|delete|drop|cancel|kill|forget|unplan)\b/.test(t)) return null;
    var plans = ctx.plans || [];
    var hit = null;
    for (var i = 0; i < plans.length; i++) if (mentionOf(plans[i].name, t)) { hit = plans[i]; break; }
    if (!hit) {
      if (plans.length && /\bplan\b/.test(t)) {
        return {
          html: block('Which plan?',
            line('I don’t see it among your plans: ' + plans.map(function (p) { return esc(p.name); }).join(', ')),
            null, null) + freshness(ctx),
          actions: []
        };
      }
      return null;
    }
    return {
      html: block('Remove plan?',
        kv(whenLabel(hit.date) + ' · ' + esc(hit.name), money(hit.amount)),
        'Tap to remove it — its amount comes back to your free cash on Home.', 'warn'),
      actions: [{ label: 'Remove ' + esc(hit.name), act: 'remove_plan', payload: { id: hit.id, name: hit.name, amount: hit.amount, date: hit.date } }]
    };
  }

  function intentPlanAdd(t, ctx) {
    var lead = t.match(/^(?:add|make|log|new)\s+(?:a\s+|an\s+)?plan\b\s*/) || t.match(/^plan\b\s*:?\s*/) || t.match(/^\bplanning\b\s*/) ||
      // v75.14: 'add netflix 549 monthly on the 10th' — a cadence word makes it a plan without saying 'plan'
      (/\b(?:monthly|weekly|yearly|annually|every (?:week|month|year)|each (?:week|month|year)|per (?:week|month))\b/.test(t) ? t.match(/^(?:add|new|set up|start)\s+/) : null) ||
      // v75.19: 'add meralco 2500 on the 25th' / 'remind me to pay meralco 2,500 on the 25th' - an amount on a coming date is a plan
      (function () { var dF = findDateSpan(t); return dF && dF.iso > todayISO() && /\d/.test(t) ? t.match(/^(?:add|schedule|remind me to pay|remind me to|remind me)\s+/) : null; })();
    if (!lead) return null;
    var rest = t.slice(lead[0].length);
    var dm = findDateSpan(rest);
    var rest2 = dm ? rest.replace(dm.raw, ' ') : rest;
    var am = findAmount(rest2);
    if (!am || !(am.amt > 0)) {
      return { html: block('Add a plan', line('Give me the amount.'), 'e.g. “plan: shoes 1,500 on the 20th” — date optional, defaults to today.', 'good') + freshness(ctx) };
    }
    // v68 items 5/9: "monthly" / "every month" → a recurring plan.
    // v73.1: the cadence is a real choice — weekly and yearly ride the same
    // intent ("every week", "once a year", …).
    var repW = 'monthly';
    if (/\bevery week\b|\beach week\b|\bweekly\b|\bper week\b/.test(rest2)) repW = 'weekly';
    else if (/\bevery year\b|\beach year\b|\bannually\b|\byearly\b|\bonce a year\b/.test(rest2)) repW = 'annual';
    var repM = repW !== 'monthly' || /\bevery month\b|\beach month\b|\bmonthly\b|\bper month\b/.test(rest2);
    var nameSrc = rest2.replace(/\b(?:every|each|once)\s+(?:week|month|year)\b|\bweekly\b|\bmonthly\b|\bannually\b|\byearly\b|\bper (?:week|month)\b/g, ' ');
    var name = nameSrc.replace(am.raw, ' ').replace(/\s+/g, ' ').replace(/^[\s:,-]+|[\s:,-]+$/g, '')
      .replace(/^(?:for|of|about|on)\s+/, '').replace(/\s+(?:for|of|about|on)$/, '').trim();
    if (!name) {
      return { html: block('Add a plan', line('What is it for?'), 'e.g. “plan: car repair 8,000 this week”', 'good') + freshness(ctx) };
    }
    var date = dm ? dm.iso : todayISO();
    var repLabel = repW === 'weekly' ? 'weekly' : (repW === 'annual' ? 'yearly' : 'monthly');
    return {
      html: block('New plan',
        kv(whenLabel(date) + ' · ' + esc(name) + (repM ? ' · ' + repLabel : ''), money(am.amt)),
        'It goes to your plans (Committed) and feeds the Home insights.', 'good'),
      actions: [{ label: (repM ? 'Add ' + repLabel + ' plan: ' : 'Add plan: ') + esc(name), act: 'add_plan', payload: { name: name, amount: am.amt, date: date, repeat: repM ? repW : null } }]
    };
  }

  function intentPlanList(t, ctx) {
    if (!/\bplans?\b|\bwhat'?s (?:planned|coming up|coming)\b|\bupcoming\b/.test(t)) return null;
    var monthWord = t.match(new RegExp('\\b' + MONAME + '\\b'));
    if (monthWord && !/\bplans?\b/.test(t)) return null; // “what's coming up in dec” → one-offs
    var plans = (ctx.plans || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (!plans.length) {
      return { html: block('Plans', line('Nothing planned yet.'), 'Try: “plan: shoes 1,500 on the 20th”', 'good') + freshness(ctx) };
    }
    // Use the same occurrence-level unpaid rows as Committed. The plan
    // definition stays in history after paying it; its original date is
    // not proof that money is still owed. Match by ID, never by name.
    var hnP = heroNums(), pP = hnP && hnP.p, todayP = todayISO();
    var openByPlan = Object.create(null);
    var dueWindow = F.planWindowTotal({ start: '0001-01-01', end: '9999-12-31' });
    ((dueWindow && dueWindow.items) || []).forEach(function (x) {
      var id = String(x.planId);
      if (!openByPlan[id] || x.date < openByPlan[id].date) openByPlan[id] = x;
    });
    var rowsP = plans.map(function (p) {
      var goal = p.kind === 'goal', nd, nm, amount, partial = false;
      if (!goal) {
        var due = openByPlan[String(p.id)];
        if (!due) return null; // all occurrences paid or skipped; retained in Committed
        nd = due.date; nm = due.name || p.name; amount = due.amount; partial = !!due.partial;
      } else {
        var occ = p.repeat && F.planOccurrences ? (F.planOccurrences(p) || []) : [String(p.date)];
        occ = occ.filter(function (d) { return !F.resolveOccurrence || !F.resolveOccurrence(p, d).skip; });
        if (!occ.length && !p.repeat) return null;
        nd = occ[0] || String(p.date);
        var cur = F.planCurrent ? F.planCurrent(p) : { name: p.name, amount: p.amount };
        nm = cur.name || p.name; amount = cur.amount;
        if (!p.repeat && F.findPaidTxn) {
          var gp = F.findPaidTxn({}, { planId: p.id, date: nd, name: nm, amount: amount });
          if (gp && Number(gp.amount) >= Number(amount) - 0.005) return null;
        }
      }
      var lateP = !goal && nd < todayP;
      var per = p.repeat ? ({ daily: 'daily', weekly: 'weekly', annual: 'yearly' }[p.repeat] || 'monthly') : 'one-off';
      var meta = whenLabel(nd) + ' · ' + per + (goal ? ' · saving for' : '') + (partial ? ' · partly paid' : '') + (lateP ? ' · overdue' : '');
      return { d: nd, html: '<div class="kv c-plan-row"><span class="k"><span class="c-plan-title">' + esc(nm) + '</span>' +
        '<span class="c-plan-meta' + (lateP ? ' late' : goal ? ' goal' : '') + '">' + esc(meta) + '</span></span>' +
        '<b class="c-plan-amount">' + money(amount) + '</b></div>' };
    }).filter(Boolean).sort(function (a, b) { return a.d < b.d ? -1 : (a.d > b.d ? 1 : 0); });
    var h = block('Your plans · ' + rowsP.length,
      (rowsP.length ? rowsP.map(function (x) { return x.html; }).join('') : line('No outstanding plans.')) +
      (pP ? '<div class="kv c-plan-row c-plan-total"><span class="k">Still to pay this cycle</span><b class="c-plan-amount">' +
        money(pP.planShare) + '<span class="c-plan-count">' + pP.planCount + ' due</span></b></div>' : ''),
      null, null);
    return { html: h + freshness(ctx), actions: [{ label: 'Open Committed', act: 'open_tab', payload: { tab: 'money' } }] };
  }

  var URGENT_RX = /\b(urgent|emergency|emergencies|unexpected|unplanned|unforeseen|unbudgeted|came up|just (?:found out|hit|been told)|oops|ugh|yikes)\b|\bneed(?:s|ed)? (?:to )?pay\b/;

  function intentUrgent(t, ctx, p) {
    if (!URGENT_RX.test(t)) return null;
    var A = p.amt;
    if (!A || A <= 0) {
      return { html: block('Urgent expense', line('Ouch. How much is it — and what’s it for?'), 'e.g. “urgent: car repair 8,000 this week”', 'warn') + freshness(ctx) };
    }
    var e = ctx.eff;
    var hnU = heroNums(); // v75.18: Home's free cash (after this cycle's dues), not the raw snapshot
    var free = hnU ? hnU.free : e.cash.free, total = e.cash.total, floor = e.floor || 0;
    var card = p.cardAcct || ((e.cards || [])[0] || null);
    var afterCash = r2(total - A);
    var h = '';
    h += line('<b>' + money(A) + '</b> unplanned' + (p.what ? ' · ' + esc(p.what) : '') + ' — the lay of the land:');
    h += kv('Free cash right now', money(free));
    h += kv('If paid in cash', money(afterCash) + ' <span class="note" style="font-size:11px">floor ' + money(floor) + '</span>');
    if (card) h += kv('If carded on ' + esc(card.name), 'prepay rises to ' + money(r2(e.total_prepay + A)) + ' on the ' + ordinal(e.prepay_day || 14));
    var gap = r2(A - Math.max(0, free));
    var frees = [];
    if (gap > 0) {
      var mp = (ctx.plans || []).filter(function (pl) { return pl.date >= todayISO().slice(0, 7) + '-01'; })
        .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      var cum = 0;
      for (var i = 0; i < mp.length && cum < gap; i++) { cum = r2(cum + (Number(mp[i].amount) || 0)); frees.push(mp[i]); }
    }
    var actions = [];
    if (A <= free && afterCash >= floor) {
      h += '<div class="verdict good">Coverable: pay it in cash and you stay above the floor with ' + money(afterCash) + '. ' +
        (card ? 'Or card it on ' + esc(card.name) + ' if you’d rather keep the cash — the ' + ordinal(e.prepay_day || 14) + ' prepay absorbs it.' : '') + '</div>';
      actions.push({ label: 'Log expense · cash', act: 'log_expense', payload: { amount: A, kind: 'cash_out', category: p.cat, note: 'urgent: ' + (p.what || 'unplanned') } });
      if (card) actions.push({ label: 'Log expense · ' + esc(card.name), act: 'log_expense', payload: { amount: A, kind: 'card_charge', account: card.name, category: p.cat, note: 'urgent: ' + (p.what || 'unplanned') } });
    } else if (afterCash >= floor) {
      h += '<div class="verdict warn">Tight: it’s over free cash by ' + money(r2(A - free)) + ', but paying cash still keeps you at ' + money(afterCash) + ' (above the ' + money(floor) + ' floor).</div>';
      if (frees.length) h += line('Or free it up from plans: ' + frees.map(function (f2) { return esc(f2.name) + ' (' + money(f2.amount) + ')'; }).join(', '));
      actions.push({ label: 'Log expense · cash', act: 'log_expense', payload: { amount: A, kind: 'cash_out', category: p.cat, note: 'urgent: ' + (p.what || 'unplanned') } });
    } else {
      var borrow = r2(floor - afterCash);
      h += '<div class="verdict bad">This breaks the ' + money(floor) + ' floor: paying cash drops you to ' + money(afterCash) + '.</div>';
      h += line('Options: (1) trim plans — ' + (frees.length ? frees.map(function (f2) { return esc(f2.name) + ' ' + money(f2.amount); }).join(', ') + ' frees ' + money(cum) : 'nothing big enough') +
        '; (2) card it' + (card ? ' on ' + esc(card.name) + ' (prepay → ' + money(r2(e.total_prepay + A)) + ')' : '') +
        '; (3) bridge ' + money(borrow) + ' from a partner and repay it when cash allows.');
      if (card) actions.push({ label: 'Log expense · ' + esc(card.name), act: 'log_expense', payload: { amount: A, kind: 'card_charge', account: card.name, category: p.cat, note: 'urgent: ' + (p.what || 'unplanned') } });
      actions.push({ label: 'Add as plan instead', act: 'add_plan', payload: { name: p.what || 'Urgent expense', amount: A, date: todayISO() } });
    }
    actions.push({ label: 'Dismiss', act: 'noop' });
    return { html: '<div class="c-block">' + h + '</div>' + freshness(ctx), actions: actions };
  }

  function intentDeficit(t, ctx, p) {
    if (!/charge|swipe|cash[- ]back/.test(t) && !/\bcan\b.*\bbuy\b/.test(t)) return null;
    var A = p.amt;
    if (!A || A <= 0) {
      return { html: block('Charge check', line('How much would you charge?'), 'e.g. “can I charge 2,500 on Maya?”', 'good') + freshness(ctx) };
    }
    var e = ctx.eff;
    var free = e.cash.free;
    var card = p.cardAcct;
    var okv = A <= free;
    var h = block('Charge check',
      kv('Proposed charge', money(A) + (card ? ' <span class="note" style="font-size:11px">on ' + esc(card.name) + '</span>' : '')) +
      kv('Free / unallocated', money(free)) +
      kv('Cards owed after', money(r2(e.card_owed + A))) +
      (card && card.limit ? kv(card.name + ' utilization after', r2((card.balance + A) / card.limit * 100) + '% of ' + money(card.limit)) : ''),
      okv
        ? 'OK — cash backed. ' + money(r2(free - A)) + ' stays free.'
        : 'DEFICIT — short by ' + money(r2(A - free)) + '. Back it in cash first, or cut a plan.',
      okv ? 'good' : 'bad');
    var actions = [{ label: 'Log it · cash', act: 'log_expense', payload: { amount: A, kind: 'cash_out', category: p.cat || '', note: 'charge check' } }];
    if (card) actions.push({ label: 'Log it · ' + esc(card.name), act: 'log_expense', payload: { amount: A, kind: 'card_charge', account: card.name, category: p.cat || '', note: 'charge check' } });
    else actions.push({ label: 'Log it · card', act: 'log_expense', payload: { amount: A, kind: 'card_charge', category: p.cat || '', note: 'charge check' } });
    return { html: h + freshness(ctx), actions: actions };
  }

  // v75.19: a logged entry with a bare month-day lands in the past ('spent 1,250 on nov 17' became Nov 17 NEXT year)
  function whenShort(iso) { return iso === todayISO() ? 'today' : fmtDate(iso); } // v75.20
  function pastDate(iso, t) {
    if (!iso || iso <= todayISO() || /\b20\d\d\b/.test(t) || /\b(tomorrow|tmr|next)\b/.test(t)) return iso;
    var y = Number(iso.slice(0, 4)) - 1, back = y + iso.slice(4);
    return back <= todayISO() ? back : iso;
  }
  // v75.19: moving money between your own accounts is not in the app yet (it logged a 5,000 expense)
  function intentTransfer(t, ctx, p) {
    if (!/\b(transfer(?:red|ring)?|moved?|lipat|nilipat|ilipat)\b/.test(t)) return null;
    if (!/\bfrom\b.*\bto\b|\bto my\b|\bpapunta\b|\bsa\b.*\bpapunta\b/.test(t) && !(p.fa && p.fa.words && p.fa.words.length >= 2)) return null;
    if (/\b(plan|date|due|payday)\b/.test(t)) return null;
    return { html: block('Moving money between your accounts',
      line('Fin.AI doesn\u2019t log transfers between your own accounts yet, so I won\u2019t record it as spending.') +
      line('Your free cash doesn\u2019t change. To keep both balances right, tell me each new balance \u2014 e.g. <b>\u201clandbank balance is 20,000\u201d</b> \u2014 or set them in Settings \u2192 All numbers.'),
      'Nothing was logged.', 'warn') + freshness(ctx) };
  }
  // v75.19: 'i owe ana 300 for dinner' is an Owed entry (it logged an expense)
  function intentOwedAdd(t, ctx, p) {
    if (!(p.amt > 0)) return null;
    var iOwe = /\b(i owe|i still owe|utang ko(?: kay| sa)?|may utang ako)\b/.test(t);
    var theyOwe = /\b(owes me|owe me|utang (?:ni|niya|nila)|may utang (?:si|sakin))\b/.test(t) || /\b(?:i )?(?:paid|covered|lent|nilibre ko|inabonohan ko)\b.*\bfor (?!me\b)\w+/.test(t);
    var tpf = /\b(paid for me|covered me|lent me|nilibre ako|inabonohan ako)\b/.test(t);
    if (!iOwe && !theyOwe && !tpf) return null;
    var people = ((F.state && F.state.owed && F.state.owed.people) || []).map(function (x) { return x.name; });
    var who = '';
    for (var i = 0; i < people.length; i++) if (mentionOf(people[i], t)) { who = people[i]; break; }
    var dirTxt = (iOwe || tpf) ? 'You owe ' + (who ? esc(who) : 'them') : (who ? esc(who) : 'They') + ' owe' + (who ? 's' : '') + ' you';
    return { html: block('That goes in Owed',
      kv(dirTxt, money(p.amt)) +
      line('Open Owed, then tap <b>+ entry</b> on ' + (who ? '<b>' + esc(who) + '</b>' : 'their card (or add them)') + ' \u2014 choose <b>' + ((iOwe || tpf) ? 'They paid for me' : 'I paid for them') + '</b>. Owed keeps it out of your spending and your free cash.'),
      'Nothing was logged.', 'good') + freshness(ctx),
      actions: [{ label: 'Open Owed', act: 'open_tab', payload: { tab: 'owed' } }] };
  }
  // v75.19: 'change rent to 3500' / 'skip gym this month' open that plan's edit sheet (it drafted a budget / offered removal)
  function planNextDate(pl) {
    var occ = (pl.repeat && F.planOccurrences) ? (F.planOccurrences(pl) || []) : [String(pl.date)];
    var nd = occ[0] || String(pl.date);
    var hn = heroNums(), pp = hn && hn.p;
    ((pp && pp.planItems) || []).forEach(function (x) { if (x.name === pl.name && x.date < nd) nd = x.date; });
    return nd;
  }
  function intentPlanEdit(t, ctx, p) {
    var skip = /\b(skip|laktaw|wag muna|not this month|pause)\b/.test(t);
    var move = /\b(move|moved|resched\w*|postpone|delay|ilipat)\b/.test(t);
    var change = /\b(change|edit|update|adjust|raise|lower|increase|decrease|make)\b/.test(t);
    if (!skip && !move && !change) return null;
    if (/\b(budget|balance|salary|limit)\b/.test(t)) return null;
    var plans = ctx.plans || [], hit = null;
    for (var i = 0; i < plans.length; i++) if (mentionOf(plans[i].name, t)) { hit = plans[i]; break; }
    if (!hit) return null;
    if (change && !skip && !move && !(p.amt > 0)) return null;
    var nd = planNextDate(hit), cur = F.planCurrent ? F.planCurrent(hit) : { amount: hit.amount, name: hit.name };
    var nm = esc(cur.name || hit.name);
    var body = kv('Next', esc(fmtDate(nd)) + ' · ' + money(cur.amount));
    var label, mode = null;
    if (skip) { label = 'Open ' + nm + ' · ' + fmtDate(nd); body += line('The sheet has <b>Skip this occurrence</b> \u2014 the next one still comes.'); }
    else if (move) { label = 'Open ' + nm + ' · ' + fmtDate(nd); body += line('Change the date in the sheet' + (p.date ? ' to <b>' + esc(fmtDate(p.date)) + '</b>' : '') + '.'); }
    else { label = 'Change to ' + money(p.amt); mode = hit.repeat ? 'plan' : null; body += kv('New amount', money(p.amt)) + line(hit.repeat ? 'From ' + esc(fmtDate(nd)) + ' on \u2014 the sheet opens filled in; Save to apply.' : 'The sheet opens filled in; Save to apply.'); }
    return { html: block((skip ? 'Skip ' : move ? 'Move ' : 'Change ') + nm + '?', body, 'Nothing changes until you save it.', 'good') + freshness(ctx),
      actions: [{ label: label, act: 'edit_plan', payload: { id: hit.id, date: nd, mode: mode, amount: (change && !skip && !move) ? p.amt : null, date2: move ? p.date : null } }] };
  }
  // v75.18 (real-model test: 'i just got 500 from mom' had nowhere to go): money that came in -> a Money in draft
  var RX_MONEY_IN = /\b(received|receive|got|natanggap|binigyan|gave me|sent me|paid me|refund(?:ed)?|bonus|allowance|money in|income|cash ?in)\b/;
  function intentMoneyIn(t, ctx, p) {
    if (!RX_MONEY_IN.test(t) || !(p.amt > 0)) return null;
    if (/\b(is|are|was|will be|balance|limit|salary in|budget|owe|owes|plan)\b/.test(t) || /[?]/.test(t)) return null;
    if (/\b(spent|paid for|bought|charged)\b/.test(t)) return null;
    var acct = (p.exactAcct && p.exactAcct.kind !== 'card' ? p.exactAcct : null) || p.cashAcct || biggestCash(ctx) || { name: '', kind: 'debit' };
    var from = (t.match(/\bfrom ([a-z][a-z' ]{1,30}?)(?: (?:today|yesterday|via|on|in|to)\b|$)/) || [])[1] || '';
    var note = from ? 'from ' + from : (p.what || '');
    var date = pastDate(p.date, t) || todayISO();
    var h = block('Log ' + money(p.amt) + ' in?', // v75.20
      kv(esc(acct.name || 'Cash') + ' · ' + esc(whenShort(date)), '<span class="pos">+ ' + money(p.amt) + '</span>') +
      (note ? line('<span class="note">' + esc(note) + '</span>') : ''),
      null);
    return {
      html: h + freshness(ctx),
      actions: [{ label: 'Log + ' + esc(money(p.amt)) + (acct.name ? ' · ' + esc(acct.name) : ''), act: 'log_expense',
        payload: { amount: p.amt, kind: 'cash_in', account: acct.name || '', category: p.cat || '', note: note, date: date } }]
    };
  }
  function intentLog(t, ctx, p) {
    // v35: casual past tense ("i paid for spaylater today 1828 pesos") logs like a command does
    // v69: the subject can be dropped ("ate at jollibee 250") and "ate" counts
    var cmd = /^(log|record|add|note)\b/.test(t);
    var casual = /^(?:(?:i|we)\s+(?:(?:just|already|did)\s+)?)?(?:paid|bought|spent|ate|charged|gave|sent|swiped|used)\b/.test(t);
    // v75.13 (the bot read 'lunch 180 maya cc' as 'set Maya CC to 180'): THING + AMOUNT + ACCOUNT, starting with the
    // thing (not the account), with no balance words, is an expense on that account. 'maya cc 180' (account first)
    // and 'maya cc balance is 180' stay balance updates for the story flow.
    var shorthand = false;
    var accS = p.exactAcct || p.cardAcct || p.cashAcct;
    if (!cmd && !casual && p.amt > 0 && accS && accS.name && !/[?]/.test(t) &&
        !/^(?:can|could|should|shall|is|am|are|do|does|will|would|what|how|pwede|puwede|kaya|paano|ano|magkano)\b/.test(t) && // v75.19: a question is never a log
        !/\b(can i|should i|pwede ba|kaya ko)\b/.test(t) &&
        !/\b(balance|balances|is|are|was|now|has|have|limit|owe|owes|owed|set|update|salary|budget|total|left|credit|debit|account|new)\b/.test(t)) {
      var accToks = norm(accS.name).split(' ');
      var first = t.split(' ')[0];
      var thing = t.replace(/[\d,.]+(?:k\b)?/g, ' ').split(' ').filter(function (w) { return w && accToks.indexOf(w) < 0 && !/^(on|at|with|via|using|from|php|p|pesos?|for|the|my)$/.test(w); });
      if (thing.length && accToks.indexOf(first) < 0 && !/^\d/.test(first)) { shorthand = true; if (!p.what) p.what = thing.join(' '); }
    }
    // v75.18: 'log 99999 food' / 'record 300 taxi' - log / record + an amount is an expense (not a budget change)
    var logAmt = /^(log|record)\b/.test(t) && p.amt > 0 && !RX_MONEY_IN.test(t) && !/\b(balance|budget|salary|limit|plan)\b/.test(t);
    if (!shorthand && !logAmt && ((!cmd && !casual) || (!casual && !/\b(expense|spend|spent|charge|paid|payment|bought)\b/.test(t)))) return null;
    var A = p.amt;
    if (!A || A <= 0) {
      return { html: block('Log an expense', line('How much, paid with what?'), 'e.g. “log expense 500 food maya” or “log 8,000 car repair cash”', 'good') + freshness(ctx) };
    }
    var acct = p.exactAcct || p.cashAcct || p.cardAcct || biggestCash(ctx) || { name: '', kind: 'debit' }; // v65
    var cat = p.cat || '';
    var date = pastDate(p.date, t) || todayISO(); // v75.19
    var learned = p.catSource === 'learned'; // v68 item 1: filed by the learned merchant map
    var h = block('Log ' + money(A) + '?', // v75.20: the card asks; the button answers (no how-to box)
      kv(esc(acct.name || 'Cash') + ' · ' + esc(whenShort(date)), money(A)) +
      kv('Category', esc(cat || 'Unsorted') + (learned ? ' <span class="note">(learned from your log)</span>' : '')),
      null);
    return {
      html: h + freshness(ctx),
      actions: [{
        label: 'Log ' + esc(money(A)) + (acct.name ? ' · ' + esc(acct.name) : ''),
        act: 'log_expense',
        payload: { amount: A, kind: acct.kind === 'card' ? 'card_charge' : 'cash_out', account: acct.name || '', category: cat, note: p.what || '', date: date } // v68 item 1: keep the merchant word — the map learns from it
      }]
    };
  }


  // ---------- v75.14 (boss: 'assess the bot' -> item 4): the everyday questions, answered on the phone ----------
  // Every answer reads Home's own numbers (heroNums / cycleProjection / cycleData / owedHeroData / reconData), so
  // the chat, Home and Committed never disagree. Offline, instant; the online coach only gets what is left.
  function peso(v) { return money(v); }
  function dShort(iso) { return fmtDate(iso); }
  function daysTo(iso) { return Math.round((parseISO(iso) - parseISO(todayISO())) / 86400000); }
  function inDays(n) { return n < 0 ? (-n) + ' day' + (n === -1 ? '' : 's') + ' late' : (n === 0 ? 'today' : (n === 1 ? 'tomorrow' : 'in ' + n + ' days')); }
  function cardBills(ctx) {
    var out = [], e = ctx.eff || {}, accs = (ctx.base && ctx.base.accounts) || [], today = todayISO();
    var dueDef = Math.round(Number(ctx.base && ctx.base.due_day) || 5);
    (e.cards || []).forEach(function (c) {
      var bal = Number(c.balance) || 0; if (!(bal > 0.004)) return;
      var a0 = accs.filter(function (a) { return a && a.kind === 'card' && a.name === c.name; })[0];
      var day = Math.round(Number(a0 && a0.due_day) || dueDef); if (day < 1 || day > 31) day = 5;
      var d = parseISO(today), iso = null;
      for (var k = 0; k < 3 && !iso; k++) {
        var y = d.getFullYear(), m = d.getMonth() + k, dim = new Date(y, m + 1, 0).getDate();
        var cand = new Date(y, m, Math.min(day, dim));
        var ci = cand.getFullYear() + '-' + pad2(cand.getMonth() + 1) + '-' + pad2(cand.getDate());
        if (ci >= today) iso = ci;
      }
      out.push({ name: c.name + ' bill', date: iso, amount: r2(bal), card: true });
    });
    return out;
  }
  function intentAfford(t, ctx, p) {
    var save = /\b(save|set aside|put aside|ipon)\b/.test(t);
    if (!save && !/\b(afford|can i (?:buy|get|spend|splurge)|is it (?:ok|okay|fine|safe) to (?:buy|get|spend)|should i (?:buy|get)|ok to (?:buy|spend))\b/.test(t)) return null;
    var A = p.amt;
    if (!A || A <= 0) return { html: block(save ? 'Save how much?' : 'How much is it?', line(save ? 'Tell me the amount — e.g. “can I save 5,000 this cycle?”' : 'Tell me the price — e.g. “can I afford 3,000 shoes?”'), null, 'good') + freshness(ctx) };
    var next = /\bnext (?:cycle|month|payday)\b|\bafter (?:pay ?day|salary)\b/.test(t);
    var hn = heroNums();
    if (!hn) return null;
    if (next && F.cycleProjection) {
      var pn = F.cycleProjection('next', 'with'), pw = F.cycleProjection('next', 'without');
      var endN = pn ? pn.net : null;
      if (endN == null) return null;
      var fitsN = A <= endN;
      return { html: block((save ? 'Save ' : 'Buy ') + peso(A) + ' next cycle?',
        kv('Next cycle ' + dShort(pn.start) + ' → ' + dShort(pn.end), 'ends with ' + peso(endN)) +
        kv('After ' + (save ? 'saving' : 'buying') + ' it', peso(r2(endN - A))) +
        (pw ? kv('If the salary is late', 'ends with ' + peso(r2(pw.net - A))) : ''),
        fitsN ? (endN - A < pn.salary * 0.1 ? 'It fits, but it leaves little room next cycle.' : 'Yes — it fits next cycle after its dues.') : 'Not next cycle — it is ' + peso(r2(A - endN)) + ' more than next cycle leaves.',
        fitsN ? (endN - A < pn.salary * 0.1 ? 'warn' : 'good') : 'bad') + freshness(ctx) };
    }
    var after = r2(hn.free - A), perDay = hn.days > 0 ? r2(Math.max(0, after) / hn.days) : 0;
    var fits = after >= 0, tight = fits && hn.daily > 0 && perDay < hn.daily * 0.5;
    return { html: block((save ? 'Save ' : 'Afford ') + peso(A) + '?',
      kv('Free cash now', peso(hn.free)) + kv('After it', peso(after)) +
      (hn.days ? kv('Per day after', peso(perDay) + ' <span class="note" style="font-size:11px">was ' + peso(hn.daily) + ' · ' + hn.days + ' days to payday</span>') : ''),
      !fits ? 'Not this cycle — it is ' + peso(r2(A - hn.free)) + ' more than your free cash. Ask about next cycle instead.'
        : (tight ? 'You can, but it more than halves your daily amount until payday.' : 'Yes — it fits this cycle after your dues and Saving for.'),
      !fits ? 'bad' : (tight ? 'warn' : 'good')) + freshness(ctx) };
  }
  function intentSalaryWhatIf(t, ctx) {
    if (!/\b(what if|if|suppose)\b/.test(t) || !/\b(salary|sweldo|pay ?check|pay)\b/.test(t) || !/\b(late|doesn'?t|don'?t|didn'?t|no|not|delayed|miss|never|skip)\b/.test(t)) return null;
    if (!F.cycleProjection) return null;
    var hn = heroNums(), pw = F.cycleProjection('next', 'without'), pn = F.cycleProjection('next', 'with');
    if (!hn || !pw) return null;
    var cd = F.cycleData ? F.cycleData() : null;
    var pend = cd && cd.pending;
    return { html: block('If the salary doesn’t come',
      kv('This cycle', peso(hn.free) + (pend && pend.active ? ' <span class="note" style="font-size:11px">counts the late salary until ' + dShort(pend.graceEnd) + '</span>' : '')) +
      kv('Next cycle without it', 'ends with ' + peso(pw.net)) + kv('Next cycle with it', 'ends with ' + peso(pn.net)),
      pw.net < 0 ? 'Without the salary next cycle ends ' + peso(Math.abs(pw.net)) + ' short — the dues there are more than you would have.' : 'Without it you still get through next cycle’s dues with ' + peso(pw.net) + ' left.',
      pw.net < 0 ? 'bad' : 'good') + freshness(ctx) };
  }
  // Salary projections begin at the cycle boundary. An unpaid occurrence
  // stays overdue across that boundary, just as it does in Bills & plans.
  function overduePlans(today) {
    return F.planWindowTotal({ start: '0001-01-01', end: addDaysISO(today, -1) }).items;
  }
  function intentDue(t, ctx) {
    if (!/\b(due|bills?|dues|coming up|upcoming|to pay|need to pay|have to pay|payables?)\b/.test(t)) return null;
    if (/\b(spend|spent|log|paid|bought)\b/.test(t) && !/\bdue\b/.test(t)) return null;
    if (/\bplans?\b/.test(t) && !/\bdue\b/.test(t)) return null; // 'show my plans' stays the plan list
    var today = todayISO(), to = null, scope = 'this cycle';
    var hn = heroNums(), pp = hn && hn.p;
    if (/\btoday\b/.test(t)) { to = today; scope = 'today'; }
    else if (/\btomorrow\b/.test(t)) { to = addDaysISO(today, 1); scope = 'by tomorrow'; }
    else if (/\b(this|next 7 days|7 days)\s*week\b|\bweek\b/.test(t)) { to = addDaysISO(today, 6); scope = 'the next 7 days'; }
    else if (pp) to = pp.end;
    var items = overduePlans(today).concat(((pp && pp.planItems) || []).filter(function (x) {
      return x.date >= today;
    })).map(function (x) { return { name: x.name, date: x.date, amount: x.amount }; }).concat(cardBills(ctx));
    items = items.filter(function (x) { return x.date && (x.date < today || !to || x.date <= to); });
    items.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    if (!items.length) return { html: block('Due ' + scope, line('Nothing due ' + scope + '.'), null, 'good') + freshness(ctx) };
    var total = 0, rows = '';
    items.forEach(function (x) { total += x.amount; rows += kv(esc(x.name) + ' <span class="note" style="font-size:11px">' + dShort(x.date) + ' · ' + inDays(daysTo(x.date)) + '</span>', peso(x.amount)); });
    var late = items.filter(function (x) { return x.date < today; }).length;
    return { html: block('Due ' + scope + ' · ' + items.length, rows + kv('Total', '<b>' + peso(r2(total)) + '</b>'),
      late ? late + ' overdue.' : null,
      late ? 'warn' : 'good') + freshness(ctx), actions: [{ label: 'Open Committed', act: 'open_tab', payload: { tab: 'money' } }] };
  }
  function intentPayday(t, ctx) {
    if (!/\b(pay ?day|salary|sweldo|pay ?check)\b/.test(t) || !/\b(when|next|how (?:many|long)|days|until|till)\b/.test(t)) return null;
    var cd = F.cycleData ? F.cycleData() : null;
    if (!cd || !(cd.expected > 0)) return null;
    var nextPay = addDaysISO(cd.end, 1), n = daysTo(nextPay);
    var rows = kv('Next payday', dShort(nextPay) + ' · ' + inDays(n)) + kv('Expected', peso(cd.expected));
    var verdict = 'Your cycle runs ' + dShort(cd.start) + ' → ' + dShort(cd.end) + '.', cls = 'good';
    if (cd.received) rows += kv('This cycle’s salary', 'in on ' + dShort(cd.received.date) + ' · ' + peso(cd.received.amount));
    else if (cd.pending) {
      rows += kv('This cycle’s salary', 'not logged yet · ' + cd.pending.daysLate + ' day' + (cd.pending.daysLate === 1 ? '' : 's') + ' late');
      verdict = cd.pending.active ? 'Home still counts it until ' + dShort(cd.pending.graceEnd) + '. Log it when it lands.' : 'Home no longer counts it — log it when it lands.';
      cls = 'warn';
    }
    return { html: block('Payday', rows, verdict, cls) + freshness(ctx) };
  }
  function intentTrack(t, ctx) {
    if (!/\b(on track|daily (?:budget|limit|allowance)|per day|a day|budget (?:for )?today|left (?:for )?today|how am i doing|how'?s (?:my|this) cycle|can i spend today|spend today)\b/.test(t)) return null;
    if (/\b(spent|spend)\b.*\b(yesterday|week|month)\b/.test(t)) return null;
    var hn = heroNums(); if (!hn) return null;
    var d = F.insightsData ? F.insightsData() : null, spent = d ? (Number(d.todaySpend) || 0) : 0;
    var left = r2(hn.daily - spent);
    return { html: block(hn.free < 0 ? 'Not on track' : (left < 0 ? 'Over today' : 'On track'),
      kv('Per day until payday', peso(hn.daily) + ' <span class="note" style="font-size:11px">' + hn.days + ' days</span>') +
      kv('Spent today', peso(spent)) + kv('Left today', peso(left)) + kv('Free cash', peso(hn.free)),
      hn.free < 0 ? 'Free cash is below zero.' : (left < 0 ? 'Over today’s amount; tomorrow’s shrinks.' : null),
      hn.free < 0 ? 'bad' : (left < 0 ? 'warn' : 'good')) + freshness(ctx) };
  }
  function intentOwed(t, ctx) {
    if (!/\b(owe|owes|owed|owing|utang|lent|borrowed)\b/.test(t)) return null;
    if (/\b(cards?|cc|credit)\b/.test(t)) return null; // 'how much do I owe on my cards' stays the card status
    var oh = F.owedHeroData ? F.owedHeroData() : null; if (!oh) return null;
    var rows = '';
    (oh.ins || []).forEach(function (x) { rows += kv(esc(x.name) + ' owes you', '<span class="pos">' + peso(x.b) + '</span>'); });
    (oh.outs || []).forEach(function (x) { rows += kv('You owe ' + esc(x.name), peso(x.b)); });
    if (!rows) return { html: block('Owed', line('Nobody owes you and you owe nobody — all settled.'), null, 'good') + freshness(ctx) };
    return { html: block('Owed', rows,
      (oh.owedIn > 0.004 ? peso(oh.owedIn) + ' owed to you (not in your free cash)' : '') + (oh.owedIn > 0.004 && oh.owedOut > 0.004 ? ' · ' : '') + (oh.owedOut > 0.004 ? peso(oh.owedOut) + ' you owe (already off your free cash)' : '') + '.',
      'good') + freshness(ctx), actions: [{ label: 'Open Owed', act: 'open_tab', payload: { tab: 'owed' } }] };
  }
  function spendRange(ctx, from, to, onlyCat) {
    var by = {}, total = 0, oc = onlyCat ? String(onlyCat).toLowerCase() : '';
    (ctx.txns || []).forEach(function (x) {
      if (!(x.kind === 'cash_out' || x.kind === 'card_charge')) return;
      if (oc && String(x.category || '').toLowerCase() !== oc) return; // v75.19: 'food this month vs last'
      var d = String(x.date || ''); if (d < from || d > to) return;
      var a = Number(x.amount) || 0; if (!(a > 0)) return;
      var c = x.category || 'Unsorted'; by[c] = (by[c] || 0) + a; total += a;
    });
    var list = Object.keys(by).map(function (c) { return { c: c, a: r2(by[c]) }; }).sort(function (a, b) { return b.a - a.a; });
    return { total: r2(total), list: list };
  }
  function intentTopSpend(t, ctx) {
    if (!(/\b(spend|spent|spending|expenses?|money go)\b/.test(t) && /\b(most|biggest|top|where|which categor|largest|highest)\b/.test(t))) return null;
    var today = todayISO(), from, scope;
    if (/\blast month\b/.test(t)) { var lp = monthPrev(today.slice(0, 7)); from = lp + '-01'; var lt = new Date(Number(lp.slice(0, 4)), Number(lp.slice(5, 7)), 0); today = lp + '-' + pad2(lt.getDate()); scope = monthLabel(lp); }
    else if (/\bthis month\b|\bmonth\b/.test(t)) { from = today.slice(0, 7) + '-01'; scope = 'this month'; }
    else { var cd = F.cycleData ? F.cycleData() : null; from = cd ? cd.start : today.slice(0, 7) + '-01'; scope = cd ? 'this cycle (' + dShort(cd.start) + ' →)' : 'this month'; }
    var r = spendRange(ctx, from, today);
    if (!r.list.length) return { html: block('Top spending · ' + scope, line('Nothing spent ' + scope + ' yet.'), null, 'good') + freshness(ctx) };
    var rows = r.list.slice(0, 5).map(function (x) { return kv(esc(x.c), peso(x.a) + ' <span class="note" style="font-size:11px">' + Math.round(x.a / r.total * 100) + '%</span>'); }).join('');
    return { html: block('Top spending · ' + scope, rows + kv('Total', '<b>' + peso(r.total) + '</b>'), null, 'good') + freshness(ctx) };
  }
  function intentCompare(t, ctx) {
    if (!/\b(compare|compared|vs\.?|versus|than last|from last|difference)\b/.test(t)) return null;
    if (!/\b(month|cycle|spend|spent|spending)\b/.test(t)) return null;
    var today = todayISO(), dom = Number(today.slice(8, 10));
    var cm = today.slice(0, 7), lm = monthPrev(cm);
    var lEnd = new Date(Number(lm.slice(0, 4)), Number(lm.slice(5, 7)), 0).getDate();
    var catC = mentionedCategory(t, ctx.txns); // v75.19: the category asked about (it compared everything)
    var a = spendRange(ctx, cm + '-01', today, catC), b = spendRange(ctx, lm + '-01', lm + '-' + pad2(Math.min(dom, lEnd)), catC), bAll = spendRange(ctx, lm + '-01', lm + '-' + pad2(lEnd), catC);
    var diff = r2(a.total - b.total);
    return { html: block((catC ? esc(catC) + ' · ' : '') + monthLabel(cm) + ' vs ' + monthLabel(lm),
      kv(monthLabel(cm) + ' so far (to the ' + ordinal(dom) + ')', peso(a.total)) +
      kv(monthLabel(lm) + ' to the same day', peso(b.total)) + kv(monthLabel(lm) + ' whole month', peso(bAll.total)),
      Math.abs(diff) < 1 ? 'About the same as last month by this day.' : (diff > 0 ? peso(diff) + ' more than last month by this day.' : peso(Math.abs(diff)) + ' less than last month by this day.'),
      diff > 0 ? 'warn' : 'good') + freshness(ctx) };
  }
  function intentBalance(t, ctx, p) {
    var acc = p.exactAcct || (p.fa && p.fa.words && p.fa.words.length === 1 ? p.fa.words[0] : null);
    if (!acc || !acc.name || p.amt) return null;
    if (!/\b(how much|balance|what'?s in|left in|have in|in my|on my|available)\b/.test(t)) return null;
    if (/\b(pre-?pay|util|utiliz|due|bill|spend|spent)\b/.test(t)) return null; // those have their own answers
    if (acc.kind === 'card') {
      var c = ((ctx.eff && ctx.eff.cards) || []).filter(function (x) { return x.name === acc.name; })[0];
      if (!c) return null;
      var lim = Number(c.limit) || 0, bal = Number(c.balance) || 0;
      return { html: block(esc(c.name), kv('Owed', peso(bal)) + (lim ? kv('Limit', peso(lim)) + kv('Available', peso(r2(lim - bal))) + kv('Utilization', Math.round(bal / lim * 100) + '%') : ''),
        lim && bal > lim ? 'Over the limit.' : 'Live balance — includes everything logged on this phone.', lim && bal > lim ? 'bad' : 'good') + freshness(ctx) };
    }
    var rd = F.reconData ? F.reconData() : null, live = null;
    ((rd && rd.debits) || []).forEach(function (x) { if (x.name === acc.name) live = x.live; });
    if (live == null) return null;
    return { html: block(esc(acc.name), kv('Balance now', peso(live)), 'Live — your set balance plus everything logged from ' + esc(acc.name) + ' since.', 'good') + freshness(ctx) };
  }
  function lastTxn(ctx) {
    // an Owed entry's Ledger leg is removed from the Owed card (deleting it here would leave Owed out of step)
    var l = (ctx.txns || []).filter(function (x) { return !/(^|· )Owed · /.test(String(x.note || '')); }).slice().sort(function (a, b) { var x = String(a.created || a.date || ''), y = String(b.created || b.date || ''); return x < y ? -1 : (x > y ? 1 : 0); });
    return l[l.length - 1] || null;
  }
  function intentUndoLast(t, ctx) {
    if (!/^(?:undo(?: (?:that|it|last|the last(?: one| entry| expense)?))?|delete (?:the |my )?last (?:entry|expense|one|log)|remove (?:the |my )?last (?:entry|expense|one|log)|undo my last (?:entry|expense|log))[\s.!]*$/.test(t)) return null;
    var x = lastTxn(ctx);
    if (!x) return { html: block('Nothing to undo', line('There are no entries yet.'), null, 'good') };
    return { html: block('Delete the last entry?',
      kv(esc(x.category || (x.kind === 'card_payment' ? 'CC Payment' : 'Unsorted')) + (x.note ? ' · ' + esc(x.note) : '') + ' <span class="note" style="font-size:11px">' + dShort(x.date) + ' · ' + esc(x.account || 'Cash') + '</span>', peso(x.amount)),
      'Tap to delete it — the toast has an Undo if you change your mind.', 'warn'),
      actions: [{ label: 'Delete it', act: 'undo_last', payload: { id: x.id, amount: x.amount, label: x.category || x.note || 'entry' } }] };
  }
  function intentPayPlan(t, ctx, p) {
    var m = t.match(/^(?:pay|paid|mark (?:as )?paid|i paid)\s+(?:the |my |for )?(.+?)[\s.!]*$/);
    if (!m || p.amt) return null;
    var plans = ctx.plans || [], hit = null;
    for (var i = 0; i < plans.length && !hit; i++) if (plans[i].name && mentionOf(plans[i].name, m[1])) hit = plans[i];
    if (!hit) return null;
    var hn = heroNums(), item = null;
    ((hn && hn.p && hn.p.planItems) || []).forEach(function (x) { if (!item && x.name === hit.name) item = x; });
    if (!item && F.planOccurrences) {
      var occ = F.planOccurrences(hit) || [];
      if (occ.length) { var ro = F.resolveOccurrence ? F.resolveOccurrence(hit, occ[0]) : null; item = { name: (ro && ro.name) || hit.name, date: occ[0], amount: Number(ro && ro.amount != null ? ro.amount : hit.amount) || 0 }; }
    }
    if (!item) return { html: block(esc(hit.name), line('Nothing left to pay on it.'), null, 'good') + freshness(ctx) };
    return { html: block('Pay ' + esc(item.name) + '?', kv(dShort(item.date) + ' · ' + inDays(daysTo(item.date)), peso(item.amount)),
      'Tap to log the payment — the Add sheet opens filled in and linked to the plan.', 'good') + freshness(ctx),
      actions: [{ label: 'Pay ' + esc(item.name) + ' · ' + peso(item.amount), act: 'pay_plan', payload: { id: hit.id, date: item.date, name: item.name, amount: item.amount } }] };
  }

  function intentFallback(t) {
    return {
      html: block('Not sure about that one',
        line('I only answer from the numbers on this phone — that question is outside them.') +
        line('I can: <b>status</b> (free cash, prepay, cards), <b>details</b> (debt schedules, one-offs, sinking, cash in any month), <b>plans</b>, <b>charge checks</b>, <b>urgent-expense options</b>, and <b>what you’ve logged</b>.') +
        line('For anything else, the <b>Money</b> tab has the full numbers view.'),
        'Type “help” to see examples.', 'warn')
    };
  }

  // ---------- v35: story mode — casual updates -> validated base changes ----------
  // Everything here only BUILDS change objects + a draft. Writing happens solely
  // through F.applyBaseChanges on confirm; the app validates and saves the base.
  function findAmounts(text) {
    var out = [];
    // v68 item 2: a number immediately followed by "%" is a percent, never an
    // amount — the guard spans digit/comma/dot continuations so greedy
    // backtracking can't peel "10%" down to a "1".
    var rx = /(?:php|₱|pesos?)\s*([\d][\d,]*(?:\.\d{1,2})?)(?![\d,.]*\s*%)\s*(k\b)|(?:php|₱|pesos?)\s*([\d][\d,]*(?:\.\d{1,2})?)(?![\d,.]*\s*%)|([\d][\d,]*\.\d{1,2})(?![\d,.]*\s*%)|([\d][\d,]*)(?![\d,.]*\s*%)(\s*k\b)?/g;
    // v37: non-participating groups are '' under JScript (undefined in browsers) —
    // accept only a non-empty group string, like lev() uses charAt, not bracket indexing.
    function grp(m, i) { var v = m[i]; return (typeof v === 'string' && v !== '') ? v : null; }
    var m;
    while ((m = rx.exec(text)) !== null) {
      var n = grp(m, 1) || grp(m, 3) || grp(m, 4) || grp(m, 5);
      if (n == null) continue;
      var amt = Number(String(n).replace(/,/g, ''));
      if (grp(m, 1) != null && grp(m, 2) != null) amt *= 1000;
      else if (grp(m, 5) != null && grp(m, 6) != null) amt *= 1000;
      out.push({ raw: m[0], amt: amt, idx: m.index });
    }
    return out;
  }
  // one update can hold several facts; clauses split on ";", "," and " and "
  function clauseRanges(t) {
    var rs = [], s = 0, rx = /\s*[;,]\s*|\s+and\s+/g, m;
    while ((m = rx.exec(t)) !== null) {
      if (m.index > s) rs.push({ s: s, e: m.index });
      s = m.index + m[0].length;
    }
    if (s < t.length) rs.push({ s: s, e: t.length });
    return rs;
  }
  function isQuestion(cl) {
    return /^(?:what|whats|who|how|when|where|why|can|could|should|do|does|did|are|am|tell|show|check)\b/.test(cl);
  }
  function storyNames(ctx) {
    var b = (ctx && ctx.base) || {};
    var oneoffs = [];
    Object.keys(b.one_offs || {}).forEach(function (mo) {
      Object.keys(b.one_offs[mo] || {}).forEach(function (nm) { if (oneoffs.indexOf(nm) < 0) oneoffs.push(nm); });
    });
    return {
      budgets: Object.keys(b.budgets || {}),
      debts: Object.keys(b.debts || {}),
      oneoffs: oneoffs,
      sinks: Object.keys(b.sinking || {}),
      accounts: (b.accounts || []).map(function (a) { return { name: a.name, kind: a.kind }; })
    };
  }
  // score how well a stored name fits the clause tokens: 2 = strong, 1 = weak (one shared word), 0 = none
  function nameScore(name, toks) {
    var wds = String(name || '').toLowerCase().split(/[\s/]+/).filter(function (w) {
      return w.length >= 3 && w !== 'the' && w !== 'for' && w !== 'and';
    });
    if (!wds.length) return 0;
    var hits = 0;
    for (var i = 0; i < wds.length; i++) if (fuzzyTokIn(wds[i], toks)) hits += 1;
    if (!hits) return 0;
    return wds.length === 1 ? 2 : (hits >= 2 ? 2 : 1);
  }
  function fuzzyNameIn(pool, cl) {
    var toks = cl.split(/\s+/);
    var best = null, bestScore = 0, bestWords = 0;
    for (var i = 0; i < pool.length; i++) {
      var wds = String(pool[i]).toLowerCase().split(/[\s/]+/).filter(function (w) {
        return w.length >= 3 && w !== 'the' && w !== 'for' && w !== 'and';
      });
      var sc = nameScore(pool[i], toks);
      // tie-break: the more specific (fewer words) name wins
      if (sc > bestScore || (sc === bestScore && sc > 0 && wds.length < bestWords)) {
        best = pool[i]; bestScore = sc; bestWords = wds.length;
      }
    }
    return bestScore >= 1 ? best : null;
  }
  // v69: does the clause name a known entity by an EXACT word? (Fuzzy matching
  // would false-positive: "ave" is within one edit of "have", so "i have
  // landbank 600" would look like it is about the debt "Ave".)
  function knownEntityIn(pool, toks) {
    var ct = (toks || []).map(function (x) { return String(x).toLowerCase().replace(/[^a-z0-9]/g, ''); });
    for (var i = 0; i < (pool || []).length; i++) {
      var wds = String(pool[i]).toLowerCase().split(/[\s/]+/);
      for (var w = 0; w < wds.length; w++) {
        if (wds[w].length >= 3 && ct.indexOf(wds[w]) >= 0) return pool[i];
      }
    }
    return null;
  }
  // v69: pull a NEW account name out of a balance clause — "i have landbank
  // debit 600" -> "Landbank". The cue words, the KIND words (the "debit" in
  // "landbank debit" is how he says it, not part of the name), the amount and
  // month words are stripped; what remains is title-cased. '' = nothing usable.
  var ACCT_STOP = { i: 1, we: 1, my: 1, your: 1, the: 1, a: 1, an: 1, in: 1, of: 1, on: 1, at: 1, is: 1, are: 1, was: 1, am: 1, now: 1, current: 1, account: 1, accounts: 1, balance: 1, balances: 1, holding: 1, holds: 1, have: 1, has: 1, got: 1, showing: 1, available: 1, left: 1, remaining: 1, up: 1, down: 1, to: 1, from: 1, with: 1, php: 1, peso: 1, pesos: 1, e: 1 };
  var ACCT_KIND_WDS = { debit: 1, credit: 1, card: 1, cc: 1, cash: 1, wallet: 1, 'e-wallet': 1 };
  function newAcctName(cl, amt) {
    var wds = String(cl).split(/\s+/);
    var raws = (amt && amt.raw) ? String(amt.raw).split(/\s+/) : [];
    var out = [];
    for (var i = 0; i < wds.length; i++) {
      var w = wds[i].replace(/[^a-z0-9\-]/g, '');
      if (!w || w.length < 2) continue;
      if (ACCT_STOP[w] || ACCT_KIND_WDS[w]) continue;
      if (/^\d/.test(w)) continue;
      if (raws.indexOf(w) >= 0) continue;
      if (isMonthWord(w)) continue;
      if (out.length < 3 && out.indexOf(w) < 0) out.push(w);
    }
    if (!out.length) return '';
    return out.map(function (x) { return x.charAt(0).toUpperCase() + x.slice(1); }).join(' ');
  }

  // ---------- v37: semantic story layer (local scorer, no cloud) ----------
  // Hand-tuned affinity vocabulary: a "topic" (word bucket or known entity) plus
  // optional action words, scored per clause. Only clauses the v35 regex cues
  // left alone ever reach the scorer — the cues always win.
  var SEM = {
    salary: ['salary', 'paycheck', 'payslip', 'take home', 'takehome', 'take-home', 'net pay', 'netpay', 'income'],
    budget: ['budget', 'budgeting', 'allowance', 'cap', 'capped', 'limit', 'limited', 'provision', 'set aside', 'set-aside', 'allocation', 'allocated'],
    pay: ['paid', 'paying', 'pay', 'pays', 'payment', 'payments', 'due', 'remitted', 'remittance', 'settled', 'cleared', 'took care of', 'handled'],
    oneoff: ['one-off', 'one off', 'oneoff', 'unexpected', 'surprise', 'extra', 'special', 'just once', 'this once'],
    recurring: ['monthly', 'every month', 'each month', 'a month', 'per month', 'subscription', 'sub', 'installment', 'installments', 'recurring'],
    acct: ['balance', 'balances', 'left', 'available', 'showing', 'holds', 'has', 'have', 'got', 'up to', 'down to', 'went up', 'went down', 'remaining'],
    change: ['went up', 'up to', 'down to', 'raised', 'raise', 'hiked', 'increased', 'bumped', 'cut', 'lowered', 'new', 'changed', 'became', 'adjusted'],
    weak: ['is', 'was', 'low', 'running low', 'running high', 'high', 'bit high']
  };
  var SEM_HI = 3.0;   // at/above: draft line (only when the required slots are present)
  var SEM_ASK = 2.0;  // at/above with a required slot missing: ask for the number
  var SEM_RE_BUDGET_NAME = /\bfor\s+([a-z'&\- ]{2,40}?)(?:\s+(?:is|was|in|this|on)\b|[,;]|\s(?=[\d,])|$)/;
  var SEM_RE_RECURRING_NAME = /\b(?:pay|paying|pays|for|to)\s+([a-z'&\- ]{2,40}?)(?:\s+(?:every|each|monthly|a|per|in|is|for|on)\b|[,;]|\s(?=[\d,])|$)/;
  var SEM_RE_ONEOFF_NAME = /(?:for|called|named)?\s*[:\-]?\s*([a-z][a-z'&\- ]{1,40}?)(?:\s+(?:is|was|in|this|on|for)\b|[,;]|\s(?=[\d,])|$)/;

  function semHas(cl, words) {
    for (var i = 0; i < words.length; i++) {
      if (new RegExp('\\b' + words[i] + '\\b').test(cl)) return true;
    }
    return false;
  }
  // Same two-pass rule as amtIn: amount in this clause, else a bare number in the
  // immediately following clause. (No after-idx / consumed needed — the cues ran
  // first, so no amounts were consumed in a clause that reaches the scorer.)
  function semAmtIn(r, rs, allAmt, t) {
    for (var pass = 0; pass < 2; pass++) {
      var rr = null;
      for (var x = 0; x < rs.length; x++) {
        if (rs[x].s === r.s && rs[x].e === r.e) { rr = pass === 0 ? rs[x] : (rs[x + 1] || null); break; }
      }
      if (!rr) break;
      for (var i = 0; i < allAmt.length; i++) {
        var a = allAmt[i];
        if (a.idx < rr.s || a.idx >= rr.e) continue;
        if (pass === 1 && !/^[\d][\d,\.]*\s*(k|php|pesos?)?\.?$/.test(t.slice(rr.s, rr.e).trim())) continue;
        return i;
      }
    }
    return null;
  }

  // Semantic candidate for one clause. Returns {line: {label, change}} or {ask: '...'} or null.
  function semClause(cl, r, rs, allAmt, names, t, cur) {
    if (isQuestion(cl)) return null;
    var toks = cl.split(/\s+/);
    var monthHere = storyMonth(cl);
    var month = monthHere || (/\bthis month\b/.test(cl) ? cur : null);

    var sal = semHas(cl, SEM.salary);
    var budw = semHas(cl, SEM.budget);
    var payw = semHas(cl, SEM.pay);
    var oow = semHas(cl, SEM.oneoff);
    var recw = semHas(cl, SEM.recurring);
    var acctw = semHas(cl, SEM.acct);
    var chg = semHas(cl, SEM.change);
    var weak = semHas(cl, SEM.weak);

    var entBudget = fuzzyNameIn(names.budgets, cl);
    var entDebt = fuzzyNameIn(names.debts, cl);
    var entAccount = null;
    var kindHint = kindHintIn(cl); // v68 item 3: "maya card" resolves a name tie
    for (var iA = 0; iA < names.accounts.length; iA++) {
      if (kindHint && names.accounts[iA].kind === kindHint && nameScore(names.accounts[iA].name, toks) >= 1) { entAccount = names.accounts[iA]; break; }
    }
    if (!entAccount) {
      for (var iC = 0; iC < names.accounts.length; iC++) {
        if (nameScore(names.accounts[iC].name, toks) >= 1) { entAccount = names.accounts[iC]; break; }
      }
    }

    var ai = semAmtIn(r, rs, allAmt, t);
    var hasAmt = ai != null;
    var amt = hasAmt ? allAmt[ai].amt : null;

    // 1. salary — topic word + amount (month -> override, none -> base salary)
    if (sal) {
      var sc1 = 2.0 + (hasAmt ? 1.0 : 0.0) + (month ? 0.5 : 0.0);
      if (hasAmt && sc1 >= SEM_HI) {
        var ch1 = month ? { type: 'salary', month: month, amount: amt } : { type: 'salary_base', amount: amt };
        return { line: { label: month ? 'Salary · ' + monthLabel(month) : 'Base salary', change: ch1 } };
      }
      if (sc1 >= SEM_ASK) return { ask: "What's the new salary?" };
      return null;
    }
    // 2. account — known account + balance-ish word + amount
    if (entAccount) {
      var sc2 = (nameScore(entAccount.name, toks) >= 2 ? 2.0 : 1.0)
        + ((acctw || chg) ? 1.5 : (weak ? 1.0 : 0.0)) + (hasAmt ? 1.0 : 0.0);
      if (hasAmt && sc2 >= SEM_HI) {
        return { line: { label: 'Account · ' + entAccount.name, change: { type: 'account', name: entAccount.name, kind: entAccount.kind, value: amt } } };
      }
      if (sc2 >= SEM_ASK) return { ask: "What's the current balance for " + entAccount.name + "?" };
      return null;
    }
    // 3. debt payment — known debt + pay/change word + amount + month
    if (entDebt && (payw || chg)) {
      var sc3 = (nameScore(entDebt, toks) >= 2 ? 2.0 : 1.0)
        + 1.5 + (hasAmt ? 1.0 : 0.0) + (month ? 0.5 : 0.0);
      if (hasAmt && month && sc3 >= SEM_HI) {
        return { line: { label: 'Debt payment · ' + entDebt + ' · ' + monthLabel(month), change: { type: 'debt_payment', name: entDebt, month: month, amount: amt } } };
      }
      if (sc3 >= SEM_ASK) {
        return { ask: hasAmt ? "Which month is the " + entDebt + " payment for?" : "What's the new payment for " + entDebt + "?" };
      }
      return null;
    }
    // 4. budget — known budget (or budget word + extracted name) + amount
    var nmB2 = entBudget;
    if (!nmB2 && budw) {
      var fB2 = cl.match(SEM_RE_BUDGET_NAME);
      if (fB2 && fB2[1].trim().length >= 3 && !isMonthWord(fB2[1].trim())) nmB2 = fB2[1].trim();
    }
    if (nmB2 && !recw) { // recurring-cadence phrases belong to the recurring candidate
      var sc4 = 1.0 + ((chg || budw) ? 1.5 : (weak ? 1.0 : 0.0)) + (hasAmt ? 1.0 : 0.0) + (month ? 0.5 : 0.0);
      if (hasAmt && sc4 >= SEM_HI) {
        var ch4 = month
          ? { type: 'budget_override', month: month, name: nmB2, amount: amt }
          : { type: 'budget', name: nmB2, amount: amt };
        return { line: { label: month ? 'Budget · ' + nmB2 + ' · ' + monthLabel(month) : 'Budget · ' + nmB2, change: ch4 } };
      }
      if (entBudget && sc4 >= SEM_ASK) return { ask: "What's the new number for " + nmB2 + "?" };
      return null;
    }
    // 5. recurring — recurring word + amount + name (known or extracted)
    if (recw) {
      var nmR2 = fuzzyNameIn(names.debts.concat(names.budgets), cl);
      var known = !!nmR2;
      if (!nmR2) {
        var fR2 = cl.match(SEM_RE_RECURRING_NAME);
        if (fR2 && fR2[1].trim().length >= 3 && !isMonthWord(fR2[1].trim())) nmR2 = fR2[1].trim();
      }
      if (nmR2 && hasAmt) {
        var sc5 = 2.0 + 1.0 + (known ? 2.0 : 1.0);
        if (sc5 >= SEM_HI) {
          var monthsR2 = [];
          for (var kR2 = 0; kR2 < 6; kR2++) monthsR2.push(addMonthsKey(kR2));
          return { line: { label: 'Recurring · ' + nmR2 + ' · 6 months', change: { type: 'recurring', name: nmR2, amount: amt, months: monthsR2 } } };
        }
      }
      return null;
    }
    // 6. one-off — oneoff word + amount + name (known or extracted)
    if (oow) {
      var nmO2 = fuzzyNameIn(names.oneoffs, cl);
      if (!nmO2) {
        var fO2 = cl.match(SEM_RE_ONEOFF_NAME);
        if (fO2 && fO2[1].trim().length >= 3 && !isMonthWord(fO2[1].trim())) nmO2 = fO2[1].trim();
      }
      if (nmO2 && hasAmt) {
        var pdO2 = /\b(?:after|before|around|right after|just after|by|on)\s+payday\b/.test(cl); // v68 item 2: payday-anchored timing
        var moO2 = monthHere || (pdO2 ? cur : null) || storyMonth(t) || cur;
        return { line: { label: 'One-off · ' + nmO2 + ' · ' + monthLabel(moO2) + (pdO2 ? ' · payday' : ''), change: { type: 'one_off', month: moO2, name: nmO2, amount: amt } } };
      }
      return null;
    }
    return null;
  }

  // Parse a normalized update into change objects app.js can validate & apply.
  // v37: v35 regex cues first; clauses they leave alone go to the semantic scorer,
  // which may add a line or a targeted question (asks).
  function storyParse(t, ctx) {
    var lines = [];
    var asks = [];
    if (!t) return { lines: lines, asks: asks };
    var names = storyNames(ctx);
    var cur = curMonthKey();
    var rs = clauseRanges(t);
    var allAmt = findAmounts(t);

    function amtIn(r, afterIdx, consumed) {
      for (var pass = 0; pass < 2; pass++) {
        var rr = null;
        for (var x = 0; x < rs.length; x++) {
          if (rs[x].s === r.s && rs[x].e === r.e) { rr = pass === 0 ? rs[x] : (rs[x + 1] || null); break; }
        }
        if (!rr) break;
        for (var i = 0; i < allAmt.length; i++) {
          var a = allAmt[i];
          if (a.idx < rr.s || a.idx >= rr.e) continue;
          if (pass === 0 && afterIdx != null && a.idx < afterIdx) continue;
          if (consumed.indexOf(i) >= 0) continue;
          if (pass === 1 && !/^[\d][\d,\.]*\s*(k|php|pesos?)?\.?$/.test(t.slice(rr.s, rr.e).trim())) continue; // bare-number clause only
          return i;
        }
      }
      return null;
    }

    rs.forEach(function (r) {
      var cl = t.slice(r.s, r.e).trim();
      if (!cl || cl.length < 4) return;
      var consumed = [];
      var clToks = cl.split(/\s+/);
      var monthHere = storyMonth(cl);
      var nBefore = lines.length; // v37: semantic fallback only for clauses the cues left alone

      // 1. salary — "my salary in october is 25k" (a month -> override; none -> base salary)
      var salM = cl.match(/\b(?:my\s+|our\s+)?(?:new\s+|base\s+)?salary\b|\bpaycheck\b|\bpayslip\b/);
      if (salM) {
        var ai = amtIn(r, salM.index, consumed);
        if (ai != null) {
          consumed.push(ai);
          var a = allAmt[ai];
          if (monthHere) lines.push({ label: 'Salary · ' + monthLabel(monthHere), change: { type: 'salary', month: monthHere, amount: a.amt } });
          else if (/\bthis month\b/.test(cl)) lines.push({ label: 'Salary · ' + monthLabel(cur), change: { type: 'salary', month: cur, amount: a.amt } });
          else lines.push({ label: 'Base salary', change: { type: 'salary_base', amount: a.amt } });
          return;
        }
      }

      // 1b. v68 item 2: percent of a stored value — "bump food budget by 10%".
      //     Value computed locally from the stored budget; the % guard in
      //     findAmounts keeps "10" from being read as a peso amount.
      var pctM = cl.match(/\b(\d+(?:\.\d+)?)\s*%/);
      var nmP = pctM ? fuzzyNameIn(names.budgets, cl) : null;
      if (pctM && !salM && !isQuestion(cl) && (/\bbudget(?:ing)?\b/.test(cl) || nmP)) {
        if (!nmP) {
          var fP = cl.match(/\bfor\s+([a-z'&\- ]{2,40}?)(?:\s+(?:is|was|in|this|on|by|to)\b|[,;]|$)/);
          if (fP && fP[1].trim().length >= 3 && !isMonthWord(fP[1].trim())) nmP = fP[1].trim();
        }
        if (nmP) {
          var baseP = Number((ctx.base.budgets || {})[nmP]) || 0;
          if (baseP > 0) {
            var dirP = /\b(?:down|lower|cut|decrease|reduce|less)\b/.test(cl) ? -1 : 1;
            var newP = Math.max(0, Math.round(baseP * (1 + dirP * Number(pctM[1]) / 100)));
            var moP = monthHere || (/\bthis month\b/.test(cl) ? cur : null);
            var pctTag = pctM[1] + '% ' + (dirP > 0 ? 'up' : 'down') + ' from ' + money(baseP);
            lines.push(moP
              ? { label: 'Budget · ' + nmP + ' · ' + monthLabel(moP) + ' · ' + pctTag, change: { type: 'budget_override', month: moP, name: nmP, amount: newP } }
              : { label: 'Budget · ' + nmP + ' · ' + pctTag, change: { type: 'budget', name: nmP, amount: newP } });
            return;
          }
          asks.push('What should the ' + nmP + ' budget be? I don’t have a stored number for it yet.');
          return;
        }
        asks.push('Which budget is the ' + pctM[1] + '% change for?');
        return;
      }

      // 1c. v68 item 2: "same as last month (, +500)" — last month's stored value
      //     for the named item (salary / budget / one-off / debt) plus an
      //     optional signed delta, computed locally from Your numbers.
      if (/\bsame as (?:last|previous) month\b/.test(cl) && !isQuestion(cl)) {
        var moT = monthHere || (/\bthis month\b/.test(cl) ? cur : null) || cur;
        var prevM = monthPrev(moT);
        var dAmt = 0, dSigned = false;
        for (var dp2 = 0; dp2 < 2 && !dSigned; dp2++) {
          var rr2 = null;
          for (var x2 = 0; x2 < rs.length; x2++) if (rs[x2].s === r.s && rs[x2].e === r.e) { rr2 = dp2 === 0 ? rs[x2] : (rs[x2 + 1] || null); break; }
          if (!rr2) break;
          for (var i2 = 0; i2 < allAmt.length; i2++) {
            var a2 = allAmt[i2];
            if (a2.idx < rr2.s || a2.idx >= rr2.e) continue;
            var pre2 = t.slice(Math.max(0, a2.idx - 9), a2.idx);
            var sgn2 = 1;
            if (/[+-]$/.test(pre2)) sgn2 = pre2.charAt(pre2.length - 1) === '-' ? -1 : 1;
            else if (/\bminus\s*$/.test(pre2)) sgn2 = -1;
            else if (/\b(?:plus|more|higher|above)\s*$/.test(pre2)) sgn2 = 1;
            else if (dp2 === 0) sgn2 = 1; // bare number in the same clause: "… same as last month 500" = +500
            else if (!/[+-]|\b(?:plus|minus)\b/.test(t.slice(rr2.s, rr2.e))) continue; // a bare number in the NEXT clause is not a delta
            dAmt = Math.round(a2.amt * sgn2 * 100) / 100;
            dSigned = true;
            break;
          }
        }
        var kindS = null, nmS = null, valS = null;
        if (salM) {
          var soS = (ctx.base.salary_overrides || {})[prevM];
          valS = soS != null ? Number(soS) : Number(ctx.base.salary);
          kindS = 'salary'; nmS = '';
        } else {
          var nmBd = fuzzyNameIn(names.budgets, cl) || fuzzyNameIn(names.budgets, t);
          var nmOo = fuzzyNameIn(names.oneoffs, cl) || fuzzyNameIn(names.oneoffs, t);
          var nmDb = fuzzyNameIn(names.debts, cl) || fuzzyNameIn(names.debts, t);
          if (nmBd) {
            var boS = (ctx.base.budget_overrides || {})[prevM] || {};
            valS = boS[nmBd] != null ? Number(boS[nmBd]) : Number((ctx.base.budgets || {})[nmBd]);
            kindS = 'budget'; nmS = nmBd;
          } else if (nmOo) {
            var ooS = (ctx.base.one_offs || {})[prevM] || {};
            valS = ooS[nmOo] != null ? Number(ooS[nmOo]) : null;
            kindS = 'one_off'; nmS = nmOo;
          } else if (nmDb) {
            var dbS = (ctx.base.debts || {})[nmDb];
            valS = dbS && dbS.payments && dbS.payments[prevM] != null ? Number(dbS.payments[prevM]) : null;
            kindS = 'debt'; nmS = nmDb;
          }
        }
        if (kindS && valS != null && valS > 0) {
          var newS = Math.max(0, Math.round((valS + dAmt) * 100) / 100);
          var dTag = 'same as ' + monthLabel(prevM) + ' (' + money(valS) + (dSigned ? (dAmt >= 0 ? ' +' : ' −') + money(Math.abs(dAmt)) : '') + ')';
          if (kindS === 'salary') lines.push({ label: 'Salary · ' + monthLabel(moT) + ' · ' + dTag, change: { type: 'salary', month: moT, amount: newS } });
          else if (kindS === 'budget') lines.push({ label: 'Budget · ' + nmS + ' · ' + monthLabel(moT) + ' · ' + dTag, change: { type: 'budget_override', month: moT, name: nmS, amount: newS } });
          else if (kindS === 'one_off') lines.push({ label: 'One-off · ' + nmS + ' · ' + monthLabel(moT) + ' · ' + dTag, change: { type: 'one_off', month: moT, name: nmS, amount: newS } });
          else lines.push({ label: 'Debt payment · ' + nmS + ' · ' + monthLabel(moT) + ' · ' + dTag, change: { type: 'debt_payment', name: nmS, month: moT, amount: newS } });
          return;
        }
        if (kindS) {
          asks.push(kindS === 'salary'
            ? 'What was the salary in ' + monthLabel(prevM) + '?'
            : 'I don’t have ' + nmS + ' for ' + monthLabel(prevM) + ' — what was the amount?');
          return;
        }
        if (lines.length > 0 && !dSigned) return; // a bare "same as last month" after an already-drafted line is a restatement
        asks.push('Which one should be the same as last month? Name it — e.g. “water, same as last month +500”');
        return;
      }

      // 2. budget with an explicit cue — "budget for food is 8k"
      var budM = cl.match(/\bbudget(?:ing)?(?:\s+for)?\b/);
      if (budM) {
        var aiB = amtIn(r, budM.index, consumed);
        if (aiB != null) {
          consumed.push(aiB);
          var aB = allAmt[aiB];
          var nmB = fuzzyNameIn(names.budgets, cl);
          if (!nmB) {
            var fB = cl.slice(budM.index).match(/\bfor\s+([a-z'&\- ]{2,40}?)(?:\s+(?:is|was|in|this|on)\b|[,;]|\s(?=[\d,])|$)/);
            if (fB && fB[1].trim().length >= 3 && !isMonthWord(fB[1].trim())) nmB = fB[1].trim();
          }
          if (nmB) {
            var moB = monthHere || (/\bthis month\b/.test(cl) ? cur : null);
            lines.push(moB
              ? { label: 'Budget · ' + nmB + ' · ' + monthLabel(moB), change: { type: 'budget_override', month: moB, name: nmB, amount: aB.amt } }
              : { label: 'Budget · ' + nmB, change: { type: 'budget', name: nmB, amount: aB.amt } });
            return;
          }
        }
      }

      // 3. one-off — "one-off: december power bill 1500"
      var ooM = cl.match(/\bone[- ]?offs?\b/);
      if (ooM) {
        var aiO = amtIn(r, ooM.index, consumed);
        if (aiO != null) {
          consumed.push(aiO);
          var aO = allAmt[aiO];
          var nmO = fuzzyNameIn(names.oneoffs, cl);
          if (!nmO) {
            var fO = cl.slice(ooM.index + ooM[0].length).match(/^\s*(?:for|called|named)?\s*[:\-]?\s*([a-z'&\- ]{2,40}?)(?:\s+(?:in|for|on)\s+[a-z]{3,}\b|[,;]|\s(?=[\d,])|\s*$)/);
            if (fO && fO[1].trim().length >= 3 && !isMonthWord(fO[1].trim())) nmO = fO[1].trim();
          }
          if (nmO) {
            var pdO = /\b(?:after|before|around|right after|just after|by|on)\s+payday\b/.test(cl); // v68 item 2: payday-anchored timing
            var moO = monthHere || (pdO ? cur : null) || storyMonth(t) || cur;
            lines.push({ label: 'One-off · ' + nmO + ' · ' + monthLabel(moO) + (pdO ? ' · payday' : ''), change: { type: 'one_off', month: moO, name: nmO, amount: aO.amt } });
            return;
          }
        }
      }
      // 4. recurring — "gym is 2000 every month"
      var recM = cl.match(/\b(?:every|each)\s+month\b|\bmonthly\b/);
      if (recM) {
        var aiR = amtIn(r, null, consumed);
        if (aiR != null) {
          consumed.push(aiR);
          var aR = allAmt[aiR];
          var nmR = fuzzyNameIn(names.debts.concat(names.budgets), cl);
          if (!nmR) {
            var fR = cl.match(/\b(?:pay|paying|pays|for|to)\s+([a-z'&\- ]{2,40}?)(?:\s+(?:every|each|monthly|in|is|for|on)\b|[,;]|\s(?=[\d,])|$)/);
            if (fR && fR[1].trim().length >= 3 && !isMonthWord(fR[1].trim())) nmR = fR[1].trim();
          }
          if (nmR) {
            var monthsR = [];
            for (var kR = 0; kR < 6; kR++) monthsR.push(addMonthsKey(kR));
            lines.push({ label: 'Recurring · ' + nmR + ' · 6 months', change: { type: 'recurring', name: nmR, amount: aR.amt, months: monthsR } });
            return;
          }
        }
      }

      // 5. debt payment for a known debt — "ave payment in october is 2200" (needs a month)
      if (/\b(?:pay|pays|paying|payment|payments|due)\b/.test(cl)) {
        var nmD = fuzzyNameIn(names.debts, cl);
        if (nmD) {
          var aiD = amtIn(r, null, consumed);
          if (aiD != null) {
            consumed.push(aiD);
            var aD = allAmt[aiD];
            var pdD = /\b(?:after|before|around|right after|just after|by|on)\s+payday\b/.test(cl); // v68 item 2: payday-anchored timing
            var moD = monthHere || (pdD ? cur : null) || storyMonth(t);
            if (moD) {
              lines.push({ label: 'Debt payment · ' + nmD + ' · ' + monthLabel(moD), change: { type: 'debt_payment', name: nmD, month: moD, amount: aD.amt } });
              return;
            }
          }
        }
      }

      // 6. casual budget update for a known budget — "water went up to 1800"
      //    (v37: recurring-cadence phrases defer to the semantic recurring candidate)
      if (!isQuestion(cl) && !/\b(?:every|each)\s+month\b|\bmonthly\b|\ba month\b|\bper month\b/.test(cl)) {
        var nmC = fuzzyNameIn(names.budgets, cl);
        if (nmC) {
          var aiC = amtIn(r, null, consumed);
          if (aiC != null) {
            consumed.push(aiC);
            var aC = allAmt[aiC];
            var moC = monthHere || (/\bthis month\b/.test(cl) ? cur : null);
            lines.push(moC
              ? { label: 'Budget · ' + nmC + ' · ' + monthLabel(moC), change: { type: 'budget_override', month: moC, name: nmC, amount: aC.amt } }
              : { label: 'Budget · ' + nmC, change: { type: 'budget', name: nmC, amount: aC.amt } });
            return;
          }
        }
      }

      // 7. account balance update — "gcash balance is 50k"
      //    v69: also works for NEW accounts — "i have landbank debit 600" drafts
      //    a debit account "Landbank" even if it isn't stored yet. An explicit
      //    kind word beats the stored kind ("landbank debit" = "landbank", under
      //    debit), and debit is the DEFAULT kind: "i have landbank 600" saves as
      //    debit too. Known budgets / debts / one-offs / sinks never become
      //    new accounts.
      var nmA = null;
      var kindHintA = kindHintIn(cl); // v68 item 3: "maya card" resolves a name tie
      for (var iA = 0; iA < names.accounts.length; iA++) {
        if (kindHintA && names.accounts[iA].kind === kindHintA && nameScore(names.accounts[iA].name, clToks) >= 1) { nmA = names.accounts[iA]; break; }
      }
      if (!nmA) {
        for (var iD = 0; iD < names.accounts.length; iD++) {
          if (nameScore(names.accounts[iD].name, clToks) >= 1) { nmA = names.accounts[iD]; break; }
        }
      }
      if (!isQuestion(cl) && /\b(?:balance|left|has|have|got|showing|available)\b/.test(cl)) {
        var aiA = amtIn(r, null, consumed);
        if (aiA != null) {
          consumed.push(aiA);
          var aA = allAmt[aiA];
          if (nmA) {
            var kindA = kindHintA || nmA.kind; // v69: the spoken kind word wins over the stored kind
            lines.push({ label: 'Account · ' + nmA.name, change: { type: 'account', name: nmA.name, kind: kindA, value: aA.amt } });
          } else if (!knownEntityIn(names.budgets, clToks) && !knownEntityIn(names.debts, clToks) && !knownEntityIn(names.oneoffs, clToks) && !knownEntityIn(names.sinks, clToks)) {
            var nmN = newAcctName(cl, aA); // v69: new account, title-cased
            if (nmN) {
              var kindN = kindHintA || 'debit'; // v69: debit is the default kind
              lines.push({ label: 'Account · ' + nmN + (kindN !== 'debit' ? ' (' + kindN + ')' : ''), change: { type: 'account', name: nmN, kind: kindN, value: aA.amt } });
            }
          }
        }
      }

      // v37: semantic fallback for clauses the v35 cues left alone
      if (lines.length === nBefore) {
        var sem = semClause(cl, r, rs, allAmt, names, t, cur);
        if (sem) {
          if (sem.line) lines.push(sem.line);
          else if (sem.ask) asks.push(sem.ask);
        }
      }
    });

    var uniq = [];
    for (var iu = 0; iu < asks.length; iu++) if (uniq.indexOf(asks[iu]) < 0) uniq.push(asks[iu]);
    return { lines: lines, asks: uniq.slice(0, 2) };
  }
  // v35 API kept for callers/gates: lines only
  function extractStory(t, ctx) { return storyParse(t, ctx).lines; }
  function storyAsks(t, ctx) { return storyParse(t, ctx).asks; }

  function intentStory(t, ctx, p) {
    var parsed = storyParse(t, ctx);
    var changes = parsed.lines;
    var asks = parsed.asks;
    if (!changes.length && !asks.length) return null;
    if (!changes.length) {
      // v37: the scorer recognized the topic but a number is missing — ask for it
      var qRows = asks.map(function (q) { return line(esc(q)); }).join('');
      var hq = block('One number short',
        qRows + line('<span class="note">tell me the number and I\'ll draft the change for you</span>'),
        'Nothing is written yet — just answer the question above.', 'good');
      // v38: remember this question so the next bare answer can complete it.
      pendingAsk = (asks.length === 1)
        ? { t: t, kind: asks[0].indexOf('Which month') === 0 ? 'month' : 'amt', ent: askEntity(asks[0]) }
        : null;
      return { html: hq + freshness(ctx), actions: [], storyLines: [], storyRaw: t, storyAsk: asks.join(' · ') };
    }
    var actions = draftActions(changes); // v75.20
    var askNote = asks.length ? line('<span class="note">also missing: ' + esc(asks.join(' — ')) + '</span>') : '';
    var h = draftHtml(changes, ctx, askNote);
    return { html: h + freshness(ctx), actions: actions, storyLines: changes, storyRaw: t, storyAsk: asks.join(' · ') };
  }

  // ---------- the online coach ----------
  // The rule engine above owns every command; only an open question that slips
  // past it reaches the coach. The coach is the ONLINE LLM (Worker or bring-
  // your-own key) — text only, no actions of its own, no writes. When it's off,
  // offline or not configured, the fallback card stands in its place.
  function aiCoach(t, ctx) {
    var FAI = typeof window !== 'undefined' ? window.FinAI : null;
    if (!FAI || !ctx.eff) return null;
    if (!FAI.remoteAvailable()) return null;
    // v72.5: adaptive trim — if the numbers + memory push past the Worker's
    // 3800-char guard, drop the OLDEST history lines one by one until it fits
    // (the newest turn always stays); only if even that isn't enough, send
    // without any conversation memory.
    var mem = recentHist.slice();
    var pr = aiPrompt(t, ctx, true, mem);
    while (JSON.stringify(pr).length > 3800 && mem.length > 1) {
      mem = mem.slice(1);
      pr = aiPrompt(t, ctx, true, mem);
    }
    if (JSON.stringify(pr).length > 3800) pr = aiPrompt(t, ctx, true, []);
    return { llm: true, prompt: pr };
  }
  // v55: the shared, locally-computed month snapshot. ONE source of the
  // coach's numbers: it feeds the chat prompts (aiContextText) AND the Home
  // "Coach's note" card (app.js renderCoachNote, via the __financeChat hooks).
  // fp is a cheap fingerprint of the numbers for the note cache: same numbers
  // → same fp, so the card only calls the coach when something changed.
  function coachSnapshot(ctx) {
    var e = ctx && ctx.eff;
    if (!e) return { text: '', fp: '' };
    var L = [];
    L.push('My numbers on this phone (as of ' + (ctx.at ? new Date(ctx.at).toLocaleDateString() : 'today') + '):');
    // v75.13: the same numbers as Home — free cash AFTER this cycle's dues and Saving for (the hero), the daily
    // amount, the dues themselves, Saving for, Owed, the live account balances (the Cash wallet too) and each card's bill
    var hnS = heroNums(), pS = hnS && hnS.p;
    L.push('- liquid cash ' + money(e.cash.total) + '; FREE CASH (what Home shows, after this cycle\'s dues and Saving for) ' + money(hnS ? hnS.free : e.cash.free) +
      (hnS && hnS.days ? ' = ' + money(hnS.daily) + ' a day for ' + hnS.days + ' days until payday' : '') + '; floor ' + money(e.floor || 0));
    if (pS) {
      L.push('- this cycle ' + pS.start + ' to ' + pS.end + ': liquid ' + money(pS.liquid) + (pS.salaryPending > 0.004 ? ' + salary not in yet ' + money(pS.salaryPending) : '') +
        ' − cards owed ' + money(pS.cardOwed) + (pS.friendOwed > 0.004 ? ' − to pay back friends ' + money(pS.friendOwed) : '') + (pS.otherOut > 0.004 ? ' − other ' + money(pS.otherOut) : '') +
        ' − plan dues ' + money(pS.planShare) + (pS.savingHeld > 0.004 ? ' − Saving for ' + money(pS.savingHeld) : '') + ' = free cash ' + money(pS.net));
      var todS = todayISO();
      if ((pS.planItems || []).length) L.push('- plan dues this cycle (unpaid): ' + pS.planItems.slice(0, 12).map(function (x) { return x.name + ' ' + money(x.amount) + ' ' + (x.date < todS ? 'OVERDUE since ' + x.date : 'on ' + x.date); }).join('; '));
    }
    try {
      var sdS = F.savingData ? F.savingData() : null;
      var heldS = sdS ? sdS.items.filter(function (x) { return (Number(x.held) || 0) > 0.004; }) : [];
      if (heldS.length) L.push('- Saving for (held back from free cash): ' + heldS.map(function (x) { return x.p.name + ' ' + money(x.held) + (x.goal ? ' of ' + money(x.goal) : ''); }).join('; '));
      var ohS = F.owedHeroData ? F.owedHeroData() : null;
      if (ohS && ((ohS.ins || []).length || (ohS.outs || []).length)) L.push('- Owed: ' + (ohS.ins || []).map(function (x) { return x.name + ' owes me ' + money(x.b); }).concat((ohS.outs || []).map(function (x) { return 'I owe ' + x.name + ' ' + money(Math.abs(x.b)); })).join('; '));
    } catch (eS) {}
    // v72.33: the per-card prepay breakdown, so a single-card prepay question
    // is answered with that card's number, not the total
    var ppList = (e.cards || []).filter(function (c) { return (Number(c.prepay) || 0) > 0; })
      .map(function (c) { return c.name + ' ' + money(c.prepay); }).join(', ');
    L.push('- cards owed ' + money(e.card_owed || 0) + ', prepay on the ' + ordinal(e.prepay_day || 14) + ': ' + money(e.total_prepay || 0) + (ppList ? ' (' + ppList + ')' : ''));
    // v73.6: the CC DUE (the 5th) — the statement window's charges minus the
    // prepays in it (spending until the cutoff, minus what was already paid).
    // The coach can now answer "how much is due on the 5th" with the number.
    if (typeof F.ccDue === 'function') {
      var du6 = F.ccDue();
      // v75.13: a PHP 0.00 statement window read as 'nothing due' while the cards owe money — each card's bill instead
      var owedCards = (e.cards || []).filter(function (c) { return (Number(c.balance) || 0) > 0.004; });
      if (du6 && !(du6.due > 0.004) && owedCards.length) {
        var accsB = (ctx.base && ctx.base.accounts) || [], dueDef = Number(ctx.base && ctx.base.due_day) || du6.due_day || 5;
        L.push('- card bills: ' + owedCards.map(function (c) {
          var a0 = accsB.filter(function (a) { return a && a.kind === 'card' && a.name === c.name; })[0];
          return c.name + ' ' + money(c.balance) + ' due on the ' + ordinal(Math.round(Number(a0 && a0.due_day) || dueDef));
        }).join('; '));
      } else if (du6) {
        L.push('- cc due on the ' + ordinal(du6.due_day) + ' (' + (du6.dueIn <= 0 ? 'today' : du6.dueIn + 'd from now') + '): ' + money(du6.due) + ' — ' + money(du6.charges) + ' charged since the ' + du6.windowStart + ' cutoff, ' + money(du6.prepays) + ' already prepaid');
      }
    }
    // exact stored names, so a remote draft can name an existing
    // account/budget instead of inventing one.
    var sn = storyNames(ctx);
    // v56: balances + custom details on the rows, so the coach can compute
    // things like card utilization from stored data ("17,279 of a 70,000 limit").
    // v72.45: the CARD rows carry the LIVE per-card balance (the effective
    // overlay, not the sheet as-of) + the stored credit limit + utilization —
    // the bot must read the actual position, not the export date's.
    var detAll = (ctx.base && ctx.base.details) || {};
    function detTxt(k) {
      var d = detAll[k];
      if (!d) return '';
      var ks = Object.keys(d);
      if (!ks.length) return '';
      return ' [' + ks.map(function (x) { return x + ' ' + (typeof d[x] === 'number' ? money(d[x]) : String(d[x])); }).join(', ') + ']';
    }
    function cardEff(name) {
      var c = null;
      (e.cards || []).forEach(function (x) { if (x.name === name) c = x; });
      return c;
    }
    var accs = ((ctx.base && ctx.base.accounts) || []).map(function (a) {
      if (a.kind === 'card') {
        var c = cardEff(a.name);
        var bal = c ? (Number(c.balance) || 0) : (Number(a.value) || 0);
        var lim = (c && c.limit) ? Number(c.limit) : (Number(a.limit) || 0);
        var util = lim > 0 ? Math.round((bal / lim) * 100) + '%' : '';
        return a.name + ' (card) ' + money(bal) + (lim > 0 ? ' [limit ' + money(lim) + (util ? ' · ' + util + ' of the limit used' : '') + ']' : '');
      }
      return a.name + ' (' + a.kind + ') ' + money(a.value || 0) + detTxt(a.kind + ':' + a.name);
    });
    // v75.13: the debit rows carry their LIVE balance (reconData — the base 'as of' value was weeks old) and the
    // Cash wallet row when entries were logged from Cash with no Cash account behind them
    try {
      var rdS = F.reconData ? F.reconData() : null;
      if (rdS && rdS.debits) {
        var liveBy = {}; rdS.debits.forEach(function (x) { liveBy[x.name] = x.live; });
        accs = accs.map(function (row) { var nm = row.split(' (')[0]; return (liveBy[nm] != null && row.indexOf('(card)') < 0) ? nm + ' (debit) ' + money(liveBy[nm]) : row; });
        rdS.debits.forEach(function (x) { if (x.isCash && !x.real && Math.abs(x.live) > 0.004) accs.push('Cash wallet (no account set up) ' + money(x.live)); });
      }
    } catch (eR) {}
    if (accs.length) L.push('- accounts (live): ' + accs.slice(0, 9).join('; '));
    // v72.45: the salary cycle (the 15th) — expected / already in + the cycle
    // spend, so the bot can answer "did my salary come in?" and "how's this
    // cycle?" from the same numbers the Home card shows.
    if (F && typeof F.cycleData === 'function') {
      try {
        var cyc = F.cycleData();
        if (cyc && cyc.expected > 0) {
          L.push('- salary ' + money(cyc.expected) + ' on the ' + ordinal(cyc.sday) + ': ' +
            (cyc.received ? 'IN on ' + cyc.received.date + ' (' + money(cyc.received.amount) + ')' : 'not in yet') +
            ' — cycle ' + cyc.start + ' to ' + cyc.end + ': spent ' + money(cyc.spent) + ' (' + Math.round((cyc.spent / cyc.expected) * 100) + '% of the salary) in ' + cyc.elapsed + ' of ' + cyc.days + ' days' +
            ((cyc.prev && cyc.prev.spent > 0) ? '; last cycle spent ' + money(cyc.prev.spent) + ', kept ' + money(cyc.prev.net) : ''));
        }
      } catch (cyErr) {}
    }
    var anyBud = sn.budgets.some(function (n) { return (Number(((ctx.base && ctx.base.budgets) || {})[n]) || 0) > 0; }); // v75.13
    if (sn.budgets.length && !anyBud) L.push('- categories (no budget amounts set): ' + sn.budgets.slice(0, 10).join(', '));
    else if (sn.budgets.length) L.push('- budgets: ' + sn.budgets.slice(0, 6).map(function (n) {
      return n + ' ' + money(((ctx.base && ctx.base.budgets) || {})[n] || 0) + detTxt('budget:' + n);
    }).join('; '));
    var debts = (e.obligations && e.obligations.debts) || [];
    for (var i = 0; i < Math.min(4, debts.length); i++) {
      var d = debts[i];
      L.push('- ' + d.name + ': this month ' + money(d.this_month || 0) + (d.balance != null ? ', left ' + money(d.balance) : ''));
    }
    var oo = (e.obligations && e.obligations.one_offs) || [];
    for (var j = 0; j < Math.min(3, oo.length); j++) L.push('- one-off ' + oo[j].name + ' in ' + (oo[j].month || '') + ': ' + money(oo[j].amount || 0));
    var sk = e.sinking || [];
    for (var k = 0; k < Math.min(3, sk.length); k++) L.push('- goal ' + sk[k].name + ': ' + money(sk[k].funded || 0) + ' of ' + money(sk[k].goal || 0));
    var spend = {}, total = 0;
    for (var x = 0; x < (ctx.txns || []).length; x++) {
      var tn = ctx.txns[x];
      if (e.month && String(tn.date || '').slice(0, 7) !== e.month) continue;
      var c = tn.category || 'Unsorted';
      // v72.44: the same spend rule as the money-log 's' line (v72.10) — a card
      // payment is not spend (the charge already counted), a cash inflow nets
      // it back down; the note used to quote the raw sum (prepays as spend)
      var amt = (F && typeof F.spendOf === 'function') ? F.spendOf(tn) : (Number(tn.amount) || 0);
      if (!amt) continue; // v72.47: a prepay contributes zero — no phantom "Unsorted 0.00" line
      spend[c] = (spend[c] || 0) + amt;
      total += amt;
    }
    var top = [];
    Object.keys(spend).forEach(function (c2) { top.push([c2, spend[c2]]); });
    top.sort(function (a, b) { return b[1] - a[1]; });
    if (top.length) L.push('- logged this month ' + money(total) + ': ' + top.slice(0, 4).map(function (z) { return z[0] + ' ' + money(z[1]); }).join(', '));
    // v68 item 12: the top deterministic findings (app.js coachRows) ride in
    // the shared snapshot — the coach phrases findings instead of raw numbers.
    // The fp already hashes the full text, so a new finding re-calls the coach.
    if (F && typeof F.coachFindings === 'function') {
      var fnds = F.coachFindings();
      for (var f = 0; f < fnds.length; f++) L.push('- finding: ' + fnds[f]);
    }
    var text = L.join('\n');
    return { text: text, fp: (ctx.at || '') + '|' + text };
  }
  function aiContextText(t, ctx, hist) {
    var L = [];
    // v55: the shared snapshot above, not a second hand-built numbers list
    // v56: cap the snapshot — system + numbers + history must stay under the
    // Worker's prompt cap even with details on every row
    var snapTxt = coachSnapshot(ctx).text || 'My numbers on this phone: nothing stored yet.';
    if (snapTxt.length > 1300) snapTxt = snapTxt.slice(0, 1297) + '…';
    L.push(snapTxt);
    L.push('');
    // the last few turns, so "and next month?" knows what we just talked about
    var hLines = (hist || []).map(function (h) { return (h.who === 'user' ? 'You: ' : 'Coach: ') + h.txt; });
    if (hLines.length) {
      L.push('Recent conversation (short, for context):');
      L.push(hLines.join('\n'));
      // v59/v61: the model must read the current message against the last turn —
      // e.g. the answer to its missing-detail question, not a fresh topic
      L.push("The 'Question:' below is the user's immediate reply to the last 'Coach:' line above.");
      L.push('');
    }
    // v55: an open (unconfirmed) draft — the user's next words are a reply to it
    if (openDraft && openDraft.lines && openDraft.lines.length) {
      L.push('An UNCONFIRMED draft of base-data changes is on screen:');
      for (var od = 0; od < openDraft.lines.length; od++) L.push('- ' + openDraft.lines[od]);
      if (openDraft.say) L.push('You said: ' + openDraft.say);
      L.push('');
    }
    L.push('Question: ' + t);
    return L.join('\n');
  }
  // v46: the remote coach can also DRAFT a number change as strict JSON when the
  // user asks to add/change something. The app validates the JSON against the
  // story-mode shapes and the existing confirm/undo flow — the model itself
  // still writes nothing.
  // v61: no "shall I record that?" / "yes" round-trip — a clear change is
  // drafted immediately; the user confirms by tapping the Confirm button on
  // the draft card. A missing detail is asked for in text; the next short
  // message completes that same request.
  var AI_REMOTE_SYSTEM = 'You are Coach Fin, the personal money coach of the Fin.AI app. Never state an interest rate, fee or APR unless a row in the numbers lists one (a % after a card limit is how much of the limit is used). Answer directly, normally in under 50 words. Use only the provided numbers. Lead with the answer and useful numbers. Use simple Markdown: paragraphs, bold, bullets, numbered lists, headings and inline code only; no raw HTML or links. Keep every item in any requested list. Use at most one emoji and only where it genuinely fits (a JSON draft reply carries none). Never invent numbers. ' +
    'The numbers list is current as of now: it supersedes anything said in earlier turns of this conversation — never repeat a number the numbers list has already updated (a card balance, a utilization, anything). ' +
    'Personality (v72.3): light and funny - dry wit, at most one short quip per reply, like a friendly coach who gently teases about the pizza budget. The humor never overrides accuracy: the numbers, the ask-for-missing-detail flow, and the draft JSON below always win, and a JSON draft reply carries no quip at all. ' +
    'When the user tells you a change to their money (a new or updated number, or a story of several changes): if every detail you need is present (amount, month, which account), reply with ONLY the JSON draft of that change - it becomes a draft card with a Confirm button that the user presses, so do not ask "shall I record that?" and never wait for a yes. changes holds ONLY that change (a story means its lines, a single update means one line): never pad it with current balances, limits, or details of other accounts from the numbers list, they are already on the phone, and a card credit-limit update is a single field change (entity card, key credit_limit) on that card, not an account change. If a needed detail (which account, amount, month) is missing, reply {"say":"ask for the missing detail"} with no changes; the user\'s next short message (an amount, an account name, a corrected number) completes that same request - never drop it or start a different topic unless the user explicitly names one. ' +
    'If an UNCONFIRMED draft of changes is provided as context, the user\'s message is a reply to that draft: if they correct it, reply with the corrected JSON draft; if they confirm it (yes / record it), reply with the same JSON draft; if they switch topics, answer the new topic. ' +
    'A draft is a JSON object and nothing else: {"say":"one short line presenting the draft (never past tense - the user still has to confirm)","changes":[...]} where each change is exactly one of: {"type":"account","name":"N","kind":"debit|card|debt|loan","value":123,"limit":123} | {"type":"salary_base","amount":123} | {"type":"salary","month":"YYYY-MM","amount":123} | {"type":"budget","name":"N","amount":123} | {"type":"budget_override","month":"YYYY-MM","name":"N","amount":123} | {"type":"debt_payment","name":"N","month":"YYYY-MM","amount":123} | {"type":"one_off","name":"N","month":"YYYY-MM","amount":123} | {"type":"recurring","name":"N","amount":123} | {"type":"field","entity":"debit|card|debt|loan|budget","name":"N","key":"short_snake_key","value":123}. Use only names from the numbers list or a new name the user stated. Numbers in [brackets] on a row are custom details the user recorded (credit limit, due day, anything). When the user wants to record any other fact about an account or budget — a credit limit, APR, due day, penalty, anything — record it as a field change with a short snake_case key; value null removes a recorded detail; ask for the value if the user did not state it. If a needed detail (which account, amount, month) is missing, reply {"say":"ask for the missing detail"} with no changes. If the user is not asking to change anything, reply with concise Markdown text only, never JSON.' +
    ' The total prepay is across ALL cards: when the user asks about the prepay for ONE card, quote that card\'s amount from the per-card breakdown in the numbers list, never the total.';
  function aiPrompt(t, ctx, remote, hist) {
    return [
      { role: 'system', content: AI_REMOTE_SYSTEM },
      { role: 'user', content: aiContextText(t, ctx, hist) }
    ];
  }

  // v47: guided first-time setup. With an empty base the normal number intents
  // can't answer, so (when the online coach is available) we route to a setup
  // prompt: the coach walks the user through a generic checklist and drafts the
  // numbers as strict JSON — the same confirm/undo flow as a story. Setup
  // needs a remote path (Worker or bring-your-own).
  var AI_SETUP_SYSTEM = 'You are Finance, a personal money coach helping a user set up their numbers for the first time. Their phone has NO numbers stored yet. Be warm and brief (under 35 words), no markdown, no emojis. Ask for 1-2 things at a time, in this order: (1) debit accounts, (2) cards (name, balance and limit), (3) monthly salary, (4) debts / monthly payments, (5) monthly budgets, (6) goals / sinking funds, (7) one-offs this month. Use ONLY the exact names and amounts the user gives — never invent or assume a number. When the user has given you specific numbers, reply with ONLY a JSON object and nothing else: {"say":"one short line","changes":[...]} where each change is exactly one of: {"type":"account","name":"N","kind":"debit|card","value":123,"limit":123} (limit only for cards) | {"type":"salary_base","amount":123} | {"type":"salary","month":"YYYY-MM","amount":123} | {"type":"budget","name":"N","amount":123} | {"type":"debt_payment","name":"N","month":"YYYY-MM","amount":123} | {"type":"one_off","name":"N","month":"YYYY-MM","amount":123} | {"type":"recurring","name":"N","amount":123}. If the user has not given a specific number yet, reply plain text asking for the next thing — never JSON.';
  function setupPrompt(t, ctx, hist) {
    var L = [];
    L.push('Setup mode: the user is building their numbers from scratch on this phone. Nothing is stored yet.');
    L.push('Suggested order: cash accounts → cards (balance + limit) → monthly salary → debts / monthly payments → budgets → goals → one-offs this month.');
    L.push('Ask 1-2 things at a time. Use only the user\'s own names and amounts; never invent a number.');
    var hLines = (hist || []).map(function (h) { return (h.who === 'user' ? 'You: ' : 'Coach: ') + h.txt; });
    if (hLines.length) {
      L.push('Recent conversation (short, for context):');
      L.push(hLines.join('\n'));
      L.push("The 'Question:' below is the user's immediate reply to the last 'Coach:' line above.");
      L.push('');
    }
    L.push('Question: ' + t);
    return [{ role: 'system', content: AI_SETUP_SYSTEM }, { role: 'user', content: L.join('\n') }];
  }
  function aiSetup(t, ctx) {
    var FAI = typeof window !== 'undefined' ? window.FinAI : null;
    if (!FAI) return null;
    if (!FAI.remoteAvailable()) return null;
    var mem = recentHist.slice(); // v72.5: adaptive trim (same as aiCoach)
    var pr = setupPrompt(t, ctx, mem);
    while (JSON.stringify(pr).length > 3800 && mem.length > 1) {
      mem = mem.slice(1);
      pr = setupPrompt(t, ctx, mem);
    }
    if (JSON.stringify(pr).length > 3800) pr = setupPrompt(t, ctx, []);
    return { llm: true, prompt: pr };
  }
  // v46: the coach's short memory, tag-stripped and capped, so the prompt stays
  // under the Worker's input cap even on a busy phone.
  // v72.5: 5-minute conversation memory — a session is the run of rows since
  // the last gap of 5+ minutes of silence (rows carry `at`), capped at 24
  // messages × 160 chars. Older sessions stay in the visible thread (IDB);
  // they just don't go into the prompt.
  var COACH_MEM_GAP_MS = 5 * 60 * 1000;
  var COACH_MEM_MAX = 24;
  function coachHist(rows, skipId) {
    var out = [];
    var rs = (rows || []).slice().sort(function (a, b) { return a.at < b.at ? -1 : 1; });
    var cut = 0;
    for (var i = rs.length - 1; i > 0; i--) {
      if (new Date(rs[i].at) - new Date(rs[i - 1].at) >= COACH_MEM_GAP_MS) { cut = i; break; }
      cut = 0;
    }
    for (var j = rs.length - 1; j >= cut && out.length < COACH_MEM_MAX; j--) {
      var m = rs[j];
      if (!m || m.id === skipId) continue;
      var txt = m.who === 'user' ? String(m.text || '') : String(m.html || '').replace(/<[^>]+>/g, ' ');
      txt = txt.replace(/\s+/g, ' ').trim();
      if (!txt) continue;
      out.unshift({ who: m.who, txt: txt.slice(0, 160) });
    }
    return out;
  }
  // v46: parse + validate a remote reply that should be a change draft.
  // Returns null for plain-text answers (or broken JSON), so a bad model reply
  // degrades to a normal text answer instead of a broken card.
  var COACH_KINDS = { debit: 1, cash: 1, card: 1, debt: 1, loan: 1 }; // v65: legacy 'cash' still parses (normalized below)
  // v56: what a draft row shows — money by default; raw text for a custom
  // detail, "(remove)" for a detail deletion, and the limit alongside the
  // balance when a card change carries both.
  // v75.20 (the chat mockup): a draft says what it changes, as a question
  function storySubject(l) {
    var parts = String(l.label || '').split(' · ');
    if (parts.length < 2) return String(l.label || 'it');
    var kind = parts[0], rest = parts.slice(1).join(' · ');
    if (kind === 'Account') return rest.replace(/ \((?:card|debit|debt|loan)\)$/, '');
    return rest + ' ' + kind.toLowerCase();
  }
  function storyOldVal(l, ctx) {
    var c = l.change || {}, nm = String(c.name || '').toLowerCase();
    try {
      if (c.type === 'account') {
        var cd = ((ctx && ctx.eff && ctx.eff.cards) || []).filter(function (x) { return String(x.name).toLowerCase() === nm; })[0];
        if (cd) return Number(cd.balance) || 0;
        var rdx = F.reconData ? F.reconData() : null, live = null;
        ((rdx && rdx.debits) || []).forEach(function (x) { if (String(x.name).toLowerCase() === nm) live = x.live; });
        return live;
      }
      if (c.type === 'budget') {
        var bg = (ctx && ctx.base && ctx.base.budgets) || {};
        for (var k in bg) if (bg.hasOwnProperty(k) && k.toLowerCase() === nm) return Number(bg[k]) || 0;
      }
      if (c.type === 'salary_base' && ctx && ctx.base) return Number(ctx.base.salary) || 0;
    } catch (e) {}
    return null;
  }
  function draftHtml(lines, ctx, extra) {
    var note = '<span class="note">Nothing changes until you confirm.</span>';
    if (lines.length === 1) {
      var l = lines[0], val = storyRowVal(l), old = storyOldVal(l, ctx);
      var body = (old != null && l.change && l.change.type !== 'field' && l.change.limit == null)
        ? kv('Now', money(old) + ' → ' + esc(val))
        : kv(esc(l.label), esc(val));
      return block('Update ' + storySubject(l) + ' to ' + val + '?', body + (extra || '') + line(note), null);
    }
    var rows = lines.map(function (x, i) {
      return '<div class="ins-line"><b>' + (i + 1) + '.</b> ' + esc(x.label) + ' — ' + esc(storyRowVal(x)) + '</div>';
    }).join('');
    return block('Confirm ' + lines.length + ' changes?', rows + (extra || '') + line('<span class="note">Tap ✕ to drop a line. Nothing changes until you confirm.</span>'), null);
  }
  function draftActions(lines) {
    var a = [];
    if (lines.length > 1) lines.forEach(function (l, i) { a.push({ label: '✕ ' + l.label, act: 'story_drop_line', payload: { i: i } }); });
    a.push({ label: lines.length > 1 ? 'Confirm ' + lines.length + ' changes' : 'Confirm', act: 'confirm_story', payload: { lines: lines } });
    a.push({ label: 'Discard', act: 'discard_story' });
    return a;
  }
  function storyRowVal(l) {
    var c = l.change;
    var v = c.amount != null ? c.amount : c.value;
    if (c.type === 'field') return c.value == null ? '(remove)' : String(c.value);
    if (c.type === 'account' && c.limit != null && c.limit !== c.value) return money(v) + ' · limit ' + money(c.limit);
    return money(v);
  }
  function coachChangeLabel(ch) {
    if (ch.type === 'account') return 'Account · ' + ch.name + (ch.kind && ch.kind !== 'debit' ? ' (' + ch.kind + ')' : ''); // v65
    if (ch.type === 'field') return 'Detail · ' + ch.name + ' — ' + ch.key;
    if (ch.type === 'salary_base') return 'Base salary';
    if (ch.type === 'salary') return 'Salary · ' + (ch.month || '');
    if (ch.type === 'budget' || ch.type === 'budget_override') return 'Budget · ' + ch.name + (ch.month ? ' · ' + ch.month : '');
    if (ch.type === 'debt_payment') return 'Debt payment · ' + ch.name + ' · ' + (ch.month || '');
    if (ch.type === 'one_off') return 'One-off · ' + ch.name + ' · ' + (ch.month || '');
    if (ch.type === 'recurring') return 'Recurring · ' + ch.name + ' · 6 months';
    return ch.type;
  }
  // Sanitize one model-emitted change into the exact shape applyBaseChange
  // validates (mirrors the story-mode rules: same types, same required fields).
  function coachSanitizeChange(c, ctx) {
    if (!c || typeof c !== 'object' || typeof c.type !== 'string') return null;
    function num(x) { var n = Number(x); return isFinite(n) && Math.abs(n) <= 1e9 ? n : null; }
    function mon(x) { return /^\d{4}-\d{2}$/.test(String(x || '')) ? String(x) : null; }
    function nm(x) { var s = String(x || '').trim().slice(0, 40); return s || null; }
    switch (c.type) {
      case 'account': {
        var name = nm(c.name), kind = COACH_KINDS[c.kind] ? c.kind : 'debit', value = num(c.value);
        if (kind === 'cash') kind = 'debit'; // v65: legacy 'cash' -> 'debit'
        if (!name || value == null || value < 0) return null;
        var limit = (kind === 'card') ? num(c.limit) : null;
        return (limit != null && limit > 0)
          ? { type: 'account', name: name, kind: kind, value: value, limit: limit }
          : { type: 'account', name: name, kind: kind, value: value };
      }
      case 'salary_base': {
        var a0 = num(c.amount);
        return a0 != null && a0 >= 0 ? { type: 'salary_base', amount: a0 } : null;
      }
      case 'salary': {
        var m1 = mon(c.month), a1 = num(c.amount);
        return m1 && a1 != null && a1 >= 0 ? { type: 'salary', month: m1, amount: a1 } : null;
      }
      case 'budget': {
        var n2 = nm(c.name), a2 = num(c.amount);
        return n2 && a2 != null && a2 >= 0 ? { type: 'budget', name: n2, amount: a2 } : null;
      }
      case 'budget_override': {
        var m2 = mon(c.month), n3 = nm(c.name), a3 = num(c.amount);
        return m2 && n3 && a3 != null && a3 >= 0 ? { type: 'budget_override', month: m2, name: n3, amount: a3 } : null;
      }
      case 'debt_payment': {
        var m3 = mon(c.month), n4 = nm(c.name), a4 = num(c.amount);
        return m3 && n4 && a4 != null && a4 >= 0 ? { type: 'debt_payment', month: m3, name: n4, amount: a4 } : null;
      }
      case 'one_off': {
        var m4 = mon(c.month), n5 = nm(c.name), a5 = num(c.amount);
        return m4 && n5 && a5 != null && a5 >= 0 ? { type: 'one_off', month: m4, name: n5, amount: a5 } : null;
      }
      case 'recurring': {
        var n6 = nm(c.name), a6 = num(c.amount);
        if (!n6 || a6 == null || a6 <= 0) return null;
        var months = [];
        for (var k = 0; k < 6; k++) months.push(addMonthsKey(k));
        return { type: 'recurring', name: n6, amount: a6, months: months };
      }
      case 'field': {
        // v56: grow the data table — a custom detail on an existing row.
        // The coach picks the key; the app keeps it to a safe shape.
        // v65: fEnt is the entity STRING (the old map-of-1s made the found-
        // check below impossible); 'cash' renamed 'debit', legacy normalized.
        var fEnt = ['cash', 'debit', 'card', 'debt', 'loan', 'budget'].indexOf(c.entity) >= 0 ? c.entity : null;
        var fName = nm(c.name);
        if (!fEnt || !fName) return null;
        if (fEnt === 'cash') fEnt = 'debit';
        var fKey = String(c.key || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
        if (!fKey) return null;
        var fResv = ['name', 'kind', 'value', 'limit', 'note', 'amount', 'monthly', 'balance', 'goal', 'funded', 'deadline', 'month', 'id'];
        if (fResv.indexOf(fKey) >= 0) return null;
        var fBase = (ctx && ctx.base) || {};
        var fFound = fEnt === 'budget'
          ? Object.prototype.hasOwnProperty.call(fBase.budgets || {}, fName)
          : (fBase.accounts || []).some(function (a) { return a.name === fName && a.kind === fEnt; });
        if (!fFound) return null;
        var fBag = ((fBase.details || {})[fEnt + ':' + fName]) || {};
        if (c.value === null) {
          return Object.prototype.hasOwnProperty.call(fBag, fKey)
            ? { type: 'field', entity: fEnt, name: fName, key: fKey, value: null }
            : null;
        }
        var fvS = String(c.value).trim();
        if (!fvS) return null;
        var fvN = /^-?[\d,]+(\.\d+)?$/.test(fvS) ? num(fvS.replace(/,/g, '')) : null;
        var fVal = fvN != null ? fvN : fvS.slice(0, 80);
        if (!Object.prototype.hasOwnProperty.call(fBag, fKey) && Object.keys(fBag).length >= 10) return null;
        return { type: 'field', entity: fEnt, name: fName, key: fKey, value: fVal };
      }
      default:
        return null;
    }
  }
  function parseCoachDraft(txt, ctx) {
    var s = String(txt || '').replace(/^\s+|\s+$/g, '');
    if (!s || s.charCodeAt(0) !== 123) return null; // 123 = opening brace
    var d = null;
    try { d = JSON.parse(s); } catch (e) { return null; }
    if (!d || typeof d !== 'object') return null;
    var say = typeof d.say === 'string' ? d.say.slice(0, 300) : '';
    var raw = Array.isArray(d.changes) ? d.changes : [];
    var changes = [];
    for (var i = 0; i < raw.length && changes.length < 4; i++) {
      var ch = coachSanitizeChange(raw[i], ctx);
      if (ch) changes.push(ch);
    }
    if (!say && !changes.length) return null;
    return { say: say, changes: changes };
  }
  // v47: plain answer — no "Coach"/source line in the reply (the availability LED
  // in the main header now carries that), and the per-message as-of note is gone.
  // Model prose is untrusted. Render a deliberately small Markdown subset
  // by escaping every text token BEFORE adding our own fixed markup. Links,
  // images, raw HTML, and code fences remain inert text. Use history-safe
  // div/span/b/br tags rather than changing the import sanitizer allowlist.
  function chatMarkdownInline(raw) {
    return String(raw || '').split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__)/g).map(function (token, i) {
      if (!(i % 2)) return esc(token);
      if (token.charAt(0) === '`') return '<span class="c-md-code">' + esc(token.slice(1, -1)) + '</span>';
      return '<b>' + esc(token.slice(2, -2)) + '</b>';
    }).join('');
  }
  function chatMarkdownHtml(raw) {
    var out = [], paragraph = [], list = [], listKind = '', inFence = false;
    function flushParagraph() {
      if (paragraph.length) { out.push('<div class="c-md-paragraph">' + paragraph.map(chatMarkdownInline).join('<br>') + '</div>'); paragraph = []; }
    }
    function flushList() {
      if (list.length) { out.push('<div class="c-md-list">' + list.join('') + '</div>'); list = []; listKind = ''; }
    }
    String(raw || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (line) {
      var text = line.trim();
      if (/^\s*```/.test(line)) {
        flushParagraph(); flushList(); inFence = !inFence;
        out.push('<div class="c-md-paragraph">' + esc(line) + '</div>'); return;
      }
      if (inFence) {
        out.push('<div class="c-md-paragraph">' + esc(line) + '</div>'); return;
      }
      if (!text) { flushParagraph(); flushList(); return; }
      var heading = text.match(/^#{1,6}\s+(.+)/);
      if (heading) {
        flushParagraph(); flushList();
        out.push('<div class="c-md-heading"><b>' + chatMarkdownInline(heading[1]) + '</b></div>'); return;
      }
      var item = text.match(/^([-+*])\s+(.+)/) || text.match(/^(\d{1,3})[.)]\s+(.+)/);
      if (item) {
        flushParagraph();
        var kind = /^\d+$/.test(item[1]) ? 'number' : 'bullet';
        if (listKind && listKind !== kind) flushList();
        listKind = kind;
        list.push('<div class="c-md-item"><span class="c-md-marker">' + (kind === 'number' ? item[1] + '.' : '•') + '</span>' +
          '<span class="c-md-itemtext">' + chatMarkdownInline(item[2]) + '</span></div>');
        return;
      }
      flushList(); paragraph.push(text);
    });
    flushParagraph(); flushList();
    return out.join('');
  }
  function aiAnswerHtml(txt, ctx, err, src, plainText) {
    if (txt && src === 'remote' && !plainText) return '<div class="c-block"><div class="c-md ins-line">' + chatMarkdownHtml(txt) + '</div></div>';
    var inner = txt
      ? esc(txt).replace(/\n/g, '<br>')
      : (err ? 'Couldn’t answer (' + esc(err) + ').' : 'No reply.') + ' Try <b>status</b>, <b>plans</b> or <b>help</b>.';
    return '<div class="c-block"><div class="ins-line">' + inner + '</div></div>';
  }

  // ---------- dispatch ----------
  function handleCore(raw, ctx, force) {
    var t = norm(raw);
    if (!t) { var fb0 = intentFallback(''); fb0.__path = 'fallback'; return fb0; }
    if (!ctx.eff) {
      // v47: a few intents work with no numbers yet (greet, help, plans) — those
      // run first. Anything else is setup: it goes to the online coach when one is
      // available, otherwise the "No numbers yet" card with the setup entry points.
      var emptySafe = [intentGreet, intentHelp, intentPlanRemove, intentPlanAdd, intentPlanList];
      for (var ei = 0; ei < emptySafe.length; ei++) {
        var er = emptySafe[ei](t, ctx);
        if (er) return er;
      }
      var setup = aiSetup(t, ctx);
      if (setup) return setup;
      var setupWanted = /set ?up|build (my )?(the )?numbers|start (from|over|setting)/.test(t);
      return {
        html: block(setupWanted ? 'Online coach needed' : 'No numbers yet',
          line(setupWanted
            ? 'I build your numbers with you using the online coach. Turn it on in Settings → Remote coach (a Worker URL or your own key), then ask me again.'
            : 'Tell me your accounts, salary, debts and budgets and I’ll set them up with you — or add them yourself.'),
          'Everything is stored on this phone — no sheet needed.', 'warn'),
        actions: [
          { label: 'Set up with the coach', act: 'start_setup' },
          { label: 'Open Settings', act: 'open_settings' }
        ]
      };
    }
    // v68 item 10: rules-first. The rule engine ALWAYS runs first — every
    // command and story it owns is answered locally, offline, instantly. The
    // online coach only sees what slips past the rules (the open-question
    // path below), and only while the repurposed toggle is on (default).
    // The rule engine stays the only writer either way.
    // v68 item 3: the parse is a function so a "which one?" kind answer can
    // re-parse the joined message through exactly the same path.
    function mkParse(t) {
      var dm = findDateSpan(t);
      var amtText = dm ? t.replace(dm.raw, ' ') : t;
      var am = findAmount(amtText);
      var fa = findAccounts(t, ctx);
      var whatW = extractWhat(amtText, am);
      // v68 item 1: the learned merchant→category map (app.js, from the logged
      // txns) is consulted after stored budget names and before Unsorted — and
      // only for categories that still exist in Your numbers.
      var learnedCat = (typeof window !== 'undefined' && window.FinApp && window.FinApp.merchantCatFor)
        ? window.FinApp.merchantCatFor(whatW, merchantLookupAlias(whatW, fa)) : null;
      if (learnedCat && !(ctx.base.budgets && Object.prototype.hasOwnProperty.call(ctx.base.budgets, learnedCat))) learnedCat = null;
      return {
        date: dm ? dm.iso : null,
        amt: am ? am.amt : null,
        cat: mentionedBudget(t, ctx) || learnedCat,
        catSource: mentionedBudget(t, ctx) ? 'budget' : (learnedCat ? 'learned' : ''),
        what: whatW,
        exactAcct: fa.exact,
        cardAcct: fa.exact && fa.exact.kind === 'card' ? fa.exact : (fa.words.filter(function (w) { return w.kind === 'card'; })[0] || null),
        cashAcct: fa.exact && fa.exact.kind === 'debit' ? fa.exact : (fa.words.filter(function (w) { return w.kind === 'debit'; })[0] || null), // v65
        fa: fa
      };
    }
    var p = mkParse(t);
    // v38: a pending "One number short" ask is completed by the very next bare
    // number, named amount, or bare month — re-parsed as question + answer
    // through the same validated story flow. Anything else closes the
    // question and routes normally.
    if (pendingAsk) {
      var namedOk = RX_ANS_NAMED.test(t) && pendingAsk.ent && nameScore(pendingAsk.ent, t.split(' ')) >= 1;
      var kindOk = pendingAsk.kind === 'kind' && RX_KIND_ANS.test(t); // v68 item 3: a bare kind word
      var ansOk = pendingAsk.kind === 'month'
        ? RX_ANS_MONTH.test(t)
        : (pendingAsk.kind === 'kind' ? kindOk : (RX_ANS_AMT.test(t) || namedOk));
      if (ansOk) {
        var joined = pendingAsk.t + ' ' + t;
        var wasKind = pendingAsk.kind === 'kind';
        pendingAsk = null;
        if (wasKind) {
          // v68 item 3: the kind answer completes the original message —
          // re-parse the joined text and let it route through the rules below.
          t = joined;
          p = mkParse(t);
        } else {
          var rj = intentStory(joined, ctx, p);
          if (rj && rj.storyLines && rj.storyLines.length) return rj; // completed draft
          if (rj && rj.storyAsk) return rj; // still short — new ask, pendingAsk re-set
          return {
            html: block('Didn’t connect that',
              line('Try one full sentence — e.g. <b>“my salary in october is 24k”</b>. The question is closed.'),
              null, 'warn'),
            actions: []
          };
        }
      } else {
        pendingAsk = null;
      }
    }
    // v68 item 3: "maya" is several different kinds and the message doesn't
    // say which — ask. The bare kind answer ("card", "cash") completes it.
    // v75.19: the message already says which kind ('charge 8k on maya' = the card) - no need to ask
    if (p.fa && p.fa.ambiguous) {
      var kh = /\b(charge|charged|swipe|swiped|card|cc|credit|prepay|limit|util\w*)\b/.test(t) ? 'card'
        : (/\b(cash|debit|wallet|withdraw\w*|atm|savings)\b/.test(t) ? 'debit' : '');
      var pick = kh ? p.fa.ambiguous.cands.filter(function (c) { return (c.kind === 'card') === (kh === 'card'); }) : [];
      if (pick.length === 1) {
        var pc = pick[0];
        p.exactAcct = pc;
        if (pc.kind === 'card') p.cardAcct = pc; else p.cashAcct = pc;
        p.fa.ambiguous = null;
      }
    }
    if (p.fa && p.fa.ambiguous) {
      var amb = p.fa.ambiguous;
      var opts = amb.cands.map(function (c) {
        return (c.kind === 'card' ? 'the card' : 'the cash') + ' — ' + c.name;
      }).join(' or ');
      pendingAsk = { t: t, kind: 'kind', ent: null };
      return {
        html: block('Which ' + amb.word + '?',
          line(esc(opts)) + line('<span class="note">answer with the kind — e.g. “card” or “cash”</span>'),
          'Nothing is written yet — just tell me which one.', 'good') + freshness(ctx),
        actions: []
      };
    }
    var order = [intentHelp, intentGreet, intentUndoLast, intentPayPlan, intentPlanRemove, intentPlanAdd, intentPlanEdit, intentDue, intentPlanList,
      intentUrgent, intentTransfer, intentOwedAdd, intentMoneyIn, intentLog, intentAfford, intentDeficit, intentSalaryWhatIf, intentPayday, intentTrack, intentOwed,
      intentTopSpend, intentCompare, intentBalance, intentSpend, intentStory,
      intentDebt, intentOneOff, intentSinking, intentFuture, intentStatus];
    if (force) { // v75.16: the router's pick; v75.18: only that one - no falling through to a rule that writes something else
      var fr = force(t, ctx, p);
      if (fr) fr.__path = 'rule:' + (force.name || 'intent');
      return fr;
    }
    for (var i = 0; i < order.length; i++) {
      var r = order[i](t, ctx, p);
      if (r) { r.__path = 'rule:' + (order[i].name || 'intent'); return r; } // v68 item 11: shadow tag
    }
    // v49 + v68 item 10: nothing the rules own matched — an open question.
    // The repurposed toggle ("let the coach answer questions the rules don't
    // own", default ON) gates this path: on → the online coach (when
    // available); off, or coach unavailable → the plain fallback card.
    var FAI0 = typeof window !== 'undefined' ? window.FinAI : null;
    var aiRes = (FAI0 && FAI0.forceOnline()) ? aiCoach(t, ctx) : null;
    if (aiRes) { aiRes.__path = 'llm'; return aiRes; } // v68 item 11: shadow tag
    var fbR = intentFallback(t);
    fbR.__path = 'fallback';
    return fbR;
  }
  // v68 item 11: shadow mode — every message logs its answering path
  // (rule intent / llm / fallback) + what was drafted; the rule engine's own
  // flows (asks, offers, pending loops) tag as rule:flow. Fire-and-forget;
  // logging can never break the answer.
  function handle(raw, ctx) {
    if (/^(?:debt plan|debt payoff|repayment plan|compare payoff|how (?:do|can) i pay off my debts|which debt (?:do|should) i pay first)[?! .]*$/i.test(String(raw).trim())) {
      return { html: block('Debt payoff', line('Review balances and enter your APRs and minimums. This calculator stays on this device.')), __path: 'rule:payoff' };
    }
    if (planRequest(raw) || /^(?:show (?:my )?(?:planning )?options|compare (?:my )?options|plan my (?:cash flow|next two cycles)|which (?:bills|debts|payments|plans) (?:can i move|can be moved)|how (?:can|do) i cover (?:my |the |this )?(?:shortfall|gap))[?.!]*$/i.test(String(raw).trim())) {
      return { html: planningHtml(), __path: 'rule:planning' };
    }
    var r = handleCore(raw, ctx);
    try {
      if (r) {
        var a = '';
        if (r.actions && r.actions.length) a = r.actions.map(function (x) { return x.label; }).slice(0, 3).join('; ');
        else if (r.html) a = String(r.html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (F.shadowLog) F.shadowLog({ at: Date.now(), t: String(raw || ''), path: r.__path || 'rule:flow', a: a });
      }
    } catch (e) {}
    return r;
  }

  // ---------- v75.16: the meaning router ----------
  // A question (anything that is not a sure command) goes to the online coach
  // first. It only CHOOSES: one of the answers below + the question rewritten
  // plainly. The app then runs that answer here, with Home's numbers - the model
  // never writes a number into the answer, and a rewrite carrying a number the
  // user did not say is thrown away. Offline / coach off / any failure = the
  // rules' own answer, as before.
  var ROUTE_TOOLS = {
    status: intentStatus, afford: intentAfford, deficit: intentDeficit, salary_whatif: intentSalaryWhatIf,
    due: intentDue, plans: intentPlanList, payday: intentPayday, track: intentTrack, owed: intentOwed,
    top_spend: intentTopSpend, compare: intentCompare, balance: intentBalance, spend: intentSpend,
    debt: intentDebt, one_off: intentOneOff, sinking: intentSinking, future: intentFuture, urgent: intentUrgent,
    log: intentLog, plan_add: intentPlanAdd, plan_remove: intentPlanRemove, pay_plan: intentPayPlan,
    undo: intentUndoLast, help: intentHelp, story: intentStory, money_in: intentMoneyIn,
    plan_edit: intentPlanEdit, transfer: intentTransfer, owed_add: intentOwedAdd
  };
  // the commands the rules read for sure - these never wait for the router
  var ROUTE_SURE = /^rule:(intentHelp|intentGreet|intentUndoLast|intentPayPlan|intentPlanRemove|intentPlanAdd|intentLog)$/; // a balance / salary story is read by the router too ('kaya ko ba 15k' is not Maya)
  var ROUTE_SYSTEM = 'You route messages for Coach Fin, a personal money app. Pick the ONE tool that answers the message and rewrite the message as a short plain-English request that tool understands. Reply with ONLY a JSON object, nothing else: {"tool":"<name>","q":"<rewritten request>"}; if the message asks two different things, add "also":{"tool":"<name>","q":"<the second request>"}. ' +
    'Rules: keep every amount, name, account and date exactly as the user gave them; use the recent conversation only to fill in what a follow-up leaves out ("what about next month?"); never add a number the user did not give; translate Tagalog / Taglish to English; when no tool fits, or the user wants advice, an explanation, an opinion or small talk, use "coach" with q = the message. ' +
    'Tools (name - what it answers - example q): ' +
    'status - free cash, left to spend, how much per day, why free cash is low - "how much is free" / "why is free cash low"; ' +
    'afford - can I afford / buy / save an amount, this cycle or next - "can i afford 15000 next cycle"; ' +
    'deficit - can I charge an amount on a card - "can i charge 2500 on maya cc"; ' +
    'salary_whatif - what if the salary is late or does not come - "what if my salary doesnt come"; ' +
    'due - bills and plans due today / tomorrow / this week / this cycle - "whats due this week"; ' +
    'plans - list my plans, bills, subscriptions - "show my plans"; ' +
    'payday - when the next salary is - "when is payday"; ' +
    'track - am I on track, daily budget, left for today - "am i on track"; ' +
    'owed - who owes me, who I owe - "who owes me"; ' +
    'top_spend - where most of my money went - "top spending this month"; ' +
    'compare - this month against last month - "this month vs last month"; ' +
    'balance - one account or card balance - "landbank balance"; ' +
    'spend - how much I spent, optionally on a category or day - "how much did i spend on food yesterday"; ' +
    'debt - my debts and installments - "my debts"; ' +
    'one_off - one-off expenses this month - "my one-offs this month"; ' +
    'sinking - savings goals - "my savings goals"; ' +
    'future - worst case, borrowing, emergency - "worst case"; ' +
    'urgent - an urgent unplanned expense - "urgent: car repair 8000 this week"; ' +
    'log - record an expense (money going out) - "lunch 180 maya cc" / "log 300 taxi"; ' +
    'money_in - record money received (a gift, refund, allowance, side income) - "received 500 from mom"; ' +
    'plan_add - add a recurring or dated plan - "add netflix 549 monthly on the 10th"; ' +
    'plan_remove - delete a plan for good - "remove netflix plan"; ' +
    'plan_edit - change a plan amount, skip one date, or move it - "change rent to 3500" / "skip gym this month" / "move rent to the 20th"; ' +
    'transfer - move money between my own accounts - "transfer 5000 from landbank to maya"; ' +
    'owed_add - someone owes me, or I owe someone, an amount - "i owe ana 300 for dinner" / "ben owes me 500"; ' +
    'pay_plan - pay a planned bill now - "pay rent"; ' +
    'undo - undo the last entry - "undo"; ' +
    'help - what can you do, how do I use the app or the chat, how to log something - "help"; ' +
    'story - the user states new numbers: a balance, salary, budget or bill amount - "maya cc balance is 900" / "my salary in october is 25000"; ' +
    'coach - anything else.';
  function routerPrompt(v, hist) {
    var L = [];
    var h = (hist || []).slice(-3).map(function (x) { return (x.who === 'user' ? 'User: ' : 'Coach: ') + String(x.txt || '').slice(0, 160); });
    if (h.length) { L.push('Recent conversation:'); L.push(h.join('\n')); L.push(''); }
    L.push('Message: ' + String(v || '').slice(0, 400));
    L.push('/no_think');
    return [{ role: 'system', content: ROUTE_SYSTEM }, { role: 'user', content: L.join('\n') }];
  }
  // every number the user (or the recent conversation) actually said, with 15k = 15000
  function routeNums(txt) {
    var out = {}, m, rx = /(\d[\d,]*(?:\.\d+)?)\s*(k\b|thousand)?/gi;
    var src = String(txt || '');
    while ((m = rx.exec(src))) {
      var n = parseFloat(m[1].replace(/,/g, ''));
      if (!isFinite(n)) continue;
      out[String(n)] = 1;
      if (m[2]) out[String(n * 1000)] = 1;
    }
    return out;
  }
  function parseRoute(txt, v, hist) {
    var s = String(txt || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, ' ');
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    var o = null;
    try { o = JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
    if (!o || typeof o.tool !== 'string') return null;
    var tool = o.tool.trim().toLowerCase();
    if (tool !== 'coach' && !ROUTE_TOOLS.hasOwnProperty(tool)) return null;
    var q = String(o.q == null ? '' : o.q).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (tool !== 'coach' && !q) return null;
    var said = routeNums(String(v || '') + ' ' + (hist || []).map(function (x) { return x.txt || ''; }).join(' '));
    var asked = routeNums(q);
    for (var k in asked) if (asked.hasOwnProperty(k) && !said[k]) return null; // a number the user never said
    var also = null; // v75.19: a second question in the same message
    if (o.also && typeof o.also.tool === 'string') {
      var t2 = o.also.tool.trim().toLowerCase(), q2 = String(o.also.q == null ? '' : o.also.q).replace(/\s+/g, ' ').trim().slice(0, 200);
      var ok2 = ROUTE_TOOLS.hasOwnProperty(t2) && !!q2, asked2 = routeNums(q2);
      for (var k2 in asked2) if (asked2.hasOwnProperty(k2) && !said[k2]) ok2 = false;
      if (ok2) also = { tool: t2, q: q2 };
    }
    return { tool: tool, q: q, also: also };
  }
  function routeWanted(res, ctx) {
    var FAI = typeof window !== 'undefined' ? window.FinAI : null;
    if (!FAI || !ctx || !ctx.eff || !FAI.remoteAvailable || !FAI.remoteAvailable() || !(FAI.forceOnline && FAI.forceOnline())) return false;
    if (!res) return true;
    if (!res.__path) return false; // a running flow (a "which one?" ask, a pending answer)
    return !ROUTE_SURE.test(res.__path);
  }
  // the router's reply -> the answer to show (null = keep the rules' own)
  function routeAnswer(v, ctx, txt) {
    var rt = parseRoute(txt, v, recentHist);
    if (!rt) return null;
    var r;
    if (rt.tool === 'coach') {
      r = aiCoach(String(v || ''), ctx);
      if (!r) return null;
    } else {
      pendingAsk = null; // the first read's question (if any) is not the one being answered
      r = handleCore(rt.tool === 'help' ? 'help' : rt.q, ctx, ROUTE_TOOLS[rt.tool]); // v75.19: the help pick always shows the help card
      if (!r) return null;
      if (r.html && !r.llm && norm(rt.q) !== norm(v)) r.html += '<div class="c-via">read as \u201c' + esc(rt.q) + '\u201d</div>';
      if (rt.also && r.html && !r.llm) { // v75.19: answer the second question too, under the first
        var r2b = handleCore(rt.also.q, ctx, ROUTE_TOOLS[rt.also.tool]);
        if (r2b && r2b.html && !r2b.llm && !(r2b.storyLines && r2b.storyLines.length)) {
          r.html += r2b.html + '<div class="c-via">read as \u201c' + esc(rt.also.q) + '\u201d</div>';
          if (r2b.actions && r2b.actions.length) r.actions = (r.actions || []).concat(r2b.actions);
        }
      }
    }
    r.__route = rt.tool;
    try {
      if (F.shadowLog) F.shadowLog({ at: Date.now(), t: String(v || ''), path: 'router:' + rt.tool, a: rt.q });
    } catch (e) {}
    return r;
  }

  // ---------- chat store + message UI ----------
  var inputEl = null, msgsEl = null;
  var CHIPS = ['How much is free?', 'My cc prepay', 'What’s coming up?', 'Urgent expense'];
  function capFirst(s) { var x = String(s || ''); return x ? x.charAt(0).toUpperCase() + x.slice(1) : x; }
  // v69: the standing four, DERIVED from the stored numbers — the real prepay
  // day and the biggest budget, so the chips change with the state even when
  // no coach alert is active. CHIPS stays as the no-data last resort.
  function standingChips(ca) {
    var day = (ca && ca.prepayDay) || 14;
    var cat = String((ca && ca.topCat) || 'food').split('/')[0].trim().toLowerCase();
    return ['How much is free?', 'My ' + ordinal(day) + ' prepay', 'What’s coming up?', 'log expense 500 ' + cat];
  }
  // v68 item 9: alert-driven chips — the active coach alerts pick the first
  // slots; with nothing active, the state-derived standing four stand in.
  // v75.20 (the chat mockup): the chips follow the situation - late dues, a late salary, money owed to you - then free cash
  function situationChips() {
    var out = [];
    try {
      var hn = heroNums(), pp = hn && hn.p, today = todayISO();
      var late = overduePlans(today).length;
      if (late) out.push({ t: 'What\u2019s due \u00b7 ' + late + ' late', say: 'what\u2019s due this week', warn: true });
      else if (pp && pp.planCount) out.push({ t: 'What\u2019s due', say: 'what\u2019s due this week' });
      var cd = F.cycleData ? F.cycleData() : null;
      if (cd && cd.pending && !cd.received && F.salaryRowChip) {
        var sd = Number(String(cd.start || '').slice(8, 10)) || 15; // the cycle starts on the salary day
        out.push({ t: 'Log salary', fn: function () { closeChat(); F.salaryRowChip([cd.expected || 0, todayISO(), sd, cd.month].join('|')); } });
      }
      var oh = F.owedHeroData ? F.owedHeroData() : null;
      if (oh && oh.owedIn > 0.004) out.push({ t: 'Who owes me?', say: 'who owes me?' });
      var ca = F.coachAlerts ? F.coachAlerts() : null;
      if (ca && ca.recurring) out.push('Add plan: ' + capFirst(ca.recurring.merchant) + ' ' + fmtNum(ca.recurring.amount) + (ca.recurring.repeat === 'weekly' ? ' weekly' : ' monthly'));
    } catch (e) {}
    out.push({ t: 'How much is free?', say: 'how much is free?' });
    return out.slice(0, 4);
  }
  function dynamicChips() {
    if (F && F.insightsData) { var sc = situationChips(); if (sc.length) return sc; } // v75.20
    var ca = (typeof window !== 'undefined' && window.FinApp && window.FinApp.coachAlerts) ? window.FinApp.coachAlerts() : null;
    if (!ca) return CHIPS;
    var stand = standingChips(ca);
    if (!(ca.alerts || []).length) return stand;
    var out = [];
    // v73.1: the chip says the cadence the detector read (weekly when the
    // day-gaps are ~7), not a hardcoded "monthly"
    if (ca.recurring) out.push('Add plan: ' + capFirst(ca.recurring.merchant) + ' ' + fmtNum(ca.recurring.amount) + (ca.recurring.repeat === 'weekly' ? ' weekly' : ' monthly'));
    if (ca.alerts.indexOf('prepay') >= 0) out.push(stand[1]);
    if (ca.alerts.indexOf('floor') >= 0 || ca.alerts.indexOf('dip') >= 0) out.push('When does cash dip?');
    stand.forEach(function (c) { if (out.indexOf(c) < 0 && out.length < 4) out.push(c); });
    return out.slice(0, 4);
  }

  function chatId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function loadChat() {
    return F.idbAll(F.STORE_CHAT).then(function (rows) {
      return (rows || []).sort(function (a, b) { return a.at < b.at ? -1 : 1; });
    });
  }
  function saveMsg(m) { return F.idbPut(F.STORE_CHAT, m); }
  function actionsHtml(m) {
    if (m.who !== 'bot' || !m.actions || !m.actions.length) return '';
    if (m.done) return doneRowHtml(m);
    var h = '<div class="a-row">';
    m.actions.forEach(function (a, i) { h += '<button type="button" class="c-act" data-ai="' + i + '">' + esc(a.label) + '</button>'; }); // escaped: labels can carry coach (LLM) text
    return h + '</div>';
  }
  function msgEl(m) {
    var d = document.createElement('div');
    d.className = 'msg ' + (m.who === 'user' ? 'user' : 'bot');
    d.setAttribute('data-cid', m.id);
    d.innerHTML = (m.who === 'user' ? '<div class="c-tx">' + esc(m.text) + '</div>' : chatMoneyHtml(m.html)) + actionsHtml(m);
    return d;
  }
  function scrollBottom() { if (msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight; }
  function bindActions(el, m) {
    var ub = el.querySelector('[data-undo]'); // v75.20: Undo on a logged card
    if (ub) ub.onclick = function () {
      if (!m.undoId || !F.deleteTxn) return;
      ub.disabled = true;
      F.deleteTxn(m.undoId).then(function () {
        m.undone = true; saveMsg(m);
        var a2 = el.querySelector('.a-row'); if (a2) a2.outerHTML = doneRowHtml(m);
      });
    };
    var btns = el.querySelectorAll('[data-ai]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].onclick = (function (idx) {
        return function () { runAction(m, m.actions[idx]); };
      })(Number(btns[i].getAttribute('data-ai')));
    }
  }
  function appendMsg(m) {
    var el = msgEl(m);
    bindActions(el, m);
    attachReviews(el, m);
    if (m.replyTopic === 'rule:payoff' && m.who === 'bot') {
      var launch = document.createElement('button');
      launch.className = 'c-act'; launch.textContent = 'Open calculator';
      launch.onclick = function () { launch.remove(); debtForm(el); scrollBottom(); };
      el.appendChild(launch);
      if (m.freshPayoff) launch.click();
    }
    msgsEl.appendChild(el);
    showReplies(m);
    scrollBottom();
  }
  function renderMsgs(rows) {
    msgsEl.innerHTML = '';
    rows.slice(-100).forEach(function (m) { appendMsg(m); });
  }
  function doneRowHtml(m) { // v75.20
    if (m.undone) return '<div class="a-row"><span class="c-done c-undone">Undone \u2014 nothing logged</span></div>';
    return '<div class="a-row c-done-row"><span class="c-done">' + esc(m.doneNote || '\u2713 done') + '</span>' +
      (m.undoId ? '<button type="button" class="c-act c-undo" data-undo="1">Undo</button>' : '') + '</div>';
  }
  function markDone(m) {
    m.done = true;
    saveMsg(m);
    var el = msgsEl ? msgsEl.querySelector('[data-cid="' + m.id + '"]') : null;
    if (el) {
      var a = el.querySelector('.a-row');
      if (a) { a.outerHTML = doneRowHtml(m); bindActions(el, m); }
    }
  }
  function pushBot(textHtml) {
    var m = { id: chatId(), who: 'bot', html: '<div class="c-block"><div class="ins-line">' + textHtml + '</div></div>', actions: [], at: new Date().toISOString() };
    return saveMsg(m).then(function () { appendMsg(m); });
  }

  function runAction(m, a) {
    pendingAsk = null; // v38: any explicit action closes a pending question
    if (!a || a.act === 'noop') { markDone(m); return; }
    var pl = a.payload || {};
    // v75.21 (boss: 'when it recommend to open a tab or anything, the app should open it and close the bot'):
    // every button that takes you somewhere closes the chat first, then opens that place
    if (a.act === 'open_tab') {
      markDone(m);
      closeChat();
      F.setTab(pl.tab);
      return;
    }
    if (a.act === 'open_settings') {
      markDone(m);
      closeChat();
      if (F.openSettings) F.openSettings(); else F.setTab('home');
      return;
    }
    if (a.act === 'start_setup') {
      markDone(m);
      send('Let’s set up my numbers');
      return;
    }
    if (a.act === 'add_plan') {
      F.addPlan({ name: pl.name, amount: pl.amount, date: pl.date, repeat: pl.repeat || null }).then(function () { // v68 item 5: monthly plans from chat
        markDone(m);
        pushBot('Added to your plans: <b>' + esc(pl.name) + '</b> · ' + esc(fmtDate(pl.date)) + ' · ' + esc(money(pl.amount)) + '. It shows on Home and in Committed.');
      });
      return;
    }
    if (a.act === 'remove_plan') {
      F.deletePlan(pl.id).then(function () {
        markDone(m);
        pushBot('Removed <b>' + esc(pl.name) + '</b> from your plans — ' + esc(money(pl.amount)) + ' is free again on Home.');
      });
      return;
    }
    if (a.act === 'edit_plan') { // v75.19: the plan's own edit sheet, filled in
      markDone(m);
      if (F.openPlanEdit) {
        closeChat();
        F.openPlanEdit(pl.id, pl.date, pl.mode || undefined);
        setTimeout(function () {
          var pa = byId('pe_amount'); if (pa && pl.amount) pa.value = String(pl.amount);
          var pd = byId('pe_date'); if (pd && pl.date2) pd.value = pl.date2;
        }, 60);
      }
      return;
    }
    if (a.act === 'pay_plan') { // v75.14: the Add sheet opens filled in and linked (the coach card's chip)
      markDone(m);
      if (F.payPlanChip) { closeChat(); F.payPlanChip([pl.id, pl.date, pl.name, pl.amount].join('|')); }
      return;
    }
    if (a.act === 'undo_last') { // v75.14
      F.deleteTxn(pl.id).then(function () {
        markDone(m);
        pushBot('Deleted the last entry (' + esc(money(pl.amount)) + ' · ' + esc(pl.label) + '). The toast has an Undo.');
      });
      return;
    }
    if (a.act === 'log_expense') {
      F.addTxn({
        date: pl.date || todayISO(),
        account: pl.account || '',
        kind: pl.kind,
        category: pl.category || '',
        amount: pl.amount,
        note: pl.note || ''
      }).then(function (newId) {
        // v75.20 (the chat mockup): the card itself confirms, with Undo (no second 'Logged ...' message)
        m.doneNote = '\u2713 Logged to ' + (pl.account || 'Cash');
        m.undoId = newId || null;
        markDone(m);
      });
      return;
    }
    if (a.act === 'story_drop_line') {
      var sl = m.storyLines;
      var si = Number(a.payload.i);
      if (!sl || !sl.length || !sl[si]) { markDone(m); return; }
      sl.splice(si, 1);
      m.storyLines = sl;
      saveMsg(m);
      openDraft = sl && sl.length // v55: keep the open-draft tracker in sync
        ? { say: '', lines: sl.map(function (l) { return l.label; }) }
        : null;
      var el = msgsEl ? msgsEl.querySelector('[data-cid="' + m.id + '"]') : null;
      if (!sl.length) {
        if (el) { var ar0 = el.querySelector('.a-row'); if (ar0) ar0.innerHTML = '<span class="c-done">✓ discarded</span>'; }
        pushBot('Nothing left in the draft — discarded, nothing was changed.');
      } else {
        m.actions = draftActions(sl); // v75.20
        saveMsg(m);
        if (el) { var ar2 = el.querySelector('.a-row'); if (ar2) { ar2.innerHTML = actionsHtml(m); bindActions(el, m); } }
      }
      return;
    }
    if (a.act === 'confirm_story') {
      var cl2 = (a.payload && a.payload.lines) || m.storyLines || [];
      if (typeof F.applyBaseChanges !== 'function') {
        markDone(m);
        pushBot('This phone needs the latest app version to apply a story — pull to refresh.');
        return;
      }
      if (!cl2.length) { markDone(m); openDraft = null; return; }
      var nCh = cl2.length;
      F.applyBaseChanges(cl2.map(function (l3) { return l3.change; })).then(function () {
        m.storyLines = [];
        markDone(m);
        openDraft = null; // v55: the draft was confirmed — nothing open
        var um = {
          id: chatId(), who: 'bot',
          html: '<div class="c-block"><div class="c-t">Story applied</div>' +
            '<div class="ins-line">' + nCh + ' change' + (nCh > 1 ? 's' : '') + ' written to Your numbers — tiles, projection and the coach all recomputed on this phone.</div></div>',
          actions: [{ label: 'Undo this story', act: 'undo_story' }],
          at: new Date().toISOString()
        };
        saveMsg(um).then(function () { appendMsg(um); });
      }).catch(function (err) {
        pushBot('Could not apply that: ' + esc(String((err && err.message) || err)));
      });
      return;
    }
    if (a.act === 'discard_story') {
      m.storyLines = [];
      markDone(m);
      openDraft = null; // v55: the draft was discarded — nothing open
      pushBot('Discarded — nothing was changed.');
      return;
    }
    if (a.act === 'undo_story') {
      if (typeof F.undoBaseStory !== 'function') {
        pushBot('This phone needs the latest app version to undo — pull to refresh.');
        return;
      }
      F.undoBaseStory().then(function (nb) {
        markDone(m);
        pushBot(nb ? 'Undone — your numbers are back to exactly how they were before the story.' : 'Nothing to undo — those changes were already reverted.');
      }).catch(function (err) {
        pushBot('Undo failed: ' + esc(String((err && err.message) || err)));
      });
      return;
    }
  }
  // v49: stream the online coach's answer. The rules already rejected this
  // message first, so this is strictly open-ended chat: plain text, no
  // actions, nothing written. The bubble appears immediately and fills in as
  // text arrives; the final text is what gets persisted.
  function sendLlm(res, ctx, typing) {
    var FAI = window.FinAI;
    var sm = {
      id: chatId(), who: 'bot',
      html: '<div class="c-block"><div class="ins-line"><span class="spin"></span> coaching…</div></div>',
      actions: [], at: new Date().toISOString(), ai: true, streaming: true
    };
    return saveMsg(sm).then(function () {
      if (typing.parentNode) typing.parentNode.removeChild(typing);
      appendMsg(sm);
      return FAI.generate(res.prompt, { maxNew: 256 }, function (txt) {
        var el = msgsEl && msgsEl.querySelector('[data-cid="' + sm.id + '"] .ins-line');
        if (el) { el.textContent = txt || '…'; scrollBottom(); }
      }).then(function (txt) {
        sm.streaming = false;
        // v46: the remote coach may answer a change request with a validated JSON
        // draft — render it through the same story-mode card (confirm/undo).
        var draft = FAI.lastSource() === 'remote' ? parseCoachDraft(txt, ctx) : null;
        if (draft && draft.changes.length) {
          var lines = draft.changes.map(function (ch) { return { label: coachChangeLabel(ch), change: ch }; });
          sm.storyLines = lines;
          openDraft = { say: draft.say || '', lines: lines.map(function (l) { return l.label; }) }; // v55: open draft for correction
          sm.actions = draftActions(lines); // v75.20
          sm.html = (draft.say ? '<div class="c-block"><div class="ins-line">' + esc(draft.say) + '</div></div>' : '') + draftHtml(lines, ctx, '');
        } else {
          sm.html = aiAnswerHtml(draft && draft.say ? draft.say : (txt || ''), ctx, null, FAI.lastSource(), !!draft);
        }
        return saveMsg(sm).then(function () {
          var el2 = msgsEl && msgsEl.querySelector('[data-cid="' + sm.id + '"]');
          if (el2) { el2.innerHTML = chatMoneyHtml(sm.html) + actionsHtml(sm); bindActions(el2, sm); }
          scrollBottom();
        });
      })['catch'](function (err) {
        sm.streaming = false;
        sm.html = aiAnswerHtml('', ctx, String((err && err.message) || err), FAI.lastSource());
        return saveMsg(sm).then(function () {
          var el3 = msgsEl && msgsEl.querySelector('[data-cid="' + sm.id + '"]');
          if (el3) el3.innerHTML = chatMoneyHtml(sm.html);
        });
      });
    });
  }
  function send(text) {
    var v = String(text || '').trim();
    if (!v || !msgsEl) return;
    setShortcuts(false);
    clearReplies();
    var um = { id: chatId(), who: 'user', text: v, at: new Date().toISOString() };
    saveMsg(um).then(function () { appendMsg(um); });
    var typing = document.createElement('div');
    typing.className = 'msg bot typing';
    typing.innerHTML = '<span class="spin"></span> thinking…';
    msgsEl.appendChild(typing);
    scrollBottom();
    loadCtx().then(function (ctx) {
      var pre = Promise.resolve(null);
      // v46: rebuild the coach's short memory (the last few turns, excluding the
      // message just sent) so the LLM prompt can carry the conversation.
      pre = pre.then(function (vec) {
        return loadChat().then(function (rows) { recentHist = coachHist(rows, um.id); return vec; })['catch'](function () { return vec; });
      });
      return pre.then(function (vec) {
        var res = handle(v, ctx);
        // v75.16: a question goes to the router first; any failure keeps the rules' answer
        // The common shortcut questions have precise local answers.
        var localShortcut = res && !res.llm && /^(how much is free|what[’']s due this week|who owes me|show my plans|top spending)[?]?$/i.test(v);
        if (localShortcut || (res && (res.__path === 'rule:planning' || res.__path === 'rule:payoff'))) return showRes(res);
        if (routeWanted(res, ctx)) {
          return window.FinAI.generate(routerPrompt(v, recentHist), { maxNew: 160 }).then(function (txt) {
            var rr = null;
            try { rr = routeAnswer(v, ctx, txt); } catch (e) { rr = null; }
            return showRes(rr || res);
          }, function () { return showRes(res); });
        }
        return showRes(res);
      });
      function showRes(res) {
        if (res.llm) return sendLlm(res, ctx, typing);
        var bm = { id: chatId(), who: 'bot', html: res.html, actions: res.actions || [], at: new Date().toISOString() };
        bm.replyTopic = res.__path;
        if (res.storyLines) bm.storyLines = res.storyLines; // v35: the draft lives on the message (persisted in the chat store)
        if (res.storyRaw) bm.storyRaw = res.storyRaw;
        if (res.storyLines && res.storyLines.length) {
          openDraft = { say: '', lines: res.storyLines.map(function (l) { return l.label; }) }; // v55: open draft for correction
        }
        return saveMsg(bm).then(function () {
          if (typing.parentNode) typing.parentNode.removeChild(typing);
          if (bm.replyTopic === 'rule:payoff') bm.freshPayoff = true;
          appendMsg(bm);
          updateFresh(ctx);
        });
      }
    }).catch(function (err) {
      if (typing.parentNode) typing.parentNode.removeChild(typing);
      pushBot('Something went wrong: ' + esc(String((err && err.message) || err)));
    });
  }
  function updateFresh(ctx) {
    var el = byId('chatFresh');
    if (!el || !ctx) return;
    var when = ctx.at ? new Date(ctx.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'today';
    el.textContent = 'as of ' + when;
  }
  function welcomeHtml() {
    var n = coachName();
    return '<div class="c-block"><div class="c-t">' + (n ? 'Hey ' + esc(n) : 'Hey') + '</div>' +
      '<div class="ins-line">I’m <b>Fin</b> — your money coach. I read the numbers; I do not judge the ramen 🍜 (Mostly.)</div></div>';
  }
  // Preview only. Amounts are integer centavos. Next.net includes this
  // cycle's carry, so moving a payment never increases the next closing total.
  function simulateCycles(input) {
    var cents = function (n) { return Math.round(Number(n) * 100); };
    var reserve = cents(input.earlier), now = cents(input.free) - reserve;
    var next = cents(input.next) - reserve, choices = [];
    var result = { now: now / 100, next: next / 100, options: [] };
    function rank(a, b) {
      return a.moves.length - b.moves.length || a.cuts.length - b.cuts.length ||
        a.moved - b.moved || a.saved - b.saved;
    }
    if (!isFinite(now) || !isFinite(next) || (now >= 0 && next >= 0)) return result;
    var cuts = input.budgets.filter(function (x) { return cents(x.amount) > 0; })
      .slice().sort(function (a, b) { return b.amount - a.amount; });
    function consider(moves) {
      var moved = moves.reduce(function (v, x) { return v + cents(x.amount); }, 0);
      // An early paycheck already reserves next cycle's dues.
      if (moved && (input.early || now >= 0)) return;
      var need = Math.max(0, -now - moved, -next), saved = 0, changes = [];
      for (var k = 0; k < cuts.length && saved < need; k++) {
        var take = Math.min(need - saved, cents(cuts[k].amount));
        changes.push({ name: cuts[k].name, amount: take / 100 });
        saved += take;
      }
      if (now + moved + saved < 0 || next + saved < 0) return;
      if (moves.length === 2 && moves[0].planId && moves[0].planId === moves[1].planId) return;
      if (moves.some(function (x) { return now + moved - cents(x.amount) + saved >= 0; })) return;
      choices.push({ moves: moves, cuts: changes, now: (now + moved + saved) / 100,
        next: (next + saved) / 100, moved: moved, saved: saved });
      choices.sort(rank);
      if (choices.length > 3) choices.pop();
    }
    consider([]);
    var bills = input.bills.filter(function (x) { return x.date > input.today && cents(x.amount) > 0; });
    if (!input.early && now < 0) bills.forEach(function (x, i) {
      consider([x]);
      for (var j = 0; j < i; j++) consider([bills[j], x]);
    });
    // Prefer fewer date changes, then fewer budget changes and less cash shifted.
    result.options = choices;
    return result;
  }

  var limits = { keep: 0, bills: true, budgets: true }, currentPreview = null;
  function planRequest(raw) {
    var t = norm(raw).replace(/[.!?]+$/, '').trim();
    var m = /^(?:keep|leave|reserve) (?:at least )?(?:php *|₱ *)?([0-9,]+(?:[.]\d{1,2})?)(?: (?:free|untouched|as a buffer|in cash))?$/.exec(t);
    if (m && Number.isFinite(Number(m[1].replace(/,/g, '')))) limits.keep = Number(m[1].replace(/,/g, ''));
    else if (/^(?:no (?:bill |payment )?moves|don'?t move (?:my )?(?:bills|payments|debts)|budget cuts only)$/.test(t)) limits.bills = false;
    else if (/^(?:no (?:budget )?cuts|don'?t (?:touch|cut) (?:my )?budgets?|moves only)$/.test(t)) limits.budgets = false;
    else if (/^(?:reset (?:limits|constraints|planning)|clear planning limits)$/.test(t)) limits = { keep: 0, bills: true, budgets: true };
    else if (!/^(?:protect (?:my )?savings|don'?t touch (?:my )?savings)$/.test(t)) return false;
    return true;
  }
  function attachReviews(el, m) {
    var view = currentPreview;
    if (!view || !m.html || !m.html.endsWith(view.html) || m.replyTopic !== 'rule:planning' || !F.coachApply) return;
    var card = el.querySelectorAll('.c-block'), last = card[card.length - 1];
    if (!last) return;
    view.options.forEach(function (opt, i) {
      var b = document.createElement('button');
      b.className = 'c-act'; b.type = 'button'; b.textContent = 'Review ' + (i + 1);
      var lines = last.querySelectorAll('.ins-line');
      var row = Array.prototype.find.call(lines, function (l) {
        return l.textContent.indexOf(i ? 'Option ' + (i + 1) : 'First option') === 0;
      });
      if (!row) return;
      row.nextElementSibling.after(b);
      b.onclick = function () {
        if (b.disabled) return;
        var changes = opt.moves.map(function (x) { return x.name + ' · ' + x.date + ' → ' + view.target + ' (' + peso(x.amount) + ')'; })
          .concat(opt.cuts.map(function (x) { return 'Reduce this month’s ' + x.name + ' budget by ' + peso(x.amount); }));
        if (!window.confirm('Update Fin.AI records only?\n\n' + changes.join('\n') +
          (opt.moves.length ? '\n\nConfirm only if the new dates are already approved. This does not reschedule a payment with your lender.' : '') +
          '\n\nNo money will be transferred.')) return;
        b.disabled = true;
        Promise.resolve().then(function () {
          planningHtml();
          if (!currentPreview || currentPreview.key !== view.key) throw new Error('This preview is out of date. Ask for new options.');
          return F.coachApply(opt, view.target);
        }).then(function (undo) {
          currentPreview = null;
          last.querySelectorAll('button').forEach(function (button) { button.disabled = true; });
          b.textContent = 'Applied · Undo'; b.disabled = false;
          b.onclick = function () {
            b.disabled = true;
            Promise.resolve().then(undo).then(function () { b.textContent = 'Undone'; })
              .catch(function () { b.textContent = 'Undo unavailable · review changes'; });
          };
        }).catch(function (err) { b.textContent = err.message || 'Could not apply'; });
      };
    });
  }
  // Fixed monthly budget, interest posted before payment. Centavos throughout.
  function payoff(rows, budget, byRate) {
    var cash = Math.round(budget * 100), interest = 0, months = 0, first = [];
    var active = rows.map(function (x) {
      return { name: x.name, rate: x.apr, left: Math.round(x.balance * 100), min: Math.round(x.min * 100) };
    });
    while (active.length && months < 600) {
      var pool = cash, previous = 0;
      active.forEach(function (x) {
        previous += x.left;
        var charge = Math.round(x.left * x.rate / 1200);
        interest += charge; x.left += charge;
        x.pay = Math.min(x.left, x.min); x.left -= x.pay; pool -= x.pay;
      });
      if (pool < 0) return { error: 'Monthly budget is below the required payments.' };
      active.sort(function (a, b) {
        return byRate ? b.rate - a.rate || a.left - b.left : a.left - b.left || b.rate - a.rate;
      });
      var remaining = 0;
      active.forEach(function (x) {
        var extra = Math.min(pool, x.left);
        x.left -= extra; pool -= extra; x.pay += extra; remaining += x.left;
        if (!months) first.push({ name: x.name, amount: x.pay / 100 });
      });
      if (!Number.isSafeInteger(remaining) || !Number.isSafeInteger(interest)) return { error: 'Check the balances and rates.' };
      if (remaining >= previous && active.length === 1) return { error: 'The payment does not reduce the remaining balance.' };
      active = active.filter(function (x) { return x.left > 0; });
      months++;
    }
    return active.length ? { error: 'No payoff within 50 years at these amounts.' } :
      { months: months, interest: interest / 100, first: first };
  }
  function debtForm(host) {
    var snap = F.effectiveSnap && F.effectiveSnap();
    var data = snap ? (snap.cards || []).filter(function (x) { return x.balance > 0; }).slice() : [];
    var base = F.getBase && F.getBase();
    ((base && base.accounts) || []).forEach(function (a) {
      if (a.kind === 'debt' && a.value > 0) data.push({ name: a.name, balance: a.value });
    });
    ((snap && snap.obligations && snap.obligations.debts) || []).forEach(function (d) {
      if (!data.some(function (x) { return x.name === d.name; })) data.push(d);
    });
    var form = document.createElement('form');
    form.className = 'debt-preview';
    var list = document.createElement('div'), result = document.createElement('div');
    form.appendChild(list);
    function field(parent, title, value, textField) {
      var label = document.createElement('label'), input = document.createElement('input');
      label.textContent = title;
      input.required = true; input.autocomplete = 'off';
      if (textField) input.maxLength = 80;
      else { input.inputMode = 'decimal'; input.maxLength = 14; }
      input.value = value == null ? '' : value;
      label.appendChild(input); parent.appendChild(label);
      return input;
    }
    function button(parent, title, fn) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = title; b.className = 'c-act'; b.onclick = fn;
      parent.appendChild(b); return b;
    }
    function add(x) {
      var row = document.createElement('div'); row.className = 'debt-input';
      field(row, 'Debt', x.name, true); field(row, 'Balance (₱)', x.balance);
      field(row, 'APR (%)', null); field(row, 'Minimum (₱)', null);
      button(row, 'Remove', function () { row.remove(); result.textContent = ''; });
      list.appendChild(row);
    }
    (data.length ? data : [{}]).forEach(add);
    button(form, '+ Debt', function () { add({}); result.textContent = ''; scrollBottom(); });
    var total = field(form, 'Total monthly payment (₱)', null);
    button(form, 'Compare payoff', null).type = 'submit';
    form.appendChild(result);
    form.oninput = function () { result.textContent = ''; };
    function read(el) {
      var val = el.value.trim();
      return /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(val) ? Number(val.replace(/,/g, '')) : NaN;
    }
    form.onsubmit = function (ev) {
      ev.preventDefault();
      var rows = Array.prototype.map.call(list.children, function (row) {
        var f = row.querySelectorAll('input');
        return { name: f[0].value.trim(), balance: read(f[1]), apr: read(f[2]), min: read(f[3]) };
      });
      var budget = read(total);
      if (!(budget > 0) || !rows.length || rows.some(function (x) {
        return !x.name || !(x.balance > 0 && x.apr >= 0 && x.min >= 0);
      })) { result.textContent = 'Check each amount, minimum and annual rate. Use 0 for an interest-free debt.'; return; }
      var a = payoff(rows, budget, true), b = payoff(rows, budget, false);
      function show(title, x) {
        if (x.error) return block(title, line(x.error));
        return block(title, line('<b>' + x.months + ' months · ' + peso(x.interest) + ' interest</b>') +
          '<details><summary>First month</summary>' + x.first.map(function (y) { return kv(esc(y.name), peso(y.amount)); }).join('') + '</details>');
      }
      var lead = '';
      if (!a.error && !b.error) {
        var diff = r2(a.interest - b.interest);
        lead = line(diff ? (diff < 0 ? 'Highest rate' : 'Smallest balance') + ' first saves ' + peso(Math.abs(diff)) + ' in estimated interest.' : 'Both estimates have the same interest.');
      }
      result.innerHTML = chatMoneyHtml(lead + show('Highest rate first', a) + show('Smallest balance first', b) +
        line('Fixed APR ÷ 12, fixed minimums, no fees or new charges. Check your terms. No payments scheduled.'));
      scrollBottom();
    };
    host.appendChild(form);
  }

  function planningHtml() {
    currentPreview = null;
    var hn = heroNums(), p = hn && hn.p, e = F.effectiveSnap && F.effectiveSnap();
    var next = p && F.cycleProjection('next', 'with');
    if (!p || !next || !e || !isFinite(hn.free) || !isFinite(next.net))
      return line('Set up your balances and plans first so I can compare cycles.');
    var today = todayISO(), earlier = 0;
    overduePlans(today).forEach(function (x) { if (x.date < p.start) earlier = r2(earlier + x.amount); });
    // Only unused discretionary allocations that actually reduce free cash.
    var budgets = ((e.obligations && e.obligations.budget) || []).filter(function (x) {
      return /^(fun|entertainment|leisure|dining out|eating out|hobbies|games|gaming|treats|luxuries)$/i.test(String(x.name).trim());
    }).map(function (x) {
      return { name: x.name, amount: r2(x.amount - ((e.budget_used || {})[x.name] || 0)) };
    });
    var sim = simulateCycles({ today: today, free: r2(hn.free - limits.keep), next: r2(next.net - limits.keep), earlier: earlier,
      early: !!p.earlySalary, bills: limits.bills ? (p.planItems || []).filter(function (x) { return !x.partial; }) : [],
      budgets: limits.budgets && e.month === today.slice(0, 7) ? budgets : [] });
    function totals(a, b) {
      return line('This cycle <b>' + peso(r2(a + limits.keep)) + '</b> · Next <b>' + peso(r2(b + limits.keep)) + '</b>');
    }
    var html = totals(sim.now, sim.next);
    if (limits.keep || !limits.bills || !limits.budgets) html += line('Keep ' + peso(limits.keep) + ' free' + (!limits.bills ? ' · No moves' : '') + (!limits.budgets ? ' · No cuts' : '') + '. Say “reset limits” to clear.');
    if (earlier) html += line('Includes ' + peso(earlier) + ' for older unpaid plans outside this cycle. Check for unlogged payments.');
    if (next.salaryAdded || p.salaryPending) html += line('Assumes expected pay arrives on time.');
    if (p.earlySalary) html += line('Next cycle is already reserved, so moving a bill there won’t free cash.');
    if (sim.now >= 0 && sim.next >= 0) html += line('Both cycles finish above or at zero. No date changes needed.');
    else if (!sim.options.length) html += line('I couldn’t cover both cycles with unused optional budgets and up to two date changes. Savings stay protected.');
    else {
      var cards = sim.options.map(function (o, i) {
        var steps = o.cuts.map(function (c) { return 'Trim unused ' + esc(c.name) + ' by ' + peso(c.amount); });
        o.moves.forEach(function (x) {
          steps.push('If approved without fees, shift ' + esc(x.name) + ' (' + peso(x.amount) + ', ' + dShort(x.date) + ') to ' + dShort(next.start));
        });
        return line('<b>' + (i === 0 ? 'First option' : 'Option ' + (i + 1)) + '</b> · ' + steps.join('. ') + '.') + totals(o.now, o.next);
      });
      html += cards[0];
      if (cards.length > 1) html += '<details><summary>Compare ' + (cards.length - 1) + ' more</summary>' + cards.slice(1).join('') + '</details>';
    }
    var output = block('Two-cycle preview', html + line('Projected balances. Savings protected. Review before applying.'), null, 'good');
    currentPreview = { html: output, options: sim.options, target: next.start,
      key: JSON.stringify([today, sim, next.start, limits, p.planItems, next.planItems]) };
    return output;
  }

  function homeNotice() {
    var hn = heroNums(), today = todayISO();
    var late = overduePlans(today);
    var short = hn && hn.free < -0.004;
    if (!short && !late.length) return null;
    var name = coachName(), hi = name ? 'Hey ' + esc(name) + ', ' : 'Hey, ';
    var amount = short ? '₱' + Math.abs(hn.free).toLocaleString('en-US', {maximumFractionDigits:2}) : '';
    var text = late.length ? 'you have <strong>' + late.length + ' overdue plan' + (late.length === 1 ? '' : 's') + '</strong>' +
      (short ? ' and could be <strong>' + amount + ' short</strong> this cycle' : '') + '. Want to review?'
      : 'you could be <strong>' + amount + ' short</strong> this cycle. Want a hand?';
    var rows = late.map(function (x) {
      return kv(esc(x.name) + ' · ' + dShort(x.date), peso(x.amount));
    }).join('');
    var tip = 'Check for payments you already made before changing any dates in Plans.';
    return { key: today + (short ? ':short' : '') + (late.length ? ':late:' + late.length : ''), text: hi + text,
      html: (late.length ? block('Overdue plans', rows, short ? null : tip, 'warn') : '') +
        (short ? block(amount + ' short this cycle', '', null, 'warn') : '') };
  }
  function openChat(notice) {
    function showRows(rows) {
      renderMsgs(rows);
      if (notice) appendMsg({ id: chatId(), who: 'bot', html: notice.html + planningHtml(), replyTopic: 'rule:planning' });
    }
    setShortcuts(false);
    closeInfoView(); // v68 (Jan add-on): a fresh open starts at the chat, not the info panel
    if (window.FinAI && window.FinAI.refreshLed) window.FinAI.refreshLed();
    loadChat().then(function (rows) {
      if (!rows.length) {
        var m = { id: chatId(), who: 'bot', html: welcomeHtml(), at: new Date().toISOString() };
        saveMsg(m).then(function () { rows.push(m); showRows(rows); });
      } else {
        showRows(rows);
      }
      // v55: restore the open draft after a reload so a follow-up reply still
      // corrects it instead of stacking a new draft
      openDraft = null;
      for (var ri = rows.length - 1; ri >= 0; ri--) {
        var rm = rows[ri];
        if (!rm || rm.who !== 'bot') continue;
        if (rm.storyLines && rm.storyLines.length && !rm.done) {
          openDraft = { say: '', lines: rm.storyLines.map(function (l) { return l.label; }) };
        }
        break;
      }
    });
    loadCtx().then(function (c) { updateFresh(c); }).catch(function () {});
    // no auto-focus: the keyboard should only appear when the user taps the input.
    // If a stale focus survived a tab switch, drop it defensively.
    setTimeout(function () {
      try { if (inputEl && document.activeElement === inputEl) inputEl.blur(); } catch (e) {}
    }, 60);
  }
  function closeChat() {
    if (F.closeCoach) {
      F.closeCoach();
    } else if (F.setTab) {
      F.setTab('home');
    }
  }
  function setShortcuts(open) {
    var tray = byId('chatChips'), plus = byId('chatPlus');
    if (tray) tray.hidden = !open;
    if (plus) plus.setAttribute('aria-expanded', String(open));
  }
  function clearReplies() {
    var row = byId('chatReplies');
    if (row && row.parentNode) row.parentNode.removeChild(row);
  }
  function showReplies(m) {
    clearReplies();
    if (m.who !== 'bot' || (m.actions && m.actions.length)) return;
    var due = 'What’s due this week?', free = 'How much is free?';
    var next = {
      'rule:intentStatus': [due, 'Show options'],
      'rule:planning': [due, 'Debt plan'],
      'rule:intentDue': [free, 'Show my plans'],
      'rule:intentPayday': [due, free],
      'rule:intentBalance': [free, due],
      'rule:intentOwed': [free],
      'rule:intentGreet': [free, due],
      'rule:intentSpend': ['Top spending', free]
    }[m.replyTopic];
    if (!Array.isArray(next)) return;
    var row = document.createElement('div');
    row.id = 'chatReplies';
    next.forEach(function (text) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = text;
      b.onclick = function () { send(text); };
      row.appendChild(b);
    });
    msgsEl.appendChild(row);
  }
  function renderChips() {
    var el = byId('chatChips');
    if (!el) return;
    el.innerHTML = '';
    dynamicChips().concat([{ t: 'Debt plan', say: 'Debt plan' }]).forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (c && c.warn ? ' warn' : '');
      b.textContent = (c && c.t) || c;
      b.onclick = function () { setShortcuts(false); if (c && c.fn) c.fn(); else send((c && c.say) || c); };
      el.appendChild(b);
    });
  }
  function init() {
    inputEl = byId('chatInput');
    msgsEl = byId('chatMsgs');
    if (!inputEl || !msgsEl) return;
    renderChips();
    // v68 (Jan add-on) → v69: the 'i' in the header TOGGLES the info panel —
    // tap it again to close (no "Back to chat" button; scrim / Esc still work)
    var inf = byId('chatInfo');
    if (inf) inf.onclick = toggleInfoView;
    var tryTap = function (ev) { // v75.20: the help examples are buttons
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-try]') : null;
      if (!b) return;
      closeInfoView();
      send(b.getAttribute('data-try'));
    };
    msgsEl.addEventListener('click', tryTap);
    var ib = byId('chatInfoBody'); if (ib) ib.addEventListener('click', tryTap);
    var plus = byId('chatPlus');
    if (plus) plus.onclick = function () {
      var open = plus.getAttribute('aria-expanded') !== 'true';
      if (open) renderChips();
      setShortcuts(open);
      if (open) scrollBottom();
    };
    inputEl.addEventListener('focus', function () { setShortcuts(false); });
    var s = byId('chatSend');
    if (s) s.onclick = function () { send(inputEl.value); inputEl.value = ''; };
    if (inputEl) inputEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); send(inputEl.value); inputEl.value = ''; }
    });
  }

  // test/dev hook (used by the local check scripts)
  window.__financeChat = {
    handle: handle,
    findDateSpan: findDateSpan,
    findAmount: findAmount,
    findAmounts: findAmounts,
    norm: norm,
    URGENT_RX: URGENT_RX,
    extractStory: extractStory,
    coachHist: coachHist, // v72.5: exported for the Node smoke
    pesoHtml: pesoHtml, chatMoneyHtml: chatMoneyHtml, aiAnswerHtml: aiAnswerHtml, draftHtml: draftHtml, draftActions: draftActions, situationChips: situationChips, helpHtml: helpHtml, // v75.20
    parseRoute: parseRoute, routeWanted: routeWanted, routeAnswer: routeAnswer, routerPrompt: routerPrompt, // v75.16
    storyMonth: storyMonth,
    fuzzyNameIn: fuzzyNameIn,
    payoff: payoff,
    simulateCycles: simulateCycles,
    homeNotice: homeNotice,
    open: openChat,
    close: closeChat,
    // v68 (Jan add-on): Esc closes the info panel first (true = it was open)
    closeInfo: function () {
      var v = byId('chatInfoView');
      if (v && !v.hidden) { closeInfoView(); return true; }
      return false;
    },
    // v47: kick off the guided "set up my numbers" conversation (used by the
    // empty-state buttons in the app shell)
    startSetup: function () { send('Let’s set up my numbers'); },
    // v55: the shared month snapshot + ctx loader — the Home "Coach's note"
    // card (app.js) uses these instead of a second numbers computation
    coachSnapshot: coachSnapshot,
    refreshChips: renderChips, // v68 item 9: the app re-renders chips when the numbers change
    ctx: loadCtx
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
