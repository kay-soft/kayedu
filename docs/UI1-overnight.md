# UI1: overnight run: every page, every screen size, and the logo made ready

- **MODEL:** Opus
- **EFFORT:** high
- **ID:** UI1
- **Mode:** unattended, all night. The user is asleep. Never stop to ask. Decide, record the decision as `D-UI1-<k>`, and carry on.
- **Clock:** Cairo time (`Get-Date`). Keep working until **08:00**. Start no new batch after 08:00. Finish the report by 08:30. If every pass is clean before then, stop early. Do not invent changes to fill time.

This file is your memory. **After every context compaction, and at the start of every batch, re-read this file and the "Progress" table of `docs/batch-UI-log.md`,** then continue from the first unfinished row.

---

## READ FIRST

1. `CLAUDE.md`
2. `docs/batch-AA-rules.md` (standing rules; the exceptions for tonight are listed below)
3. `docs/04-design-system.md`, above all §6, §14, §15, §16 and §17
4. `docs/06-design-pass-survey.md` (the page list) and `docs/09-design-review.md` (what was already found and fixed)
5. `docs/batch-Z-log.md`, sections Z15, Z17 and Z-E2E (how screenshots and sign-ins work on staging)
6. `docs/staging.md` §6 and `docs/dev-accounts.md`
7. `docs/batch-AA-log.md` "AA14" and `docs/batch-OF-log.md` "OF-FIX1"
8. `docs/05-phase-2-backlog.md` entry 82

## GOAL

In the morning the user finds:

1. Every page looking good and easy to use on a phone, tablet, laptop, PC and TV, zoomed in or out, full screen or in a half window, in English and Arabic, in light and dark.
2. The open problems from AA14 and OF-FIX1 closed.
3. A short, honest security and function report.
4. Everything ready for the real logo: a folder to drop it in, a command that installs it, and a document that says where it goes and how big it is on each screen.
5. A log and a before/after gallery that can be reviewed in ten minutes.

---

## EXCEPTIONS FOR TONIGHT (they override CLAUDE.md and batch-AA-rules for this run only)

- **Browser testing is enabled.** Headless only.
- **You may make local commits**, on the branch `ui-overnight` only, one per finished batch, so that a crash loses nothing and any batch can be reverted alone. **Never push, merge, rebase, amend, or commit on `dev` or `main`.**
- **You may run:** `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:public`, and the specific gates named in Part A. A gate that writes to a database runs **only on a throwaway local Postgres**, as OF-FIX1 did.
- **You may not run:** `check:all`, `gates:users`, the full e2e suite, any seed, or any wipe. The user runs those later.

## NEVER

- Never reset, wipe, seed or drop staging or dev.
- Never change money rules, permissions, tenant isolation, reveal rules, audit content, RLS, rate limits or sign-in guards to make a page look better.
- Never edit a protected assertion (`docs/batch-AA-rules.md`). Propose OLD -> NEW under "Needs your approval" in the log and carry on.
- Never record a payment, void, refund, settlement or sale on staging while testing.
- Never stop a process you did not start. The user's own browser and servers stay untouched.
- Never log or screenshot secrets or signed URLs. Screenshots stay in `tmp/` (git-ignored).
- No new runtime dependency.
- In Parts B and D, do not touch `lib/db`, Server Action logic, `lib/money.ts` or the Prisma schema. If a layout problem needs a data change, write it in the log instead.

---

## PART 0: Set up (do this first)

1. Run `git status`. OF-FIX1 may still be staged and not committed. Create the branch `ui-overnight` from the current `dev`. If OF-FIX1 is staged, commit it there **alone and first**, with the message OF-FIX1 printed, or `fix(workbooks): one form, one sale`. If other changes you do not recognise are present, commit them separately as `chore: work in progress found at the start of UI1` and say so in the log.
2. Apply pending migrations. OF-FIX1's `OfflineMutation` table is needed by the current code and was not applied:
   - `npm run db:deploy:staging`
   - `npx prisma migrate deploy` with `KAYEDU_ENV` unset
   - `npx prisma generate`
   If one fails, log it, do not work around it, and continue with the work that does not need it.
3. Create `docs/batch-UI-log.md` with: Summary, Progress table, Decisions, Needs your approval, Findings not fixed, Manual checks. Use the template of `docs/batch-OF-log.md`.
4. Get `tsc`, `eslint` and `npm run build` green before changing anything.

