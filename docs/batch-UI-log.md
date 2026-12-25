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
| B0 | "Before" capture and the measuring script | done | (in `tmp/ui1`, not in git) |
| B1 | Shared parts | pass 1 done | `80d93ca` |
| B2 to B6 | Desk, sessions, people, money, settings | pass 1 done | `7cf6ff3`, `ccf91b0` |
| B7 | Teacher, workspaces, assistant | pass 1 done | `ad3d31e` |
| B8, B10 | Student, parent, Explore, signed out | pass 1 done | `e268581` |
| B9 | Platform admin | pass 1 done | `fb3d506` |
| B | Wording, pop-ups, odd states | pass 1 done | `84e4336`, `d383b76`, `1d1d9e7` |
| C | Security and functions | done; report in `docs/12` | `7e0c7d9`, `def6a94`, and this one |
| D | The real logo | done; the placeholders are back | `feat(ui1): the real logo in one command` |
| P2 | Pass 2: every page again, from a fresh production build | done; every H and M fixed | `feat(ui1): pass 2` |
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

- **D-UI1-7** (wording). "Center" is the one English spelling, everywhere.
- **D-UI1-8** (Arabic wording). A class is مجموعة, a term فصل دراسي, a teacher مدرّس, a one-time session حصة لمرة واحدة, a room قاعة, filters عوامل التصفية. The student's and the parent's menus say Schedule and Classes.
- **D-UI1-9** (security). Staff can link a person to an account by hand only when that person has no record anywhere else. A student at two branches, even of one center, can no longer be linked by hand. They sign up with the phone or email on their record. Unlink already had this limit.
- **D-UI1-10** (security). An Excel import may unpack to at most 40 MB.
- **D-UI1-11** (the logo). One command installs the real logo from `brand-source/`. The height is fixed for each place, the width follows the artwork up to a widest width, and without a dark version the logo sits on a white plate. `sharp` is **not** named in `package.json`: naming it a development dependency marks its Linux files "development only" in the lockfile, and a production install would then leave them out. Next.js already brings it.

## Needs your approval (OLD -> NEW)

### A. Two security decisions (docs/12, items 1 and 2)

1. **A contact on a branch's own record.** OLD (D-Z13): a sign-up becomes the person whose phone or email is on **any** branch's record. NEW: only when all of that person's records are at that one center; otherwise only the person's own `User.phone` or `User.email` counts. Without this, a branch can take over a person another center registered.
2. **The phone link in production.** OLD: a sign-up is linked by an unchecked phone everywhere. NEW: a switch, off in production until M20 sends codes, like `PARENT_PHONE_AUTOLINK`.

### B. Assertions

Two protected assertions are out of date since AA14. The code behind each was read and is right, so neither was edited, and both still fail.

1. **`check:security` SEC-25**, two lines.
   - OLD: `/status: "PENDING"/.test(action)`. NEW: `/status: \{ in: \["PENDING", "AWAITING_TEACHER"\] \}/.test(action)`. The rule became stricter: a request waiting for the teacher also counts as their one open request.
   - OLD: `changeRequestLists.length === 3` and three calls ending in `oldestFirst)`. NEW: `changeRequestLists.length === 4`, every call ending in `newest ? newestFirst : oldestFirst)` or `oldestFirst)`, and `/const newestFirst = \{ \.\.\.page, order: "desc"/`. AA14 added the "Waiting for the teacher" list and a sort. All four lists take at most one page.
2. **`check:permissions`** "Every teacher nav item shows on exactly its page's permission" (`/teacher/approvals`).
   - OLD: a page's permission must equal its menu item's. NEW: the same, except `/teacher/approvals`, where the check asserts that the page opens for any teacher, shows only their own requests (`OwnPendingRequests`) without `reservation.manage.own`, and calls `requirePermission(granting[0], "reservation.manage.own")` before it reads any student's request. D-AA14 (U4) opened the page on purpose.

## Assertions changed

- `check:design`, "The radio detector finds a raw named radio, arrow functions in its props included". The detector's own pattern was wrong. OLD: `/<input\b(?:[^>]|=>)*>/g` stopped at the `>` of an arrow function, so it could miss a raw radio. NEW: `/<input\b(?:=>|[^>])*>/g`. It found no new raw radio in the app.

- `check:design`, brand files (Part D). OLD: three SVG files with fixed names exist. NEW: the files named in `lib/brand-assets.ts` exist with the proportions written there, SVG or PNG, and `public/brand` holds nothing else.
- `check:design`, the header's label. OLD: `<KayEduLogo size="sm" />` exactly. NEW: the same with an optional `className` (its widest width on a phone).
- New in `check:design`: the logo's height, width and plate; `brand-source/`; the progress line; four forms that answer in the page's language.
- New in `check:security`: linking by hand is refused for a person with another record (inside SEC-01), and `UI1-XLSX`.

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

## Test records on staging

Made through the app's own screens, never money: opening hours for Downtown and a special day "UI1 test day" (both removed), and one class request "UI1 request" (declined; the row and its notices stay).

## Findings not fixed

- **Security:** docs/12, items 1 to 5.
- **Taste, left alone:** the teacher's exam page is titled only "Exam"; the student's code stands alone at the end of the teacher's student header; the red "Revoke" on an invitation is strong; "End its classes" wraps to a second line in the terms table; the third button on a session card stands alone; the admin's time picker touches the sidebar at 1366.
- **Weight:** every page carries all the texts of its language, about 400 KB before compression.

## Manual checks

Written at the end of the run.
