# Batch LAUNCH: a clean project, and the founder's list after FINAL

- Started: 2 January 2027
- Branch: dev
- The prompts and their rules: `docs/LAUNCH-batch.md`. Each prompt adds one section at the end of this log, and its row in "Summary". Decisions are recorded as D-<ID>-<k>, here in short and in `docs/00-master-product-spec.md` §5.1.
- **Older prompts and logs** (batches Y, Z, AA, OF, UI, GO, BUGS, FINISH) were deleted at TIDY. How to read one is in the TIDY section.

## FINAL — The one full check (31 Dec 2026 to 1 Jan 2027)

**Result: everything passes. Three bugs found in the app, all small, all fixed. None is about money, permissions or keeping branches apart.**

- **Is it ready for a demo? Yes.** Seed on the morning of the demo, then follow "Demo tour" in `docs/dev-accounts.md`. Two things to avoid: on the 1st and 2nd of a month every "This month" is almost empty, and on a Friday the branches have revisions and one-time sessions only.
- **Is it ready for a real center? No.** The code is ready; what is missing is outside the code. In order: the signed contract (Kamal), the lawyer's answers and the company's facts (the lawyer and Kamal), the domain, paid plans, a new empty database and email (Kamal and Kayyali), the real keys for the robot check, WhatsApp and error reports, and **a backup that was really restored: nobody has done it yet**. The list, with who does what, is at the top of `docs/16-go-live.md`.

### Numbers

| What | Passed | Failed | Skipped | Not run |
|---|---|---|---|---|
| `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:messages`, `check:design`, `check:rtl` | all | 0 | 0 | 0 |
| Migrations on staging, `check:rls`, staging and dev against the schema (read-only) | 125 of 125, pass, no difference | 0 | 0 | 0 |
| `seed:verify` on staging, right after the seed | 485 | 1, then fixed | 0 | 0 |
| `check:all` on staging | 48 of 48 (47 gates, and the count of users) | 0 | 0 | 0 |
| e2e, tests that write | 155 | 0 | 17 | 0 |
| e2e, read-only tests | 406 | 0 | 2 | 0 |

These are the **last** results of each test, all on staging. How they were reached:

- **Seeding staging took 1 hour 57 minutes** (22:02 to 23:58 on 31 Dec), not the 56 minutes that SEED estimated. `seed:verify` takes 9 and a half minutes.
- **`check:all` took 10 hours 18 minutes, and was not one clean sitting.** 46 of 48 passed. My mistake: for its first two hours the browser tests ran beside it. So ten gates that ran in that time were run again alone, with the one that failed for its own reason. All eleven passed (15:31 to 17:32). The third bug below was fixed after that; the five gates that read the changed code passed again, on a local copy.
- **The clean browser run is made of parts on one build** (11:31 on 1 Jan): the tests that write, then the read-only ones. The tests that write gave 146 passed and 9 failed; the read-only ones 406 passed, none failed. The 9 were five old tests, most of them in two languages. They were corrected and run again until they passed. One of them led to the third bug below, so the app was built once more, at 20:56: three buttons and the hook they use changed. Every writing file that uses that hook ran again on this last build: `workspaces`, `admin`, `claim` and `phone`. **The other files were not run again on it;** their results are from the 11:31 build.

**Skipped, and why:** the 17 fill in the sign-up form. Supabase allows only a few new accounts an hour, so they run once, in English on a wide screen, and are skipped in Arabic on a phone. **So signing up in Arabic on a phone was not tested by a browser test. Please try it once by hand.** The 2 are about a phone's layout, and are skipped on the two wide screens.

### Bugs found and fixed

1. **KayEdu's page of a branch: nothing said that "Move to this state" worked** (since BUG4). The state did change, but the message was lost when the page was drawn again. Fixed in `lifecycle-transition-form.tsx` and `branch-state-card.tsx`.
2. **In Arabic, two different buttons had the same name, "إيقاف الفرع"** (since BUG4): pausing a branch for some days, and suspending it, which shuts everybody out. Pause now says "إيقاف الفرع مؤقتًا". English was right.
3. **In a private workspace, nothing said that a session was moved or cancelled.** Both were saved, but the row leaves the list and took its message with it. Fixed for Reschedule, Cancel and Delete (`workspace-session-controls.tsx`). Delete has the same fix, but no browser test presses it.

