# Fin.AI (iPhone)

A **local-first**, installable web app for your personal finances (iPhone Home
Screen, full-screen). All numbers (accounts, salary, debts, budgets, one-offs,
sinking funds) and all math live **on the phone** (IndexedDB) — no backend. The
GitHub repo holds app code only, **never balances or transactions**.

There is **no on-device model**. The coach is a deterministic **rule engine**
that runs fully offline, plus an **optional online LLM** for open questions.
Either way the coach only *drafts*: every money change is a card you confirm,
with one-tap undo — the rule engine stays the only writer.

## Recover missing Owed entries

In v75.68, open **Settings → Recover missing Owed entries** and choose a Fin.AI JSON backup. Review the missing count for each person before confirming. Existing Owed entries are preserved.

## Boot
A short **loading screen** greets you at launch — Coach Fin's face (his
eyes dart around while you wait) with a cycling status line ("waking up…")
and an indeterminate bar while your numbers load from IndexedDB; it fades
out once the first screen renders — and for at least 3 seconds (a warm boot
finishes in ~100 ms, so the coach gets 3 s to say hi before the fade; the
eye-darting stops when the fade lands and under reduced-motion; a 4-second
safety timer guarantees it can never trap you).

The darting eyes also live on every in-app Coach Fin face (coach note,
chat header, the floating button): the `animateTransform` sits **inside**
the `#botFace` symbol, so SMIL is cloned into each `<use>` shadow tree and
all instances animate on the same 3.4 s cadence. SMIL can't honor
`prefers-reduced-motion` natively, so `init()` strips the node from the
symbol when the media query matches (the shadow trees live-sync with their
source, so all instances go still).

## Tabs
- **Home** — time-of-day greeting with your name ("Good morning, Jan!" —
  "Hooman" until you set one) + date, free/unallocated cash with a 6-month
  projection sparkline (dated x-axis, liquidity-floor line), a short AI
  **Coach's note** (read-only; cached until your numbers change; hidden when
  the online coach is unavailable or you have no numbers yet — ↻ re-asks),
  the coach's attention card, and insights (category donut, budget pace).
- **Money** — live summary (liquid cash, free, cards owed, prepay), the month's
  Obligations and Sinking funds, the 6-month projection, and upcoming plans.
- **Ledger** — add expense (Amount — plain number or a quick sum like
  300-125+10 with a live = total; Category — the options are the monthly
  budgets from Your numbers, Unsorted by default; no budgets yet → Unsorted
  only — then Paid with beside Date — Cash by default, plus the card/debit
  accounts from Your numbers as bare names — plus a note) and the full
  transaction list with a category filter (All / Unsorted / per category).
  Entries overlay the base numbers live; deletes confirm first, and the last
  add/delete is undoable from the toast.
- **Owed** — people and entries with a live = total; amounts take plain
  numbers or quick sums. "I paid for them" and "They paid for me" take the
  split — **Total** (the total for both), **Mine** and **Theirs**: yours
  lands in the ledger as your spend (on the picked account, Cash the
  default), the owed entry keeps the part that is owed (theirs when you
  paid, yours when they did); one part alone is the entry, as before, and the
   missing part of a Total+part pair is worked out (yours = total − theirs).
  Each person's card exports a **statement of account (PDF)** — one SOA per
  person: every entry in date order with the running balance, and the
  closing direction (who owes what).

## Coach (floating bot)
Plain language: status, debts, one-offs, sinking funds, cash in any month,
add/list/remove plans, urgent-expense advice.

- **Rules-first (v68, default)** — the local rule engine answers every
  command and story it owns, offline and instantly. Only an open question the
  rules don't own goes to the online coach — and only while "let the coach
  answer questions the rules don't own" is on (Settings → Coach (online),
  default ON); off, or the coach unavailable, gives a "needs the online
  coach" card. When the coach handles a money change it drafts it as a draft
  card — you confirm by tapping the card's Confirm button; a reply to an open
  draft **corrects that draft** instead of stacking a new one.
- **Extensible table (v56)** — the numbers table grows with you: ask the coach
  to record any other fact about an account or budget (a card's credit limit,
  APR, due day, penalty, anything) and it proposes a **detail** change — same
  confirm/undo cards, nothing written until you confirm. Details show as chips
  under the row in Settings → Your numbers (tap to remove), ride along in
  exports/imports, and land in the coach's context — so "util rate for my
  maribank cc" is answered from stored data (balance ÷ recorded limit).

- **Rule engine (always, offline — the only writer)** — deterministic, no
  made-up numbers, and the automatic fallback whenever the coach is off,
  offline or down. **Story mode** parses casual updates ("my salary in
  october is 25k, water went up to 1800") locally into a draft of validated
  changes: drop a line, confirm or discard, undo in one tap. Name matching
  gets a semantic second chance scored locally against your stored names
  ("the gym one" → *Gym membership*); when a detail is missing the coach asks,
  so a bare follow-up ("24k") completes the draft.
- **First-time setup** — with no numbers yet, the coach walks you through them
  step by step (debit → cards → salary → debts → budgets → goals → one-offs)
  using the same confirm/undo cards; also startable from the Home empty-state
  ("Set up with the coach"). A green/grey **availability LED** in the chat
  header shows when the online coach is reachable.

## Online coach (optional)
In **Settings → Coach → Advanced**, select Groq, an OpenAI-compatible
HTTPS base URL and model, or a Cloudflare Worker. Test sends sample text.
Save explicitly activates the selection. Direct keys remain in page memory
until reload. Older direct keys are ignored and erased on direct save or
Remove connections. A saved Worker URL (including any token) remains in
local storage for Owed. Removing connections also removes this override.

Enable Online coach and Allow financial context for online answers. Recent
chat, drafts and a summary of balances, bills and other financial details
can reach the chosen provider. Home notes can run automatically. Local
rules continue offline. Usage and daily limit tracks browser-local Manila
days with a $0.05 target and $0.10 initial limit. It reserves prompt bytes
plus overhead and maximum output before requests, then uses provider token
counts or estimates. All costs use Groq Qwen reference rates and cannot
enforce a provider bill across devices. Older Workers return only text.
Deploy worker/ separately for reported counts.

A 30-second cooldown helps ensure a slow remote
never hangs the chat. Change requests come back as a strict-JSON draft,
validated against the same shapes the rule engine uses and confirmed like a
story draft — the coach never writes directly. Parsing and every money action
stay deterministic and on-device. (v55 raised the reply cap to 512 tokens so
a clarification + confirmed proposal fits; v56 raised the Worker's prompt cap
to 8000 chars so the snapshot can carry per-row balances + custom details —
the Worker enforces its own hard caps, so after changing `worker/` re-deploy
it: `npx wrangler deploy`.)

## Notes
- **Free / unallocated** = liquid cash − this month's committed outflows.
- **Quick sums** — amount inputs (Add sheet, Owed entries, plans) accept
  expressions like 300-125+10 with a live = total (where shown); they keep
  the phone's full keyboard (no numeric-only inputmode) so operators can
  actually be typed.
- The 6-month window derives from your **as of** date (first month = as-of
  month), not hardcoded; prepay day (default 14th) and budgets are editable in
  Settings.
- **Backup** (Settings → Backup): Export JSON (everything) / Export CSV (ledger
  only) / Import JSON to restore.
- Both footers show the shell version + when this build went live. Releases
  bump the SW cache (`finances-pwa-v76.04`) and the `SHELL_RELEASE` stamp in
  `app.js` together — the "New version ready" toast offers a one-tap reload.
  If the app ever looks stale: open the Pages URL once in Safari, then
  relaunch the home-screen icon.