**If staging is unreachable or very slow:** do the work that needs no server (Parts A and D, static review) and try again every 15 minutes. Restart your own server after an outage, because it keeps dead connections. Staging's trouble is not an app bug.

---

## PART A: Close what is open (first, no later than about 01:00)

One commit per item. If an item is not finished by 01:00, revert its unfinished work, log where it stands and go to Part B.

### A1. The five checks that fail since AA14
`check:permissions` (the `/teacher/approvals` nav permission), `check:security` SEC-44 and SEC-25, `check:design` (the raw named radio detector, and `docs/06` missing `settings/hours`).

- **Treat SEC-44 and SEC-25 as real security gaps until the code proves otherwise.** SEC-44: every teacher action requires an active TEACHER role at the row's branch, and AA14's accept, decline and withdraw actions must too. SEC-25: the request and Approvals queues are bounded, and AA14's new statuses must be too.
- If the code is wrong, fix the code.
- If the check is out of date: for `check:design`, update it and log OLD -> NEW. For `check:permissions` and `check:security`, do not edit it. Propose it under "Needs your approval".
- Add the missing page to `docs/06`.

### A2. The other forms that can record twice (backlog entry 82)
In this order: **Pay teacher on a workbook**, **Add expense**, **workbook stock** (received, returned, lost). Reuse OF-FIX1's `MutationIdField` and `OfflineMutation`.

- Prove the fault first with a gate case that sends the same form twice, and twice at the same moment. Then fix it.
- The same number returns the first result. The same number with other content is `formAlreadyUsed`. A refusal stores nothing. A newly opened form is a new record.
- **MIGRATION:** additive only (new `OfflineMutationKind` values), hand-written, folder `<timestamp>_ui1_mutation_kinds`. Do not use a new enum value in the transaction that adds it. Apply to staging, then dev, by the steps in `docs/batch-AA-rules.md`.
- Run `check:workbooks` and the expense gate on the local Postgres. Remove entry 82 from the backlog.

---

## PART B: Every page, every screen (the main work of the night)

### B1. The sizes

"Zoom" in a browser only changes the layout width, so zoom is tested by width.

| Screen | Viewports (CSS px) | Also stands for |
|---|---|---|
| Small phone | 360x740, 375x812 | |
| Large phone | 430x932 | |
| Phone on its side | 812x375 | very little height |
| Half window, small tablet | 683x768, 768x1024 | 1366 laptop at 200% |
| Tablet on its side, half a PC screen | 960x1000, 1024x768 | 1920 at 200%, 1280 at 125% |
| Laptop | 1280x720, **1366x768**, 1440x900, 1536x864 | 1920 at 150% and 125% |
| PC | **1920x1080** | |
| Large monitor | 2560x1440 | 1920 zoomed out to 75% |
| TV, or zoomed far out | 3840x2160 | 1920 zoomed out to 50% |

### B2. The tools
Reuse the capture and sign-in helpers of Z15, Z17 and `e2e/support`. Put scripts in `tmp/ui1/`.

1. **A measuring script** that opens every page at **every** size above, in EN and AR, and reports:
   - horizontal scroll; text cut off or overlapping; content clipped by its card or dialog
   - blank blocks: a column or card row that ends more than about 200px before its neighbour; a content area using less than about 70% of the space available on a screen of 1280px or wider
   - page height that goes on well past the end of `main`
   - controls under 44px below `md` (40px in a dense surface from `md`)
   - sticky headers, footers or dialogs that take more than 40% of the height, or a dialog whose buttons cannot be reached (check 812x375 and 1280x720)
   - lines of text longer than about 90 characters
   - console errors, missing messages, hydration errors, failed images
2. **Contact sheets**, so you can look at many screenshots without spending a view on each. Keep them readable. If you cannot read the text, zoom in on that part.

The script finds candidates. **Your eyes decide.** A page is not done because the script is quiet.

**What to look at for every page:** 375, 768, 1366 and 1920 in English; 375 and 1366 in Arabic; 375 and 1366 in dark. Look at 2560 and 3840, 812x375 and 960 for one page of each layout kind, and for every page the script flags there.

### B3. What to cover
Every `page.tsx`, for every role that sees it: signed out, platform admin, owner, manager, receptionist, accountant, teacher (one branch, all branches, premium with workspaces), assistant, student, parent. Also:

