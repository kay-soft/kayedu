# Batch UI: UI1, the overnight run

- Date: 24 to 25 Dec 2026 (Cairo)
- Branch: `ui-overnight` (local commits only; not merged, not pushed)
- Instructions: `docs/UI1-overnight.md`

## Summary

Nothing was pushed or merged. No money was recorded on staging. The before and after gallery is `tmp/ui1/index.html`.

**Security, first.** Two serious problems are **open** and need the founders' decision before real centers join (`docs/12`):

1. **A branch can take over a person that another center registered.** Staff add the person by email, change the phone on their own record, and sign up with it. The new login gets the other center's records too. It was shown to work on a local copy.
2. **A sign-up's phone is not checked until M20.** Whoever knows the phone on the record of a student or teacher with no login becomes that person. The parent link has a switch that is off in production. This one has none.

Fixed tonight: staff could give another center's person a login by hand; a small Excel file could stop the server; a teacher who had left could still decline an offer. No role opened another branch's records, and no exam answer leaked, in about 1,650 direct requests.

**What a user will notice**

- **Everywhere:** large screens are filled with more columns, not gaps. A list becomes cards when its own space is narrow, and names are not cut in lists. A card's buttons sit two across on a phone. A tapped link shows a progress line. An empty required field says so. Arabic uses one word for a class, a term and a room.
- **Desk:** the search starts higher on a phone, and the student's own class comes first.
- **Money:** Pay teacher on a workbook, workbook stock and Add expense can no longer record the same form twice.
- **Teachers and assistants:** request forms ask for the branch first and keep Send in reach. Earnings with one branch shows its figures once.
- **Students and parents:** exams fit a phone on its side. The rating stars no longer look chosen before the student chooses.
- **Settings and admin:** cards end together, and dangerous buttons in lists are quiet.
- **The logo:** put the files in `brand-source/` and run `npm run brand:import` (`docs/11`). The placeholders are in place now.

**Found and not fixed:** the two problems above and three small ones in `docs/12`; the packages `npm audit` names (each needs a major version); the points of taste under "Findings not fixed".

**Needs your approval:** two security changes, and two out-of-date checks. `check:security` (SEC-25) and `check:permissions` (`/teacher/approvals`) **still fail**, each on one point, until you approve the new text below.

**What was looked at**

- **By eye:** every page in English at 360, 375, 683, 768, 1024, 1280, 1366 and 1920, in Arabic at 375, 768, 1366 and 1920, and in dark at 375 and 1366. The wide and small sizes were read on contact sheets, and zoomed where something looked wrong. One page of each layout kind at 812x375, 960, 2560 and 3840. The pop-ups of every role, and the phone menus.
- **By the measuring script only:** 430, 1440 and 1536 for every page; 812x375, 960, 2560 and 3840 for the other pages; the other Arabic and dark sizes. In pass 3, the print pages too.
- **Not at all in a browser:** `/account-pending`, `/account-suspended` and a parent's page of one exam. Staging has no such account or exam. No real phone, Safari or printer was used.
- **Not run:** the e2e suite, `check:all` and `gates:users`, as agreed. e2e steps that look for changed words or layouts may need new locators.

**Final checks:** on the final code, `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:design`, `check:rtl` and `check:public` all pass.

**Commits**

- `9a62ea2` fix(ui1): close the checks that fail since AA14
- `36b1de4` fix(ui1): one form, one record on Pay teacher, workbook stock and Add expense
- `80d93ca` feat(ui1): shared layout: wide screens, lists that follow their own width, short screens
- `7cf6ff3` fix(ui1): desk, sessions, people, money and settings pages at every size
- `ad3d31e` fix(ui1): teacher and workspace pages at every size
- `e268581` fix(ui1): student, parent, Explore and signed-out pages at every size
- `fb3d506` fix(ui1): platform admin pages at every size
- `84e4336` fix(ui1): one word for a class and a teacher in Arabic, and texts that fit their reader
- `ccf91b0` fix(ui1): the request forms, the branch's answer and opening hours
- `d383b76` fix(ui1): pop-ups for every role, on phones, short screens, Arabic and dark
- `1d1d9e7` fix(ui1): the desk's check-in form, long branch names and the role switcher
- `7e0c7d9` fix(ui1): staff can't hand another branch's person a login, and safer Excel imports
- `409587c` feat(ui1): the real logo in one command, at any shape
- `def6a94` feat(ui1): a tapped link always answers, and an empty field says it is required
- `466d63a` docs(ui1): the security and function report, and forms that answer in the page's language
- `3caf30e` docs(ui1): decisions, the build entry, and the offline desk postponed
- `c78d347` feat(ui1): pass 2: buttons side by side on a phone, and figures said once
- `3ab0e51` fix(ui1): pass 3: nothing crushed between a phone and a laptop
- and the commit that holds this log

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
| P3 | Pass 3: what pass 2 changed, and every page at the sizes seen least | done; the last full look found no H and no M | `fix(ui1): pass 3` |
| END | Final checks, gallery, docs | done | `docs(ui1): the log` |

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

