"""Structural gate for the Fin.AI PWA (v68).

Local-first app shell + deterministic rule engine + optional online coach.
The on-device "offline brain" (model worker, embeddings, lexicon) was removed
in v50 — this gate asserts the app still holds together AND that nothing from
the local brain is left behind. Run:  python tools/check_site.py
(paths are file-relative — works from any cwd; the repo copy in tools/ is
canonical for every session, see AGENTS.md).
"""
import os
import re
import sys
from html.parser import HTMLParser

# Console code pages (cp850/cp1252) can't render every label character (e.g. —);
# never let cosmetic printing crash the checks.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    try:
        sys.stdout.reconfigure(errors="replace")
    except Exception:
        pass

# tools/ sits INSIDE the repo (finance-app/tools/), so the site is the parent dir
HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.dirname(HERE)


class Balance(HTMLParser):
    VOID = {"meta", "link", "input", "img", "br", "hr", "source", "area", "base",
            "col", "embed", "track", "wbr"}

    def __init__(self):
        super().__init__()
        self.stack = []
        self.errors = []

    def handle_starttag(self, tag, attrs):
        if tag not in self.VOID:
            self.stack.append((tag, self.getpos()))

    def handle_endtag(self, tag):
        if tag in self.VOID:
            return
        if not self.stack:
            self.errors.append("unmatched close </%s> at %s" % (tag, self.getpos()))
            return
        open_tag, pos = self.stack.pop()
        if open_tag != tag:
            self.errors.append("mismatch: <%s> from %s closed by </%s> at %s"
                               % (open_tag, pos, tag, self.getpos()))


def css_no_comments(html_doc):
    """v72.35: the <style> block without comments/quoted strings — what the
    CSS parser actually sees (a stray '}' inside a comment is harmless; the
    same characters at top level swallow the next rule)."""
    try:
        css = html_doc.split('<style>', 1)[1].split('</style>', 1)[0]
    except IndexError:
        return ''
    css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)
    return re.sub(r'"(?:[^"\\\n]|\\.)*"|\'(?:[^\'\\\n]|\\.)*\'', '', css)


def css_brace_ok(html_doc):
    """v72.35: <style> brace balance. A stray top-level '}' (or an unclosed
    '{') makes Chromium swallow the NEXT rule as an invalid qualified rule
    (the Phase-1 snack bug: the #snack base rule was silently dropped, so the
    toast rendered as plain flow text above the footer in every version).
    Depth must never go negative and must end at 0."""
    depth = 0
    for ch in css_no_comments(html_doc):
        if ch == '{':
            depth += 1
        elif ch == '}':
            depth -= 1
            if depth < 0:
                return False
    return depth == 0


def main():
    def rd(name, default=""):
        p = os.path.join(SITE, name)
        if not os.path.isfile(p):
            return default
        with open(p, encoding="utf-8") as f:
            return f.read()

    html = rd("index.html")
    js = rd("app.js")
    chatjs = rd("chat.js")
    aijs = rd("ai.js")
    sw = rd("sw.js")
    smoke = rd(os.path.join("tools", "smoke", "smoke_app_v68.js"))  # v74.02: the gate pins smoke PARTs
    mf = rd("manifest.webmanifest")
    readme = rd("README.md")
    worker = rd(os.path.join("worker", "worker.js"))
    fails = []

    def check(label, ok):
        print("  %-64s %s" % (label, "OK" if ok else "FAIL"))
        if not ok:
            fails.append(label)

    print("== files ==")
    check("app shell files present (index.html, app.js, chat.js, ai.js, sw.js, manifest)",
          all([html, js, chatjs, aijs, sw, mf]))
    check("model-worker.js is GONE (local brain removed)",
          not os.path.isfile(os.path.join(SITE, "model-worker.js")))
    check("free-coach Worker source still present (optional)", worker != "")

    print("\n== JS syntax (real parse, catches broken strings from hand edits) ==")
    try:
        import esprima
        _bad = []
        for _n, _src, _parse in (("app.js", js, esprima.parseScript),
                                 ("chat.js", chatjs, esprima.parseScript),
                                 ("ai.js", aijs, esprima.parseScript),
                                 ("sw.js", sw, esprima.parseScript),
                                 ("worker/worker.js", worker,
                                  getattr(esprima, "parseModule", esprima.parseScript))):
            if not _src:
                continue
            try:
                _parse(_src, {"tolerant": False})
            except Exception as _e:
                _bad.append("%s: %s" % (_n, _e))
        for _b in _bad:
            check(_b, False)
        if not _bad:
            check("app.js, chat.js, ai.js, sw.js (+worker) parse as valid JavaScript", True)
    except ImportError:
        check("esprima JS parse skipped (pip install esprima)", True)

    print("\n== HTML tag balance ==")
    p = Balance()
    p.feed(html)
    for e in p.errors:
        print("  " + e)
    for t, pos in p.stack:
        print("  unclosed <%s> from %s" % (t, pos))
    check("html tags balanced (no errors, no leftovers)", not p.errors and not p.stack)

    print("\n== branding ==")
    for _n, _s in (("index.html", html), ("app.js", js), ("chat.js", chatjs),
                   ("ai.js", aijs), ("sw.js", sw), ("manifest", mf)):
        check("no FinSmart in %s" % _n, "FinSmart" not in _s)
    check("brand is Fin.AI (title, topbar, footer stamp) + the bot is Coach Fin (v69, in the coach prompts)",
          "<title>Fin.AI</title>" in html and "Fin<span>.AI</span>" in html
          and "'Fin.AI · shell v'" in js and "You are Coach Fin" in chatjs
          and "You are Coach Fin" in aijs)
    check("manifest is named Fin.AI",
          '"name": "Fin.AI"' in mf and '"short_name": "Fin.AI"' in mf)
    check("README is Fin.AI + local-first, no old brain copy",
          "FinSmart" not in readme and "Fin.AI" in readme
          and "model-worker" not in readme and "local-first" in readme)

    print("\n== required element ids ==")
    for i in ["tab-home", "tab-money", "tab-ledger", "tab-owed", "bottombar", "tabs",
              "homeGreet", "greetHello", "greetDate",
              "coachOv", "coachFab", "botFace",
              "addEmpty",
              # v73.75: "projection"/"projBody"/"projAdj" REMOVED — the Money
              # tab's Projection card (and the overlay reset bar inside it) is
              # gone (boss-approved mockup_compact_livenumbers.html)
              "addForm", "planForm", "plans", "coach", "insights", "foot", "setFoot",
              "f_amount", "f_dateLabel", "p_dateLabel",
              "f_category", "f_account", "f_date", "f_note", "chargeHint",
              "chatHead", "chatTitle", "chatFresh", "chatInfo",
              "chatMsgs", "chatChips", "chatInRow", "chatInput", "chatSend",
              "chatPlus", "chatInfoView", "chatInfoBody",
              "addSheet", "setSheet", "scrim", "addBtn", "setBtn", "addClose", "setClose",
              "baseStatus", "baseBody", "baseMigrated", "homeOpenSet", "homeCoach",
              "impBtn", "impFile", "snack", "swToast", "swReload",
              "hero", "heroFree", "heroSub", "sparkBox", "digBody", "coachActs",
              "coachHead", "coachSub",
              "donut", "donutSvg", "donutLegend", "donutRange",
              # v73.75: "pace"/"paceBox"/"paceNote"/"paceRange" REMOVED — the
              # Ledger tab's Spend-pace card is gone (its slot is the compact
              # Live-numbers card, #reconcile)
              "reconcile",
              "p_repeat", "p_count", "p_countWrap", "expJson", "expCsv",
              "planSheet", "planAddBtn", "planAddClose",
              "planEditSheet", "pe_name", "pe_amount", "pe_date", "pe_scope", "peSave", "peSkip", "peDeleteAll", "peClose",
              "moneyLog", "mlBody", "mlFilter", "txnCard",
              "tab-owed", "owedForm", "owedName", "owedBody", "owedSum",
              "owedSumIn", "owedSumOut", "owedSumNet",
              "confirmDlg",
              "coachLed", "aiRemoteToggle", "aiForceOnline", "aiRemoteUrl", "aiRemoteTest", "aiRemoteNote",
              "numSheet", "numClose", "numCoachBtn", "setBaseSum", "setNumOpen", "setNumCoach",
              "aiByoProvider", "aiByoKey", "aiByoBase", "aiByoModel"]:
        check("id %s" % i, 'id="%s"' % i in html)
    check("scripts load in order: app.js, then chat.js, then ai.js",
          html.index("app.js") < html.index("chat.js") < html.index("ai.js"))

    print("\n== PWA shell (offline app, online coach) ==")
    check("sw.js cache is v76 (dot releases v76.x per subtask)",
          "finances-pwa-v76" in sw and "finances-pwa-v75" not in sw)
    check("sw.js handles SKIP_WAITING", "'SKIP_WAITING'" in sw)
    check("shell cache holds the app scripts + manifest + icons (no model files)",
          "'./app.js'" in sw and "'./chat.js'" in sw and "'./ai.js'" in sw
          and "'./manifest.webmanifest'" in sw and "'./favicon.png'" in sw)
    check("sw.js: non-GET and cross-origin (coach) calls stay network-only",
          "url.origin !== self.location.origin" in sw and "req.method !== 'GET'" in sw)
    check("footer stamp: brand + shell v76 + live date/time, one source for both footers",
          "var SHELL_RELEASE = { v: 76" in js and "function shellStamp" in js
          and "'Fin.AI · shell v'" in js and 'id="setFoot"' in html
          and "byId('setFoot')" in js)
    check("service worker registration wired (page or app.js)",
          "serviceWorker.register" in html or "serviceWorker.register" in js)

    print("\n== home welcome + chart dates (v51) ==")
    check("welcome header: time-of-day greeting + full date, refreshed on tab show",
          'id="homeGreet"' in html and "function renderGreet" in js
          and "if (name === 'home') renderGreet();" in js and "renderGreet();" in js)
    check("sparkline x-axis shows dates (v51; v73.57: every tick is a real event date - the monthShort month points are dead)",
          "function dayMonth" in js and 'label: dayMonth(' in js
          and 'monthShort(row.month)' not in js)

    print("\n== v52: optional category, no emergency cap, slim placeholders ==")
    check("add-expense: category is optional (no required prompt)",
          "or choose Custom" not in js)
    check("emergency_cap fully removed from app + chat math",
          "emergency_cap" not in js and "emergency_cap" not in chatjs)
    check("example placeholders: only 'e.g. Jan' (your name) + 'e.g. Vhal' (owed person) + the v73.2 lesson pin ('e.g. cut food delivery')",
          'placeholder="e.g. Rent"' not in js
          and 'placeholder="optional"' not in html
          and 'placeholder="e.g. Jan"' in js
          and 'placeholder="e.g. Vhal"' in html
          and 'placeholder="e.g. cut food delivery"' in html
          and js.count('placeholder="e.g.') == 1
          and html.count('placeholder="e.g.') == 2)

    print("\n== v53: Unsorted, grey LED, named greeting, coach toggle ==")
    check("blank category reads Unsorted (donut, ledger rows, chat breakdown)",
          "t.category || 'Unsorted'" in js and "e.c || 'Unsorted'" in js
          and "tn.category || 'Unsorted'" in chatjs)
    check("ledger has a category filter with an explicit Unsorted option",
          'id="mlFilter"' in html and "function renderMlFilter" in js
          and '"__unsorted__"' in js)
    check("v54: quick-sum restored — evaluator + live = hint on the Add sheet",
          "function evalExpr" in js and "function addAmtEq" in js
          and "addAmtEq(amtEl); updateChargeHint()" in js
          and 'id="amtEq" class="amtEq"' in html and ".amtEq{" in html)
    check("v54: amount keyboards are full (operators typeable) on the quick-sum inputs",
          '<textarea id="f_amount" rows="1" placeholder="0.00"' in html  # v74.63 successor: a dim full-size 0.00; v74.61 successor: a 1-row textarea so a long sum wraps; v74.58 successor: the shorter placeholder (the amount line holds ₱ + the = hint)
          and '<input type="text" class="oent-amt" maxlength="40" autocomplete="off">' in js
          and 'id="p_amount" type="text"' in html
          and "evalExpr(raw)" in js)
    check("v54: home greeting has breathing room before the hero card",
          ".greet{padding:12px 18px 14px}" in html)
    check("switches to the Ledger tab right after an add", "setTab('ledger')" in js)
    check("home greeting carries the name (v75.43 retarget: no made-up name when none is set)",
          "greet + (who ? ', ' + who : '') + '!'" in js and "'Hooman'" not in js)
    check("coach LED is grey, not amber, when the online coach is not ready",
          ".coach-led{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--mut)" in html)
    check("'Your numbers': your name + cc prepay day labels, no stray placeholders",
          'bnote">your name<' in js and 'bnote">cc prepay day<' in js
          and 'placeholder="YYYY-MM"' not in js and 'placeholder="name"' not in js
          and 'placeholder="debt name"' not in js and 'placeholder="goal name"' not in js
          and 'placeholder="value"' not in js and 'placeholder="limit"' not in js
          and 'placeholder="what"' not in js)
    check("open-question toggle in Settings (v68 repurposed: default ON, ai.js)",
          'id="aiForceOnline"' in html and "byId('aiForceOnline')" in aijs
          and "function forceOnline" in aijs
          and "localStorage.getItem(FORCE_KEY) !== '0'" in aijs)
    check("chat input placeholder is short; owed name placeholder is back",
          'placeholder="Ask or log…"' in html and 'aria-label="Ask or log — understands Taglish too"' in html and 'placeholder="e.g. Vhal"' in html)  # v75.20: the input hint

    print("\n== Add expense sheet (v50 layout) ==")
    check("Amount, then Category, then the Paid with + Date row",
          html.index('id="f_amount"') < html.index('id="f_category"')
          < html.index('id="f_account"') < html.index('id="f_date"'))
    check("Paid with is a labeled account select",
          'for="f_account"' in html and "Paid with" in html)
    check("Date sits beside Paid with with its label overlay",
          'id="f_dateLabel"' in html and 'class="dfield"' in html)
    check("submit button says Add expense", ">Add expense<" in html)
    check("add-expense submit reads amount/category/account/date/note",
          "byId('f_amount')" in js and "byId('f_category')" in js
          and "byId('f_account')" in js and "byId('f_date')" in js
          and "byId('f_note')" in js)
    check("amount input math is the hand-rolled evalExpr (no eval/Function on input)",
          "function evalExpr" in js and "new Function" not in js)

    print("\n== local-first data ==")
    check("IndexedDB is v5", "var DB_VERSION = 5;" in js)
    check("stores: txns, plans, meta, chat (created on upgrade)",
          all(('db.createObjectStore(STORE_%s' % s) in js
               for s in ("TX, { keyPath: 'id' })", "PLANS, { keyPath: 'id' })",
               "META, { keyPath: 'key' })", "CHAT, { keyPath: 'id' })")))
    check("upgrade drops the orphaned 'lex' store from older builds",
          "db.deleteObjectStore('lex')" in js)
    check("no lex store / lex helpers in app.js",
          "STORE_LEX" not in js and "lexPut" not in js
          and "lexAll" not in js and "lexDel" not in js)
    check("name placeholder reads 'e.g. Jan'", 'placeholder="e.g. Jan"' in js)
    check("export: one-tap JSON + CSV in Settings",
          "function exportData" in js and "createObjectURL" in js
          and "text/csv;charset=utf-8" in js)

    print("\n== rule engine (deterministic, the only writer) ==")
    check("story mode: validate + apply + one-tap undo (base save path)",
          "function applyBaseChanges" in js and "function undoBaseStory" in js
          and "STORY_UNDO_KEY" in js)
    check("deletes confirm first (ledger rows + owed)",
          "function confirmAsk" in js and "function askDeleteTxn" in js)
    check("chat.js persists only chat history (no financial writes)",
          chatjs.count("idbPut") == 1 and "F.idbPut(F.STORE_CHAT" in chatjs)
    check("coach rows + hero/spark/donut renders",
          "function coachRows" in js and "function renderHero" in js
          and "function renderSpark" in js and "function renderDonut" in js
          and "function renderPace" not in js)  # v73.75: the Spend-pace card is gone
    check("recurring plans: monthly repeat + 3-month expansion",
          "function planOccurrences" in js and "function shiftMonth" in js)
    check("chat parses stories into validated changes (local scorer, no model)",
          "function storyParse" in chatjs and "function storyAsks" in chatjs
          and "function extractStory" in chatjs and "function intentStory" in chatjs
          and "function semClause" in chatjs and "function fuzzyNameIn" in chatjs)
    check("draft card: drop line / confirm / discard / undo",
          "act: 'story_drop_line'" in chatjs and "act: 'confirm_story'" in chatjs
          and "act: 'discard_story'" in chatjs and "act: 'undo_story'" in chatjs)
    check("confirm writes through FinApp, draft persists on the chat message",
          "F.applyBaseChanges" in chatjs and "F.undoBaseStory" in chatjs
          and "if (res.storyLines) bm.storyLines = res.storyLines;" in chatjs
          and "state.base" not in chatjs)
    check("owed tracker: people/entries/balance + live = total hint",
          "function owedBal" in js and "function owedExprHint" in js
          and "function delOwedPerson" in js and "function delOwedEntry" in js)
    check("v72.48 (user: 'allow to export a statemtn of account in pdf for each of the owed person entry, one soa per person'): each owed person's card exports a STATEMENT OF ACCOUNT as a PDF — one per person: chronological entries (date, description, signed amount, running balance) + the closing direction (owes you / you owe / settled); a hand-rolled PDF 1.4 writer (base-14 Helvetica, NO external library — the app stays offline) with pure soaRows/soaPdf the smoke verifies",
          "function soaRows" in js and "function soaPdf" in js
          and "function exportOwedSoa" in js and "data-ow-soa=" in js
          and "application/pdf" in js and "%PDF-1.4" in js and "%%EOF" in js
          and "jspdf" not in (js + chatjs + html + aijs))
    check("v72.49 (user: 'in owed tab in \"i paid for them\" and \"they paid for me\", add field for \"mine\", \"theirs\", \"total\" ... follow the same logic for \"they paid for me\"' + '-remove \"no account\" default is cash always' + 'T = the total for both of us; with no split, theirs or mine is filled, not total alone'): the SPLIT — Total = the total for BOTH (an aid that fills a missing share; TOTAL ALONE is not an entry → alert in both directions); a no-split entry = the single share (ipf: theirs, tpf: yours — the old behavior, no migration). YOURS always files to the ledger (ipf on the picked account — Cash cash_out / card card_charge, the Add-sheet rule — under the picked Category, now shown for ipf; tpf on Cash as before); the owed entry carries the debt side: ipf = THEIRS, tpf = YOURS (user-confirmed: the debt is your share; theirs in tpf is reference-only, never recorded); all three require Total = yours + theirs (±0.01); tpf theirs-only → alert; the 'no account' option is GONE (Cash is always the default, so the ipf mine part always files); an edit that would zero the owed part is blocked; legacy payloads (amt only) keep the old reading",
          "function owedSplit(dir, T, M, Th)" in js
          and 'class="oent-mine"' in js and 'class="oent-theirs"' in js
          and "Mine (\\u20b1)" in js and "Theirs (\\u20b1)" in js and "Total (\\u20b1)" in js
          and "Fill in yours, theirs, or the total for both." in js
          and "The total alone is for both of you" in js
          and "Total must equal yours + theirs" in js
          and "A part cannot be bigger than the total." in js
          and "no account (note only)" not in js
          and "var ledger = isSplitDir ? ((dir === 'tpf') ? owed : mine) : 0;" in js
          and "tData.account = acc.split('::').pop() || 'Cash';" in js
          and "tData.kind = isCard ? 'card_charge' : 'cash_out';" in js
          and "ledger: (nextDir === 'tpf') ? r2(data.amt) : 0, err: ''" in js
          and "owedSplit: owedSplit" in js)
    check("v72.51 (user bug: 'when ipf, total of 1000 and theirs is 200, my part is not written in ledger'): the v72.49 T+Th gap — Total + Theirs filled, Mine left blank: owedSplit derived yours = total − theirs, but the writers re-read the RAW typed mine (0) and silently filed NOTHING (no txn, no money-log row, no account move); the form's raw-parts path was never smoke-driven (v72.49 exercised only the pure table + all-parts payloads). The derivation now lives in the writers: addOwedEntry derives the ipf mine before the ledger math (fixes the filed txn + the stored e.mine), updateOwedEntry files split.ledger (owedSplit's derived part, not the raw mine) and stores it as e.mine; the row hint + the edit prefill derive the part for PRE-FIX entries (total + amt(theirs), no mine stored) so old data reads right and an edit keeps the split",
          "if (dir === 'ipf' && !(mine > 0) && total > 0 && theirs > 0) mine = r2(total - theirs);" in js
          and "var ledger = isSplitDir ? split.ledger : 0;" in js
          and "if (nextDir === 'ipf' && ledger > 0) e.mine = ledger;" in js
          and "var ipfMine = Number(e.mine) || (e.dir === 'ipf' && e.total && Number(e.total) > (Number(e.amt) || 0) ? r2(e.total - (Number(e.amt) || 0)) : 0);" in js
          and "var preIpFMine = (preDir === 'ipf') ? (Number(ee.mine) || (ee.total && Number(ee.total) > (Number(ee.amt) || 0) ? r2(ee.total - (Number(ee.amt) || 0)) : 0)) : 0;" in js
          and "'72.51': [" in js)
    check("v72.52 (user: 'i want the stats in the ledger tab to consolidate records per cycle, not per month'): the Ledger tab's stat cards bucket by the CURRENT SALARY CYCLE (the v72.45 window anchored on the salary_day) instead of the calendar month — a record dated the 1st lands in the cycle that started on the 15th, and the cycle's own salary cash_in is excluded from the spend (the v72.45 rule, via cycleDataFor's received id). The donut filters txns by the cycle window (w.start..min(w.end, today)) and its heading carries the cycle's date range (cycleLabelFor). v73.75 retarget: the Spend-pace card (and its cycleDataFor-driven lines) is GONE — the donut is the Ledger tab's only stat card now",
          "function cycleLabelFor(w) {" in js
          and "if (d < w.start || d > hi) return; // v72.52: the cycle window, not the calendar month" in js
          and "if (cd.received && t.id && t.id === cd.received.id) return; // the cycle's salary is income, not spend (the v72.45 rule)" in js
          and "var cd = cycleDataFor(currentCycleMonth(b, todayISO()), b);" in js
          and 'id="donutRange"' in html and 'id="paceRange"' not in html
          and 'This cycle · by category' in html
          and "'72.52': [" in js)
    check("v72.53 (user: 'add a loading screen for fin.ai' — design C, coach + status ticker): the #boot overlay (Coach Fin's face via the #botFace symbol + name + cycling status line + INDETERMINATE bar — no fake percentages) is static HTML shown by default; hideBoot() fades it (.off class) when the first render lands on BOTH init() paths (IDB success + catch) and stops the ticker; a 4s safety timer in init() guarantees a stuck load can never trap the UI",
          'id="boot"' in html and 'id="bootStatus"' in html
          and ('<use href="#botFace"/>' in html.split('id="boot"', 1)[1].split('<div id="topbar"', 1)[0]
               or 'class="beyes"' in html.split('id="boot"', 1)[1].split('<div id="topbar"', 1)[0])  # v72.55: the face went inline so the pupils can dart
          and "waking up…" in html
          and "#boot.off{opacity:0;pointer-events:none}" in html
          and "animation:bootslide 1.1s ease-in-out infinite" in html
          and "function hideBoot() {" in js
          and "if (b) b.classList.add('off');" in js
          and "BOOT_MIN_MS - (Date.now() - bootT0)" in js  # the value itself is pinned by the v72.54/v72.55 checks
          and "function bootTicker() {" in js
          and "'waking up\\u2026', 'counting your numbers\\u2026', 'almost there\\u2026'" in js
          and "bootTicker();" in js and "setTimeout(hideBoot, 4000);" in js
          and "hideBoot(); // v72.53: the first render is in — the splash fades" in js
          and "hideBoot(); // v72.53: even a failed load must not trap the user on the splash" in js
          and "hideBoot: hideBoot" in js and "bootTicker: bootTicker" in js
          and "'72.53': [" in js)
    check("v72.54 (user: 'how bout 1sec' — the splash was a flicker on a warm boot): hideBoot holds the overlay for a minimum display time (BOOT_MIN_MS) before the fade, so a fast boot still shows the coach; slow boots are unaffected (the floor only extends, never shortens)",
          "var bootT0 = Date.now();" in js
          and "'72.54': [" in js
          and "bootNow: function () { return Date.now() - bootT0; }" in js)
    check("v72.55 (user: 'what if i make it 3 seconds, i only ever open it a few times a day tho? and can we make coach fins eyes move during boot'): the splash floor goes 1s -> 3s (BOOT_MIN_MS; v73.7 trimmed it to 2s — pinned there) and Coach Fin's pupils dart around during the splash — the splash face is an INLINE copy of #botFace (a <use> shadow tree can't be animated from here) with the two pupils in one .beyes group on a CSS keyframe loop that STOPS on the .off fade (and under prefers-reduced-motion)",
          "var BOOT_MIN_MS = 1500;" in js  # v73.8: 2000 -> 1500 (user: 'boot screen change to 1.5 now from 2')
          and "'72.55': [" in js
          and "class=\"beyes\"" in html
          and "#boot .bface svg .beyes{animation:bootlook 3.4s ease-in-out infinite}" in html
          and "#boot.off .bface svg .beyes{animation:none}" in html
          and "@keyframes bootlook{" in html
          and "#boot .bface svg .beyes{animation:none}" in html  # the reduced-motion kill
          and html.split('id="boot"', 1)[1].split('<div id="topbar"', 1)[0].count('cx="27.2"') == 1  # the inline face carries the real pupil geometry
          and html.split('id="boot"', 1)[1].split('<div id="topbar"', 1)[0].count('cx="39.2"') == 1)
    check("v72.56 (user: 'can we add that moving eyes in all icons of coach fin inside the app?'): the darting eyes live INSIDE the #botFace symbol (SMIL animateTransform — page CSS can't reach a <use> shadow tree, but SMIL is cloned into every instance), so the coach note avatar, chat avatar and FAB all dart on the same 3.4s cadence as the splash; SMIL can't honor prefers-reduced-motion natively, so init() strips the animateTransform from the symbol (the shadow trees live-sync, so all instances go still)",
          html.count('<use href="#botFace"/>') == 3  # the three in-app faces
          and "<g class=\"beyes\">" in html.split('id="botFace"', 1)[1].split('</symbol>', 1)[0]
          and "animateTransform" in html.split('id="botFace"', 1)[1].split('</symbol>', 1)[0]
          and 'dur="3.4s"' in html.split('id="botFace"', 1)[1].split('</symbol>', 1)[0]
          and "matchMedia('(prefers-reduced-motion: reduce)').matches" in js
          and "document.querySelector('#botFace animateTransform')" in js
          and "if (sym) sym.parentNode.removeChild(sym);" in js
          and "'72.56': [" in js)
    check("v73.0 (user: 'do all them' — the major upgrade, release 1 of 4): Coach Fin has a MOOD — worried brows + happy closed-eye arcs live inside the #botFace symbol (display:none by default); renderMood() flips display on the symbol's light-DOM children so the <use> shadow clones live-sync (all three in-app faces change together); the mood is decided by computeMood() (a card over 70% of its limit, or the current salary cycle projected to end negative -> worried; a good moment — salary logged / card prepaid — flashes happy for a beat); renderMood rides every RENDER_BY_KEY data key; the hero free-cash number counts up from its PREVIOUS value and the sparkline marks today with a halo",
          '<g class="mood-worried" style="display:none">' in html
          and '<g class="mood-happy" style="display:none">' in html
          and html.split('id="botFace"', 1)[1].split('</symbol>', 1)[0].count('mood-worried') == 1
          and html.split('id="botFace"', 1)[1].split('</symbol>', 1)[0].count('mood-happy') == 1
          and "function computeMood() {" in js
          and "function renderMood(force) {" in js
          and "function happyMoodFlash(ms) {" in js
          # v73.5: the flip is via style.display, NOT setAttribute('display') —
          # the groups carry an inline style="display:none" and inline styles
          # beat the SVG presentation attribute in the cascade, so the attr
          # flip (v73.0) was a no-op and the moods never rendered on a phone.
          and "w.style.display = m === 'worried' ? '' : 'none'" in js
          and "h.style.display = m === 'happy' ? '' : 'none'" in js
          and "if (readUtilMax() > 70) return 'worried';" in js
          and "if (c && c.projectedNet < 0) return 'worried';" in js
          # v73.33: renderRecap left every key, so the "renderMood, render*"
          # count is now 1 (txn: …renderMood, renderPlans]) — the plan key is
          # the only one still ending in bare "renderMood]".
          and js.count("renderMood, renderPlans, reconRender]") == 1  # v73.73: the txn key gains the Reconcile render
          and js.count("renderMood, reconRender]") == 3  # v73.74: snap/adj/ui ALSO end in reconRender — the boot path emits 'ui' (setTab emits nothing), so the Reconcile card must repaint on ui or it never appears at boot (the boss's phone: v73.73 shell, card invisible); a base save (snap) or a reconcile save (adj) must repaint it too
          and "if (!editId && (kind === 'cash_in' || kind === 'card_payment')) happyMoodFlash(1800);" in js
          and 'class="spark-today"' in js
          and "'73.0': [" in js)
    check("v73.1 (user: 'do all them' — the major upgrade, release 2 of 4): the RECURRING ENGINE — plans repeat monthly | weekly | annual (the form's checkbox became a select; addPlan's monthly-only guard became an allow-list; planOccurrences grows shiftWeek/shiftYear: weekly projects 8 ahead, annual 2, monthly keeps the v68 3); the detector is a PURE exported fn (detectRecurring — the smoke drives it with seeded ledgers) that keeps the v68 core (same merchant key + amount in >=2 months over the last 3, already-planned out) and grows a brain: category fallback for unlabeled txns, a +/-5% amount band (was +/-10%), and day-gap cadence (median 6-8d -> weekly); the coach row + make-plan action + the chat chip all carry the detector's repeat",
          "<select id=\"p_repeat\">" in html
          and "<option value=\"weekly\">Every week</option>" in html
          and "<option value=\"annual\">Every year</option>" in html
          and "function shiftWeek(iso, k) {" in js
          and "function shiftYear(iso, k) {" in js
          and "function detectRecurring(txns, plans, todayISOStr) {" in js
          and "var recurringGuess = detectRecurring(state.txns, state.plans, today);" in js
          and "var rep = ['daily', 'weekly', 'monthly', 'annual'].indexOf(data.repeat) >= 0 ? data.repeat : null;" in js  # v73.14: daily joined the allow-list
          and "if (med >= 6 && med <= 8) rep = 'weekly';" in js
          and "detectRecurring: detectRecurring" in js
          and "planOccurrences: planOccurrences" in js
          and "repeat: parts[2] || 'monthly'" in js
          and "'73.1': [" in js)
    check("v73.2 (user: 'do all them' — the major upgrade, release 3 of 4): the MONEY PULSE — Home opens with last month in one card (in vs out split bar, top-3 spends, the coach's deterministic one-liner, the pinned lesson) and tapping it opens the full recap sheet (#recapSheet) where a LESSON can be pinned for next month (localStorage, keyed by month — readLesson/pinLesson); the DUE-DAY RADAR: a 'coming due' strip on Home shows the next 14 days of plan occurrences + the card prepay (renderDueStrip), and a card between 30% and 70% of its limit gets a coach nudge (over 70% is the v73.0 worried face); recapData is a PURE exported fn (the smoke drives it with a seeded ledger — in = cash_in, out = spend per the v72.44 rule, card_payment is not spend)",
          # v73.33: the HOME recap card is GONE (boss: 'remove the recap card
          # on home') — the sheet + lesson pin stand alone, so the card's ids
          # are asserted absent now
          'id="recap"' not in html and 'id="recapBody"' not in html and 'id="recapOpen"' not in html
          and 'id="recapSheet"' in html and 'id="recapLesson"' in html and 'id="recapPin"' in html
          and "function recapData(txns, month, plans) {" in js
          and "function renderRecap() {" in js
          # v73.14: the due strip was REMOVED (Home slim) — the pin now asserts its absence
          and 'id="dueStrip"' not in html and "function renderDueStrip() {" not in js
          and "function pinLesson(month, text) {" in js
          and "function readLesson(month) {" in js
          and "recapData: recapData" in js and "pinLesson: pinLesson" in js and "readLesson: readLesson" in js
          # v73.23: the 30% nudge guard line was removed with the nudge block — the v73.23 check asserts its absence
          # v73.14: the strip's 14-day window string left with the strip — the recap sheet pin stands in
          and "function openRecap() {" in js
          and "'73.2': [" in js)
    check("v73.14 (user: 'rename it to just Coming up' + 'the home tab is so full of info?' + the Fin AI backlog 'repeatable entries'): (1) the Money tab's 'Plans · coming up' heading is now 'Coming up'; (2) Home slim — the due strip is GONE (it previewed the Coming-up list two taps away) and the two AI cards are MERGED: the coach's note is the opening block (#coachNoteBlock) INSIDE the #coach card, so Home reads as one coach voice; (3) REPEATABLE ENTRIES — the repeat select gains 'daily', the form gains a count field (visible only when a repeat is picked; blank = the old window), the plan row carries count + overrides, and the 3-scope model (boss-confirmed) lands in resolveOccurrence: 'just this one' = an exact-date fork, 'this one and after' = applyFrom, 'all' = applyFrom at the series' first occurrence, skip hides the occurrence; (4) the per-occurrence edit sheet (#planEditSheet) — name/amount/date pre-filled from the RESOLVED occurrence + the scope select + skip-this-occurrence + explicit delete-whole-plan; forked dates wear an 'edited' pill; (5) the coach's math (insightsData week items + month plans + the Plan-due rows) reads RESOLVED occurrences, so forks and skips change what the coach says",
          '<h2>Bills &amp; plans</h2>' in html and 'Plans · coming up' not in html  # v75.43 retarget: Bills & plans  # v73.96: the heading is now "Committed" (the v73.14 "Coming up" rename is superseded)
          and 'id="coachHead"' in html and 'id="coachSub"' in html and 'id="coachNote"' not in html
          and 'id="dueStrip"' not in html and 'id="dueBody"' not in html
          and 'id="coachNoteBlock"' not in html
          and '<option value="daily">Every day</option>' in html and 'id="p_count"' in html and 'id="p_countWrap"' in html
          and "function resolveOccurrence(p, dateISO) {" in js
          and "var cnt = Math.floor(Number(p.count));" in js
          and 'id="planEditSheet"' in html and 'id="pe_scope"' in html and 'id="peSkip"' in html and 'id="peDeleteAll"' in html
          and "function openPlanEdit(planId, dateISO, mode) {" in js  # v75.05: + mode (Edit plan = the whole plan)
          and "function savePlanOccurrence() {" in js and "function skipPlanOccurrence() {" in js
          and "data-editp" in js and "edited</span>" in js
          and "overrides: {}" in js
          and "'73.14': [" in js)
    check("v73.15 (user: 'the ui for coming up and the entries is so cluttered' — the mockup he approved): the Coming-up list renders SERIES, not projections — a recurring plan is ONE tappable row (name · 'Every <cadence> · next <date>' · count badge · amount 'each') that expands into occurrence sub-rows capped at 5 with '+N more…'; one-offs are plain rows with their own ✕; the 'recurring' pill is gone (the row IS the series), 'edited' survives on the head (any fork) and on the specific sub-row; the ✕ foot-gun left the list for series (delete-whole-plan lives in the edit sheet); the add form collapsed to the one-line '＋ Add a plan' trigger and now lives in #planSheet (bottom-sheet family); the v73.14 rows' unstyled .txn classes are replaced by the .plrow/.occ styles (the v18 ledger rework had deleted the old .txn CSS); the form's Amount label drops the '— number or quick sum' tail",
          'id="planSheet"' in html and 'id="planAddBtn"' in html and 'id="planAddClose"' in html
          and 'Add plan</button>' in html and '<h2>Bills &amp; plans</h2>' in html  # v75.75 retarget: + Add plan  # v75.43 retarget  # v74.66 retarget: the button reads New plan  # v73.96: the tab heading is "Committed" (was "Coming up")
          and 'id="planForm"' in html and 'id="p_amount"' in html
          and "number or quick sum" not in html
          and ".plrow{" in html and ".occwrap{" in html and ".chev{" in html
          and "function planHTML(p, opts) {" in js
          and "var OCC_CAP = 5;" in js and "'+N more'" not in js
          and "data-grp=" in js and "planOpen[" in js
          and "cls: 'plrow grp'" in js and "'plrow oneoff'" in js  # v74.66 retarget: the tidy row (cmRow) carries the plrow grp class  # v73.99: the one-off class is now the rowClsO ternary (paid → 'prow')
          and "data-delp" in js and "data-editp" in js
          and "openSheet('planSheet')" in js
          and "planHTML: planHTML" in js
          and "'73.15': [" in js)
    check("v73.17 (the plan-link chip — boss-approved): paying a plan is no longer a guess — the add form's fuzzy match (planLinkSuggestion, the findPaidTxn plan-branch rules as a pure pre-save function) offers a SUGGESTION chip; the boss's tap is the only thing that links (txn.planRef rides the record, so it syncs + survives reboots); findPaidTxn's plan branch reads the explicit link FIRST (deterministic — a linked payment can never be wrong-matched or missed), the fuzzy match stays as the fallback for old txns; the per-occurrence edit sheet shows its proof ('✓ Linked' vs 'Matched (auto-match)') with an Unlink that only breaks an explicit link (unlinkPlanTxn — the txn keeps its money); the chip's ref is dropped when it points at a dead occurrence (planRefAlive) but a saved link survives the fuzzy match drifting off",
          'id="planLinkChip"' in html and 'button.plchip' in html
          and "function planLinkSuggestion(payload, plans) {" in js
          and "function planRefAlive(ref) {" in js
          and "function unlinkPlanTxn(planId, dateISO) {" in js
          and "function updatePlanLinkChip() {" in js
          and "if (data.planRef) t.planRef = data.planRef;" in js
          and "t.planRef &&" in js and "String(t.planRef.planId) === String(kind.planId)" in js
          and "planId: p.id, date: od, name: nm, amount: am, dd: dd" in js
          and "planLinkSuggestion: planLinkSuggestion" in js
          and "unlinkPlanTxn: unlinkPlanTxn" in js
          and 'id="pePaidBy"' in html and 'id="peUnlink"' in html
          and "'73.17': [" in js)
    check("v73.20 (user: 'for card prepays in coach card, i wanted the design to be like that of the plans' + 'the chips in the plans are not clickable still' + rev 2: 'salary should be green its a good thing hehe, drop the due in salary due'): the PLAN-DUE design for every coach action row — the row is a plain list row (a div with data-digto) and the PILL CHIP on the right is the only button (prepay = red, plan due = severity-colored, salary = green); the v73.19 full-row dig-chip look is gone; the TAP FIX is structural — the row handler bails on e.target.closest('.rowchip') so the chip's tap is the chip's and the row's tap is the row's (no stopPropagation, no button-in-button); the salary row is cls 'ok' with tag 'Salary' (no 'due') and 'lands' copy",
          # the prepay/salary rows: plain row + the pill chip button (v73.23 added the nextCls var for next-cycle dimming)
          ("var nextCls = rw.nextCycle ? ' next' : '';" in js)
          and """'<div class="dig' + nextCls + ' ' + rw.cls + '" data-digto="money">'""" in js
          and """class="rowchip ' + rw.cls + '" data-' + rw.act + '="' + chipAttr(rw)""" in js
          # the plan-due chip wears the shared pill class (the design it gave)
          and """class="rowchip ' + rw.cls + ' plchip-inline" data-payplan=""" in js
          # the tap fix: the row handler bails on a chip tap
          and "if (e && e.target && e.target.closest && e.target.closest('.rowchip')) return;" in js
          # the v73.19 full-row-chip look is gone
          and "dig-chip" not in js and "dig.dig-chip" not in html
          # the salary row: green, tag "Salary", "lands" copy
          and "rows.push({ cls: 'ok', tag: 'Salary'," in js
          # v73.32: the amount is the TARGET cycle's (salT — today's or the
          # next payday's), not the current cycle's cy0.expected
          and "'Salary ' + money(salT.amt) + ' lands on the '" in js
          and "tag: 'Salary due'" not in js
          # the pill styling (severity variants)
          and ".rowchip{" in html and ".rowchip.warn{" in html and ".rowchip.bad{" in html
          and ".dig.ok{border-left-color:var(--ok)}" in html
          and "'73.20': [" in js)
    check("v73.21 (user: 'bump the tint to 5%' — the rowchip's hazy fill is a low-opacity tint of its own severity color; 12% read as a visible haze, 5% is barely-there): the .rowchip pill fill drops from rgba(...,.12) to rgba(...,.05) on all three severity variants (ok base, warn, bad); the border + text keep full severity color so the chip still reads red/amber/green",
          # the three severity variants now carry the 5% tint
          "background:rgba(55,211,155,.05);border:1px solid var(--ok)" in html
          and ".rowchip.warn{background:rgba(255,196,92,.05)" in html
          and ".rowchip.bad{background:rgba(255,107,107,.05)" in html
          # the 12% rowchip fills are gone (other .12 tints in the sheet are untouched)
          and ".rowchip.warn{background:rgba(255,196,92,.12)" not in html
          and ".rowchip.bad{background:rgba(255,107,107,.12)" not in html
          and "'73.21': [" in js)
    check("v73.22 (user: 'the plan rows still have unclickable chips' — the prepay/salary chips worked, the plan chips did not): v73.18 shipped the plan-chip handler ONLY as the window.FinApp export property, but the renderCoach wiring loop calls a BARE payPlanChip(...) — unresolvable in IIFE scope, so every plan-chip tap threw ReferenceError (the chip looked dead). The body now lives in scope as a real function; the export references it (the smoke's F.payPlanChip path is unchanged)",
          # the in-scope definition (the bare call in the wiring loop resolves)
          "function payPlanChip(attr) {" in js
          # the export references the in-scope function (no second inline copy)
          and "payPlanChip: payPlanChip," in js
          and "payPlanChip: function (attr)" not in js
          # the wiring loop still calls the bare identifier
          and "payPlanChip(b.getAttribute('data-payplan'));" in js
          and "'73.22': [" in js)
    check("v73.23 (boss-approved mockup: the coach card row redesign): (1) the prepay rows are renamed 'Prepay · <card>' (the 'Card' is dropped) and only show within 10 days BEFORE the prepay date (prepayWindow); (2) once the prepay date has passed, 'Card payment · <card>' rows take over for the 10 days AFTER (cardPayWindow, the card's live balance — the boss's Q1 answer: balance, not statement); (3) the plan window widens 7 -> 10 days; (4) the 30% util nudge row, the Salary-cycle/cycle-burn rows, and the 'Partly handled' prepay row are GONE (the per-card chip carries the live remainder); (5) the clutter fix = GROUPED sections — rows carry a group field and render under a tappable header (data-coachgrp) that folds/unfolds (coachGroupOpen), the header total is this-cycle-only; (6) a plan row whose due date lands in the NEXT salary cycle is flagged nextCycle -> dimmed + badged + a divider; (7) the 'On repeat' line is cycle-scoped (only recurring plans with unpaid occurrences in the current cycle, 'owed this cycle')",
          # (1) the prepay window + the renamed tag
          "var prepayWindow = d.prepayAmt > 0 && d.prepayIn >= 0 && d.prepayIn <= 10;" in js
          and "tag: 'Prepay · ' + c.name" in js
          and "Card prepay · " not in js
          # (2) the card-payment tag (the window moved to the DUE date in v73.24)
          and "tag: 'Card payment · ' + c.name" in js
          and "prepayDaysAgo: prepayDaysAgo, prepayAmt: prepayAmt," in js
          # (3) the plan window (v73.23: 7 -> 10 days; v73.27: the overdue
          # branch added for dd < 0; v73.68: the forward window is now
          # today..cycEnd — the 10-day line is DEAD, retargeted to the
          # cycle-window line below)
          and "if (u2.dd >= 0 ? (cycEnd ? u2.date <= cycEnd : u2.dd <= 20) : true) urgent.push(u2);" in js
          # (4) the removed rows are GONE (assert on the row-TEXT markers, not
          # the words — the words still appear in a comment + the SHELL_NOTES
          # copy, which is fine; the ROW code is what must be gone).
          # v73.26: the "Partly handled — " assertion is REMOVED — the plan
          # partial row (v73.26) reintroduces that text for PLANS (the prepay
          # "Partly handled" row is still gone; only the plan one is back).
          and "the 30% nudge" not in js
          and "Cycle burn" not in js
          # (5) the grouped render (the clutter fix)
          and "var coachGroupOpen = {}" in js
          and "data-coachgrp=" in js
          and "data-coachgrpbody=" in js
          and ".grp{" in html and ".grp-body{" in html
          # (6) the next-cycle distinction (dim + badge + divider)
          and "nextCycle: uNext" in js
          and "cyc-badge" in html and "cyc-div" in html
          and "Next cycle · from " in js
          # (7) the cycle-scoped 'On repeat' line
          and "owed this cycle." in js
          and "'73.23': [" in js)
    check("v73.24 (boss: 'the card payment dues on the 5th arent showing in the coach card rows'): the card-payment rows were keyed off the PREPAY date (the 30th) — they only appeared 1-10 days AFTER it, so on the 5th (when the bill is actually due) the coach card showed nothing. Now they follow the DUE date: cardPayWindow = cc.dueIn in [0,10], the row text says 'due <today/tomorrow/in N days>', the chip is dated at the due date, and the row is red when the due date is within 2 days (matching the prepay rows' urgency)",
          "var cc = d.ccDue;" in js
          and "var cardPayWindow = !!(d.s && d.s.cards && d.s.cards.length);" in js
          # v73.88 retarget: the cycle data local is `cd` (cardDueData), not
          # the old `cc` (ccDue) — the due-text line moved with it
          and "var dueTxt = cd.dueIn === 0 ? 'today' : (cd.dueIn === 1 ? 'tomorrow' : 'in ' + cd.dueIn + ' days');" in js
          # v73.29: the row amount is the card's manual "due this cycle"
          # (c.due) when set, else the live balance — the string moved to a
          # local `amt`; the roll-over text is the new hasNext branch.
          # v73.31: `amt` is the manual due MINUS the card's own payment
          # logged after the cutoff (the statement window) — paying the due
          # drops the row; the roll-over (balance − amt) is next cycle.
          # v73.88 (the CC cycle model): the row amount is now the PER-CARD
          # auto due (cardDueData: balance minus next-cycle charges, or the
          # due_override when set) — the old manualDue/paidBy lines are
          # gone; the row shape (kind cardpay, amt, nextAmt, the prepay
          # payload, the roll-over text) is unchanged.
          and "var amt = cd.due;" in js
          and "var nextBal = r2(Math.max(0, c.balance - amt));" in js
          and "var text = cardDueWhen(cd.dueIn);" in js  # v74.99: the bill row says only when it is due (was 'Statement due … rolls to next cycle')
          and "return n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : 'Due in ' + n + ' days';" in js  # v74.99
          and "act: 'prepay', payload: { amount: amt, date: cd.dueDate, day: cd.due_day, card: c.name }" in js
          and "rows.push({ cls: cd.dueIn <= 2 ? 'bad' : 'warn', group: 'cards', kind: 'cardpay'" in js
          and "'73.24': [" in js)
    check("v73.25 (boss: 'collapse the coach card rows by default'): the grouped coach-card sections (Cards, Plans) now render COLLAPSED by default — the header shows the group label + this-cycle total + count, the body is hidden until the boss taps the header to expand. The fold state still lives in coachGroupOpen (re-renders keep the boss's choice); the default flipped from open (coachGroupOpen[g] !== false) to closed (coachGroupOpen[g] === true).",
          "var open = coachGroupOpen[g] === true; // v73.25: default CLOSED (boss: collapse by default)" in js
          and "'73.25': [" in js)
    check("v73.26 (boss-approved mockup: 'partial payments in plans'): the 50% single-entry plan threshold is replaced by ACCUMULATION — all txns matching an occurrence (±2 day window + name word, or an explicit planRef link) sum toward the plan amount, any positive amount counts, 100% = done. Coach card: 0 < sum < 100% gets a 'Partly handled' row (warn, yellow chip = live remainder, tap → Add sheet prefilled with the REMAINDER + pre-linked); sum ≥ 100% renders NO row (the v73.18 'Handled' row is gone — the Coming-up pill + edit sheet carry the proof). The 'On repeat' sub-line and the cycle plan deduction both run on the LIVE REMAINDER (plan amount − logged), so a partial payment shrinks them. findPaidTxn returns { amount: sum, date: last, count, linked } for plans; the pill reads the linked flag (a linked txn is the proof even when fuzzy entries sum in with it)",
          # (1) accumulation replaces the 50% single-entry threshold
          "if (amt >= 0.5 * pa && amt <= 2.5 * pa) out = t;" not in js
          and "var out = null, pSum = 0, pLast = null, pCount = 0;" in js
          and "pSum += amt; pLast = t; pCount++;" in js
          # (2) the explicit link counts regardless of amount (deterministic truth)
          and "if (linked && !out) out = t;" in js
          # (3) the plan row's three states: partial row / no row when done
          and "text: 'Partly handled — ' + money(paidAmt) + ' logged on '" in js
          and "r: money(rem) + ' left'" in js
          and "amount: rem }" in js
          and "text: 'Handled — '" not in js
          # (4) 'On repeat' + the cycle deduction run on the live remainder
          and "var rem = r2(Number(am) - (Number(pp && pp.amount) || 0));" in js
          # (5) the pill reads the linked flag
          and "var linked = !!paid.linked;" in js
          and "'73.26': [" in js)
    check("v73.27 (boss: 'if the plan is still not paid past due date, keep it showing'): an UNPAID plan occurrence that has passed its due date no longer vanishes — it shows as a red 'Overdue' row ('N days past due') and stays until paid (then it drops out like any handled one). The forward 10-day window is unchanged (due today..+10); the new branch is the overdue one (dd < 0, nothing logged). planAllDates() exposes the whole series (past + future) so past occurrences are reachable — planOccurrences() is a forward window (first >= today) and would never yield them. A partially paid overdue occurrence still shows the 'Partly handled' row (the partial state wins over the overdue one); a fully paid one renders no row. The chip is the same pay_plan action (prefilled + pre-linked).",
          # (1) the whole-series helper (past + future; planOccurrences is forward-only)
          "function planAllDates(p) {" in js
          # (2) the overdue occurrences are pulled in (dd < 0 stays, no
          # horizon) — v73.68 retarget: the forward side of the same
          # condition is now today..cycEnd (the 10-day window is dead)
          and "if (u2.dd >= 0 ? (cycEnd ? u2.date <= cycEnd : u2.dd <= 20) : true) urgent.push(u2);" in js
          and "(p.repeat ? planAllDates(p) : [String(p.date)])" in js
          # (3) the Overdue row (bad, 'N days past due', pay_plan chip)
          and "tag: 'Overdue'" in js
          and "' day' + (odays === 1 ? '' : 's') + ' past due.'" in js
          # (3b) SUPERSEDED by v73.56: the fuzzy window (±2 day AND the
          # overdue [due-2, +inf) widening) is GONE — an occurrence is paid
          # only by an explicit planRef link (the chip's tap). The v73.56
          # check pins the kill; see it below.
          and "if (dd > 2) return;" not in js
          and "if (dd < -2 && String(kind.date) >= (d && d.today || todayISO())) return;" not in js
          # (3c) the cycle deduction + 'On repeat' run on the WHOLE series
          # (planAllDates), so an overdue occurrence in the cycle still counts
          and "planAllDates(p).forEach(function (od) {" in js
          # (4) the forward window is unchanged (due today..+10)
          and "var pw2 = u.dd === 0 ? 'today' : (u.dd === 1 ? 'tomorrow' : 'in ' + u.dd + ' days');" in js
          and "'73.27': [" in js)
    check("v73.28 (boss: 'add an option to skip the plan due'): a SKIP chip on every plan-due / partly-handled / overdue row — a ONE-OFF skip (boss-confirmed): it writes the same exact-date skip-override the edit sheet's 'Skip this occurrence' button writes, so every existing consumer agrees for free (the coach row vanishes, the cycle deduction + 'On repeat' line drop it, the Coming-up list hides it, the next occurrence is untouched). Undoable from the snack (the override is deleted, the row returns). The chip is a real <button> inside the row's .dg-r span (the row stays a DIV — a <button> inside a <button> is invalid HTML5, the v73.18 rule).",
          # (1) the in-scope handler (the wiring loop calls the bare identifier)
          "function skipPlanChip(attr) {" in js
          # (2) the export references the in-scope function (no second inline copy)
          and "skipPlanChip: skipPlanChip," in js
          and "skipPlanChip: function (attr)" not in js
          # (3) the wiring loop (v73.58: the chip opens the skip/move
          # chooser — the skip path INSIDE is skipPlanChip verbatim; the
          # v73.58 pin asserts the chooser wiring)
          and "openSkipChooser(parts[0], parts[1]);" in js
          # (4) the chip renders on the pay_plan row (next to the pay chip)
          and "data-skipplan=" in js
          and "class=\"rowchip skipchip\"" in js
          # (5) the skip writes the SAME override shape the edit sheet uses
          # (v73.54: + skippedAt — the by-when record the plans list shows;
          #  v73.63: + was — the fork the skip sits on, restored on undo)
          and "ov[pdate] = { skip: true, skippedAt: Date.now(), was: prev };" in js
          # (6) the CSS (the quiet neutral pill)
          and ".skipchip{" in html
          # (7) the .dg-r becomes a flex row (pay chip + skip chip side by side)
          and ".dig .dg-r{flex:0 0 auto;font-weight:700;font-size:12.5px;color:var(--mut);white-space:nowrap;display:flex;align-items:center;gap:8px}" in html
          and "'73.28': [" in js)
    check("v73.29 (boss: 'the maya cc due on oct 5 is fully paid but a partial 1,080.30 still shows — move that to the next cycle'; 'the aribank due is 6,122.29 but the row shows more'): the card-payment row's amount is now the card's OWN 'due this cycle' when it is set, else the live balance; whatever balance sits ABOVE the due is the NEXT CYCLE's bill: it rides nextAmt (the row is still DUE NOW — it counts in the Cards total), is named in the row text, and the header sub-line surfaces it (money + ' next cycle'). v73.88 retarget: the manual due field became the due_override and the row amount is the per-card auto due (cardDueData) — the roll-over/nextAmt/roll-over-text shape is unchanged.",
          # (1) the manual due field rides the snapshot card (null = auto)
          "due: c.due != null ? Number(c.due) : null" in js
          # (2) the row amount = the per-card cycle due (v73.88); the
          # roll-over (balance − amt) is the next-cycle amount.
          and "var amt = cd.due;" in js
          and "var nextBal = r2(Math.max(0, c.balance - amt));" in js
          # (3) the roll-over rides nextAmt + the roll-over text
          and "nextAmt: nextBal" in js
          and "nextAmt: nextBal" in js  # v74.99: the roll-over left the line; it still rides nextAmt for the header count
          # (4) the Cards header sub-line surfaces the next-cycle roll-over
          and "(dueN || grow.length) + ' due';" in js  # v75.00: the Cards header is just the count (was bills / prepays / next cycle)
          # (5) the editor: the card-only due column + its read-back
          and "data-r=\"due\"" in js
          and "due: (kind === 'card' && di && String(di.value || '').trim() !== '') ? numVal(di, true) : null" in js
          and "'73.29': [" in js)
    check("v73.31 (boss: 'when i pay for the due only, the remaining 4k+ shows immediately in the row as if its also due in oct 5'): paying the due must DROP the row, and the roll-over must be balance − amt. v73.88 retarget: the per-card cycle model subsumed the v73.31 paidBy netting — the due is cardDueData's auto due (the bill frozen at the last billing cut; a payoff moves the live balance, so paying the due drops amt to 0 and the row disappears via the v73.30 amt <= 0.004 gate), and the roll-over is balance − amt unconditionally.",
          # (1) the row amount = the per-card cycle due (v73.88)
          "var amt = cd.due;" in js
          # (2) paying the due drops the row (the v73.30 gate)
          and "if (amt <= 0.004) return;" in js
          # (3) the roll-over = balance − amt (NOT balance − the static due)
          and "var nextBal = r2(Math.max(0, c.balance - amt));" in js
          and "'73.31': [" in js)
    check("v73.32 (boss: 'the salary row in coach card is not showing even if its within 10 days already, it should show up as early as the 5th since the salary is every 15th'): the row now targets the NEXT upcoming payday — a cycle STARTS on its payday, so the current cycle's payday is always on/before today and the old sIn <= 2 window could only ever fire on payday itself — and shows from 10 days out (the 5th for a 15th payday); same green row + chip look, the amount comes from the target cycle (its overrides apply)",
          # the old 2-day window is gone (it could only ever fire on payday itself)
          "sIn >= 0 && sIn <= 2" not in js
          # payday-today (unreceived) still shows immediately
          and "if (sIn === 0 && !cy0.received) {" in js
          # the next payday is computed from the current one + 1 month
          and "var nd = parseISO(cy0.end); nd.setDate(nd.getDate() + 1);" in js  # v74.10 successor: the next payday = the day after the cycle (clamped paydays)
          # the widened window: 1..10 days out
          and "if (sInN >= 1 && sInN <= 10) {" in js
          # the target cycle's own data (expected salary + received check)
          and "var cyN = cycleDataFor(nextISO.slice(0, 7), state.base);" in js
          and "if (cyN && cyN.expected > 0 && !cyN.received) {" in js
          # the row itself is unchanged (green, tag Salary, lands copy)
          and "rows.push({ cls: 'ok', tag: 'Salary'," in js
          and "'73.32': [" in js)
    check("v73.37 (boss: 'remove the plan due row in hero card for this cycle. keep it for the next cycle peek, and expandable to the specific plan dues'): the hero's CYCLE BLOCK — THIS cycle is now just the window + net (the old hero number: the Plans row is NOT rendered, the math still nets it out); the NEXT cycle peek KEEPS the Plans row and it is now a TAP TARGET that expands the specific plan dues as sub-rows (resolved amounts: a fork shows its forked value, paid/skipped never appear), capped at 5 with '+N more…'. The v73.36 carry-over math + the With/Without salary survival toggle stand; v73.35's card-dues removal stands; the coach card's cardpay rows keep their own manual-due math (v73.29/30/31)",
          # the block still lives in the hero (index) + the pure math (app)
          'id="cycleBlock"' in html and "renderCycleBlock();" in js
          and "function cycleProjection(mode, salMode, off) {" in js  # v75.47 retarget: any cycle ahead
          # the v73.34 window-aware dues helper is GONE (double-count removed)
          and "function cardDuesInWindow(cd, mode) {" not in js
          # the defaults: This cycle, no peek content, no salary toggle,
          # the plans expansion closed
          and "cycleMode: 'this'" in js and "peekMode: 'with'" in js
          and "cbPlansOpen: false" in js
          and "mode === 'next' ? 'next' : 'this'" in js
          # This cycle is ALWAYS with-salary (the Without mode is next-only)
          and "var withSal = (mode === 'this') ? true : (salMode !== 'without');" in js
          # the v73.36 carry-over math: carry = this cycle's net (free − this
          # window's plans); this net = carry; next net = carry + salary
          # (with/without) − next window's plans
          and "var thisNet = r2(free - planWindowTotal(thisCd).total - heldS);" in js  # v74.65 retarget: the Saving-for set-aside comes off too
          and "var carry = (mode === 'next') ? thisNet : 0;" in js
          and "r2(carry + salAdded - planTotal - potW.total - evN.amt);" in js
          # ONE helper computes both windows' plan totals + the breakdown
          # (the carry, the peek's deduction, and the expanded sub-rows all
          # come from the same items — no drift)
          and "function planWindowTotal(cd) {" in js
          and "items.push({ planId: p.id, partial: !!pp, name: nm, date: od, amount: rem, edited: !!(ro && ro.edited) });" in js
          and "planItems: pw.items," in js
          # the OLD v73.35 next-cycle math (free + salary − plans, no carry)
          # is gone
          and "var net = (mode === 'this') ? r2(free - planTotal) : r2(free + salAdded - planTotal);" not in js
          # the render: the carry-over row is peek-only; the salary row is
          # GONE from the this-cycle block (only rendered inside the
          # mode === 'next' branch)
          and '<div class="lab ind">Carried over</div>' in js  # v75.48 retarget  # v75.47 retarget
          and "if (mode === 'next') {" in js
          and "the ' + ordinal(p.sday) + ' — in your free cash" not in js
          # v73.37: the THIS-cycle Plans row is GONE from the render (the
          # old non-expandable row markup — plain cbrow + 'Plans<small' —
          # is no longer emitted anywhere; the peek's row is cbplans)
          and "<div class=\"cbrow\"><div class=\"lab\">Plans<small>" not in js
          # v73.37: the peek's Plans row is the expandable tap target
          and 'id="cbPlansRow" role="button"' in js
          and "state.cbPlansOpen = !state.cbPlansOpen;" in js
          # the dues line item is gone from the block render
          and "Card dues<small>due in window</small>" not in js
          # the peek's toggle renders only in next mode
          and "(mode === 'next' && !p.salaryReceived ? '<div class=\"cbsegwrap\" id=\"cbSegSalaryWrap\"><div class=\"cbseg small\" id=\"cbSegSalary\"" in js
          # the hero sub is clean (the deduction line moved to the block) —
          # the EXACT old line is gone (the Free tile's own note is a
          # different string and stays)
          and "sub.push('− ' + money(d.planDeduct) + ' plans this cycle');" not in js
          and "cycleProjection: cycleProjection" in js
          and "'73.37': [" in js)
    check("v73.39 (boss: 'for the expanded plan dues, make the +x more... also expandable'): the peek's expanded Plans list — the '+N more…' row is now a TAP TARGET (cbPlansMoreRow, div[role=button], its own in-memory flag state.cbPlansMore defaulting collapsed): collapsed = first 5 items + the more-row; tapped = the FULL list (no cap, no more-row); tapped again = back to the 5-cap. The 5-cap slice now runs off a shown var (moreOpen ? items : items.slice(0,5)) and the old non-expandable more-row markup is gone",
          'id="cbPlansMoreRow" role="button"' in js
          and "state.cbPlansMore = !state.cbPlansMore;" in js
          and "cbPlansMore: false" in js
          and "var shown = moreOpen ? items : items.slice(0, 5);" in js
          and "shown.forEach(function (it) {" in js
          # the old static more-row (no id, not a tap target) is gone —
          # the single-quoted pin avoids the escaped-quote soup
          and '<div class="cbsub mut"><span class="sl">+' not in js
          and "'73.39': [" in js)
    check("v73.40 (boss: 'added new entries in ledger, hero free cash updated but Free at end of this cycle stayed old'): the cycle block's projection now reads the EFFECTIVE free (effectiveSnap — snapshot + the logged-ledger overlay) instead of the raw snapshot's cash.free, so 'Free at end of this cycle' moves the moment a ledger entry lands (the hero already did via insightsData → effectiveSnap; the block was the one straggler reading the stale base)",
          "var es = effectiveSnap();" in js
          and "var free = (es && es.cash) ? Number(es.cash.free) || 0 : 0;" in js
          # the old raw-snapshot read is gone
          and "var free = (state.snapshot && state.snapshot.cash) ? Number(state.snapshot.cash.free) || 0 : 0;" not in js
          and "'73.40': [" in js)
    check("v73.41 (boss: 'the plans in the money tab: the dates are not editable'): the occurrence edit sheet's date field is now WIRed — savePlanOccurrence reads pe_date and the scope decides how far the change reaches (this = move only that occurrence, following = shift the tail by the same days, all = re-anchor the series); the series is split into a raw template GRID (planGridDates) + a date-override resolver (planDateAt: move / accumulating shiftFrom-shiftDays), so a moved date lands where it belongs in the deduped+sorted list; a collision onto another occurrence's date is refused; a COUNTED series is now finite (N dates from the anchor, not N future dates forever); resolveOccurrence maps resolved dates back to grid-keyed overrides",
          "function planGridDates(p) {" in js
          and "function planDateAt(p, gridDateISO) {" in js
          and "var newDate = byId('pe_date').value || dateISO;" in js
          and "entry.move = newDate;" in js
          and "entry.shiftFrom = gridDate;" in js
          and "if (others[newDate]) {" in js
          and "planGridDates: planGridDates" in js and "planDateAt: planDateAt" in js
          and "todayISO: todayISO" in js
          and "savePlanOccurrence: savePlanOccurrence" in js
          and "'73.41': [" in js)
    check("v73.42 (boss: 'in money tab, reorder to: projection then coming up, remove the rest'): the summary tiles, Obligations card, and Sinking card are GONE (renderSummary/tile/renderObligations/renderSinking/ringSVG deleted, .tiles CSS cut); the obligations/sinking DATA is intact (snapshot + coach still read it). v73.75 retarget: the Projection card (and the #projAdj reset bar that lived inside it) is ALSO gone — the Money tab is just Coming up",
          'id="projAdj"' not in html
          and 'id="projection"' not in html
          and 'id="summary"' not in html
          and 'id="obligations"' not in html
          and 'id="sinking"' not in html
          and "function renderSummary" not in js
          and "function renderObligations" not in js
          and "function renderSinking" not in js
          and "function tile(" not in js
          and "function ringSVG(" not in js
          and 'class="tiles"' not in js
          and "function adjBar" in js  # v73.75: adjBar/resetAdj stay (exported; the smoke drives resetAdj) — the #projAdj host is gone
          and "snap: [renderCoach, renderInsights, seedAccounts, renderAddEmpty" in js)
    check("v73.44 (boss: 'move the oct15->nov14 below the this cycle, the date is not hidden by the toggle'): the cycle block's window label now sits BELOW the This/Next tag — .cbtitle is a column (flex-direction:column, align-items:flex-start) and .win lost its ellipsis, so on a narrow hero the toggle can no longer squeeze the dates",
          ".cbtitle{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0}" in html
          and ".cbtitle .win{color:var(--mut);font-size:12px;white-space:nowrap}" in html
          and "text-overflow:ellipsis" not in html.split(".cbtitle .win")[1].split("}")[0]
          and '<span class="win">' in js and "win + '</span></div>" in js
          and "'73.43': [" in js)
    check("v73.44 (boss: 'add the cards owed row and plan dues in this cycle, informational only — liquid deducted by the plans due and cards owed, then finally the free cash which should display the same amount as the big hero card number'): the THIS-cycle block renders the bridge rows Liquid / Cards owed / Other outflows / Plan dues / Free cash — the Free cash row is the hero's number (net = free − planShare, planShare = cyclePlanDeduction, one source), and Other outflows is the EXACT RESIDUAL (liquid − cardOwed − free) so the rows sum to the hero by construction (the overlay shifts free and liquid differently — card_charge moves free not liquid); the separate 'Free at end of this cycle' net line renders only for the peek now",
          'class="cbrow cbfree"' in js
          and "same as the hero number" not in js  # v74.33 (boss: 'remove same as the hero number'): the sub-label is gone, the row stays
          and "var otherOut = r2(liquid - cardOwed - friendOwed - free);" in js
          and "var planShare = r2(cyclePlanDeduction());" in js
          and "planShare: planShare," in js and "otherOut: r2(otherOut)," in js
          and "'<div class=\"cbrow cbfree\"><div class=\"lab ind\">Free at the end</div>" in js  # v75.48 retarget  # v75.47 retarget: Free at end of the cycle shown
          and ".cbrow.cbfree{margin-top:6px;padding-top:8px;border-top:1px solid var(--line)}" in html
          and "'73.44': [" in js)
    check("v73.45 (boss: 'build v73.45 — reset undo + confirm + audit row'): 'Reset to my numbers' is no longer a one-way door — (1) it opens confirmAsk naming the MEASURED free-cash move (rises/drops by ₱X, direction-aware — the move is measured by previewing the zeroed effectiveSnap, not derived from adj.free, because the overlay's net effect on free is a formula); (2) the confirmed reset files audit rows (k='r', category Adjustment, note 'reset to my numbers') in the money log — one per moved dimension, signed actual delta; (3) the toast carries an Undo that restores the pre-reset overlay AND removes the audit rows; (4) the root 1k-phantom fix: deleteTxn/saveTxnEdit no-op their overlay reversal when adjEmpty() (a reset already wiped it → no phantom delta); (5) the 'r' flavor survives imports (normalizeTxn) and its ✕ just drops the record (no override behind it to revert)",
          "var resetUndoState = null;" in js
          and "function resetAdj() {" in js and "confirmAsk('This makes ' + freeTxt + cardTxt" in js
          and "your free cash <b>rise by ' + money(dFree)" in js
          and "var preview = effectiveSnap();" in js and "state.adj = prev; // restore — the reset only happens on confirm" in js
          and "k: 'r'" in js and "reset to my numbers" in js
          and "var isAdj = e.k === 'a' || e.k === 'r';" in js
          and "if (!e || (e.k !== 'a' && e.k !== 'r')) return;" in js
          and "snackUndo" in js and "resetUndoState.rows.indexOf(x) < 0" in js
          and "function adjEmpty() {" in js
          and "if (!adjEmpty()) addAdj(txnAdj(t), -1);" in js
          and "if (opts && opts.splitDeferred ? opts.splitApplyAdj : !adjEmpty()) { addAdj(txnAdj(t), 1); addAdj(txnAdj(o), -1); }" in js
          and "e.k === 'a' || e.k === 'r') m.k = e.k;" in js
          and "adjEmpty: adjEmpty," in js and "resetAdj: resetAdj," in js
          and "'73.45': [" in js)
    check("v73.47 (boss: 'clicking to edit a plan, the x button doesnt work'): the edit sheet's ✕ handler was bound to #planEditClose — an id that does not exist in index.html (the button is #peClose) — so since v73.14 only a scrim tap closed the sheet; the binding now targets #peClose and the dead id is gone from app.js",
          'id="peClose"' in html
          and 'id="planEditClose"' not in html
          and "var peClose = byId('peClose');" in js
          and "byId('planEditClose')" not in js
          and "'73.47': [" in js)
    check("v73.49 (boss: 'i tried resetting live numbers, confirm and toast are there. but it didnt write in ledger'): the reset files its k='r' audit rows into state.moneyLog, but the 'adj' emit key never repainted renderMoneyLog — the rows existed in state yet the Ledger card stayed stale until an unrelated emit. renderMoneyLog is now on the 'adj' repaint list, so the audit rows show immediately on confirm (the smoke gate's old 'renders in the ledger' assertion called F.renderMoneyLog() BY HAND, which is why this wiring hole passed every gate)",
          "adj: [renderCoach, renderInsights, updateChargeHint, renderHero, renderMoneyLog, renderMood, reconRender]," in js  # v73.79 retarget: renderCcCards left every key with the CC card (boss: 'remove the card summary in the home tab'); v73.74: the adj key gained reconRender (a reconcile save zeroes the overlay — the card must repaint on 'adj')
          and "'73.49': [" in js)
    check("v73.50 (boss: 'make the toast persist until swiped'): the snack banner's 7s auto-hide is gone — snack() no longer schedules setTimeout(hideSnack, 7000); the banner lives until the swipe-up release (the pointerup path calls hideSnack), Undo, or a newer toast replaces it. The `ms` parameter stays for call-compat but is ignored",
          "snackTimer = null;" in js
          and "setTimeout(hideSnack, ms || 7000)" not in js
          and "if (released <= thr) { clearTimeout(snackTimer); hideSnack(); }" in js
          and "hideSnack: hideSnack, // v73.50: the swipe-dismiss path (smoke drives it)" in js
          and "'73.50': [" in js)
    check("v73.51 (boss: 'if theyre delete toast, swipe to hide. if theyre add toasts, hide after 10s (unless swiped)'): snack() takes a kind — kind === 'add' schedules exactly one 10s auto-hide (swipe/Undo still beat the clock: the pointerup path clears snackTimer, and Undo's onclick does too); the default kind (delete/nudge/error) schedules NO timer and persists until swiped. The add toasts tagged 'add': new ledger entry, new plan, new owed",
          "function snack(msg, undoFn, kind, label) {" in js  # v74.15 successor: optional button label
          and "snackTimer = setTimeout(hideSnack, ms);" in js  # v74.75 retarget (board 15b, boss-approved): 8 s with Undo, 4 s without — History keeps a missed change
          and "b.onclick = function () { clearTimeout(snackTimer); hideSnack(); undoFn(); };" in js
          and "}, 'add');" in js
          and "'73.51': [" in js)
    check("v73.52 (boss: 'when i log money in entry, i should be able to choose my cc accounts and that subtracts from my owed in that cc'): Money in on a CARD account is a PAYOFF — addSheetKind('moneyin'|'salary', 'CARD') = card_payment (owed − amt, free untouched, raw liquid − amt); on a cash account it is still cash_in. The Paid-with list is the SAME values in every mode (the pick survives a mode switch) — only the LABEL is mode-specific: in Money in the cards wear '· CC' so the payoff is legible. setAddMode re-seeds the list on every switch; the old 'Money in lands in a cash account' submit guard is gone; the deficit hint hides for a Money-in card pick (free is untouched — the hint would be a lie)",
          "if (mode === 'salary' || mode === 'moneyin') return type === 'CARD' ? 'card_payment' : 'cash_in';" in js
          and "var moneyin = addMode === 'moneyin';" in js
          and "esc(a.name + (a.type === 'card' && moneyin && !/\\bcc\\b|card/i.test(a.name) ? ' · card' : ''))" in js  # v75.43 retarget: no 'CC · CC'
          # v73.80 retarget: setAddMode's re-seed is now updateAddModeFields (the
          # field swap — the non-prepay branch still re-seeds f_account, the
          # prepay branch seeds f_payto/f_paywith); the v73.52 pin was the
          # direct seedAccounts() call.
          and "updateAddModeFields();" in js.split("function setAddMode")[1].split("function prefillAdd")[0]
          and "seedAccounts: seedAccounts, // v73.52" in js
          and "setAddMode: setAddMode, // v73.52" in js
          and "if (rawAcc.indexOf('CARD::') === 0) { el.style.display = 'none'; return; }" in js
          and "alert('Money in lands in a cash account" not in js
          and "'73.52': [" in js)
    check("v73.53 (boss: 'the cc payoff i make using the money in tab doesnt charge to my liquid because its from a cashback'): a Money-in CC payoff can be flagged 'From cashback' (t.cashback) — NEW money: owed − amt, free + amt (the debt it erased), raw liquid UNTOUCHED, card balance − amt (utilization follows). The plain payoff keeps the v72.42 rule (raw − amt, free untouched). The flag rides the ledger row (undo's record, e.cb), survives import, is set/kept/cleared on edit, and the row's visibility follows the Paid-with pick (Money in + card only)",
          "if (t.cashback) return { cash: 0, free: -amt, card: -amt, prepay: -amt, acc: t.account };" in js
          and "if (t.kind === 'card_payment') t.cashback = !!data.cashback;" in js
          and "if (t.kind === 'card_payment' && t.cashback) e.cb = true;" in js
          and "if (e.cb === true) m.cb = true; // v73.53" in js
          and "var cbRow = e.k === 'p' && e.cb;" in js
          and "function updateCashbackRow() {" in js
          and "updateCashbackRow: updateCashbackRow, // v73.53" in js
          and 'id="f_cashback"' in html
          and 'id="cashbackRow"' in html
          and "if (kind === 'card_payment' && cbk && cbk.checked) payload.cashback = true;" in js
          and "if (t && t.recordOnly) return 0; if (t.kind === 'card_payment') return t.cashback ? amt : 0;" in js  # v74.15 successor: record-only first
          and "'73.53': [" in js)
    check("v73.54 (boss: 'a label in the plans list whenever i skip a due, so i can unskip it later'): a skipped occurrence no longer vanishes from the plans list — it renders a RECORD row (the 'skipped' pill label + the ↺ button, both data-unskip) with the date it was skipped (skippedAt rides the override, stamped by both the coach SKIP chip and the edit sheet's skip button); tapping either removes the exact-date skip-override so the due returns to the coach card's plan due rows, the free-cash deduction, and the 'On repeat' line (all existing ro.skip consumers flip back); the series header counts its skips even when collapsed",
          # v73.63: both writers carry the `was` fork under the skip (the
          # undo restores it exactly) — the v73.54 shape pins retargeted.
          "ov[pdate] = { skip: true, skippedAt: Date.now(), was: prev };" in js
          and "ov[dateISO] = { skip: true, skippedAt: Date.now(), was: prev };" in js
          and "function unskipPlanOccurrence(planId, dateISO) {" in js
          # v73.63: the guard reads the resolved-keyed skip first, with a
          # grid-date fallback for legacy pre-v73.63 skips
          and "var kdate = ov[dateISO] && ov[dateISO].skip ? dateISO : planGridDateFor(p, dateISO);" in js
          and "skipped.push({ d: od, ro: ro });" in js
          # v73.59: the record row became a strikethrough CHIP in the history
          # strip — the unskip path rides data-unskip on the chip (the header
          # ↺ button keeps the v73.54 shape)
          and "x.skip ? ' data-unskip=\"' + p.id + '|' + x.d +" in js
          # v73.64: the header ↺ targets `firstSkip` (the earliest future
          # skip, or the most recent past one — the boss's Rent case)
          and "q2('[data-unskip]'" in js  # v74.66 retarget: the unskip path lives on the plan's sheet
          and "skipTotal + ' skipped</span>'" in js
          and "q1('[data-grp]', function () { openPlanDetail(" in js.split("function renderPlans")[1].split("function addPlan")[0]
          and "unskipPlanOccurrence: unskipPlanOccurrence, // v73.54" in js
          and "renderPlans: renderPlans, // v73.54" in js
          and "'73.54': [" in js)
    check("v73.55 (boss: 'after a plan occurrence is SKIPPED, the plan record is no longer editable nor deletable in the plans list'): the skip-override blocks nothing — the ✎ was rendered only when shown.length (skipping the next due emptied it, and v73.54's record rows made that state persistent) and the recurring header had NO ✕ at all (one-offs only). Now: the ✎ renders when shown OR skipped (targeting the skipped occurrence), the recurring header gains the plans-list ✕ (deletePlan already carried the Undo + tombstone), and the date-collision guard counts SKIPPED dates too (a skipped due moved onto another skipped date would collide in the lists)",
          # v73.64: the ✎ renders on `skipTotal` (past + future skips) and
          # targets `firstSkip` (the v73.55 `skipped.length`/`skipped[0]`
          # shape retargeted — past-only skips now keep the button too)
          "Edit plan</button>" in js  # v74.66 retarget: the ✎ moved off the row onto the plan's sheet (editD targets the skipped occurrence when nothing else is left)
          and "Delete plan</button>" in js  # v74.66 retarget: the ✕ moved onto the plan's sheet
          and "var r = planDateAt(p, g);" in js.split("collision: another occurrence")[1].split("if (others[newDate])")[0]
          and "'73.55': [" in js)
    check("v73.56 (boss: 'do 1' — kill the fuzzy match window, plus 'make the hero card this-cycle plan dues expandable just like next cycle'): (1) a plan occurrence is PAID ONLY by an explicit planRef link (the chip's tap) — the v73.26 name-word ±2-day branch and the v73.27 overdue [due-2, +inf) widening are GONE (the unbounded window had no floor, so previous months' payments or a logged matching amount summed toward the current occurrence and zeroed it — the due row vanished and the hero's free jumped back up by the full amount, the boss's 12k-rent incident); a payment logged without the chip simply doesn't count, the due row stays until the chip is tapped or the entry is edited and linked (the v73.17 design truth, now the ONLY truth); (2) the hero's THIS-cycle 'Plan dues' row is expandable exactly like the peek's — the v73.37/v73.39 machinery (cbPlansRow / cbPlansOpen / cbPlansMore) is shared: same id, same sub-rows from p.planItems, same '+N more…' second level, and the peek's expansion state follows the this-cycle row",
          # (1) the kill: no fuzzy branch left in findPaidTxn's plan path
          "if (!linked) return;" in js
          and "if (dd > 2) return;" not in js
          and "if (dd < -2 && String(kind.date) >= (d && d.today || todayISO())) return;" not in js
          and "var words = String(kind.name || '').toLowerCase().split" not in js
          # (1b) the link is still the deterministic match (unchanged)
          and "String(t.planRef.planId) === String(kind.planId) &&" in js
          # (2) the this-cycle row reuses the peek's expandable machinery
          and "var openThis = !!state.cbPlansOpen;" in js
          and "var itemsT = p.planItems || [];" in js
          and "var moreOpenT = !!state.cbPlansMore;" in js
          and "'73.56': [" in js)
    check("v73.57 (boss: 'limit it to 2months projection, and the deductions from dues reflects on the day when theyre due'): the hero graph is a 2-month STEP CHART of the live numbers - start = RAW cash (effectiveSnap.cash.total), step down on EVERY plan due on its due date (this month's included - the start is raw, so no double count), per-card card owed drops ONCE at its first payment due date in the window (the card's due day-of-month, DEFAULT 15 when unset - the owed is a stock: paying it zeroes the balance and unlogged charges are never predicted, so a second drop of the same owed would double-count), step up on the next payday; the v72.37/72.45 base-matrix plot path (raw 6-month running, monthShort month points, salDelta proration) is GONE; card drops read the LIVE owed (effectiveSnap cards - a charge grows the drop, a payoff shrinks it, a chip-paid or skipped due removes its drop)",
          # the step chart is built from the events, not the matrix
          "function sparkData()" in js
          and "var events = {};" in js
          and "planAllDates(p).forEach(function (od) {" in js
          and "if (ro && ro.skip) return;" in js
          and "var day0 = Math.round(Number(acc0 && acc0.due_day) || Number(state.base && state.base.due_day) || 5);" in js  # v74.10 successor: the card due DAY (c.due is the manual due amount)
          and "if (salCycle.received && salCycle.received.date <= today) continue;" in js and "ev(salISO, salCycle.expected);" in js
          and "pts.push({ label: dayMonth(dISO), v: r2(pts[pts.length - 1].v + events[dISO]), date: dISO });" in js
          # the 2-month window (today -> end of the next 2 months)
          and "var lastM = addM(ty, tm, 2);" in js
          # the old 6-month matrix plot is dead
          and "s.matrix.base.forEach(function (row) {" not in js
          and "monthShort(row.month)" not in js
          and "salDelta" not in js
          and "'73.57': [" in js)
    check("v73.58 (boss: 'clicking the skip allows me to skip it entirely or move it to a later date in the calendar'): the coach's SKIP chip opens a skip/move CHOOSER dialog instead of skipping on the spot - 'Skip this occurrence' is skipPlanChip verbatim (the v73.28 override + its own toast Undo), 'Move to a later date' reveals a date input (min = day after the due, default = next same-day-of-month) and movePlanChip writes the v73.41 move-override ({ move: newDate } at the GRID date - the same shape savePlanOccurrence writes for a 'this' scope move) with the same collision rule (v73.55: skipped dates occupy their slot too); the moved due reappears on its new date everywhere (lists dedupe, hero deduction, peek, v73.57 graph drop) and the toast carries an Undo that restores the exact prior override",
          # the chooser dialog (index.html, same surface as #confirmDlg)
          'id="skipChooserDlg"' in html
          and 'id="scDate"' in html
          and 'id="scMove"' in html
          and "#skipChooserDlg.show{opacity:1;pointer-events:auto}" in html
          # the handlers
          and "function openSkipChooser(planId, dateISO) {" in js
          and "function movePlanChip(planId, dateISO, newDate) {" in js
          and "var mvEntry = { move: newDate };" in js  # v73.63: the move MERGES into the entry (carries the fork), no longer a bare replace
          # the chip now opens the chooser (the skip path inside is verbatim)
          and "openSkipChooser(parts[0], parts[1]);" in js
          and "skipPlanChip(c.planId + '|' + c.dateISO);" in js
          # the past-date guard + the collision rule
          and "Pick a date after " in js
          and "Another occurrence of this plan already falls on " in js
          # the exports (the smoke drives the chooser without a DOM)
          and "openSkipChooser: openSkipChooser," in js
          and "movePlanChip: movePlanChip," in js
          and "'73.58': [" in js)
    check("v73.59 (boss: 'redesign the plans in money tab, it becomes so cluttered' + 'i want the plans paid and past occurrences to still exist there' + 'make one offs also editable'): the plans list splits into Recurring / One-offs sections, each sorted by NEXT occurrence (a moved due re-orders the list - the old anchor-date sort never did); a recurring series' collapsed sub-line answers directly (cadence - next due - 'N paid' chip); the expanded state is the NEXT DUE emphasis row + a history CHIP STRIP where every past occurrence stays visible at 1/5 the space of the old full rows (paid = green tick, skipped = strikethrough carrying the v73.54 unskip path, past-due = red) with a '+N older' second level; one-offs are EDITABLE - the !p.repeat guard in openPlanEdit is lifted (scope select + skip button hide), and a one-off save writes name/amount/date straight onto the record (no override machinery - there is nothing to fork)",
          # the sections + the sort key (recurring = next occurrence, one-off = its date)
          "function planSortKey(p) {" in js
          # v73.60: the sections became the tab bar — the labels render from
          # the tab data-pltab markup (the old >Recurring< / >One-offs<
          # section-header strings moved into the tab bar)
          and 'data-pltab="one"' in js and 'data-pltab="rec"' in js
          and 'One-offs' in js and 'Recurring' in js
          # the collapsed sub-line's paid count
          and "paidCount + ' paid</span>'" in js
          # the expanded shape: NEXT DUE row + the history chip strip
          and 'NEXT DUE' in js
          and "hchip " in js and "data-histmore=" in js
          # the history strip's unskip path (the v73.54 record, now a chip)
          and "x.skip ? ' data-unskip=\"' + p.id + '|' + x.d +" in js
          # the CSS (the strip + the emphasis row)
          and ".hist-chips{" in html and ".plrow.next{" in html and ".hchip.skip{" in html
          # one-offs editable: the guard is lifted + the straight-write path
          and "if (!p) return;" in js.split("function openPlanEdit")[1].split("planEditCtx = { plan: p")[0]
          and "p.name = name;" in js.split("function savePlanOccurrence")[1].split("var ov = p.overrides")[0]
          and "planSortKey: planSortKey," in js
          and "'73.59': [" in js)
    check("v73.60 (boss: 'lets separate them thru a tab, left tab is oneoffs, right is recurring' + 'Ship it as v73.60 (one-offs default default)'): the v73.59 stacked sections become a TAB BAR - One-offs LEFT, Recurring RIGHT, counts ride the tabs, ONE-OFFS is the default tab (planTab='one'); pure layout over the v73.59 renderer - both lists always exist, nothing hidden or filtered, the tab is in-memory view state",
          # the tab bar markup + the default tab
          "var planTab = 'rec'" in js
          and 'data-pltab="one"' in js and 'data-pltab="rec"' in js
          and "planTab === 'one' ? ' on' : ''" in js
          # the tab click handler + the pane switch
          and "planTab = this.getAttribute('data-pltab');" in js
          and "planTab === 'one'" in js.split("function renderPlans")[1].split("function addPlan")[0]
          # the CSS
          and ".pltabs{" in html and ".pltab.on{" in html and ".plcnt{" in html
          # the export (the smoke drives the tab without a DOM)
          and "setPlanTab: function (t) { planTab = (t === 'one' || t === 'done') ? t : 'rec'; },"  in js
          and "'73.60': [" in js)
    check("v73.61 (boss: 'the recurring Rent stops showing as a plan due row once it is a day PAST its due date' + 'should we only fast forward when i actually skipped (not moved) or have already fully paid the current due?' + 'what if the move is on a date before the next occurence, why should the series fast forward if the count is still the same'): the blind fast-forward in planGridDates (advance a count-less series past EVERY date below today) is GONE - it dropped a past-due occurrence off the grid the day after its due, so the v73.27 overdue row, the hero deduction, the graph, and the peek all went blind (the boss's recurring Rent vanishing). The advance is now STATE-AWARE, one occurrence at a time: skipped -> advance; fully planRef-paid -> advance (a PARTIAL payment does NOT advance); moved to the future -> advance BUT the moved date is pushed into the window (a move is a relocation, not a resolution - the grid slot must not orphan the override); moved to the past or unpaid -> STAY (the overdue row keeps it)",
          # the state-aware advance (the blind loop is gone) — the inline
          # override read (eS = exact, bestS = latest applyFrom) is what
          # feeds skip/amount/name/move, NOT resolveOccurrence (its
          # grid-mapping fallback calls planGridDates -> recursion)
          "while (start < today && guard < 730) {" in js
          # v73.64: the skip branch now KEEPS the resolved date in the
          # window (a relocation, not a deletion) — the v73.61 single-line
          # advance retargeted to the new block
          and "if (eR && eR.skip) {\n          var sRes = planDateAt(p, start);" in js
          and "var fullyPaid = amv > 0 && (Number(pp && pp.amount) || 0) >= amv;" in js
          and "if (fullyPaid) { idx++; start = step(d, idx); guard++; continue; }" in js  # v74.09 successor: anchored, not chained
          and "var mv = eS && eS.move ? eS.move : null;" in js
          and "if (String(mv) < today) break;" in js
          and "if (out.indexOf(mvRes) < 0) out.push(mvRes);" in js
          and "break; // unpaid (or partly paid) past due — the series stops here" in js
          # the v73.41 blind loop is GONE (the unconditional advance)
          and "while (start < today && guard < 730) { start = step(start, 1); guard++; }" not in js
          and "'73.61': [" in js)
    check("v73.62 (boss: 'Partial chips: tick + 7,364/13,394 vs amber partial style' — the v73.59 history chip marked ANY linked payment as fully paid on a truthiness check and printed the occurrence amount next to the tick; the boss's Rent showed '✓ 13,394' on a 7,364 partial): the chip (and the next-due pill) is now a COMPARISON — paid = the planRef sum covers the occurrence amount (the coach's >= 100% rule), and a partial renders AMBER with the paid sum over the due ('◐ 7,364/13,394'), never a green tick; the 'N paid' header count is full-pays only",
          # the comparison (the truthiness is gone)
          "var full = pAmt >= (ro ? ro.amount : p.amount) - 0.005;" in js
          and "partial: !full && pAmt > 0, paidAmt: pAmt, amount: ro ? ro.amount : p.amount" in js
          # the amber partial chip + the paid/due text
          and "x.partial ? ' ◐' : ''" in js
          and "amt(x.paidAmt) + '/' + amt(x.amount)" in js
          and "x.paid ? 'paid' : (x.partial ? 'partial' : 'late')" in js
          # the next-due pill's partial branch (same hole, same fix)
          and "if (pAmt < (Number(amount) || 0) - 0.005) {" in js
          and "pill occ-paid partial" in js
          # the CSS (both surfaces)
          and ".hchip.partial{" in html and ".occ-paid.partial{" in html
          # the v73.59 truthiness is GONE
          and "paid: !!paid, amount: ro ? ro.amount : p.amount" not in js
          and "'73.62': [" in js)
    check("v73.63 (boss: 'i skipped the 6,030 partly-handled Rent, undid the skip, it did NOT return to the due rows' + 'why didnt skipping the one-offs affect free cash' + the 10k one-off test): three fixes in one. (a) a skip CLOBBERED the fork it landed on — the undo's bare delete left the occurrence at its base amount (overpaid -> the row never returned); the skip now carries the prior entry under `was` and the undo restores it exactly (skipPlanChip/skipPlanOccurrence/unskipPlanOccurrence). (b) a skip on a MOVED due was orphaned (the slot is off the grid) — skips now key at the RESOLVED date, where the grid's advance loop and the consumers actually see it; the shared planGridDateFor helper (resolved->grid, one-off = its own date) is used by movePlanChip and by unskip's legacy fallback. (c) one-off skips never touched the cycle deduction (the p.repeat-ternary gate) — one-offs now resolve in cyclePlanDeduction/planWindowTotal/coachRows/planWhen/monthPlanTotal/planRefAlive, so a skipped one-off raises free on skip and drops it back on undo, and a skipped one-off renders the v73.54 record pill + unskip path in the plans list",
          # (a) the `was` carry (skip must not clobber the fork) — both writers
          "var prev = ov[pdate] || null; // the fork (name/amount) rides under the skip" in js
          and "ov[pdate] = { skip: true, skippedAt: Date.now(), was: prev };" in js
          and "if (prev) ov[pdate] = prev; else delete ov[pdate];" in js
          and "var prev = ov[dateISO] || null;" in js
          and "ov[dateISO] = { skip: true, skippedAt: Date.now(), was: prev };" in js
          and "if (prev) ov[dateISO] = prev; else delete ov[dateISO];" in js
          # (b) the shared resolved->grid map + its users (skips key at the
          # RESOLVED date — after a move the slot is off the grid, so a
          # grid-keyed skip would be orphaned; unskip keeps a grid-date
          # fallback for legacy pre-v73.63 skips)
          and "function planGridDateFor(p, dateISO) {" in js
          and "if (!p.repeat) return String(p.date); // one-off: the single date IS the grid" in js
          and "var gridDate = planGridDateFor(p, dateISO);" in js
          and "var kdate = ov[dateISO] && ov[dateISO].skip ? dateISO : planGridDateFor(p, dateISO);" in js
          and "var gdate = planGridDateFor(p, pdate);" not in js
          # (c) one-offs resolve (the p.repeat gate is gone from the deduction)
          and "var ro = resolveOccurrence(p, od); // v73.63: one-offs resolve too — a skipped one-off leaves the cycle deduction (the boss's 10k test: free must rise on skip, drop on undo)" in js
          and "var ro = resolveOccurrence(p, od); // v73.63: one-offs resolve too — a skipped one-off leaves the window total (free moves on skip/undo)" in js
          # the old gate is GONE from the deduction
          and "var ro = p.repeat ? resolveOccurrence(p, od) : null;" not in js
          # the skipped one-off's record pill + unskip path in the plans list
          and "(isGoalPlan(p) ? 'Undo' : 'Unskip') + '</button>'" in js  # v74.66 retarget: a skipped one-off's unskip lives on its sheet; v75.06: a Saving-for one-off says Undo
          # the notes
          and "'73.63': [" in js)
    check("v73.64 (boss: 'the amber partial chip disappeared with no trace, i no longer have access to unskip'): a skip is a RELOCATION, not a deletion — the grid's advance loop keeps the skipped occurrence's resolved date in the window (same semantics as a moved-to-future due), so the history strip renders its 'skipped' chip with data-unskip and the header's ↺ + 'N skipped' count cover PAST skips too (they only saw future ones before — the boss's Rent was a past skip: count 0, no button, no chip). unskipPlanOccurrence's was-restore is untouched (never deletes a fork).",
          # (a) the grid keeps the skipped resolved date in the window
          "if (eR && eR.skip) {\n          var sRes = planDateAt(p, start);\n          if (out.indexOf(sRes) < 0) out.push(sRes);" in js
          # (b) the header count spans past + future skips
          and "var skipTotal = skipped.length + past.filter(function (x) { return x.skip; }).length;" in js
          # (c) the header ↺ falls back to the most recent PAST skip (the
          # boss's Rent case — before, a past-only skip left it buttonless)
          and "var firstSkip = skipped.length ? skipped[0].d : (pastSkips[0] || {}).d;" in js
          # (d) the strip chip's unskip path is unchanged (the record never vanishes)
          and "x.skip ? ' data-unskip=\"' + p.id + '|' + x.d + '\"" in js
          # the notes
          and "'73.64': [" in js)
    check("v73.65 (boss: 'the free-cash chart's x-axis date labels overlap' — 'Oct2 Oct29 Oct5 Nov8…' collided into each other): the x-axis is THROTTLED, not 1:1 — every tick is still a date (the v72.41 rule survives), but middle ticks are greedy-skip'd when they'd land closer than ~34px (a 'Nov15'-width label at font-size 8 + gutter) to the previous one; first + last points always keep their tick; the plotted line keeps EVERY point (thinning the axis never thins the data)",
          # (a) the throttle floor (label width + gutter)
          "if (xt - lastT >= 44 && xe - xt >= 40) { ticks.push({ x: xt, t: dayMonth(s.date), a: 'middle' }); lastT = xt; }" in js  # v75.12: the new graph keeps the throttle (44px apart, 40px off the end)
          # (b) the greedy skip of middle ticks only (first/last forced)
          and "ticks.push({ x: xe, t: dayMonth(data.end), a: 'end' });" in js  # v75.12
          and "var ticks = [{ x: x0, t: data.mode === 'this' ? 'Today' : dayMonth(data.x0), a: 'start' }]" in js  # v75.12: the start keeps its tick
          # (c) the render iterates the THINNED set, not every point
          and "ticks.forEach(function (tk) {" in js  # v75.12: the render iterates the thinned set
          # (d) the v72.41 date-label rule survives on the thinned ticks
          and "t: dayMonth(s.date)" in js  # v75.12: every tick is a date
          # the notes
          and "'73.65': [" in js)
    check("v73.66/v76.20: Home Coach uses compact local action/warning copy for negative free cash, prepay, shortfall, pace, tight daily, urgent actual bills and on-track; the existing memory/recap voice is unchanged",
          "Pause extras: free cash is negative by " in js
          and "for card prepay " in js
          and " short this week." in js
          and " short by payday." in js
          and "Keep spending near " in js
          and "Stay within today's headroom." in js
          and "var urgent = homeDueSummary(d, rows).items[0];" in js
          and "var afterWeek = r2(freeN - d.weekCost);" in js
          and "if (sb) sb.hidden = !coreSub;" in js
          # (b) the 'On repeat' line + the coach memory roast
          and "They do not get less real just because you keep not looking at them." in js
          and "Progress is progress, I suppose." in js
          and "You have not changed, and that is its own kind of loyalty." in js
          # (c) the insights one-liners: v73.94 deleted the Today / 7-days /
          # cycle / month text blocks (the 3-cell strip replaced them) - the
          # pin now asserts the STRIP cells + the coach's headroom-remainder
          # reference (the roast copy that survived the cut)
          and "Payday" in js  # v74.21: the cell is 'Payday' (was 'Days left this cycle')
          and "Spent today" in js  # v73.95: renamed from 'Spent in app today'
          and "left of today’s headroom" in js
          # (d) the recap one-liner
          and "worth a look, or worth a therapist?" in js
          # (e) the smoke can drive the real render
          and "renderCoach: renderCoach," in js
          # the notes
          and "'73.66': [" in js)
    check("v73.67 (boss: 'i used the due rows chip but it has no link chip'): paying a PAST-DUE plan due from its own chip could silently drop the link — planRefAlive checked the link against planOccurrences() (the FORWARD window, first date >= today), so an OVERDUE occurrence looked dead: updatePlanLinkChip nullified the ref the boss had just set, the chip rendered hidden, the saved txn carried no planRef, the due row stayed, and the hero deducted it AGAIN (the double-deduction). The membership check now uses planAllDates (the FULL series, past included) — an overdue occurrence is the MOST important link target, not a stale one; a truly dead link (plan deleted, re-anchored, skipped) still dies because none of those dates appear in planAllDates",
          # (a) the check walks the full series, not the forward window
          "var occs = planAllDates(p); // v73.67: full series, past included" in js
          # (b) the old forward-window membership is gone from planRefAlive
          and "var occs = planOccurrences(p);" not in js.split("function planRefAlive")[1].split("function mealBudget")[0]
          # (c) the skip-still-dead rule survives
          and "if (ro && ro.skip) return false;" in js
          # the notes
          and "'73.67': [" in js)
    check("v73.68 (boss: 'extend the plan due rows to show dues... on second thoughts, make it this cycle's dues, initially collapsed to 4 +x more rows'): the coach's plan-due window now spans the WHOLE current cycle (due today..cycEnd, the 10-day forward window is dead; fallback to +20 only if cycle data is ever missing) and overdue dues still stay forever (v73.27 untouched); coachRows builds EVERY due in the window into rows (the old shown<4 cap silently dropped the rest) and renderCoach collapses the plans group to its first 4 rows + a tappable '+N more…' (coachPlansMore, in-memory, defaults collapsed — the peek's cbPlansMoreRow pattern, div[role=button])",
          # (a) the window: today..cycEnd (fallback +20), overdue stays
          "if (u2.dd >= 0 ? (cycEnd ? u2.date <= cycEnd : u2.dd <= 20) : true) urgent.push(u2);" in js
          # (b) the old 10-day forward window is gone from coachRows
          and "u2.dd <= 10" not in js
          # (c) coachRows no longer caps at 4 (the collapse moved to renderCoach)
          and "i < urgent.length && shown < 4" not in js
          # (d) the collapse: slice to 4 + the more-row + the in-memory flag
          and "if (isPlans && !state.coachPlansMore && grow.length > 4) planRows = grow.slice(0, 4);" in js
          and 'id="coachPlansMoreRow" role="button"' in js
          and "state.coachPlansMore = true;" in js
          and "coachPlansMore: false" in js
          # the notes
          and "'73.68': [" in js)
    check("v73.46 (boss: 'the date field is invisible, i just click with faith that its there'): the plan-edit sheet's date input (opacity:0 by design) now has a visible .dlabel span (#pe_dateLabel) — the same pattern as every other date field — and the sheet fill + input binding call syncDateLabel so the label shows the real date, never the 'Pick a date' placeholder",
          'id="pe_dateLabel"' in html
          and 'class="dlabel"' in html.split('id="pe_dateLabel"')[0].split('<span')[-1]
          and "if (dt) { dt.value = dateISO; syncDateLabel(dt); }" in js
          and "var pedateEl = byId('pe_date');" in js
          and "pedateEl.addEventListener('input', function () { syncDateLabel(pedateEl); })" in js
          and "openPlanEdit: openPlanEdit," in js)
    check("v73.3 (user: 'do all them' — the major upgrade, release 4 of 4): GOAL PROGRESS + GIST SYNC — sinking funds get a progress RING (ringSVG) + a pace line (goalPace, pure: 'on pace' when the monthly plan clears the goal by the deadline, 'behind by ₱X/mo' otherwise); Settings gains a Sync section (gist URL + token + passphrase) — the data is encrypted ON THIS PHONE (AES-256-GCM, key = PBKDF2-SHA256/passphrase/150k) before it touches the network (syncEncrypt/syncDecrypt — GitHub only ever sees the ciphertext file); push uploads, pull downloads + syncMerge (pure: per record newest timestamp wins, a TIE keeps LOCAL, remote-only records are added, the other side's removedTxn/removedPlan tombstones drop records — deletions sync, nothing silently overwritten); deletions file tombstones (deleteTxn/deletePlan/removeTxnRow) that Undo clears; the passphrase is never stored (only url+token in localStorage)",
          "function goalPace(f, month) {" not in js  # v75.89: unused since v73.42, removed
          # v73.42: ringSVG + the sink-ring markup are GONE with the Sinking
          # card (Money tab cut) — goalPace (pure) is what v73.3 keeps.
          and "function ringSVG(pct) {" not in js
          and 'class="sink-ring"' not in js
          and "function syncEncrypt(obj, passphrase) {" in js
          and "function syncDecrypt(env, passphrase) {" in js
          and "function syncMerge(local, remote, base3) {" in js  # v75.85: + the agreed copy for plans
          and "function syncPush() {" not in js and "function syncPull() {" not in js  # v75.89: the gist sync is gone
          and "iterations: 150000, hash: 'SHA-256'" in js
          and "goalPace: goalPace" not in js and "syncMerge: syncMerge" in js
          and "syncEncrypt: syncEncrypt" in js and "syncDecrypt: syncDecrypt" in js
          and 'id="syncUrl"' not in html and 'id="syncPull"' not in html  # v75.89: the gist page is gone
          and "try { localStorage.removeItem(SYNC_KEY); } catch (e0) {}" in js  # v75.89: its stored url + token are deleted
          and "syncTombAdd('t', id)" in js and "syncTombAdd('p', id)" in js
          and "SYNC_FILE" not in js  # v75.89
          and "'73.3': [" in js)
    check("v73.6 (user: 'my cc due is on oct 5 and its based on my spending until the 15th minus the prepay i made'): the CC DUE — the base gains due_day (5 by default; older bases fall back to it) + the Settings form's 'cc due day' input; ccDueData (PURE: txns + base + today) computes the due as the charges since the previous cutoff minus the prepays in the window (prevCutoff, cutoffOnOrBeforeDue] — string/number date math, NO Date getters (the UTC+8 local-getter trap); the coming-due strip gets the CC due row (date + amount, red when <= 2d); the prepay tile reads 'cutoff 15 · due 5'; computeMood goes worried when the due is a week out and exceeds the free cash; the coach snapshot carries the due line (charges/prepays breakdown)",
          "due_day: 5, card_util_target: 0.099" in js
          and 'id="b_dday"' in js and "b.due_day = dd > 0 ? dd : 5;" in js
          and "function ccDueData(txns, b, todayStr) {" in js
          and "function ccDue() {" in js
          and "ccDueData: ccDueData" in js and "ccDue: ccDue" in js
          and "due_day: Number(b.due_day) || 5" in js
          # v73.14: the due-strip row ('CC due' label) was removed with the strip — the ccDue math + mood stay
          and "du.dueIn >= 0 && du.dueIn <= 7 && du.due > 0" in js
          and "du.due > f0) return 'worried';" in js
          and "cc due on the ' + ordinal(du6.due_day)" in chatjs
          # v73.42: the 'cutoff 15 · due 5' pin was the summary prepay tile's
          # note — that tile was cut from the Money tab, so the pin is gone
          # with it. The ccDue math + mood + chat line above still stand.
          and "'73.6': [" in js)
    check("v73.7 (user: 'fix that salary changing the month spent' + 'reduce its boot screen time from 3 to 2 seconds'): the money-log MONTH-SPENT line no longer swings by the full salary when the 'Salary in' check-in lands — the cycle's own salary cash_in (>= 90% of the month's expected salary, dated 1st..payday+2, the same identity rule as cycleDataFor's received) is income, not negative spend, so monthEffect returns 0 for it (logMoney's s sum + the edit rebase both route through it) while other inflows (refunds) still net; the boot floor is 2s (BOOT_MIN_MS 2000)",
          "function salaryTxnIdInMonth(month) {" in js
          and "function monthEffect(kind, amt, t) {" in js
          and "monthEffect: monthEffect" in js and "salaryTxnIdInMonth: salaryTxnIdInMonth" in js
          and "sp += monthEffect(x.kind, Number(x.amount) || 0, x);" in js
          and "var meOld = monthEffect(o.kind, oldAmt, o), meNew = monthEffect(t.kind, newAmt, t);" in js
          and "'73.7': [" in js)  # the boot-floor pin moved to v73.8 (1500)
    check("v73.8 (user: 'The bug for month-spent still there, also boot screen change to 1.5 now from 2' + 'add a third option to handle incoming fund/salary'): (1) the money-log s-line fix (v73.7) only covered the AUDIT line — every spend AGGREGATE still ran the raw v72.44 spendOf, which netted every cash_in down, so logging the salary swung 'App spend so far' (insights spentM/pace), spent-today, the donut, the recap and the chat snapshot by the full salary. Now spendOf returns 0 for cash_in (income is not negative spend — the v72.45 cycle/donut rule, generalized); monthEffect keeps the narrower rule (refunds still net the ledger line down) for the audit trail; (2) the Add sheet gains the VISIBLE third direction — Spend | Pay card | Money in (the v72.45 'salary' mode was hidden behind the coach chip; both now land on the same 'moneyin' tab: cash_in, CASH-only, first cash account preselected, title 'Money in' / submit 'Add money in'); (3) the boot floor goes 2s -> 1.5s (BOOT_MIN_MS 1500)",
          "function spendOf(t) {" in js
          and "if (t.kind === 'cash_in') return 0;" in js
          and "? 0 : -amt;" in js  # monthEffect: the salary returns 0, a non-salary cash_in (refund) still nets (the narrower audit rule)
          and "var BOOT_MIN_MS = 1500;" in js  # v73.8: 2000 -> 1500
          and 'id="addModeMoneyin"' in html and ">Money in</button>" in html
          and "if (mode === 'salary' || mode === 'moneyin') return type === 'CARD' ? 'card_payment' : 'cash_in';" in js  # v73.52: the pin moved — Money in on a CARD is a payoff
          and "addMode = m === 'prepay' ? 'prepay' : (m === 'salary' || m === 'moneyin' ? 'moneyin' : 'spend');" in js
          and "if (amM) amM.onclick = function () { setAddMode('moneyin'); };" in js
          and "'Money in' : 'Add expense'" in js
          and "'73.8': [" in js)
    check("v73.9 (user: 'the money spent bug is fixed, but still shows it on the ledger entries wrong (which should be correct already and hidden)'): the salary row's s VALUE was already right (v73.7 — the line does not move), and the 'month spent X → X' chip no longer renders on it. v73.75 retarget: the chip is GONE for EVERY row (the isSalRow guard dies with it)",
          "var isSalRow" not in js
          and "'month spent ' + money(sBefore) + ' → ' + money(e.s)" not in js
          and "'73.9': [" in js)
    check("v73.10 (user: 'i now have 73.9 in phone but still when i log money in entries, the month spent's still there and wrongly changing'): the v73.7 identity had a DATE window (1st..payday+2 - an early-payday allowance for cycleDataFor's RECEIVED display), but salaryTxnIdInMonth is ALSO the money-log's swing guard - and the Money in tab (v73.8) defaults the date to TODAY, so a salary logged on the 25th fell outside the window, was classified as a 'refund', and swung the line by the full salary (reproduced live in Chromium: 100 -> -44,900, chip rendered). The identity is now the AMOUNT: any cash_in of >= 90% of the month's expected salary is the salary, any date (a real refund is never 90% of the salary; earliest date wins on ties)",
          "function salaryIsTxn(t, amt) {" in js  # the amount-based identity (amt overrides t.amount — the rebase path passes the live amount)
          and "if (kind === 'cash_in') return salaryIsTxn(t, amt) ? 0 : -amt;" in js  # monthEffect routes through it
          and "salaryIsTxn: salaryIsTxn" in js  # exported (smoke drives it)
          # v73.75: the isSalRow chip-hide pin is gone with the chip (the chip never renders now)
          and "if (!t.salary && amt < 0.9 * expected) return;" in js  # v74.53 successor: the chip salary counts at any amount  # salaryTxnIdInMonth keeps its amount gate (the v73.7 pins + row identity still use it)
          and "if (d < lo || d > hi) return;" in js  # cycleDataFor's received display still uses its own window
          and "'73.10': [" in js)
    check("v73.11 (user: 'In finance-app todays insights headroom, base it per cycle too'): the Today block's headroom ran the free cash across the CALENDAR month (dim - date + 1), but the money has to last until the NEXT salary (the 14th) - the cycle end. insightsData gains cycleDaysLeft (days to cycleData's window end, calendar fallback when there is no cycle) and the Today block divides by it, names the cycle end, and the treat check compares against the per-cycle daily",
          "cycleDaysLeft: cycDays," in js and "var cycDays = (function () {" in js  # v74.11 successor: computed once (calendar fallback when no cycle)
          and "return dl > 0 ? dl : 1;" in js  # the guard: never zero/negative (the cycle end is today at the latest)
          and "var hDays = d.cycleDaysLeft || daysLeft;" in js  # the render uses the cycle days (calendar when absent)
          and "var hDaily = hDays > 0 ? r2(Math.max(0, free) / hDays) : 0;" in js  # the per-cycle daily
          and "Payday" in js  # v73.94: the cycle days feed the strip's days cell (v74.21: 'Payday') (the old "this cycle (to ...)" line is deleted)
          and "hDailySub" in js  # v73.94: the per-cycle daily now feeds the strip + the coach remainder (the treat check is deleted)
          and "'73.11': [" in js)
    check("v73.12 (user: 'the cards owed should be subtracted already from the liquid cash to know how much cash is free/unallocated'): the base snapshot commits the FULL card balance (free = liquid - owed - other outflows), not just the prepay-to-target slice. The v72.42 overlay rule (charge -a free, payoff 0) is unchanged - it is exactly what keeps the identity live (a charge commits free by the full amount; the payoff only drops raw liquid + owed)",
          "var cardOwed = (month === months[0]) ? baseCardTotal(b) : 0;" in js  # the base month commits the full owed
          and "var outflows = r2(budgetTotal + debtTotal + sinkTotal + oneOffTotal + cardOwed);" in js  # owed replaces the prepay slice in outflows
          and "card_prepay: cardOwed" in js  # the comp field carries the full owed (the tile/committed read it)
          and "var plain = { cash: amt, free: 0, card: -amt, prepay: -amt, acc: t.account };" in js  # v72.42 plain-payoff tuple intact (keeps free = liquid - owed live); v73.53: the cashback branch sits above it; v73.83: the funder attaches to the same object
          and "'73.12': [" in js)
    check("v73.13 (user: 'why did u change my numbers' - the v73.12 upgrade zeroed the phone's overlay, 41k free -> -6,664.88): the rebase trigger (snapSig) carried the DERIVED cash.free, so the owed-model formula change altered the sig without any base edit -> boot ran a FALSE REBASE and wiped the live overlay. The sig is now the RAW inputs only (liquid|owed|prepay slice) and old 4-component stored sigs normalize to the 3-component one at boot + import - a formula change can never trip the rebase again",
          "return [s.cash && s.cash.total, s.card_owed].join('|');" in js  # v74.45 successor: the balances only (the prepay total moved with a limit / % edit)
          and "function normalizeStoredSig(sig) {" in js
          and "if (p.length === 4) return [p[0], p[2]].join('|');" in js  # drops the derived free (comp 2) + the prepay
          and "if (p.length === 3) return [p[0], p[1]].join('|');" in js  # v74.45: the 3-comp sig drops the prepay
          and "state.adjSig = normalizeStoredSig(m.value || '');" in js  # boot normalizes the stored sig
          and "normalizeStoredSig(data.adjSig)" in js  # import normalizes too
          and "function snapSig(s) { return F.snapSig ? F.snapSig(s) : ''; }" in chatjs  # the coach reuses the app's sig (no drift)
          and "'73.13': [" in js)

    print("\n== online coach (optional, remote-only) ==")
    check("coach prompt: system + short memory + stored account/budget names",
          "AI_REMOTE_SYSTEM" in chatjs and "function coachHist" in chatjs
          and "recentHist = coachHist" in chatjs and "storyNames(ctx)" in chatjs)
    check("remote drafts validated to story shapes, confirmed like a story",
          "function parseCoachDraft" in chatjs and "function coachSanitizeChange" in chatjs
          and "AI_SETUP_SYSTEM" in chatjs and "function aiSetup" in chatjs)
    check("replies carry no per-message source label (header LED does)",
          "function aiAnswerHtml" in chatjs and '<div class="c-src">' not in chatjs)
    check("ai.js: Worker URL or bring-your-own key (Groq default, OpenAI-compatible)",
          "function byoGenerate" in aijs and "GROQ_MODEL" in aijs
          and "GROQ_BASE" in aijs and "OPENAI_BASE" in aijs
          and "workerConfigured()" in aijs and "byoConfigured()" in aijs)
    check("ai.js exposes FinAI: availability, LED, test, force-online",
          "window.FinAI" in aijs and "function remoteAvailable" in aijs
          and "function refreshLed" in aijs and "function testRemote" in aijs
          and "function forceOnline" in aijs)
    check("ai.js never calls a write action (rule engine stays the writer)",
          all(w not in aijs for w in
              ("addTxn", "applyBaseChanges", "addPlan", "deletePlan", "saveBase",
               "idbPut", "idbDel")))
    check("shell can kick the coach into guided setup",
          "function startSetup" in js and "startSetup: function" in chatjs)
    check("availability LED wired (chat header + settings note)",
          'id="coachLed"' in html and ".coach-led" in html
          and "function refreshRemoteNote" in aijs)
    check("Coach header retains help, quick actions collapse and follow-ups stay in the thread",
          'id="chatInfo"' in html and 'id="chatInfoView"' in html and 'id="chatInfoBack"' not in html
          and "function openInfoView" in chatjs and "function closeInfoView" in chatjs
          and "function toggleInfoView" in chatjs and "intentHelp('help')" in chatjs
          and "closeInfo" in js and 'id="chatTip"' not in html and "renderTip" not in chatjs
          and 'aria-controls="chatChips" aria-expanded="false"' in html
          and "#chatChips[hidden]{display:none}" in html and "function showReplies(m)" in chatjs
          and "setShortcuts(false)" in chatjs)
    check("the bot is Coach Fin (v69): the header title + self-introductions + both LLM system prompts; the name is separate from the user's display name in Settings (the greeting still uses coachName())",
          'id="chatTitle">Coach Fin' in html and "You are Coach Fin" in chatjs
          and "I’m <b>Fin</b> — your money coach" in chatjs
          and "function coachName" in chatjs)
    check("account balance cue (v69): NEW accounts + the spoken kind word + debit default — 'i have landbank debit 600' drafts a debit account, 'landbank debit' = 'landbank' (kind word stripped from the name); casual logging gains 'ate' and a dropped subject ('ate at jollibee 250')",
          "function newAcctName" in chatjs and "function knownEntityIn" in chatjs
          and "kindHintA || 'debit'" in chatjs
          and "(?:paid|bought|spent|ate|charged|gave|sent|swiped|used)" in chatjs)
    check("chips derive from the stored numbers (v69): the standing four use the real prepay day + the biggest budget, so they change with the state even when no coach alert is active",
          "function standingChips" in chatjs and "function dynamicChips" in chatjs
          and "prepayDay: d.prepayDay" in js and "topCat: topCat" in js)
    check("'hm' = 'how much' (v70): a bare 'hm' (any trailing punctuation) — or a bare 'how much' — routes to the full status summary",
          "^(?:hm|how much)" in chatjs and "want.all = true" in chatjs)
    check("shadow mode (v68 item 11) is retired (v75.89, boss: 'Yes, remove them'): nothing records the answering path any more, the backup no longer carries it, and an old stored copy is deleted at boot",
          "function shadowLog(" not in js and "obj.shadowLog" not in js and "shadowLog: shadowLog" not in js
          and "else if (m.key === SHADOW_KEY) { idbDel(STORE_META, SHADOW_KEY)" in js)
    check("coach findings in the note prompt (v68 item 12): the LLM phrases the top deterministic findings instead of raw numbers; the coach rows stay the offline default",
          "function coachFindings" in js and "coachFindings: coachFindings" in js
          and "F.coachFindings" in chatjs and "'- finding: '" in chatjs)

    print("\n== v55: coach-first, confirm protocol, coach's note ==")
    check("rules-first routing (v68): the v55 LLM first-pass is GONE — the rule engine always runs first; the repurposed toggle (default ON) gates only the open-question path",
          "var aiFirst = aiCoach(t, ctx);" not in chatjs
          and "FAI0.remoteAvailable() && FAI0.forceOnline()" not in chatjs
          and "(FAI0 && FAI0.forceOnline()) ? aiCoach(t, ctx) : null" in chatjs)
    check("draft-on-clear protocol (v61): a clear change is drafted immediately (the Confirm button is the confirmation, no 'shall I record that?'/yes step); a missing detail is asked and the next short message completes it; the draft holds ONLY that change",
          "reply with ONLY the JSON draft of that change" in chatjs
          and "shall I record that?" in chatjs and "never wait for a yes" in chatjs
          and "changes holds ONLY that change" in chatjs and "never pad it with current balances" in chatjs
          and "a single field change (entity card, key credit_limit) on that card" in chatjs
          and "completes that same request" in chatjs
          and "re telling me" not in chatjs and "STATE: your last message" not in chatjs)
    check("open-draft correction: a reply to an unconfirmed draft goes to the coach with the draft",
          "var openDraft = null;" in chatjs
          and "An UNCONFIRMED draft of base-data changes is on screen:" in chatjs
          and "if (rm.storyLines && rm.storyLines.length && !rm.done)" in chatjs)
    check("shared month snapshot for explicit chat prompts only",
          "function coachSnapshot" in chatjs and "coachSnapshot: coachSnapshot" in chatjs
          and "function renderCoachNote" not in js and "FAI.note(" not in js)
    check("v76.14 Home Coach note uses local rules only; no automatic remote generation or refresh button",
          'id="coachHead"' in html and 'id="coachSub"' in html and 'id="askFinBtn"' in html
          and 'id="coachNoteRefresh"' not in html and "renderCoachNote" not in js
          and "FAI.note(" not in js and "FAI.generate(res.prompt" in chatjs)
    check("token caps raised for the protocol: ai.js 512, sendLlm 256, worker 512",
          "Math.min(512, (opts && opts.maxNew) || 256)" in aijs
          and "{ maxNew: 256 }" in chatjs
          and "var MAX_TOKENS = 512" in worker)
    check("note path never writes (ai.js still write-free, chat store untouched)",
          "function note(snapshotText" in aijs and chatjs.count("idbPut") == 1)

    print("\n== v56: coach-extensible table (custom details) ==")
    check("field draft shape: sanitizer case + apply branch + label",
          "case 'field'" in chatjs and "ch.type === 'field'" in js
          and "'Detail · '" in chatjs)
    check("details live in base.details (side-map, no schema migration) incl. defaultBase",
          "b.details = b.details || {}" in js and "details: {}" in js)
    check("snapshot carries per-row balances + details (utilization from stored data)",
          "detTxt" in chatjs and "money(a.value || 0) + detTxt(a.kind + ':' + a.name)" in chatjs)
    check("reserved column names can't be clobbered by a detail key",
          "'balance', 'goal'" in chatjs and "var DET_RESV" in js)
    check("custom details show as chips in Your numbers; tap removes",
          '"bchip"' in js and "data-dk" in js and ".bchip{" in html)
    check("import sanitizes details; a form commit preserves them",
          "function sanitizeDetails" in js and "b.details = state.base.details" in js)
    check("no rule-engine hardcode for '<card> limit is N' (v57: the coach does it on its own)",
          "Card limit · " not in chatjs and "\\blimit\\b" not in chatjs)
    check("prompt stays under the Worker cap (snapshot capped, worker cap raised)",
          "snapTxt.length > 1300" in chatjs and "var MAX_INPUT = 8000" in worker)

    print("\n== v63: add-expense categories come from Your numbers ==")
    check("no fixed category list remains (defaults + custom field removed)",
          "CATEGORY_DEFAULTS" not in js and "CAT_CUSTOM" not in js
          and "f_categoryCustom" not in html)
    check("add-sheet options = base budget names; Unsorted default when none",
          "Object.keys((state.base && state.base.budgets) || {})" in js
          and "(mi ? 'Other' : 'Unsorted') + '</option>'" in js and "selected>Unsorted</option>" in html)  # v75.43 retarget: Money in has its own list
    check("re-seeded automatically when the base changes (snap render list; v72.30: renderMoneyLog follows — a base save can file 'Adjustment' rows; v73.0: renderMood rides the same key; v73.2: the money pulse; v73.14: the due strip left the list; v73.33: renderRecap left — the Home recap card is gone; v73.74: reconRender rides the same key — a base save must repaint the Reconcile card)",
          "renderBaseStatus, seedCategories, renderMoneyLog, renderMood, reconRender]" in js)
    check("chat matches only stored budget names: no hint list, no 'Other' fallback",
          "function mentionedBudget(t, ctx)" in chatjs
          and "cat: mentionedBudget(t, ctx)" in chatjs
          and "CAT_HINTS" not in chatjs and "guessCategory" not in chatjs
          and "'Other'" not in chatjs)

    print("\n== v64: add-expense 'Paid with' comes from Your numbers ==")
    check("label renamed: Card / cash -> Paid with (old label gone)",
          'for="f_account"' in html and "Paid with" in html
          and "Card / cash" not in html)
    check("Cash is the always-present, pre-selected default (html + seed)",
          '<option value="CASH::Cash" selected>Cash</option>' in html
          and '<option value="CASH::Cash" selected>Cash</option>' in js)
    check("no hardcoded account list / Pick placeholder / pick alert remains",
          "DEFAULT_ACCOUNTS" not in js and "Pick an account" not in js
          and "Pick…" not in html and "Pick…" not in js)
    check("options = base card+debit accounts; re-seeded on base change (snap list)",
          "a.kind === 'card' || a.kind === 'debit'" in js
          and "seedAccounts, renderAddEmpty" in js)
    check("submit maps an empty pick to the Cash default",
          "byId('f_account').value || 'CASH::Cash'" in js)

    print("\n== v65: Paid-with names bare; account kind cash -> debit ==")
    check("paid-with option labels drop the (card)/(cash) kind suffix",
          "' (card)'" not in js and "' (cash)'" not in js
          and "+ esc(a.name) + '</option>'" in js)
    check("base editor: the kind select offers exactly Debit / Credit (v72.4; 'Credit' = internal 'card' kind)",
          "var kinds = ['debit', 'card']" in js
          and "var kinds = ['debit', 'card', 'debt', 'loan']" not in js)
    check("no stored-account path still writes the old 'cash' kind",
          "kind: 'cash'" not in js and "kind: 'debit'" in js)
    check("one-time migration rewrites old 'cash' kinds and detail keys",
          "function migrateBaseKinds" in js
          # v73.88 retarget: the IDB base-load path now runs migrateCardDays
          # too (the per-card billing/due days must survive a cold load)
          and "state.base = migrateCardDays(migrateBaseKinds(m.value)); } // v65" in js
          and "'debit:' + k.slice(5)" in js)
    check("coach: debit kind, legacy 'cash' normalized, matcher + draft label retargeted",
          "COACH_KINDS = { debit: 1, cash: 1" in chatjs
          and "if (kind === 'cash') kind = 'debit'" in chatjs
          and "w.kind === 'debit'" in chatjs
          and "ch.kind !== 'debit'" in chatjs)

    print("\n== v71: your-numbers quicksum + drag-reorder + save button; ledger edit + AM/PM + unsorted title; snack; coach avatar (dot releases v71.1..v71.8) ==")
    check("'Your numbers' fields take quick sums (v71.1): text inputs (full keyboard, operators typeable) and numVal evaluates the expression first; commit stores the total (v72.6)",
          'type="number"' not in js and "evalExpr(el.value)" in js
          and "Math.round(numVal(byId('b_pday'), true))" in js)
    check("'Your numbers' live quick-sum hint (v71.1): qsBar on the sheet",
          'id="qsBar"' in html and "function qsHint" in js and ".qsbar{" in html)
    check("'Your numbers' rows are drag-reorderable (v71.2): handle + pointer drag; order saved on drop (Add-sheet categories follow the saved order)",
          "function dragH" in js and "data-drag" in js
          and "function baseDragStart" in js and "function baseDragMove" in js
          and "function baseDragEnd" in js and "insertBefore(dragSt.row" in js
          and "touch-action:none" in html and ".bdrag{" in html)
    snack_rule = ""
    if "#snack{" in html:
        snack_rule = html.split("#snack{", 1)[1].split("}", 1)[0]
    check("snack centered bulletproof (v71.3, re-done in v72.20, TOP banner in v72.32): left:50% with the X offset carried INSIDE the transform in BOTH the base (hidden above the screen) and .show states (the #swToast pattern — no state may be able to drop the X offset); v72.32 the banner anchors to the top like the new-version toast and hides with visibility too (the Android-recents ghost-pill rule); the add toast's v71 'no undo' was REVERSED in v72.36 (undo on every action toast — see the v72.36 check)",
          "left:50%" in snack_rule and "transform:translate(-50%,-160%)" in snack_rule
          and "visibility:hidden" in snack_rule
          and "#snack.show{opacity:1;visibility:visible;transform:translate(-50%,0)" in html
          and "snack('Added ' + money(t.amount) + ' \u00b7 ' + esc(t.category || t.account), function () {" in js
          and "undoAddTxn" not in js)
    check("v72.32 (user: 'for the toasts, remake them into a banner on the top of screen which stays for 7 seconds but can be swiped up to remove immediately. kinda similar to the new version toast.'): the snack is a TOP banner in the #swToast family (safe-area top, touch-action:none so the page can't steal the swipe) with a 7s default lifetime; the swipe-up follows the finger (pointermove, .dragging kills the transition, 0.85 resistance + fade) and a release past the threshold (-60px or 40% of the banner height) dismisses it immediately, anything less springs back; the Undo button is not a drag handle",
          "top:calc(10px + env(safe-area-inset-top))" in snack_rule
          and "touch-action:none" in snack_rule
          and "#snack.dragging{transition:none}" in html
          # v73.50: the 7s auto-hide is gone (the toast persists until
          # swiped) — the swipe-wiring this check pins is what survives.
          and "function wireSnackSwipe()" in js
          and "snackDragStart = ev.clientY" in js
          and "ev.target.id === 'snackUndo'" in js
          and "wireSnackSwipe();" in js)
    check("ledger entries are editable (v71.4): tap a row -> the Add sheet opens pre-filled (title/button flip to Edit/Save); Save re-logs via saveTxnEdit (same id; Undo restores the ORIGINAL entry)",
          "function openTxnEdit" in js and "function saveTxnEdit" in js
          and "function removeTxnRow" in js and "function restoreTxnRow" in js
          and "data-ml-edit" in js and "ev.stopPropagation()" in js
          and 'id="addSheetTitle"' in html and 'id="addSubmit"' in html)
    check("'Your numbers' Save button appears only when dirty (v71.5); closing the sheet auto-commits (nothing typed is lost)",
          'id="baseSave"' in html and "function markBaseDirty" in js
          and "function setBaseClean" in js and "function commitIfDirtyBase" in js
          and "openSheetEl.id === 'numSheet'" in js)
    check("ledger adds with no category get a blank category: the row title is Unsorted, not the account name (v71.6)",
          "c: t.category || ''" in js)
    check("ledger rows show the 12-hour AM/PM time next to the date; mlDate exported to the chat parser (v71.7)",
          "h12 = h % 12 || 12" in js and "mlDate: mlDate," in js)
    check("the coach note header carries the bot's face (svg #botFace) left of the label; the avatar is untouched (v71.8)",
          'class="coachnote-av"' in html and ".coachnote-av{" in html
          and '<use href="#botFace"/>' in html)

    print("\n== v72: coach note offline-only sub line + gear glyph (dot releases v72.x) ==")
    check("v76.14: the local Home note has no stale remote status or remote refresh",
          'id="coachNoteSub"' not in html and 'id="coachNoteRefresh"' not in html
          and "renderCoachNote" not in js
          and "'the online coach reads your numbers" not in js
          and "'the online coach is not reachable right now" not in js)
    check("the settings gear glyph is enlarged to 20px (v72.2); the 44px tap target stays (a11y block)",
          "font-size:20px;flex:0 0 auto;line-height:1}" in html
          and "button.gear{width:44px;height:44px}" in html)
    check("Coach Fin gets a light, funny voice in the LLM paths only (v72.3): chat system prompt + note prompt + welcome line; accuracy and draft protocol still win",
          "Personality (v72.3): light and funny - dry wit, at most one short quip" in chatjs
          and "one dry, self-aware quip at most" in aijs
          and "I read the numbers; I do not judge the ramen" in chatjs
          and "the draft JSON below always win" in chatjs)
    check("account kind = credit or debit only (v72.4): the picker offers just the two; a legacy debt/loan row keeps its kind via a per-row '(legacy)' option",
          " (legacy)</option>" in js and "'Credit'" in js and "'Debit'" in js
          and "kinds.indexOf(a.kind) < 0" in js)
    check("Coach Fin has a 5-minute conversation memory (v72.5): session = rows since the last 5+ min gap, capped at 24 msgs x 160 chars; past the 3800-char guard the OLDEST lines are trimmed, not the whole memory",
          "COACH_MEM_GAP_MS = 5 * 60 * 1000" in chatjs and "COACH_MEM_MAX = 24" in chatjs
          and "mem = mem.slice(1)" in chatjs and "out.length < 6" not in chatjs)
    check("quicksum stores the computed total (v72.6): commit normalizes every Your-numbers amount field to the evaluated total (one-way; a plain number shows next open)",
          "function numVal(el, normalize)" in js and "if (normalize) el.value = v" in js
          and "numVal(byId('b_salary'), true)" in js and "numVal(vi, true)" in js
          and "numVal(ai, true)" in js)
    check("owed people: drag + sort, default recent (v72.7): az/recent/custom control persisted on state.owed; the ⠿ handle on each person card reorders and pins the sort to custom",
          "function owedSortedPeople" in js and "state.owed.sort || 'recent'" in js
          and 'id="owedSort"' in html and "data-ow-drag" in js
          and "state.owed.sort = 'custom'" in js and "p.updated = new Date().toISOString()" in js)
    check("export/import cover the whole app (v72.8, selectable in v72.23): the JSON backup is async (reads the chat store) and, by default, carries the chat thread, the Ledger money log, the overlay (adj+sig) and the owed sort; the import restores all of them, recomputing adj from txns when a pre-72.8 backup lacks it",
          "idbAll(STORE_CHAT).then" in js and "obj.chat = chat" in js
          and "obj.moneyLog = state.moneyLog || []" in js  # v73.91: the export carries the FULL ledger (the v72.8 30-row truncation is gone)
          and "obj.adj = state.adj; obj.adjSig = state.adjSig || ''" in js
          and "obj.owedSort = state.owed.sort || 'recent'" in js
          and "sanitizeChatRows(data.chat)" in js
          and "sanitizeMoneyLogRows(data.moneyLog)" in js
          and "if (!data.adj) computeAdjFromTxns()" in js)
    check("import sanitizer keeps every row flavor (v72.14, v72.30, v73.45): the k allow-list covers c/x/p/i/a/r — the v72.8 list (c/x only) silently stripped the v72.10 card_payment/cash_in flavors on import, rendering them as spends with inverted before/after; v72.30 adds 'a' (the Adjustment override row); v73.45 adds 'r' (the reset audit row)",
          "if (e.k === 'c' || e.k === 'x' || e.k === 'p' || e.k === 'i' || e.k === 'a' || e.k === 'r') m.k = e.k" in js)
    check("the Backup section lets the user choose what goes into the JSON export (v72.23, user: 'a backup section in settings where u can choose which data u wanna export etc e.g. owed tab entries only'): six checkboxes in Settings (base/txns/plans/owed/log/chat), the choice persists (fin.bkSel.v1, default = everything), the export holds ONLY the ticked sections and lists them in `sections`, and the import restores only what the file holds (hasSec) — unlisted sections stay as the phone's own data",
          'id="bkBase"' in html and 'id="bkTxns"' in html and 'id="bkPlans"' in html
          and 'id="bkOwed"' in html and 'id="bkLog"' in html and 'id="bkChat"' in html
          and "function backupSelRead()" in js and "function backupSelWrite()" in js
          and "localStorage.getItem('fin.bkSel.v1')" in js
          and "obj.sections = inc" in js
          and "function hasSec(n) { return !secs || secs.indexOf(n) >= 0; }" in js
          and "if (hasSec('txns')) state.txns = impTxns;" in js  # v74.05 successor: the sanitized array (was data.txns raw)
          and "if (hasSec('owed')) saveOwed({ asIs: true });" in js  # v74.06 successor: imported as-is (no sync stamp)
          and "renderBaseStatus(); backupSelSync(); renderSetMeta(); setPage('', rtn ? { restore: true } : { fresh: true }); }" in js  # v75.22: + the scroll memory  # v74.44 successor: Settings opens on its main page
          and "backupSelRead: backupSelRead" in js)
    check("ledger edits stay in place (v72.9): the edit rewrites the txn at its OWN index (no re-file at the end), keeps the money-log row's ORIGINAL timestamp, and rebases that row + every later row by the constant delta (month lines by each row's own txn month); Undo is the exact inverse (un-rebase + original row at its position, no delete+re-add)",
          "state.txns[oIdx] = t; // in place — position preserved" in js
          and "rebase(e0, dFree, dCard, 1, dLiqE)" in js  # v74.17 successor: the liquid total rides the rebase
          and "for (var k = li + 1; k < log.length; k++) { if (log[k]) rebase(log[k], dFree, dCard, 1, dLiqE); }" in js  # v74.17 successor
          and "function monthOfTxn(tid)" in js
          and "var origRow = li >= 0 ? Object.assign({}, log[li]) : null;" in js
          and "function removeTxnRow(tid, keepInStore, deferPersist)" in js
          and "return { t: t, removed: removed, txIdx: txIdx, logIdxs: logIdxs, persist: done, adjUsed: t ? rmAdj : null };" in js  # v74.51 successor: the share the removal took rides along for Undo
          and "state.txns.splice(ti, 0, r.t);" in js
          and "var r = removeTxnRow(tid, true); // keep the persistent row (see above)" in js)
    check("owed entries: only 'they paid for me' is a real ledger txn (v72.10, the filing rule was finalized in the v72.28 follow-ups — the ledger records CONSUMPTION, not loans: ipf/itb/tmb are ledger-silent, tpf always files a Cash cash_out): cash_in remains the exact inverse of cash_out (txnAdj, manual ledger use); v72.42: card_payment settles the debt instead of inverting the charge (raw liquid + owed drop, free untouched — the v72.42 check pins it), the log row flavor i/p renders before→after correctly and nets month spend, the Account section stays on ipf/itb/tmb as an informational record (user edit: 'dont drop it anymore' — never a txn), subentries edit the linked txn in place (v72.9) and delete/undo cover entry + txn together; 'Owed' joined the add-sheet categories (out again in v72.30); the v72.28 sections + filing rules are the NEXT check",
          "var plain = { cash: amt, free: 0, card: -amt, prepay: -amt, acc: t.account };" in js  # v72.42 plain-payoff tuple (the v73.53 cashback branch sits above it); v73.83: the funder attaches to the same object
          and "var ci = { cash: -amt, free: -amt, card: 0, prepay: 0 };" in js  # v73.84 retarget: the cash_in tuple now rides in `ci` (the funder attaches after, same as the plain payoff)
          and "k: t.kind === 'card_charge' ? 'c' : t.kind === 'card_payment' ? 'p' : t.kind === 'cash_in' ? 'i' : 'x'" in js
          and '<select class="oent-acc">' in js and "owedAccOptions('CASH::Cash')" in js
          and "function owedTxnKind" not in js
          and "category: e.cat, amount: ledger, note: owedMineNote(e.note, p.name)" in js  # v74.84: the mine row carries the note
          and "if (editId) updateOwedEntry(pid, editId, payload);" in js
          and "function updateOwedEntry(pid, eid, data, opts)" in js  # v75.02: opts.conn (a confirmed friend's edit)
          and "if (names.indexOf('Owed') < 0) names.push('Owed');" not in js)
    check("v72.33 (user: 'when i ask the bot how much i should prepay in just my maribank cc, it shows the total amount i should prepay (maribank cc and maya cc combined), i want it to show only the prepay amount for the card asked'): a prepay question about ONE card answers with that card's LIVE prepay — the overlay tracks the prepay delta per card (the card txn's account name rides in txnAdj, adj.prepayBy, a delta netting to zero is dropped), the effective snapshot recomputes each card's prepay as max(0, live balance − target balance) (target_balance rides in the snapshot cards; the stored card_util_target is the fallback for old snapshots), the local status rule shows the mentioned card's prepay line (no card mentioned = the total, as before), and the coach prompt carries the per-card breakdown plus the never-quote-the-total guidance",
          "if (t.kind === 'card_charge') return { cash: 0, free: amt, card: amt, prepay: amt, acc: t.account };" in js
          and "state.adj.prepayBy[a.acc] = r2((state.adj.prepayBy[a.acc] || 0) + a.prepay * sign);" in js
          and "target_balance: d.target_balance" in js
          and "var tb = (c.target_balance != null) ? Number(c.target_balance) : r2((Number(c.limit) || 0) * (Number(c.util_target) > 0 ? Number(c.util_target) : utilT));" in js  # v74.45 successor: the card's own target first
          and "var tb = (c.target_balance != null) ? Number(c.target_balance) : r2((Number(c.limit) || 0) * (Number(c.util_target) > 0 ? Number(c.util_target) : utilT));" in chatjs
          and "var ppCards = (e.cards || []).filter(function (c) { return mentionOf(c.name, t); });" in chatjs
          and "ppCards.forEach(function (c) { lines += kv(c.name + ' prepay', money(c.prepay || 0)); });" in chatjs
          and "quote that card" in chatjs and "never the total" in chatjs)
    check("v72.34 (user: 'v72.32 has no banners, still the old toast, with delayed appearance' — the phone was still serving a PRE-v72.32 cached shell: a refresh under the old worker's cache-first control loads the old shell while the new worker activates in the background, and the 'new version' banner only arrived after 'load' + the full precache): the update now LANDS on one refresh — the worker registers at script time (no more window 'load' wrapper) and the banner shows the moment updatefound fires (hiding itself if the worker turns redundant), and the page auto-reloads the instant the new worker takes control (controllerchange, guarded: only when there WAS a previous controller that changed — a fresh install never auto-reloads)",
          "var swInitialController = navigator.serviceWorker.controller;" in js
          and "navigator.serviceWorker.addEventListener('controllerchange'" in js
          and "showSwToast(); // v72.34: as early as possible (the precache still runs)" in js
          and "nw.state === 'redundant'" in js
          and "window.addEventListener('load'" not in js)
    check("v72.35 (user: 'look at the image, ive done what u said, fyi, since the version i told u to center that toast, it never happened in in newer versions'): the <style> block is BRACE-BALANCED (no stray top-level '}' / unclosed '{') — a dangling 'cursor:pointer;text-align:center}' tail left by the v21 sync-strip removal made the CSS parser swallow the NEXT rule (the #snack base rule) as an invalid qualified rule, so the snack never had its position/left/top/pill and rendered as plain flow text above the footer in EVERY version since Phase 1, no matter what the top-banner CSS said in the source (verified in a real Chromium CSSOM: the base #snack rule was absent while #snack.show survived)",
          "cursor:pointer;text-align:center}" not in css_no_comments(html)
          and css_brace_ok(html))
    check("v72.36 (user: 'return the undo button for all toasts'): every ACTION toast offers Undo — the add toast got its v71-removed Undo back (a QUIET remove: the entry, its money-log row and the account adjustment go together, no second toast) and the Imported toast snapshots everything the file could touch (base / txns / plans / owed / money-log / overlay / chat) BEFORE the first write, its Undo re-files that snapshot (imported rows out, snapshot rows in, state restored, snapshot re-derived from the base, persisted — the load path's own steps); the informational toasts ('Already in the book', 'Exported', 'Import failed') change nothing and carry no button",
          "esc(t.category || t.account), function () {" in js
          and "removeTxnQuiet(t.id);" in js
          and "var impPrev = {" in js
          and "impPrev.chat = cloneObj(chatRows || []);" in js
          and "function restoreImportSnapshot(prev) {" in js
          and "parts.length ? function () { restoreImportSnapshot(impPrev); } : null);" in js)
    check("the owed form's sections + ledger filing follow 'What happened' (v72.28 + follow-ups, user: the 4 directions, then 'maybe we should remove the ledger entries for i paid for them and they paid me back' — the settle-by-purchase offset double-counted — an interpretation edit — 'dont drop it anymore' the Account section + the tpf 'Unsorted' fallback): the ledger records CONSUMPTION, not loans — ONLY tpf files a ledger txn (Cash implicitly, the picked category from Your numbers' budgets with 'Unsorted' fallback, negative cash_out); ipf = Account + Note, itb and tmb = Account only, all three NEVER touch the ledger (a pure loan cycle nets to zero in cash; an offset lands in the tpf entry's true category; their account pick is stored on the entry informationally); existing entries adopt the rule ONLY on edit — the linked txn is rewritten in place (id + position kept), removed, or created fresh, and undo reverses it; NO migration of old entries; the owed balance still comes from the entry records. v72.49 superseded the filing amount: YOURS files (the split part, ipf on the picked account, Category now shown for ipf too) — the v72.49 check pins the new rule; this check keeps the section mechanics + the current filing shape",
          "function owedFormSections(form, dir)" in js
          and '<div class="oent-accrow">' in js and '<label>Account</label>' in js
          and "a.style.display = dir === 'tpf' ? 'none' : ''" in js
          and "c.style.display = (dir === 'tpf' || dir === 'ipf') ? '' : 'none'" in js
          and "n.style.display = (dir === 'ipf' || dir === 'tpf') ? '' : 'none'" in js
          and "var ledger = isSplitDir ? ((dir === 'tpf') ? owed : mine) : 0;" in js
          and "var files = ledger > 0;" in js
          and "if (!cat) cat = 'Unsorted';" in js
          and "cat = e.cat || 'Unsorted';" in js
          and "date: e.d, account: 'Cash', kind: 'cash_out'," in js
          and "date: next.d, account: 'Cash', kind: 'cash_out'," in js
          and "category: e.cat, amount: ledger, note: owedMineNote(e.note, p.name)" in js  # v74.84: the mine row carries the note
          and "category: next.cat, amount: ledger, note: owedMineNote(next.note, p.name)" in js
          and "owedFormSections(f, 'ipf')" in js
          and "owedFormSections(formEl, t.value)" in js
          and "owedFormSections(f3, ee.dir || 'ipf')" in js
          and "owedCatOptions: owedCatOptions" in js
          and '<select class="oent-cat">' in js
          and 'owedAccRowState' not in js)
    check("every owed entry row carries the edit button (v72.29, user: 'add edit button for all owed entries, including the old ones from old versions'): the v72.10 e.txnId condition is gone — legacy entries (no dir/cat/acc/txnId) edit through the same form, which falls back to ipf + today + empty acc/cat and files per the v72.28 rules on save (adopt on edit, no migration); the '· ledger' chip stays the filed-entries marker",
          "'<button type=\"button\" class=\"mini\" data-ow-edit-e=\"' + esc(e.id) + '\" aria-label=\"Edit entry\">' + (e.cst === 'no' ? 'Edit and resend ✎' : 'Edit ✎')" in js  # v74.86: Edit / Delete sit in the opened row; v75.02: a rejected shared entry reads Edit and resend
          and "(e.txnId ? '<button" not in js
          and "var led = e.txnId ? (ledAmt > 0 ? 'Your ' + money(ledAmt) + ' is in the Ledger' : 'Filed in the Ledger')" in js  # v74.86: the '· ledger' chip became this details line
          and "owedPersonHTML: owedPersonHTML" in js)
    check("the owed edit expands in place (v72.29, user edit: 'when i edit an owed entry, i want the edit to expand in position'): the edit button inserts a prefilled oent-inline form right below that entry's row (Save changes + Cancel); the card-top form stays for '+ entry' adds; the person's name is tappable (data-ow-name → inline input; Enter/blur commits, empty keeps the old name, Escape cancels); Category + Account share one two-column row (oent-pair); the category options always carry 'Unsorted' (never lost when the budgets change) and a stale saved category is still appended",
          "function oentFormHTML(edit)" in js
          and "'<div class=\"oent-pair\">'" in js
          and "data-ow-edit-cancel=\"1\"" in js  # v72.30: the flag carries a value (valueless read '' = falsy → dead branch, Cancel looked broken)
          and "Save changes</button>" in js
          and "row.insertAdjacentHTML('afterend'" in js
          and "class=\"oent oent-inline\"" in js
          and "data-ow-name" in js
          and "'ow-name-in'" in js
          and "var list = names.slice();" in js
          and "if (list.indexOf('Unsorted') < 0) list.push('Unsorted');" in js
          and "if (d && list.indexOf(d) < 0) list.push(d);" in js)
    check("settings has the 'What's new in <version>' section (v72.29, user edit: 'add a section in settings on What's new with <version> containing plain word changes or updates of that version'): SHELL_NOTES holds the plain-wording changes per shell version; Settings shows the notes for the RUNNING version (SHELL_RELEASE.v), falling back to the closest older known version and hiding when nothing matches",
          "var SHELL_NOTES = {" in js
          and "function shellNotesFor(v)" in js
          and "function renderWhatNew()" in js
          and "renderWhatNew();" in js
          and 'id="wnSec"' in html and 'id="wnTitle"' in html and 'id="wnList"' in html)
    # v72.38: a release must ship its "What's new" note — v72.37 slipped and
    # Settings silently showed the previous version's notes. The running dot is
    # read from app.js itself, so the check self-updates (nothing to stamp).
    _rel = re.search(r"var SHELL_RELEASE = \{ v: (\d+\.\d+)", js)
    _run_v = _rel.group(1) if _rel else None
    check("SHELL_NOTES has a note for the RUNNING version (v72.38 gate: every release must ship its What's-new note — the running dot is read from app.js, so no stamp can drift)",
          _run_v is not None and ("'" + _run_v + "':") in js)
    # v73.47: the live stamp must be fresh — the release is ONE commit
    # (the "live re-stamp" second commit is dead), so `live` must be within
    # 30 min of the gate run (release.ps1 runs the gates right before
    # commit+push). A stale stamp means the release was stamped long ago
    # and sat unpushed — run release.ps1 again right before committing.
    _live = re.search(r"var SHELL_RELEASE = \{ v: [\d.]+, live: new Date\((\d+), (\d+), (\d+), (\d+), (\d+)\)", js)
    _fresh = False
    if _live:
        import datetime as _dt
        _stamp = _dt.datetime(int(_live.group(1)), int(_live.group(2)) + 1, int(_live.group(3)), int(_live.group(4)), int(_live.group(5)))
        _age = _dt.datetime.now() - _stamp
        _fresh = _age.total_seconds() <= 30 * 60
    check("live stamp is fresh (v73.47: one commit per release — `live` must be within 30 min of the gate run; re-run release.ps1 right before commit if this fails)",
          _fresh)
    check("v72.41 (user: 'write the x axis ticks as end of month, e.g. 30 Sep, 31 Oct, etc' + 'i wanna prepay maya cc and maribank cc separately'): (1) EVERY x-axis tick is a date — the month points sit on the last day of their month (the plotted value is that month-end projection), so the axis reads '6 Sep · 30 Sep · 31 Oct · … · 28 Feb'; the v72.37 start/middle/end special-case is gone (the compact month name stays only as the no-date fallback); (2) the Add sheet gains a direction — Spend (the old rules) vs Pay card (kind card_payment, the payoff that settles the owed balance — v72.42 corrected it to leave free untouched; a payoff must land on a CARD account, the first card is preselected, the title/button follow the mode, the deficit hint is off in payoff mode); (3) the coach's prepay action is ONE BUTTON PER card owed above its target (that card's live amount + account prefilled, Pay-card mode) — the combined button survives only as the no-per-card-breakdown fallback",
          "t: dayMonth(s.date)" in js  # v75.12: the new graph's ticks are dates too
          and "function addSheetKind(mode, type, editingKind)" in js
          and "if (mode === 'prepay') return 'card_payment';" in js
          and "if (addMode === 'prepay' && type !== 'CARD')" in js
          and 'id="addModeSpend"' in html and 'id="addModePrepay"' in html and 'class="amrow"' in html
          # v73.19: the per-card chip moved UP into the coach rows; v73.20:
          # the chip is the PILL BUTTON on the right of a plain row (the
          # plan-due design — the v73.19 full-row dig-chip look is gone).
          # chipAttr builds the data-<act> payload (amount|date|day|card,
          # the card riding the payload) and the prefill rides
          # prepayRowChip's exported handler body (same v72.41 shape:
          # that card's live amount + its own account, Pay-card mode)
          and "rowchip" in js
          and "function chipAttr(rw) {" in js
          and "function prepayRowChip(attr) {" in js
          # v73.80 retarget: the chip now passes the bare card name (it lands
          # in f_payto, "Pay to" — f_payto's values are names, not TYPE::Name).
          and "card || null, 'prepay');" in js
          and "addSheetKind: addSheetKind" in js)
    check("v72.42 (the payoff bug, user: 'fix the payoff bug and keep both numbers — floor stays on raw bank cash'): a card_payment settles the debt — it is NOT the exact inverse of card_charge (the charge already spent the free cash; the credit limit isn't money). The payoff drops the RAW liquid (adj.cash +a → effective total −a) and the owed/prepay, and leaves free UNTOUCHED (tuple free: 0, freeEffect → 0): a charge+payoff cycle nets free −amt and liquid −amt with owed 0 (the expense is real, the debt is settled) instead of erasing the expense; the money-log 'p' row shows the card line only (v74.02: the free line is gone from every row — free is untouched by a plain payoff, so the card line IS the row); cash.free and cash.total stay separate and the liquidity floor keeps running on the raw cash.total",
          "var plain = { cash: amt, free: 0, card: -amt, prepay: -amt, acc: t.account };" in js  # the PLAIN payoff tuple (v73.53: the cashback branch above it is the new-money variant); v73.83: the funder attaches to the same object
          and "function freeEffect(t, amt) { if (t && t.recordOnly) return 0; if (t.kind === 'card_payment') return t.cashback ? amt : 0; return (t.kind === 'cash_in') ? amt : -amt; }" in js  # v73.53: a cashback payoff moves free by +amt; a plain one by 0
          and "var ccFunded = e.k === 'p' && !cbRow && isCardFunder(e.w);" in js)  # v74.02: the render's payoff branch (card line only — no free line)
    check("v72.43 (prepaid cards under the old model, user: 'ive already prepaid the cards prior to this version, as such, card balance and free cash and liquid cash all changed, fix that'): the persisted overlay is NOT re-derived from txns on boot, so a pre-v72.42 phone's stored adj still carries each old prepay's old-model contribution (free inflated by the prepay total, liquid not reduced); the one-shot migration (the adj.mv model stamp) adds the {cash: +a, free: +a} delta per card_payment on boot + import — but NOT for a prepay after which a balance-override (money-log 'a') row rebased the overlay (that prepay's effect is in the sheet's numbers, not the overlay); every zeroed/fresh adj (boot initializer, both rebases, computeAdjFromTxns, the import sanitizer) carries the stamp so it fires exactly once; card owed is untouched (identical in both models)",
          "var ADJ_MODEL_V = 3" in js  # v74.18 successor: model 3 (card -> card payoffs); the v72.43 0/1 -> 2 step stays below
          and "function payoffModelDelta(txns, lastOverrideAt)" in js
          and "function migratePayoffModel()" in js
          and "migratePayoffModel(); // v72.43: one-shot re-derivation of a pre-v72.42 persisted overlay" in js
          and "if (hasSec('txns')) { migratePayoffModel(); migrateCardFundedPayoffs(); }" in js  # v74.18 successor
          and "prepayBy: {}, cashBy: {}, mv: ADJ_MODEL_V" in js  # v73.83: the per-funder cash split rides every zeroed/fresh overlay
          and "adj: { cash: 0, free: 0, card: 0, prepay: 0, prepayBy: {}, cashBy: {}, mv: 3 }," in js)  # v74.18 successor: the fresh overlay starts on model 3 (cashBy = the per-funder split, v73.83/v73.84)
    check("v72.44 (user: 'the hey jan card disappered after i logged the prepay. also should we include the prepay in the ledger summary'): (1) the paid-prepay 'Handled' row of the home coach card read an undefined variable (prepaid instead of prepayPaid) — the ReferenceError was swallowed by emit's per-render try/catch AFTER the card was made visible, so the card rendered BLANK after a prepay was logged; (2) the spend aggregates (donut, pace, spent-today, pace anomalies, the coach-note snapshot) now use ONE rule — the same one the money-log 's' line has used since v72.10: card_payment is not spend (the charge already counted), cash_in nets spend down",
          "prepaid.amount" not in js
          # v73.23: the "Partly handled — … logged on …" row is GONE (the
          # per-card chip carries the live remainder) — the v72.44 regression
          # is the no-throw (coachRows survives a paid prepay), asserted in
          # the smoke; the row-text assertion is dropped with the row.
          and "function spendOf(t) {" in js
          and "if (t.kind === 'card_payment') return 0;" in js
          and "if (t.kind === 'cash_in') return 0;" in js  # v73.8: cash_in is income, not negative spend (was -a)
          and "todaySpend += spendOf(t)" in js
          and "var sp = spendOf(t); spentM += sp;" in js  # v74.12 successor: same spend rule, plan payments split out for the pace
          and js.count("var a = spendOf(t);") >= 2
          and "var sp = spendOf(t);\n      spent += sp;" in js  # v74.12 successor
          and "spendOf: spendOf" in js
          and "F.spendOf(tn)" in chatjs
          and "var ccFunded = e.k === 'p' && !cbRow && isCardFunder(e.w);" in js)  # (3) user edit: the prepay row shows only the card change, not the unchanged free line — v74.02 generalized it: the free line is gone from EVERY row, so the payoff branch (card line only) IS the pin
    check("v72.45 (user: 'the bot dont know my cc limits / i feel like coach fin cant read my current actual numbers / i prepay in maya cc partial only but the chip is still not showing for that in the hey jan card. i want it to still show the remaining / salary is expected every 15th and used in the projection / insights on my finances based on every salary cycle (15th) / i can confirm somewhere if the salary has already entered prior to 15'): (1) the coach snapshot's CARD rows carry the LIVE per-card balance (the effective overlay, not the sheet as-of) + the stored credit limit + utilization; (2) a PARTIAL prepay keeps its per-card chips + a 'Partly handled — … still owed' row + the live 'prepay' alert — keyed on the remaining, only the full settlement takes them down; (3) the salary lands on the salary_day (the 15th, a new Your-numbers field, cutoff-day fallback): the cycle is 15th -> 14th (pure cycleDataFor), the expected amount is the cycle month's override when > 0 else the base salary (the sheet's pre-payday zero is 'not in yet', not 'no salary'), the 'Salary in' chip is a real cash_in (a third Add-sheet direction, CASH-only) the cycle reads back — even an early 13th one, which is excluded from the cycle spend so it cannot sink the previous cycle; (4) the projection gains the explicit payday point (actual receipt date once logged), the hero carries due / in, Home gets a 'This cycle' block, and the cycle rides the shared snapshot as a deterministic finding",
          "function cardEff(name) {" in chatjs
          and "var bal = c ? (Number(c.balance) || 0) : (Number(a.value) || 0);" in chatjs
          and "' [limit ' + money(lim)" in chatjs
          and "if (F && typeof F.cycleData === 'function') {" in chatjs
          and "'- salary ' + money(cyc.expected)" in chatjs
          and "IN on ' + cyc.received.date" in chatjs
          and "function salaryDayOf(b) {" in js
          and "function expectedSalaryFor(month, b) {" in js
          and "function cycleDataFor(month, b) {" in js
          and "function cycleData() {" in js
          and "if (mode === 'salary' || mode === 'moneyin') return type === 'CARD' ? 'card_payment' : 'cash_in';" in js  # v73.52: the pin moved again — Money in on a CARD is a payoff (the v73.8 CASH-only guard is gone)
          and 'id="b_sday"' in js
          and "b.salary_day = sd > 0 ? sd : (b.cutoff_day || 15);" in js
          and "cycle: cycI," in js and "var cycI = cycleData();" in js  # v74.11 successor: computed once
          # v73.33: the hero-sub salary string left with the hero block — the
          # surviving 'Salary (the' is the salary row-chip's prefill note
          and "'Salary (the ' + ordinal(Number(parts[2]) || 15) + ')'" in js
          and "act: 'salary'" in js  # v73.19: the 'Salary in' chip moved up into the coach rows (the old coachActs button is gone)
          and "id=\"actSalary\"" not in js  # v73.19: the old coachActs salary chip is GONE (moved up into the rows)
          and "id=\"actPrepay\"" not in js  # v73.19: the old coachActs prepay chip is GONE (per-card rows replaced it)
          and "function prepayRowChip(attr) {" in js  # v73.19: the prepay row-chip's handler body
          and "function salaryRowChip(attr) {" in js  # v73.19: the salary row-chip's handler body
          and ".rowchip{" in html  # v73.20: the row-chip pill styling (the plan-due design for every action row)
          and "This cycle" in js  # v73.94: the cycle label is the strip title (insBlock deleted)
          # v73.57: the v72.45 salDelta/proration lines are GONE (the 2-month
          # step chart replaced the base-matrix plot) — the salary now lands
          # as a step event on the next payday (the v73.57 pin asserts it).
          and "var salDelta = 0, salDate = null;" not in js
          and "pts.splice(1, 0, { label: dayMonth(salDate), v: vAtSal, date: salDate });" not in js
          and "ev(salISO, salCycle.expected);" in js
          and "var prepayActive = info.prepayActive;" in js
          # v73.23: the 'Partly handled — … still owed' row is GONE (the
          # per-card chip carries the live remainder) — those two assertions
          # are dropped with the row; the live 'prepay' alert is kept.
          and "alerts.push('prepay'); // v72.45" in js
          # v73.26: the return line grew (count + linked for the plan
          # accumulation) — the v72.45 assertion is updated to the new shape.
          and "if (pLast) out = { amount: r2(pSum), date: pLast.date, count: pCount, linked: !!(out && out.planRef) };" in js
          and "if (receivedId && t.id && t.id === receivedId) return;" in js
          and "cycleData: cycleData" in js)
    check("v72.46 (user: 'after i prepay, i ask coach fin again for the cc util rate and it gave the old util rate, it did not update. how stupid can coach be? should i just offload that task to the rule engine'): the util question is answered by the DETERMINISTIC rule engine with LIVE numbers — (1) 'util rate' (not just 'utilization') hits the status intent, per-card, no API call; (2) the effective card is live end-to-end: balance + utilization are recomputed from the overlay-inclusive balance in BOTH app.js effectiveSnap() and chat.js loadCtx(), and the map runs over the CLONE — the v72.33 original mapped over the live state and only got away with it because prepay was idempotent (a non-idempotent write-back would have compounded the overlay into state on every render); (3) the LLM system prompt carries the precedence rule — the numbers list is current as of now and supersedes anything said in earlier turns; (4) the v72.46 stamps (SHELL_RELEASE, SHELL_NOTES, SW cache)",
          r"util: /\butiliz|\butil\b/.test(t)" in chatjs
          and "c.balance = r2(bal);" in js
          and "c.util_pct = lim ? r2(bal / lim * 100) : null;" in js
          and "e.cards = (e.cards || []).map(function (c) {" in js
          and "eff.cards = (eff.cards || []).map(function (c) {" in chatjs
          and "c.util_pct = lim ? r2(bal / lim * 100) : null;" in chatjs
          and "it supersedes anything said in earlier turns" in chatjs)
    check("v72.47 (user: 'u did not update this log as completed — rename the prepays and future cc payments from Unsorted to CC Payment'): the v72.44 reco's label half finally ships — (1) every card-payment money-log row (k 'p') reads 'CC Payment' in the ledger: a logged prepay AND a future-dated one (the chip prefills the 14th, so an early log lands in the future) — row label + the edit toast + the chat 'Logged …' confirmation; (2) the category filter gets its own CC Payment option and the Unsorted filter no longer swallows prepays; (3) a prepay contributes zero spend, so it can no longer leave a phantom 'Unsorted 0' slice in the by-category donut or a 'Unsorted 0.00' line in the coach-note breakdown; (4) the v72.47 SHELL_NOTES entry (its stamp pins are the generic gate's — they move with every release)",
          "lab = e.k === 'p' ? 'CC Payment' : (e.c || 'Unsorted');" in js
          and "if (mlFilterCat === '__ccpay__') return e.k === 'p';" in js
          and "if (mlFilterCat === '__unsorted__') return e.k !== 'p' && (!e.c || e.c === 'Unsorted'); // v75.07" in js
          and 'value="__ccpay__">CC Payment' in js
          and "t.kind === 'card_payment' ? 'CC Payment'" in js
          and "m.doneNote = " in chatjs  # v75.20 (the chat mockup): the chat's 'Logged …' message became the on-card confirmation
          and "if (!a) return; // v72.47" in js
          and "if (!amt) continue; // v72.47" in chatjs
          and "'72.47': [" in js)  # v72.48: per-release stamp pins live in the generic gate (sw cache + footer + running-version note); only the SHELL_NOTES entry is permanent
    check("Owed + Ledger hide the old entries behind 'See more' (v72.29, user edit: 'in owed and ledger, when enrties are more than 5, hide the old ones in a see more which when clicked shows the next 5 old entries and another see more'): each person card renders only the first 5 rows (newest first) and a data-ow-more button reveals 5 older per tap (in-memory owedShown, resets on reload); the money log does the same (mlShownCount, resets on a filter change)",
          "var owedShown = {};" in js
          and "var limit = owedShown[p.id] || 5;" in js
          and "data-ow-more" in js
          and "owedShown[moreE] = (owedShown[moreE] || 5) + 5;" in js
          and "var mlShownCount = ML_PAGE;" in js  # v73.92: the Ledger page is 10 (ML_PAGE), step 10 (ML_STEP) — the store is infinite
          and "var limited = shown.slice(0, mlShownCount);" in js
          and 'id="mlMore"' in js
          and "mlShownCount += ML_STEP; renderMoneyLog();" in js
          and "mlFilterCat = mlf.value; mlShownCount = ML_PAGE; renderMoneyLog();" in js)
    check("v72.30 (user, four items): (1) 'Owed' is out of the add-sheet categories (old ledger rows keep their data — no migration); (2) the owed in-place edit Cancel closes the form — the valueless flag attribute read '' (falsy) so the handler branch never fired, it carries a value now; (3) 'See less' beside 'See more' in Owed (data-ow-less; re-hides 5 per tap, floor = the first page of 5; hides itself there) and the Ledger (mlLess, same floor); (4) the account balance override: the account row's third column is labeled the current balance, and a saveBase that moves a debit/card account's value files the SIGNED diff as a moneyLog-ONLY row (no txn — the base rebase already zeroed the overlay, and the spend insights sum txns, so they can never be skewed) under category 'Adjustment' (k='a', f = the new effective free, o = the card owed after on card rows, no tid = an audit record corrected by the next override); 'snap' re-renders the ledger for this; the import sanitizer keeps the 'a' flavor",
          "function accountBalanceDiffs(oldB, newB)" in js
          and "function fileBalanceAdjustment(name, kind, diff, perAcc)" in js  # v74.51 successor: + the per-account flag
          and "(acctDiffs || accountBalanceDiffs(prevBase, state.base)).forEach" in js  # v74.51 successor: the per-account diffs (typed − live) first
          and "l: 'Adjustment', c: 'Adjustment'" in js
          and "n: r2(diff), k: 'a'" in js
          and "Changing a balance files the difference in the Ledger as an <b>Adjustment</b>" in js  # v74.42: the accounts note was shortened (same meaning)
          and "var isAdj = e.k === 'a' || e.k === 'r';" in js  # v73.45: 'r' (reset audit row) joins the Adjustment render family
          and "var down = add ? !inflow : inflow;" in js  # v74.02: the adjustment's red/green side (card row: more owed = down; debit: less cash = down) — the freeTxt-suppression clause was replaced by the free-line removal
          and "data-ow-edit-cancel=\"1\"" in js
          and "var lessE = t.getAttribute && t.getAttribute('data-ow-less');" in js
          and "owedShown[lessE] = Math.max(5, (owedShown[lessE] || 5) - 5);" in js
          and "ow-pag" in js and "ow-pag" in html
          and 'id="mlLess"' in js and "ml-pag" in js and "ml-pag" in html
          and "mlShownCount = Math.max(ML_PAGE, mlShownCount - ML_STEP);" in js  # v73.92: Ledger page 10 / step 10 (the Owed pager keeps its 5/5)
          and "names.push('Owed')" not in js
          and "prevTxn.category || 'Unsorted'" in js
          and "renderBaseStatus, seedCategories, renderMoneyLog, renderMood, reconRender]" in js  # v73.74: the snap key gained reconRender (a base save must repaint the Reconcile card); v73.0: renderMood + v73.2: the pulse ride the snap key; v73.14: the due strip left the list; v73.33: the pulse (renderRecap) left the list
          # v73.79 retarget: renderCcCards left every key with the CC card (boss: 'remove the card summary in the home tab') — the ledger tail moved back
          and "updateChargeHint, renderHero, renderBaseStatus, seedCategories, renderMoneyLog, renderMood, reconRender]" in js)
    check("v73.79 (boss: 'remove the card summary in the home tab'): the 2-cell CC summary card (v73.69) is GONE — the #ccCards section is out of index.html, its CSS (ccrow/utilpill/ccgrid) is deleted, renderCcCards is a no-op kept for export call-compat, and it is off every repaint key (txn/plan/snap/adj/ui)",
          "function renderCcCards() { /* v73.79" in js  # the no-op (em-dash avoided: v73.76 pin-escaping lesson)
          and 'id="ccCards"' not in html
          and 'id="ccCardsBody"' not in html
          and "utilpill" not in html and ".ccrow" not in html and "ccgrid" not in html  # .ccrow (the class def) — bare 'ccrow' false-matches .oent-accrow
          and "renderCcCards" not in js.replace("function renderCcCards() { /* v73.79: no-op", "").replace("renderCcCards: renderCcCards", "")
          and "renderCcCards: renderCcCards" in js)
    check("v73.70 (boss: 'allow sorting of entries based on the payment method'): a SECOND ledger dropdown (#mlFilterM) filters by the row's payment method (the e.m account — 'Maya CC', 'MariBank CC', 'MariBank', 'Cash', …); a prepay row with no account falls back to 'CC Payment' (the v72.47 name); the value rides the '__m:' prefix so it can't collide with a same-named category; it ANDs with the category filter, and a filter change resets the See-more page",
          "var mlFilterM = ''" in js
          and "byId('mlFilterM')" in js
          and 'id="mlFilterM"' in html
          and '__m:' in js
          and "var mv = (e.k === 'p' && !e.m) ? 'CC Payment' : (e.m || '');" in js
          and "if (mv !== mlFilterM.slice(4) && !(mvT && mvT.account === mlFilterM.slice(4)) && !(sf&&sf.other.account===mlFilterM.slice(4))) return false;" in js
          and "mlfM.onchange = function () { mlFilterM = mlfM.value; mlShownCount = ML_PAGE; renderMoneyLog(); };" in js  # v73.91: the page reset uses ML_PAGE
          and ".ml-fbar select+select" in html)
    check("v73.71 (the CC-card ≠ hero diagnosis — the boss's cards-owed 12,295.52 vs the CC card's 9,620.75): prepayBy is an INCREMENTAL accumulator (addAdj only writes it when the txn carries the `account` field), so card charges logged before the per-card field existed bumped the TOTAL adj.card but never the per-card split — the CC card rows (and chat) went stale under the authoritative hero total. Fix: migratePrepayBy rebuilds the split from the txns (the same txnAdj deltas) and reconciles it to adj.card (scaling the missing share in proportionally); it runs on boot (after migratePayoffModel) and on import (after the payoff migration), is idempotent (no write when the split already matches), and sanitizeAdj now keeps the per-card split through exports",
          "function migratePrepayBy()" in js
          and "migratePrepayBy(); // v73.71: one-shot rebuild of the stale per-card prepay split" in js
          and "if (hasSec('txns')) migratePrepayBy();" in js
          and "if (Math.abs(sum - a.card) > 0.004 && sum !== 0) {" in js
          and "migratePrepayBy: migratePrepayBy" in js
          and "prepayBy: pb" in js)
    check("v73.73 (boss-approved mockup_reconcile_money.html): the RECONCILE feature on the Money tab - match the app's running numbers to what the bank shows, SEPARATE from rebase (rebase keeps its 'Adjustment' rows; reconcile files 'Reconcile · <account>' = NEW - LIVE, the discrepancy found, not the delta from the anchor). Two cards: Cards (each CC, live balance, limit + due line) and Cash & Debit (Total cash -> Cash + the debit accounts, the boss's one-wallet hierarchy). Only the DIRECTLY-edited row files: edit Total cash -> the correction is absorbed by Cash (debits stay put) -> ONE Reconcile · Cash row; edit Cash or a debit -> its own row, the total mirrors; no zero rows. The save re-anchors the base to the live values and zeroes the overlay (like rebase), files the Reconcile row (k='a' family so the ✕ reverses the base move; label 'Reconcile' keeps it distinct from a rebase 'Adjustment'), and skips the Adjustment (skipAdjustment). A reconciled card balance flows straight into its due (the due derives from the live balance). The per-debit live display distributes the global cash overlay proportionally to the base values (exact when the overlay is zero); the total is always exact (base - adj.cash)",
          "function reconData()" in js
          and "function reconSetInput(id, v, raw)" in js
          and "function reconChanged(d)" in js
          and "function reconSave()" in js
          and "function fileReconcileRow(name, kind, diff)" in js
          and "l: 'Reconcile', c: 'Reconcile', nt: 'reconciled to the bank'" in js
          and "saveBase(b, { skipAdjustment: true }); // the Reconcile row IS the audit" in js
          and "reconState.vals.cash = r2(v - other);" in js
          and "reconData: reconData" in js
          and "reconSave: reconSave" in js
          and "renderPlans, reconRender]" in js
          and 'id="reconcile"' in html
          # v73.85: the floating reconbar band is GONE (retargeted) — the
          # Cancel / Reconcile actions render inside the card (.lnacts row)
          and 'id="reconBar"' not in html
          and "reconBarUpdate" not in js
          and ".lnacts{display:flex" in html
          and 'id="reconGoBtn"' in js
          and 'id="reconCancelBtn"' in js
          # v73.75: ".reconrow{display:flex" retargeted to ".lnrow{" — the compact
          # Live-numbers card rows (the reconrow markup died with the old UI)
          and ".lnrow{display:flex" in html)
    check("v73.75 (boss-approved mockup_compact_livenumbers.html): the Money tab's PROJECTION card (and the overlay reset bar that lived inside it) + the Ledger tab's SPEND-PACE card are GONE; the Reconcile UI is now ONE compact 'Live numbers' card in the pace card's old slot (Cards group + Cash & Debit group, tap-to-edit amounts, no LIVE chips, no audit-only note, Will-file box only while editing); the ledger entries lose the 'month spent X → X' chip and the row-tap edit — each entry gets its own ✎ (opens the edit sheet) beside the ✕",
          "function renderProjection" not in js
          and "function renderPace" not in js
          and "function reconStartEdit(id) {" in js
          and "reconStartEdit: reconStartEdit" in js
          and "<h2 style=\"margin-top:0\">Wallet</h2>" in js  # v75.77: renamed
          and "class=\"lngrp\">Cards' + (lSum > 0" in js
          and "class=\"lngrp\">Cash &amp; Debit</div>" in js
          and "livchip" not in js
          and "Reconcile rows are audit-only" not in js
          and "Tap an entry to edit it" not in js
          and "data-ml-edit=\"" in js
          and "\\u270e</button>" in js  # the ✎ per entry
          and "'month spent ' + money(sBefore)" not in js
          and "data-ml-edit=\"' + esc(e.tid) + '\" title=\"Tap to edit\"" not in js
          and 'id="projection"' not in html
          and "paceBox" not in html
          and ".lnrow{display:flex" in html
          and ".lngrp{" in html)
    check("v73.76 (boss-approved mockup edit): the compact Live-numbers card FOLDS BY DEFAULT — collapsed state is just the header bar with a chevron; tapping the header toggles it, tapping an amount auto-expands (reconStartEdit sets reconOpen), and save/cancel fold it back. reconToggle exported for the smoke",
          "var reconOpen = false;" in js
          and "function reconToggle() { reconOpen = !reconOpen; reconRender(); }" in js
          and "var open = reconOpen || !!(reconState && reconState.touch)" in js  # v75.75: + always open in the Live sheet
          and "class=\"card ln'" in js
          and "(open ? '' : ' folded')" in js
          and 'id="lnHead"' in js
          and "head.onclick = reconToggle;" in js
          and "reconOpen = true; // v73.76: tapping an amount auto-expands a folded card" in js
          and "reconOpen = false; // v73.76: a finished edit folds the card back" in js
          and "reconOpen = false; // v73.76: a dropped edit folds the card back" in js
          and "reconToggle: reconToggle" in js
          and ".ln .lnchev.open{transform:rotate(90deg)}" in html
          and ".ln.folded .lnbody{display:none}" in html)
    check("v73.77 (boss: 'types right to left' + 'allow quicksum like the other fields and use the full keyboard'): the recon amount input drops inputmode=decimal (the numeric keypad anchored the caret right and had no operators) -> plain text, full keyboard, same as f_amount (v71); the typed value runs through reconParseInput (evalExpr quick sums + last-valid-number fallback so a mid-typing '12000-' never blanks the delta/Will-file preview); reconParseInput exported for the smoke",
          "function reconParseInput(raw) {" in js
          and "var v = evalExpr(raw);" in js
          and "if (v == null) v = parseFloat(raw);" in js
          and "var v = reconParseInput(inp.value);" in js
          and "reconParseInput: reconParseInput" in js
          # v73.85 retarget: the recon input line gained the quick-sum
          # placeholder (the f_amount match) between autocomplete and value
          and "type=\"text\" autocomplete=\"off\" placeholder=\"0.00, or a quick sum like 300-125+10\" value=\"" in js)
    check("v73.78 (boss: 'typing still rtl — 4 then 34 then 234 then 5234'): the recon input now shows the RAW typed text (reconState.raw / reconInputValue), never the parsed number — the parsed value reset the caret to 0 on every keystroke re-render (digits landed at the left edge) and clobbered mid-typing quick-sum expressions. The oninput handler passes the raw text through to reconSetInput (v73.86: the caret-capture dance is gone with the per-keystroke re-render — the input node is stable, see the v73.86 pin)",
          "function reconInputValue(id) {" in js
          and "reconState.raw[id] = raw; // keep the exact typed text" in js
          and "reconSetInput(inp.getAttribute('data-recon'), v, inp.value);" in js
          # v73.86 retarget: the caret-capture dance (old selectionStart +
          # setSelectionRange on the re-rendered node) is DELETED — the input
          # node is now stable across keystrokes, so there is no new node to
          # restore the caret onto (the v73.86 pin covers the new mechanism)
          and "reconSetInputLive(id);" in js
          # v73.85 retarget: the input line gained the quick-sum placeholder
          # (the f_amount match), so the value pin now includes it
          and "value=\"' + esc(reconInputValue(a.id)) + '\" data-recon=\"" in js)
    check("v73.86 (boss: 'the recon field's 123/ABC mode resets to ABC after every digit'): the per-keystroke re-render is GONE — reconSetInput no longer calls reconRender() (that replaced the input node each keystroke, and a fresh <input> re-negotiates with the IME, resetting the 123/ABC mode per digit). Instead reconSetInputLive surgically updates only what a keystroke changes: the edited row's delta line (the row's <input> stays the SAME node), the Cash row's delta on a Total edit, and the Will-file box + .lnacts button row (appear at the first nonzero delta, vanish at zero). reconRender() stays for the state transitions (start/save/cancel/external repaints). The card HTML is built by reconCardHTML (shared by reconRender and the smoke) and the delta/fil-line HTML by reconDeltaHTML/reconFilLine (shared by the full render and the surgical update — one code path, the v73.73 lesson). Smoke PART 29 v73.86 block: the input node is the same object across keystrokes, the delta/box/buttons update in place, and a Total edit re-derives the Cash row in place",
          "function reconSetInputLive(id) {" in js
          and "function reconCardHTML() {" in js
          and "function reconDeltaHTML(d, filLine) {" in js
          and "function reconFilLine(a, d) {" in js
          and "reconSetInputLive(id);" in js
          and "var h = reconCardHTML();" in js
          and "lnr.appendChild(nd);" in js
          # the per-keystroke re-render + caret dance are gone
          and "var caret = old && old.selectionStart" not in js
          and "inp.setSelectionRange(caret, caret);" not in js)
    check("v73.87 (boss: 'reconcile maya cc to 2700 and total cash goes back to 10000 instead of 8600'): the CARD branch of reconSave re-anchors the DEBITS to their exact live values before the overlay zeroes — v73.86 and earlier re-anchored the cards only, so the payoffs/spends that rode adj.cash evaporated from the cash side and the base total came back BARE (the boss's 10,000 -> 10,000 instead of 8,800). The cash branch already had this loop; the card branch now does too: each named debit -> its exact live (base - cashBy[name], v73.83), and the Cash residual (totalLive - the named debits' live) lands in a real Cash account (created if needed, the cash branch's absorption rule) so the base total = totalLive EXACTLY. Smoke PART 33: the boss's dummy scenario end-to-end, asserted against PRE-save readings (the v73.73 S2 self-fulfilling read is retired)",
          "var otherLive37 = 0;" in js
          and "var cashResid37 = r2(cashRow37 ? cashRow37.live : 0);" in js
          and "b.accounts.push({ name: 'Cash', kind: 'debit', value: cashResid37, limit: 0, note: '' });" in js)
    check("v73.88 (boss: 'port the wip CC cycle model, toggle for +-5 days from billing date, and fix the settings bug where the app does not follow the per-card billing/due dates'): the CC CYCLE MODEL, forward-ported from the wip branch with two boss mods. (1) PER-CARD DATES: every card has its OWN billing_day/due_day (the global prepay/cutoff/due days are new-card defaults only); the settings bug was readBaseForm saving a per-card day ONLY when 1..28, so a 29-31 day was silently dropped and migrateCardDays re-stamped the global default — days are 1..31 now and every date math clamps to the month length. (2) THE TOGGLE WINDOW: a card charge within ±5 days AROUND the card's billing date gets a THIS/NEXT CYCLE pill on its ledger row (the wip window was billing-5..billing only); outside the window there is no pill (after = next cycle by definition, before = this cycle). (3) AUTO DUE: the coach's card-payment row amount is cardDueData's auto due — live balance minus post-window charges minus in-window charges tagged NEXT — or the due_override when set (the (auto)/(manual) provenance rides the row text); the hero OWE stays the full balance. migrateCardDays stamps per-card days from the globals on every base load (saveBase + the import/merge/IDB paths), existing values always win",
          # (1) the per-card cycle math (pure, exported for the smoke)
          "function cardDueData(card, txns, b, todayStr, balOverride) {" in js
          and "function cardCycleInfo(card, dateStr, b, todayStr) {" in js
          and "function migrateCardDays(b) {" in js
          and "function txnCyclePill(t, todayStr) {" in js
          and "function toggleTxnCycle(tid, todayStr) {" in js
          and "cardDueData: cardDueData" in js and "migrateCardDays: migrateCardDays" in js and "txnCyclePill: txnCyclePill" in js and "toggleTxnCycle: toggleTxnCycle" in js
          # (2) the settings fix: days are 1..31 (the wip 1..28 cap is gone)
          and "if (bd >= 1 && bd <= 31) acc.billing_day = bd;" in js
          and "if (ud >= 1 && ud <= 31) acc.due_day = ud;" in js
          and "acc.due_bill = cloneObj(priorCard.due_bill);" in js
          and "data-r=\"billing\"" in js and "data-r=\"dued\"" in js and "data-cardbill=" in js and "data-r=\"duo\"" not in js
          # (3) the ±5-day window AROUND the billing date (boss mod)
          # v73.90 retarget: the +-5 day window now crosses month boundaries
          # (addDays) - a billing date of 30 has a window ending in the NEXT
          # month, not clamped to the 31st of the billing month
          and "var winStart = isoAdd(prevBillDate, -5);" in js and "var winEnd = prevBillDate;" in js  # v74.82 retarget: the window is the 5 days UP TO the latest cut (the billing cycle)
          # (4) the auto due: balance minus next-cycle charges, override wins
          and "due: remaining, autoDue: autoDue," in js and "override.cut === prevBillDate" in js and "cardBillPaid(card, txns, prevBillDate, today, override.after)" in js
          # (5) the ledger pill + its binding (tap toggles, no row editor)
          and "data-cycletag=" in js and "var cy = body.querySelectorAll('[data-cycletag]');" in js
          and "if (t.cycle === 'next') delete t.cycle; else t.cycle = 'next';" in js  # v74.82 retarget: 'next' = posted after the cut
          # (6) migrateCardDays on every base load (the settings-follow path)
          and "state.base = migrateCardDays(migrateBaseKinds(b));" in js
          and "state.base = migrateCardDays(migrateBaseKinds(merged.base));" in js
          and "state.base = migrateCardDays(migrateBaseKinds(nb));" in js
          and "state.base = migrateCardDays(migrateBaseKinds(m.value));" in js
          # (7) the coach row: the per-card due drives the amount
          and "var cd = cardDueData(baseCard, state.txns, state.base, d.today, c.balance);" in js
          and "var amt = cd.due;" in js
          # (8) the pill CSS + the What's-new note
          # v73.90 retarget: the port shipped as v73.90 (v73.88 was never
          # live), so the running-version note is keyed '73.90'
          and ".cyclepill{" in html
          and "'73.90': [" in js)

    check("v73.89 (boss: 'unaccounted changes in the CC balances shortly AFTER I reconcile'): the gate's clock is DURABLE — lastReconAt() scans the money log for the newest rebasing 'a' row, but the log is capped at ML_CAP=30, so once 31 newer rows evict the reconcile's 'a' row the scan falls back to 0 (gate OFF), the boot rebuild re-includes already-absorbed history, and its rescale smears the CURRENT overlay across the cards by historical proportions. Every overlay-zeroing event (reconcile, Settings override, sheet rebase, 1k reset, boot recompute) now stamps lastRebaseAt on the persisted adj (stampRebase, cap-immune); lastRebaseAt() = max(stamp, legacy scan) feeds migratePrepayBy / migrateCashBy / the reconData cashBy-usable check, and a no-rescale guard keeps a stored split when the rebuild window is empty. Smoke PART 34: the eviction scenario end-to-end (cross-reconcile, 31 filler rows, post-reconcile charge, boot rebuild — no drift, the other card untouched)",
          "function lastRebaseAt() {" in js
          and "function stampRebase() {" in js
          and "var lastR = lastRebaseAt();" in js
          and "attributedCashTotal(state.txns, lastRebaseAt())" in js
          and "state.adj.lastRebaseAt = Date.now();" in js
          and "if (Object.keys(by).length === 0 && Object.keys(cur).length > 0 && Math.abs(a.card) > 0.004) return;" in js)
    check("v73.91 (boss: 'can we keep 50 rendered, then see more/less show/hide 20 more/less, still infinite storage and all infinite are viewable with the see more'): the moneyLog store is INFINITE — the v72.8 ML_CAP=30 truncation is gone from every push site (logMoney, base-save, reconcile, settings override, undo re-push), the export (full ledger in the JSON), and the import sanitizer (no slice); the ONLY limit is the Ledger pager (ML_PAGE / ML_STEP), floor = the first page, filter changes reset to it. v73.92 retargeted the page to 10/10. Smoke PART 36: a 140-row store survives a push, renders the first page, pages to all 140, steps back down, and an export carries all 140",
          "var mlShownCount = ML_PAGE;" in js
          and "mlShownCount += ML_STEP; renderMoneyLog();" in js
          and "mlShownCount = Math.max(ML_PAGE, mlShownCount - ML_STEP);" in js
          and "mlShownCount > ML_PAGE ? '<button type=\"button\" class=\"addrow\" id=\"mlLess\">See less</button>'" in js
          and "obj.moneyLog = state.moneyLog || []" in js
          and "return out; // v73.91: no cap" in js
          and "state.moneyLog.length > ML_CAP" not in js
          and "'73.91': [" in js)
    check("v73.92 (boss: 'instead of 50 show only 10 initially, then see more/less by 10 upto infinity'): the Ledger pager page is 10 rows and the step is 10 (was 50/20) — the store is still infinite and every row is reachable through See more/See less; the Owed pager keeps its 5/5. Smoke PART 36: first page renders 10, pages 20/30/.../140, See more gone on the last page, See less hides at the 10-row floor, the oldest row is reachable",
          "var ML_PAGE = 10, ML_STEP = 10;" in js
          and "var mlShownCount = ML_PAGE;" in js
          and "mlShownCount += ML_STEP; renderMoneyLog();" in js
          and "mlShownCount = Math.max(ML_PAGE, mlShownCount - ML_STEP);" in js
          and "'73.92': [" in js)
    check("v73.93 (boss: 'make the cards due in hero card expandable/collapsible (collapsed by default)'): the hero's THIS-cycle Cards owed row is a tap target (cbCardsRow, div[role=button], state.cbCardsOpen in-memory, defaults collapsed - never persisted): collapsed = no sub-rows; expanded = the per-card breakdown (LIVE balances from the effective snapshot + each card's own due date via cardDueData, the v73.90 per-card cycle math); the Plan dues row keeps its own flag (cbPlansOpen) and is untouched. Same in-memory-flag + div[role=button] pattern as the Plan dues row (v73.37/v73.56) - no button-in-button. Smoke PART 37: collapsed by default, tap expands the per-card sub-rows with each card's own due date, tap collapses, the plans row stays independent",
          "cbCardsOpen: false, // v73.93" in js
          and 'id="cbCardsRow" role="button"' in js
          and "state.cbCardsOpen = !state.cbCardsOpen;" in js
          and "var cardsOpen = !!state.cbCardsOpen;" in js
          and "var dueTxt = '';" in js  # v75.01: the sub-row is the card's balance only (the due date left it)
          and ".cbrow.cbcards{cursor:pointer" in html
          and ".cbrow.cbplans .chev.open,.cbrow.cbcards .chev.open{transform:rotate(90deg)}" in html
          and "'73.93': [" in js)
    check("v73.94 (boss: 'tweaks: (headroom) x/day, days left, spent in app today / no more more details / move the card above the coach card'): the Insights card is a 3-CELL CYCLE STRIP (approved mockup v4) - Headroom (net free / cycleDaysLeft, green, red when free is negative, a /day unit) + Days left this cycle + Spent in app today (only when todaySpend > 0). The Today / Next-7-days / This-cycle text blocks (treat check, 7-day one-liners, cycle detail) are DELETED - no more details; the treat input control is gone from the card header; the card title is dynamic ('This cycle - OCT 15 -> NOV 14'); the card moved ABOVE the coach card in index.html; the coach's good branch now references the REMAINDER of today's headroom (hDaily - todaySpend) instead of quoting the daily number twice (one number, one home). Smoke PART 38: the strip renders the 3 cells with the seed's real math, the title names the cycle, the coach sub quotes the remainder, and the old block copy is gone",
          "var hDays = d.cycleDaysLeft || daysLeft;" in js
          and "var hDaily = hDays > 0 ? r2(Math.max(0, free) / hDays) : 0;" in js
          and "class=\"p\"><div class=\"k\">Per day</div>" in js  # v74.21: 'Per day' (was 'Headroom')
          and "<span class=\"unit\">/day</span>" in js
          and "Payday" in js  # v74.21: 'Payday' (was 'Days left this cycle')
          and "id=\"insTitle\"" in html
          and "left of today’s headroom" in js
          and "var hDailySub = hDaysSub > 0 ? r2(Math.max(0, freeN) / hDaysSub) : 0;" in js
          and ".pace .p .v .unit{font-size:9.5px" in html
          and "id=\"insights\" class=\"card\"" in html
          and "id=\"coach\" class=\"card coach\"" in html
          and html.index('id="insights"') < html.index('id="coach"')
          and "'73.94': [" in js)
    check("v73.95 (boss: 'why is there NO spent cell - fix it; rename to spent today; headroom x/day font a lil smaller so it fits one row'): the Spent-today cell is ALWAYS rendered (no more conditional hiding on todaySpend > 0) and renamed from 'Spent in app today' to 'Spent today'; the Headroom value gets the .sm size (12px, white-space:nowrap) so 'PHP X,XXX.XX/day' fits one row. Smoke PART 38: the Spent-today cell always renders with today's spend, the old label is gone, the Headroom value uses .sm",
          '<div class="k">Spent today</div>' in js
          and "if (todaySpend > 0) cells" not in js  # the conditional hiding is gone (always rendered)
          and 'class="v sm"' in js
          and ".pace .p .v.sm{font-size:12px;white-space:nowrap}" in html
          and "'73.95': [" in js)
    check("v73.96 (boss-approved mockup_committed_sections.html: 'use another colors for expenses and saving for and make the order home,committed,ledger,owed' + 'Ship it'): the Money tab is renamed COMMITTED (the other half of the hero's Free/unallocated — the money already spoken for) and sits second in the tab bar (Home · Committed · Ledger · Owed). It opens with a one-line summary: this cycle's committed total (the SAME cyclePlanDeduction math the hero's Plan dues row uses, so the tab proves the hero's number) + the % of free cash it speaks for. The plans list is SECTIONED by kind — Expenses (amber) / Saving for (blue) — inside the One-offs/Recurring tabs, each section label carrying the count + subtotal, goal rows tint their amount blue, and EMPTY sections are hidden. The add sheet gains the 'This is for' toggle (Expense default / Saving for); p.kind rides the record ('goal' or 'expense') and old plans (no field) migrate to expense. Smoke PART 39: the sections render with subtotals, the summary quotes cyclePlanDeduction + freeNet, and the kind round-trips through addPlan",
          '<h2>Bills &amp; plans</h2>' in html and 'data-tab="money">Plans</button>' in html  # v75.43 retarget: plain words
          and 'data-tab="home">Home</button>' in html and 'data-tab="ledger">Ledger</button>' in html and 'data-tab="owed">Owed</button>' in html
          and html.index('data-tab="home"') < html.index('data-tab="money"') < html.index('data-tab="ledger"') < html.index('data-tab="owed"')
          and 'id="committedSum"' in html and 'id="committedSumV"' in html and 'id="committedSumSub"' in html
          and '.sect{display:flex;align-items:baseline;justify-content:space-between' in html
          and '.sect.goal .lab{color:#8fb0ff}' in html and '.pl-amt.goal{color:#8fb0ff}' in html
          and '.sumrow{display:flex;align-items:flex-end' in html
          and 'id="p_kind_expense"' in html and 'id="p_kind_goal"' in html
          and "function planKind(p) {" in js and "p.kind === 'goal'" in js
          and "var kind = data.kind === 'goal' ? 'goal' : 'expense';" in js
          and "kind: kind," in js
          and "kindSel = 'expense'" in js and "kind: kindSel" in js
          and "committedSum" in js and "cyclePlanDeduction()" in js
          and "'73.96': [" in js)
    check("v73.97 (boss: 'i want to completely remove the descriptions for parts that are self explanatory and obvious'): the self-evident notes are GONE — the drag hint (the ⠿ handle teaches itself), the Owed-tab description (the tab is named Owed), the add-plan note + both 'stored on this phone' notes (local app, said 4x in Settings; the stale 'projection' name dies with them), and the empty-Ledger first clause. The survivors keep only their non-obvious clause (quick sums; the empty-Ledger onboarding pointer), and the privacy/mechanics notes (remote coach, BYO key, Sync) are untouched — they answer real questions. Smoke PART 40: all five gone, the two survivors present, the three privacy notes intact",
          'drag a card to rearrange' not in html
          and 'A private book of who owes whom' not in html
          and 'Plans stay on this phone' not in html
          and 'Everything is stored on this phone' not in html
          and 'Entries are saved on this phone' not in html
          and 'quick sums like 300-125+10' in html
          and 'For full free-cash math, add your numbers in' in html
          and 'Shares questions, recent chat, draft changes and financial summaries' in html
          and 'with your selected provider, via your Worker if selected' in html
          and 'stored only on this device' in html
          and 'the server only stores scrambled data' in html  # v75.89: the Cloud sync mechanics note (the gist page is gone)
          and "'73.97': [" in js)
    check("v74.20 (boss: 'the sort row makes it look awfull'): the Owed sort row (label + full-width select) is GONE — the sort is a compact pill (select.ow-sort, auto width) on the People section header (#owedHead: 'People · N' via #owedCount), which renderOwed hides while the book is empty; the options read Recent / A–Z / Custom; the sort behavior is unchanged (the v72.7 pin still holds)",
          'id="owedHead" class="ow-head"' in html
          and 'id="owedCount"' in html
          and '<select id="owedSort" class="ow-sort">' in html
          and "select.ow-sort{flex:0 0 auto;width:auto" in html
          and '<option value="custom">Custom (drag)</option>' not in html
          and "if (head) head.style.display = people.length ? '' : 'none';" in js
          and "if (cnt) cnt.textContent = String(people.length);" in js
          and "'74.20': [" in js)
    check("v74.21 (boss: 'use the per day, payday, spent today words'): the Home cycle strip's three cells read Per day · Payday · Spent today (same numbers: net free / cycle days with the /day unit, the cycle days left + a ' days' unit, today's in-app spend)",
          "class=\"p\"><div class=\"k\">Per day</div>" in js
          and "class=\"p\"><div class=\"k\">Payday</div>" in js
          and "id=\"stCell\" aria-expanded=" in js and "<div class=\"k\">Spent today</div>" in js  # v74.77 retarget: the Spent today cell is a button (tap = the breakdown)
          and "<span class=\"unit\"> days</span>" in js
          and "Days left this cycle</div>" not in js
          and "'74.21': [" in js)
    check("v74.22 (boss: 'why is this redundant' -> 'ship straight, including the dark blue color'): the coach card's card rows say each thing once — prepay rows show the card as the label + 'Still owed' (the amount only on the chip), the prepay date rides once on the Cards header (rw.when), card-payment rows drop the card + amount from the line; the rows are rounded card2 tiles with FILLED chips",
          "text: cardDueWhen(at25.in)" in js  # v74.99: the prepay line says only when it is due (was 'Brings it down to …')
          and "label: 'Bill · ' + c.name" in js  # v74.25: the bill label names its kind (was the bare card)
          and "esc(rw.label != null ? rw.label : rw.tag)" in js
          and "' still owed on ' + c.name" not in js
          and "(dueN || grow.length) + ' due';" in js  # v75.00: the Cards header is just the count (was bills / prepays / next cycle)
          and "c.name + ' is at ' + money(amt)" not in js
          and ".grp-body .dig{background:var(--card2)}" in html
          and ".rowchip.warn{background:var(--warn);color:#1F1400;border:0}" in html
          and "'74.22': [" in js)
    check("v74.23 (boss: 'theres overlap in x axis'): the spark's edge labels (start-anchored first, end-anchored last) get a wider gap — a middle tick too close to either is dropped, so '18 Jan' never sits on the forced last '29 Jan'",
          "xe - xt >= 40" in js  # v75.12: no middle tick crowds the end label
          and "if (xt - lastT >= 44" in js  # v75.12
          and "var ticks = [{ x: x0," in js  # v75.12
          and "'74.23': [" in js)
    check("v74.24 (boss: 'merge the wip to main and ship'): the look upgrade ships — the CSS layer (tokens + light theme), self-hosted fonts in the sw shell, the header (kicker/title via renderHead + the Coach Fin button + LED mirror), the floating icon nav, the Free Cash hero (decorative pill removed in v76.29), the Committed paid bar (cyclePlanPaid), the Ledger daily bars (renderDailyBars), the Add-sheet chips + keypad (renderAddChips / wireAddKeypad), the coach as a bottom sheet (#coachFab hidden by CSS, its drag code untouched)",
          "v74.24 look upgrade (boss: merge the wip to main and ship)" in html
          and ":root[data-theme=light]{" in html
          and "./fonts/Inter-latin.woff2" in sw and "./fonts/SpaceGrotesk-latin.woff2" in sw
          and 'id="hdCoach"' in html and 'id="hdKicker"' in html and 'id="hdTitle"' in html and "function renderHead()" in js
          and "byId('hdLed')" in aijs
          and 'id="heroTourSummary"' in html and 'id="heroFree"' in html and 'id="heroPill"' not in html
          and 'id="planToolbar"' in html and "function cyclePlanPaid()" in js
          and 'id="dailyBox"' in html and "function renderDailyBars(" in js
          and 'id="addKeypad"' in html and "function renderAddChips()" in js and "function wireAddKeypad()" in js
          and 'id="themeSeg"' in html and "function applyTheme(" in js
          and "#coachFab{display:none}" in html
          and "'74.24': [" in js)
    check("v74.25 (boss: 'in card due rows, discriminate between prepay and actual due (prepay is to keep the current balance below the util rate before billing date)'): prepay rows are their own blue kind (cls 'info', tag 'Prepay · <card>') whose line names the target balance (limit × card_util_target) and the card's next billing date; statement rows are 'Bill · <card>' + 'Statement due …' in amber/red; the Cards header says 'N bills due'; the prepay/bill handoff (v73.23) is unchanged",
          "rows.push({ cls: 'info', group: 'cards', kind: 'prepay'" in js
          and "var tb25 = c.target_balance != null ?" in js  # v74.99: the target is still computed (the line no longer prints it)
          and "Number(bc25 && bc25.billing_day)" in js
          and "label: 'Bill · ' + c.name" in js
          and "(dueN || grow.length) + ' due';" in js  # v75.00: the Cards header is just the count (was bills / prepays / next cycle)
          and ".rowchip.info{background:var(--info)" in html
          and ".grp-body .dig.info{" in html
          and "var cardPayWindow = !!(d.s && d.s.cards && d.s.cards.length);" in js
          and "'74.25': [" in js)
    check("v74.81 (boss: 'when i click 0 it clicks/highlights 1, theres a up offset anywhere i click' -> 'Home-screen app too' -> 'yes, fix it'): the scroll lock no longer pins the body — no position:fixed / top:-scrollY (the scroll jump left iOS WebKit hit-testing the fixed Add sheet one key row high: the Safari toolbar / the black-translucent status bar); html.modal-open puts overflow:hidden on html + body and the v74.59 touch guard stays; the Add sheet is sized with svh (dvh fallback). Smoke PART 64 (3)",
          "b.style.position = 'fixed'" not in js
          and "html.modal-open,html.modal-open body{overflow:hidden;overscroll-behavior:none}" in html
          and "#addSheet{height:min(calc(100svh - 24px),720px)" in html
          and "PART 64: v74.81 - the sheet lock never moves the page" in smoke
          and "'74.81': [" in js)
    check("v74.83 (boss: 'make the chip visible from the main entry view so its easy to see which ones have toggles'): the bill chip renders on the Ledger row itself (a sibling of the .ml-main row button, absolutely placed under the amount: .ml-row.has-cyc > .ml-cyc), not inside the opened details; the existing [data-cycletag] binding still toggles it (stopPropagation, the row stays closed)",
          """var cycChip = cyclePill ? cyclePill.replace('class="cyclepill', 'class="ml-cyc cyclepill') : '';""" in js
          and "amtTxt + '</b></button>' + cycChip +" in js
          and "(cyclePill ? ' ' + cyclePill : '')" not in js
          and ".ml-row > .ml-cyc{" in html
          and "'74.83': [" in js)
    check("v74.82 (boss: 'the cycle were talking about here is the billing cycle, not the salary cycle'): the card-charge pill is the BILLING cycle's — the v73.70 design restored: a charge made in the 5 days UP TO a billing date (billingCuts / cutFor: its own cut, the latest or the coming one) shows the bill it lands on ('15 Nov bill'), a tap moves it to the next statement (t.cycle 'next' = posted after the cut, '15 Dec bill'); after the cut = the next bill by definition, no pill (v73.88's +5 days and v74.80's NEXT default are gone). The billing day counts as cut (lastCut <= today), so the window and the auto due move on the billing day itself. Smoke PART 35/62 retargeted + PART 65 (8)",
          "function billingCuts(bd, iso) {" in js and "function cutFor(bd, iso) {" in js
          and "function chargeIsNext(" not in js
          and "var inWindow = d >= isoAdd(own, -5) && (own === cuts.last || own === cuts.next);" in js
          and "else if (d >= winStart && t.cycle === 'next') nextCycle +=" in js
          and "dayMonth(moved ? info.nextCut : info.cut) + ' bill</button>'" in js
          and "PART 65: v74.82 - the pill is for charges made in the 5 days before a billing date" in smoke
          and "'74.82': [" in js)
    check("v74.79 (boss: 'look into that toggle this cycle/next cycle in the card charge ledger entries'): the cycle pill's tag is persisted — toggleTxnCycle writes idbPut(STORE_TX, touchRec(t)) (it only mutated memory: a reload / sync reset every NEXT CYCLE charge and the auto due); saveTxnEdit keeps cycle 'next' on the same card; sanitizeTxnRows keeps it. Smoke PART 62 (4)",
          "return idbPut(STORE_TX, touchRec(t)).then(function () { emit('txn'); }).catch(function () {});" in js
          and "if (o.cycle === 'next' && t.kind === 'card_charge' && t.account === o.account) t.cycle = 'next';" in js  # v74.82: back to 'next' only
          and "if (t.cycle === 'next') r.cycle = 'next';" in js
          and "PART 62: v74.79 - the card-charge cycle tag is saved, kept on edit and import" in smoke
          and "'74.79': [" in js)
    check("v74.78 (boss: 'when a new cycle starts and my salary still havent arrived, the free cash goes deep negative' -> 'build it'): Salary pending — cycleDataFor.pending (cycle started, salary expected, none received, base as-of before payday); inside salaryGraceOf days (base.salary_grace, default 3, 0 = off, max 10) insightsData.freeNet counts the expected salary (freeNetRaw = the honest number), the This-cycle block adds a 'Salary · not in yet' row (cycleProjection.salaryPending, the bridge holds), the hero pill reads Salary pending / Salary late with a line, the coach row says not in yet / late; the salary window reaches payday + max(2, grace); a salary landing up to 10 days past payday is THIS cycle's (received.late — headroomWindow no longer reads it as the next cycle's early salary); the import sanitizer keeps t.salary. Settings: salary grace days (b_sgrace). Smoke PART 61 (9)",
          "function salaryGraceOf(b) {" in js
          and "if (pendI && pendI.active) freeNetI = r2(freeNetI + pendI.expected);" in js
          and "if (rec && !rec.explicit && !rec.late && rec.date > cd.start && rec.date <= cd.end && rec.date <= today)" in js
          and "if (t.salary === true) r.salary = true;" in js
          and 'id="b_sgrace"' in js and ".hero-sp{" in html
          and "PART 61: v74.78 - Salary pending counts the salary for the grace days" in smoke
          and "'74.78': [" in js)
    check("v74.77 (boss: 'for spent today, make it such that when i click it it shows the overview of those spendings without leaving the page'): the Spent today cell is a button (#stCell) that opens a popover under the strip (#stPop) — today's counted entries from spentTodayData (the same rule as todaySpend: spendOf, planRef excluded), a total, and a 'Not counted' line (plan payments, friends' shares, card payoffs, money in); tap again / ✕ / tap outside / Esc closes. Smoke PART 60 (3)",
          "function spentTodayData() {" in js
          and "id=\"stCell\"" in js and "id=\"stPop\"" in js
          and ".st-pop{" in html
          and "PART 60: v74.77 - the Spent today breakdown matches the cell" in smoke
          and "'74.77': [" in js)
    check("v74.76 (boss: 'find the bug on the spent today home tab entry that pollutes it' -> 'yes, fix it'): a friend's share paid on a card (the ipf theirs pair, theirsTxnId / theirsBumpId) is not spend — spendOf returns 0 for it (Spent today, donut, pace, coach, budgets) and the month recap does not count its cash advance as income; balances untouched. Smoke PART 59 (3)",
          "function isIpfTheirsTxn(id) {" in js
          and "if (t.id && isIpfTheirsTxn(t.id)) return 0;" in js
          and "if (t.kind === 'cash_in') { if (!(t.id && isIpfTheirsTxn(t.id)) && !t.xfer) income += a; return; }" in js  # v75.43 retarget: a move is not income
          and "PART 59: v74.76 - the ipf theirs pair stays out of Spent today" in smoke
          and "'74.76': [" in js)
    check("v74.75 (boss: 'check what to do or change in the current toast behavior' -> board 15b -> 'go'): every toast hides itself (8 s with Undo, 4 s without — most used to stay until swiped / replaced) with a time bar; the first 3 toasts for a recorded change add 'saved in History'; Unlinked and Moved-to-Committed get an Undo",
          "var ms = undoFn ? 8000 : 4000;" in js
          and "snackTimer = setTimeout(hideSnack, ms);" in js
          and "if (kind === 'add') snackTimer = setTimeout(hideSnack, 10000);" not in js
          and "@keyframes snackBar" in html and "saved in History" in js
          and "hit.planRef = hitRef;" in js and "var madeIds = [], baseBefore = cloneObj(b0);" in js
          and "'74.75': [" in js)
    check("v74.74 (boss: 'a central history record for every changes made such as moving or skipping or reconciling ... restore' -> boards 15/15b -> 'go'): emit runs histCheck — plan and base changes are diffed against the last snapshot and recorded with plain titles (histPlanTitle / histBaseTitle, a reconcile names its account), a change that reverses the newest entry marks it undone; ledger deletes are recorded (deleteTxnFromLog); Restore (histRestore): plans any time (asks if changed since), numbers only the latest with no entries since, a deleted entry comes back; imports / sync pulls are muted (one 'Imported a backup' entry); Settings -> History lists it all (filters, day groups, details)",
          "try { histCheck(); } catch (e) { console.warn('history', e); }" in js
          and "function histCheck(force) {" in js and "histCheck(true); emit('snap');" in js and "function histRestore(id) {" in js and "function renderHistory() {" in js
          and "function histPlanTitle(b, a) {" in js and "function histBaseTitle(b0, b1, newRows) {" in js
          and "else if (m.key === 'hist') { histList = Array.isArray(m.value) ? m.value : []; }" in js
          and "histAdd({ k: 'led'," in js
          and 'data-spgo="hist"' in html and 'id="histBody"' in html
          and "'74.74': [" in js)
    check("v74.73 (boss: 'in add sheet why is there a wide space between date row and the keypad' -> 'go for 2'): the plan-link row lives in the amount hint slot, expanding only for a real link/suggestion (v76.10); never both hint and row, no gap above the keypad",
          '<div class="amtsub" id="planLinkSlot"><p id="amtHint"' in html
          and 'id="planLinkRow" hidden' in html and 'id="planLinkChip"' in html
          and 'class="plslot"' not in html
          and "#addSheet .amtsub{position:relative;height:30px;margin-top:4px}" in html
          and "if (ahint && ahint.style) ahint.style.display=ref?'none':'';" in js
          and "'74.73': [" in js)
    check("v76.12: Home partitions existing held savings into current Saving for, In pots and other prior one-offs; total reserve and future Peek unchanged",
          "function heroSavingSplit(sd, cycle)" in js and "savingRow('cbSaveRow', 'Saving for'" in js
          and "savingRow('cbPotsRow', 'In pots'" in js and "savingRow('cbOlderSaveRow', 'Other savings'" in js
          and "var potsRow = byId('cbPotsRow')" in js and "PART 125: Home savings tally split" in smoke
          and "'76.12': [" in js)
    check("v76.11: excess linked recurring payments use the same scope choices; default keeps amount unchanged without future credit",
          'id="planAdjustDefaultLabel"' in html and "Keep plan unchanged" in js
          and "Math.abs(delta) > 0.004" in js and "excess:Math.max(0,delta)" in js
          and "default logs excess once and no future credit" in smoke and "'76.11': [" in js)
    check("v76.10: linked recurring payment mismatch supports partial, this only, or future regular amount; link/unlink explicit; payment, plan and financial metadata persist together, with combined Undo",
          'id="planAdjust" hidden' in html and 'id="planAdjust_partial" value="partial" checked' in html
          and 'id="planAdjust_this"' in html and 'id="planAdjust_following"' in html
          and 'id="planLinkName"' in html and 'id="planLinkMeta"' in html
          and "function planPaymentPreview(ref, amount)" in js and "function planPaymentOverride(preview, scope)" in js
          and "db.transaction([STORE_TX,STORE_PLANS,STORE_META],'readwrite')" in js
          and "function undoAdjustedPayment(t, change)" in js
          and "PART 124: linked payment amount adjustment" in smoke
          and "'76.10': [" in js)
    check("v74.72 (boss: 'hunt for date field and see if their ui are aligned to the group'): every .dfield date input is the text-field height (46px — was 48, taller than its Amount neighbour); the Add sheet date has 11px corners like Note (was a 999px pill); All numbers as-of, the Skip card's picker and the Saving-for Pick a date use the labelled date field / a card like their neighbours; a document change listener keeps id+'Label' labels in step",
          ".dfield input[type=date]{height:46px;box-sizing:border-box;margin:0}" in html
          and "#addForm .dfield .dlabel{border-radius:11px;" in html
          and 'id="scDateWrap"' in html and 'id="scDateLabel"' in html
          and 'id="b_asofLabel"' in js
          and "label.scd.pdpick input{position:absolute;inset:0;" in html
          and "if (t && t.type === 'date' && t.id && byId(t.id + 'Label')) syncDateLabel(t);" in js
          and "'74.72': [" in js)
    check("v74.71 (boss: 'the cycle or date i link it to, it only subtracts starting that cycle ... move that deduction instead to a cycle i pick like next cycle' -> 'ok ship it'): a Saving-for one-off is held only once its date's cycle has started (goalWhen) and stays held until paid / dropped; the sheet gets Move (cycleChoices: next cycle / in 2 cycles / a date -> goalMove, undoable) and Not paying for it (the skip override -> Done); the plan form picks the cycle (p_cycChips); the next-cycle peek counts the items starting then",
          "function goalWhen(od) {" in js and "function goalMove(pid, iso) {" in js and "function cycleChoices() {" in js
          and "var held = (skip || bought || !gw.started) ? 0 : r2(am);" in js
          and "data-gmoveto=" in js and "Not paying for it</button>" in js
          and 'id="p_cycChips"' in html
          and "out.items.push({ name: it.p.name, date: it.date, amount: it.amount, starts: true });" in js
          and "'74.71': [" in js)
    check("v74.70 (boss: 'should it be lock or lock in' -> 'how about saving for things like gym, it doesnt do well as mark bought' -> 'ok'): the Saving-for one-off button reads Mark paid (row + sheet), a pot's reads Pay from pot; no user-facing Lock left",
          ">Mark paid</button></div></div></div>'; // v74.70" in js
          and ">Pay from pot</button>" in js and ">Use from pot<" not in js
          and ">Lock</button>" not in js and "Lock · I bought it" not in js
          and "'74.70': [" in js)
    check("v74.69 (boss: 'does the saving for accounted in the next cycle peek from the hero' -> 'ok'): the peek subtracts the pots' top-ups due in the next window (potWindowTotal: not yet added, not skipped, capped at the goal) on a 'Saving for · top-ups due' row; Carried over says dues, Saving for & prepayments are already netted",
          "function potWindowTotal(cd, savings) {" in js
          and "r2(carry + salAdded - planTotal - potW.total - evN.amt);" in js
          and '<div class="lab ind">Carried over</div>' in js  # v75.48 retarget
          and "Saving for' + (pItems.length ? ' · ' + pItems.length : '')" in js  # v75.52 retarget  # v75.48 retarget  # v74.71 retarget: the row also names the one-offs starting then
          and "'74.69': [" in js)
    check("v74.68 (boss: 'have u shipped everything from the latest mockup, such as in the img, or the done tab for committed'): All plans = Recurring (default) | One-offs | Done (paid one-offs + bought Saving-for one-offs + recurring with nothing left; the Paid bar is gone); the plan's sheet = pdHead (tile · name · line), the ₱ due card, Coming up (next 4 dates: changed / skipped · undo, tap = edit that date) and Before chips (paid / partial / unpaid / skipped)",
          "data-pltab=\"done\">Done" in js and "var planTab = 'rec';" in js
          and "function pdHead(p, sub, tile, menu) {" in js and "h += '<div class=\"pdlab\">Coming up</div>';" in js
          and "h += '<div class=\"pdlab\">Before</div><div class=\"hist-chips\">';" in js
          and "skipped · ↺ undo" in js and "' <span class=\"cmedit\">changed</span>'" in js
          and "data-paidbar" not in js
          and "'74.68': [" in js)
    check("v74.67 (boss: 'add back the quick sum placehold in the amount field, show me a mock first' -> board 14 -> 'C'): #amtHint under the amount line ('Quick sums work: 300-125+10'), hidden with visibility (.off) once the amount has text so its fixed-height line keeps the keypad still",
          'id="amtHint" class="amthint">Quick sums work: 300-125+10</p>' in html
          and "#addSheet .amthint.off{visibility:hidden}" in html
          and "ah.classList.toggle('off', !!String(input.value || '').trim());" in js
          and "'74.67': [" in js)
    check("v74.66 (boss: 'redesign the commited tab, especially the recurring ones ... texts that make it look cluttered or resize the card awkwardly' -> boards 12/12b/12c -> 'ship the committed redesign'): the top card = still to pay this cycle + a plain over-free warning; #plans = This cycle (cmCycleItems, by date, paid ticked, +N more) / Saving for (Lock, pot asks) / All plans (tabs, tidy cmRow rows with no buttons); a tap opens #planDetSheet (renderPlanDetail: Mark paid / Skip or move / dates / Edit / Delete; pot: Use / Add extra / asks / history)",
          "function cmRow(o) {" in js and "function cmCycleItems() {" in js and "function renderPlanDetail() {" in js
          and "function renderCommittedTop(cyc, sd) {" in js and "function openPlanDetail(pid) {" in js
          and 'id="planDetSheet"' in html and 'id="pdBody"' in html and 'id="committedOf"' in html and 'id="planToolbar"' in html
          and "Still to pay this cycle" in html
          and "q1('[data-grp]', function () { openPlanDetail(this.getAttribute('data-grp')); });" in js
          and "'74.66': [" in js)
    check("v74.65 (boss: 'saving for' one-offs set aside from free for display, liquid only on lock + recurring pots that ask to confirm): isGoalPlan plans leave every due computation (planWindowTotal / cyclePlanDeduction / cyclePlanPaid / coming-up / month plans / On repeat / graph / due rows); savingData holds one-offs in full until a linked purchase (Lock) and pots at added − used (potAdds, planRef date 'pot'), asks per date until the goal; freeNet and the cycle bridge subtract it (the Saving for row)",
          "function savingData() {" in js and "function isGoalPlan(p) { return !!(p && p.kind === 'goal'); }" in js
          and js.count("if (isGoalPlan(p)) return;") >= 7
          and "var freeNetI = r2(free - planDeduct - savingI.total - (earlyI ? earlyI.total : 0));" in js
          and "var thisNet = r2(free - planWindowTotal(thisCd).total - heldS);" in js
          and "if (String(ref.date) === 'pot')" in js
          and "function goalLock(pid) {" in js and "function potUse(pid) {" in js and "function potConfirm(pid, dateISO) {" in js
          and 'id="p_goal"' in html
          and "'74.65': [" in js)
    check("v74.64 (boss: 'when i first open the add sheet, the keypad is clicking the button above what im actually clicking. when i x it and reopen, its now clicking right'): openSheet no longer focuses the Add sheet's amount on a touch screen (pointer: coarse) — the focus made Safari pan the page so taps landed a key high; other devices focus with preventScroll",
          "if (id === 'addSheet' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return;" in js
          and "f[0].focus({ preventScroll: true });" in js
          and "'74.64': [" in js)
    check("v74.63 (boss: 'the amount placeholder in add sheet, make it a lil less visible and not floating on top as small number'): the placeholder is just 0.00 at the amount's own size (font-size:inherit), dimmed (var(--mut), opacity .35)",
          '<textarea id="f_amount" rows="1" placeholder="0.00"' in html
          and "#addSheet textarea#f_amount::placeholder{font-size:inherit;font-weight:inherit;letter-spacing:inherit;color:var(--mut);opacity:.35}" in html
          and "'74.63': [" in js)
    check("v74.62 (boss: 'redesign the card that appears when i click the skip chip' -> boards 11/11b -> 'ship all of it, including the new skip card'): the skip chooser is a bottom card (.scbox): header (name, due, repeat, amount), two choices (scSkip / scToMove) with the free-cash effect, a Move page with quick dates (#scChips: in a week / after payday / start of next month / pick a date) that skips dates another occurrence holds (planTakenDates); the plan sheet's Skip opens the same card; scDate / scMove / skipChooserMove kept",
          'class="scbox"' in html and 'id="scToMove"' in html and 'id="scChips"' in html and 'id="scSkip"' in html
          and 'id="scDate"' in html and 'id="scMove"' in html
          and "function planTakenDates(p, dateISO) {" in js and "function scPickDate(iso) {" in js
          and "offer('After payday'," in js
          and "openSkipChooser(pid, pd);" in js
          and "'74.62': [" in js)
    check("v74.61 (boss: 'in add expense sheet, remove the note like \"backed - about... after this.\" and such as to keep the keypad stationary. also, if the amount is long, overflow it to another line, make sure the \"= php...\" does not cover it'): updateChargeHint always hides the line, the payoff funder note is off, the plan-link chip lives in an always-reserved .plslot; f_amount is a 1-row textarea fitted by fitAmt (19px .long on two lines, then scrolls) with Enter still submitting; the = hint is its flex sibling",
          "el.style.display = 'none'; el.innerHTML = ''; return;" in js
          and '<div class="amtsub" id="planLinkSlot">' in html  # v76.10: compact linked-plan row in the hint slot
          and "#addSheet .amtsub{position:relative;height:30px" in html  # v74.73 retarget
          and "function fitAmt(el) {" in js and "if (input && input.id === 'f_amount') {" in js and "fitAmt(input);" in js  # v74.67 retarget: the block also toggles the hint
          and "#addSheet textarea#f_amount.long{font-size:19px" in html
          and "fm.requestSubmit()" in js
          and "'74.61': [" in js)
    check("v74.60 (boss: 'the icons for the cards in accounts are not centered'): the All numbers card tile is .nv-tile.cc (it was .nv-tile.card — the global .card panel class added padding + a border and pushed the letter off-centre)",
          "(card ? ' cc' : '')" in js and ".nv-tile.cc{" in html and ".nv-tile.card" not in html
          and "'74.60': [" in js)
    check("v74.59 (boss: 'scrolling thru a card in front like the add sheet or the settings, its the background page thats scrolling instead'): while the dim layer shows (a sheet or the coach) the page is pinned (syncScrollLock: body position:fixed at its offset, restored on close) — called by openSheet / closeSheets / openCoach / closeCoach; a touchmove guard (passive:false) blocks vertical drags that start on something that can't scroll or reach a list's end; overscroll-behavior:contain on the sheets + coach",
          "function syncScrollLock() {" in js
          and "if (root && root.classList) root.classList.add('modal-open');" in js  # v74.81 retarget: the lock no longer pins the body (iOS tap offset)
          and js.count("syncScrollLock(); // v74.59") >= 3
          and "document.addEventListener('touchmove', lockTouchMove, { passive: false });" in js
          and ".sheet,.sheet-b,#coachOv,#coachOv *{overscroll-behavior:contain}" in html
          and "'74.59': [" in js)
    check("v74.58 (boss: 'make the add expense sheet shown fully on screen, the top remains where it is currently and the bottom is the actual bottom without having to scroll' -> mockup -> build): the amount line holds ₱ + the amount + #amtEq; Date + Note share .dnrow; the keypad is an operator strip (.kops: ( ) × ÷ C) + 4 rows (.kmain) ending in = (data-k eq works the sum out); the sheet is a full-height column whose keypad stretches (grid-auto-rows minmax(40px,1fr)); the date label reads Today; every field id kept",
          '<div class="amtline">' in html and '<div class="dnrow">' in html
          and '<div class="kops">' in html and '<div class="kmain">' in html
          and 'data-k="eq"' in html
          and "#addKeypad .kmain{display:grid;grid-template-columns:repeat(4,1fr);grid-auto-rows:minmax(40px,1fr)" in html
          and "#addSheet{height:min(calc(100dvh - 24px),720px)" in html
          and all(('id="' + i + '"') in html for i in ["f_amount", "amtEq", "f_category", "f_payto", "f_account", "f_paywith", "f_date", "f_dateLabel", "f_note", "addKeypad", "addSubmit", "planLinkChip", "cashbackRow", "chargeHint", "paywithNote", "addTop"])
          and "else if (k === 'eq') { var ev0 = evalExpr(v);" in js
          and "input.value === todayISO() ? 'Today' : fmtDate(input.value)" in js
          and "'74.58': [" in js)
    check("v74.57 (stress test: a 10,000-entry ledger): findPaidTxn reads only the plan-linked entries for that occurrence (planPaidList: an index keyed planId|date, rebuilt when the list is replaced or changes length, dropped every task, cleared by the in-place edit and unlink); the stress suite lives in tools/stress",
          "function planPaidList(planId, date) {" in js
          and "(kind === 'prepay' ? state.txns : planPaidList(kind.planId, kind.date)).forEach(function (t) {" in js
          and js.count("paidIdx = null; //") >= 2
          and "'74.57': [" in js)
    check("v74.56 (stress test, look + feel): the hero amount never wraps (nowrap, min(42px,10vw)); the cycle toggle >= 36px, the hero's expandable rows >= 40px, the .mini ✕ >= 40x40",
          "#heroFree.hero-v{white-space:nowrap;font-size:min(42px,10vw)}" in html
          and ".cbseg button{min-height:36px}" in html
          and ".cbrow.cbcards,.cbrow.cbplans{min-height:40px;align-items:center}" in html
          and ".mini{min-width:40px;min-height:40px}" in html
          and "'74.56': [" in js)
    check("v74.55 (stress test #10 #11): an over-limit card is flagged (the Cards owed sub-row and the All numbers row; decorative hero pill retired in v76.29) and a charge past the limit asks first; an overpaid card shows a credit (never a negative owed) and a payment past what it owes asks first",
          "if (lim > 0 && amt > lim + 0.004) sub =" in js
          and "(cOver ? ' <b class=\"nv-over\">over limit</b>'" in js
          and "<b class=\"nv-over\">over limit</b>" in js
          and "<small>credit</small></span></button>'" in js
          and "over its ' + money(lim55) + ' limit. Log it anyway?" in js
          and "The extra becomes a credit on the card. Log it anyway?" in js
          and ".nv-over{" in html
          and "'74.55': [" in js)
    check("v74.54 (stress test #6 #8 #13): the Add submit ignores a second tap while saving (addBusy); a future-dated spend asks first; evalExpr reads a comma before exactly three digits as a thousands separator",
          "var addBusy = false;" in js and "if (addBusy) return;" in js
          and "done.then(function () { addBusy = false; qsSeen(amtRaw); }, function () { addBusy = false; });" in js  # v75.43 retarget
          and "Logged now, it comes out of your cash today. Log it anyway?" in js
          and "t = t.replace(/(\\d),(?=\\d{3}(?!\\d))/g, '$1');" in js
          and "'74.54': [" in js)
    check("v74.53 / v75.91: the salary chip pre-picks the last salary account and saves salary coverage at any amount; the Add sheet checks the selected cycle and duplicate deposit details",
          "if (data.salary || validSalaryCycle(data.salaryCycle)) t.salary = true;" in js
          and "return !!t.salary || a >= 0.9 * exp;" in js
          and js.count("if (!t.salary && (!(expected > 0) || amt < 0.9 * expected)) return;") == 3
          and "function salaryAccountGuess() {" in js
          and "'CASH::' + salaryAccountGuess(), 'salary');" in js
          and "payload.salaryCycle = coverageEl" in js
          and "Add this payment to that cycle?" in js
          and "'74.53': [" in js)
    check("v74.52 (stress test #2 #7 #12): removing an account (or a category) that entries use asks first with the count; back-to-back ✕ removals form one burst (rmBurst, data-rmburst on the toast) whose Undo restores every one",
          "if (rmUses && !window.confirm(rmAcc" in js
          and "rmBurst = { id: 'rb' + Date.now(), items: [], base: state.base ? cloneObj(state.base) : null };" in js
          and "burst.items.slice().reverse().forEach(function (it) { it.par.insertBefore(" in js
          and "if (snEl) snEl.setAttribute('data-rmburst', burst.id);" in js
          and "'74.52': [" in js)
    check("v74.51 (stress test #1 #3 #4): a save re-bases account by account (accountRebase: unchanged keeps its share, a corrected number drops only that account's share + stamps adj.rebaseBy + files typed − live, a rename carries share / clock / ledger entries, a type switch starts fresh, a removal parks its share); absorbedFor keeps the boot split rebuilds from re-adding an account's absorbed entries; All numbers shows live balances (computeNumLive) and each block remembers data-orig; a type switch on an account with money asks first; the Settings card shows live totals",
          "function accountRebase(prevB, newB, live) {" in js
          and "function absorbedFor(t, name) {" in js
          and "if (d.cash && d.funder && !absorbedFor(t, d.funder)) s += d.cash;" in js
          and "acctDiffs = accountRebase(prevBase, b, (opts && opts.live) || null); state.keepAdjOnce = true;" in js
          and "saveBase(nb, { live: numLive })" in js
          and 'data-orig=\"' in js
          and "numLive = computeNumLive();" in js
          and "would count as CASH you have, not debt." in js
          and "if (e.k === 'a' && !e.pa && e.at && e.at > m) m = e.at;" in js  # a per-account correction is not a global rebase
          and "function effAdj(t) {" in js and "var rmAdj = keepInStore ? txnAdj(t) : effAdj(t);" in js  # a delete takes back only what still counts
          and "'74.51': [" in js)
    check("v74.50 (boss: 'for version updates, keep the whats new of old version shown below the new version's'): renderWhatNew lists every SHELL_NOTES version up to the current one, newest first (the current one tagged), the latest WN_SHOW at first and a Show older versions button for the rest",
          "var WN_SHOW = 10, wnAllOpen = false;" in js
          and ".sort(function (a, b) { return parseFloat(b) - parseFloat(a); });" in js
          and "(i === 0 ? ' <span class=\"wn-cur\">current</span>' : '')" in js
          and "if (mb) mb.onclick = function () { wnAllOpen = true; renderWhatNew(); };" in js
          and "#wnList .wn-h{" in html
          and "'74.50': [" in js)
    check("v74.49 (boss: 'make the accounts entries draggable so i can rearrange them, their order in the add expense sheet should also update'): each All numbers account row has a ⠿ handle (data-drag) inside a .nv-accs list; the overview host runs the form's drag handlers; a drop mirrors the new order onto the #rowsAcc blocks (markBaseDirty -> Save writes base.accounts in that order, which seedAccounts / seedPayTo / seedPayWith follow) and the following click is swallowed (nvDragJust)",
          "'<span class=\"bdrag nv-drag\" data-drag=\"1\" aria-hidden=\"true\">" in js
          and '<div class=\"nv-accs\">' in js
          and "host.addEventListener('pointerdown', baseDragStart);" in js
          and "if (moved && row.classList.contains('nv-acc')) {" in js
          and "order.forEach(function (ix) { if (blks[ix]) rowsAcc.appendChild(blks[ix]); });" in js
          and "if (nvDragJust) { nvDragJust = false; return; }" in js
          and "'74.49': [" in js)
    check("v74.48 (boss: 'i accidentally x-ed maribank cc from accounts and it deleted without warning' + 'when i tap areas in the app it zooms in' + 'the x in setting should only be for settings ... go back a page only'): an account add / remove / rename is structural (structuralAdj moves only that account's overlay share, parks it in adj.goneBy for a re-add, keepAdjOnce skips the rebase); every numbers-form ✕ offers an Undo (row re-inserted while open, the saved base restored after); the top-right ✕ and Esc step back one layer (closeTop); no zoom (maximum-scale=1 + touch-action:manipulation)",
          "function structuralAdj(oldB, newB) {" in js
          and "if (prevBase && structuralAdj(prevBase, b)) state.keepAdjOnce = true;" in js
          and "&& adjActive() && !state.keepAdjOnce)" in js
          and "A.goneBy[key(r.name)] = { kind: r.kind, pb: r2(pb), cb: r2(cb), at: Date.now() };" in js
          and "snack(rmMsg, function () {" in js  # v74.52 successor: one toast per removal burst
          and "function closeTop() {" in js
          and "if (scb) scb.onclick = closeTop;" in js and "if (ncb) ncb.onclick = closeTop;" in js
          and "closeCoach(); closeTop(); } });" in js
          and "maximum-scale=1" in html and "html{touch-action:manipulation}" in html
          and "'74.48': [" in js)
    check("v74.47 (boss: 'i use the monthly budgets section to just add categories ... suggestion on whether to link or merge' -> 'build ... with the plans on budgets/commited'): Monthly budgets is Categories (a limit is optional and only shows when set); plans carry an optional category (p_cat / pe_cat selects, fillPlanCats; addPlan + savePlanOccurrence store it plan-wide); paying a plan from its chip pre-picks it on the Add sheet; a category with a limit that plans also file under is flagged (planCatUsers) — the coach's outlook would count both",
          "<h2 class=\"nv-lab\">Categories</h2>" in js
          and "bsec('Categories')" in js
          and 'id="p_cat"' in html and 'id="pe_cat"' in html
          and "function fillPlanCats(id, sel) {" in js and "function planCatUsers(cat) {" in js
          and "if (data.category) p.category = String(data.category);" in js
          and "if (peCat) { if (peCat.value) p.category = peCat.value; else delete p.category; }" in js
          and "if (pcat && fc) { fc.value = pcat; renderAddChips(); }" in js
          and "if (ba > 0 && planCatUsers(bn).length) dbl.push(bn);" in js
          and "'74.47': [" in js)
    check("v74.46 (boss: 'the more section, are they still needed given the commited section has them'): the All numbers More card is gone — a Committed row (data-nvcommit -> the money tab) replaces it; Basics shows the one-month salary group and Budgets the one-month budget group (NUM_GRP_WITH, .sub keeps their heading); old debts / sinking / one-offs show in a From before card (legacyCount) whose Move to Committed (moveLegacyToPlans) turns them into plans (consecutive equal months -> one monthly plan x N) and clears them from the base",
          "lab('More')" not in js
          and "var NUM_GRP_WITH = { basics: ['sal'], bud: ['bov'], legacy: ['debt', 'sink', 'one'] };" in js
          and "nvCls(groups[k], 'sub', withG);" in js
          and "#baseBody .ngrp.sub>.bhead{display:block" in html
          and "if (cmt) cmt.onclick = function () { closeSheets(); setTab('money'); };" in js
          and "function legacyCount() {" in js and "function legacyPlanList(b) {" in js and "function moveLegacyToPlans() {" in js
          and "nb.debts = {}; nb.sinking = {}; nb.one_offs = {};" in js
          and "'74.46': [" in js)
    check("v74.45 (boss: 'lets have the card rules per card in their account entries'): each card stores its own prepay_day + util_target (accCcRow pday / util, saved by readBaseForm); cardUtilOf / cardPrepayDayOf fall back to the shared b.prepay_day / b.card_util_target (new-card seeds); baseCardPrepays + the snapshot cards + effectiveSnap use the card's own target; insightsData keeps prepayAt per card and follows the NEAREST card prepay (unchanged when all share a day); the coach prepay rows use each card's own target + date; the All numbers Card rules section is gone",
          "function cardUtilOf(c, b) {" in js and "function cardPrepayDayOf(c, b) {" in js
          and "var target = cardUtilOf(c, b); // v74.45" in js
          and "util_target: d.util_target, prepay_day: d.prepay_day }); // v74.45" in js
          and "var ppMixed = Object.keys(ppDays).length > 1;" in js
          and "prepayAt: prepayAt, // v74.45" in js
          and "payload: { amount: c.prepay, date: at25.date, day: at25.day, card: c.name }" in js
          and "nfL('Prepay by the', '<input data-r=\"pday\"" in js
          and "if (pdv >= 1 && pdv <= 31) acc.prepay_day = pdv;" in js
          and "h += lab('Card rules')" not in js
          and "return [s.cash && s.cash.total, s.card_owed].join('|');" in js  # a limit / % edit is not a balance edit (no overlay wipe)
          and "'74.45': [" in js)
    check("v74.44 (boss: 'redesign the settings entirely that fits [All numbers]' -> prototype -> 'build'): Settings = one main page (.sp-main) + four pages (data-sp worker / bk / sync / news, each with a .sp-back); Your numbers is ONE #setNumAll card that opens All numbers (openNumFromSet); All numbers' #numSetBack (shown via .from-set) goes back to Settings; a section's back (#numBack) always goes to All numbers; the v74.40 openNumAt rows are gone; every Settings control id is kept",
          '<div class="sp-main">' in html
          and all(('<div class="sp-page" data-sp="' + p + '">') in html for p in ["worker", "bk", "cloud", "news"])  # v75.89: sync (the gist) is gone
          and all(('data-spgo="' + p + '"') in html for p in ["worker", "bk", "cloud", "news"])
          and all(('id="' + i + '"') in html for i in ["aiRemoteToggle", "aiForceOnline", "aiRemoteUrl", "aiRemoteTest", "aiByoProvider", "aiByoKey", "aiByoBase", "aiByoModel", "aiRemoteNote", "themeSeg", "expJson", "expCsv", "impBtn", "impFile", "bkBase", "bkTxns", "bkPlans", "bkOwed", "bkLog", "bkChat", "setRestart", "setRestartNote", "wnTitle", "wnSec", "wnList", "setFoot", "setNumRows", "setNumCoach", "numSetBack"])
          and "function openNumFromSet() { openSheet('numSheet'); numFromSet = true; numBackLabel(); }" in js
          and "function numBackTap() { numGo(null); }" in js
          and "if (nsb) nsb.onclick = function () { closeSheets(); setReturning = true; openSheet('setSheet'); };" in js  # v75.22
          and "function setPage(p, opt) {" in js  # v75.22 and "function renderSetMeta() {" in js
          and "function openNumAt(" not in js
          and ".replace(/\\.00$/, '')" in js
          and "'74.44': [" in js)
    check("v74.43 (boss: 'click any tab like salary ... back arrow that says all numbers ... shows another view of the your numbers, thats confusing' + 'it shows the green = php 500 despite no amount added yet'): a Settings row opens its part and #numBack reads Settings and returns to the Settings sheet; the Add sheet's amtEq hint is refreshed on open and after the amount is cleared on log",
          'id="numBackT"' in html
          and "numFromSet = true; numBackLabel();" in js  # v74.44 successor: Settings opens All numbers, whose own back (#numSetBack) returns to Settings
          and "nbk.onclick = numBackTap;" in js
          and "addAmtEq(byId('f_amount') || { value: '' });" in js
          and "addAmtEq(byId('f_amount')); // v74.43" in js
          and "'74.43': [" in js)
    check("v74.42 (boss: 'show me a mockup of the your numbers, currently it looks so cluttered' -> 'build n ship'): Your numbers opens on an overview (renderNumOverview: Basics / Accounts / Card rules / Budgets / More / Learned) drawn from the LIVE form; each row drills into ONE .ngrp of the real form (numGo / applyNumView, back = #numBack); every account is a labelled .accblk (drag + Remove act on the whole account); flipping an account to Credit adds its card row at once; readBaseForm + the Save bar are unchanged",
          'id="numOverview"' in html and 'id="numBack"' in html and 'id="numNavT"' in html
          and "#numSheet:not(.nv-grp) #baseBody{display:none}" in html
          and "function renderNumOverview() {" in js
          and "function applyNumView() {" in js
          and "function numGo(grp, i) {" in js
          and "split(/\\s+/).filter(function (c) { return c && c !== name; })" in js  # the class helper splits on WHITESPACE (a lost backslash split on the letter s and broke the sheet)
          and "var nv = function (id) { return numVal(byId(id), false); };" in js
          and ", true)" not in js.split("function renderNumOverview() {")[1].split("host.innerHTML = h;")[0]
          and all(('data-grp="' + k + '"') in js for k in ["basics", "cardrules", "sal", "acc", "bud", "bov", "debt", "one", "sink", "mm"])
          and "'<div class=\"bblk accblk\" data-sec=\"acc\" data-orig=\"'" in js  # v74.51 successor: the block remembers its original name
          and "function accCcRow(a) {" in js
          and "main.insertAdjacentHTML('afterend', accCcRow(" in js
          and "if (id === 'numSheet') { numView = null; numFromSet = false; numScroll = {}; numBackLabel(); renderBaseEditor(); }" in js  # v75.22  # v74.43 adds the Settings-back flag
          and "'74.42': [" in js)
    check("v74.41 (boss: 'when i click restart and update, it does update but theres a toast that says new version and when i click that toast, the shell reverts to the previous version'): the sw precache fetches every shell file with cache:'reload' (never the HTTP cache, so a new version can't be cached with old files); the New-version banner shows only when an older version controls the page (not on the first install after a restart); the footer prints the version with two decimals",
          "c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))" in sw
          and "if (reg.waiting && navigator.serviceWorker.controller) showSwToast();" in js
          and "if (navigator.serviceWorker.controller) showSwToast(); // v72.34" in js
          and "'Fin.AI · shell v' + (Number(SHELL_RELEASE.v) || 0).toFixed(2)" in js
          and "if (!swInitialController) { swInitialController = navigator.serviceWorker.controller; return; }" in js
          and "'74.41': [" in js)
    check("v74.40 (boss: 'each tab in the settings in your numbers open the same page'): each Your-numbers row carries its target (data-setnum = cash / cards / salary / carddays / committed / asof) and openNumAt scrolls the editor to that part + highlights it; Committed opens the Committed tab",
          # v74.44 successor: the per-part Settings rows are gone (Settings has ONE All numbers card; its overview rows open each part) — openNumAt went with them
          "function openNumAt(" not in js
          and "function openNumFromSet() {" in js
          and "'74.40': [" in js)
    check("v74.39 (boss: 'add a restart button so that it updates to the latest shell if ever its stubborn to refresh on its own'): Settings -> App -> #setRestart runs forceShellUpdate: offline / unsaved-numbers guard, the LIVE sw.js read first (no-store; a failure changes nothing), the shell re-fetched with cache:'reload', then ONLY finances-pwa-* caches deleted + the sw unregistered + reload; the sw lets no-store/reload requests through to the network",
          'id="setRestart"' in html and 'id="setRestartNote"' in html
          and "function forceShellUpdate() {" in js
          and "if (srb) srb.onclick = forceShellUpdate;" in js
          and "fetch('./sw.js', { cache: 'no-store' })" in js
          and "return fetch(f, { cache: 'reload' })" in js
          and "k.indexOf('finances-pwa-') === 0" in js
          and "r.unregister()" in js
          and "indexedDB.deleteDatabase" not in js.split("function forceShellUpdate() {")[1].split("function init() {")[0]
          and "localStorage.clear" not in js.split("function forceShellUpdate() {")[1].split("function init() {")[0]
          and "if (req.cache === 'no-store' || req.cache === 'reload') return;" in sw
          and "sessionStorage.setItem('fin.freshBoot', String(Date.now()));" in js
          and "var r = sessionStorage.getItem('fin.freshBoot');" in html
          and "['app.js', 'chat.js', 'ai.js'].forEach(function (f) { document.write(" in html
          and "'74.39': [" in js)
    check("v74.38 (boss: 'in add expense sheet, make the part above the horizontal line (the one below the amount field) frozen'): the direction buttons + the amount + its = hint are one sticky block (#addTop) at the top of the Add sheet's scroll area; Category starts the scrolling part",
          '<div class="add-top" id="addTop">' in html
          and "#addSheet .add-top{position:sticky;top:-4px;" in html
          and html.index('id="addTop"') < html.index('id="addModeSpend"') < html.index('id="f_amount"') < html.index('id="amtEq"') < html.index('id="f_category"')
          and "'74.38': [" in js)
    check("v74.37 (boss: 'for the settings, use the layout from the mockup'): Settings section labels sit above the cards (h2.set-lab), Your numbers is a row list (renderSetNumRows -> the numbers editor) + 'Update them with the coach', the coach toggles are switch rows with the Worker / own key under Advanced, Backup is three buttons in a row; every control id is kept",
          # v74.44 successor: labels above the cards stay; Your numbers is ONE All numbers card; the Worker / own key, backup
          # contents, Sync and What's new moved to their own small pages (data-sp) instead of Advanced / inline blocks
          "<h2 class=\"set-lab\">What's included</h2>" in html  # v75.89: the main page has no section labels; the Backup page keeps one
          and '<div id="setNumRows"></div>' in html
          and 'id="setNumCoach"' in html
          and '<label class="set-sw">' in html
          and '<div class="sp-page" data-sp="worker">' in html
          and 'id="wnTitle"' in html
          and "function renderSetNumRows() {" in js
          and "ea.onclick = openNumFromSet;" in js
          and all(('id="' + k + '"') in html for k in ["setBaseSum", "setNumOpen", "aiRemoteToggle", "aiForceOnline", "aiRemoteUrl", "aiRemoteTest", "aiByoProvider", "aiByoKey", "expJson", "expCsv", "impBtn", "impFile", "bkBase", "wnSec", "wnList", "themeSeg"])
          and "'74.37': [" in js)
    check("v76.27: the Ledger card says Transactions; tab stays Ledger and both filters remain",
          '<h2 style="margin:0;flex:1">Transactions</h2>' in html
          and '<h2 style="margin:0;flex:1">Your expenses</h2>' not in html
          and '<button type="button" class="tab" data-tab="ledger">Ledger</button>' in html
          and 'id="mlFilter"' in html and 'id="mlFilterM"' in html)
    check("v74.36 (boss: 'for the your expenses card in ledger, use the layout in mockup'): the Ledger list groups rows by day (.ml-grp + .ml-day with the day's spend total), each row is a compact button (tile · title · one sub line · amount) that opens its details + Edit / Delete, and the payment-method filter is a chip row (#mlChips; #mlFilterM holds the value, hidden)",
          'id="mlChips"' in html
          and ".ml-fbar select+select{display:none}" in html
          and ".ml-row.open .ml-more{display:block}" in html
          and "body.innerHTML = mlGroupDays(limited, mlRowsH, shown, owIdx, splitByMain, splitLogs) +" in js  # v75.34: + owIdx (mine / total)
          and "function mlGroupDays(rows, htmls, all, owIdx, splitByMain, splitLogs) {" in js
          and "'<button type=\"button\" class=\"ml-main\" data-ml-tog=\"' + mk + '\"" in js
          and "mlOpenKey = mlOpenKey === k ? null : k;" in js
          and "class=\"mlchip' + (on ? ' on' : '')" in js
          and "'74.36': [" in js)
    check("v74.35/v76.14: one Coach note header and one local rule line, no remote-note override",
          html.index('class="coachnote-h"') < html.index('id="coachHead"')
          and "el.className = 'card coach ' + cls;" in js
          and "var coreSub = sub;" in js
          and "if (sb) sb.textContent = coreSub; // v74.35" in js
          and "'74.35': [" in js)
    check("v74.34 (boss: 'use the layout for the test spend in the img, but still in this cycle card'): the Test-a-spend row is the mockup box — a 'Test a spend' label over an always-visible ₱ input (placeholder 'What if I buy… e.g. 2500'), the hint hidden, the ✕ also empties the input, typing shows the ✕",
          '<label class="tr-label" id="tsOpen" for="tsAmt">Test a spend</label>' in html
          and 'placeholder="What if I buy… e.g. 2500"' in html
          and '<span class="tr-peso" aria-hidden="true">₱</span>' in html
          and ".testrow .tr-amt{display:block;flex:1;" in html
          and ".testrow .tr-hint{display:none}" in html
          and "if (!open && amt) amt.value = ''; // v74.34" in js
          and "if (testSpendAmt && !testSpendOpen && row) { testSpendOpen = true; row.className = 'testrow ts-open'; }" in js
          and "'74.34': [" in js)
    check("v74.33 (boss: 'remove same as the hero number and salary follows ... amount.'): the Free cash row has no sub-label and the cycle footnote is just 'Estimate — pace & one-offs excluded.'",
          "dayMonth(p.earlySalary.end) : 'Free cash') + '</div>" in js
          and "Salary follows the target cycle" not in js
          and "'<p class=\"cbnote\">" not in js and "'daily spending not included') + '</p>'" in js  # v75.07: one-offs are in the estimate; v75.12: the note sits under the graph
          and "'74.33': [" in js)
    check("v74.32 (boss: 'in hero card, remove all cards; Plan dues · N due on one row'): the This-cycle Cards owed row has no 'all cards' sub-label and the Plan dues row reads 'Plan dues · N due' (no sub-label)",
          "Cards owed' + (p.cardOwed > 0.004 ? '' : '<small>no cards</small>') + '</div>" in js
          and "'Plan dues \u00b7 ' + p.planCount + ' due'" in js
          and "'all cards' : 'no cards'" not in js
          and "'74.32': [" in js)
    check("v74.31 (boss: 'on the app bot opened, move it down the same space length added to the top'): the coach sheet starts at 66px (40 + the 26px v74.27 added to the header)",
          "#coachOv{position:fixed!important;left:0!important;right:0!important;top:66px!important;" in html
          and "top:40px!important" not in html
          and "'74.31': [" in js)
    check("v74.30 (boss: 'in boot screen, remove that square card around the icon'): the boot face has no tile (no background, border or radius) and is drawn at 96px",
          "#boot .bface{width:112px;height:112px;border-radius:0;background:none;border:0;" in html
          and "#boot .bface svg{width:96px;height:96px}" in html
          and "#boot .bface{width:112px;height:112px;border-radius:28px;background:var(--card)" not in html
          and "'74.30': [" in js)
    check("v74.29 (boss: 'when i click to open the bot, add an x button'): the coach header has a close ✕ (#chatClose, beside the i) wired to closeCoach",
          'id="chatClose" class="sheet-x"' in html
          and '<div class="chat-hbtns">' in html
          and "var chatX = byId('chatClose'); if (chatX) chatX.onclick = function () { if (window.__financeChat && window.__financeChat.closeInfo) window.__financeChat.closeInfo(); closeCoach(); };" in js
          and "'74.29': [" in js)
    check("v74.28 (boss: 'add multiple, divide, and parenthesis in add sheet number pad'): the Add-sheet keypad has a top row of ( ) × ÷ keys, and evalExpr reads × and ÷",
          '<button type="button" data-k="(" class="kfn"' in html
          and '<button type="button" data-k=")" class="kfn"' in html
          and '<button type="button" data-k="×" class="kfn" aria-label="Multiply">' in html
          and '<button type="button" data-k="÷" class="kfn" aria-label="Divide">' in html
          and r".replace(/[\u00d7xX]/g, '*').replace(/\u00f7/g, '/')" in js
          and "'74.28': [" in js)
    check("v74.27 (boss: 'revert to the old font of the app, lil bit less rounded cards, more empty space at the top'): the look layer uses the system font stack (--fd + body), its radii are ~25% smaller (hero 20, card 16), and the header has 44px of top room",
          "v74.27 (boss: 'revert to the old font of the app" in html
          and ' --fd:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}' in html
          and 'body{font-family:-apple-system,BlinkMacSystemFont,' in html
          and "--fd:'Space Grotesk'" not in html
          and ".hero{border-radius:20px;" in html and ".card{border-radius:16px;" in html
          and "header{padding:44px 16px 10px;" in html
          and "'74.27': [" in js)
    check("v74.26 (boss: 'Sat, Nov 14 — remove that from card header prepay'): the Cards header's prepay bit is 'N prepays · in N days' — no weekday/date",
          "var ppWhen = pw;" in js
          and "ppD.getDate() + ' · ' + pw" not in js
          and "'74.26': [" in js)
    check("v74.19 (boss: 'ship new owed look' — the approved look-upgrade mockup, LOOK ONLY): the totals card is the net hero (#owedSumDir carries the direction, #owedSumNet the unsigned amount, the In/Out cells keep their ids); Add a person is one inline row; each person card is a tappable header (data-ow-open: avatar, tap-to-rename name + entry count, balance + direction) over an .ow-body that opens in place (owedToggleOpen, in-memory owedOpen, a sole person / a new person starts open) — the drag handle and the rename input never toggle it; + entry / SOA (PDF) / remove moved into the opened card; every entry row shows the running balance after it (owedRunText, oldest-first like the SOA). Every Owed behavior is unchanged (the v72.19 / v72.29 / v72.48 pins still hold)",
          'id="owedSumDir"' in html
          and 'class="card ow-sum"' in html
          and 'class="ow-add"' in html
          and ".ow-p.open .ow-body{display:block" in html
          and "function owedToggleOpen(header, pid) {" in js
          and "function owedIsOpen(pid) {" in js
          and "function owedAvatar(p) {" in js
          and "function owedRunText(v) {" in js
          and "'<div class=\"ow-h\" data-ow-open=\"' + esc(p.id) + '\"" in js
          and "owedRunText(runAfter[e.id])" in js
          and "if (t.getAttribute && t.getAttribute('data-ow-drag')) return;" in js
          and "owedOpen[nid] = true;" in js
          and "'74.19': [" in js)
    check("v74.18 (v74.17 flag, boss: 'ok'): a payoff FUNDED BY ANOTHER CREDIT CARD moves the debt card -> card — txnAdj returns a transfer (xferFrom / xferTo / xferAmt: the paid card's prepayBy −amt, the funder's +amt; liquid, free, total owed and total prepay 0) instead of the plain tuple (liquid −amt, total owed −amt, as if a bank had paid); cardEffectOf (the edit / Count-it card delta) is 0 for it; the funder test reads the BASE accounts (cardAccountNamed), never the live snapshot. ADJ_MODEL_V 3: migratePayoffModel is the 0/1 -> 2 step only; migrateCardFundedPayoffs (boot / import, once) moves an overlay built under model 2 by (new − old) for the card-funded payoffs since the last rebase; a sync pull adopts only a current-model remote overlay. A new row reads 'moved from X to Y — total card debt unchanged' (no liquid line). Smoke PART 44 (6) retargeted + PART 58 (7)",
          "var ADJ_MODEL_V = 3;" in js
          and "function migrateCardFundedPayoffs() {" in js
          and "function cardAccountNamed(name) {" in js
          and "function cardEffectOf(t, amt) {" in js
          and "return { cash: 0, free: 0, card: 0, prepay: 0, xferFrom: t.account, xferTo: fundC, xferAmt: amt };" in js
          and "if (a.xferFrom && a.xferTo && a.xferAmt) {" in js
          and "if (!a || (Number(a.mv) || 0) >= 2) return;" in js
          and js.count("migrateCardFundedPayoffs();") >= 2
          and "total card debt unchanged" in js
          and "PART 58: v74.18 - a card-funded payoff moves the debt" in smoke
          and "'74.18': [" in js)
    check("v74.17 (boss: 'different liquid record in hero card vs the ledger entries'): every new money-log row stores q = the REAL liquid total after (cash.total — the hero's Liquid): logMoney, debit reconcile / override rows, the reset's audit row (a liquid row replaces the free row). The render shows LIQUID (spend -n, money in +n, a payoff from a bank -n, a debit override / reconcile / reset its signed n) and CARD lines only for rows with q — never free; rows without q (pre-v74.17) keep their free line, labelled 'free'. The edit rebase, its undo and 'Count it' shift q too; the sanitizer keeps q. Smoke PART 44 retargeted + PART 57 (6)",
          "e.q = r2(s.cash ? s.cash.total : 0); // v74.17" in js
          and js.count("else e.q = r2(s.cash ? s.cash.total : 0);") == 2
          and "n: dLiq, k: 'r', q: r2(liqAfter0)" in js
          and "nt: 'reset to my numbers', m: '', n: dFree, k: 'r', f: r2(freeAfter)" not in js
          and "if (e.q != null && dQ) e.q = r2(e.q + dQ);" in js
          and "if (log[k].q != null) log[k].q = r2(log[k].q + dQ);" in js
          and "if (Math.abs(dQr) > 0.004) extra += '<span class=\"ml-f\">liquid '" in js
          and "extra += '<span class=\"ml-f\">free ' + money(liqBefore)" in js
          and "if (typeof e.q === 'number' && isFinite(e.q)) m.q = e.q;" in js
          and "PART 57: v74.17 - ledger liquid matches the hero" in smoke
          and "'74.17': [" in js)
    check("v74.16 (logic review #9): a budget reserves what is LEFT — budgetCredit(snapshot) hands back, per budget line, the spend in that category in the budget month (spendOf, case-insensitive category) up to the budget; effectiveSnap adds it to free (budget_credit / budget_used). Overspend still lands on free; a budget month that is over is released in full. Smoke PART 56 (5)",
          "function budgetCredit(s) {" in js
          and "free: r2((s.cash ? s.cash.free : 0) - state.adj.free + bc.total)," in js
          and "var over = todayISO().slice(0, 7) > month;" in js
          and "PART 56: v74.16 - a budget reserves what is left" in smoke
          and "'74.16': [" in js)
    check("v74.15 (logic review #7): an entry dated before ALL of its accounts last absorbed reality is RECORD-ONLY — base.absorbedBy (per account, local date) is stamped by a reconcile (that account only — the others are merely re-anchored to their live values) and by a balance typed in Settings (saveBase without skipAdjustment: changed / new money accounts). txnAdj / freeEffect / the edit's card delta return 0 for recordOnly (delete, sync, split rebuilds and the boot recompute all follow); the toast offers 'Count it' (countTxnAnyway: applies it once and rebases its ledger row + the later rows); the ledger row reads 'recorded only'; the flag survives edit / import. snack takes an optional button label. Smoke PART 55 (8); 27 fixed-date test entries pass recordOnly: false (they model new counted entries)",
          "function txnAlreadyAbsorbed(t) {" in js
          and "function absorbedDateOf(name) {" in js
          and "if (t && t.recordOnly) return { cash: 0, free: 0, card: 0, prepay: 0 };" in js
          and "function countTxnAnyway(id) {" in js
          and "function () { countTxnAnyway(t.id); }, 'add', 'Count it');" in js
          and "b.absorbedBy[String(acc.name || ch.key).trim().toLowerCase()] = todayISO();" in js
          and "if (o.recordOnly) t.recordOnly = true;" in js
          and "if (t.recordOnly === true) r.recordOnly = true;" in js
          and "absorbedBy: {}," in js
          and "PART 55: v74.15 - entries the balance already holds" in smoke
          and "'74.15': [" in js)
    check("v74.14 (logic review #4): no empty Undo. reconSave snapshots base / overlay (+ sig, splits) / money log before the first write and the Reconciled toast's Undo files it back (restoreReconSnapshot — a direct restore, not saveBase, which would re-zero the restored overlay); savePlanOccurrence's two Updated toasts restore a pre-edit copy (restorePlanCopy); the clamp warning is folded into the Reconciled toast (a separate toast was overwritten in the same tick and its Undo was empty). Smoke PART 54 (7)",
          "function restoreReconSnapshot(prev, quietHistory) {" in js
          and "restoreReconSnapshot(reconPrev);" in js and "restoreReconSnapshot(priorNumbers, true);" in js
          and "function restorePlanCopy(p, prev) {" in js
          and js.count("restorePlanCopy(p, planPrev);") == 3  # v75.05: + the new-Repeats Undo (savePlanRepeat)
          and "clamped to its credit limit" in js
          and "function () {});" not in js.split("function reconSave() {")[1].split("function reconCancel() {")[0]
          and "keep it simple */ });" not in js
          and "PART 54: v74.14 - Undo really undoes" in smoke
          and "'74.14': [" in js)
    check("v74.13 (logic review #5 + #6): no salary set. cyclePlanDeduction deducts the cycle's plans whether or not a salary is set (the 'no salary = no deduction' gate let P30,354 vanish: free 58,631 shown instead of 28,277); cycleDataFor's three received scans require a salary (a P150 refund with no salary read as an early payday and stretched the headroom 9 -> 39 days). Smoke PART 53 (4)",
          js.count("if (!t.salary && (!(expected > 0) || amt < 0.9 * expected)) return;") == 3  # v74.53 successor
          and "if (expected > 0 && amt < 0.9 * expected) return;" not in js
          and "if (!cd || !(cd.expected > 0)) return 0;" not in js
          and "PART 53: v74.13 - no salary set" in smoke
          and "'74.13': [" in js)
    check("v74.12 (logic review #8): the spending PACE is the everyday spend only — linked plan payments (planRef) are planned money the plan deduction already counts, and extrapolating them as a daily rate counted them twice (Oct 12: P1,212/day vs P936; the forecast P5,240 too dark). cycleDataFor: pace = (spent - spentPlans) / elapsed, projectedNet = expected - pace*days - spentPlans - plansDue (the cycle's plans counted once); the calendar paceMonth uses the same rule; 'spent' still shows the full total. Smoke PART 52 (5)",
          "var pace = r2((spent - spentPlans) / elapsed);" in js
          and "var projectedNet = r2(expected - pace * w.days - spentPlans - plansDue);" in js
          and "if (t.planRef) spentPlans += sp;" in js
          and "r2((spentM - spentMPlans) / now.getDate())" in js
          and "PART 52: v74.12 - plan payments stay out of the pace" in smoke
          and "'74.12': [" in js)
    check("v74.11 (logic review #2): one per-day number — insightsData.daily divides the net free by the CYCLE days (cycDays, the headroom window the strip uses) instead of the calendar days left (the coach headline and the strip were ~3x apart: P1,131 vs P3,142); pace = the cycle pace (paceMonth keeps the old calendar rate); freeAfterPace projects to payday; the coach wording says payday. headroomWindow / cycleData computed once. Smoke PART 51 (5)",
          "daily: cycDays > 0 ? r2(Math.max(0, freeNetI) / cycDays) : 0," in js
          and "pace: paceC, paceMonth: pace," in js
          and "freeAfterPace: r2(freeNetI - r2(paceC * Math.max(0, cycDays - 1)))," in js
          and "short by payday" in js and "you end the month" not in js
          and "PART 51: v74.11 - one per-day number" in smoke
          and "'74.11': [" in js)
    check("v74.10 (logic review #3 + #10 + found on the way): days 29-31. dayInMonth clamps a day to its month; salaryDayOf accepts 1..31 (29-31 used to fall back to the 15th while Settings showed the typed day); cycleWindow / currentCycleMonth / the previous-cycle month / headroomWindow / the coach salary row derive from clamped paydays; the prepay date clamps (a 31st in November was Dec 1); the legacy ccDueData accepts 29-31 and clamps; the projection chart drops a card on its base account due_day (it read c.due — the manual due AMOUNT — as a day, so every card fell on the 15th). Smoke PART 50 (7) + the v73.57 chart expectations retargeted",
          "function dayInMonth(y, m0, day) {" in js
          and "if (sd >= 1 && sd <= 31) return sd;" in js
          and "var start = dayInMonth(Number(p[0]), Number(p[1]) - 1, sday);" in js
          and "var pDay = dayInMonth(now.getFullYear(), now.getMonth(), prepayDay);" in js
          and "var day0 = Math.round(Number(acc0 && acc0.due_day) || Number(state.base && state.base.due_day) || 5);" in js
          and "c.due >= 1 && c.due <= 28" not in js
          and "PART 50: v74.10 - paydays / prepay days 29-31" in smoke
          and "'74.10': [" in js)
    check("v74.09 (logic review #1): recurring occurrences are ANCHORED to the plan date (step(d, idx), never step(previous, 1)) — chaining drifted a 29th-31st monthly plan to the 28th after a short month, forever, and the drifted dates stopped matching the planRef links so real payments stopped counting (Jan 31 rent paid Jan-Oct read 'Mar 28 overdue'). migratePlanDrift (boot, import, sync pull; idempotent) moves links / override keys / applyFrom-shiftFrom-move dates off the old chained dates via planDriftMap. Smoke PART 49 (8 asserts)",
          "idx++; start = step(d, idx); guard++; continue;" in js
          and "for (var k = 0; k < n; k++) out.push(step(d, idx + k));" in js
          and "start = step(start, 1)" not in js
          and "function planDriftMap(p) {" in js
          and "function migratePlanDrift() {" in js
          and js.count("migratePlanDrift();") >= 3
          and "PART 49: v74.09 - plan dates stay on their day" in smoke
          and "'74.09': [" in js)
    check("v74.08 (security review: hygiene): ai.js aborts a timed-out coach call (abortableTimer: AbortController + the 20 s timer) and a call that settles after the timeout no longer moves the LED / cooldown (note() checks done); the Settings Test message masks the Worker URL's query (safeUrl — a Worker URL may carry ?t=<app token>). tools/test_ai_timeout.js (fake timers + a fake slow server) is a release gate",
          "function abortableTimer(onTimeout) {" in aijs
          and "function safeUrl(u) {" in aijs
          and "signal: timer.signal" in aijs
          and "function note(okv) { if (!done) noteRemote(okv); }" in aijs
          and "'Could not reach ' + safeUrl(url)" in aijs
          and "ALL AI CLIENT CHECKS PASS" in rd(os.path.join("tools", "test_ai_timeout.js"))
          and "tools\\test_ai_timeout.js" in rd(os.path.join("tools", "release.ps1"))
          and "'74.08': [" in js)
    check("v74.07 (security review: the Worker quota): the Origin check is documented for what it is (a browser gate — curl can forge Origin); the real gates are an optional APP_TOKEN secret (?t=<token> in the configured Worker URL, constant-time compare, refused before the provider is ever called; no secret = the old open behaviour so a deploy never breaks a phone) and two Cloudflare rate-limit bindings (RL_PER_IP 10/60s keyed on CF-Connecting-IP, RL_GLOBAL 30/60s; a missing or failing limiter fails open). ALLOWED_ORIGIN is the bare origin. tools/test_worker.mjs (11 asserts, real worker.js + stubbed provider) is a release gate",
          "if (env.APP_TOKEN) {" in worker
          and "function sameSecret(a, b) {" in worker
          and "async function underLimit(binding, key) {" in worker
          and "underLimit(env.RL_PER_IP, 'ip:' + ip)" in worker
          and "underLimit(env.RL_GLOBAL, 'all')" in worker
          and '"name": "RL_PER_IP"' in rd(os.path.join("worker", "wrangler.jsonc"))
          and '"ALLOWED_ORIGIN": "https://jblagana.github.io",' in rd(os.path.join("worker", "wrangler.jsonc"))
          and "ALL WORKER CHECKS PASS" in rd(os.path.join("tools", "test_worker.mjs"))
          and "tools\\test_worker.mjs" in rd(os.path.join("tools", "release.ps1"))
          and "'74.07': [" in js)
    check("v74.06 (security review: sync): a record's sync age is recStamp (newest of syncAt / updated / created) and every edit-path txn/plan write stamps `updated` via touchRec (the sync/import/restore writes do not) — before, the merge compared `created`, which an edit never changes, so a remote edit always tied and lost; owed merges PER PERSON by syncAt, which saveOwed stamps on the people that actually changed (owedSigs diff; { asIs: true } from sync/import/restore) — before it compared owed.edited, which nothing set, so owed never synced; this phone's own tombstones (syncLocalRemoved, now incl. owed people) ride the pull's merge so deletes don't resurrect; the money log merges as a union (at|a|tid key, time-sorted) instead of the newest side replacing the other; a pull moves the overlay by the add/edit/delete rule (syncApplyAdj), adopting the remote overlay when the remote base wins (the push now carries adj + adjSig); an empty gist URL creates a SECRET gist (the create branch was unreachable), updates use PATCH; the raw-file fetch checks r.ok. Smoke PART 48 (13 asserts)",
          "function recStamp(r) {" in js
          and "function touchRec(r) {" in js
          and "idbPut(STORE_TX, touchRec(t))" in js
          and "idbPut(STORE_PLANS, touchRec(p))" in js
          and "(merged.txns || []).forEach(function (t) { puts.push(idbPut(STORE_TX, t)); });" in js
          and "function owedSeedSigs() {" in js
          and "function saveOwed(opts) {" in js
          and "syncTombAdd('o', gone.id);" in js
          and "function syncLocalRemoved() {" in js
          and "function syncApplyAdj(before, after) {" in js
          and "removedTxn: rmL.txn, removedPlan: rmL.plan, removedOwed: rmL.owed };" in js
          and "fetching the sync file" not in js  # v75.89: the gist Pull went too
          and "'74.06': [" in js
          and '<div class="sp-page" data-sp="sync">' not in html  # v75.89
          and "PART 48: v74.06 - sync merge" in smoke)
    check("v74.05 (security review: import validation): imported txns run through sanitizeTxnRows (one of the four kinds, YYYY-MM-DD date, finite amount 0..1e9 with numeric strings coerced, string text fields, planRef/payWith/cashback/updated kept, duplicate ids keep the first) and the SAME array feeds the store and state (before: the store got a filtered list, state took data.txns raw); a malformed owed entry drops only itself (sanitizeOwedPeople) instead of the whole person; the Imported toast names the skipped count. Smoke PART 47: every real seed txn survives byte-identical, junk rows drop, the owed person survives a bad entry",
          "function sanitizeTxnRows(rows) {" in js
          and "var impTxns = sanitizeTxnRows(data.txns);" in js
          and "if (hasSec('txns')) state.txns = impTxns;" in js
          and "function sanitizeOwedPeople(people) {" in js
          and "unreadable skipped" in js
          and "'74.05': [" in js
          and "PART 47: v74.05 - import validation" in smoke)
    check("v74.04 (security review): the coach's action-button labels are escaped (they carry LLM text — coachChangeLabel builds them from the model's change names, which nm() only trims to 40 chars, enough for an <svg onload> payload), and an imported backup's chat html is rebuilt from an allow-list (div/span/b/i/br + class only, via an inert DOMParser; plain escaped text when there is no parser) instead of being stored verbatim and rendered with innerHTML. Smoke PART 46 pins the no-parser fallback + the chat.js label escape; the smoke clock is pinned (SMOKE_NOW, default 2026-11-06 12:00) so the fixed Oct-2026 seed stops drifting out of the live cycle",
          "esc(a.label) + '</button>'" in chatjs
          and "function sanitizeChatHtml(html) {" in js
          and "m.html = sanitizeChatHtml(r.html.slice(0, 4000));" in js
          and "'74.04': [" in js
          and "PART 46: v74.04 - imported chat html is sanitized" in smoke
          and "process.env.SMOKE_NOW" in smoke)
    check("v74.03 (boss: 'its the ac installment that shouldnt count toward it'): a plan payment — a txn carrying the planRef link the plan chip's tap marks — is NOT 'spent today'. The exclusion lives on the todaySpend aggregate only (t.date === today && !t.planRef), NOT in spendOf(): the projection chart derives its plan-due drops from spendOf() on the planRef rows, and a zero there erased them (PART 45 caught it on the first cut). Rationale: the headroom already nets out the cycle's plan share (cyclePlanDeduct), so counting the payment in todaySpend double-counted it (the card dropped by the installment while the headroom still reserved it). Plain spends and card charges count unchanged. Smoke PART 45: the planRef probe (AC Installment 2,020) + a plain spend (265) → todaySpend === 265, spendOf(planRef row) === 2020 (still counted — the chart needs it), spendOf(plain) === 265, the coach remainder uses the same excluded number",
          "if (t.date === today && !t.planRef) todaySpend += spendOf(t);" in js
          and "'74.03': [" in js
          and "PART 45: v74.03 - plan payments are not spent today" in smoke)
    check("v74.02 (boss-approved mockup_ledger_changes.html: 'all instances of x -> y in every entry: if charged/added on card, show the card change; if charged/added on liquid, show the liquid change'): every Ledger row's before→after sub-line is now the ACCOUNT the row actually charged — card charge → the card line, liquid spend / cash-in → the liquid line; the old 'free' line is gone from every row. A PLAIN payoff (from liquid) shows the card line only — free is untouched by it (v72.42: the charge already committed the money), so a liquid line would read 'x → x'; a CASHBACK payoff shows the card line only (new money — liquid untouched); a payoff FUNDED BY ANOTHER CC shows the total card line only (per-card balances aren't stored on the row; isCardFunder resolves e.w against the live snapshot's cards); adjustments map debit → liquid / card → card; legacy rows (no flavor) fall back to the liquid line. Smoke PART 44: all eight row shapes verified end-to-end + no free line anywhere in the full ledger",
          "function isCardFunder(name) {" in js
          and "var ccFunded = e.k === 'p' && !cbRow && isCardFunder(e.w);" in js
          and "extra += '<span class=\"ml-f\">free ' + money(liqBefore) + ' → ' + money(e.f != null ? e.f : 0) + '</span>';" in js  # v74.17 successor: an OLD row's line is its free cash, labelled free (new rows read q)
          and "'74.02': [" in js
          and "fileBalanceAdjustment: fileBalanceAdjustment" in js
          and "isCardFunder: isCardFunder" in js
          and "PART 44: v74.02 - the ledger card / liquid change lines" in smoke)
    check("v74.01 (boss: 'make the entire row of \"+test a spend what if i buy something one-time?\" clickable'): the WHOLE Test-a-spend row is the tap target — the row itself carries the click handler (wireTestSpend), so a click on the label, the hint, or the gaps expands the amount input; a click that STARTS on the input / ✕ / Log button is the row's own control and is ignored by the row handler (e.target.id guard) so the input's tap doesn't re-select mid-type and the ✕/Log keep their own jobs. The hint gets cursor:pointer to match the label (the whole line advertises itself). Smoke PART 43: the row carries the handler, hint/row/label clicks expand, input/✕/Log clicks are ignored",
          "if (row) row.onclick = function (e) {" in js
          and "t.id === 'tsAmt' || t.id === 'tsX' || t.id === 'tsLog'" in js
          and ".tr-hint{font-size:12px;color:var(--mut);opacity:.7;cursor:pointer}" in html
          and "'74.01': [" in js)
    check("v74.00 (boss-approved mockup_test_spend.html: 'im thinking to spend on something one time and i wanna know what will my headroom become'): the one-time-purchase affordability check — a quiet '＋ Test a spend' line under the cycle strip (resting, no visual weight). Tap it → the amount input appears; as you type, the NEW headroom per day + the (−delta) update LIVE (no Check button, no green verdict — the number speaks for itself). When it DOESN'T fit, a red verdict names the max you could actually spend ('Cut it to … or less to stay in the green'). The 'Log it as an expense' button shows on any entered amount — GREEN when it fits, RED when it doesn't — and opens the Add sheet pre-filled (the check and the commit are one motion). The math is testSpend() — pure, the same freeNet + headroom-window days the strip uses; in-memory only (testSpendOpen/testSpendAmt), it reads the snapshot's free but NEVER writes it (the v73.34 peek's discipline), so the overlay/rebase sig is untouched; ✕ collapses, reload resets. Smoke PART 43: fits/delta/max/null math, resting render (quiet line, no input), expanded render (input + live line + green log button, no verdict), the doesn't-fit render (red verdict + red log button), the strip's Headroom cell untouched, the sig untouched, collapse back to the quiet line",
          "function testSpend(amt) {" in js
          and "var testSpendOpen = false; // v74.00" in js
          and "var testSpendAmt = ''; // v74.00" in js
          and "function tsSetOpen(open) {" in js
          and "function tsUpdate() {" in js
          and "function wireTestSpend() {" in js
          and "wireTestSpend(); tsResetResting();" in js
          and "tsLog.className = 'tr-log on' + (r.fits ? '' : ' red');" in js
          and "Cut it to " in js
          and "testSpend: testSpend" in js
          and "tsSetOpen: tsSetOpen" in js
          and "tsUpdate: tsUpdate" in js
          and 'data-testrow="1"' in html
          and 'id="tsAmt"' in html
          and 'id="tsLog"' in html
          and 'id="tsOpen"' in html
          and ".testrow{margin-top:10px;border-top:1px dashed var(--line);padding-top:10px}" in html
          and ".testrow.ts-open .tr-amt{display:inline-block}" in html
          and ".tr-log.red{border-color:var(--bad);background:rgba(255,107,107,.14);color:var(--bad)}" in html
          and ".tr-verdict{margin-top:9px" in html
          and "'74.00': [" in js)
    check("v73.99 (boss-approved mockup_committed_paid.html: 'for paid expense, move them to a hidden section'): the Committed tab files its receipts — a one-off that is FULLY paid (the planRef sum covers the amount, the same >= 100% rule the chip uses) leaves the live list and collects under a collapsed Paid bar at the bottom of the One-offs tab (count · total, muted strikethrough .prow rows, tap to expand; paidOpen in-memory, resets on reload, like the hero's Cards row). Partly-paid one-offs STAY live with the ◐ pill (the remainder is still owed); recurring plans STAY too (their next due is live — the per-plan 'N paid' chip is their record, no occurrence rows under the bar); empty Paid state → the bar doesn't render. The .prow rows are the planHTML rows themselves, so ✎/✕ bind through the same [data-…] walk. Smoke PART 42: baseline bar absent, a full planRef payment raises the bar (1 · ₱ 2,000.00) with the .prow row under it (✎ still opens the edit sheet), expand flips .open on bar + rows, a partial stays live above the bar with the ◐ pill (bar total unchanged), the Recurring tab has no bar, deleting the paid one-off drops the bar",
          "var paidOpen = false; // v73.99" in js
          and "function oneOffPaid(p) {" in js
          and "var liveOneoffs = oneoffs.filter(function (p) { return !oneOffPaid(p); });" in js
          and "var paidOneoffs = oneoffs.filter(function (p) { return oneOffPaid(p); }).reverse();" in js
          and 'data-pltab="done">Done' in js
          and "var rowClsO = paidFullO ? 'prow' : 'plrow oneoff';" in js
          and "var doneList = paidOneoffs.concat("  in js
          and "setPaidOpen: function (o) { paidOpen = !!o; }" in js
          and ".paidbar{display:flex" in html
          and ".paidrows.open{display:block}" in html
          and ".prow .pl-name{font-size:13.5px;font-weight:500;text-decoration:line-through}" in html
          and "'73.99': [" in js)
    check("v73.98 (boss: 'whenever a salary is logged ahead of the next cycle, the headroom recomputes x/day based on (date of salary logged to end of next cycle)'): the headroom window is headroomWindow() — when the cycle's salary landed EARLY (cycleDataFor.received: a qualifying cash_in dated strictly inside the cycle, the second scan now catches post-payday+2 early-next-cycle paydays too), the per-day headroom + days-left run from the received date to the END OF THE NEXT cycle (new Date(m+1, sday-1)) instead of diluting across the current cycle; no early payday = the current cycle verbatim. The strip title names the early window ('Early salary ...'). Smoke PART 41: baseline window == cycle, an in-cycle early salary flips early=true / start=today / end=next cycle end / cycleDaysLeft + Headroom cell + title follow, delete falls back. ALSO: the smoke calendar drift is fixed — the seed's monthly Gym plan re-anchors to the live cycle (PART 10) and every date the PART 10/11/13/14/15 assertions need is computed from the live clock, so the suite passes on any day",
          "function headroomWindow(current) {" in js
          and "headroomWindow: headroomWindow" in js
          and "headroomWindow: hwI" in js  # v74.11 successor: computed once
          and "var hwI = headroomWindow();" in js  # v74.11 successor
          and "var hwT = d.headroomWindow;" in js
          and "'Early salary \\u00b7 '" in js  # the strip title names the early window (literal \u00b7 in the source)
          and "Early salary" in js  # (plain substring — immune to escape-sequence interpretation)
          and "if (d <= hi || d > w.end) return;" in js
          and "'73.98': [" in js)
    check("v73.80 (boss: 'replace Category with Pay to / Paid with on the Pay card sheet'): the Pay card sheet's Category is GONE — it is two picks instead: Pay to (f_payto: the card being paid, bare names, cards only) and Paid with (f_paywith: the cash/debit funder, TYPE::Name, debits + Cash only). setAddMode swaps the fields (updateAddModeFields); the payoff still lands on the CARD (account = the card name, the v72.42 rule: owed drops, free UNTOUCHED, raw liquid drops) and the funder rides the record (t.payWith) + the ledger row (e.w), which renders both sides ('to: <card> · from: <funder>'); payWithOf resolves the funder for fresh + legacy rows; the edit sheet is Spend-shaped and shows the funder read-only (paywithNote), and a re-save keeps it",
          "function seedPayTo()" in js
          and "function seedPayWith()" in js
          and "function updateAddModeFields()" in js
          and "function payWithOf(t) {" in js
          and "seedPayTo: seedPayTo" in js and "seedPayWith: seedPayWith" in js and "payWithOf: payWithOf" in js
          and 'id="f_payto"' in html and 'id="f_paywith"' in html and 'id="paywithNote"' in html
          and "if (data.payWith) t.payWith = data.payWith;" in js
          and "if (t.kind === 'card_payment') e.w = payWithOf(t);" in js
          and "wTxt = (e.k === 'p' && e.w)" in js
          and "if (t.kind === 'card_payment' && o.payWith) t.payWith = o.payWith;" in js
          and "if (pre) { seedPayTo(); seedPayWith(); } else { seedAccounts(); }" in js)
    check("v73.81 (boss: 'the Paid with label is duplicated in the Pay card sheet'): the Spend-mode f_account LABEL (f_accountLabel) hides with its select in Pay card mode — v73.80 hid only the select, leaving a stray 'Paid with' label beside the Date field (boss screenshot 2026-11-01). updateAddModeFields now toggles f_accountLabel alongside f_account, so Pay card shows exactly ONE 'Paid with' label (f_paywithLabel, above the funder dropdown)",
          'id="f_accountLabel"' in html
          and "show('f_accountLabel', !pre); show('f_account', !pre);" in js)
    check("v73.83 (boss: 'after paying a card due, the total-cash change is distributed across ALL cash accounts' — a 6,156.27 payoff from MariBank debit moved Cash −50.13, MariBank −2,969.69, LandBank −3,136.45; diagnosis approved, fix shipped): the payoff's raw delta rode the GLOBAL adj.cash scalar and reconData displayed each debit as base − adj.cash × (base/total) — the proportional smear. The payoff delta is now attributed to its FUNDER (adj.cashBy, fed by the v73.80 payWith pick via txnAdj/addAdj), so reconData lands it per-debit (base − cashBy[name]) and ONLY the paying account moves; legacy payoffs (no funder) + unattributed cash_out/cash_in ride the Cash residual row. migrateCashBy (boot + import) rebuilds the split lastReconAt-gated — same gate as migratePrepayBy — and replaces a stored split that isn't the post-reconcile rebuild, so already-smeared phones self-heal on the first boot; reconSave anchors from the exact live values, never a smeared display",
          "function migrateCashBy()" in js
          and "plain.funder = payWithOf(t) || 'Cash';" in js
          and "if (a.cash && a.funder) {" in js
          and "migrateCashBy(); // v73.83: rebuild the per-funder cash split (lastReconAt-gated; self-heals smeared phones)" in js
          and "if (hasSec('txns')) migrateCashBy();" in js
          and "r2(baseV - (cashBy[a.name] || 0))" in js
          and "migrateCashBy: migrateCashBy" in js)  # v73.84 retarget: the usable-gate pin moved to the v73.84 check (attributedCashTotal)
    check("v73.84 (boss: 'i added an expense charge on maribank debit but the live numbers shows it was charged on cash' — diagnosis approved, fix shipped): the SAME attribution gap v73.83 fixed for payoffs applied to SPENDS — a cash_out / cash_in delta carried no funder, so it rode the global adj.cash scalar and reconData's Cash residual row (total − other debits) absorbed it: a MariBank-debit expense displayed as a Cash charge. txnAdj now attributes cash_out / cash_in to t.account (the sheet's account pick; legacy rows with no account, or a card account, fall back to 'Cash'), the usable-gate + migrateCashBy compare against attributedCashTotal (payoffs + spends/inflows — the exact sum that rides cashBy), and the rebuild self-heals v73.83-era splits (payoff-only) into the attributed ones",
          "function attributedCashTotal(txns, lastR) {" in js
          and "var cashByUsable = Math.abs(cashBySum - attributedCashTotal(state.txns, lastRebaseAt())) <= 0.004;" in js  # v73.89 retarget: the usable-gate reads the DURABLE rebase clock (lastReconAt's money-log scan breaks when ML_CAP evicts the 'a' row — the v73.89 pin covers the new mechanism)
          and "var attrTotal = attributedCashTotal(state.txns, lastR);" in js
          and "co.funder = cf;" in js
          and "ci.funder = cf;" in js)
    check("v73.85 (boss: 'make the Reconcile field match the Add sheet's amount field exactly' + 'cancel/reconcile buttons in the card itself instead of a floating band'): the recon edit input now carries the Add-sheet f_amount treatment (text + full keyboard + autocomplete off + the quick-sum placeholder), and the save/cancel actions render INSIDE the Live-numbers card as the .lnacts row (reconGoBtn / reconCancelBtn) while an edit is in progress — the floating bottom band (reconBar / reconBarGo / reconBarCancel / reconBarUpdate) and its CSS are deleted",
          """placeholder="0.00, or a quick sum like 300-125+10" value="' + esc(reconInputValue(a.id)) + '" data-recon="'""" in js
          and 'id="reconGoBtn"' in js
          and 'id="reconCancelBtn"' in js
          and "var go = byId('reconGoBtn');" in js
          and "var cx = byId('reconCancelBtn');" in js
          and "reconBarUpdate" not in js
          and 'id="reconBar"' not in html
          and ".reconbar" not in html
          and ".lnacts{display:flex" in html)
    check("v73.82 (boss: 'card balances go absurd after reconcile' — Maya CC 17,821.85 > its 10,000 limit, MariBank CC −10,770.75; diagnosis approved, fix shipped): the boot-time migratePrepayBy rebuilt the per-card split from the FULL txn history and rescaled it to the post-reconcile overlay, re-applying every pre-reconcile charge/prepay already absorbed into the reconciled base. The rebuild is now gated on lastReconAt() (the last rebasing override — money-log 'a' rows: reconcile / balance adjustment / reset): only txns logged AFTER that stamp may ride the overlay. A stored split that sums to the overlay total but is NOT the post-reconcile rebuild is the old code's smear — it is detected and replaced, so already-drifted phones self-heal on the first boot after this release. The constraint guard (cardClamp) clamps the reconciled base to [0, limit] at the entry point (typed value + the untouched cards' re-anchor) — never in the ledger math, so the discrepancy audit stays honest",
          "function lastReconAt()" in js
          and "if (created && created < lastR) return; // absorbed into the base by the later reconcile" in js
          and "var smeared = Math.abs(curSum - a.card) <= 0.004" in js
          and "function cardClamp(acc, v) {" in js
          and "if (clampedV !== typedV) {" in js
          and "var clampedV = cardClamp(acc, typedV); // v73.82: the constraint guard on the typed value" in js
          and "a.value = cardClamp(a, r2(row.live));" in js)
    check("v73.72 (boss-approved: 'ipf: file theirs as a card charge' + 'increase free cash by the same amount' — the credit converted to cash, since the repayment lands as cash and tmb never files a ledger row): an 'I paid for them' on a CARD files the friend's share as its own card_charge (the bank charged the FULL bill) + a cash_in for the same amount (the advance); net on the boss's own free cash = mine commits, theirs neutralizes. The entry carries the pair handles (theirsTxnId/theirsBumpId) so add-undo / entry-delete / person-delete / edit all remove-and-restore BOTH legs. The one-shot backfill (migrateIpfTheirs, stamp-gated, idempotent) files past entries: post-base get charge + advance, pre-base get the advance ONLY (their card spend is already inside the sheet's base — filing the charge would double-count card owed); runs on boot (after migratePrepayBy) and on import",
          "function fileIpfTheirs(e, p, fileCharge, fileBump)" in js
          and "function migrateIpfTheirs()" in js
          and "migrateIpfTheirs(); // v73.72: one-shot backfill" in js
          and "if (hasSec('owed') && hasSec('txns')) migrateIpfTheirs();" in js
          and "e.theirsTxnId = linkedId;" in js
          and "e.theirsBumpId = bumpId;" in js
          and "function ipfTheirsTxnIds(e)" in js
          and "function removeTxnsQuiet(ids)" in js
          and "migrateIpfTheirs: migrateIpfTheirs" in js
          and "if (dir === 'ipf') {" in js
          and "step = step.then(function () { return fileIpfTheirs(e, p, true, true); });" in js)
    check("v74.84 (boss: 'for ledger entries derived from the owed tab, if its mine, include the note in the entry but still look neat'): the MINE ledger txn an Owed entry files carries the entry's note — '<note> · Owed · <name>' (note first, one line; no note = 'Owed · <name>' as before), on add AND edit; (v74.85 retired the split sub line: the friend badge tells the row instead — the next check); a one-shot idempotent backfill (migrateOwedMineNotes) rewrites only app-made plain notes, on boot and on import",
          "function owedMineNote(note, name)" in js
          and "function migrateOwedMineNotes()" in js
          and "migrateOwedMineNotes(); // v74.84" in js
          and "if (hasSec('owed') && hasSec('txns')) migrateOwedMineNotes();" in js)
    check("v74.85 (boss: 'Build C' — the Ledger notes mockup, option C): rows keep their height; a real note reads brighter (--note, 13px) than the muted account fallback; a row from Owed (linked by txn id via mlOwedIndex, else read from the note's tag) drops the 'Owed · <name>' text and carries the friend's initial as a badge on the tile corner in their Owed-tab avatar color; no note = 'Your share with <name>' (theirs legs: '<name>’s share'); the open row wraps the note and names 'Owed · <name>' on the meta line",
          "function mlOwedIndex()" in js
          and "function mlOwedRow(note, link)" in js
          and "var owIdx = mlOwedIndex();" in js
          and "'Your share with ' + ow.name" in js
          and "var subTxt = noteTxt ? p.lab + (methTxt ? ' · ' + methTxt : '')" in js  # v75.78: the note moved up to the title
          and "' · Owed · ' + esc(ow.name)" in js
          and "function mlSubHTML" not in js
          and ".ml-sub.ml-note{color:var(--note);font-size:13px}" in html
          and ".ml-badge{position:absolute;" in html
          and "--note:#d5ddec" in html and "--note:#26313D" in html)
    check("v74.88 (boss: 'repoition the add plan button in the commited tab' -> 'All plans header'): the dashed full-width #planAddBtn under the whole list is hidden (kept as the plan sheet's opener); a '＋ New' pill (data-cmnew) sits on the right of the ALL PLANS section label beside the count and clicks it; with no plans the empty card carries a full-width '＋ New plan'",
          "order:1;width:auto" in html  # v76.28: compact + Add plan alongside contextual total
          and "class=\"cmnew wide\" data-cmnew>＋ New plan</button>" in js
          and "button.cmnew{" in html
          and "'74.88': [" in js)
    check("v75.48 (boss: '-remove the i icon in the hero card -check if the hero card peeking cycles looks neat like the current cycle'): no (i) beside Left to spend; a cycle ahead reads like This cycle - Carried over, Salary, one folded Coming out (plan dues, Saving for, everyday spending) and a Free at the end row in the Free cash style. Smoke PART 100",
          'id="heroInfo"' not in html and "var nInner = rows.slice(nStart), nTotal = r2(p.plans + p.potTotal + p.everyday);" in js
          and '<div class=\"lab ind\">Carried over</div>' in js and "PART 100: v75.48" in smoke and "'75.48': [" in js)
    check("v75.47 (boss: 'the this/next cycle toggle in hero card for peeking, can we extend it to more cycles' -> 'budgets first, actual spending fallback, build A'): arrows step the hero peek up to PEEK_MAX = 5 cycles ahead; each starts from the previous cycle's end; every cycle ahead takes off projected spending (v76.09: Food budget, else Food average of last 2 cycles, plan payments left out); the graph spreads it by week. Smoke PART 99",
          "var PEEK_MAX = 5;" in js and "function everydayFor(m) {" in js and "function cycleProjection(mode, salMode, off) {" in js
          and "var prevP = cycleProjection('next', salMode, off - 1);" in js and "function peekGo(off) {" in js
          and 'class="cbarr" data-step="1"' in js and ".cbstep{" in html and "PART 99: v75.47" in smoke and "'75.47': [" in js)
    check("v75.46 (boss: 'when adding a plan, move the \"this is for...\" above \"what your palnning...\"'): the Expense / Saving for toggle leads the Add a plan form, above the name field",
          html.find('id="p_kindWrap"') >= 0 and html.find('id="p_kindWrap"') < html.find('<label for="p_name"') and html.find('id="planForm"') < html.find('id="p_kindWrap"')
          and "'75.46': [" in js)
    check("v75.45 (boss: 'Yes, fix all five' after the two-phone Owed sim): a Ledger edit on an Owed entry's row updates the entry (category / account / share local, date / note proposed to the friend); Confirm keeps your picks and your share; a tie is declined with a reason and a reject lines both versions up; a waiting change is resent after 15 min; deleting the row unlinks it. Smoke PART 98, stress group W",
          "function owedFollowLedger(tid) {" in js and "function owedUnlinkTxn(tid) {" in js and "function connResendWaiting(p, retryNow) {" in js
          and "'You both changed it at once - check their version'" in js and "owedCatOptions((had && had.cat) || 'Unsorted')" in js
          and "PART 98: v75.45" in smoke and "'75.45': [" in js)
    check("v75.70 (boss: 'Owed tab, when adding entry, it sometimes disappear while im still typing' + 'when my friend logs that i pay for them with theirs and mine, mine isnt logged to my ledger'): a redraw keeps a busy card (owedBusyCards); the entry message carries the other share (own) and confirming it files your share",
          "function owedBusyCards(" in js and "function owedCardBusy(" in js and "f.setAttribute('data-ow-done', '1');" in js
          and "function connOwnOf(" in js and "var own = details.dir === 'tpf' ? connOwnOf(details) : 0;" in js and "item.own = r2(m.own)" in js
          and "data.mine = r2(it.own); data.theirs = it.amt;" in js and "'75.70': [" in js and "PART 106: v75.70" in smoke)
    check("v75.71 (boss: 'for move transactions, keep it as one entry in the ledger instead of 2 entries'): mlMovePairs folds a move's two legs into one Ledger row (From -> To, no sign); delete names the move",
          "function mlMovePairs(log)" in js and "(mvHide[e.tid]||splitHide[e.tid])) return false; // v75.71" in js
          and "Delete the move <b>" in js and ".ml-mv{" in html and "'75.71': [" in js and "PART 107: v75.71" in smoke)
    check("v75.72 (boss: 'remove the statement \"... moved from ... unchanged.\"' + 'the live numbers view arent updateing with move'): the move row has no moved-from line; Live numbers counts cashBy even when every overlay total nets to 0 (a move right after a reconcile)",
          "your liquid total is unchanged</span>" not in js and "function cashByAny()" in js and "(adjActive() || cashByAny())" in js
          and "for (var k2 in cb) if (cb[k2]) return false;" in js and "'75.72': [" in js and "PART 108: v75.72" in smoke)
    check("v75.73 (boss: 'mockup in live numbers showing util percent of the cc' -> 'Build B'): each Live numbers card row has a used-% bar with its target tick (amber over the target) and the Cards label carries the all-cards %",
          "function lnUtil(c)" in js and "(a.bar || '')" in js and "' used of ' + lnMoney0(lSum)" in js
          and ".lnubar{" in html and ".lnutick{" in html and "'75.73': [" in js and "PART 109: v75.73" in smoke)
    check("v75.74 (boss: 'remove those small phrases above owed, ledger, and plans e.g. \"splits and ious\"'): only Home keeps the header kicker; it hides when empty",
          "Splits and IOUs" not in js and "k.hidden = !kick;" in js and "'75.74': [" in js)
    check("v75.75 (boss: 'both a' + '1, but bot first then live then settings'): the header is one .hgrp pill - Coach, Live numbers (#hdLive), Settings; Live numbers is a sheet (#liveSheet holds #reconcile, open on every tab); + Add plan is a full-width button under the Plans summary (no #hdPlan)",
          '<div class="hgrp">' in html and 'id="hdLive"' in html and 'id="liveSheet"' in html and 'id="hdPlan"' not in html
          and html.index('id="hdCoach"') < html.index('id="hdLive"') < html.index('id="setBtn"')
          and html.index('id="liveSheet"') < html.index('id="reconcile"') < html.index('id="recapSheet"')
          and "function openLive()" in js and "if (hdLive) hdLive.onclick = openLive;" in js and "order:1;width:auto" in html
          and "'75.75': [" in js and "PART 110: v75.75" in smoke)
    check("v75.92: the salary form offers cycle coverage without a record-only checkbox",
          'id="f_salaryCycle"' in html and 'id="f_salaryRecorded"' not in html and "salaryRecordedRow" not in js)
    check("v75.91: salary coverage is saved and preserved on import; early salary reserves next-cycle plans and savings, extends the hero, and never adds an already received salary to the peek",
          'id="f_salaryCycle"' in html and "#addForm #f_salaryCycle:not(:disabled){display:block!important}" in html
          and "r.salaryCycle = t.salaryCycle" in js and "function earlySalaryReserve(window, savings)" in js
          and "withSal && !salReceived" in js and "PART 122: early salary funds the next cycle" in smoke)
    check("v75.90 (boss: 'make settings page pop lower in the page so theres not much empty space at the bottom'): the Settings sheet is as tall as its content, capped at full height",
          "#setSheet{height:auto}" in html and "'75.90': [" in js)
    check("v75.89 (boss: 'further simplify the ui look of settings and its subpages, mockup first' -> 'Yes, remove them'): Settings is two short groups of one-line rows with the value on the right (Your numbers one row; Cloud sync / Coach / Backup and restore pages; Theme switch inline); Coach holds the switches with the Worker and own key under Connection (approved compact settings B); Backup holds the file actions; Cloud shows a status card, one Sync now button, plain rows and the passphrase box only when needed; Recover missing Owed, the gist page, goalPace and shadowLog are gone",
          '<section class="card set-list set-g-2">' in html and 'class="segctl set-seg" id="themeSeg"' in html
          and '<h2 class="numnav-t sp-t">Coach</h2>' in html and '<details class="set-adv"><summary><span>Connection<small>Provider, model and key</small></span></summary>' in html
          and '<h2 class="numnav-t sp-t">Backup and restore</h2>' in html and '<h2 class="numnav-t sp-t">Cloud sync</h2>' in html
          and 'id="cloudPassBox"' in html and '<details class="set-det"><summary>Change passphrase</summary>' in html
          and 'id="recoverOwed"' not in html and "function recoverOwedFile" not in js
          and "show('cloudPassBox', on && (cloudNeedPass ||" in js and "function cloudAgo(t)" in js
          and "var SET_WALLET_I = " in js and "renderSetNumRows(); // v75.89" in js
          and "'75.89': [" in js)
    check("v75.88 (sync review #4, the Wallet, boss: 'do all'): the newer base still wins, but the other device's Wallet reconciles made after the agreed copy (its 'Reconcile' rows the winner never saw) are re-applied to the winner's accounts (n = NEW - LIVE); with the agreed copy the other base fields merge one by one; the overlay follows the side whose accounts won and a corrected base keeps it (no false rebase)",
          "var rWins = !!(remote.base && (!local.base || ts(remote.base, 'edited') > ts(local.base, 'edited')));" in js
          and "e.c === 'Reconcile' && !e.pa" in js and "!agreedR[mlKey(e)]" in js
          and "base: b, baseSide: baseSide, baseReplayed: replayed," in js
          and "merged.baseSide === 'remote'" in js and "state.keepAdjOnce = true; // v75.88" in js
          and "JSON.stringify({ plans: plans, base: state.base || null, recon: recon })" in js
          and "'75.88': [" in js and "PART 121: v75.88" in smoke)
    check("v75.87 (sync review #8 + old duplicates, boss: 'do all'): the cloud copy is a v3 envelope sealed with a key derived once per passphrase (310k PBKDF2, ks salt in the envelope) and kept as a non-extractable CryptoKey in IndexedDB - the passphrase is no longer stored (the old stored copy is dropped after the first good sync); Change passphrase re-seals under a new ks; a new cloud copy needs 10+ characters; Settings checks for one friend entry filed twice and removes the extras only on confirm",
          "var CLOUD_KDF_ITER = 310000;" in js and "function envSeal(obj, kinfo)" in js and "function cloudUnlock(env, uid)" in js
          and "if (env && env.v === 3) return cloudKeyDerive(passphrase, env.ks)" in js
          and "if (unlocked) { cloudPassMem = ''; cloudNeedPass = false; if (cloudRead().pass) cloudWrite({ pass: null }); }" in js  # v75.89: + cloudNeedPass
          and "function cloudChangePass(cur, nw)" in js and 'id="cloudChangePass"' in html
          and "function owedDupGroups()" in js and 'id="owedDupCheck"' in html
          and "cloudWrite({ pass: v })" not in js
          and "'75.87': [" in js and "PART 120: v75.87" in smoke)
    check("v75.86 (sync review #5, boss: 'Do #5 deletions'): delete and Undo are events ({k,id,at[,live]}) kept a year (cap 5000); every push carries them (tombs) and every pull absorbs them (newest event wins), so a deletion is forwarded and an older copy cannot bring the row back; an import / restore turns a delete into a live event",
          "var TOMB_CAP = 5000, TOMB_DAYS = 365;" in js and "function syncTombAbsorb(remote)" in js
          and "function syncTombReviveLocal()" in js and "tombs: syncTombRead()," in js
          and "syncTombAbsorb(remote);" in js and "var remoteM = Object.assign({}, remote || {}, { removedTxn: [], removedPlan: [], removedOwed: [] });" in js
          and "function syncTombRemove(kind, id) { syncTombSet(kind, id, true); }" in js
          and "'75.86': [" in js and "PART 119: v75.86" in smoke)
    check("v75.85 (sync review #4 + #7, boss: 'yes'): plans merge field by field (potAdds / overrides key by key) against the copy both devices last agreed on (syncBase3Save per cloud account); every stamp comes from syncNow, a clock that never goes backwards or behind a stamp already seen (7-day cap)",
          "function merge3(l, r, b, rNewer)" in js and "var MERGE3_MAPS = { potAdds: 1, overrides: 1 };" in js
          and "function syncMerge(local, remote, base3)" in js and "return merge3(l, r, b, rNewer);" in js
          and "function syncBase3Save(uid)" in js and "syncBase3Save(uid); // v75.85" in js
          and "function syncNow()" in js and "r.updated = syncNow();" in js and "syncClockSeen(seen);" in js
          and "t > Date.now() + 7 * 864e5" in js
          and "'75.85': [" in js and "PART 118: v75.85" in smoke)
    check("v75.84 (boss: 'retire the gist push and apply 1-3 first', from the sync review): the gist is pull-only; the cloud envelope is gzipped (v2) and refused with a plain message near the 900 KB cap; the Owed review asks only about entries both sides changed since the last sync (owedBaseSave) and Decide later keeps syncing the rest; a merge drops Ledger rows no Owed entry points to; a confirmed friend entry has a fixed id",
          'id="syncPush"' not in html and "function syncPush() {" not in js  # v75.89: the whole gist sync is gone
          and "function syncZip(bytes, back)" in js and "env.z = 'gzip';" in js and "encrypted.length > 880000" in js
          and "function owedBaseSave(uid, book)" in js and "return dv !== bv && cv !== bv;" in js
          and "if (autoHold) return hold();" in js and "if (!held) owedBaseSave(uid, state.owed);" in js
          and "if (!(opts && opts.keepOrphans)) {" in js
          and "id: 'oc_' + String(cid)" in js
          and "'75.84': [" in js and "PART 117: sync review fixes" in smoke)
    check("v75.83 (boss: 'allow to take from pots money im using in owed' -> 'show it as an expandable hint' -> 'use pay' -> 'put it above note' -> 'build it'): the Owed form's folded 'Pay from a savings pot?' (above Note) stores e.pot on the entry; pot balances and history count Owed draws and paybacks",
          "function owedPotUses(pid)" in js and "owedPotUses(p.id).forEach(function (u) { uses += u.a; });" in js
          and "<span>Pay from a savings pot?</span>" in js and "pot: owedPotPick(f, dir)" in js
          and "if (potP && owed > 0) e.pot = potP;" in js and "if (prev.pot) e.pot = prev.pot; else delete e.pot;" in js
          and ".oent-potbox{" in html and "'75.83': [" in js and "PART 116: v75.83" in smoke
          and js.index("class=\"oent-potrow\"") < js.index("'<div class=\"oent-noterow\">' +"))
    check("v75.82 (boss: 'in wallet remove tap a ... wallet.'): the Wallet's 'Tap a number to match it to your bank or wallet.' hint is gone",
          'id="liveHint"' not in html and "Tap a number to match it" not in html and "byId('liveHint')" not in js
          and "'75.82': [" in js)
    check("v75.81 (boss: 'clicking the link icon in the owed tab pops the keyboard but didnt push up the paste an invite card, fix that, and all other similar issues'): kbLift lifts whichever overlay holds the focused field (any .sheet, #coachOv, the confirm dialogs) above the keyboard and scrolls the field into view; closeSheets un-lifts",
          "var KB_HOSTS = '.sheet,#coachOv,#confirmDlg,#skipChooserDlg';" in js and "function kbLift()" in js and "function kbFieldIntoView(a, host)" in js
          and "document.addEventListener('focusin', function (ev) { if (kbIsField(ev.target)) kbLiftSoon(); });" in js
          and "kbUnlift(); // v75.81" in js and "function liveLift()" not in js
          and "'75.81': [" in js)
    check("v75.80 (boss: 'x-ing the wallet should re-add the pencil icon to the field i clicked and didnt change. and keyboard should push up the wallet as it appears the moment i click a field'): closeSheets drops an unchanged Wallet edit (reconChanged); the Wallet sheet's bottom follows visualViewport while open (liveLift) and the edited field scrolls into view",
          "if (reconState && !reconChanged(reconData())) { reconState = null; reconRender(); }" in js and js.count("function reconChanged(") == 1 and js.count("function reconLiveOf(") == 1
          and "function kbLift()" in js and "window.visualViewport.addEventListener('resize', kbLift);" in js  # v75.81: liveLift became kbLift
          and "if (openSheetEl && openSheetEl.id === 'liveSheet') kbLiftSoon();" in js
          and "'75.80': [" in js and "PART 115: v75.80" in smoke)
    check("v75.79 (boss: 'make it Gotcha · Vhal's share as main label'): a friend's Owed leg in the Ledger is titled 'note · wording' (the entry's note via mlOwedIndex's ent), with Category · method under it",
          "ix[tid] = { p: p, mine: false, leg: e.dir, ent: e };" in js
          and "if (shNote) { titleTxt = shNote + ' · ' + owWord; subTxt = p.lab + (methTxt ? ' · ' + methTxt : ''); }" in js
          and "'75.79': [" in js and "PART 114: v75.79" in smoke)
    check("v75.78 (boss: 'mockup of ledger with note as the main label, and category · payment method as the sublabels' + 'reconcilable fields as obvious fields' -> 'Build both'): a Ledger row's title is its note (else the category) with Category · method under it; each Wallet amount is a boxed field with a pencil",
          "var titleTxt = noteTxt || p.lab;" in js and "'<span class=\"ml-l\"><span class=\"ml-cat\">' + esc(titleTxt)" in js
          and "'<b class=\"lnbox\">' + money(cur)" in js and ".lnrow .lnr .lnbox{" in html
          and "'75.78': [" in js and "PART 113: v75.78" in smoke)
    check("v75.77 (boss: 'shrink the bot size on the topbar a little to match the size of the icons beside it. rename live numbers to wallet'): the header bot svg is 27px (was 34); Live numbers is Wallet (sheet title, button label, card heading)",
          'viewBox="0 0 64 64" width="27" height="27"' in html and 'aria-label="Wallet"' in html and 'id="liveTitle">Wallet<' in html
          and 'Live numbers' not in re.sub(r'<!--.*?-->', '', html, flags=re.S)
          and "'75.77': [" in js and "PART 112: v75.77" in smoke)
    check("v75.76 (boss: 'in owed, mockup for entry form with option to split 50:50 when i type in total' -> 'c'): a 'Split it? X each' line under Total (ipf / tpf, valid total, Mine and Theirs empty) fills both halves in one tap without closing the form",
          'class="oent-half" data-ow-half hidden' in js and "function owedHalfHint(form, dir)" in js and "function owedHalfFill(form)" in js
          and "!b.hasAttribute('data-ow-half')" in js and ".oent-half[hidden]{display:none}" in html  # v75.83: the pot buttons joined that list
          and "'75.76': [" in js and "PART 111: v75.76" in smoke)
    check("v75.58 (boss: 'Put it back'): the hero label is Free Cash · after bills & plans again, in the page and the tour sample",
          "<span>Free Cash · after bills &amp; plans</span>" in html
          and "<small>Free Cash · after bills &amp; plans</small>" in js and "'75.58': [" in js)
    check("v75.57 (boss: 'just free cash, no after bills...'): the hero label is only Free Cash (no 'after bills & plans'), in the page and the tour sample",
          "'75.57': [" in js)  # v75.58 put the tail back (boss: 'Put it back')
    check("v75.56 (boss: 'rename the big hero number to \"Free Cash\"'): the hero label, the tour sample and the tour copy say Free Cash, not Left to spend",
          "<span>Free Cash · after bills &amp; plans</span>" in html and "Left to spend" not in html
          and "<small>Free Cash · after bills &amp; plans</small>" in js and "'Free Cash is what" in js
          and "come out of Free Cash before" in js and "'75.56': [" in js)
    check("v75.55 (boss: 'live check the tour if it looks great for all steps'): Plans and the Ledger are separate tour stops (no ring around the + between them), and on an empty book the first stops say what the empty card turns into",
          "{ el: tabBtn('money'), t: 'Plans'," in js and "{ el: tabBtn('ledger'), t: 'Ledger'," in js and "function unionBox(" not in js
          and "Once your numbers are in, this card shows Free Cash" in js and "'75.55': [" in js)
    check("v75.54 (boss: 'make it avergae of last 2 cycles, weighted to account for incomplete cycles'): with no Food budget, food spending ahead = food spend per LOGGED day over the last 2 full cycles (from your first entry on) x the days in that cycle; the row shows the per-day rate",
          "for (var k = 1; k <= 2; k++) {" in js and "var from = first > cd.start ? first : cd.start;" in js
          and "amt: r2(rate * (diffDays(cdM.start, cdM.end) + 1))" in js and "everydayRate: evK.rate" in js
          and "PART 104: v75.54" in smoke and "'75.54': [" in js)
    check("v75.53 (boss: 'redo the tour, mockup first' -> 'Build B with A'): a Get started card on Home (#startCard) with five self-ticking steps (startSteps), each tap points at the real control with Do it; Show me around (#tourStart) plays a 5-stop tour (hero, arrows, +, Plans and Ledger, Owed) with samples on an empty book; Replay tour brings the card back",
          'id="startCard"' in html and "function startSteps() {" in js and "function tourStops(kind) {" in js
          and "tourRun('tour', true)" in js and "startSet('peek', true)" in js and 'id="tourDay"' not in html
          and "PART 103: v75.53" in smoke and "'75.53': [" in js)
    check("v75.52 (boss: 'the hero card peeks such as the saving for should only show details when expnded just ike the rest of the rows'): in a cycle ahead Saving for (cbSaveRow) and Food spending (cbEvRow) are folded rows; the pots and the everyday source (with the v75.50 switch) show only when opened",
          'id="cbEvRow" role="button"' in js and "state.cbEvOpen = !state.cbEvOpen;" in js
          and "Food spending<small>" not in js and "Saving for<small>" not in js
          and "PART 102: v75.52" in smoke and "'75.52': [" in js)
    check("v75.51 (boss: 'check why the google accoutn sign in is not persisting as sign in, it signs out most of the time when i look at it'): the friend-link route signs in anonymously only after Firebase has restored the saved sign-in (cloudAuthSettled waits for the first onAuthStateChanged), so it no longer replaces the Google sign-in",
          "function cloudAuthSettled() { return cloudLoad().then(function () { return cloudAuthFirst; }); }" in js
          and "if (cloudAuthRes) { cloudAuthRes(); cloudAuthRes = null; }" in js
          and js.count("cloudAuthSettled().then(function () {") == 2
          and "return cloudLoad().then(function () {\n      if (cloudFb.auth.currentUser) return;" not in js
          and "'75.51': [" in js)
    check("v75.50 (boss: 'the average but optional, mockup first' -> 'A, switch on row'): with no Food budget set, a switch on the Food spending row (cbAvgSw, role=switch) counts your average spending in the cycles ahead or not; on by default, remembered (fin.peek.avg.v1); off = 0 'not counted · no food budget set'; Food budgets always win. Smoke PART 101",
          "var PEEK_AVG_LS = 'fin.peek.avg.v1';" in js and "if (!peekAvgOn()) return { amt: 0, src: 'off', n: 0 };" in js
          and 'id="cbAvgSw" role="switch"' in js and ".cbsw{" in html and "PART 101: v75.50" in smoke and "'75.50': [" in js)
    check("v75.44 -> v75.49 (boss: 'Remove them too'): the (i) explanations on the hero card are removed again (v75.48 removed the one beside Left to spend). Smoke PART 97",
          "function cbI(" not in js and "CB_INFO" not in js and 'data-cbi' not in js and ".cbi{" not in html and ".cbexp{" not in html
          and "PART 97: v75.49" in smoke and "'75.49': [" in js)
    check("v75.43 (boss: 'assess if the app is intuitive for a first timer ... combine the pay card tab' -> 'Yes, both'): Pay card is Move (pay a card, or move money between your own accounts as two linked legs t.xfer that are neither spend nor income nor the salary; one leg's delete / edit carries to the other); Money in says Into with Salary / Refund / Gift; plain words on Home; no made-up name; the quick-sum hint retires once used. Smoke PART 96",
          "function addMove(from, to, amount, date, note) {" in js and "function moveMateOf(t) {" in js
          and "if (t.xfer) return 0; // v75.43: the From leg of a move is not spending" in js
          and "if (!t || t.xfer) return false; // v75.43: a move is never the salary" in js
          and "if (t && t.xfer) return 0; // v75.43" in js
          and "var rm = mate0 ? removeTxnRow(mate0.id) : null;" in js
          and "r.xfer = t.xfer.slice(0, 40)" in js
          and 'id="addModePrepay" class="amb">Move</button>' in html and 'id="f_paywithLabel" style="display:none">From</label>' in html
          and "al.textContent = addMode === 'moneyin' ? 'Into' : 'Paid with';" in js and "var MONEYIN_CATS = ['Salary', 'Refund', 'Gift'];" in js
          and "class=\"lab ind\">In your accounts</div>" in js  # v75.49 retarget and "</span>Coming out'" in js  # v75.44 retarget
          and "PART 96: v75.43" in smoke and "'75.43': [" in js)
    check("v75.42 (boss: 'i logged my salary tday yet the headroom count to january 14'): a salary after payday inside the (extended) grace is flagged late (this cycle's), and past day 10 too unless it is within 5 days of the next payday",
          "if (received && received.date > w.start) received.late = true;" in js and "received.date < isoAdd(w.end, -4)" in js and "'75.42': [" in js)
    check("v75.40 (boss: 'fix the sync' -> 'ship it'): cloud sync marks only the state it actually uploaded as synced, keeps a sync asked for mid-upload (cloudPullPending) and follows up; a pull saves the merged base with its own edit time",
          "if (cloudBusy) { cloudPullPending = true; return Promise.resolve(); }" in js and "cloudSig = sentSig;" in js
          and "cloudNote('Syncing newer changes…');" in js and "meta.put({ key: 'base', value: state.base });" in js and "'75.40': [" in js)
    check("v75.38 (boss: 'make the histogram a rolling window of 15days, but add a division line between cycles'): the bars cover the last 15 days (lo = hi - 14), a dashed .dcut 'new cycle' line before the cycle's first day, .prev bars dimmer; the total + donut stay the cycle's",
          "lo = localISO(new Date(endD.getFullYear(), endD.getMonth(), endD.getDate() - 14))" in js and "<span class=\"dcut' + (i > days.length - 4 ? ' end' : '') + '\" aria-hidden=\"true\"><i>new cycle</i></span>" in js
          and ".dbars .dcut::before{" in rd("index.html") and ".dbars .db.prev{opacity:.28}" in rd("index.html") and "'75.38': [" in js)
    check("v75.37 (boss: 'the ledger histogram, make it show the amount when i click on a bar then highlight it'): each bar is a tap target (data-dday), the tapped one turns amber (.sel, the rest dim) and the hero's hs-panel shows the day + total + categories",
          "var dailySel = null;" in js and "data-dday=" in js and "dailySel = dailySel === k ? null : k;" in js and "renderDailyBars(w, hi, byDay, grand, byDayCat);" in js
          and ".dbars .db.sel,.dbars.has-sel .db.sel{background:var(--warn)" in rd("index.html") and "'75.37': [" in js)
    check("v75.36 (boss: 'cleanup those nov18 ghost entries too'): logDropGhosts drops every tid row whose entry is gone (add+del pairs too) and the ledger list skips them at render",
          "return (log || []).filter(function (e) { return !e || !e.tid || live[e.tid]; });" in js and "if (e && e.tid && delT[e.tid] && !liveT[e.tid]) return false;" in js and "'75.36': [" in js)
    check("v75.35 (boss picked option A): the day header = your spend (ml-dmine, ink) + 'of <total>' in grey (ml-dof) only when it differs; no mine:/total: labels",
          ".ml-day .ml-dmine{color:var(--ink)" in rd("index.html") and "'75.35': [" in js and "sumTxt = 'mine: '" not in js)
    check("v75.34 (boss: 'the top right maybe should have mine: and total:'): the ledger day header shows mine (no Owed legs) and total only when they differ",
          "function mlGroupDays(rows, htmls, all, owIdx, splitByMain, splitLogs)" in js and "sumTxt = '<b class=\"ml-dmine\">'" in js and "sumTxt += ' <span class=\"ml-dof\">of ' + money(t) + '</span>';" in js  # v75.35: option A look
          and "mlGroupDays(limited, mlRowsH, shown, owIdx, splitByMain, splitLogs)" in js and "'75.34': [" in js)
    check("v75.33 (boss: 'entries in ledger that are not mine maybe grey out the amount'): an Owed leg row (ow && !ow.mine - not spend) gets ml-notmine (muted amount)",
          "(ow && !ow.mine ? ' ml-notmine' : '')" in js and ".ml-down.ml-notmine{color:var(--mut)" in rd("index.html") and "'75.33': [" in js)
    check("v75.32 (boss: 'why is panes ledger not populating' + 'the one who rejected should still see the entry'): logMoney writes rows with no numbers (e.nn) + a no-numbers backfill at load; a rejected inbox item stays marked (it.rej) and drops on their delete",
          "var nn = !s;" in js and "if (e.nn) extra = '';" in js and "if (!effectiveSnap() && state.txns.length) {" in js
          and "it.rej = 1; it.why = why;" in js and "function connPending(p)" in js and "'75.32': [" in js)
    check("v75.31 (boss: 'pane's not receiving it'): an invited card listens too (connWaits) and a message sent before the SDK was up waits for the session (connFsAuth) instead of skipping the live route",
          "function connWaits(p)" in js and "function connFsAuth()" in js and "connFsAuth().then(function () { return connFsBox(c, to); })" in js and "'75.31': [" in js)
    check("v75.30 (boss: 'am i the only one who can do the invite' -> 'do it'): connRelay falls back to the built-in relay (CONN_RELAY_DEFAULT), so a phone without a Worker URL can invite",
          "return connRelayOk(u) || CONN_RELAY_DEFAULT;" in js and "'75.30': [" in js)
    check("v75.29 (boss: 'cant it be just live even when the screen is static'): friend messages also go through a Firestore mailbox each linked phone listens to (connFsWatch, anonymous session if not signed in); mid dedupes the two routes; the cloud account ignores the anonymous session; rules allow connbox",
          "function connFsWatch()" in js and "connFsSend(c, connOther(c), sealed);" in js and "function connApplyOnce(p, m)" in js
          and "cloudUser = (u && !u.isAnonymous) ? u : null;" in js and "match /connbox/{box}/m/{mid}" in rd("cloud/firestore.rules") and "'75.29': [" in js)
    check("v75.28 (boss: 'my friends app's ledger has - and + too instead of just -'): the tpf Cash offset row is hidden from the ledger list (mlIsTpfLeg) and the mine row says the friend paid",
          "function mlIsTpfLeg(e, owIdx)" in js and "if (mlIsTpfLeg(e, owIdx)) return false;" in js
          and "' paid · your cash did not move</span>'" in js and "'75.28': [" in js)
    check("v75.27 (boss: 'multiple repeated ledger entries, some undeleteable'): the money-log union drops ghost rows (tid with no txn and no del row) on merge and once at load",
          "function logDropGhosts(log, txns)" in js and "moneyLog: logDropGhosts(mergeLog(local.moneyLog, remote.moneyLog), mTxns)" in js
          and "state.moneyLog = logDropGhosts(state.moneyLog || [], state.txns);" in js and "'75.27': [" in js)
    check("v75.26 (boss: 'add live updates'): a Firestore listener (cloudWatch) merges another device's push at once and ignores our own write",
          "function cloudWatch()" in js and ".onSnapshot(function (snap)" in js and "snap.metadata.hasPendingWrites" in js and "env === cloudEnv" in js and "'75.26': [" in js)
    check("v75.25 (boss: 'passphrase page is not working'): firestore.rules splits read/delete from create/update (no request.resource on a read); sign-in is popup-first",
          "allow read, delete: if request.auth != null" in rd("cloud/firestore.rules") and "popup first, even in an installed app" in js and "'75.25': [" in js)
    check("v75.24 (boss: 'bake it into the app'): CLOUD_CFG holds the coach-fin web config (projectId only names the project; no service/secret key)",
          "projectId: 'coach-fin'" in js and "'75.24': [" in js)
    check("v75.23 (boss: 'signin and syncs across devices'): optional Google + Firestore cloud sync reuses syncBuildObj/syncApplyRemote (the gist merge), holds only the encrypted envelope, never pushes after a failed decrypt, has a Settings page and firestore.rules",
          "function syncApplyRemote(remote)" in js and "function syncBuildObj()" in js and "function cloudSync()" in js
          and "wrong passphrase for this account (nothing was changed)" in js and 'data-sp="cloud"' in rd("index.html")
          and "request.auth.uid == uid" in rd("cloud/firestore.rules") and "'75.23': [" in js)
    check("v75.22 (boss: 'add a previous state memory ... not scrolled back to top'): Settings pages (spScroll; back from All numbers via setReturning), All numbers levels (numScroll by depth) and tabs (tabScroll; the same tab = top) restore their scroll when you go back; a fresh Settings open starts at the top",
          "var spScroll = {};" in js and "setPage('', rtn ? { restore: true } : { fresh: true });" in js
          and "setReturning = true; openSheet('setSheet');" in js and "var numScroll = {};" in js
          and "var back = numDepth(numView) < numDepth(oldV)" in js and "var tabScroll = {};" in js
          and "var tyBack = (!sameTab && tabScroll[name] != null) ? tabScroll[name] : 0;" in js and "'75.22': [" in js)
    check("v75.21 (boss: 'when it recommend to open a tab or anything, the app should open it and close the bot'): open_tab / open_settings close the chat first (edit_plan, pay_plan and the salary chip already did); no 'Money tab' left in the chat",
          "      markDone(m);\n      closeChat();\n      F.setTab(pl.tab);" in rd("chat.js")
          and "      markDone(m);\n      closeChat();\n      if (F.openSettings) F.openSettings();" in rd("chat.js")
          and "Money tab" not in rd("chat.js") and "'75.21': [" in js)
    check("v75.20 (boss-approved chat mockup https://claude.ai/artifact/CyEyTAUr7Se5by6meyWrgx): header = Coach Fin + the LED (no 'as of', no TRY bar), the input hint, log cards ask + confirm on the card with Undo (no second message), one-line drafts = 'Update X to Y?' + Confirm / Discard, the peso sign, situation chips, What I can do = tappable groups. Chat smoke v75.20",
          "#chatFresh{display:none!important}" in html and "function helpHtml() {" in rd("chat.js")
          and "function draftHtml(lines, ctx, extra) {" in rd("chat.js") and "function doneRowHtml(m) {" in rd("chat.js")
          and "function situationChips() {" in rd("chat.js") and "function pesoHtml(h) {" in rd("chat.js")
          and "Draft: base-data changes" not in rd("chat.js") and "salaryRowChip: salaryRowChip," in js
          and "v75.20" in rd(os.path.join("tools", "smoke", "smoke_v68.js")) and "'75.20': [" in js)
    check("v75.19 (wider real-model run): two questions, plan edit / skip opens the sheet, transfer logs nothing, owed points to Owed, spend by merchant word / this cycle, compare per category, log dates in the past. Chat smoke v75.19",
          "function intentPlanEdit(t, ctx, p) {" in rd("chat.js") and "function intentTransfer(t, ctx, p) {" in rd("chat.js")
          and "function intentOwedAdd(t, ctx, p) {" in rd("chat.js") and "function pastDate(iso, t) {" in rd("chat.js")
          and "a.act === 'edit_plan'" in rd("chat.js") and "var also = null;" in rd("chat.js")
          and "v75.19" in rd(os.path.join("tools", "smoke", "smoke_v68.js")) and "'75.19': [" in js)
    check("v75.18 (real-model test): urgent is routed + uses Home's free cash, 'just got' is not urgent, a routed pick runs alone (no drift), no invented interest, thanks answered locally. Chat smoke v75.18",
          "var hnU = heroNums();" in rd("chat.js") and "var RX_THANKS = " in rd("chat.js")
          and "of the limit used" in rd("chat.js") and "var fr = force(t, ctx, p);" in rd("chat.js") and "function intentMoneyIn(t, ctx, p) {" in rd("chat.js")
          and "v75.18" in rd(os.path.join("tools", "smoke", "smoke_v68.js")) and "'75.18': [" in js)
    check("v75.17 (boss: 'Yes, fix it'): 'kaya' is not Maya - a short name's typo keeps its first letter, FUZZY_NEVER words never fuzzy-match. Chat smoke v75.17",
          "var FUZZY_NEVER = {" in rd("chat.js") and "tk.charAt(0) !== w.charAt(0)" in rd("chat.js")
          and "v75.17" in rd(os.path.join("tools", "smoke", "smoke_v68.js")) and "'75.17': [" in js)
    check("v75.16 (boss: 'upgrade Coach Fin'): the meaning router - a question goes to the online coach, which picks one answer + rewrites it; the app runs it with Home's numbers; commands stay instant; a new number is refused; any failure = the rules. Chat smoke v75.16",
          "var ROUTE_TOOLS = {" in rd("chat.js") and "function parseRoute(txt, v, hist) {" in rd("chat.js")
          and "if (routeWanted(res, ctx)) {" in rd("chat.js") and "function handleCore(raw, ctx, force) {" in rd("chat.js")
          and "AI for other questions" in html and "Helps interpret wording when needed" in html
          and "v75.16" in rd(os.path.join("tools", "smoke", "smoke_v68.js"))
          and "'75.16': [" in js)
    check("v75.15 (boss: 'Yes, fix it' - the Owed invite): a browser tab (not the installed app) says so + Copy invite + 'use it here' (the link stays until then); Owed has 'Got an invite link? Paste it'; the invite note tells the sender. Smoke PART 91",
          "function connInstalled() {" in js and "function connShowBrowser(j) {" in js and "function connShowPaste() {" in js
          and "if (!connInstalled()) { connShowBrowser(j); return; }" in js
          and 'id="owedPasteInv"' in html and "PART 91" in rd(os.path.join("tools", "smoke", "smoke_app_v68.js"))
          and "'75.15': [" in js)
    check("v75.14 (bot item 4): rule answers for afford / save / due / payday / on track / owed / top spending / compare / balance / salary what-if / pay a plan / undo / plain-words recurring plan, all from Home's numbers. Chat smoke v75.14",
          "function intentAfford(t, ctx, p) {" in rd("chat.js") and "function intentDue(t, ctx) {" in rd("chat.js")
          and "function intentPayday(t, ctx) {" in rd("chat.js") and "function intentOwed(t, ctx) {" in rd("chat.js")
          and "function intentUndoLast(t, ctx) {" in rd("chat.js") and "a.act === 'pay_plan'" in rd("chat.js")
          and "intentTopSpend, intentCompare, intentBalance, intentSpend, intentStory," in rd("chat.js")
          and "v75.14" in rd(os.path.join("tools", "smoke", "smoke_v68.js"))
          and "'75.14': [" in js)
    check("v75.13 (boss: 'assess the bot' -> 'fix 1-3'): the chat's free cash = Home's (heroNums), the coach snapshot carries Home's numbers + dues + Saving for + Owed + live balances + card bills; 'lunch 180 maya cc' logs (shorthand), spend answers know yesterday / last week and count spending only. Chat smoke v75.13",
          "function heroNums() {" in rd("chat.js")
          and "FREE CASH (what Home shows" in rd("chat.js")
          and "var shorthand = false;" in rd("chat.js")
          and "(x.kind === 'cash_out' || x.kind === 'card_charge')" in rd("chat.js")
          and "v75.13" in rd(os.path.join("tools", "smoke", "smoke_v68.js"))
          and "'75.13': [" in js)
    check("v75.12 (boss: 'build the hero graph from the mockup'): heroSteps lays the hero's bridge out in time - starts at Liquid (next: the carry), steps on dates (this cycle's unpaid past dues drop today), ends exactly at free cash (residual step); renderSpark draws soft S-curve steps from zero, the dashed free cash line, a Payday pill, tap a step for the panel; the cycle switch re-renders it. Smoke PART 90",
          "function heroSteps(mode, off) {" in js  # v75.47 retarget
          and "if (Math.abs(diff) > 0.5) { add(x0, 'Other', diff); steps = build(); }" in js
          and "' C' + f(xs) + ' ' + f(y1) + ' ' + f(xs) + ' ' + f(y2) + ' ' + f(xs + w) + ' ' + f(y2);" in js
          and "state.heroStepSel = state.heroStepSel === i ? null : i;" in js
          and "state.cbPlansOpen = false; state.cbPlansMore = false;\n    renderCycleBlock(); renderSpark();" in js  # v75.47 retarget: peekGo repaints the graph
          and ".hs-panel{" in html
          and "PART 90: v75.12" in smoke
          and "'75.12': [" in js)
    check("v75.11 (boss: 'only do and ship 3 and 4'): the strip card is titled Today; the coach Plans header counts this cycle and a grp-early line carries the dues unpaid from earlier cycles. Smoke PART 89",
          "if (it2) it2.textContent = 'Today';" in js
          and "earlier: uEarlier," in js
          and "unpaid from earlier cycles</span>" in js
          and ".grp-early{" in html
          and "PART 89: v75.11" in smoke
          and "'75.11': [" in js)
    check("v75.10 (full simulation pass 4 - Settings + data + layout at 375px): greeting clamp, strip one-line values, Settings tiles in ₱, deleted amounts grey, import toast wording, History salary grace. Smoke PART 88",
          ".hd-h{margin:2px 0 0;font-size:clamp(20px,6.4vw,26px);" in html
          and ".ml-row.del .ml-up,.ml-row.del .ml-down{color:var(--mut)}" in html
          and ".replace('PHP ', '₱'); } // the tiles: whole pesos; v75.10" in js
          and "PART 88: v75.10" in smoke
          and "'75.10': [" in js)
    check("v75.09 (full simulation pass 3 - Salary + cycle): a count-less series held at an unpaid past due still reaches `win` dates from today (planGridDates). Smoke PART 87",
          "while (futW < win && guardW < 400)" in js
          and "PART 87: v75.09" in smoke
          and "'75.09': [" in js)
    check("v75.08 (full simulation pass 2 - Cards + Owed): the All numbers Accounts header is the live Liquid (reconData totalLive) and names the Cash wallet. Smoke PART 86",
          "var liqHead = rdNv && rdNv.totalLive != null ? rdNv.totalLive : liq;" in js
          and "entries logged from Cash, which has no account here" in js
          and "PART 86: v75.08" in smoke
          and "'75.08': [" in js)
    check("v75.07 (boss: 'in the full simulation, include parts/ui that looks weird, obsolete, useless, looks off etc'): pass 1 - Ledger deleted rows labelled (goneLater), one Unsorted, coach headroom line not repeated, This-cycle plans button, hero note, Settings 'live' + Liquid, countUp lands when hidden. Smoke PART 85",
          "var goneLater = add && e.tid && !mlTxn" in js
          and "if (e.c && e.c !== 'Unsorted')" in js
          and "See this cycle\\'s plans" in js
          and "'daily spending not included') + '</p>'" in js  # v75.12: the note moved under the graph
          and '<span class="k">In accounts</span>' in js  # v75.43 retarget: plain words
          and "document.hidden)) { el.textContent = fmt(to); return; }" in js
          and "PART 85: v75.07" in smoke
          and "'75.07': [" in js)
    check("v75.06 (boss: 'simulate under all possible scenarios the planned recurring expenses and saving for, and make sure the ui and texts are logical wherever they are'): labels read the plan as it is now (planCurrent), one 'left' rule (planLeftCount), a skipped rule date keeps its rule (planRuleAt reads was), 'edited' = differs from now. Smoke PART 84",
          "function planCurrent(p) {" in js and "function planLeftCount(p, fromISO) {" in js and "function planRuleAt(p, dateISO, raw) {" in js
          and "if (e && e.skip && e.was && e.was.applyFrom) e = e.was;" in js
          and "res.edited = res.name !== cur.name" in js
          and "set('committedOf', (items.length - nPaid) + ' of ' + items.length + ' left'" in js
          and "PART 84: v75.06" in smoke
          and "'75.06': [" in js)
    check("v75.05 (boss: 'check the current edit behavior for saving for and expenses' -> 'Fix editing first'): Edit plan edits the whole plan (Repeats / Payments left / a pot's Goal, This one and after picked); a Coming-up date stays a one-date edit; a Saving-for one-off has no date field; a pot has no Skip",
          'id="peWhole"' in html and 'id="pe_repeat"' in html and 'id="pe_left"' in html and 'id="pe_goal"' in html and 'id="pe_dateWrap"' in html
          and 'data-editmode="plan">Edit plan</button>' in js
          and "function savePlanRepeat(p, planPrev, name, amount, newDate, wh)" in js
          and "if (sc) sc.value = (whole && p.repeat) ? 'following' : 'this';" in js
          and "'75.05': [" in js)
    check("v75.04 (boss: 'when i click reject button, it expands into 4 buttons'): the hidden Reject / Confirm row really hides (.cn-acts{display:flex} beat the hidden attribute)",
          ".cn-acts[hidden],.cn-rej[hidden]{display:none}" in html
          and "if (bb) bb.hidden = true;" in js
          and "'75.04': [" in js)
    check("v75.03 (boss: 'test button not working or displaying any status'): the Worker page's Test result shows on that page (#aiRemoteTestNote; #aiRemoteNote sits on the hidden main page) and the typed URL is saved before the test",
          'id="aiRemoteTestNote"' in html
          and "var notes = [byId('aiRemoteNote'), byId('aiRemoteTestNote')];" in rd("ai.js")
          and "if (ruIn && String(ruIn.value || '').trim() !== remoteUrl()) setRemoteUrl(ruIn.value);" in rd("ai.js")
          and "'75.03': [" in js)
    check("v75.02 (boss: 'have my friend install the finai app so that i can add him as a connection which shows us a shared record of the owed tab' -> mockup -> 'resume with the build'): Owed connections - invite link / QR, the Worker's /conn mailbox (sealed AES-GCM, pair token), mirrored entries, Waiting for you with Confirm / Reject, statuses, starting balance. Smoke PART 82",
          "function connApply(p, m) {" in js
          and "function qrEncode(text, forceMask) {" in js
          and "var CONN_MIRROR = { ipf: 'tpf', tpf: 'ipf', itb: 'tmb', tmb: 'itb' };" in js
          and "connStampMine(p, e, false);" in js
          and "e.cst !== 'no') b += owedSign(e.dir)" in js
          and 'id="connSheet"' in html
          and ".cn-inbox{" in html
          and "async function handleConn(request, env, origin)" in worker
          and "\"binding\": \"CONN\"" in rd(os.path.join("worker", "wrangler.jsonc"))
          and "PART 82: v75.02" in smoke
          and "'75.02': [" in js)
    check("v75.01 (boss: 'in hero, for cards owed, remove the in x days as they dont reflect the bill dues just the total owed'): the opened Cards owed sub-rows show the card + its balance only. Smoke PART 81",
          "var dueTxt = '';" in js
          and "var dueTxt = cdd ? cbWhenHTML(cdd.dueIn)" not in js
          and "PART 81: v75.01" in smoke
          and "'75.01': [" in js)
    check("v75.00 (boss: 'for the collapse card rows, theres a main row that says 2 bills dues - php x next cycle, change that to just 2 due'): the coach card's Cards header sub reads only '<N> due'. Smoke PART 80",
          "(dueN || grow.length) + ' due';" in js
          and "bits.push(money(nextAmt) + ' next cycle');" not in js
          and "PART 80: v75.00" in smoke
          and "'75.00': [" in js)
    check("v74.99 (boss: 'in the coach card, for the card rows just use x due to keep it neat'): the coach card's Bill and Prepay rows read only cardDueWhen ('Due in N days' / 'Due tomorrow' / 'Due today'). Smoke PART 79",
          "function cardDueWhen(n) {" in js
          and "var text = cardDueWhen(cd.dueIn);" in js
          and "text: cardDueWhen(at25.in)" in js
          and "PART 79: v74.99" in smoke
          and "'74.99': [" in js)
    check("v74.98 (boss: 'remove the following statements form hero card ... add a main chevron for all deductions from free cash to keep hero neat' + 'Build and ship'): one Deductions row (cbDeductRow, folded by default) holds Cards owed / To pay back / Other outflows / Plan dues / Saving for (cbSaveRow, its pots), total = Liquid + pending salary - free cash; no sub-labels on Saving for, Salary - not in yet, Owed to you; one chevron box everywhere, plain labels indent to match. Smoke PART 78",
          'id="cbDeductRow"' in js
          and 'id="cbSaveRow"' in js
          and "dTotal = r2(p.liquid + (p.salaryPending || 0) - p.net)" in js
          and "Saving for<small>set aside</small>" not in js
          and "Owed to you<small>" not in js
          and "Salary · not in yet<small>counted until" not in js
          and ".cbrow .lab.ind{padding-left:18px}" in html
          and "PART 78: v74.98" in smoke
          and "'74.98': [" in js)
    check("v74.97 (boss: 'remove the owed chip from hero, put it in the rows instead, expandable' + 'when ipb, it doesnt disappear from the hero row and not deducting the liquid'): the chip is gone; You owe friends (cbFriendsRow) and Owed to you (cbOwedInRow, under Free cash, not counted) expand to who; the legacy balance is one signed number per person (owedLegacyNet) so a payback is not swallowed by a legacy debt an old I paid for them already netted; repairOwedCov re-files the paybacks saved with the bug at boot. Smoke PART 77",
          "function owedLegacyNet(p, exceptId, upTo) {" in js
          and "function repairOwedCov() {" in js
          and "repairOwedCov(); // v74.97" in js
          and 'id="cbFriendsRow"' in js
          and 'id="cbOwedInRow"' in js
          and "PART 77: v74.97" in smoke
          and "'74.97': [" in js)
    check("v74.96 (boss: 'declutter the owed chip in hero'): the both-directions chip is one line on a phone - 'PHP X to you | PHP Y you owe', no icon, a thin divider, amounts never wrap; on a very narrow phone the two parts wrap as whole parts. Smoke PART 76",
          ".hero-owed .ho-a{white-space:nowrap;flex:none}" in html
          and ".hero-owed.both{gap:2px 9px;padding-left:12px;flex-wrap:wrap;" in html
          and "PART 76: v74.96" in smoke
          and "'74.96': [" in js)
    check("v74.95 (boss: 'for ipb and tpb, when i dont type an amount and just save directly, file the exact amount owed'): a NEW itb / tmb saved with the amount blank files owedSettleAmount (itb: what you owe them, tmb: what they owe you); the amount box shows it as its placeholder; nothing owed = a direction-aware message. Smoke PART 75",
          "function owedSettleAmount(pid, dir) {" in js
          and "if (!raw && !f.getAttribute('data-ow-edit')) T = owedSettleAmount(pid, dir);" in js
          and "amtIn.placeholder = settleA > 0 ?" in js
          and "PART 75: v74.95" in smoke
          and "'74.95': [" in js)
    check("v74.94 (boss: 'ship the suggesed fix' - money you owe friends works like a card balance): tpf files your share as spend plus a 'paid for you' cash_in leg (no account moves), friendOwedNow() takes the net debt per person off free cash in effectiveSnap (a 'You owe friends' cycle row keeps the rows summing), itb files a cash_out / card_charge on the picked account less the legacy debt it settles (owedLegacyDebtLeft); owedLegDir names every leg for the Ledger and Spent today; the hero chip shows both directions. Smoke PART 74",
          "function friendOwedNow() {" in js
          and "e.friend_owed = friendOwedNow();" in js
          and "var otherOut = r2(liquid - cardOwed - friendOwed - free);" in js
          and "function owedLegacyDebtLeft(p, exceptId) {" in js
          and "function owedLegDir(id) {" in js
          and "' · you paid back'" in js
          and "To pay back</div>" in js
          and "PART 74: v74.94" in smoke
          and "'74.94': [" in js)
    check("v74.93 (boss: 'lets do that but i wanna see whats owed to me in the hero card' + 'i pick C. also remove the subline' + 'expanded plan due rows use Home Wifi - in x days'): ipf theirs leaves the paid-from account and tmb files into its picked account (fileOwedLeg, m2 entries; legacy receivables paid down first via owedLegacyLeft), the hero owed chip replaces the Liquid / Cards owed / Prepay sub line, the cycle sub-rows say when (cbWhenHTML). Smoke PART 73",
          "function fileOwedLeg(e, p) {" in js
          and "if (e && e.m2) return fileOwedLeg(e, p);" in js
          and "function owedLegacyLeft(p, exceptId) {" in js
          and "var chip = '';" in js
          and "hs.innerHTML = chip + (spLine ?" in js
          and "sub.push('Liquid <b>'" not in js
          and "function cbWhenHTML(n) {" in js
          and ".hero-owed{" in html
          and "PART 73: v74.93" in smoke
          and "'74.93': [" in js)
    check("v74.92 (boss: 'for the same card, the prepay and the bill rows should not appear together right?'): the prepay row filter drops a card whose bill is open with something due (cardBillOpenDue) - the Bill wins until it is paid or past due. Smoke PART 72",
          "function cardBillOpenDue(c) {" in js
          and "return !cardBillOpenDue(c); // v74.92" in js
          and "PART 72: v74.92" in smoke
          and "'74.92': [" in js)
    check("v74.91 (boss: 'for the card due rows, display it immedaitely after the billing date'): a card's Bill row opens on its own billing date (cardDueData.billOpen: lastCut <= today <= the first due day after the cut) and stays until that due date; the global 10-days-before-due gate and the prepay handoff no longer hide it. Smoke PART 71",
          "var billOpen = today >= prevBillDate && today <= stmtDue;" in js
          and "if (!cd || !cd.billOpen) return; // v74.91" in js
          and "PART 71: v74.91" in smoke
          and "'74.91': [" in js)
    check("v74.90 (boss: 'the grace period for the late salary, can i have the option to extend it or end it'): the hero's Salary pending line carries Extend 3 days / End now (Count it 3 more days once the grace ran out); base.salary_grace_cycle {start, days, ended} keyed by the cycle start, so it only changes this cycle; survives a Settings commit; End never shrinks the received window. Smoke PART 70",
          "function cycleGraceOf(b, start) {" in js
          and "function salaryGraceExtend(n) {" in js and "function salaryGraceEnd() {" in js
          and "var hi = isoAdd(w.start, Math.max(2, gC.base, grace));" in js
          and "b.salary_grace_cycle = cloneObj(state.base.salary_grace_cycle)" in js
          and "data-spext" in js and "data-spend" in js and ".hero-sp .sp-act{" in html
          and "PART 70: v74.90" in smoke
          and "'74.90': [" in js)
    check("v74.89 (boss: 'Build A' — the Committed layout mockup): Committed shows one view at a time — a This cycle / Saving for / All plans switch (.cmseg, data-cmv, counts) under a one-line summary card; every view is rendered and the others carry .off; the pick is remembered on this phone (fin.cmView, try/catch); All plans keeps Recurring / One-offs / Done as an underline split; the '＋ New' pill left All plans for a header '＋ Plan' (#hdPlan, Committed only, opens the plan sheet); the kicker reads days left first. Smoke PART 69",
          'id="hdPlan"' not in html and 'id="planAddBtn"' in html  # v75.75 retarget: the header + Plan moved under the summary
          and "function setCmView(v)" in js and "localStorage.getItem('fin.cmView')" in js
          and "q1('[data-cmv]', function () { setCmView(this.getAttribute('data-cmv')); renderPlans(); });" in js
          and ".cmview.off{display:none}" in html and ".cmseg button.on{" in html and ".cmall .pltab.on{" in html
          and "PART 69: v74.89" in smoke
          and "'74.89': [" in js)
    check("v74.87 (boss: 'Make it automatic'): a recurring Saving-for pot tops itself up with no ask — every date up to this cycle's end that is not skipped and not already in potAdds is set aside automatically (capped at the goal), dates come from potDates (planAllDates' count-less window stuck at 3 dates for a never-paid pot), the next-cycle peek skips dates already set aside; Committed shows an Auto line (Skip on a date set aside ahead), the pot sheet's history marks auto rows with skip. Smoke PART 68 (9)",
          "function potDates(p, until) {" in js
          and "potDates(p, cut).forEach(function (d) {" in js
          and "potDates(p, cd.end).forEach(function (d) {" in js
          and "if (it.auto && it.auto.some(function (q) { return q.date === d; })) return;" in js
          and "t: q.ahead ? 'set aside · auto' : 'added · auto'" in js
          and "data-potadd=" not in js.split("function savingData() {")[1].split("function planById(pid)")[0]
          and "PART 68: v74.87" in smoke
          and "'74.87': [" in js)
    check("v72.31 (user: 'add x button in ledger for adjustment, it undoes the record in settings'): an Adjustment row (k='a') carries its own ✕ (data-adj-del = the row's moneyLog index) — it confirms, removes the audit record, and reverses the balance change it filed: the account's Settings value moves by the NEGATIVE of the row's signed diff through the base save with Adjustment-filing SUPPRESSED (deleting an audit record must not file a new one); the account gone from Settings → the row is simply deleted; the toast Undo restores row + value",
          "function findAdjAccount(name)" in js
          and "function askDeleteAdjustment(idx)" in js
          and "function deleteAdjustment(idx)" in js
          and "data-adj-del" in js
          and "var adjDel = isAdj ? " in js
          and "saveBase(state.base, { skipAdjustment: true })" in js
          and "if (!(opts && opts.skipAdjustment))" in js)
    check("the owed entry form shows only the trimmed labels (v72.27, user scratched the sub-texts out of a screenshot — 'remove the details i scratched'): 'Amount (₱)' without the 'number or quick sum' tail, 'Category' without 'where it lands in the ledger', no 'Filed in the ledger…' hint line, 'Note' without '(optional)'; the quick-sum input itself is unchanged (oent-amt + evalExpr); the v72.28 user edit kept the Account section (ipf/itb/tmb only)",
          '<label>Amount (\\u20b1)</label>' in js
          and '<label>Category</label>' in js
          and '<label>Note</label>' in js
          and '<label>Account</label>' in js
          and "number or quick sum" not in js
          and "how the money moved" not in js
          and '"note oent-acchint"' not in js
          and '<input type="text" class="oent-amt" maxlength="40" autocomplete="off">' in js)
    check("the floating bot owns the bubble (v72.15): pointer drag (>8px = drag, tap still toggles the coach), on release the bot settles to the NEAREST screen EDGE, sliding along it to the finger's spot, clamped into the SAFE area (status bar above, the 88px tab bar below, 16px sides — the v72.11 corner snaps + bubble-geometry math are gone); the open panel anchors to the bot's face (least-clamping side wins, above breaks ties, scale-in origin aimed at the bot) and the bot stays visible as the bubble's handle; the spot persists as fin.fabPos.v2 {edge,u} with a one-time fin.fabPos.v1 migration and re-derives on resize/orientation",
          "var FAB_POS_KEY = 'fin.fabPos.v2'" in js
          and "var FAB_POS_V1 = 'fin.fabPos.v1'" in js
          and "function fabSafe()" in js
          and "function fabEdgePos(edge, u, s)" in js
          and "function fabNearestEdge(cx, cy)" in js
          and "function fabEdgeFromPoint(cx, cy)" in js
          and "function fabPanelCandidates(fab, ov)" in js
          and "function fabPlacePanel()" in js
          and "fabPlacePanel(); // v72.15: anchor the panel to the bot BEFORE the scale-in" in js
          and "ov.style.right = 'auto';" in js
          and "fabPosSave(m);" in js
          and "fab.addEventListener('pointermove'" in js
          and "fabLastDragAt = Date.now(); // a click right after a drag must NOT open the coach" in js
          and "window.addEventListener('orientationchange', fabSettleAny);" in js
          and "touch-action:none" in html
          and "fabSnapPoints" not in js
          and "fabBubbleRect" not in js)
    check("the bot's drag feels smooth (v72.13, re-tuned v72.22): no left/top transition while dragging (fabHold on pointerdown) and only the transform animates — the scale(1.06) 'lift'; v72.22 the bot TRAILS the finger with a small follow-lag (rAF loop + fabLagEase exponential smoothing, ~50ms time constant, reduced-motion = instant 1:1) instead of 1:1 tracking; on release the bot GLEIDES to the edge over .28s ease-out (fabGlide) and the resize/orientation settle glides too",
          "var FAB_GLIDE = 'left .28s cubic-bezier(.2,.8,.25,1), top .28s cubic-bezier(.2,.8,.25,1)," in js
          and "function fabGlide()" in js
          and "function fabHold()" in js
          and "fabHold(); // v72.13: kill the left/top glide" in js
          and "var FAB_LAG_MS = 50" in js
          and "function fabLagStep()" in js
          and "requestAnimationFrame(fabLagStep)" in js
          and "transform:scale(1.06)" in html)
    check("the settle has feel polish (v72.16): the settle's transform runs a slight overshoot bezier (the lift scales down past 1 and catches — a small pop; left/top stay ease-out so the bot never crosses the screen edge), a guarded 8ms haptic tick fires the moment a drag starts, and prefers-reduced-motion falls back to an instant settle (no glide, no overshoot)",
          "transform .2s cubic-bezier(.3,1.4,.5,1)" in js
          and "if (navigator.vibrate) navigator.vibrate(8)" in js
          and "function fabReduceMotion()" in js
          and "matchMedia('(prefers-reduced-motion: reduce)')" in js
          and "fab.style.transition = 'none';" in js)
    check("the bot flicks (v72.17, throw rebuilt in v72.24, bouncy feel removed in v72.26, user: 'remove the bouncy feel of the bubble'): the drag state tracks the last FINGER move sample's velocity; a fresh fast release (speed > 0.4px/ms, last move <80ms ago) launches a WAAPI THROW — fast launch to the 170ms-projection fly point, then a clean ease-out to the edge settle from the 420ms projection, landing EXACTLY there (v72.26: no squash, no stretch, no along-edge overshoot); duration scales with travel. Stale velocity, a slow drop, an open bubble or reduced motion keep the old snap+project+glide path (instant + panel re-anchor while open); grabbing the bot or a resize cancels the flight",
          "var FAB_FLICK_MS = 420, FAB_FLICK_MIN = 0.4, FAB_FLY_MS = 170, FAB_FLICK_STALE_MS = 80" in js
          and "st.vx = (ev.clientX - st.lastX) / dt" in js
          and "if (Date.now() - rel.lastT > FAB_FLICK_STALE_MS) { vx = 0; vy = 0; }" in js
          and "function fabFlickGeo(s, vw, vh, fromL, fromT, vx, vy)" in js
          and "sp > FAB_FLICK_MIN && !open && !fabReduceMotion() && fab.animate" in js
          and "fab.animate(kf, { duration: dur })" in js
          and "fabFlightCancel();" in js
          and "if (sp > FAB_FLICK_MIN) { cx += vx * FAB_FLICK_MS; cy += vy * FAB_FLICK_MS; }" in js
          and "fabFlickGeo: fabFlickGeo" in js
          and "'scale(0.93)'" not in js
          and "g.bounce" not in js)
    check("the drag has a follow-lag (v72.22, user: 'add a delay from finger like the bubble is following the finger'): pointermove only sets the finger TARGET (st.tx/st.ty); an rAF loop moves the bot partway toward it each frame (fabLagEase, ~50ms time constant, reduced-motion snaps instant); the flick velocity is sampled from the finger, and release stops the lag and starts the flick from the finger's clamped target",
          "st.tx = st.left + (ev.clientX - st.x)" in js
          and "st.curL = fabLagEase(st.curL, st.tx, Date.now() - st.lastFrame, fabReduceMotion() ? 0 : FAB_LAG_MS)" in js
          and "function fabLagEase(cur, target, dt, tc)" in js
          and "fabLagStart();" in js and "fabLagStop();" in js
          and "fabLagEase: fabLagEase" in js)
    check("the bot stays in front of the open chat box (v72.18): while the bubble is showing, #coachFab rides above the panel (z 30 > 25) — it is the bubble's handle, and the clamped panel can overlap the bot's spot; the face stays tappable (tap = close)",
          "#coachOv.show ~ #coachFab{z-index:30}" in html)
    _ow_btn = js.find('class="addrow" data-ow-toggle=')
    _ow_note = js.find("(rows || '<p class=\"note\"")
    check("the owed '+ entry' sits at the TOP of the person card (v72.19, user request): the addrow button + its hidden form render right after the card header, BEFORE the entry rows — an opened form expands next to its button and pushes the list down; the empty-card note points 'above' now",
          _ow_btn > -1 and _ow_note > -1 and _ow_btn < _ow_note
          and 'add the first one above.' in js
          and 'add the first one below.' not in js)
    check("the snack toast is smaller (v72.20, user: 'reduce its size'): the pill shrinks — padding 8px 12px, 12.5px type, 88vw/380px cap (was 10px 14px / 13px / 92vw/480px), radius 10",
          "padding:8px 12px" in snack_rule
          and "font-size:12.5px" in snack_rule
          and "max-width:min(88vw,380px)" in snack_rule
          and "border-radius:10px" in snack_rule)
    check("the panel never covers the bot (v72.21, user: 'the bot should not cover the chatbox' — with v72.18 keeping the bot on top as the safety net): fabPanelPick makes the chosen side's gap a hard constraint — a side that can't keep FAB_PANEL_GAP from the bot's face inside the safe bounds is infeasible and skipped (above/below/left/right, above wins ties); only the tiny-screen allowCover fallback may overlap",
          "function fabPanelPick(c, r, b, allowCover)" in js
          and "if (side === 'above' && py + c.H > r.top - FAB_PANEL_GAP) continue;" in js
          and "if (side === 'right' && px < r.right + FAB_PANEL_GAP) continue;" in js
          and "fabPanelPick(c, r, b, false) || fabPanelPick(c, r, b, true)" in js
          and "fabPanelPick: fabPanelPick" in js)
    check("emoji allowed, kept light, in the voice paths only (v72.12): the v72.3 'no emojis' flips to at most one where it fits (chat + note prompts); the setup prompt stays plain; the welcome carries one on its ramen line",
          "at most one emoji and only where it genuinely fits" in chatjs
          and "at most one emoji and only where it genuinely fits" in aijs
          and "no lists, no markdown, no emojis" not in chatjs
          and "no markdown, no emojis, no numbers" not in aijs
          and "no emojis. Ask for 1-2 things" in chatjs
          and "do not judge the ramen 🍜" in chatjs)

    print("\n== local brain is GONE (v50 final) ==")
    for _n, _s in (("app.js", js), ("chat.js", chatjs), ("ai.js", aijs), ("sw.js", sw)):
        check("%s: no model worker / transformers / embeddings" % _n,
              "model-worker" not in _s and "transformers" not in _s
              and "embedding" not in _s and "SmolLM" not in _s
              and "MiniLM" not in _s and "onnxruntime" not in _s
              and "WebGPU" not in _s)
    check("html: no brain UI (toggle, lex list, status chip) left",
          all(x not in html for x in ("aiToggle", "aiNote", "aiLex", "mlNote",
                                      "ai-chip", "chatAI", "aiModel135", "aiModel360")))
    check("no 'worse case' row anywhere",
          "worse case" not in js and "worse case" not in html)
    check("no b_ecap / runConcept leftovers in app or chat code",
          all(x not in js + chatjs for x in ("b_ecap", "runConcept")))

    print()
    if fails:
        print("RESULT: %d FAILURES: %s" % (len(fails), fails))
        raise SystemExit(1)
    print("RESULT: all checks passed")


if __name__ == "__main__":
    main()