- every dialog, sheet, menu, date and time picker, and the phone's Filters sheet
- the sidebar open, collapsed and as a drawer; long branch and person names
- empty, loading, error and not-found states; a long list and a list of one
- the print views at A4
- **AA14's new screens, which nobody has looked at yet:** Settings -> Opening hours and special days, the hours warnings, the teacher's room availability with red busy times, "You asked / The branch offers", the Awaiting teacher status, and a parent's purchases
- the desk's search and check-in form after OF-FIX1

Staging was not reseeded after AA14, so some of those states are missing. You may create the few records you need **through the app's own screens on staging**: opening hours, a request, a one-time session. Start names with `UI1`, never record money, and list in the log what you made. Remove what the app lets you remove.

### B4. The standard

Judge each page as a busy receptionist, an owner on a phone and a parent would:

- The main thing on the page is seen first, and the main action is obvious without scrolling on 1366x768 and on 375.
- No large empty areas and no crushed columns. Cards in a row end together. Spacing follows the 4px scale and is the same from page to page.
- Numbers, dates and money line up. Arabic reads naturally and mirrors correctly.
- The same thing looks and behaves the same everywhere. Fix a repeated problem **in the shared component**, not page by page.
- Every form says what went wrong beside the field. Every action answers. Empty states say what to do next.
- Keep the design direction of `docs/09` §1: calm, neutral, one accent. **Refine. Do not redesign.** No new colours, radii or fonts. No decoration.

### B5. Decisions already made

- **D-UI1-1 Wide screens.** Today `content-shell` stops at 96rem, which leaves gaps on large screens. Let it grow in steps: the full width beside the sidebar at 1920, about 140rem at 2560, and at most about 160rem beyond that, centred. **Lists, grids, dashboards and calendars use the extra width by adding columns.** Forms, text and dialogs keep a comfortable width. A form page fills the width by placing cards side by side, never by stretching inputs. Adjust the numbers if the screenshots show better ones, and record them in `docs/04`.
- **D-UI1-2 No font scaling by screen size.** The browser's zoom belongs to the user.
- **D-UI1-3 Short screens.** At heights under about 500px, sticky bars become smaller or stop sticking, and a dialog's body scrolls while its buttons stay reachable.
- **D-UI1-4 Below `md`,** tables stay stacked cards. Primary data never scrolls sideways.

**OLD -> NEW allowed:** assertions in `check:design`, and e2e locators, that describe a layout, width or wording you deliberately changed under Part B or D. List each one in the log. Nothing else.

### B6. The order and the passes

Take a full **before** capture first. Then work in batches, one commit each:

1. Shared parts: shell, `content-shell`, sidebar, headers, cards, tables, dialogs, sheets, filters, pickers
2. Reception desk, sessions list, session page
3. Dashboards and analytics
4. Students, teachers, classes and their pages
5. Money pages: settlements, expenses, discounts, workbooks and codes
6. Approvals, requests, opening hours, all Settings
7. Teacher and workspaces, assistant
8. Student and parent portals, Discover and Explore, exams
9. Platform admin
10. Signed-out pages, `/kayedu`, account, error pages, print views

For each batch: capture, list the problems (**H** broken or unreadable, **M** awkward or inconsistent, **L** taste), fix every H and M, capture the same pages again and compare. Then `tsc`, `eslint`, `check:design` and `check:rtl`, update the Progress table, and commit. Run `npm run build` at least every third batch. If a batch breaks something you cannot fix, revert that batch alone and log it.

**Then go again.** Pass 2 reviews every page as if you had never seen it, with fresh captures from a production build. Pass 3 covers what pass 2 changed, plus the sizes looked at least. **Stop when a full pass finds no H and no M.** Do not make L changes in pass 3, and do not undo a good earlier choice.

---

## PART C: Security and functions (after Part B pass 1, about 90 minutes)

Write the results in `docs/12-ui1-security-and-function-check.md`, worst first, each with the file and line, how it could be used, and a proposed fix.

**Functions, in the browser, without recording money:** for every role, open every link in its navigation, open and close every dialog, submit an empty form, search, filter, change page, switch language and theme, use Back. Note anything that does nothing, errors, or loses what was typed.

**Security, from the code and by direct requests on staging with the seeded accounts:**

- a role opening another role's pages by URL; a user of one branch opening another branch's session, student, payment or receipt by its id
- every Server Action and route added since the last audit (`docs/07-security-audit.md`), above all AA1 to AA14 and OF-FIX1: branch scope, permission, validation, rate limit, audit row
- what a page sends to the browser that it does not show: cuts, phones, other people's data, correct answers before reveal
- redirects, file uploads, and links that carry a secret
- `npm audit`: report only