## Pass 3

Pass 3 looked at the sizes seen least and found what the first two had missed, mostly between 640 and 1024px:

- Announcements at 683: the text broke to one letter on a line. The measuring script had skipped boxes with no width. It now has a rule for them, and every page was measured again.
- Billing and workbook sales at 683, and the teacher's Branches at 1024: buttons crushed or covered what was beside them.
- "No ratings yet" ran to the edge of its card in Arabic.
- Staff emails and the catalog's details were squeezed in the Settings tables.
- One fix of this pass made large gaps in the opening hours at 1024. The next look caught it, and it is gone.

The last look, at the final build, found no H and no M.

## Test records on staging

Made through the app's own screens, never money: opening hours for Downtown and a special day "UI1 test day" (both removed), and one class request "UI1 request" (declined; the row and its notices stay).

## Findings not fixed

- **Security:** docs/12, items 1 to 5.
- **Taste, left alone:** the teacher's exam page is titled only "Exam"; the student's code stands alone at the end of the teacher's student header; the red "Revoke" on an invitation is strong; "End its classes" wraps to a second line in the terms table; the third button on a session card stands alone; the admin's time picker touches the sidebar at 1366.
- **Weight:** every page carries all the texts of its language, about 400 KB before compression.

## Manual checks

The first ten on `ui-overnight` with staging, each in English and then in Arabic. Look at 13 on a branch you may change.

1. **Dashboard on your monitor**, full screen, then in half the screen, then zoomed out to 50%. Expected: more or fewer columns, no big empty side, no sideways scroll.
2. **Reception desk on a phone.** Search a student. Expected: their own class is the first choice, and the check-in button is in reach.
3. **Students list** at full width, then in half the window. Expected: a table, then two columns of cards. No name ends with "…".
4. **A session's page** with a long roster, on a laptop. Expected: the receipt, the note and the facts end close together.
5. **Workbook, Pay teacher.** Turn the network off, press the button, turn it on, press again. Expected: one payment in the list. Do this on a test branch.
6. **Add expense** with a filter that hides the new one. Expected: the form empties after saving.
7. **Settings, Opening hours.** Set all days, change one, copy it to other days, add a special day. Expected: it saves, and a teacher's request outside the hours is refused.
8. **A teacher's request that you change and send back.** Expected: the teacher sees "You asked" beside "The branch offers", and can accept or decline.
9. **Any window on a phone held sideways.** Expected: the body scrolls and its buttons stay in view.
10. **Dark mode** on the dashboard, a session and Settings. Expected: all text is easy to read, and prints are still white.
11. **Print** a session receipt, a teacher slip, a student paper and an ID card on A4. Expected: one page each, nothing cut.
12. **A student's exam on a phone**, upright and sideways. Expected: the countdown and Next are always in view.
13. **Rating pop-up as a student.** Expected: no star looks chosen until you choose one.
14. **Link to an account** for a student who is at two branches. Expected: it is refused, with a clear message.
15. **The logo:** put your files in `brand-source/`, run `npm run brand:import`, read the plan, then run it with `-- --apply`. Look at the sidebar, Sign in, What is KayEdu, a print and the browser tab.

## LOGO1: the real logo (25 Dec 2026)

