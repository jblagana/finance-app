/* Fin.AI: minimize the export locally before it ever reaches a network. */
(function (root) {
  'use strict';
  var CATEGORIES = ['food', 'lifestyle', 'transpo', 'essentials', 'fam', 'school'];
  var DAY = 86400000;
  function iso(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function dateMS(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
    var ms = Date.parse(s + 'T00:00:00Z');
    return Number.isFinite(ms) && iso(ms) === s ? ms : NaN;
  }
  function endpoint(value) {
    try {
      // Require an explicitly provisioned HTTPS relay, not a coach URL with query secrets.
      var u = new URL(String(value || '').trim());
      if (u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && u.pathname === '/summary') return u.href;
    } catch (_) {}
    return '';
  }
  function tokenOK(value) { return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value); }
  function build(txns, owed, today) {
    var now = dateMS(today);
    if (!Number.isFinite(now)) throw new Error('Invalid summary date');
    var start = now - ((new Date(now).getUTCDay() + 6) % 7 + 21) * DAY;
    var weeks = Array.from({length:4}, function (_, i) { return [iso(start + i * 7 * DAY), 0, 0, 0, 0, 0, 0, 0]; });
    (txns || []).forEach(function (t) {
      if (!t || (t.kind !== 'card_charge' && t.kind !== 'cash_out') || t.xfer) return;
      var cat = String(t.category || '').trim().toLowerCase();
      if (cat === 'move') return;
      var link = owed && Object.hasOwn(owed, t.id) ? owed[t.id] : null;
      if (link && (!link.mine || link.dir === 'itb' || link.dir === 'tmb')) return;
      // Old backups sometimes lack the related Owed entry.
      if (/(?:^| · )Owed · .+ · (?:theirs|paid back|you paid back|paid for you)$/i.test(String(t.note || ''))) return;
      var ms = dateMS(t.date), cents = Math.round(Number(t.amount) * 100);
      if (!(ms >= start && ms <= now) || !Number.isSafeInteger(cents) || cents <= 0) return;
      var ci = CATEGORIES.indexOf(cat), week = weeks[Math.floor((ms - start) / (7 * DAY))];
      week[ci < 0 ? 7 : ci + 1] += cents;
    });
    return {version:1, weeks:weeks};
  }
  var api = { build:build, endpoint:endpoint, tokenOK:tokenOK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FinSpendingSummary = api;
})(globalThis);
