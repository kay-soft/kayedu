# Batch UI: UI1, the overnight run

- Date: 24 to 25 Dec 2026 (Cairo)
- Branch: `ui-overnight` (local commits only; not merged, not pushed)
- Instructions: `docs/UI1-overnight.md`

## Summary

Written at the end of the run.

## Progress

| Row | Part | State | Commit |
|---|---|---|---|
| 0 | Set up: branch, migrations, green baseline | done | (with A1) |
| A1 | The five failing checks | done; two wait for approval | `9a62ea2` |
| A2 | The other forms that can record twice | done | `fix(ui1): one form, one record` |
| B0 | "Before" capture and the measuring script | | |
| B1 to B10 | Batches, pass 1 | | |
| C | Security and functions | | |
| D | The real logo | | |
| P2 | Pass 2 | | |
| P3 | Pass 3 | | |
| END | Final checks, gallery, docs | | |

## Set up

- OF-FIX1 was already committed on `dev` (`276a5ed`), so nothing was staged. The tree was clean.
- `20261224210000_offline_mutation_sales` applied to staging, then dev. No other migration was pending.
- Baseline before any change: `tsc`, `eslint`, `prisma validate`, `check:rtl`, `check:public` and `npm run build` pass. `check:design` fails on the two points A1 names.

## Decisions

- **D-UI1-1 to D-UI1-4**: given, in `docs/UI1-overnight.md` B5.
- **D-UI1-5** (SEC-44). A teacher whose membership the branch ended, or whom it blocked, can no longer **decline** an old offer (`offerClosed`), as they already could not accept one. They can still withdraw their own request (Y10).
- **D-UI1-6** (A2). Pay teacher on a workbook, a workbook's stock and Add expense follow the same rule as a sale (D-OF-FIX1). The message for a reused number in the workbook windows is now neutral ("This form was already recorded with other details"), because it serves three forms.

## Needs your approval (OLD -> NEW)

Two protected assertions are out of date since AA14. The code behind each was read and is right, so neither was edited, and both still fail.

1. **`check:security` SEC-25**, two lines.
   - OLD: `/status: "PENDING"/.test(action)`. NEW: `/status: \{ in: \["PENDING", "AWAITING_TEACHER"\] \}/.test(action)`. The rule became stricter: a request waiting for the teacher also counts as their one open request.
   - OLD: `changeRequestLists.length === 3` and three calls ending in `oldestFirst)`. NEW: `changeRequestLists.length === 4`, every call ending in `newest ? newestFirst : oldestFirst)` or `oldestFirst)`, and `/const newestFirst = \{ \.\.\.page, order: "desc"/`. AA14 added the "Waiting for the teacher" list and a sort. All four lists take at most one page.
2. **`check:permissions`** "Every teacher nav item shows on exactly its page's permission" (`/teacher/approvals`).
   - OLD: a page's permission must equal its menu item's. NEW: the same, except `/teacher/approvals`, where the check asserts that the page opens for any teacher, shows only their own requests (`OwnPendingRequests`) without `reservation.manage.own`, and calls `requirePermission(granting[0], "reservation.manage.own")` before it reads any student's request. D-AA14 (U4) opened the page on purpose.

## Assertions changed

- `check:design`, "The radio detector finds a raw named radio, arrow functions in its props included". The detector's own pattern was wrong. OLD: `/<input\b(?:[^>]|=>)*>/g` stopped at the `>` of an arrow function, so it could miss a raw radio. NEW: `/<input\b(?:=>|[^>])*>/g`. It found no new raw radio in the app.

## A1: the five failing checks

- **SEC-44: a small real gap, fixed.** Accept and decline resolved the signed-in user in a shared helper the check could not see. Each action now does it itself. Reading them showed that Decline did not check the teacher's standing at the branch (D-UI1-5). A new case in `check:approvals` covers it.
- **SEC-25: the check is out of date.** See "Needs your approval".
- **`check:permissions`: the check is out of date.** See "Needs your approval".
- **`check:design`**: the detector is fixed, and `settings/hours` is in `docs/06`. All pass.
- **Also fixed:** `check:approvals` crashed in about half of its runs. Its AA14 setup linked two rooms in random order, and the database wants them sorted.

## A2: one form, one record

- **The fault was real.** On the unfixed code, a form sent twice recorded two payments, two expenses or two stock movements. Sent five times at the same moment, it recorded five.
- **After the fix:** one record and one audit row each time, and every answer is that record. `check:workbooks` 181 pass, `check:analytics` 75 pass, `check:workspaces` 550 pass, on a throwaway local Postgres.
- **Found on the way, fixed:** Add expense emptied itself only when the list below grew. With a filter that hides the new expense, the form stayed full after saving, so pressing Add again recorded it again.
- **Migration:** `20261225000000_ui1_mutation_kinds` (three enum values), applied to staging, then dev. A read-only diff afterwards is empty on both.

## Findings not fixed

None yet.

## Manual checks

Written at the end of the run.