**Some fifteen other buttons may lose their message in the same way,** such as a student's "Leave class" or the Owner's "Revoke invitation". I only read them, and did not try them. Nothing is lost in the data. The list is entry 100 of `docs/05-phase-2-backlog.md`; it is worth a short prompt before the first real center.

Two mistakes in the seed, also fixed: one emptied person stayed after "That's me", and a seed run after 22:00 tied "Homework 6" to today's lesson, not to the last one. A third showed on a local copy only: started in the first hours after midnight, the seed stopped. **Dev was seeded before these fixes:** it has one leftover person without a name to show, and perhaps one empty card on one of the teacher's pages. Its next wipe and seed removes both.

Everything else that failed was an old test or a test tool: see "Tests brought up to date".

### What was checked

| Item | What | Status |
|---|---|---|
| BUG1 | Notes 1, 6, 9 | done |
| BUG1B | A wrong payment method is corrected, with its history | done |
| BUG2 | Notes 2, 3, 4, 10 | done |
| BUG3 | Notes 5, 7, 8, 11 to 16 | done |
| BUG4 | Notes 17 to 24 | done |
| BUG5 | Notes 25 to 32 | done |
| BUG6 | Notes 39, 40, 41 | done |
| BUG7 | Notes 33, 34, 35 | done |
| BUG8 | Notes 36, 37, 38 | done |
| BUG9 | Notes 42, 43, 44 | done; the home-screen icon on a real phone needs the site on Vercel |
| BUG10 | The center's Schedule | done |
| SUB, SUB2 | Prices and offers; receipts, proofs, reminders, a free trial | done |
| FULL | The full-screen button | done |
| FIX1, FIX2, FIX3 | The last fixes; limits on codes; one delete rule | done; the real WhatsApp and Cloudflare keys were never used (`docs/16`, steps 9 and 10) |
| ADD1 | Notebook homework | done |
| ADD2 | Parents are told | done |
| ADD3 | Follow up and Contact | done; that WhatsApp opens the right chat is seen on a real phone only |
| ADD4 | The report for the parent | done; the same for its picture |
| ADD5 | Required to enter the next session | done |
| ADD6, ADD7 | A teacher's private students | done, and on `main` together |
| ADD8 | Fast attendance and Quick session | done |
| SEED | The demo center | done, but for what its own section lists under "Not in it" |

All 44 notes are done. None is partly done or left out.

### Needs your approval (FINAL)

1. **The accountant does not see "Money by payment method".** `e2e/accountant.spec.ts` expected it on their Analytics. OLD: the accountant sees it. NEW: the accountant does not, and the manager does (a new line in `e2e/manager.spec.ts`). Why: that part needs "see the branch's profit", which an accountant does not have unless the Owner gives it (`docs/00` §3). The test was wrong since BUG1 and had never run. **If you want accountants to see it, say so:** it is a small change, and today the only way also shows them the branch's own share.
2. **A sentence of yours on the Privacy page.** `scripts/phone-match-check.ts` compared it word for word in three places. ADD7 added a part about private students to the one on the Privacy page. OLD: the same sentence in all three. NEW: word for word in the first two; on the Privacy page, your sentence with ADD7's part, also word for word, in English and Arabic.
3. **How one money check reads the code.** `scripts/workbooks-check.ts` proves that a check-in pressed twice takes the money once. ADD5 moved that code to a function of its own (`recordCheckIn`). OLD: reads from `checkInAction` down. NEW: reads `recordCheckIn`. It gained one check: "Not let in" takes no attendance and no money.
4. **Times, not conditions.** From Cairo one question takes 0.3 seconds, and some gates had limits for a database next door. They now measure the line first and allow more time on a slow one; near the database nothing changes. The time a whole gate may take went from 20 to 45 minutes (`workspaces` 90, `private-students` 300). One limit I did **not** change: the browser test that opens every page of the Owner's menu may take 4 minutes, and takes 3.8 to 3.9 from Cairo. In the first run it ran out twice. On a slow day it can fail again with nothing wrong; I suggest 6 minutes for it, if you agree.
5. Still open from before: old code that no screen uses. It is entry 101 of `docs/05-phase-2-backlog.md` since TIDY.

