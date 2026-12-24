# Batch OF — the offline desk

- Date: 24 Dec 2026
- Branch: dev

The OF-batch lets the reception desk keep working for a limited time without internet. The findings, the design, the plan and the open decisions are in `docs/10-offline-discovery.md`. Every prompt reads that file first, appends its own section at the end of this log using the template below, and updates its row in "Summary". Decisions are recorded as D-OF<n>-<k>, here and in `docs/00-master-product-spec.md` §5.1.

**OF1 does not start before decisions 0, 1, 3, 4 and 13 of `docs/10-offline-discovery.md` §11 are answered.**

## Summary

| Prompt | Goal | What changed (one line) | Migration | Assertions changed | Status |
|---|---|---|---|---|---|
| OF0 | Discovery and plan | Docs only: `docs/10-offline-discovery.md` | none | None | done |
| OF1 | The kept page, the heartbeat, the window setting, the cache reset | | | | |
| OF2 | The snapshot, read only | | | | |
| OF3 | Check-in and attendance offline | | | | |
| OF4 | Payments, discounts and sales offline | | | | |
| OF5 | Needs attention for managers, closed sessions | | | | |
| OF6 | Hardening and the pilot | | | | |

## Decisions register

None yet. The 14 questions (0 to 13) are in `docs/10-offline-discovery.md` §11.

## Needs your approval

None yet.

## Log template (append one section per prompt)

```
## <ID> — <title>
- Status: done | stopped (why)
- Testing items: <numbers from the list>
- Items: T.. (done / partly / not done, why)
- What changed: <3-8 bullets, in terms a user would see>
- Decisions taken (D-<ID>): <numbered — every choice the prompt left to the agent>
- Migration: <folder name> — applied to staging and dev | none
- Seed: <what was added or changed> | none
- Checks run: <command -> result>. Not run: <list and why>
- Assertions changed: <file: old -> new, and why> | none
- Docs changed: <list>
- Manual checks: <numbered, EN + AR, 375px + 1280px>
- For review: <anything to look at before the final run>
```

---

## OF0 — Offline desk discovery and plan
- Status: done. Docs only.
- Testing items: none.
- Items: none.
- What changed: nothing a user would see. No app code, package, migration or database write.
- Decisions taken: none. Everything in `docs/10-offline-discovery.md` §11 is a recommendation until answered.
- Migration: none.
- Seed: none.
- Checks run: none needed (docs only). Staging was read for sizing, every statement in a read-only transaction.
- Assertions changed: none.
- Docs changed: `docs/10-offline-discovery.md` (new), this log (new), and a pointer in `docs/00` OD-7, `docs/02` §15 and `docs/03` M21.
- Manual checks: none.
- For review:
  1. **A fault that exists today, online:** a lost answer followed by Retry can sell a ticked workbook twice (`docs/10` §5.7). Found by reading, not reproduced. OF4 fixes it; if the batch is postponed, fix it on its own.
  2. **M21's planned check "no client bundle imports `lib/money.ts`" is already untrue** (nine browser files import it, two preview a cut). `docs/10` §9 proposes a check that can pass and still protects the rule.
  3. **The expected "print receipt offline" does not hold:** KayEdu has no receipt for a single payment (`docs/10` §1.3).
  4. Batch AA14 was in progress in the same working tree. OF2 needs its `lib/search.ts`.