Test only against staging and your own local server. **Fix** a problem tonight only when the fix is small, clear and makes a rule stricter, with an assertion added. Everything else is reported, not changed. Say plainly what was not checked.

---

## PART D: Make everything ready for the real logo (start no later than 05:30)

The user adds the real files in the morning. Today the app draws placeholders through `KayEduLogo` (`docs/04` §16). Most places exist already. Make them right, and make installing the logo one command.

1. **The folder.** Create `brand-source/` at the repository root (never served to visitors) with a `README.md` in simple English that says exactly what to put there:
   - `logo-full.png` or `.svg`: icon and name, **transparent**, for light backgrounds
   - `logo-full-on-dark.png` or `.svg`: the same with light text, **transparent**, for the navy sidebar
   - `icon.png` or `.svg`: the icon alone, **transparent**, square, at least 1024px
   - `logo-with-background.png`: the full version with its background, for the share image and phone icon
   Say which are required, which are optional, and the smallest useful size.
2. **The command.** `npm run brand:import` reads that folder, **shows what it will do first**, and with `-- --apply` creates every file of `docs/04` §16: the three brand files, `icon.png`, `apple-icon.png`, `favicon.ico`, `opengraph-image.png`. It trims empty transparent edges, never stretches, keeps the safe area, and refuses with a clear message if a file is too small or not transparent. `sharp` may be a devDependency only if it is already in the lockfile.
3. **Any shape of logo.** The component assumes a 168x40 SVG. The real logo may be a PNG with another shape. Keep heights fixed and let the width follow the real proportions, read from one small generated file (`lib/brand-assets.ts`). Allow SVG or a sharp-looking PNG (at least 3x). Set a maximum width for each place, so that a very wide logo cannot push anything out. Never trace a PNG into an SVG and never recolour the logo.
4. **If the dark version is missing,** the normal logo sits on a small white rounded plate in the sidebar, and the command says so.
5. **Prove it.** Make three throwaway test logos (square, 3:1 and 6:1) in `tmp/`, import each, look at every place at 375, 768, 1366 and 1920 in EN, AR, light and dark, then **put the placeholders back**.
6. **Review the places.** Check that the logo is well placed and the right size in each one, and propose a new place only if one is really missing. Rules that stay: a branch keeps its own logo in its sidebar, with the small "Powered by KayEdu" at the foot; the ID card never carries KayEdu; the logo never mirrors in Arabic.
7. **The document:** `docs/11-logo-placement.md`, for the user to read:
   - a table of every place: where, which version, background, position, and **height on phone, tablet, laptop, PC and TV**, with the clear space around it
   - browser tab, phone home screen, shared link, printed papers, and later uses such as email
   - the least size at which each version still reads
   - a light and a dark example picture of the main places, using the placeholder, in `docs/assets/logo/`
   - "In the morning": the steps to install the logo and what to look at
   Point `docs/04` §16 to it, so there is one source.

---

## THE END (08:00 to 08:30)

1. `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:design`, `check:rtl` and `check:public`, on the final code. Report real results. Never write "pass" for something you did not run.
2. **The gallery:** `tmp/ui1/index.html`, one page, before and after side by side, by area and size, so the user can scroll through it.
3. **Docs:** `docs/04` (every rule or size that changed), `docs/06` (pages), `docs/03` (a UI1 entry), `docs/00` §5.1 (D-UI1 decisions), `docs/05`, `docs/batch-UI-log.md`. In `docs/00` OD-7 and `docs/batch-OF-log.md`, record that **the offline desk is postponed until the founders discuss it (24 Dec 2026)**.
4. Stop the servers and the local database you started.
5. Leave everything committed on `ui-overnight`. Not merged, not pushed.

**The top of `docs/batch-UI-log.md` must answer, in under a page:**
- what a user will notice, by area
- what was found and **not** fixed, and why
- what needs the user's approval (OLD -> NEW)
- any security problem, first and plainly
- which pages and sizes were looked at by eye, which only by the script, and which not at all
- the 15 most useful manual checks, EN and AR
- the commits, one line each

Print the same summary in the chat as your last message.

## DONE WHEN

- Every page has a row in the log with its passes and its result.
- The last full pass found no H and no M, or 08:00 arrived and the log says exactly what is left.
- A1 and A2 are fixed, or logged with where they stand.
- `npm run brand:import` works on the three test logos, and the placeholders are back.
- The app builds, and the branch `ui-overnight` holds one commit per batch.