- **Installed** with `npm run brand:import -- --apply`. Which file became which, and every size, is in `docs/11`.
- **The transparent file is the version for dark backgrounds**: "EDU" and the globe are white. No version for light backgrounds was supplied, so light pages show it on a small navy plate. The import and `KayEduLogo` learned this case (`BRAND_FULL_NEEDS_PLATE_ON_LIGHT`), the mirror of the white plate they had. The sidebar has no plate and no box.
- **The icon is the cap with its tassel**, cut from the transparent logo pixel for pixel. It ends 46px above the letters and does not touch the globe. It is the browser tab, the phone icon, the narrow sidebar and "Powered by KayEdu".
- **Heights went up**, because the icon is above the name: 160px on the sign-in panel, 56 above the card, 48 in the sidebar, 36 to 40 in the bars.
- **Colour:** the logo is `#0062fe`, the app `#2563eb`. The logo's blue is a little stronger; they do not clash. Nothing was changed. Option: move the app's brand blue to the logo's.
- **Looked at** at 375, 768, 1366 and 1920, English and Arabic, light and dark: sign-in, Explore, the public footer, page not found, the sidebar, the narrow sidebar, the phone menu, a branch's foot. In English only: the "My branches" bar and one teacher's slip (in print style, on screen). Also the tab icon at 16 and 32px, the phone icon and the share image. **Not seen:** the phone bar of a person with several roles (no such test account was found; it draws the same icon at 32px), a real phone, a real printer, WhatsApp.
- **Checks:** `tsc`, `eslint`, `npm run build` and `check:design` pass. No assertion changed.
- **Still needed from the founders:** `logo-full`, for light backgrounds, best as an SVG with the icon beside the name.

## Every page

155 routes. "eye": looked at on screenshots. "script": measured at all fifteen sizes, in both languages. "opened": the page sends you on. The result is the last pass on the final build; "taste" is a point left alone.

