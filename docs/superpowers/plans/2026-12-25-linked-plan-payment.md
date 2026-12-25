# Linked plan payment adjustment

Goal: approved mockup; reduce a recurring due when a real linked payment is below its unpaid remainder. No default or UI action changes plans until Save.

- Test the pure preview and override logic on synthetic recurring plan(s): default partial, this date only, future rule, prior payments, existing move, existing recurring rule, missing/dead link, one-off/pot excluded.
- Make one-time amount separate from a recurring rule when the date already starts a rule; reuse date-keyed overrides. Preserve explicit future exceptions and dates.
- Test addTxn and linked sheet behaviour; save payment + plan + financial metadata as one IDB transaction, Undo reverses the single payment and edited rule (without clobbering another plan edit).
- Add compact linked row, explicit Link/Unlink, visible choice on mismatch, partial selected; reset scope when amount/link changes; keep keypad readable and options scrollable; preserve original colors.
- Run synthetic smoke, structural gate and actual release script, publish to main, verify live shell and bytes. No live data edit.