### The 20 most useful manual checks, money first

Do them on Vercel after dev is wiped and seeded again, or on staging. All accounts are `…@example.com` with the seed's password. **Do not send a prepared WhatsApp message to a demo number.**

1. `receptionist.demo` → **Reception desk** → a running session: check a student in, take a payment by InstaPay, sell them a workbook in the same window. Expected: one receipt, with both lines and the method.
2. `owner.demo` → that session: **refund** one payment and **void** another. Expected: two different results in the totals: the refund is taken out of the revenue, the void was never there.
3. `owner.demo` → a closed session → a payment → **Change payment method**, Cash to InstaPay, with a reason. Expected: only the method changes, and the history says what it was.
4. `owner.demo` → **Settlements** → **Pay teacher** on one session, **Split over several methods**. Expected: the parts must add up to the last piastre, and the printed slip shows both.
5. `owner.demo` → **Analytics** → the last 14 days. Add up **Money by payment method** by hand. Expected: what is left equals the total; sessions less refunds is the Collected card.
6. **New class**: price 100, the branch's part 20. Expected: "Student pays EGP 100. Branch EGP 20, teacher EGP 80." Then 25 percent: 25 and 75.
7. `receptionist.demo` → **Fast attendance**: add three names, one of them not paid, then open the session as `owner.demo`. Expected: two payments in the session's money and in **Pay teacher**; the names are nowhere on Students.
8. **New session**, kind **Exam**, with its own price and cut. Check a student in, take the payment, end it. Expected: nobody is Absent, and the teacher's part follows the session's own cut.
9. `teacher.demo` → **Earnings**. Expected: the parts add up to All, and a branch's own share is nowhere. Then **Workspaces** → Karim's Physics → **Sessions** → cancel one: a message says so (fixed by this check).
10. `accountant.demo` → the whole menu. Expected: money pages only; no check-in and no student's contact. Decide approval 1 while you are there.
11. `admin` → **Subscriptions** → **Record payment** with a screenshot attached. Expected: the receipt opens, and the screenshot is not on it.
12. `admin` → **Subscriptions** → **Edit prices**. Expected: every price is the one you want on the website.
13. `admin` → a branch → **Move to this state**, then back. Expected: a green line says "Lifecycle state updated." In Arabic, pausing and suspending now have different names. Both were fixed by this check.
14. `receptionist.demo` → a student brought by a teacher, such as Salma Fekry. Expected: "Private student of …", and no phone, email or parent anywhere, in print too.
15. `teacher.private` → **My private students**. Expected: the teacher's own copy of each number; **Contact** writes in the teacher's name.
16. `receptionist.demo` → check in a student who did not do the required homework. Expected: a question with three answers, and nothing about a score.
17. `parent.demo` → choose each of the three children, then the bell. Expected: only that child's places, and never a score in a notice.
18. `owner.demo` → a student → **Report for the parent** → print it on real paper, and share it as a picture from a real phone. Expected: no money and no teacher's name, and easy to read in WhatsApp.
19. `student.demo`, **on a real phone** → take "Quick test: circuits", upright and held sideways. Expected: the time and the buttons stay in place, with the keyboard open too.
20. `owner.demo` → **Schedule**: press a free time, save a session in it, then **Print the week**. Expected: no warning, and a page that is easy to read on a wall.

### Which accounts to open

"Demo tour" of `docs/dev-accounts.md`, checked against staging with questions to the database: all of it is there: the twelve accounts can sign in, the names, both branches with their 24 and 12 classes, the exams, the workbooks, the waiting requests, the private students (39 and 10) and the three children. Nothing in the tour had to change. The accounts' pages were opened by `seed:verify`. For a short demo: `owner.demo`, `receptionist.demo`, `parent.demo`, `teacher.demo`, in this order.

### Tests brought up to date

No condition was made easier. None of these browser tests had run since the prompt that changed its page. What changed, besides the approvals above:

| Where | What was wrong |
|---|---|
| `e2e/language-and-theme.spec.ts` | Made an exam as a teacher without premium, which has been refused since BUG6. Now as `teacher.premium` |
| `check:fast-attendance` | Ended a session that starts at 14:00, and ran at 02:27. It now starts at 00:00 |
| `check:follow-up` | Measured a list right after writing 500 students, before the database had counted them. It now asks for the count first (`ANALYZE`); the limit is the same |
| `check:required`, `check:schedule`, `check:reception`, `check:report`, and four that share their tools | Counted the pooler's own `BEGIN` and `COMMIT` as questions, or had times for a database next door |
| `seed:verify` | One audit row's shape, and the first hours after midnight |
| `e2e/student.spec.ts`, "books the 60-seat revision" | Looked for Downtown's revision on the first page of Discover. The demo center's own revisions push it to the second. It now opens Discover filtered to Downtown |
| `e2e/teacher.spec.ts`, a student code without its last digit | Nobody is found, which is the rule. The test expected another sentence than "No student found…". It now also checks that nobody is offered |
| `e2e/workspaces.spec.ts`, how many workspaces | Expected 100 for any teacher with premium; since BUG6 it is 25, and 100 with a yearly plan |
| `e2e/workspaces.spec.ts`, earnings of a workspace | Looked for the card on the first page of Earnings; since BUG8 it is under **Private classes**. The same figures are checked |
| `e2e/teacher.spec.ts`, the student opens the session | The window that asks to rate past lessons covered the page. It now answers it, as every other student test does |
| `e2e/workspaces.spec.ts`, the price of a private class | Looked for the label that stands beside a cut; a private class has none and says "Price per session" |
| `e2e/workspaces.spec.ts`, moving and cancelling | Read the list before the cancel was saved. It now waits for both messages, so it is stricter than before |

### Left behind on staging

Cleaned at the end (22:19): the clean-up tools find no test account, session or exam. All servers of the check are stopped. Three things stay, and do no harm: 18 invented students that the tests registered at Center 60 — Downtown (they go with the next wipe); the seed's homework tie (the same); and 20 old test sign-ins from October to 4 December, which only Supabase still knows. The clean-up tool cannot see those, and I did not delete them: they are not from this check. Supabase → Authentication → Users, search `e2e`. Staging must be wiped before it is seeded again (`docs/staging.md` §7).

### How it was run (for whoever does it again)

- **Do not seed staging again without a wipe.** It was seeded once, on 31 December at 22:02. The ref was checked against `.env.staging` first, and the database was empty. Dev was only read, once, to compare its tables with the schema.
- **Order that worked:** every gate first on throwaway local copies, side by side, then on staging one after the other. The local run found most old tests in minutes instead of hours.
- **Nothing else may run against staging beside a gate or a browser test.** One question from Cairo takes 0.3 seconds. The full check takes about 19 hours with the seed (`docs/staging.md`).
- **The day after the seed** some strict checks that the SEED prompt asked for cannot pass. With the clock held on the seeded day, 39 passed and 5 failed: two because of the held clock, two because at 23:59 no session is left that day, one because of a seed mistake, fixed.
- The output of every run is in `tmp/final/` on Kayyali's computer, and is not in git.

## Summary