| Route | Seen as | Pass 1 | Pass 2 | Pass 3 | Result |
|---|---|---|---|---|---|
| `/admin/announcements` | admin | eye | eye | eye | clean |
| `/admin/audit` | admin | eye | eye | eye | taste: the time picker touches the sidebar at 1366 |
| `/admin/billing/organizations/[id]` | admin | eye | eye | eye | clean |
| `/admin/billing` | admin | eye | eye | eye | clean |
| `/admin/billing/teachers/[id]` | admin | eye | eye | eye | clean |
| `/admin/catalog` | admin | eye | eye | eye | clean |
| `/admin/centers/[id]/audit` | admin | eye | eye | eye | clean |
| `/admin/centers/[id]` | admin | eye | eye | eye | clean |
| `/admin/centers` | admin | eye | eye | eye | clean |
| `/admin/limits` | admin | eye | eye | eye | clean |
| `/admin/organizations/[id]` | admin | eye | eye | eye | clean |
| `/admin/organizations` | admin | eye | eye | eye | clean |
| `/admin/owners` | admin | eye | eye | eye | clean |
| `/admin/platform` | admin | eye | eye | eye | clean |
| `/admin/teachers` | admin | eye | eye | eye | clean |
| `/admin/users/[id]` | admin | eye | eye | eye | clean |
| `/admin/users` | admin | eye | eye | eye | clean |
| `/admin/watch` | admin | eye | eye | eye | clean |
| `/admin/workspaces/[id]` | admin | eye | eye | eye | clean |
| `/assistant/[teacherId]/assessments/[id]` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/assessments/[id]/preview` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/assessments/[id]/results/[attemptId]` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/assessments/[id]/results` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/assessments/[id]/review` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/assessments/new` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/assessments` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/classes/[id]` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/classes` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/earnings` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/overview` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/requests` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/workspaces/[id]/classes/[classId]` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/workspaces/[id]` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/workspaces/[id]/sessions/[sessionId]` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/workspaces/[id]/sessions` | assistant | eye | eye | eye | clean |
| `/assistant/[teacherId]/workspaces` | assistant | eye | eye | eye | clean |
| `/account-pending` | none | no | no | no | **code only**: needs an unconfirmed account; same card as Sign in |
| `/assistant-join` | anon | eye | eye | eye | clean |
| `/family/join` | anon, parent | eye | eye | eye | clean |
| `/invite/[token]` | anon | eye | eye | eye | clean |
| `/join/[token]` | anon | eye | eye | eye | clean |
| `/login` | anon | eye | eye | eye | clean |
| `/register` | anon | eye | eye | eye | clean |
| `/select-center` | owner | eye | eye | eye | clean |
| `/workspace-join` | anon | eye | eye | eye | clean |
| `/analytics/discounts` | owner, ownerAll | eye | eye | eye | clean |
| `/analytics` | owner, ownerAll, manager, accountant | eye | eye | eye | clean |
| `/approvals` | owner, manager, receptionist | eye | eye | eye | clean |
| `/audit` | owner | eye | eye | eye | clean |
| `/classes/[id]` | owner | eye | eye | eye | clean |
| `/classes` | owner, receptionist | eye | eye | eye | clean |
| `/codes/[id]` | owner | eye | eye | eye | clean |
| `/codes` | owner | eye | eye | eye | clean |
| `/dashboard` | owner, manager, receptionist, accountant | eye | eye | eye | clean |
| `/expenses` | owner, accountant | eye | eye | eye | clean |
| `/reception` | owner, manager, receptionist | eye | eye | eye | clean |
| `/refunds` | owner, accountant | eye | eye | eye | clean |
| `/sessions/[id]` | owner, receptionist, accountant | eye | eye | eye | clean |
| `/sessions` | owner, receptionist, accountant | eye | eye | eye | clean |
| `/settings/branding` | owner | eye | eye | eye | clean |
| `/settings/card` | owner | eye | eye | script | clean |
| `/settings/catalog` | owner | eye | eye | eye | clean |
| `/settings/hours` | owner | eye | eye | eye | clean |
| `/settings` | owner, ownerAll, manager | eye | eye | eye | clean |
| `/settings/payment-methods` | owner | eye | eye | eye | clean |
| `/settings/permissions` | owner | eye | eye | eye | clean |
| `/settings/rooms` | owner | eye | eye | eye | clean |
| `/settings/staff` | owner | eye | eye | eye | taste: a strong red Revoke |
| `/settings/terms` | owner | eye | eye | eye | taste: “End its classes” on a second line |
| `/settlements` | owner, accountant | eye | eye | eye | clean |
| `/students/[id]` | owner, receptionist | eye | eye | eye | clean |
| `/students` | owner, receptionist | eye | eye | eye | clean |
| `/students/promote` | owner | eye | eye | eye | clean |
| `/teachers/[id]` | owner | eye | eye | eye | clean |
| `/teachers` | owner | eye | eye | eye | clean |
| `/workbooks/[id]` | owner | eye | eye | eye | clean |
| `/workbooks` | owner, receptionist, accountant | eye | eye | eye | clean |
| `/kayedu` | anon | eye | eye | eye | clean |
| `/parent/assessments/[id]` | none | no | no | no | **code only**: staging has no exam for this child |
| `/parent/assessments` | parent | eye | eye | eye | clean |
| `/parent/calendar` | parent | eye | eye | eye | clean |
| `/parent/classes/[classId]` | parent | eye | eye | eye | clean |
| `/parent/classes` | parent | eye | eye | eye | clean |
| `/parent` | parent | eye | eye | eye | clean |
| `/parent/performance` | parent | eye | eye | eye | clean |
| `/sessions/[id]/print` | owner | eye | eye | eye | clean |
| `/settlements/[sessionId]/slip` | owner | eye | eye | script | clean |
| `/students/[id]/card` | owner | eye | eye | script | clean |
| `/students/[id]/paper` | owner | eye | eye | script | clean |
| `/teacher/sessions/[id]/print` | teacher | eye | eye | eye | clean |
| `/teacher/settlements/[sessionId]/slip` | teacher | eye | eye | script | clean |
| `/teacher/workspaces/[id]/workbooks/[bookId]/sales/[saleId]/receipt` | teacherPremium | eye | eye | script | clean |
| `/workbooks/[id]/sales/[saleId]/receipt` | owner | eye | eye | script | clean |
| `/explore/[slug]/classes/[classId]` | anon | eye | eye | eye | clean |
| `/explore/[slug]` | anon | eye | eye | eye | clean |
| `/explore/[slug]/revisions/[sessionId]` | anon | eye | eye | eye | clean |
| `/explore/[slug]/teachers/[teacherUserId]` | anon | eye | eye | eye | clean |
| `/explore` | anon | eye | eye | eye | clean |
| `/explore/teachers/[teacherUserId]` | anon | eye | eye | eye | clean |
| `/account-suspended` | none | no | no | no | **code only**: needs a banned account; same card as Sign in |
| `/change-password` | owner | eye | eye | eye | clean |
| `/student/assessments/[id]` | student | eye | eye | eye | clean |
| `/student/assessments` | student | eye | eye | eye | clean |
| `/student/calendar` | student | eye | eye | eye | clean |
| `/student/classes/[centerId]/[classId]` | student | eye | eye | eye | clean |
| `/student/classes` | student | eye | eye | eye | clean |
| `/student/discover/[centerId]/[classId]` | student | eye | eye | eye | clean |
| `/student/discover/[centerId]` | student | eye | eye | eye | clean |
| `/student/discover/[centerId]/revisions/[sessionId]` | student | eye | eye | eye | clean |
| `/student/discover` | student | eye | eye | eye | clean |
| `/student/discover/teachers/[teacherUserId]` | student | eye | eye | eye | clean |
| `/student/onboarding` | student | eye | eye | eye | clean |
| `/student/performance` | student | eye | eye | eye | clean |
| `/student/profile` | none | opened | opened | opened | sends you to Account |
| `/student/reservations` | student | eye | eye | eye | clean |
| `/student/schedule` | student | eye | eye | eye | clean |
| `/teacher/approvals` | teacher, teacherShared | eye | eye | eye | clean |
| `/teacher/assessments/[id]` | teacherPremium | eye | eye | eye | taste: titled only “Exam” |
| `/teacher/assessments/[id]/preview` | teacherPremium | eye | eye | eye | clean |
| `/teacher/assessments/[id]/results/[attemptId]` | teacherPremium | eye | eye | eye | clean |
| `/teacher/assessments/[id]/results` | teacherPremium | eye | eye | eye | clean |
| `/teacher/assessments/[id]/review` | teacherPremium | eye | eye | eye | clean |
| `/teacher/assessments/new` | teacherPremium | eye | eye | eye | clean |
| `/teacher/assessments` | teacherPremium | eye | eye | eye | clean |
| `/teacher/assistants` | teacherPremium | eye | eye | eye | clean |
| `/teacher/calendar` | teacher, teacherShared | eye | eye | eye | clean |
| `/teacher/centers` | teacher, teacherShared | eye | eye | eye | clean |
| `/teacher/classes/[id]` | teacher | eye | eye | eye | clean |
| `/teacher/classes` | teacher | eye | eye | eye | clean |
| `/teacher/codes` | teacher | eye | eye | eye | clean |
| `/teacher/dashboard` | teacher, teacherShared, teacherPremium | eye | eye | eye | clean |
| `/teacher/earnings` | teacher, teacherShared | eye | eye | eye | clean |
| `/teacher/profile` | teacher | eye | eye | eye | clean |
| `/teacher/sessions/[id]` | teacher | eye | eye | eye | clean |
| `/teacher/sessions` | teacher | eye | eye | eye | clean |
| `/teacher/settlements` | teacher | eye | eye | eye | clean |
| `/teacher/students/[id]` | teacher | eye | eye | eye | taste: the code stands alone in the header |
| `/teacher/students` | teacher | eye | eye | eye | clean |
| `/teacher/workbooks` | teacher | eye | eye | eye | clean |
| `/teacher/workspaces/[id]/classes/[classId]` | teacherPremium | eye | eye | eye | clean |
| `/teacher/workspaces/[id]/codes/[bookId]` | teacherPremium | eye | eye | eye | clean |
| `/teacher/workspaces/[id]/codes` | teacherPremium | eye | eye | eye | clean |
| `/teacher/workspaces/[id]` | teacherPremium, teacherExpired | eye | eye | eye | clean |
| `/teacher/workspaces/[id]/sessions/[sessionId]` | teacherPremium | eye | eye | eye | clean |
| `/teacher/workspaces/[id]/sessions` | teacherPremium | eye | eye | eye | clean |
| `/teacher/workspaces/[id]/settings` | teacherPremium | eye | eye | eye | clean |
| `/teacher/workspaces/[id]/students` | teacherPremium | eye | eye | eye | clean |
| `/teacher/workspaces/[id]/workbooks/[bookId]` | teacherPremium | eye | eye | eye | clean |
| `/teacher/workspaces/[id]/workbooks` | teacherPremium | eye | eye | eye | clean |
| `/teacher/workspaces` | teacherPremium, teacherExpired | eye | eye | eye | clean |
| `/[...rest]` | anon | eye | eye | eye | clean |
| `/account` | admin, owner, student | eye | eye | eye | clean |
| `/notifications` | owner, student | eye | eye | eye | clean |
| `/` | none | opened | opened | opened | sends you to your role's home |
