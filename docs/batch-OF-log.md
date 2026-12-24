# Batch OF — the offline desk

- Date: 24 Dec 2026
- Branch: dev

The OF-batch lets the reception desk keep working for a limited time without internet. The findings, the design, the plan and the open decisions are in `docs/10-offline-discovery.md`. Every prompt reads that file first, appends its own section at the end of this log using the template below, and updates its row in "Summary". Decisions are recorded as D-OF<n>-<k>, here and in `docs/00-master-product-spec.md` §5.1.

**Postponed (24 Dec 2026): the offline desk waits until the founders discuss it.** OF1 to OF6 do not start before that.

**OF1 does not start before decisions 0, 1, 3, 4 and 13 of `docs/10-offline-discovery.md` §11 are answered.**

## Summary

| Prompt | Goal | What changed (one line) | Migration | Assertions changed | Status |
|---|---|---|---|---|---|
| OF0 | Discovery and plan | Docs only: `docs/10-offline-discovery.md` | none | None | done |
| OF-FIX1 | The double workbook sale after Retry (`docs/10` §5.7) | One opened form is one sale: a number made in the browser, stored with the sale | `20261224210000_offline_mutation_sales` | None | done |
| OF1 | The kept page, the heartbeat, the window setting, the cache reset | | | | |
| OF2 | The snapshot, read only | | | | |
| OF3 | Check-in and attendance offline | | | | |
| OF4 | Payments, discounts and sales offline | | | | |
| OF5 | Needs attention for managers, closed sessions | | | | |
| OF6 | Hardening and the pilot | | | | |

## Decisions register

- **D-OF-FIX1-1…5** (one form, one sale): `docs/00-master-product-spec.md` §5.1 "OF-FIX1".

The 14 questions (0 to 13) are in `docs/10-offline-discovery.md` §11.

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

---

## OF-FIX1 — One form, one sale
- Status: done.
- Testing items: none.
- Items: the fault of `docs/10` §5.7, done.
- What changed:
  - Retry after a lost answer no longer sells the workbook again. Staff get the answer the first request earned, also when that sale took the last copy or the session was ended since.
  - Covered: check-in at the desk and in a session, enrol and check in, the roster's Record payment, Sell (desk, a workbook's page, a session), and a workspace's Sell and Record payment, by the teacher or an assistant.
  - Opening the form again and selling again is a real second sale, as before.
  - Two new messages (EN + AR): "This form already …, so nothing was recorded this time", when the form was changed after its first copy had been recorded; and "This page is out of date. Reload it", for a page opened before this version.
  - The desk's check-in form now starts fresh for each student. It had no `key`, so two students opened one after the other shared one form.
- Decisions taken (D-OF-FIX1): 1–5, `docs/00-master-product-spec.md` §5.1.
- Migration: `20261224210000_offline_mutation_sales` — **not applied to dev or staging yet**. Apply it before running this code: every sale writes to its table.
- Seed: none.
- Checks run, on a throwaway local database (never dev or staging):
  - The fault first: `check:workbooks` §15 on the unfixed code -> 4 fail. The same check-in twice sold 2, four at the same moment sold 4; the Sell dialog twice sold 2, six at the same moment sold 6 more. One payment each time.
  - After the fix: `check:workbooks` -> all pass, 23 of them in the new §15.
  - `check:reception`, `enrollment`, `workspaces`, `payments`, `isolation`, `rls`, `assistants`, `settlements`, `session-lifecycle`, `performance`, `rtl`, `people`, `gate-fixtures`, `public`, `audit-retention`, `account` -> all pass.
  - `check:permissions` (1 fail), `check:security` (2) and `check:design` (2) -> the same five fail on the unmodified commit `64ddff4`; see "For review".
  - `npx tsc --noEmit`, `npx eslint .`, `npx prisma validate`, `npm run build` -> pass. A read-only `migrate diff` after the migration -> empty.
  - Not run: `npm run e2e`, and any gate on staging.
- Assertions changed: none. `check:workbooks` gained section 15.
- Docs changed: `docs/00` §5.1, `docs/01` (the entity, relations, constraints), `docs/02` §2, §7 and §15, `docs/03` M21, `docs/05` entry 82 (new), `docs/10` (§5.2, §5.7, the plan, "Not checked"), this log.
- Manual checks (EN + AR, 375px + 1280px):
  1. Desk: choose a student, tick a workbook, check in. One sale, copies down by one.
  2. The lost answer: in the browser's developer tools set the network to a slow profile, press Check in, and switch to Offline once the request has been sent. Go back online and press Retry. The normal success message appears, and the workbook's sales show one.
  3. Sell the same workbook to the same student twice, opening the dialog each time. Two sales.
  4. Desk: check in one student, then search another. The second form starts empty.
- For review:
  1. **Five assertions already failed before this change**, on the AA14 commit: `check:permissions` "Every teacher nav item shows on exactly its page's permission" (`/teacher/approvals`), `check:security` SEC-44 and SEC-25, `check:design` "The radio detector…" and "docs/06-design-pass-survey.md covers every page" (`settings/hours`). AA14 was committed with its gates not run. They were not looked into here.
  2. The same weakness is still there on Add expense, Pay teacher on a workbook and a workbook's stock (`docs/05` entry 82). Pay teacher comes first: that payment has no void. **Fixed in UI1 (25 Dec 2026).**
  3. If the answer is lost and staff close the form instead of pressing Retry, the next form is a new sale. Nothing on the screen warns them.