| Prompt | What changed (one line) | Migration | Protected assertions changed | Status |
|---|---|---|---|---|
| TIDY | Nineteen finished prompts, logs and reports, five unused pictures and 6.1 GB of old test output are gone; what was open in them is in the backlog | None | None | done, 2 January 2027 |
| UP1 | Every button says its answer where the person is; the branch's own order of payment methods; the past 7 days and Earlier sessions; the guardian's consent, the under-15 question and the switch for assistants are gone | `20270116090000_up1_small_changes`, on staging and dev | Four, all from the prompt's OLD → NEW (UP1's section) | done, 2 January 2027; the browser tests wait for CHECK |
| UP2 | The class list at the desk; deactivating takes a student out of everything at the branch; deleting says first what will happen; removing from classes after a call; filters on Discover and Explore; Find a free time as its own window | `20270117090000_up2_students_left_notice`, on staging and dev | None; four others changed (UP2's section) | done, 2 January 2027; the browser tests wait for CHECK |
| UP3 | | | | |
| UP4 | | | | |
| UP5 | | | | |
| UP6 | | | | |
| UP7 | | | | |
| CHECK | | | | |

## Needs your approval

Nothing. FINAL's four were approved by the founder (UP1, number 8): 1, accountants stay without "Money by payment method"; 2, the Privacy sentence; 3, the reading of `recordCheckIn`; 4, the time limits, and the Owner's menu test now has 6 minutes.

---

## TIDY — A clean project (2 January 2027)

| Item | Status | What to look at |
|---|---|---|
| A1. This log, with FINAL's report | done | FINAL is word for word, except two sentences that pointed at text that is gone |
| A2. What was still open is saved | done | `docs/05` entries 101 to 106, `docs/07` §1.1b |
| A3. Old documents deleted | done | The list below |
| A4. Documents to keep | done | All are there |
| A5. Scripts, gates, CI, links | done | No script, gate or CI step read a deleted file. 204 links and comments became plain words |
| A6. WhatsApp order corrected | done | `docs/14` §1, §2 step 6 and §3; `docs/16` step 10 and the line on what can start now |
| B1. Files that nothing uses | done | Five pictures and two empty folders. Nothing else had the full proof |
| B2. Unused packages | done, none found | |
| B3. Ignored folders emptied | done | `design-review/guide/` is untouched: 251 files before and after |
| B5. Untracked files | done | There are none |

### Deleted

**Documents, 1,681,865 bytes** (19 files): `batch-Y-log`, `batch-Z-log`, `batch-AA-log`, `batch-AA-rules`, `batch-OF-log`, `batch-UI-log`, `batch-GO-log`, `batch-BUGS-log`, `GO-batch`, `BUGS-batch`, `FINISH-batch`, `UI1-overnight`, `UI2-log`, `UI2-approvals`, `LOGO1-morning`, `08-system-audit`, `09-design-review`, `10-offline-discovery`, `12-ui1-security-and-function-check`. There was no other finished prompt or log in `docs/`.

**To read one:** `git show f4753363:docs/batch-BUGS-log.md`, with the name you want.

**Pictures, 3,314 bytes:** `file.svg`, `globe.svg`, `next.svg`, `vercel.svg` and `window.svg` in `public/`. They came with the empty Next.js project on 1 September, and nothing names them.

**Not in git, so gone for good:**

| Folder | Files | Size | What it was |
|---|---|---|---|
| `tmp/` | 23,942 | 5.9 GB | Pictures, videos and logs of old test runs, and scripts used once |
| `design-review/`, without `guide/` | 2,353 | 245 MB | The design review of October |
| `.playwright/`, `.claude/skills/prisma-composer/` | 0 | 0 | Empty folders |

`test-results/` and `playwright-report/` did not exist.

**`docs/`:** 5.32 MB before, 3.67 MB after.

### Nearly deleted, and why not

| What | Why it stays |
|---|---|
| `scripts/family-auto-link-backfill.ts` | No `npm` command, but `docs/02` describes it. A real center may need it once, when the WhatsApp keys go in |
| `scripts/phone-report.ts`, `media-to-cloudinary.ts`, `diagnose-nav.ts` | Each has an `npm` command, and a document tells somebody to run it or describes it. They are small |
| `shadcn`, `tailwindcss`, `tw-animate-css` | The tool `knip` called them unused. `app/globals.css` imports all three |
| `lib/i18n/request.ts` | The same: `next.config.ts` names it |
| `prisma/seed-data/media/student-*.png` | Part of the seed |
| `icon.png`, `logo-full-on-dark.png` in `brand-source/` | The app does not use them, but the prompt says not to touch that folder |
| `docs/06` | `check:design` reads it |

### Decisions

D-TIDY-1 to 5, in `docs/00` §5.1. In short: old logs are read from git; comments in old migrations keep the old names, because a migration that has run is never edited; a tool with its own command stays; old columns have one list (`docs/05`, entry 102); the WhatsApp order.

### Checks

- **Migration:** none. **Assertions changed:** none. **Tests written and not run:** none. Only comments changed in the code.
- `tsc`, `prisma validate` and `npm run build` pass. `eslint`: 0 errors, 86 warnings.
- **Gates that only read files**, all pass: `messages`, `design`, `rtl`, `account`, `public`, `gate-fixtures`, `audit-retention`, `timezone`, `filters`.
- **On a throwaway local Postgres**, all pass: `security` (118 lines passed), `workbooks` (207), `isolation` (95), `parent` (283), `card-layout` (136), because a comment in their scripts changed; and `phone-verification` (193), because it reads `docs/14`.
- **Not run:** `check:cloudinary`. It uploads to the real account, and nothing it reads changed.

### For you

1. **`README.md`: answered and done** (2 January 2027). It was the one of an empty Next.js project. Now it says what KayEdu is, how to run it, and which document to read.
2. **Backlog 101: approved by the founder** (2 January 2027). The old invitation and share-code functions go in a small prompt, not before about 29 January 2027.
3. **Nothing on the site changed.** There is nothing to check by hand, except to read `docs/14` §2, step 6, before Kamal starts at Meta.

---

## UP1 — Saved, seen, and small changes (2 January 2027)

| Item | Status | What to look at |
|---|---|---|
| 1. "Saved" is seen where the person is | done | Save anything on a phone: the message stands above the bottom bar |
| 1b. Backlog 100, messages lost with their row | done, entry closed | A student's **Leave class**; Staff → **Revoke** an invitation |
| 2. "Allow teacher assistants" is gone | done | KayEdu → a branch: no such card |
| 3. Guardian's consent and "Are you under 15?" are gone | done | A student's page; sign-up as a student; `/terms`, `/privacy` |
| 4. A payment starts on the first method of the branch's list | done | Settings → Payment methods: **Move up**, **Move down** |
| 5. Full-screen button for staff and teachers only | done | A student's page does not have it |
| 6. Past 7 days, then **Earlier sessions** | done | A student's Schedule, and the parent's |
| 7. **Join as an assistant**, **Join as premium** | done | Account, as a new student |
| 8. FINAL's approvals | done | `e2e/navigation.spec.ts`: 6 minutes for the Owner |

### How many places (item 1)

Counted by the same tool, before and after. **264 places** in the app send something to the server through the shared hook (266 before; two were deleted with the consent).

| | Before | After |
|---|---|---|
| Said nothing in a toast when it worked | 120 | 15, each with its reason |
| Said nothing in a toast when it was refused | 219 | 2, where the window that uses it says it |
| **Changed: one or both were missing** | **221** | |

The 15 are windows or pages that turn into the result (a code, a temporary password, "Check your email"), a sign-in, or a search. The list with the reasons is `QUIET_SENDERS` in `scripts/design-check.ts`; 44 more calls that are mostly reads are in `DIRECT_CALLS`. An exam's answer keeps its "Saved" beside the clock, because a toast for every answer would cover the questions.

### Decisions

D-UP1-1 to -8, in full in `docs/00` §5.1. Mine, and worth a look:

- **The message is said the moment the answer arrives**, by what sent it, and not by the button. So it does not matter that the button is gone.
- **A question is not an error.** "This student is in another grade" opens its window with no red message.
- **The order of payment methods is the branch's**, one for everybody, and is written to the Audit trail. A method that is off has no place; a new one comes last.
- **Earlier sessions skips empty months:** the arrows go to the next month that has a session.
- **Premium that has ended is an offer again;** premium that starts on a later day is not.

### Migration

`20270116090000_up1_small_changes`, additive: `CenterPaymentMethod.position`, and every branch's `allowTeacherAssistants` is now `true`. On staging and on dev; `check:rls` passes on both, and neither differs from the schema. **Production needs it before the code.** Nothing was dropped: the consent columns and the under-15 answers are on the list of backlog 102, and wait for the lawyer.

### Checks run

- `tsc`, `prisma validate`, `npm run build`: pass. `eslint`: no error; three warnings that were there before.
- `check:messages` 89, `check:design` 458, `check:rtl` 7.
- **On throwaway local databases, all pass.** The 14 named: `assistants` 196, `parent` 277, `people` 317, `account` 227, `student-portal` 379, `payment-methods` 63, `payments` 150, `fast-attendance` 48, `admin` 535, `permissions` 256, `phone-match` 181, `public` 179, `audit-retention` 43, `export` 104.
- And 35 more whose screens or tests changed, among them `private-students` 293, `workspaces` 610, `assessments` 696, `security` 118, `isolation` 95.

New checks: every button of the app (`check:design`, "Every save is seen"); the real hooks run in React with their row, window or page taken away, and the 22 buttons of backlog 100 by name (`check:account`); the order of methods (`check:payment-methods`); the 7 days and the earlier months, as the real pages send them (`check:student-portal`, `check:parent`); the two offers (`check:permissions`).

**How backlog 100 was tried:** the shared hook was really run for a row that goes away, and each of the 22 buttons is checked to use it with both messages. The buttons themselves were not pressed in a browser; five of them now have a line for it in the browser tests.

### Written, not run

- **Browser tests:** `e2e/saved.spec.ts` is new (the message above the bar, focus on the wrong field, the full-screen button, Earlier sessions). Brought up to date: `account-tabs`, `assessments`, `assistants`, `data-export`, `legal`, `navigation`, `owner`, `parent`, `phone`, `student`, `workspace-join-link`, `workspaces`. A refusal is on the page twice now (line and toast), so a test that looked for one of them takes the first.
- **Seed:** Heliopolis starts on InstaPay and Maadi on Cash, with its check in `seed:verify` and its line in "Demo tour". Staging and dev show it after their next wipe and seed.

### Assertions changed

Protected, each by the prompt's OLD → NEW:

| Where | OLD | NEW |
|---|---|---|
| `check:assistants`, `check:admin`, `bug6-cases.ts` | A branch that switched assistants off is closed to them | Always on; the old column changes nothing |
| `check:parent`, `check:assessments` | The parent's portal has one action, the consent | It has none |
| `check:security`, `check:parent`, `check:people`, `check:account`, `bug5-cases.ts` | A guardian's consent is recorded; "Are you under 15?" is asked, kept with the login, and closes the family codes | None of it is asked, written or read (a new check: no code names the columns) |
| `scripts/lib/bug1-cases.ts` | Money out starts on Cash, by name | It starts on the first of the branch's list |

Only how the code is written moved, and the check is as strict: `check:workspaces` (the parent's page asks about a workspace for the room alone), `check:people` ("added, but not to…" has one more value), `check:permissions` (the tabs carry the two offers), `check:audit-retention` (`student.consent` is an old action now, and its sentence stays).

### Please check by hand

1. **On your phone**, in English and Arabic: save something in Settings, and something in a window. The message is above the bottom bar, above the window's buttons and above the keyboard.
2. Press **Save** with a required field empty, far down a long form: the page moves to it.
3. As a student, leave a class. As the Owner, revoke an invitation. The message stays although the row is gone.
4. Settings → Payment methods: move InstaPay up. Reception, Refund, Add expense and Sell a workbook all start on it.
5. As a student and as a parent: Schedule shows 7 days back, then **Earlier sessions**, month by month.
6. Account as a new student shows **Join as an assistant** and **Join as premium**.

---

## UP2 — The desk, leaving and deleting, the contact window, Discover, free times (2 January 2027)

| Item | Status | What to look at |
|---|---|---|
| 1. The class list at the desk | done | Reception → **Start attending**: the people are under the scan field |
| 2. Deactivating takes a student out of everything at this branch | done | A student's page, and Students → select several |
| 3. Deleting says first what will happen | done | A student's page and a teacher's page, the card at the bottom |
| 4. The contact window | done | Follow up → **Contact** → **Will not come** |
| 5. Discover and Explore | done | A branch's page and a teacher's page, signed in and not |
| 6. Find a free time | done | Schedule → **Find a free time** |

### What deactivating did before (item 2)

| | Before | Now |
|---|---|---|
| One student | Only `active = false`. No audit row | `deactivateStudents` (`lib/db/student-leaving.ts`), one transaction |
| Many | The same, with a `student.deactivate` audit row | The same function |
| Places in classes, upcoming bookings, waiting requests | All stayed, both ways | Ended, cancelled, declined |

### Decisions

D-UP2-1 to -6, in full in `docs/00` §5.1. Mine, and worth a look:

- **Whoever was deactivated before UP2 keeps the places they had.** Nothing old was changed. Staff remove them from a class, or activate and deactivate them again.
- **A deactivated student cannot be checked in.** The desk asks again on the locked record, so it holds when two people work at the same moment.
- **Each teacher gets one notice; whoever pressed is not told.** A place in a finished class ends without a word.
- **A teacher is also held by settlements and workbooks**, and the page says which and how many.
- **If something is recorded after the page was drawn,** Delete refuses, changes nothing, and says why.
- **The last contact's note is now on the Follow up row**, as the prompt's own example shows. The same people could already read it on the student's page.
- **The filters of a branch and of a teacher only take away** from what the listing rules let the page read. So an unlisted branch can be neither offered nor shown.
- **Find a free time:** morning is until 12, afternoon until 5, evening after. **Copy** copies what is on the screen.

### Migration

None was expected; there is one. `20270117090000_up2_students_left_notice` adds one value to the list of notices, for the teacher's "left your classes". It changes no row. On staging and on dev; `check:rls` passes on both, and neither differs from the schema. **Production needs it before the code.**

### Checks run

- `tsc`, `prisma validate`, `npm run build`: pass. `eslint`: no error; the same three warnings as before.
- `check:messages`, `check:design`, `check:rtl`, `check:audit-retention`, `check:gate-fixtures`: pass.
- **On throwaway local databases, all pass.** The 15 named: `reception` 143, `people` 336, `private-students` 293, `enrollment` 177, `follow-up` 126, `required` 111, `payments` 150, `student-portal` 383, `public` 179, `teacher-portal` 164, `notifications` 362, `filters` 46, `isolation` 95, `permissions` 256, `schedule` 107.
- And six more that read the changed code: `security` 118, `fast-attendance` 48, `session-lifecycle` 196, `approvals` 244, `workspaces` 610, `parent` 277.

**The cases the prompt asked for** (`scripts/lib/up2-cases.ts`), all pass:

| Case | Where |
|---|---|
| Two people press the same row: one attendance, one payment | `check:reception` |
| Deactivated while the desk checks them in, 4 times at the same moment | `check:people` |
| Deactivated at one branch, active at another | `check:people` |
| Delete pressed when a payment arrives, 4 times | `check:people` |
| Removing from two classes when one has just ended | `check:follow-up` |
| A contact without the right to manage classes | `check:follow-up` |
| A filter never shows an unlisted branch | `check:filters`, `check:student-portal` |

### Written, not run

- **Browser tests:** `e2e/schedule.spec.ts` now expects the finder as a window on every screen. The new screens have no browser test of their own, and nobody has looked at them in a browser yet.
- **Seed:** the demo's inactive students leave their classes the new way, and Adam Rizk did not answer twice. "Demo tour" has the lines, and `seed:verify` two new checks. Neither the seed nor these two checks were run. Staging and dev show it after their next wipe and seed.

### Assertions changed

| Where | OLD | NEW | By |
|---|---|---|---|
| `check:follow-up` | "Stopped" names the classes, and removes nobody | Every answer but Will come offers the classes, to whoever may manage them; others see nothing | The prompt's OLD → NEW |
| `check:follow-up` | A Follow up row carries no note | It carries the last contact's note; still never a phone | Item 4's own example |
| `scripts/lib/add7-cases.ts` | What Delete for many plans, exactly | The same, and what each student leaves | Item 3 |
| `check:reception` | The desk's code has no router at all | It never goes to another page; it may refresh its own list | How the code is read |

None is about money, permissions, keeping branches apart or the audit trail.

### Please check by hand

1. **Reception, on a computer with the scanner:** Start attending, scan three cards one after the other. The scan field is ready after each, and the count goes up.
2. **Reception, on a phone:** filter the list, press a name, take the payment. They move to the end with Present or Late.
3. Deactivate a student who is in two classes. The window names them first; the teacher has one notice. Activate again: the classes do not come back.
4. Students → select several, some with history → **Delete**. The window has the number of each kind.
5. A student with payments, then a teacher with sessions: the card says why they cannot be deleted, and the button is **Deactivate**.
6. Follow up → **Contact** → **Will not come** → tick one class → **Remove from 1 class**. Then look at a row that was contacted before.
7. Discover and Explore, in English and Arabic: press a branch's name on a class; filter inside a branch; open a teacher's page.
8. Schedule → **Find a free time**, on a phone and a computer, light and dark: jump to a day, press a time, close New session. The results are as they were.
