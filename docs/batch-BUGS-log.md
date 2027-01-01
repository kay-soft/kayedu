# Batch BUGS — the team's bugs

- Started: 27 Dec 2026
- Branch: dev

The prompts are in `docs/BUGS-batch.md`. Each one appends its own section at the end of this log with the template below, and updates its row in "Summary". Decisions are recorded as D-BUG<n>-<k>, here in short and in full in `docs/00-master-product-spec.md` §5.1.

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
5. Still open from before: number 5 of "Needs your approval" below, about old code that no screen uses.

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
- **The day after the seed** some strict checks of SEED's section cannot pass. With the clock held on the seeded day, 39 passed and 5 failed: two because of the held clock, two because at 23:59 no session is left that day, one because of a seed mistake, fixed.
- The output of every run is in `tmp/final/` on Kayyali's computer, and is not in git.

## Summary

| Prompt | Notes | What changed (one line) | Migration | Protected assertions changed | Status |
|---|---|---|---|---|---|
| BUG1 | 1, 6, 9 | Money that goes out keeps its payment method; Analytics, the receipt, the slip and the export show it | `20261229120000_bug1_payment_methods` | None | done |
| BUG1B | Backlog 90 | A wrong payment method is corrected on any recorded money, with its history; nothing else on it moves | `20261230120000_bug1b_method_corrections` | None | done |
| BUG2 | 2, 3, 4, 10 | Busy rooms are red and say when they are free; a changed joining option answers the waiting requests; warnings go when their cause is changed; no cap on bookings | None | The booking cap (allowed, OLD → NEW 1), and which declines start the 7-day wait (allowed by the founder's answer) | done |
| BUG3 | 5, 7, 8, 11, 12, 13, 14, 15, 16 | Grade and system warnings for staff and students; a linked account takes the center's details; 2 parents; a one-time code is always shown; a faster desk | `20261231120000_bug3_students` | At most 3 parents → 2 (allowed, OLD → NEW 1) | done |
| BUG4 | 17, 18, 19, 20, 21, 22, 23, 24 | Several catalog entries at once; a center asks KayEdu for a missing one; a new Owner by a link; Suspend as a button; Explore and Discover list the same branches; the Audit trail in words, without KayEdu's visits | `20270101120000_bug4_catalog_requests_owner_change` | ONBOARDING is listed (allowed, OLD → NEW 1); Discover shows an unlisted branch to its own students only (note 22, "After the review") | done |
| BUG5 | 25, 26, 27, 28, 29, 30, 31, 32 | A teacher adds and removes students in their own classes, never with money; a session's own page for students and parents; the cut and both notes in a session's details; Sessions → Requested; a notice for every answer | `20270102090000_bug5_teacher_adds_students` | Staff no longer write the note for students (allowed, OLD → NEW 2); a third action registers students (allowed, OLD → NEW 1). Follow-up: the parent's schedule may hide a private class's room; the money rule is as strict (approved) | done |
| BUG6 | 39, 40, 41 | KayEdu's packages in one file, a Plans section and a Contact us page that stores nothing; making exams and homework needs premium, with everything already made kept; 25 workspaces with premium, 100 with a yearly plan | `20270103090000_bug6_premium_plan` | Exams in center classes are no longer free; the workspace limit; the premium price (allowed, OLD → NEW 1, 2, 3); then the three founder decisions in "BUG6 follow-up" | done |
| BUG7 | 33, 34, 35 | Exam sessions beside revisions, with their own cut; an online exam only for whoever is checked in; orange exams on the calendars; an exam screen that keeps its time and its buttons in place | `20270104090000_bug7_session_kind_exam`, `20270104090100_bug7_exam_session` | A session may be an Exam; an attached exam opens by check-in, not enrolment (allowed, OLD → NEW 1, 2) | done |
| BUG8 | 36, 37, 38 | Short session lists with a date and a class filter; a registration link for 1 or 7 days; a private student's own page; That's me and My child ask about private classes too, with no new invitations or share codes; Earnings in parts that add up | None | A private student also joins by That's me; a workspace asks too; a link lasts 1 or 7 days (allowed, OLD → NEW 1, 2, 3); and the test BUG1B proposed was renamed | done |
| BUG9 | 42, 43, 44 | The final logo, chosen by its background, and every icon made from it; Add to home screen in Account for everyone; Account in tabs, with only the person's own | None | None. Only the logo's own checks in `check:design` (allowed, OLD → NEW 1) | done |
| BUG10 | The founder's plan of 27 Dec 2026, in place of the offline desk | A page **Schedule** above Sessions: nine days, every room, every free time; a free time opens New session filled in; Find a free time and Copy free times; Things to look at; the week printed for the wall | None | The center menu gains Schedule (allowed, OLD → NEW 1) | done |
| SUB | Asked for in the chat, 29 Dec 2026 | Prices the admin sets, one kind of offer, Give a subscription, plan buttons, no more false "Sign in" | `20270105090000_plan_prices` | The free first month and "prices in a file only" are gone (asked for, OLD → NEW 1) | done, committed `516b4ca` |
| SUB2 | Asked for in the chat, 29 Dec 2026 | A receipt for every payment, proof and notes kept with it, Remind on WhatsApp, Ending soon, a free trial for one center | `20270106090000_payment_receipts_proofs_trial` | None. Only the count of billing actions, 8 → 10 | done |
| FIX1 | `docs/FINISH-batch.md`, items 1 to 5 (6 was empty) | Staging caught up; a student never sees a private class's room; new hours say that the online exam stays, and its teacher is told; adding a student warns about what they already have at that time | `20270107090000_fix1_exam_times_kept` | A clash with the student's other classes is asked, for this branch only; approvals 4 and 6 (allowed) | done |
| ADD1 | `docs/FINISH-batch.md`, ADD1 | Notebook homework: given in a class session, checked in the next with one answer for each student; Before this session; the student and the parent see their own; a permission Check homework; free | `20270108090000_add1_notebook_homework` | The permission lists gain Check homework, the export one sheet (allowed); approval 7 | done |
| ADD2 | `docs/FINISH-batch.md`, ADD2 | A parent is told of an absence, a homework not done, a result and a changed session, with four switches; a teacher is told once when their homework or exam closes; in the app only | `20270109090000_add2_parent_notices` | "Nothing is sent when it is ticked" is now "one kind of notice, to a parent" (allowed) | done |
| ADD3 | `docs/FINISH-batch.md`, ADD3 | A page **Follow up**: whom to call today and why; one Contact window with this branch's own numbers and ready messages, opened wherever staff see a student; Absent and Tell the students on a session's page; Contacted, with a history; the app sends nothing | `20270110090000_add3_follow_up` | None. Only the lists the prompt names: the center's menu, the permission lists and the export gained it (allowed) | done |
| ADD4 | `docs/FINISH-batch.md`, ADD4 | **Report for the parent**: one A5 page in Arabic or English, printed or as a picture, with attendance, notebook homework and only the scores the parent could see; from a student's page, for a whole class, in a private workspace, and by the parent from Performance; nothing is stored | None | "Centre staff never read an exam's score" is now "only on this report, and only a score the parent could see" (allowed) | done |
| FIX2 | `docs/FINISH-batch.md`, FIX2 | Hard limits on WhatsApp codes behind one gate; the day's codes, notices and **Stop all codes** for KayEdu; the robot check before every code; the parent's report reads the whole last month | `20270111090000_fix2_code_limits` (**on dev before staging, by mistake**: see the section) | The limits of D-GO2-2, Cloudflare down, and the window for this one report (all allowed); one count, 8 → 9 admin actions | done |
| ADD5 | `docs/FINISH-batch.md`, ADD5 | **Required to enter the next session**: a switch on a class's online homework and exams; whoever did not do it is pointed out at check-in, with Let in anyway and Not let in; the teacher sees the numbers and the names; an absence after "not let in" says why everywhere | `20270112090000_add5_required_to_enter` | "Nothing changes once a student has started" (except this switch), "branch staff read nothing about an exam" (the title, and done or not) and the parent's "was absent" (all allowed); one count, 2 → 3 | done |
| ADD6 | `docs/FINISH-batch.md`, ADD6 | A premium teacher brings **their own private students** to a branch that allows it: by hand, from their lists, from Excel or by a link. The branch gets a name, a grade and a system, never a phone, an email or a parent, and works with them as with any other student. **Not on `main` without ADD7** | `20270113090000_add6_private_students` | The five the prompt names (all allowed); the count of request lists, 4 → 5 | done |
| ADD7 | `docs/FINISH-batch.md`, ADD7 | Private students, part 2: the teacher's number asks "Is this you?" and "Is this your child?"; Contact and **My private students** for the teacher; the student becomes the center's own only by a contact the center gets itself, and the teacher is not told; filters and many-at-once on the Students page; one test opens every page, file and action and looks for the numbers. **On `main` together with ADD6** | `20270114090000_add7_private_accounts` | The three the prompt names (allowed); one case of ADD6's own gate (approved at FIX3) | done |
| ADD8 | `docs/FINISH-batch.md`, ADD8 | **Fast attendance**: names only, at the desk, for people who come once. They pay through the same payment writer and take a seat, and are in no list, search or count of students. **Quick session** makes today's one-time session in one window, also for a new teacher with a name only | `20270115090000_add8_fast_attendance` | The two the prompt names (allowed) | done; ten of the older gates were run at FIX3, the rest wait for FINAL |
| FIX3 | Asked for in the chat, 31 Dec 2026 | **One delete rule for students**: Delete on one student's page counts the same history as Delete for many. Ten older gates run after ADD8, the money ones first: no money bug found | None | None, beyond ADD7's approval 1 | done |
| SEED | `docs/FINISH-batch.md`, SEED | **Bright Path Center**, a full center only for showing: two branches, three months behind it, three weeks ahead, an example of every feature, twelve accounts. `seed:verify` opens every page of each one and finds none empty. No app code changed | None | Counts of the whole platform only (allowed): ten in `seed:verify`, two lines of `e2e/student.spec.ts` | done; on staging since 31 Dec 2026 |
| FINAL | `docs/FINISH-batch.md`, FINAL | **The one full check, on staging:** migrations, the seed, every gate and every browser test. Three small app bugs fixed: two messages that never showed, and one Arabic name on two buttons | None | Three, in "Needs your approval (FINAL)" above | done, 1 Jan 2027 |

## Needs your approval

1. **BUG1B, a test's name that is no longer fully true. Approved and done** (at BUG8, 28 Dec 2026): only the name changed, the check itself is as it was.
   - File and test: `scripts/workspaces-check.ts`, "The hidden method is listed nowhere: no workspace screen or action reads or offers payment methods (static)".
   - Why: in a teacher's private workspace, a refund from before BUG1 says "Not recorded". It can now be given its method, so the dialog there offers Cash, the workspace's one method. Recording a payment, a sale or a refund still offers none.
   - New name: "The hidden method is offered nowhere when money is recorded in a workspace; only Change payment method lists it (static)". The check itself stays as it is.

2. **BUG4, another name that was no longer fully true. Approved and done** (27 Dec 2026): only the name changed, the check itself is as it was.
   - File and test: `scripts/public-check.ts`, "a guest's teacher photo needs a listed class there (no probing who works where)".
   - Why: a public profile now opens with no open class (note 23), and shows the teacher's photo. So a guest may load exactly that photo too, while the profile is not hidden. Any other photo still needs a listed class or revision there.
   - New name: "a guest's teacher photo needs a listed class there, or is the one on the teacher's own public profile (static)". The new rule has its own tests in `check:student-portal`.

3. **BUG5, a private class's room on the parent's pages. Approved and done** (28 Dec 2026): a parent sees that room nowhere now.
   - File and test: `scripts/workspaces-check.ts`, "AA14 (A2): …never another student's, and nothing of it at a branch or in another workspace (centerId-scoped)", its last condition.
   - What changed: the parent's schedule may ask "is this a private class?" to hide the room, and for nothing else. The money rule is as strict as before. The old and new text, and the proof, are in "BUG5 follow-up" at the end.
   - Correction: this entry said that the student never sees that room. That is true for their own classes, not for number 4.

4. **A student sees a private class's room on a single session they booked. Approved and done** (at FIX1, 29 Dec 2026): a student sees that room nowhere now, and a test like the parent's checks it.
   - What it was: on the student's own schedule and calendar, a booked single session in a private class showed the internal room's name. It had been so since AA10 (19 Dec 2026), when those bookings were added to both pages. The sessions of their own classes and the session page already hid it.

5. **BUG8, old code that no screen uses any more.** Nothing was removed; this is a proposal.
   - What: the functions behind Invite again, Cancel invitation and Share code (`inviteWorkspaceStudentAgain`, `cancelWorkspaceInvitation`, `createWorkspaceShareCode`), and later the invitation card on the hub and the page `/workspace-join`.
   - Why they are still there: codes and invitations already sent must work, and the tests use these functions to make such old ones. A share code lives 7 days; an invitation waits until it is answered.
   - Proposed: remove the three functions in a small prompt a month after the release, and the card and the page once no invitation is waiting.

6. **BUG4's new price name, in the browser tests. Approved and done** (at FIX1, 29 Dec 2026): the six lines look for `Cut.price`, and what they check is the same. They are written, not run: BUG-FINAL runs them.
   - What: BUG4 renamed the price field ("Price per session" → "Price a student pays for one session"). Six lines of the browser tests still looked for the old name: `e2e/manager.spec.ts` (lines 128, 360, 469, 503), `e2e/support/live-session.ts` (46) and `e2e/workspaces.spec.ts` (181).

7. **BUG10's printed week, and a test that counts the prints with a room. Approved and applied** (at ADD1, 29 Dec 2026): the test names the three prints that may show a room, and `check:parent` passes (269, none failed).
   - File and test: `scripts/lib/bug5-cases.ts`, "…and no other print reads a room", run by `check:parent`. It had failed since BUG10 (`06d5447`): it expected exactly two prints that read a room, a session's sheet for the branch and for its teacher, and BUG10 added **Print the week**.
   - Now: exactly these three files, by name: `(print)/sessions/[id]/print`, `(print)/teacher/sessions/[id]/print` and `(print)/schedule/print`. A fourth, or a different one, fails.
   - Nobody sees a room they should not: FIX1's test opens the printed week as a parent and as a student, and it opens for neither.

## Log template (append one section per prompt)

```
## <ID> — <title>
- Status: done | stopped (why)
- Notes: <a table: note, done / partly / not done, the cause in one line, what to look at>
- What changed: <3-8 bullets, in terms a user would see>
- Decisions taken (D-<ID>): <numbered — every choice the prompt left to the agent>
- Migration: <folder name> — applied to staging and dev | none
- Seed: <what was added or changed> | none
- Student pages: <questions to the database, before and after> | none changed
- Checks run: <command -> result>. Not run: <list and why>
- Tests written: <run, and "written, not run">
- Assertions changed: <file: old -> new, and why> | none
- Docs changed: <list>
- Manual checks: <numbered, EN + AR, light + dark, 375px + 1366px>
- For review: <anything to look at>
```

---

## BUG1 — Where the money is, by payment method

- Status: done.
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 1. Where is my money, by payment method | Done | Only money that came in (payments, workbook sales) kept its method. A teacher's pay, a refund, an expense and a workbook payout had no place for one, so "what is left" could not be worked out | Analytics → Money by payment method; Pay teacher; the slip; a session's receipt |
| 6. The same booklet three times on a receipt | Done | The receipt wrote one name for each sale, and three copies bought one by one are three sales | A session's receipt, on screen and printed |
| 9. Price arrows move by 0.01 | Done | The fields had `step="0.01"`, written so that 250.50 is accepted; the browser also uses it for the arrows | Any price field: New class, New session, Add expense, the branch's cut |

- What changed:
  - **Pay teacher, Pay all and Mark paid ask how the teacher was paid.** One method for all of it (Cash to start), or a split. With two methods, typing one amount fills the other. Parts that do not make the exact amount are refused, on the screen and again on the server.
  - **The slip shows it**, the branch's and the teacher's own: "Cash 10,000 + InstaPay 20,000".
  - **Refund, Add expense and Pay teacher on a workbook ask for one method**, on Cash to start. Their lists show it.
  - **Analytics has "Money by payment method"**, for whoever sees profit today: each method's money in, money out and what is left, with a total that equals the figures above it. It follows the period, the teacher and Whole Management.
  - **A session's receipt shows each student's method** beside what they paid, on screen and on paper.
  - **"Physics booklet (3)"** instead of the name three times. The same booklet at another price is its own line, with the price.
  - **Price arrows move by 1 EGP** and stop at 0. 250.50 can still be typed.
  - **The owner's export** shows the method of every settlement, expense and refund, and has two new sheets: what teachers were paid for workbooks, and money by method.
  - What was recorded before today says **"Not recorded"**. No existing row was changed.
- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: a settlement has parts, also when it is one method; the others have one method. Empty means "Not recorded".
  - 2: exact to the piastre; no method twice, no part of 0, ten at most.
  - 3: Pay all fills the sessions oldest first and uses the methods up in the order typed. No rounding.
  - 4: the forms start on Cash. The server never chooses. Mark paid on an older settlement asks too. A teacher's workspace refunds in Cash, its only method.
  - 5: a receipt line is one buyer, one product, one price. Voided sales and people who are not students are never joined. The session's student list keeps a line per sale, because each has its own Void.
  - 6: each kind of money counts on the day it already has on Analytics.
  - 7: a line is the name as it was at the time. After a rename there are two lines.
  - 8: the same form sent twice pays once; with another method it is refused.
  - 9: a paid settlement's parts are final. The audit rows did not change.
  - 10: the export's two new sheets. Its "Settlements paid" total keeps its old rule.
  - 11: one component for every money field.
- Migration: `20261229120000_bug1_payment_methods`, applied to **staging, then dev**. One new table (row-level security on), and two empty columns on three tables. No row was changed, so there are no counts to give. Afterwards both databases equal the schema. The code now on Vercel does not know the new columns and keeps working: its `check:settlements` and `check:analytics` passed on the new structure. What the team records there until the next merge will read "Not recorded".
- Seed (updated, not run): workbook payouts, expenses and the last three weeks of settlements have methods, some of them split. Older ones have none, to show "Not recorded".
- Student pages: none changed. Analytics asks one more question per branch.
- Checks run:
  - `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: pass.
  - On a throwaway local database, the gates of the prompt: `check:payments` 137, `check:settlements` 116, `check:analytics` 88, `check:payment-methods` 45, `check:workbooks` 181, `check:workspaces` 550, `check:permissions` 149, `check:security` 96, `check:export` 89: none failed.
  - Also, because this touches them: `check:rls`, `check:isolation` 64, `check:session-lifecycle` 183, `check:branches` 68, `check:visibility` 68, `check:admin` 409, `check:approvals` 205, `check:phone-match` 139, `check:class-periods` 152, `check:assistants` 196, `check:teacher-portal` 85, `check:account` 149, `check:public`, `check:timezone` 84, `check:audit-retention`, `check:gate-fixtures`: none failed.
  - **The new tests catch what they are for:** eight rules were broken on purpose, one at a time (the sum not checked, the wrong order in Pay all, voided money counted, and so on). A test failed each time.
- Not run: `check:all`, e2e, the seed, and no gate on staging or dev (the rules of the batch). Nothing was looked at in a browser: that is the list below.
- Tests written:
  - Run: `scripts/lib/bug1-cases.ts`, used by five gates, with every case the prompt asks for: the export's method totals equal Analytics; parts a piastre off are refused; Pay all divides to the piastre; the method totals equal the page's; an old row reads "Not recorded"; the same form sent twice pays once. Three new lines in `check:design` for the arrows.
  - **Written, not run:** `e2e/manager.spec.ts` (a new expense says Cash), `e2e/accountant.spec.ts` (the new section is there), `e2e/receipt.spec.ts` (ten students, ten methods; the slip of an old payout says "Not recorded"). No existing spec became wrong: every form starts on Cash.
- Assertions changed, old → new:
  - `check:export`: "every sheet is there" 11 → 13 sheets. The prompt asks for the new ones. Not a protected one.
  - `check:security` SEC-50: the sample expense now has a method, so that the wrong **date** is still what refuses it. The assertion is the same.
- Docs changed: `docs/00` (§4, §5.1), `01`, `02` (§2, §4, §13), `03`, `04` (§5, §11.43, §14.4), `05` (89 and 90 new), `CLAUDE.md` (rules 2 and 10), this log (new). The Privacy page and `docs/13` did not change: nothing new is kept about a person.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. As an owner, open Settlements → **Pay teacher** on a session. Expected: "Paid with" on Cash. Press **Split over several methods**, type an amount for one. Expected: the other fills itself, and the line says "Adds up to …".
  2. Change one amount by 0.01 and confirm. Expected: refused, and the dialog keeps what you typed. Correct it and confirm. Expected: Settled.
  3. **Print slip**. Expected: both methods with their amounts. Open the same slip as the teacher. Expected: the same.
  4. **Not settled only → Pay all** for a teacher with several sessions, with a split. Expected: all are settled, and the slips' parts add up to what you typed.
  5. In a live session, refund a student who paid by InstaPay. Expected: "Given back with" starts on Cash. On Refunds the row says how it was given back.
  6. Add an expense by InstaPay, and pay a teacher from a workbook's page. Expected: both rows show the method.
  7. Open **Analytics** for that day. Expected: "Money by payment method", below the money cards and the workbooks. Add up the Left column by hand. Expected: the Total. Sessions less refunds is the Collected card.
  8. Choose last month. Expected: a last line "Not recorded", with the teacher pay, refunds and expenses from before today.
  9. As a manager without the profit permission, open Analytics. Expected: no such section.
  10. Sell a student the same booklet three times in one session, and once more after changing its price. Open the receipt and print it. Expected: "(3)" once, and one line with the other price. Beside each amount, the method.
  11. In New session and Add expense, press the arrows of the price. Expected: 1 EGP a press, never below 0. Type 250.50 and save. Expected: accepted.
  12. Settings → **Data export**, last week. Expected: the "Money by method" sheet equals Analytics for the same week.
- For review:
  1. **The day.** Teacher pay counts on the **session's** day, not the day you handed it over, because every figure on Analytics works that way and the totals must be equal. If you pay Thursday's teacher on Saturday, it shows on Thursday. A second view by the day money moved is backlog 89.
  2. **A wrong method on a paid teacher cannot be corrected**, because a paid settlement is final. Backlog 90 has the correction, if you want it. A wrong expense can be voided and added again.
  3. **Renaming a method makes two lines** on Analytics for a period that has both names.
  4. For whoever runs the gates locally: the throwaway database must be on UTC, like Supabase (`ALTER SYSTEM SET timezone='UTC'`). On Cairo time, two cases of `check:payments` and one of `check:export` fail, with the old code too.

---

## BUG1B — Correct a wrong payment method

- Status: done. BUG1 was already committed (`f230ad8`) when this started, and the tree was clean.
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| Backlog 90: a wrong method on recorded money could not be corrected | Done, for all six kinds of money | BUG1 froze the method with the amount, and a closed session and a paid settlement refused every change | **Change payment method** on a session's student list, Refunds, Expenses, Settlements and a workbook's page; the line under "Money by payment method" on Analytics |

- What changed:
  - **Change payment method** on every recorded amount: a student's payment, a workbook or codes sale, a teacher's pay (one method or a split), a refund, an expense, a workbook payout. Also after the session is closed and the teacher is paid. Not on a voided one.
  - **Only the method moves.** The amount is shown and cannot be typed. A teacher's new split must make the same total, to the piastre.
  - **"Not recorded" can be given its method** the same way. Nothing is chosen for you.
  - **A short reason is required**, and every change stays on the record: "Corrected: Cash → InstaPay", who, when and why.
  - **Receipts and slips**, the teacher's own too, print the method it has now and "(Corrected)".
  - **Analytics** says under "Money by payment method" how many methods were corrected in that money, and opens the list. No total changes.
  - **The Audit trail** shows each correction with both methods. **The owner's export** has a sheet with all of them.
  - **A new permission, "Correct a payment method"**, on for Owner, Manager, Accountant and Receptionist at every branch, old and new. An Owner can switch it off for the others.
- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: the record itself always says the method it has now, so every screen, print, sum and export reads one answer. What it said before is in its corrections. The database writes the old method into a correction by itself.
  - 2: the database refuses a method changed without a correction, any recorded amount changed, any change to a paid settlement, and a correction edited or deleted.
  - 3: the same form sent twice corrects once. If someone else was faster, yours is refused and shows the method it has now.
  - 4: the new permission is never enough alone. By default a receptionist corrects payments and sales, an accountant only expenses, an Owner and a manager all six. A record outside your data window is not found.
  - 5: the reason is up to 200 characters, on the correction only. The audit row has ids and amounts, and is kept 5 years.
  - 6: staff see the history on the record. A branch's teacher, a student or a parent does not.
  - 7: when a new branch cut records a payment again (AA6), its corrections go with it. Without this it would have gone back to the wrong method.
  - 8: Analytics counts the corrections of the money it shows, on that money's own day, without voided money.
  - 9: one new sheet in the export.
  - 10: a refunded payment is corrected on Refunds, where both methods are side by side. An old settlement for a whole period is corrected under Older settlements.
- Migration: `20261230120000_bug1b_method_corrections`, applied to **staging, then dev**. Two new tables (row-level security on), no new column on an older table. **No money row changed:** the counts and a fingerprint of every payment, sale, refund, expense, payout, settlement and claim are the same before and after, on both. The only rows it added are the new permission's:

| | Permission rows before | After | Added |
|---|---|---|---|
| Staging | 2,200 | 2,300 | 100 (25 branches × 4 roles) |
| Dev | 528 | 552 | 24 (6 branches × 4 roles) |

  Afterwards both databases equal the schema.
- **The code now on Vercel keeps working with it.** The code of `main` was run with its own database client against the new structure, 11 gates: payments, settlements, analytics, payment methods, workbooks, permissions, session lifecycle, assistants, export, admin and workspaces. None failed.
- Seed: none needed. A new branch gets the permission from the code's own list.
- Student pages: none changed. Analytics asks one more question per branch; a session, Refunds, Expenses, Settlements and a workbook's page ask one to three more each.
- Checks run:
  - `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: pass.
  - On a throwaway local database, the gates of the prompt: `check:payments` 150, `check:settlements` 128, `check:analytics` 100, `check:payment-methods` 52, `check:workbooks` 186, `check:workspaces` 555, `check:permissions` 162, `check:security` 96, `check:isolation` 68, `check:session-lifecycle` 190, `check:assistants` 196, `check:export` 96, `check:audit-retention` 26: none failed.
  - Also, because this touches them: `check:admin` 410, `check:rls`, `check:branches` 68, `check:visibility` 68, `check:approvals` 205, `check:timezone` 84, `check:teacher-portal` 85, `check:assessments` 563: none failed.
  - **The new tests catch what they are for:** eight rules were broken on purpose, one at a time (two people at once, the data window, a voided row, the history lost on a new cut, the reason in the audit row, and so on). A gate failed each time.
- Not run: `check:all`, e2e, the seed, and no gate on staging or dev (the rules of the batch). Nothing was looked at in a browser: that is the list below.
- Tests written:
  - Run: `scripts/lib/bug1b-cases.ts`, used by ten gates, with every case the prompt asks for: each kind of money before and after closing; a split pay changed to one method and back; parts a piastre off; every amount identical before and after; Analytics and the export agree and their totals do not move; a voided row; another branch's row and another branch's method; a receptionist with the permission off, by page and by direct call; support mode; two at once; the same form twice.
  - Written, not run: none. No e2e spec became wrong: the button is new, and the receipt keeps its shape.
- Assertions changed, old → new:
  - `check:export`: "every sheet is there" 13 → 14 sheets. The prompt asks for the new one. Not a protected one.
  - `check:admin`: the list of money refused in support mode is read from this migration, where the database function was last replaced, not from AA6's. The assertion is the same.
- Docs changed: `docs/00` (§3, §4, §5, §5.1, §7), `01`, `02` (§2, §4, §6, §11, §13), `03`, `04` (§5, §11.43, §11.66 new, §14.4), `05` (90 closed; 89 stays), `06`, `13` (one line of the table), `CLAUDE.md` (rules 2 and 7), this log. The Privacy page did not change: it already says that payments are kept, how one was paid is part of it, and nobody new sees it.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. As a receptionist, open a **closed** session where someone paid in cash → the student's ⋮ menu → **Change payment method**. Expected: "Recorded now: Cash", no method chosen, the amount not editable. Choose InstaPay, write a reason, confirm. Expected: InstaPay on the row, and under it "Corrected: Cash → InstaPay", with your name, the time and the reason.
  2. Print that session's receipt. Expected: "InstaPay (Corrected)", the same totals.
  3. As an owner, **Settlements** → a Settled session → **Change payment method** → split it over two methods, one amount 0.01 off. Expected: refused, and nothing you typed is lost. Correct it. Expected: saved, still Settled. Open the slip, then the same slip as the teacher. Expected: both parts and "(Corrected)".
  4. Change that split back to one method. Expected: two lines of history, the older first.
  5. On **Expenses**, an old expense that says "Not recorded": give it its method. Expected: "Corrected: Not recorded → …".
  6. On **Refunds**, change the method of a refund, then of the payment it returned. Expected: each has its own history.
  7. On a workbook's page, change a sale's method and a teacher payment's. Expected: the same. A voided sale has no button.
  8. Open **Analytics** for those days, before and after one correction. Expected: every total is the same, and only two lines of "Money by payment method" moved. Under it, the number of corrections. Open the list. Expected: the same number.
  9. Open the same payment in two windows, change it in one, then in the other. Expected: the second is refused and shows the new method.
  10. As the Owner, Settings → **Permissions**: switch "Correct a payment method" off for Receptionist. Expected: the button is gone for them, and the history stays.
  11. As an accountant, open Expenses. Expected: the button is there. On a workbook's page they have none.
  12. Settings → **Data export**. Expected: the sheet "Corrected payment methods", and "Money by method" equal to Analytics.
- For review:
  1. **Which corrections Analytics counts.** The line counts the corrections of the money in the table, on that money's day. If you change a December payment in January, it is on December's page. By the day it was made, it is on the Audit trail. Tell me if you want the line by that day instead.
  2. **A branch created on Vercel before the merge** does not get the new permission, because the old code does not know it. Its Owner can switch it on under Settings → Permissions. No branch that existed today is affected.
  3. **A workbook sale can still be voided after its session is closed**, from the workbook's page. It was like this before, and I did not change it. The session's page does not offer it.
  4. **A receptionist can read the reason** a manager wrote for a correction, if they can open that record.

## BUG2 — Sessions, rooms and joining

- Status: done. BUG1B was already committed (`d98aa58`) when this started, and the tree was clean. BUG2 is committed (`fc1bb7f`); the founder's answer on the 7-day wait came after it and is a second change, marked "(after)" below.
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 2. Busy rooms in red | Done, on the staff and the teacher side | Only the teacher's room list said which rooms are busy. Staff were told after choosing a room, and nobody was told when it is free again | The room field in New session, Reschedule, Edit rooms, New class, Edit class, and a teacher's Request a class, Request a session and Reschedule |
| 3. Changing the joining options clears the waiting requests | Done, for a class and for a revision | The options were only read when a student asked. Nothing looked at the requests already waiting | **Edit class** → Joining; **Online booking** on a revision's page |
| 4. A warning that stays after the problem is fixed | Done, in every form that warns | A form kept showing the last answer until the next Send, whatever was changed in between. A slow check could also replace a newer one | Any form with a clash, hours, seats or grade warning |
| 10. Remove the two booking caps | Done | Not a bug | Edit class → Joining; New session → a revision |
| (after) Switching an option off starts no 7-day wait | Done, for a class, a single session and a revision | The option declined each request with the same function as a person, and that function always starts the wait | A student's notifications and My requests, after an option is switched off |
| (after) Two answers to one request at the same moment | Fixed | An answer checked that the request was waiting, and then wrote without looking again, so the second one could replace the first: a wait started on a request that was only closed, or a declined student enrolled | Nothing to see; the tests force it |

- What changed:
  - **Every busy room is red before you choose one**, and again when the date, a time or the length changes. The session itself does not count, and rooms used together do.
  - **A red room says when it is free:** "Free from 3:00 PM", today with "in 2 h", or "Not free for the rest of the day". **Use this time** puts that time in the form and keeps the length.
  - **Changing how students join answers the waiting requests**, after one confirmation: "This will approve 5 requests to join the class." Needs approval → Instant approves, the oldest first. Off declines. What cannot be approved stays waiting, and you see how many and why. Each student gets a notice.
  - **(after) A request declined because an option was switched off starts no wait.** The student can ask again as soon as it is on. Their notice says that new requests are closed for now, and My requests says "Requests closed", not "Declined". When a person declines a request, the 7 days are as before, and switching an option off and on does not shorten them.
  - **A warning goes as soon as you change what it was about**, and the form checks again. An answer that comes late is ignored.
  - **"Max single-session seats per session" and "Most bookings online" are gone.** Only the seats of the room or the session count.
- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: "free from" looks from the session's own start on, inside opening hours, never in the past. An earlier free time is not suggested.
  - 2: staff and teachers read one answer, and a teacher still never sees who has the room. **The clash setting "Deny" is not there any more** (removed at Z3), so no room is disabled: a red one is saved with today's confirmation.
  - 3: the requests are answered together with the change, or not at all. If a student asks between the question and your answer, you are asked again with the new number.
  - 4: to answer requests this way you also need the right to approve them. Without it, the change is refused and says how many are waiting.
  - 5: a revision's online booking could not be changed after it was made. Now it can, until it starts, so that note 3 has something to act on.
  - 6: "Accept new students" off declines only requests to join the class. A request for a session that has started is not counted. An inactive class approves nobody.
  - 7: the forms of a private workspace and a teacher's requests now also check while you type. Before, they warned only after Send. An assistant is not shown the teacher's own clashes while typing, as before.
  - 8: the two caps are marked DEPRECATED in the database. The old numbers stay there and nothing reads them.
  - 9 (after, the founder's): only a decline by a person starts the 7-day wait. Single sessions and revisions never had a wait, so for them only the notice and the badge changed. Mine: the badge on My requests, because the notice opens that page and it said "Declined" in red; and the platform admin's Watch page no longer counts a booking closed this way as rejected.
- Migration: none. Nothing was run on staging or dev.
- Seed: the seed files no longer write the two caps. Not run.
- Student pages: no query added. A student's request reads the class's option once more, only when it is about to wait.
- Checks run:
  - `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: pass.
  - On a throwaway local database, the gates of the prompt: `check:rooms` 124, `check:one-off-sessions` 117, `check:enrollment` 109, `check:approvals` 215, `check:class-periods` 152, `check:session-lifecycle` 190, `check:student-portal` 249, `check:teacher-portal` 86, `check:notifications` 310: none failed.
  - Also, because this touches them: `check:workspaces` 555, `check:people` 255, `check:class-creation` 198, `check:assistants` 196, `check:permissions` 162, `check:reception` 129, `check:security` 96, `check:export` 96, `check:timezone` 84, `check:isolation` 68, `check:visibility` 68, `check:classes` 63, `check:audit-retention` 26, `check:gate-fixtures` 14, `check:performance` 6: none failed.
  - **(after)** `check:enrollment` 118, `check:approvals` 218, `check:one-off-sessions` 120, `check:student-portal` 250, `check:notifications` 314, and `check:admin` 410 because of the Watch page; also `check:session-lifecycle` 190, `check:assistants` 196, `check:teacher-portal` 86 and `check:isolation` 68: none failed. The static checks and the build passed again. Eleven more rules were broken on purpose, one at a time, and a test failed each time.
  - **The new tests catch what they are for:** twelve rules were broken on purpose, one at a time (the length of the gap, closing time, the session counting as its own clash, the numbers confirmed, the approval right, the oldest first, the locks, a warning that stays, and so on). A gate failed each time.
- Not run: `check:all`, e2e, the seed, and no gate on staging or dev (the rules of the batch). Nothing was looked at in a browser: that is the list below.
- Tests written:
  - Run: `scripts/lib/bug2-cases.ts`, used by `check:rooms`, `check:one-off-sessions`, `check:enrollment` and `check:approvals`, with every case the prompt asks for: the example of note 2; rooms used together; a room free only after closing time; approve-all stops at the last seat; two staff change the option at the same moment. Also a student asking at that same moment, and each form that warns.
  - Run (after): the three cases asked for, for a class, a single session and a revision: off then on again the next minute; a personal decline followed by off and on (the wait is the same to the second); two staff at the same moment, both switching it off, and one switching it off while the other declines or approves. Also a student withdrawing at the moment a person declines, and the notice's words in both languages. In `check:enrollment`, `check:approvals`, `check:one-off-sessions`, `check:notifications` and `check:student-portal`.
  - Written, not run: `e2e/teacher.spec.ts` and `e2e/manager.spec.ts` read the new words of a busy room and no longer look for the cap.
- Assertions changed, old → new:
  - **OLD → NEW 1**, in `check:student-portal` and `check:one-off-sessions`: "a booking is refused when the booking cap is reached" → "only the seats limit it".
  - **(after) Allowed by the founder's answer**, in `check:enrollment`: "every declined request starts the 7-day wait" → "only one that a person declined". The older tests of a person's decline did not change.
  - Not protected, the same meaning: `check:teacher-portal` (the room list is read through the shared live check), `check:design` ("every form reports its answer" also follows an answer a shared hook hands back), and the list of what a teacher may read about a room, which now has the free time. It still has no name and no id of a booking.
- Docs changed: `docs/00` (§5.1), `01`, `02` (§2, §11), `03`, `04` (§11.14, §11.15, §11.25, §18.3, §18.7 and §18.8 new), `dev-accounts.md`, `CLAUDE.md` (rule 10 and the conventions), this log. The Privacy page did not change: nothing new is kept, and nobody sees more.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. In one room make two sessions on the same day, 1:00 to 1:30 and 2:00 to 3:00. Then **New session**, that day, 1:00 to 3:00. Expected: the room is red in the list before you choose it, with "Free from 3:00 PM". Choose it and press **Use this time**. Expected: 3:00 to 5:00, and nothing red.
  2. The same with today's date and a later time. Expected: "in … h … min", and it counts down while you watch.
  3. Ask for a time so late that nothing fits before closing. Expected: "Not free for the rest of the day".
  4. Open **Reschedule** and **Edit rooms** on one of those sessions. Expected: its own room is not red because of itself.
  5. New class with two weekly rows, one of them on a busy time. Expected: the room says on how many dates it is busy, and one line for that day only.
  6. As a teacher, **Request a session** at a busy time. Expected: the same red and the same free time, and no name anywhere.
  7. As a teacher, choose a time when you already have a session, press Send, then change the time. Expected: "You already have something at this time" is gone at once.
  8. The same with an hours warning and a seats warning in **New session** and **Edit class**. Expected: each goes when you change the time, or the room.
  9. A class that needs approval, with three waiting requests and two seats left: **Edit class** → Enrolment → Instant → Save. Expected: one question with "This will approve 3 requests". **Go back** keeps the form as it was. Save. Expected: "2 waiting requests approved", "1 request could not be approved… the class is full", and it is still in Approvals.
  10. The same class: switch **Accept new students** off. Expected: it asks, then declines the last one. The question says nothing about 7 days. Look at that student's notifications, in English and Arabic. Expected: "New requests to join … are closed for now…", with a blue clock. On **My requests**: "Requests closed".
  11. A revision with a waiting booking: **Online booking** in the header of its page → Off. Expected: the same question, and the booking is closed. After the revision starts, the button is gone.
  12. Switch **Accept new students** on again and, as that student, ask for the class. Expected: accepted as a new request, at once. Decline it in Approvals and ask again. Expected: refused with a date 7 days later. Switch the option off and on. Expected: the same date.
  13. As someone who may edit classes but not approve requests, try number 9. Expected: refused, with the number that is waiting, and nothing saved.
  14. Edit class, and New session → a revision. Expected: no field for the most single-session seats or the most bookings.
- For review:
  1. **The 7-day wait: answered** (decision 9). A request that the first version of BUG2 declined this way, on a developer's computer, keeps the wait it was given; that version was never on Vercel.
  2. **Closing wins over Instant.** If someone turns "Accept new students" off and chooses Instant in one save, the waiting requests are declined, not approved.
  3. **"Free from" for a class** is a time that is free on every date of that weekly row. With one busy date in the middle of a term, the time it suggests can be later than on most weeks.
  4. **A branch still on the old code on Vercel** keeps reading the two caps until the merge. The numbers were not touched.

## BUG3 — The desk, students and parents

- Status: done. BUG2 was committed (`08d69da`) and the tree was clean when this started. BUG4 was not started. BUG3 is committed (`8fb9569`); **"After the review" at the end of this section is a second change on top of it.**
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 5. Selling a workbook | Done, on a session's page, on a workbook's page, and in a private workspace | Not a bug: the dialog had only a search | **Sell workbook** on a session; **Sell** on a workbook's page |
| 7. A student was not found | Done, in the desk, sessions, classes and the Students page | "Add as new" opened an empty form | Search a new number, then add them |
| 8. The page jumps to the top | Fixed in the shared search field, so everywhere | Choosing a student opened a new address without "keep the scroll", and the click took the focus away | A long class page: the roster's search |
| 11. Contact shows the parent's phone | Fixed | The column read "the parent's phone, or else the student's" | Students → Contact |
| 12. Education system warnings | Done, in every place of the note | Only the grade was compared, and the student was never asked | Enrol, check in, add to a session; Discover and Explore |
| 13. A linked account takes the center's details | Done, for "That's me", by email and by staff | A link moved the record and left the account's own grade and system empty | Account → Study details, after a link |
| 14. At most 2 parents | Done; a student with 3 keeps them | Not a bug | Account → Family; a student's page → Parent access |
| 15. A new parent code shows nothing | Fixed, for every one-time code | The answer with the code redraws the page. "New code" replaces the invitation, so its row left the page together with the window that held the code | Account → Family → New code |
| 16. Default subject for a teacher | Done | Only the Excel import had it | Add teacher (Teachers, and New class → New teacher); Edit teacher |

- What changed:
  - **"Sara is in American. This class is IG. Continue?"** Staff are asked when the grade or the education system differs, wherever a student is added: enrol, check in, add to a session, a single-session booking, the student's own page, a new student, and a line in the import's preview. It never blocks.
  - **The student is asked too**, on Discover and Explore, for a class and for a session: "You're in American. This class is IG." with **Continue anyway**.
  - **Discover opens on the student's own grade and system**, on Classes and on Revisions. They are shown as chosen filters, and Reset filters clears them.
  - **A new student added from a class or a session** starts with its grade and system, and with the phone or the name that was just typed.
  - **Every one-time code opens in one window that nothing on the page can close**: the code, Copy, Share on WhatsApp, Print.
  - **At most 2 parents.** Nobody is removed. A student with 3 reads "The limit is now 2. Everyone already linked stays."
  - **Sell lists the session's students**, those who attended first, and filters as you type. Any student code of the branch still works.
  - **Choosing a student no longer moves the page.** On a class page the students found are now directly under the search, not under the roster.
  - **A teacher has a default subject at the branch.** It is chosen first on new classes and sessions, and limits nothing.
- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: when only the system differs there are two answers, Cancel and Continue anyway. "Change their grade" is for grades.
  - 2: someone known only outside this center is not compared before they are linked, so the branch learns nothing about their account.
  - 3: for the student, what they say themselves counts; a center's record is used only where their account is empty. An approval, a registration link and a private workspace ask nothing new.
  - 4: from a class, a new student is registered and enrolled together, or not at all. *(Replaced by 13, below.)*
  - 5: a student code, a scanned card or mixed text fills nothing in the new form.
  - 6: a press outside the code's window does not close it. A parent code made by a branch's staff, or by a teacher in their own private workspace, now has Share on WhatsApp too.
  - 7: at the desk, a student who was just registered opens for check-in at once.
  - 8: when a record has no phone and no email of the student, the parent's phone is shown as "Parent: …".
  - 9: a workbook's page offers today's open sessions that sell it, and chooses none. Prices, stock and who may buy did not change.
  - 10: a grade KayEdu took off the list is not copied, and a private workspace gives nothing.
  - 11: a record that moves to another account keeps up to 3 parents. "New code" in place of a waiting one needs no free place.
  - 12: the default subject is the branch's own. Without it, the one in the teacher's account is used, as before.
- Migration: `20261231120000_bug3_students`, one empty column (a teacher's default subject at a branch). Applied to staging and then dev. Both match the schema. The code on Vercel does not know the column and is not affected; it keeps allowing 3 parents until the merge.
- Seed: Mona's default subject at Downtown is Arabic, and `seed:verify` checks it. No seeded child has more than 2 parents. Not run.
- Student pages, questions to the database before → after, on a local database (12 classes and 12 revisions at two branches):

| Page | Before | After |
|---|---|---|
| Discover, as it opens | 86 | 83 |
| Discover, All chosen | 86 | 84 |
| Discover → Revisions, as it opens | 85 | 82 |
| Discover, an account with no grade | 80 | 79 |
| A class of the student's own system | 75 | 72 |
| A class of another system | 77 | 73 |
| Onboarding | 59 | 59 |
| Account | 85 | 83 |
| Explore, a class of another system, signed in | 19 | 20 |

  The new question costs one or two reads. It is paid for by reading the student's private-class list once per page instead of four times; that also helps the student pages that did not change here. Explore asks one more, only when there is something to say.
- Checks run:
  - `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 434, `check:rtl` 7, `check:messages` 87: pass.
  - On a throwaway local database, the gates of the prompt: `check:reception` 129, `check:people` 281, `check:parent` 233, `check:enrollment` 135, `check:workbooks` 206, `check:phone-match` 153, `check:account` 149, `check:student-portal` 274, `check:class-creation` 211: none failed.
  - Also, because this touches them: `check:security` 96, `check:isolation` 68, `check:export` 96, `check:permissions` 162, `check:workspaces` 556, `check:assistants` 196, `check:notifications` 314, `check:phone-verification` 135, `check:assessments` 563, `check:admin` 410, `check:approvals` 218, `check:session-lifecycle` 190, `check:catalog` 186, `check:public` 125, `check:one-off-sessions` 120, `check:teacher-portal` 86, `check:visibility` 68, `check:classes` 63, `check:audit-retention` 26, `check:gate-fixtures` 14, `check:performance` 6: none failed.
  - **The new tests catch what they are for:** 51 rules were broken on purpose, one at a time, in copies of the code. A gate failed for 48. Two of the others were the two halves of one double protection: with both broken, a gate fails. The last one was a gap in `check:reception` (it looked at one of two buttons), closed now.
  - To count the questions, the student pages above were opened once each on the local database with a made-up sign-in. "You're in American. This class is IG." was there where it should be, and nowhere else.
- Not run: `check:all`, e2e, the seed, and no gate on staging or dev (the rules of the batch). Nothing was looked at in a browser: that is the list below.
- Tests written:
  - Run: `scripts/lib/bug3-cases.ts`, used by seven gates, with every case the prompt asks for: every place of note 12, by page and by direct call; "That's me" never replaces a chosen grade; a third parent is refused and an existing third stays. Also the list of every action that makes a one-time code: a new one that does not use the window fails.
  - Written, not run: `e2e/parent.spec.ts` (new: a student invites a parent, then asks for a new code, and sees both), `e2e/student.spec.ts` (Revisions opens filtered; "Continue anyway"), `e2e/legal.spec.ts`.
- Assertions changed, old → new:
  - **OLD → NEW 1**, in `check:parent` (`parent-check.ts`, `aa9-cases.ts`, `go3b-cases.ts`): "at most 3 parents" → "at most 2; a student who has more keeps them". `check:workspaces` asked for a third parent code in its setup, so a place is freed first, and the refusal is now a test of its own.
  - Not protected, the same meaning: `check:reception` (clearing the search also keeps the scroll), `check:design` (Add student's button also waits for the new question), `check:enrollment` (a function takes one more value).
  - **The list of code that may write to a person's account (`check:security`) did not change.** The first version of the default subject would have needed a new name on it, so the code was changed instead.
- Docs changed: `docs/00` (§4.3, §5.1), `01`, `02` (§2, §3, §7, §11, §14), `03`, `04` (§11.22, §14.5, §18.9 to §18.12 new), `13` (note 13, WhatsApp, 2 parents), `dev-accounts.md`, `CLAUDE.md` (rule 4 and the conventions), this log. **The Privacy page changed in both languages** (note 13).
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. As a student with one waiting invitation: Account → Family → **New code** → confirm. Expected: a window with the new code, Copy, Share on WhatsApp and Print. A press outside does not close it. The old code stops working.
  2. The same on a student's page at the branch (**Generate parent code**, then **Replace the code**), and in a teacher's private workspace. Expected: the same window each time.
  3. In a class with a long roster, scroll down and search for a student to add. Expected: the page does not move, and the result is under the search field. Do the same in a session and for a teacher's blocked students.
  4. Search for a mobile number nobody has, in the desk, a session and a class, and choose to add a new student. Expected: the number is in the phone field. With an Arabic name: it is in the Arabic name fields.
  5. From an IG · Grade 11 class, add a new student. Expected: IG and Grade 11 are already chosen. Change the system to American and save. Expected: "… is in American. This class is IG." Cancel: nothing is saved. Again, with Continue anyway: they are registered and in the class.
  6. Take a student whose system here is American and enrol them in an IG class, from the class, from their own page, at the desk, and into one session. Expected: the same question each time.
  7. Import a file with a student who has an account in another system. Expected: a line under their name in the preview, and the row can still be imported.
  8. As a student in American · Grade 11, open Discover. Expected: both filters are chosen on Classes and on Revisions, and Reset filters shows everything. Join an IG class. Expected: "You're in American. This class is IG." and **Continue anyway**. The same on Explore.
  9. A student's record with a grade and a system, and a new account with that phone and no grade: press **That's me**. Expected: Account → Study details has both, and nothing asks for them. With a grade chosen before: it stays.
  10. A student with 2 parents: **Invite a parent** is off, with the reason. A student who has 3: all three are still there, with "The limit is now 2".
  11. Students page: a student with their own phone and a parent's. Expected: Contact is the student's. A student with only a parent's phone: "Parent: …".
  12. In a session with some students present: **Sell workbook**. Expected: those who attended come first. Type part of a name: the list gets shorter. Type the code of a student who is not in the session, and press Enter. Expected: that student.
  13. On a workbook's page, **Sell** on a day its class has an open session. Expected: "At a session", with "No session" chosen.
  14. Add a teacher with a default subject, then New class and New session with that teacher. Expected: the subject is already chosen and can be changed. Change it on Edit teacher.
- For review:
  1. *Fixed after the review, below:* a new student whose place in a session was refused was missing from the Audit trail.
  2. **Branch staff, and a teacher in their own private workspace, can now send a parent code on their own WhatsApp.** A teacher at a branch cannot (below). The message has the student's name. Before, only the student had this button. It is in the lawyer's document.
  3. **Nothing lists the students who still have 3 parents.** They keep them, and each one's page shows it. A list was not asked for and is not built.
  4. **A parent whom every branch removed still takes a place** when the student invites someone. This is how GO3B counts, and I kept it.

### After the review — a refused place, and who can make a parent code

**1. A new student whose place is refused**

- Cause: the session form saved the student first and wrote the audit row last, after the session had answered. A refusal ended the action before that row.
- Now: the student and the audit row are saved together, then the place is asked for. Staff read "The student was added, but not to this session." with the reason, then **Try again**, **Open the student's page** or **Close**.
- One form adds one student. Sent twice at once, or again after a refusal, it goes on with the student it already added.
- Every place that adds a student together with something else:

| Place | Before | Now |
|---|---|---|
| A session, today or later: this session only, or enrolled in the class | Student kept, **no audit row**; trying again did not continue with that student | Student and audit row kept, with the message; trying again places the same student |
| A class → New student | Refused: nobody was registered | **Changed:** the student is kept, with "…but not to this class." |
| The desk: register, then check in | Student and audit row kept; the refusal did not say so | The same message, and one student for one form |
| Students → Add student | No place is asked for; the same form sent twice could add two | One student |
| A private workspace | Correct, but two presses at the same moment could add two | One student |
| Joins, approvals, registration links | Student and place are one save, so a refusal leaves nobody | Not changed |
| Excel import | Student and audit row are one save, and it gives no place | Not changed |

- Decision 13 (`docs/00`, D-BUG3-13): the class now works like the session and the desk. This replaces decision 4.
- Found on the way and fixed: the old code also wrote "student created" when the person was already a student here and was only added to the session.

**2. Who can make or see a parent code: a branch's teacher cannot.** Nothing had to be removed. A test was added.

- At a branch, the code is made in `app/[locale]/(center)/students/actions.ts:818`, behind `parentAccessContext` (lines 811 to 815). It asks for a staff role at the branch and the right `parent.link.manage`. For someone who is only a teacher there, `lib/auth/relations.ts:262` answers "no role", and `lib/auth/permissions.ts:248` then refuses every right, even one the Owner switched on for teachers.
- In a private workspace, it is `app/[locale]/(teacher)/teacher/workspaces/student-actions.ts:185` → `lib/db/workspace-students.ts:320`. `lib/db/workspaces.ts:131` finds the workspace only for the teacher who owns it. Assistants have no such action.
- Someone who is a teacher **and** staff at the same branch has what their staff role gives, as before.

- Tests written (added only, in `scripts/lib/bug3-cases.ts`; they run the pages' own actions through the new `scripts/lib/real-actions.ts`):
  - `check:people`: for each place, a refusal keeps the student with one audit row and says why; the same form again, and twice at the same moment, gives one student, one audit row and one place; a payment refused for someone who is in the session is only that.
  - `check:workspaces`: four sends at the same moment, one student.
  - `check:parent`: a branch's teacher is refused, with the right switched on for teachers and by naming the branch as a workspace; the Owner is given a code.
  - Eight rules were broken on purpose in copies of the code, and a gate failed for each. The workspace case missed its rule at first (its two sends did not overlap), so it was made stronger.
- Assertions changed: **none**.
- Checks run: `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: pass. On a throwaway local database: `check:reception` 129, `check:people` 327, `check:parent` 238, `check:enrollment` 135, `check:audit-retention` 26, `check:permissions` 162, `check:workspaces` 557; also `check:security`, `check:isolation`, `check:phone-match`, `check:phone-verification`, `check:student-portal`, `check:class-creation`, `check:gate-fixtures`, `check:approvals`, `check:workbooks`, `check:payments`, `check:session-lifecycle` and `check:export`: none failed. Not run: `check:all`, e2e, the seed, any gate on staging or dev, a browser. No migration.
- Docs changed: `docs/00` (D-BUG3-4, D-BUG3-13), `02` (§2, §11), `03`, `04` (§18.9), `13` (who has Share on WhatsApp), `CLAUDE.md` (conventions), this log.
- Manual checks (English and Arabic, 375 and 1366 wide):
  1. In a class with one place left, open **Add a new student** in two tabs and save both. Expected: the second says "The student was added, but not to this class." with "full" under it. The student is on the Students page, and the Audit trail has the registration.
  2. There, make a place free and press **Try again**. Expected: the same student is now in the class, once.
  3. The same from a session with **Enrol in the class**, and at the desk. Expected: "…but not to this session."
  4. Sign in as a teacher at a branch. Expected: no parent code anywhere. In that teacher's own private workspace: **Parent code** is on each student.
- For review:
  1. **Importing the same Excel file twice** adds again the rows that have neither a phone nor an email, because nothing says it is the same person. It was like this before, and I did not change it.
  2. **Earlier registrations that are missing from the Audit trail stay missing.** Nothing was written for them after the fact.

## BUG4 — The catalog and KayEdu's admin

- Status: done. BUG3 and its follow-up were committed (`8fb9569`, `72376f6`) and the tree was clean when this started. BUG5 was not started.
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 17. Several catalog entries at once | Done | Not a bug: the form took one | Settings → Academic catalog → **Add from the catalog** |
| 18. Ask KayEdu for a missing entry | Done | The old suggestion queue was removed at R8; "contact us" was all that was left | The same page → **Requests to KayEdu**; `/admin/catalog` → **Requests** |
| 19. Price per session, or per student? | Done, in all six places that set a cut | Two short labels, "Default price per session" and "Branch cut", said neither who pays nor of what | Any price: the catalog, New class, New session, a session's new cut, New workbook, codes |
| 20. Change a center's Owner | Done | It did not exist | `/admin/organizations/[id]` → **Owner** |
| 21. Suspend a center | Done; no move was missing | Suspend was one line of a "Move to" list | `/admin/centers/[id]`; the state filter on `/admin/centers` |
| 22. A guest does not see a new branch | Fixed, one rule for both | **Proven:** Explore asked for ACTIVE or GRACE, and a new branch starts as ONBOARDING. Discover did not look at the listing at all. No cache delayed it: only pictures are kept, for 5 minutes | Explore signed out; Discover as a student |
| 23. "View my public profile" fails | Fixed | **Proven:** with no open class at any branch the page answered 404 on purpose | A new teacher → Profile → **View public profile** |
| 24. Audit trail | Done, for every action the app writes | The page showed the action's name; the ids were never looked up. The visit to the admin page (`platform.support.access`) was written as an ordinary row of the branch | Audit trail; `/admin/audit` |

- What changed:
  - **Tick many entries and add them together.** The ones already there are marked. If one cannot be added, the others are.
  - **A center asks KayEdu for a missing entry** and sees the answer: Added, Rejected, or Changes asked, which it edits and sends again. Everything said stays on the request. Both sides get a notice.
  - **"Price a student pays for one session"** and **"The branch's part of each student's payment"**, with a line that follows what you type: "Student pays EGP 100. Branch EGP 20, teacher EGP 80." No calculation changed.
  - **KayEdu can change the Owner of a center** with a link. Nothing happens until the new Owner accepts. Until then it can be cancelled, or the link replaced.
  - **Suspend** and **Reactivate** are buttons, with a reason and a list of what stops.
  - **Explore and Discover show the same branches:** listed, and being set up, active or in grace.
  - **A teacher's profile opens with "No open classes yet".** A hidden one opens only for its own teacher, with a line that says it is hidden.
  - **The Audit trail speaks:** "Mona changed the price of Physics · Grade 10 from EGP 80 to EGP 100", with a link to the class. **A branch never sees that KayEdu came in.**
- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: the answer says how many entries were added, and how many could not be.
  - 2: one component types a cut everywhere, so the words cannot differ again. The line starts with "For example" until a price and a part are typed.
  - 3: at most 10 open requests **for each branch**, because each branch has its own catalog. The number is on `/admin/limits`.
  - 4: a name that is already in the catalog, or already asked for, is refused at once. "Added" only warns when nothing has that name. A center cannot withdraw a request.
  - 5: the link is KayEdu's. No branch sees it or can revoke it. One change can wait for each center.
  - 6: every Owner is told, the one before too.
  - 7: an Owner who also teaches there stays a teacher. With two Owners, you choose which one is replaced.
  - 8: when no Owner ever joined, the new link replaces the first invitation. If you cancel it, start again.
  - 9: Reactivate always makes the branch Active. The reason is for KayEdu only. Billing's own Suspend asks for none, and the page says so.
  - 10: a branch that turns its listing off stays on Discover for its own students only (your decision; see "After the review").
  - 11: a profile with nothing open names no branch.
  - 12: a class edit now stores the values before and after (ids, numbers, yes or no; never a typed text). The shares of a payment show only to who may see profit. An invited person's email is never shown.
  - 13: what KayEdu decided about a branch (suspended it, renamed it) stays on the branch's trail, by "KayEdu", never by a person's name.
- Migration: `20270101120000_bug4_catalog_requests_owner_change`: four new tables with RLS on, five kinds of notice. No table that existed gained a column, and no row was changed. Applied to staging and then dev. Both match the schema. The code on Vercel does not know the tables and is not affected.
- Seed: none needed. Not run.
- Student pages, questions to the database before → after, on a local database (two branches with 12 classes and 12 revisions each):

| Page | Before | After |
|---|---|---|
| Discover → Classes | 28 | 28 |
| Discover → Revisions | 28 | 28 |
| Discover, one branch | 35 | 35 |
| A teacher's profile | 72 | 72 |
| My requests | 12 | 12 |

  These are the questions of the page's own data, without the menu and the bell, which did not change. So they cannot be compared with BUG3's table.
- Checks run:
  - `tsc`, `eslint` (0 errors; 1 old warning in a file BUG4 did not change, and those of the scratch files in `tmp/ui1`, which git ignores), `prisma validate`, `npm run build`, `check:design` 434, `check:rtl` 7, `check:messages` 87: pass.
  - On a throwaway local database, the gates of the prompt: `check:catalog` 221, `check:branches` 68, `check:notifications` 314, `check:admin` 429, `check:permissions` 211, `check:security` 96, `check:isolation` 72, `check:public` 129, `check:student-portal` 295, `check:audit-retention` 43, `check:people` 327: none failed.
  - Also, because this touches them: `check:workspaces` 557, `check:assessments` 563, `check:parent` 238, `check:approvals` 218, `check:class-creation` 211, `check:workbooks` 206, `check:assistants` 196, `check:session-lifecycle` 190, `check:phone-match` 153, `check:class-periods` 152, `check:payments` 150, `check:account` 149, `check:enrollment` 135, `check:phone-verification` 135, `check:reception` 129, `check:settlements` 128, `check:rooms` 124, `check:one-off-sessions` 120, `check:analytics` 100, `check:export` 98, `check:teacher-portal` 86, `check:timezone` 84, `check:visibility` 68, `check:classes` 63, `check:payment-methods` 52, `check:ratings` 22, `check:config` 22, `check:filters` 18, `check:gate-fixtures` 14, `check:rls`: none failed.
  - **The new tests catch what they are for:** 18 rules were broken on purpose, one at a time, in copies of the code. A gate failed for 17. The last was a gap in a test (it did not look at the invitation after a cancel), closed now.
- Not run: `check:all`, e2e, the seed, and no gate on staging or dev (the rules of the batch). Nothing was looked at in a browser: that is the list below.
- Tests written:
  - Run: `scripts/lib/bug4-cases.ts` and `scripts/lib/bug4-audit-cases.ts`, used by eight gates, with every case the prompt asks for: an owner change accepted twice and at the same moment, and accepted while it is cancelled; a center never without an Owner; every audit action with its own sentence in English and Arabic, and nothing stored that no sentence says; no support row on the branch's pages, notices or export. A new audit action with no sentence now fails `check:audit-retention`.
  - Written, not run: `e2e/admin.spec.ts` (Suspend and Reactivate with a reason; the audit in words), `e2e/owner.spec.ts`, `e2e/reception.spec.ts`, `e2e/workspaces.spec.ts` (the new cut field).
- Assertions changed, old → new:
  - **OLD → NEW 1**, in `check:public` and `check:student-portal`: "only ACTIVE and GRACE are listable" → "only ONBOARDING, ACTIVE and GRACE"; an ONBOARDING branch is now in the list, in the filter, opens by its address and shows its logo.
  - **Note 22, "one rule for both"**, in `check:student-portal`: "Discover's branch page reads an accessible branch's location, listed on Explore or not" → "reads a listed branch's location, and nothing of an unlisted one". The note asks for it, but the OLD → NEW list does not name this line. See For review 1.
  - Not protected, the same meaning: `check:catalog` counts 6 admin actions, not 5 (the new one also asks "is this a KayEdu admin?" first); `check:workspaces` and `check:branches` use the new name of Discover's list, and the one about the teacher's directory now reads the list the directory really uses.
  - OLD → NEW 2, 3 and 4 needed no change to a test: none tested the old rule. The new rules have tests of their own.
- Docs changed: `docs/00` (§2, §4.1, §4.3, §4.4, §4.7, §5.1), `01`, `02`, `03`, `04` (§24 new), `13`, `dev-accounts.md`, `CLAUDE.md` (working rule 7; rules 3, 6, 7 and 13), this log. **The Privacy page changed in both languages:** what a branch writes to KayEdu, a change of Owner, a suspension, that KayEdu may look at a branch without telling it, and when a teacher's profile is public.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. Settings → Academic catalog → **Add from the catalog** on Subjects: tick three and add. Expected: one message, "3 entries added", and the ones already there are ticked and marked.
  2. **Ask for a missing entry**: a subject, both names, why. Expected: "Waiting for KayEdu". As the KayEdu admin: a notice, and **Requests (1)** on Catalog. Press **Ask for changes** with a message. Back at the center: a notice, the message, **Edit and send again**. Then answer **Added**. Expected: the whole exchange is there, on both sides.
  3. Ask for a subject that is already in the catalog. Expected: refused, next to the name.
  4. New class: type a price of 100 and an amount of 20. Expected: "Student pays EGP 100. Branch EGP 20, teacher EGP 80." Change to a percent, 25. Expected: 25 and 75. Look at the same words in New session, New workbook (one copy) and codes (one card).
  5. `/admin/organizations/[id]` → **Change Owner**, with a second email of yours, "Stays with another role", Manager, one branch, a reason. Expected: a link, and nothing changed at the center. Open the link with that email and accept. Expected: the new Owner is in; the old one is signed out, comes back as Manager at that branch only, and has a notice.
  6. The same with **Cancel the change** before accepting. Expected: the link says it is no longer valid, and nothing changed.
  7. As the center's Owner, while a change waits: Users & Roles. Expected: nothing about it.
  8. `/admin/centers/[id]` → **Suspend branch**. Expected: a list of what stops, and it asks why. Then `/admin/centers` → **Suspended (n)**. Expected: the branch is there. **Reactivate branch**. Expected: Active.
  9. Create a new center and open Explore signed out. Expected: its branch is there at once. Turn off "List this branch on Explore". Expected: gone from Explore, and from Discover for everyone but its own students (see "After the review").
  10. Add a teacher with a login and no class, sign in as them → Profile → **View public profile**. Expected: the page, with "No open classes yet". Hide the profile and open it again. Expected: a line says it is hidden. Signed out: page not found.
  11. Change a class's price, then open the Audit trail. Expected: who, the class as a link, and from what to what. Do the same for a void, an attendance correction, a role and a permission.
  12. As the KayEdu admin, open a branch's page, and once in support mode. Then as its Owner: the Audit trail, the notices, the dashboard. Expected: nothing about it. `/admin/audit`: both are there.
- For review:
  1. **An unlisted branch and its own students:** answered. They keep it on Discover; see "After the review" below.
  2. **After the merge, branches still being set up appear on Explore.** On dev that is one branch (on staging, three). Turn off the listing of any that should wait.
  3. **The branch is not told when KayEdu looks at it.** The Privacy page and the lawyer's document (question 14) now say so openly.
  4. **Older audit rows say less.** They hold less, and nothing is guessed: "changed the class", with the names of the fields. New rows say from what to what.
  5. **The center's requests to KayEdu are not in the Owner's Excel file.** They are a conversation with KayEdu, not the branch's records.
  6. **The link for a new Owner is sent by you.** The app sends no email yet.

### After the review — an unlisted branch and its own students (27 Dec 2026)

- Status: done. BUG4 was already committed (`fc77b61`), so this is a second change on top of it, staged. BUG5 was not started.
- What changed:
  - **With "List this branch on Explore" off, the branch stays on Discover for its own students:** anyone with an active student record there. Its page, classes, teachers and revisions work as before BUG4, with the same blocks, and they can request a class or book a session. "Book again" in My requests works for them too.
  - **For everyone else it does not exist:** a guest, another branch's student, a student whose record there is no longer active, a parent of its student. A direct address is "page not found". **A direct request or booking now answers "not found" too**; before, someone who knew the ids could still send one.
  - A suspended, archived or deleted branch is hidden from everyone, its own students too.
  - The setting says: "On by default, also while the branch is still being set up. Off: only your own students see this branch in KayEdu." In English and Arabic.
  - The line a teacher sees on their own profile when no branch of theirs is listed no longer says "Only you": those branches' own students can open it now.
- One rule, one place: `discoverableBy`, beside `LISTED_BRANCH` in `lib/db/platform.ts`. Explore's rule did not change.
- Student pages, questions to the database, on a local database (two branches with 12 classes and 12 revisions each):

| Page | Before this fix | After | After, one branch unlisted, asked by its own student |
|---|---|---|---|
| Discover → Classes | 28 | 28 | 28 |
| Discover → Revisions | 28 | 28 | 28 |
| Discover, one branch | 35 | 35 | 35 |
| A teacher's profile | 72 | 72 | 72 |
| My requests | 12 | 12 | 12 |

  The two buttons (request a class, book a session) ask the rule first, which is two more questions on the press, not on the page.
- Migration: none. Seed: none.
- Tests: new cases in `scripts/lib/bug4-cases.ts` (`ownStudentListingCases`, run by `check:student-portal`). For each person (own student, another branch's student, a student with an inactive record, a parent, someone with no record, a guest) they ask what every Discover page reads, and run the two real actions by direct call. Also: blocks, suspended, archived, deleted, a private workspace, and a record that stops being active. `check:public` gained three: the setting's text, that every Discover page and action says who is asking, and that no student page writes the rule again.
  - The rule was broken on purpose in 8 ways, in copies of the code. A gate failed for each.
- **Protected assertions: none changed.** One test changed only its person: "My requests offers no link that leads nowhere" was asked for the branch's own student, whose link now works. It is asked for someone with a booking and no record there. Its words and its expected answer are the same, and a new test next to it says the own student keeps the link.
- The test name you approved is changed in `scripts/public-check.ts`; the check itself is not.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 434, `check:rtl` 7, `check:messages` 87. On a local database: `check:public` 132, `check:student-portal` 317, `check:isolation` 72, `check:enrollment` 135, `check:security` 96, and, because they read the same functions, `check:branches` 68, `check:workspaces` 557, `check:approvals` 218, `check:parent` 238. None failed.
- Not run: `check:all`, e2e. Nothing was looked at in a browser.
- Docs changed: `docs/00` (§4.3, §4.7, §5.1), `01`, `02`, `03`, `04`, `13`, `dev-accounts.md`, `CLAUDE.md` (rule 13), this log. The Privacy page gained one sentence in both languages: an unlisted branch shows its classes and teachers only to its own students.
- Manual checks (English and Arabic):
  1. Settings → General: turn off **List this branch on Explore**. Expected: the text under it says who still sees the branch.
  2. Sign in as a student of that branch → Discover. Expected: the branch, its classes, its revisions and its teachers are there. Request a class and book a session. Expected: both work.
  3. Copy the address of the branch's page and open it as a student of another branch, then as a parent. Expected: page not found.
  4. Open Explore signed out. Expected: the branch is not there.
- For review:
  1. **Pictures, unchanged:** a signed-in person who already knows a branch's internal id can still load its logo, a class cover or a teacher's photo by its address, listed or not. It was so before BUG4 and staff pages use it. No page gives them that id.

---

## BUG5 — Teachers and students, day to day

- Status: done. BUG4 and its follow-up were committed (`fc77b61`, `b1900d0`) and the tree was clean when this started. BUG6 was not started.
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 25. A teacher adds students to their own class or session | Done | It did not exist | A class or a session as a teacher → **Add a student**; Settings → Permissions → Teacher |
| 26. A student's page, for the teacher | Done | The page listed sessions only | Students → a student → **Classes with you** |
| 27. The cut, in the session's details | Done | The teacher's page showed only their total | A session as its teacher; the same session as the Owner |
| 28. Both notes, only the teacher writes | Done | The branch's page showed one note, and staff could write the other | The branch's session page → **Notes** |
| 29. A student opens a session | Done, the parent too | A session on the schedule was not a link | My schedule, Calendar, a class → a session's title |
| 30. Sessions tab: Requested | Done | Session requests were only among "My requests" under Classes | Sessions → **Requested** |
| 31. Tell whoever asked | Done, five were missing | **Proven:** the writers that answer a teacher's request told nobody | The bell, after a request is accepted or declined |
| 32. Requests in a pop-up | Done | The Branches page drew the whole form inside the card | Branches → **Request a class** |

- What changed:
  - **A teacher adds a student** by the whole code or the whole phone, or by name among the students they already teach there. Or registers a new one: both names, phone, grade and system. The branch gets a notice. The student shows as not paid.
  - **Never money.** No payment, price or attendance can be written from these screens. A test follows every file they use.
  - **Remove from class** ends the enrolment from now on. Past attendance and payments stay. The branch and the student get a notice.
  - **The price, the branch's part and the teacher's part**, for each student, in a session's details: for its teacher, and for staff who may see profit.
  - **A session has its own page** for the student and the parent: when, where, who, the note for students, the student's status, the check-in time and what was paid.
  - **Every answer to a teacher's request sends a notice**, and pressing it opens the list with that request.
  - Requesting a class or a session at another branch opens a pop-up. What was typed survives a language or theme switch.
- Note 31, who was told already and who is now:

| Request | Accepted | Declined |
|---|---|---|
| Student: join a class | Already | Already |
| Student: a single session | Already | Already |
| Student: a revision | Already | Already |
| Teacher: a new class | **Added** | **Added** |
| Teacher: a new session, a revision too | **Added** | **Added** |
| Teacher: move a session | **Added** | **Added** |
| Teacher: cancel a session | **Added** | **Added** |
| Teacher: end a class | **Added** | **Added** |
| The branch changed something (AA14) | Already, with the confirm step | Already |

- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: the permission is on for the Teacher role at every branch, and is not one of an assistant's rights.
  - 2: finding needs a press on **Find**, not typing alone. 60 codes or numbers an hour for each teacher; 120 adds and removals an hour. Both are on `/admin/limits`. The result never shows a phone.
  - 3: for a new student everything is required. A phone that is already on a student of that branch shows that student instead.
  - 4: a student added to one session gets a confirmed booking. The desk checks them in and takes the money. It works until the session ends, also while it runs.
  - 5: a clash with the student's other classes is not asked. **Staff are not asked either when they add a student,** so the rule is the same.
  - 6: the student who is added is not told; the class is on their schedule at once. The one who is removed is told.
  - 7: the parts are of the full price. A discount shows on the payment. A session that has ended shows what its payments froze.
  - 8: notes that staff wrote before stay as they are.
  - 9: a teacher who accepts the branch's changed version is not told about their own answer. A decline does not say that they were blocked.
  - 10: a correction from Present to Late does not move the check-in time. A session the branch added after its day shows none. In a private class a student sees no money, as before.
  - 11: requests about a class stay under Classes → My requests.
  - 12: after a removal, the teacher keeps the student's page only while there is a class or a past session together.
  - 13: each branch keeps its own draft.
- Migration: `20270102090000_bug5_teacher_adds_students`: seven kinds of notice, and one permission row for each existing branch. Applied to staging and then dev; both match the schema.

| Database | Branches | Rows of the new permission, before → after | All permission rows, before → after |
|---|---|---|---|
| Staging | 25 | 0 → 25 | 2300 → 2325 |
| Dev | 6 | 0 → 6 | 552 → 558 |

  No other row changed, and no private workspace got one. The code on Vercel ignores a permission it does not know, and no notice of a new kind exists until this code runs.
- Seed: nothing to add. A new branch gets the permission with the others, and the seeded requests (Mona's move, Hesham's changed session) fill the new tab. `docs/dev-accounts.md` says what to try. Not run.
- Student pages, questions to the database before → after, on a local database (two branches with 6 classes and 36 sessions each). These are the page's own, without the menu and the bell:

| Page | Before | After |
|---|---|---|
| My schedule | 52 | 52 |
| My schedule, one day | 52 | 52 |
| Calendar | 41 | 41 |
| My classes, one class | 18 | 18 |
| A session (new) | none | 23 |
| Parent: schedule | 41 | 41 |
| Parent: calendar | 23 | 23 |
| Parent: a class | 14 | 14 |
| Parent: a session (new) | none | 20 |

- Checks run:
  - `tsc`, `eslint` (0 errors; one old warning in a file BUG5 did not change, and those of the scratch files in `tmp/ui1`, which git ignores), `prisma validate`, `npm run build`, `check:design` 437, `check:rtl` 7, `check:messages` 87: pass.
  - On a throwaway local database, the gates of the prompt: `check:permissions` 222, `check:security` 105, `check:isolation` 83, `check:teacher-portal` 143, `check:student-portal` 345, `check:enrollment` 144, `check:approvals` 237, `check:notifications` 314, `check:parent` 247, `check:assistants` 199: none failed.
  - Also, because this touches them: `check:workspaces` 557, `check:admin` 429, `check:people` 327, `check:reception` 129, `check:class-creation` 211, `check:session-lifecycle` 190, `check:export` 98, `check:account` 149, `check:public` 132, `check:assessments` 563, `check:one-off-sessions` 120, `check:classes` 63, `check:audit-retention` 43, `check:filters` 18, `check:gate-fixtures` 14, `check:timezone` 84, `check:visibility` 68, `check:performance` 6, `check:settlements` 128, `check:payments` 150, `check:catalog` 221, `check:branches` 68, `check:class-periods` 152, `check:phone-verification` 135, `check:phone-match` 153, `check:workbooks` 206, `check:analytics` 100, `check:ratings` 22, `check:config` 22, `check:rooms` 124, `check:card-layout` 136: none failed.
  - **The new tests catch what they are for:** 18 rules were broken on purpose, one at a time, in copies of the code. At first two got through because a case was missing (**Find** on another teacher's session, and another student's attendance), and a third because the database rows already protect it twice. All three have a test now, and a gate fails for each of the 18.
  - The server code of each changed page of the student, the parent, the teacher and the branch was run once on the local database, with the texts replaced by their keys: no error.
- Not run: `check:all`, e2e, the seed, and no gate on staging or dev (the rules of the batch). Nothing was looked at in a browser: that is the list below.
- Tests written:
  - Run: `scripts/lib/bug5-cases.ts`, used by nine gates, with the three cases the prompt asks for: a teacher cannot reach a student by part of a name, another branch's code or another teacher's class; no money writer is reachable; a parent opens a session only where GO3B allows.
  - Written, not run: `e2e/teacher.spec.ts` (the Requested tab; the two pop-ups; new: a teacher adds a student by code, and the student opens the session), `e2e/student-notes-parents.spec.ts` (the note on the session's own page).
- Assertions changed:
  - `scripts/student-portal-check.ts`, two about the note for students: "for everyone (the teacher and branch staff alike)" → "for the session's own teacher too", and the wrong-branch case now has a teacher. Staff no longer write it (OLD → NEW 2).
  - `scripts/lib/bug3-cases.ts`, "every action that registers one does it once for each form": two actions → three, each by name (OLD → NEW 1).
  - `scripts/design-check.ts`, not a protected one: a draft's name can be a prop, and a page that only redirects needs no title and no Back.
  - "A teacher never sees the branch's part" (OLD → NEW 3) had no test. There are new ones for who sees it.
- Docs changed: `CLAUDE.md`, `docs/00` (§3, §4.2, §4.3, §5.1), `docs/01`, `docs/02` (§2, §6, §11.2), `docs/03`, `docs/04` (§11.65, §25 new), `docs/06`, `docs/13`, `docs/dev-accounts.md`. **The Privacy page, in both languages:** what a teacher can find and register, and what a student and a parent now see. The Owner's export needs nothing new: BUG5 keeps no new kind of record.
- Manual checks (English and Arabic, light and dark, at 375 and 1366):
  1. As `teacher.downtown@…`, open a class → **Add a student**. Type a student's whole code. Expected: name, code, grade and system, no phone. **Add**. Expected: "Added", and the student is in the class.
  2. The same with one digit less. Expected: a line asks for the whole code or number. Type the name of a student Mona does not teach. Expected: "No student found".
  3. **Register a new student**, with the phone of a student of this branch. Expected: that student is shown, and nobody is registered. Then a new phone. Expected: registered and added.
  4. As `manager.downtown@…`, open the bell. Expected: one notice for each act above. Open the class: the student is there, not paid.
  5. Open one of Mona's sessions → **Add a student**. As `receptionist.downtown@…`, open it at the desk. Expected: the student is under booked, not arrived. Check them in and take the payment.
  6. As Mona, open that student → **Remove from class**. Expected: a question that says what stays; then the class is gone from the card and the past sessions are still there. Sign in as the student. Expected: a notice.
  7. As `owner.center60@…`, Settings → Permissions: switch off **Add and remove students in own classes**. Expected: Mona has neither button.
  8. A session as its teacher, then as the Owner, then as a receptionist. Expected: price, the branch's part, the teacher's part for the first two, nothing for the third. A session with a paid student that has ended shows the same numbers as its receipt.
  9. As `teacher.downtown@…`, write both notes on a session to come. As the manager, open it. Expected: both notes, no field to write in.
  10. As `student.downtown@…`, open a session to come and a past one, from the schedule, the calendar and the class. Expected: the note for students, the status, the check-in time and the payment; never the other note.
  11. The same as `parent.family@…`. Then change the `child` in the address to another id. Expected: page not found.
  12. As `teacher.shared@…`, Sessions → **Requested**. Expected: the session Downtown changed is first. Decline a request of Mona's as the manager. Expected: Mona gets a notice, and pressing it opens the list.
  13. As `teacher.downtown@…`, Branches → **Request a class** at Nasr City. Expected: a pop-up. Type something and switch the language. Expected: it opens again with what was typed.
- For review:
  1. **A teacher can check whether a phone number belongs to a student of their branch.** They then see the name, code, grade and system. That is what note 25 asks for, with a limit of 60 an hour and a switch for the Owner. The lawyer's paper (`docs/13`, section 7) now asks whether a phone should be allowed at all, or only a code.
  2. **A confirmed place on a one-time session now shows on the student's schedule**, whoever made it. Before, only a class's session or a revision did, and note 25 would have been invisible to the student.
  3. Number 3 of "Needs your approval": approved and done, see the follow-up below.

### BUG5 follow-up (28 Dec 2026) — a parent never sees a private class's room

- Status: done. BUG5 itself is committed (`f33fd8b`). BUG6 was not started.
- Asked by the founder: answer to number 3 of "Needs your approval". Decision D-BUG5-14.
- Where a parent could see it, and now:

| Place | Before | Now |
|---|---|---|
| Schedule | The room's name | No room |
| Calendar, the list of a day | The room's name | No room |
| Session page | No room (BUG5) | The same |
| Classes and a class page | Never had a room, at a branch either | The same |
| Notices | No text or data of a notice has a room | The same |
| Prints | A session's two prints have a room, and do not open for a parent | The same |

- The name is left out on the server, so it is not in the data sent to the browser either. A branch's rooms show as before. No question to the database was added.
- Migration, seed, texts: none.
- **The protected test, OLD -> NEW** (`scripts/workspaces-check.ts`, "AA14 (A2): …never another student's, and nothing of it at a branch or in another workspace (centerId-scoped)"). Its name and its three checks on real payments did not change. Only the last condition did:
  - Old: `!/selected\.workspace/.test(read("app/[locale]/(parent)/parent/page.tsx"))`. The parent's schedule never asks whether the place is a private class.
  - New: `!/selected\.workspace|hideRoom/.test(moneyPart)`. `moneyPart` is the same file without three exact pieces of code, the ones that hide the room: `{ hideRoom: selected.workspace }`, `{ hideRoom }: { hideRoom: boolean }`, and `roomName: hideRoom ? null : (row.room?.name ?? row.classGroup?.room?.name ?? null),`. The schedule may ask it for the room alone. The question anywhere else, by the old name or the new one, still fails.
- **Proof that it is as strict.** The money rule was broken on purpose, one way at a time, in copies of the code. Old test: on the code as it was. New test: on the code as it is.

| What was broken | Old test | New test |
|---|---|---|
| The paid amount hidden on a private class | Fails | Fails |
| The purchases hidden for a private class | Fails | Fails |
| Another student's payment is read | Fails | Fails |
| The payment is read without its branch or workspace | Fails | Fails |
| A share goes out with the amount (caught by the test just before it) | Fails | Fails |
| The amount hidden through the new `hideRoom`, on a session to come | Not possible before | Fails |
| The same, on a past session | Not possible before | Fails |
| `selected.workspace` read under another name | Not run | Fails |

- **Case added:** `parentRoomCases` in `scripts/lib/bug5-cases.ts`, run by `check:parent` (13 checks, English and Arabic). It runs the real parent pages and searches **everything they send to the browser** (`scripts/lib/page-output.ts`, new). A parent of a private class's student gets no room name; a parent of a branch's student sees the class's room and a session's own; both see what the child paid. On the code before the fix it failed, and named the schedule and the calendar only. With the fix removed from the schedule or from the calendar, or with a branch's room hidden too, it fails again. The session page has two guards since BUG5: with one off nothing reaches the parent and this case still passes (`check:student-portal` fails for the reader's own), with both off it fails.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 437, `check:rtl` 7, `check:messages` 87. On a throwaway local database: `check:parent` 260, `check:workspaces` 557, `check:student-portal` 345, `check:isolation` 83, `check:notifications` 314: none failed.
- Not run: `check:all`, e2e, the seed; no gate on staging or dev; nothing looked at in a browser.
- Docs changed: `docs/00` (§4.5, D-BUG5-14), `docs/02` (§11), `docs/03`, `docs/04` (§25.4). The Privacy page and `docs/13` never said that a parent sees a room, so they stay as they are.
- Manual checks (English and Arabic, light and dark, at 375 and 1366):
  1. As a parent whose child is in a teacher's private class, choose that class's place. Schedule, then Calendar and a day with a session. Expected: teacher, time and what was paid; no room.
  2. Choose a branch of the same child. Expected: the room shows as before.
- For review: number 4 of "Needs your approval", found while testing this.

---

## BUG6 — Plans, contact, premium exams, workspace limits

- Status: done
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 39. Plans and contact | Done | The premium price was a number typed in Billing, and nothing in the app said how to reach KayEdu | `/en/kayedu#plans`, `/en/contact`, `/en/admin/billing` |
| 40. Exams and homework are premium | Done | Only private workspaces asked for premium | `/en/teacher/assessments` as `teacher.downtown@…` |
| 41. 25 workspaces, 100 with a yearly plan | Done | One limit for everybody | `/en/teacher/workspaces`, `/en/admin/limits` |

- What changed:
  - **What is KayEdu has a Plans section**: Center, EGP 1,000 for 1 month and EGP 5,000 for 6, with the first month free; Premium teacher, EGP 180, 800 and 1,500 for 1, 6 and 12 months. Each has **Contact KayEdu to buy**.
  - **A Contact us page**, linked from the footer of every public page beside Terms and Privacy. A short form writes the message; **Open my email app**, **Open in Gmail** or **Copy the message** sends it to kayyalisoft@gmail.com. KayEdu's server receives nothing and stores nothing, and the page says so.
  - Every place that says to contact KayEdu about premium now has a button that opens that page with the premium package chosen.
  - **Billing:** a premium payment is 1, 6 or 12 months, with the price filled in and still editable. The old "Premium price per month" setting is gone. Payments already recorded did not change.
  - **Making an exam or homework needs premium**, at a center too, for the teacher and for their assistant. The page explains it. Nothing is lost: published ones run to their end, a student in the middle of one finishes it, results and marking stay open to the teacher, and drafts wait, locked.
  - **25 active workspaces with premium, 100 with a yearly plan.** Whoever is over keeps them all and cannot add more. The message says how to get 100.
  - **A yearly plan** comes from a 12-month payment, or from a tick when an admin gives premium. It shows as a Yearly badge in Billing and Account.
- Decisions taken (D-BUG6, in full in `docs/00` §5.1):
  1. **D-BUG6-1.** All prices are in `lib/plans.ts`. Any number of months but 1, 6 or 12 is refused on the server. The database's price setting is left there, unused. "Expected per month" counts a yearly account at EGP 125 and any other at EGP 180.
  2. **D-BUG6-2.** "Yearly" is a date of its own beside the premium's end, so a month added later does not end the yearly part early. A new grant starts again; a revoke ends it; voiding a payment changes nothing.
  3. **D-BUG6-3.** One check, inside each write's own transaction, for create, save, publish, take back, extend and delete. Marking needs no premium, in a private workspace too. An assistant's access ends with the premium, as before, marking too.
  4. **D-BUG6-4.** Opening an archived workspace counts as adding one. What is KayEdu states 25 and 100 from the code, because that page is made ahead of time: if you change the limits in the admin, change `lib/plans.ts` too.
  5. **D-BUG6-5.** Name and phone are needed; the center's name for a center's package; the email only if they want an answer there. A message too long for an email app is copied, and the email opens with "paste it here".
  6. **D-BUG6-6.** One address (`lib/legal.ts`) and one button. The two notices about premium ending open Account, which has the button.
  7. **D-BUG6-7.** The Privacy page now says that emails reach a Gmail mailbox and are kept there.
  - **There is no "copy an exam" in the app**, so the "copy" of note 40 had nothing to lock.
- Migration: `20270103090000_bug6_premium_plan`, one nullable column, applied to staging and dev. Counts, before and after:

| | Accounts | With premium | Premium payments | Yearly after |
|---|---|---|---|---|
| Staging | 244, 244 | 1, 1 | 1, 1 | 1 (its payment is for 12 months) |
| Dev | 221, 221 | 3, 3 | 3, 3 | 1 (the one with a 12-month payment) |

  The code now on the Vercel site does not know the column and works as before. On both databases every teacher who has an exam already has premium, and nobody has more than 25 workspaces, so nothing locks for anyone today.
- Seed: files updated, not run. `teacher.premium`'s payment is the 12-month package, EGP 1,500. Every seeded exam was already hers, so none moved. **Staging and dev need no reseed.** Only `seed:verify` will ask for the new price until the next one.
- Student pages: none changed.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 437, `check:rtl`, `check:messages`: passed. On a throwaway local database: `check:assessments` 581, `check:assistants` 199, `check:workspaces` 567, `check:admin` 451, `check:permissions` 228, `check:security` 105, `check:account` 153, `check:public` 163; also, because the change touches them, `check:notifications` 314, `check:audit-retention` 43, `check:student-portal` 345, `check:export` 98, `check:config` 22, `check:gate-fixtures` 14 and `check:rls`: none failed.
- **The three contact buttons were tested in a headless browser**, on a local production build with the security policy on: English and Arabic, 1366 and 375, light and dark, 60 checks, none failed. Email app: the link is right and nothing stops it (no real email app was opened). Gmail: the new tab gets the whole message (Gmail itself was not contacted). Copy: the clipboard has it. The page sent no request with anything typed in it.
- Not run: `check:all`, e2e, the seed; no gate on staging or dev. No other page was looked at in a browser.
- Tests written, and run: `scripts/lib/bug6-cases.ts`. The exam cases run the pages' own Server Actions, as the teacher and as the assistant, with premium ended and with none; a student in the middle of an attempt saves and hands in after it ends. The 26th and the 101st workspace are in `check:workspaces`. The rules were broken on purpose, one at a time (the premium check, the workspace limit, the yearly date, a request added to the form), and the tests failed each time.
- Written, not run: `e2e/contact.spec.ts` (new); a free teacher's locked page in `assessments.spec.ts`; the Plans section in `kayedu.spec.ts`; Contact us in the footer in `legal.spec.ts`; the filled-in price in `admin.spec.ts`. The e2e exams are now `teacher.premium`'s (`assessments`, `assessment-essays`, `assessment-results`).
- Assertions changed, OLD → NEW, all three allowed by the prompt:
  1. **Exams in center classes are free → need premium.** `check:admin`, "requirePremium is called only from the assistant and workspace actions": exams join the list. The teachers of `check:assessments` and `check:notifications` are given premium; their assertions did not change. `check:assistants` and `check:permissions` needed no change of an old assertion.
  2. **100 workspaces with premium → 25, or 100 with a yearly plan.** `check:workspaces` §9: the 100 and 101 cases now run on a yearly plan, and the 25 and 26 cases are new.
  3. **One price times months → the packages.** `check:admin`: the price setting's own test became the packages; the second payment is 6 months, not 2; "Expected per month" is EGP 180; Billing has 5 actions, not 6; the removed price writer left the list of actions refused to others. `seed:verify`: EGP 1,500.
  - Not an old assertion: `check:audit-retention`'s list of values already said elsewhere gained the yearly date, for the revoke row, beside the premium's own two dates.
- Docs changed: `docs/00`, `01`, `02`, `03`, `04` (§20.1 new), `06`, `13`, `dev-accounts.md`, `staging.md`, `CLAUDE.md` (rules 6 and 10, conventions). The Privacy page in both languages. The backlog has nothing new.
- Manual checks (English and Arabic, light and dark, at 375 and 1366):
  1. Signed out, open **What is KayEdu** and press **Plans**. Expected: two cards, five prices, "First month free" on Center only.
  2. **Contact KayEdu to buy** on Center, 6 months. Expected: Contact us with that package chosen and a field for the center's name. Press a button with nothing filled in. Expected: it says what is missing.
  3. Fill it in and press each of the three buttons, on a computer and on a phone. Expected: your email app, Gmail in a new tab, and a copied message, each with the subject and every detail. Send yourself one in Arabic.
  4. As `teacher.downtown@…`, open **Exams & homework**. Expected: why it is locked, **Contact KayEdu** and **See plans**, no button to make one. Open a session of hers. Expected: the same on its exams card.
  5. As `teacher.premium@…`, make an exam and publish it. Expected: as before.
  6. As the admin, end that premium in **Teachers**, while a student has the exam open. Expected: the student goes on and hands in; the teacher opens Results and can mark; her draft opens but cannot be changed. Give the premium back.
  7. **Billing → Record premium payment.** Expected: 1, 6 and 12 months; the amount follows; it can be changed. Record 12 months for a teacher without premium. Expected: a **Yearly** badge, and up to 100 workspaces on their Workspaces page.
  8. **Teachers**: give premium with **Yearly plan** ticked. Expected: the same badge. **Limits**: two numbers, 25 and 100.
  9. Account → Premium as any teacher. Expected: exams and homework first in the list of what premium adds.
- For review:
  1. *Decided and done, see "BUG6 follow-up".* **A yearly plan can be renewed only in its last month or so.** Premium cannot reach more than 400 days ahead (an old rule), so a 12-month payment is refused while more than about 35 days are left. Tell me if a teacher should be able to renew earlier.
  2. **The site your team uses still runs the old code** on the dev database. Until `dev` is merged, exams stay free there, and a 12-month payment recorded there is not marked yearly. Mark it after the merge, in **Teachers**.
  3. *Decided and done, see "BUG6 follow-up".* **Deleting a draft is locked too.** Note 40 says "create, edit, publish or copy"; I counted deleting and extending the closing time as editing. The teacher sees the draft, and nothing else.
  4. **A Gmail mailbox will hold names and phone numbers** of people who write to you. The lawyer's paper has the question (section 6, 10b).

### BUG6 follow-up (28 Dec 2026) — early renewal, and two things that still work without premium

- Status: done. BUG6 was already committed (`343915a`) when this started, so this is a commit of its own. BUG7 was not started.
- What changed:
  - **Any plan can be renewed early.** The new months start the day after the current ones end. With a full year left, 1, 6 or 12 more months are accepted; anything past two years from today is refused, and nothing is written.
  - **The 100 workspaces stay to the last minute of the paid year**, also when a shorter plan was added after it. It already worked so; it now has its own tests.
  - **Without premium a teacher can still give more time** to a published exam or homework that is open. Nothing else about it can change, and a closed one stays closed.
  - **Without premium a teacher can delete a draft.** A published one follows the old rules.
  - **The assistant can do the same two things**, if they may manage exams. They see only drafts and open published ones, and no other page.
- Decisions taken (in full in `docs/00` §5.1; the three rules are the founder's, the rest is mine):
  1. **D-BUG6-8.** 400 days became 24 months from today: a yearly plan and one more full plan exactly. The same limit holds for a date you pick by hand in Teachers.
  2. **D-BUG6-9, D-BUG6-10.** The same single check, asked without premium by these two only. Deleting reads the status under the row's lock and asks for premium again unless it is a draft. An archived workspace still takes neither.
  3. **D-BUG6-11.** An assistant's whole access ended with the premium, so "the same for his assistant" needed an opening. It gives the exam right alone, whatever else the assistant holds. No results, no marking, no preview. The teacher's name is in the assistant's role list only while something is left to extend or delete.
- Migration: none. Seed: none. Student pages: none changed.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 437, `check:rtl` 7, `check:messages` 87: passed. On a throwaway local database: `check:assessments` 600, `check:assistants` 199, `check:workspaces` 572, `check:admin` 464, `check:permissions` 230; also, because the change touches them, `check:security` 105, `check:account` 153, `check:notifications` 314, `check:student-portal` 345, `check:audit-retention` 43: none failed.
- Not run: `check:all`, e2e, the seed; no gate on staging or dev; no page was looked at in a browser. "By page" in the tests means the page's own Server Actions, and what the real page sends to the browser.
- Tests written, and run (`scripts/lib/bug6-cases.ts`, `check:workspaces` §9 and §17f): a renewal on the last day and with a full year left, each with 1, 6 and 12 months; two years left and 13 months left; leap years; the billing page's own action; each of the two writes and every refused one, by the teacher and the assistant, by page and by direct call, with premium ended and with none; an assistant who can only review, who was removed, or at a branch that allows none. The rules were then broken on purpose, and the tests failed for each.
- Written, not run: a free teacher extends and deletes in `e2e/assessments.spec.ts`.
- Assertions changed, OLD → NEW, only the lines about these rules:
  1. **At most 400 days → 24 months.** `check:admin` §9 and §12g: 400 allowed and 401 refused became the last day of the two years and the day after; the payment refused as too far is now one with over 13 months left.
  2. **Extending is refused without premium → allowed while it is open.** The BUG6 cases, and `check:workspaces` §17f.
  3. **Deleting is refused without premium → allowed for a draft.** The same two. In their place, deleting a published one is still refused.
  4. The two source checks that counted six writers asking for premium (`check:assessments`, `check:workspaces`): four, and two without.
  - The old checks that an assistant loses the experience when premium ends pass unchanged.
- Docs changed: `docs/00`, `02`, `03`, `04`, `dev-accounts.md`, `CLAUDE.md` rule 6. The Privacy page stays true and did not change. On the teacher's Assistants page, the line about ended premium says what is left.
- Manual checks (English and Arabic, light and dark, at 375 and 1366):
  1. As the admin, **Billing → teacher.premium → Record premium payment**, 12 months. Expected: it is accepted and starts when her year ends. Once more. Expected: refused, "at most 2 years from today".
  2. End that premium in **Teachers**. As `teacher.premium@…`, open a published exam that is open. Expected: the notice, **Extend**, no Unpublish. Give it more time.
  3. Open a draft of hers. Expected: read only, with **Delete draft**. Delete it.
  4. As `assistant.premium@…`. Expected: only **Exams & homework** in the menu, only drafts and open ones, no New exam and no Results. Extend one and delete one.
  5. Give the premium back. Expected: everything as before, for both.
- For review: a premium given by hand in Teachers may now also run up to two years, not 400 days.

## BUG7 — Exam sessions and taking an exam

- Status: done
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 33. Exam session | Done | A session could only be regular or a revision, and a revision on a class could not have its own cut | `/en/sessions` → New session; `/en/teacher/sessions` → an exam session; `/en/student/discover?view=revisions` |
| 34. Calendar colours | Done | Exams had the branch's own colour, close to the blue of Upcoming | `/en/student/calendar`, `/en/teacher/calendar`, `/en/parent/calendar` |
| 35. Taking an exam | Done | The bar with Previous and Next stopped under the question, so on a short question it was in the middle of the screen | `/en/student/assessments`, start any exam |

- What changed:
  - **A new session is Regular, Revision or Exam**, one choice, in New session, in the teacher's request and in the approval. An exam session does everything a revision does: length, seats, booking, its own price, and nobody is marked Absent.
  - **Its own cut.** A revision or an exam on a class can have its own branch cut. Blank means the class's. Before, only a one-time session had one.
  - **An Exam badge**, orange, with an icon, everywhere a revision has its badge. The tab on Discover and Explore is **Revisions and exams**.
  - **One online exam can be attached** to an exam session by its teacher, or their assistant, with premium: a new one, or a draft. Only the students checked in to that session can open it, enrolled in the class or not. The server asks at every step.
  - **Orange on the three calendars** for an exam that is ahead, as a diamond, and with the word. Upcoming stays blue. What is over keeps its status colour.
  - **The exam screen:** the time and the progress stay at the top, Previous and Next at the bottom of the screen. Answers are larger, the list of questions shows which are answered, and the last step says what is missing before Submit.
  - **The owner's Excel file** says "Exam", and a session's own cut.
- Decisions taken (D-BUG7, in full in `docs/00` §5.1):
  1. **D-BUG7-1.** One rule for a revision and an exam, so they cannot drift apart. Requests sent before this still read as what they were.
  2. **D-BUG7-2.** The own cut is for revisions too, since note 33 says "as for a revision". If the branch approves a request with a cut of its own, the teacher confirms it first.
  3. **D-BUG7-3.** The session's own teacher attaches, a substitute too. Only a draft is attached, moved or taken off. On a one-time session the exam has no class to go back to, so it is moved or deleted.
  4. **D-BUG7-4.** Checked in means Present or Late. If staff take a check-in back, the exam closes for that student, also in the middle of it. What was saved stays and is graded at the end.
  5. **D-BUG7-5.** The student's and the parent's session page says there is an online exam, before the check-in too, without its name. No notice is sent at check-in.
  6. **D-BUG7-6.** A rescheduled session takes its exam with it, and the exam's times move by as much, unless a student has started.
  7. **D-BUG7-7 … -9.** The orange, and the layout of the exam screen.
- Migration: `20270104090000_bug7_session_kind_exam` (the enum value alone), then `20270104090100_bug7_exam_session` (one nullable column with a unique index, one column made nullable, two CHECKs, and one CHECK stated again for the new kind). Applied to staging and dev. No row changed:

| | Sessions | Revisions | Exams and homework | Without a class |
|---|---|---|---|---|
| Staging, before and after | 694, 694 | 2, 2 | 9, 9 | 0, 0 |
| Dev, before and after | 688, 688 | 3, 3 | 14, 14 | 0, 0 |

- Seed: the seeded requests are written in the new shape; no exam session was added. Not run, and **no reseed is needed**.
- Student pages: questions to the database, before → after, on a local database with one class, four sessions and one exam:

| Page | No exam session | With an online exam attached |
|---|---|---|
| Exams & homework | 13 → 13 | 14 → 16 |
| One exam | 14 → 14 | 14 → 14 |
| My schedule | 28 → 28 | 28 → 28 |
| Calendar | 26 → 26 | 27 → 29 |
| My requests | 6 → 6 | 6 → 6 |
| Discover (either tab) | 24 → 24 | 24 → 24 |
| A revision or exam on Discover | 32 → 32 | 32 → 32 |
| A session | 21 → 21 | 22 (new) |
| Parent: schedule | 38 → 38 | 39 → 41 |
| Parent: exams and homework | 13 → 13 | 14 → 16 |
| Parent: calendar, a session, one exam | 21, 19, 14, unchanged | unchanged |

  The two more are the exam session and the student's own check-in. They are asked once, however many exams there are, and only when one is attached.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: passed. On a throwaway local database, the named ones: `check:one-off-sessions` 136, `check:assessments` 646, `check:assistants` 204, `check:student-portal` 359, `check:teacher-portal` 143, `check:approvals` 244, `check:public` 163, `check:settlements` 131, `check:export` 99. Also, because the change touches them: `check:parent` 260, `check:workspaces` 572, `check:notifications` 314, `check:permissions` 230, `check:session-lifecycle` 190, `check:enrollment` 144, `check:reception` 129, `check:isolation` 83, `check:security` 105, `check:class-periods` 152, `check:audit-retention` 43, `check:gate-fixtures` 14, `check:payments` 150, `check:catalog` 221, `check:analytics` 100, `check:people` 327, `check:performance` 6, `check:rooms` 124, `check:class-creation` 211, `check:timezone` 84. None failed.
- Not run: `check:all`, e2e, the seed; no gate on staging or dev. **No page was looked at in a browser**, so the exam screen's layout is checked from its code only. Please do manual checks 6 to 9 yourself.
- Tests written, and run (`scripts/lib/bug7-cases.ts`):
  - An attached exam refuses a student who is enrolled and not checked in, marked Absent, checked in to another exam session, neither enrolled nor checked in, or of another branch: on the list, the page, start, save, "still here", hand in, essays and result, by the page's own actions and by direct call.
  - A checked-in student who is not in the class takes it to the end. A check-in taken back closes it, and the attempt still ends by itself.
  - No page and no answer says what is correct before it closes. The same search then finds it on the same page once it has closed.
  - Two exams attached at once: one wins. The database refuses every wrong shape.
  - An exam session with its own cut, fixed or a percentage, on a class and one-time, pays the teacher the right amount, also when the class's cut changes later.
  - A teacher's request, an approval with its own cut, an assistant with and without the right, a reschedule, a delete.
  - Eight rules were then broken on purpose, one at a time, in copies of the code: the tests failed for each.
- Written, not run: `e2e/assessments.spec.ts` measures the exam screen at 375, held sideways, on a tablet and on a PC. No other spec needed a change.
- Assertions changed, OLD → NEW:
  1. **A session is Regular or a Revision → or an Exam** (allowed 1). `check:reception`: "Enrol in the class" is hidden for an exam too. `check:one-off-sessions`: an old page that ticks "revision" still makes a revision. The request cases (AA14, BUG5) and `seed:verify` say `kind` where they said `revision`. `check:student-portal`: the public list of what a revision's card may show gains one word, which of the two it is.
  2. **Six writers of exams → seven.** `check:assessments` and `check:workspaces` count the writers that ask for premium: 4 → 5, the new one attaches. It is as strict as before.
  - "An exam opens for enrolled students" (allowed 2) needed no old assertion changed: an exam that is not attached works as before, and those tests pass as they were.
- Docs changed: `docs/00`, `01`, `02`, `03`, `04`, `05` (entry 29), `13`, `dev-accounts.md`, `CLAUDE.md` (rules 6 and 8, conventions). The Privacy page in both languages: teachers see the students in their classes **and sessions**.
- Manual checks (English and Arabic, light and dark, at 375 and 1366). **Do them on staging or locally, not on the dev database, until `dev` is merged** (see "For review" 1):
  1. As a manager, **Sessions → New session**, on a class. Expected: Kind of session with three choices. Choose Exam, give it 150 as a price and 60 as the branch's part. Expected: the example under the cut shows 60 and 90.
  2. Open that session. Expected: an orange **Exam** badge. Check a student in, take the payment, end the session. Expected: nobody is Absent, and Pay teacher gives 90 for each payment.
  3. As a student, **Discover → Revisions and exams**. Expected: the exam session with an Exam badge; book it.
  4. As the teacher, with premium, open the session → **New online exam**. Expected: its times are filled in. Publish it. Then as a student who is enrolled and not checked in. Expected: the exam is not in Exams & homework; the session's page says it opens only for students who are checked in. Check them in at the desk. Expected: it is there, and opens.
  5. Take the check-in back while they are in it. Expected: their next answer is refused, and the exam is gone from their list.
  6. Take any exam on a phone, upright. Expected: the time at the top and Previous and Next at the bottom of the screen, also on a short question; the button between them opens the list of questions.
  7. An essay question on a phone, with the keyboard open. Expected: the time is still visible, the page does not zoom, and the bar does not cover what you type.
  8. The same phone held sideways. Expected: thinner bars, answers two across, nothing hidden.
  9. A tablet and a PC. Expected: the question in a comfortable width; from a laptop's width the list stands beside it. Go to the last step. Expected: how many are answered and not, then Submit, then a confirmation.
  10. The three calendars in a month with an exam session. Expected: an orange diamond ahead, "Exam" in the day's list and under the grid; a past one in green, amber or red.
  11. As a teacher, ask a branch for an exam session with your own price. As the branch, approve it with a cut of its own. Expected: the teacher is asked to confirm.
  12. As `assistant.premium@…`, open a draft exam of hers. Expected: the same Exam session card.
- For review:
  1. **Do not make an exam session on the dev database until `dev` is merged.** The site your team uses runs the old code there, and it cannot read the new kind: pages that list that session would fail. Nothing I ran created one.
  2. **A revision can now have its own cut** (D-BUG7-2). Tell me if you want that for exams only.
  3. **Not checked in, the student is told that an online exam exists** (D-BUG7-5), without its name or times. It can be hidden if you prefer a surprise.
  4. **Change hours on the day does not move the exam's times** (D-BUG7-6). If a session starts late, the teacher gives the exam more time.

---

## BUG8 — Private classes and the teacher's lists

- Status: done
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 36. Long session lists | Done | A private class listed every session of its whole period, and the teacher's Sessions had three long tabs and no date filter | `/en/teacher/sessions`; a workspace → Sessions; a workspace class |
| 36. Registration link | Done | The link worked until the class ended, and its card was under the students | A workspace class; a workspace session |
| 37. Workspace students | Done | Each student had up to five buttons, and linking needed an invitation or a code | A workspace → Students → any student; `/en/your-centers` as the student |
| 38. Earnings in parts | Done | One total mixed everything a teacher earns | `/en/teacher/earnings` |

- What changed:
  - **Sessions are short.** The teacher's Sessions and a workspace's Sessions open on the next 6 and the last 3 that ended or were cancelled. A private class opens on its next 3 and its last finished one. Each has a from-to filter, and Sessions has a class filter too. The filters stay in the address.
  - **The registration link** stands above the students, and works for 1 day or 7 days. A link already out keeps its date.
  - **The students' list has no buttons.** A row opens the student's page: details with Edit, classes, sessions, payments, homework and exams, the parent. Parent code is in a small More menu there.
  - **Linking is by the phone.** The student confirms the number and presses **That's me**; the parent presses **My child**. The question names the workspace and the teacher. The teacher sees **Linked** after a yes, and nothing before it.
  - **Edit can change a student's phone now.** It asks the same question as at a branch when the student is already linked.
  - **Earnings has four parts**, each with its total. The three add up to All together, always. Private classes also shows the money by payment method.
- Decisions taken (D-BUG8, in full in `docs/00` §5.1):
  1. **D-BUG8-1.** A workspace asks by the same rules, limits and switches as a branch. A teacher is never asked about their own students. An archived workspace still asks. That's me there gives the account no grade or system.
  2. **D-BUG8-2.** Nobody is invited and no share code is made any more. An add and an edit do not even look for an account, so the answer cannot give one away.
  3. **D-BUG8-3.** Edit follows the branch's phone rule: Same student or Wrong person, three changes an hour. A new number also counts on the add limit.
  4. **D-BUG8-4.** What was already sent still works. A yes, or the record changing hands, ends it. A no declines the invitation.
  5. **D-BUG8-5, -6.** What the student's page shows, and Parent code in More. The page is the teacher's alone; an assistant has none.
  6. **D-BUG8-7.** A live session comes first. A session cancelled for a later day is not in "Last": the date filter finds it. Chosen days are listed oldest first, 25 a page. The assistant's copies follow.
  7. **D-BUG8-8.** 7 days is the default. A link never outlives its session's start or its class's end, as before.
  8. **D-BUG8-9.** A part with nothing to see reads None, not 0. An assistant still sees no workbooks and no payment methods.
- Migration: none.
- Seed: the two invitations it needs are now written as old ones, because an add no longer makes them. Not run, and **no reseed is needed**.
- Student pages: questions to the database, before → after, for a student whose number is on a center's record, and then on a private teacher's too:

| Page | A center's record only | With a private teacher's record too |
|---|---|---|
| Your centers | 18 → 18 | 18 → 22 |
| After sign-in (select-center) | 10 → 10 | 10 → 10 |
| My schedule | 29 → 29 | 29 → 33 |
| Discover | 32 → 32 | 32 → 36 |
| Notifications | 56 → 56 | 56 → 60 |
| Account | 106 → 103 | 106 → 114 |

  The four more read the teacher's name. They are asked only while a private teacher's record waits for an answer, and stop once it is answered. Account reads the questions more than once; I did not look into why it now asks 3 fewer in the first case.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: passed. On a throwaway local database, the named ones: `check:workspaces` 604, `check:phone-match` 179, `check:parent` 267, `check:analytics` 107, `check:teacher-portal` 153, `check:assistants` 204, `check:isolation` 87, `check:security` 109. Also, because the change touches them: `check:people` 327, `check:student-portal` 359, `check:notifications` 314, `check:account` 153, `check:public` 163, `check:phone-verification` 135, `check:admin` 464, `check:permissions` 230, `check:approvals` 244, `check:one-off-sessions` 136, `check:class-periods` 152, `check:workbooks` 206, `check:payment-methods` 52, `check:export` 99, `check:rls`, `check:performance` 6, `check:audit-retention` 43, `check:gate-fixtures` 14, `check:filters` 36, `check:timezone` 84. None failed.
- Not run: `check:all`, e2e, the seed; no gate on staging or dev. **No page was looked at in a browser.** The new pages were opened by the tests in English and Arabic, which proves what is on them, not how they look.
- Tests written, and run (`scripts/lib/bug8-cases.ts`):
  - **GO3's attacks with a private teacher as the attacker, all refused.** They type someone's number as a student's, as a parent's, then edit it: they see their own record only, that person's center is unchanged row by row, and no page of the parent portal shows it to them.
  - **The same answer either way:** adding and editing a number with an account and one without give the same answer, page and audit rows, by the lib and by the page's own action, also after a "Not me".
  - That's me moves one record with its class, attendance and payment as they were. My child opens the workspace alone. Two places for parents, by the question and by a code.
  - Invitations, share codes and parent codes sent before still work; what ends them.
  - The page: another teacher, another workspace's student and an id that does not exist all get "not found". It holds nothing of the account.
  - The lists: 6 and 3, 3 and 1, a live one first, the filters, the pages, "how far back", nobody else's class.
  - The link: 1 day, 7 days, nothing else; one already out works past a week.
  - The parts add up to All, with refunds and voids; the methods add up to Private classes.
  - **14 rules were then broken on purpose**, one or two at a time, in copies of the code. The tests failed for each: a teacher asked about their own students, old offers not withdrawn, an invitation not declined, an invitation to the old number left waiting, an add that invites, a parent link that opens everything, seven sessions, a 30-day link, a cancelled session in a class, a voided payment on the page, a total without workbooks, a student of another workspace, a share code made by an action, a colleague's class in the address.
- Found and fixed on the way: a first version asked 17 more questions of the database on every sign-in, to hide a second card for the same record. It now asks only when an invitation is waiting.
- Written, not run: `e2e/workspaces.spec.ts` (That's me instead of the invitation, the student's page, an old share code, the short lists, Earnings), `e2e/teacher.spec.ts` (My sessions, the date filter), `e2e/assistants.spec.ts` (Earnings).
- Assertions changed, OLD → NEW:
  1. **A workspace student joins by invitation or share code → also by That's me** (allowed 1). `check:workspaces`: "an add invites the account" → "an add writes no invitation and no notice, whoever holds the number"; the invitations its older sections need are sent as before BUG8. There are 8 student and invitation actions in place of 10, and 3 share-code actions in place of 4, so the counts that prove each one takes the person from the sign-in went down with them. `scripts/lib/bug3-cases.ts`: the list of places that make a one-time code has no share code.
  2. **A workspace is never asked about → it asks too** (allowed 2): `check:phone-match` 1, `scripts/lib/go3b-cases.ts` 1 (`check:parent`), both now checking that it answers for its own record alone. The founder's sentence below, as quoted there.
  3. **A link lasts until the class ends → 1 or 7 days** (allowed 3): `check:workspaces`.
  4. **The test BUG1B proposed**, renamed as approved. The check is the same.
  - Not protected, changed with the screens: `check:teacher-portal`, `check:assistants` and `check:filters` name the new tabs, list and filter. `check:assistants` also forbids the new writers and the new page to an assistant.
- Docs changed: `docs/00`, `01`, `02`, `03`, `04`, `05` (58 delivered, 91 and 92 new), `06`, `13`, `GO-batch.md`, `dev-accounts.md`, `staging.md`, `CLAUDE.md` (rule 4, conventions). The Privacy page in both languages.
- Manual checks (English and Arabic, light and dark, at 375 and 1366), with the seeded accounts. Workspaces: `teacher.premium@…` → **Premium Physics**.
  1. **Sessions** in the sidebar. Expected: Next sessions (up to 6), Last sessions (up to 3), and the filters above. Choose a from-to and a class. Expected: one list, oldest first; open a session and go back: the filters are still there.
  2. The workspace → **Sessions**, then a class. Expected: 6 and 3; then 3 and 1. The **Registration link** card is above Students, with For 1 day and For 7 days.
  3. The workspace → **Students**. Expected: a plain list, no buttons. Open one. Expected: Edit, More, and the sections. More has Parent code.
  4. **Edit**, change the phone of a linked student (`student.workspace@…`). Expected: Same student or Wrong person is asked, and nothing is saved until you answer.
  5. Add a student with your own test number, then sign up with it as a student. Expected: "Is this you?" with the workspace, "With …" and Private class. Press That's me. Expected: the classes are on your schedule, and the teacher sees Linked.
  6. Add another student with a parent's number, and sign in as that parent. Expected: only this workspace's child and classes.
  7. As `student.invited@…`, the hub. Expected: one question or one invitation card for the record, never both.
  8. **Earnings.** Expected: four buttons with totals; the last three add up to the first. Private classes ends with By payment method. On a phone, two buttons in a row, nothing cut.
  9. As `assistant.premium@…`, Earnings. Expected: no Workbooks and codes, no payment methods.
- For review:
  1. **While "Is this you?" and "Is this your child?" are off on production, a private student cannot link by phone.** They are off until the WhatsApp keys are in (`docs/14`, `docs/16`). Until then a new private student links only through a registration link, and the Add window says so. A registration link makes a record of its own: it never joins the one the teacher typed.
  2. **Your sentence on the phone screens changed**, because it named centers only. Now: "When you confirm your number, KayEdu shows you the centers and private teachers that registered a student with it. You choose which records are yours. They cannot see each other's records."
  3. **A session cancelled for a later day is not in the short list.** Right after cancelling, it is found with the date filter.
  4. **By payment method is usually one line.** A workspace has one method, Cash, until a payment is corrected.
  5. **Not built, in the backlog:** sending a student's new number to a private teacher (91), and a list of linked parents with Remove on the page (92).
  6. Number 5 of "Needs your approval": old code to remove later.

---

## BUG9 — Logo, home screen and account tabs

- Status: done.
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 42. Logo | Done | There was no version for light pages, so the logo sat on a navy plate; it was drawn small everywhere | `/en/explore`, top left; the admin and a student's sidebar; the browser tab |
| 43. Home screen | Done | The app had no web manifest, and no page explained how | Account → **App** |
| 44. Account in tabs | Done | Every section was on one long page | `/en/account`, as each role |

- What changed:
  - **The logo follows its background.** White and blue letters on navy, dark letters on white. The navy plate is gone.
  - **It is bigger.** On Explore it fills the bar (40 → 72px, 36 → 56 on a phone). In the admin and every menu with no branch, the side-by-side logo is across the top of the sidebar.
  - **Every icon is the whole logo** on its own dark navy: the browser tab, the phone's home screen, "Powered by KayEdu".
  - **Account → App → Add to home screen**, for every role. Chrome, Edge and Android open their own install window. iPhone and iPad show three short steps. A device that has it says so. Other browsers get their own steps or a plain sentence.
  - **Account has tabs**: Profile, Security, Family, Study, Teacher, Assistant roles, Signature, Premium, App. Each person sees only their own. On a phone they are a menu.
  - **The tab is in the address.** Back walks the tabs, and an old link such as `/account#premium` opens the right one.
  - **Something typed is asked about** before another tab opens, and before the browser's Back.
- Decisions taken (D-BUG9, in full in `docs/00` §5.1):
  1. **D-BUG9-1.** The background decides, never the theme alone: the sidebar is navy in light mode too.
  2. **D-BUG9-2.** Icons sit on `#010824`, the colour of your own picture. The tab icon is a small navy tile, so its white letters show on a light tab.
  3. **D-BUG9-3.** The other bars go to 56px, "Powered by KayEdu" to 24 and the footer to 32, because the whole logo cannot be read smaller.
  4. **D-BUG9-4.** The card is only in Account. No banner and no reminder. No service worker, nothing offline.
  5. **D-BUG9-5.** English and Arabic have a manifest each, but they are one app: changing the language later does not make a second one. It opens at the person's own home.
  6. **D-BUG9-6.** "Assistant roles", not "Assistants": a premium teacher already has a page called Assistants. Signature and App are tabs of their own. Join a private class is in Study, or in Family for a parent. A tab that is not theirs goes to Profile.
  7. **D-BUG9-7.** A section's anchor is never renamed. Notices now name the tab, so they do not open Profile first.
  8. **D-BUG9-8.** Leaving Account for another page does not ask, as before.
- Migration: none.
- Seed: none.
- Student pages: Account only. Questions to the database, before → after, for a student at one center, as rendered by the tests (the sign-in check is not in it, so the numbers are lower than BUG8's for the same page):

| Tab | Before (one page) | After |
|---|---|---|
| Profile | 70 | 52 |
| Family | 70 | 61 |
| Study | 70 | 42 |
| Assistant roles, Premium | 70 | 39 |
| Security, App | 70 | 38 |

- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 445, `check:rtl`, `check:messages`: passed. The named ones: `check:account` 182, `check:public` 171, `check:permissions` 236 (on a throwaway local database). Also, because the change touches them, each on a local database: `check:notifications` 314, `check:phone-verification` 135, `check:admin` 464, `check:parent` 267, `check:teacher-portal` 153, `check:phone-match` 179, `check:security` 109, `check:isolation` 87, `check:assistants` 204, `check:student-portal` 359, `check:people` 327, `check:gate-fixtures` 14. None failed.
- Not run: `check:all`, e2e, the seed; no gate on staging or dev. **No page was looked at in a browser, and nothing was installed on a real phone.** The logo files were looked at, on light, navy and dark.
- Tests written, and run (`scripts/lib/bug9-cases.ts`):
  - **Every old link opens the right tab**, and the page has every anchor the list names.
  - **Nobody sees or opens a tab that is not theirs.** The real page is opened with every tab, as a student, a student under 15, a parent, a teacher, an Owner, a former manager, a teacher who also studies, a KayEdu admin and a new account; their own ones in both languages. Each open tab holds nothing of another.
  - Back and Forward, with and without something typed, on a stand-in for the browser's history.
  - Twelve browsers, each with its own way; every step has its words in both languages.
  - The manifest: its icons exist at the size it says; no sign-in check, language redirect or security rule stops it; no service worker anywhere.
  - **Seven rules were then broken on purpose**, and the tests failed for each one: a tab opened without asking whose it is, a tab given to everybody, an old link to the wrong tab, Back without the question, a tab without the question, an app that opens on another page, and a security policy that refuses the manifest.
- Written, not run: `e2e/account-tabs.spec.ts` (new: old links, tabs that are not theirs, Back, the question, the manifest as a guest). Changed to open the right tab: `account`, `admin`, `assistants`, `owner`, `parent`, `receipt` and `teacher` specs.
- Assertions changed, OLD → NEW:
  1. **The logo's files, sizes and plate** (allowed 1), in `check:design`: a white or navy plate → no plate, the background decides; three files → five; `icon.png` 512 → 192; the favicon now has 16, 32 and 48; the top bar with no branch has the full logo at every width; new lines for the phone icons and the sidebar.
  - Not protected, changed with the screens: two lines of `check:notifications` (`/account#study-details` → `/account?tab=study#study-details`, and the same for premium).
- Docs changed: `docs/00`, `02` (§19 new), `03`, `04`, `11` (rewritten, with new example pictures), `brand-source/README.md`, `CLAUDE.md`. The Privacy page did not change: nothing new is kept.
- Manual checks (English and Arabic, light and dark, at 375 and 1366), with the seeded accounts:
  1. `/en/explore`. Expected: a big logo that fills the bar; dark letters in light mode, white in dark mode. On a phone, nothing touches or wraps beside it.
  2. Sign in as the admin, then as `student.downtown@…`. Expected: the side-by-side logo across the top of the navy sidebar. Make the sidebar narrow. Expected: the small one.
  3. The browser tab, in a light and in a dark browser. If you still see the old icon, close the tab and reload with Ctrl+F5.
  4. As `manager.downtown@…`. Expected: your branch's own logo at the top, and "Powered by KayEdu" at the foot, readable.
  5. Print a receipt. Expected: the logo with dark letters at the foot, in dark mode too. The student ID card has none.
  6. **Account → App**, on a computer in Chrome or Edge. Expected: a button; press it; the browser's window opens; install. Expected: KayEdu opens in its own window, at your home. Back in the browser, the card says it is on this device.
  7. The same on an Android phone in Chrome, and on an iPhone in Safari with the three steps. This needs a deployed site (https). Expected: the icon is the whole logo and is not cut. On the iPhone you may have to sign in once more.
  8. **Account** as a student, a parent, a teacher, an Owner and the admin. Expected: only their own tabs. On a phone, a menu.
  9. Open `/en/account#premium`, then `/en/account#security` in a new tab. Expected: the right tab each time.
  10. In Profile, change your name without saving, then press another tab. Expected: "Leave without saving?". Keep editing keeps it. Press the browser's Back. Expected: the same question, and the page does not move.
  11. Open three tabs one after the other, then press Back twice. Expected: each one again, in order.
- For review:
  1. **The browser's Back and the install window are proved by tests only.** Please try numbers 6, 7 and 10 on real devices before the merge.
  2. **At 16 and 32px the name in the icon is too small to read**, as with any whole logo. The cap and the globe are clear.
  3. **In `KAYEDU-horizontal-transparent` the globe is an oval.** It is so in the file you sent (1502 x 720 after trimming); the app draws it in the same shape. If you did not mean it, ask the designer for a round one and run `npm run brand:import` again.
  4. **Two files in `brand-source/` are not used any more**: `icon.png` (the cap alone) and `logo-full-on-dark.png` (a copy of `KAYEDU-logo-transparent.png`). I did not delete them; you can.

## BUG10 — The center's Schedule: when are we free?

- Status: done.
- Notes: none of the 44. It is the founder's plan of 27 Dec 2026, in place of the offline desk.
- What changed:
  - **Schedule** is in the menu, just above Sessions, for the Owner, managers and the receptionist.
  - **The week on top**: yesterday, today and the next seven days, all on one screen. Each day is one bar that fills as the rooms fill, and says "Full" where nothing is left. Point at any part for its time and the free rooms by name.
  - **The day under it**, room by room: every session with its time, class, teacher and "18 of 24", and every free time between them. On a phone it is a list.
  - **Press a free time and New session opens**, with the day, the time and the room already chosen. **See the week** on the Dashboard brings you here.
  - **Find a free time**: how long, how many students, which teacher. It joins rooms that can be joined. **Copy free times** makes a text to send, with days, times and seats only.
  - **Things to look at**: a room or a teacher booked twice, a session with no room, one outside the opening hours. Each has its link.
  - **Requests** waiting for an answer are drawn with a dashed line and never make a room busy. **Print the week** is for the wall, on A4 paper.
  - **The offline desk is not planned** now, in `docs/00`, `03`, `05` (entry 93) and `10`.
- Decisions taken (D-BUG10, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-BUG10-2.** The bars use the branch's own colour, never green, amber or red: a busy room is neither good nor bad.
  2. **D-BUG10-4.** A holiday offers no free time, although New session only mentions it. While the branch is paused today, no day offers any.
  3. **D-BUG10-5.** After you press a free time, choosing a class fills only its teacher. The time and the room stay as you pressed them.
  4. **D-BUG10-6 (own idea).** In a long gap, where you press is when the session starts, on the half hour. The page shows it before you press.
  5. **D-BUG10-8.** The copied text has the branch's name as its title.
  6. **D-BUG10-9.** Only the line at the time now moves by itself. After midnight the page says that a new day has started.
  7. **D-BUG10-10.** The printed week is today and the next six days, with no students, numbers, phones or amounts.
  8. **D-BUG10-11.** Only requests for a new class or a new session are drawn. A request to move a session is on Approvals, as before.
  9. **D-BUG10-12 (own idea).** An amber mark in the week shows which days have something to look at. Sessions that run into one another are one line; three lines show, then **Show all**.
  10. **D-BUG10-13.** With one teacher chosen, another teacher's session says "Taken", so its room never looks free.
  11. **D-BUG10-14.** On a phone the nine days are tiles, five and four, and the tenth is Refresh.
  12. **D-BUG10-15.** Rooms are joined only when no single room is big enough.
- Migration: none.
- Seed: none.
- Student pages: none changed.
- Questions to the database: the page asks **17**, or **23** for who answers requests. The number is the same for 1 session and for 43, for 1 room and for 8. Choosing another day asks nothing: not one request leaves the browser.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 446, `check:rtl`, `check:messages`: passed. The named ones, each on a throwaway local database: `check:schedule` 103 (new), `check:rooms` 124, `check:one-off-sessions` 136, `check:permissions` 236, `check:isolation` 87, `check:visibility` 68, `check:branches` 68, `check:approvals` 244. Also, because the change touches them: `check:class-creation` 211, `check:session-lifecycle` 190, `check:enrollment` 144, `check:student-portal` 359, `check:reception` 129, `check:security` 109, `check:public` 171, `check:timezone` 84, `check:filters` 36, `check:audit-retention` 43, `check:gate-fixtures` 14. None failed at the end. Two did once on the way (`check:security` and `check:class-creation` read the Sessions page's own teacher list, which I had moved): I put the list back, and changed neither test.
- **Looked at**, on the built app with a local database and made-up branches (1, 5 and 12 rooms, an empty week, a very busy one, a branch with no rooms), in a headless browser: 375, 768, 1366 and 1920 in English; 375 and 1366 in Arabic and in dark. No page scrolls sideways, no error on any page. What looked wrong was fixed and looked at again: words cut in narrow blocks and gaps, bars too pale, English titles on the wrong side in Arabic, the chosen day hard to see in dark, too many lines in Things to look at.
- Not run: `check:all`, e2e, the seed; no gate on staging or dev. Dev and staging were not touched. Nothing was tried on a real phone, and nothing was printed on paper.
- Tests written, and run (`npm run check:schedule`, new, and in CI):
  - **The page and New session agree.** Every half hour of a week is asked of the real New session check, 915 of them: a time that the page calls free saves with no warning, and a busy one gives one. A free time made five minutes longer gives a warning too.
  - The two days when Egypt moves its clock, a day with no opening hours, a closed day, a holiday, a pause, a session in two rooms, joined rooms, back-to-back sessions.
  - The questions to the database, counted in a small and a big branch.
  - **Another branch is never read or named**, also when a teacher is busy there.
  - The real page, opened as an Owner, a manager, a receptionist and an accountant: each gets only what they may. No student name, phone or amount is in it.
  - **Seven rules were then broken on purpose**, and the test failed for each one: a gap that ignores the next session, a paused branch that offers times, a finder that forgets the teacher, a cancelled session that takes a room, requests sent to everybody, a page with no permission, and a double booking that is not said.
- Written, not run: `e2e/schedule.spec.ts` (new): a manager finds a free time on another day and creates the session from it. The same steps were walked by hand-written script on the local copy, in English at 1280 and in Arabic at 375, and both saved a session.
- Assertions changed, OLD → NEW:
  1. **The center menu gains Schedule** (allowed 1), just above Sessions, for every role that has Sessions: `scripts/lib/expected-nav.ts`, read by `check:permissions` and the browser tests of the menu.
- Docs changed: `docs/00`, `02` (§20 new), `03`, `04` (§26 new), `05` (entry 93), `06`, `10`, `dev-accounts.md`, `CLAUDE.md`. The Privacy page did not change: nothing new is kept.
- Manual checks (English and Arabic, light and dark, at 375 and 1366), with the seeded accounts:
  1. As `manager.downtown@…`, press **Schedule**. Expected: nine days on one screen, today marked, with a line at the time now. Somebody asks "Are you free on Sunday at 5?": you can answer without pressing anything but Sunday.
  2. Point at parts of a bar. Expected: the time and the free rooms by name.
  3. Press another day. Expected: it opens at once, and the day is in the address. Reload: the same day.
  4. Move the pointer along a long free time, then press. Expected: New session, with that day, time and room. Choose a class and save. Expected: no warning, and the session is on the page.
  5. **Find a free time**: 2 hours, then a number of students bigger than your biggest room. Expected: rooms together, such as "Room A + Room B", or nothing if they cannot be joined. Choose a teacher. Expected: the hours of that teacher's sessions go.
  6. **Copy the week**, and paste it in WhatsApp. Expected: days, times and seats; no class, teacher or room.
  7. Press a session. Expected: a small card, and **Open session**.
  8. Choose one teacher in the filters. Expected: the other sessions say "Taken", and the free times do not change.
  9. On a day with a waiting request, switch **Requests** off and on. Expected: the dashed block goes and comes, and the free times stay the same.
  10. **Print the week**, on A4 paper. Expected: a page or two for a branch with a few rooms, easy to read on a wall, with the days at the top of each page.
  11. As `receptionist.downtown@…`. Expected: the same page, free times as words with no plus sign, and no requests.
  12. On a phone: the nine tiles, the list, and **Find a free time** at the bottom. In Arabic, time runs from right to left.
  13. With the keyboard: Tab to the week, then the arrows, then Enter.
- For review:
  1. **A holiday offers no free time** (decision 2). If you do teach on some holidays, tell me: it is one line.
  2. **Requests to move a session are not drawn** (decision 8). They can be added later if you want to see them here.
  3. **A very busy branch prints on several pages.** With five rooms it was 2 pages, with twelve full rooms 6 (made into a PDF, not printed). Smaller letters would save pages and be harder to read from a distance.
  4. **Number 6 in "Needs your approval"**: six old browser-test lines from BUG4, before BUG-FINAL.

---

## SUB — Prices, offers and giving a subscription

- Status: done. Committed as `516b4ca` (29 Dec 2026), after BUG10.
- Notes: none of the 44. Asked for in the chat, in two messages, after the review of BUG10.
- What changed:
  - **The footer has no Create account**: it is already at the top.
  - **The offer is shown as an offer.** On What is KayEdu, 6 months for a center shows EGP 6,000 crossed out, EGP 5,000 in green and "1 month free". A teacher's 6 and 12 months show what they save. Each role has its list of what it gets, and what Premium adds.
  - **No free first month**, anywhere. The free month is the sixth, when six are paid at once.
  - **You change the prices yourself**: Subscriptions → Prices → Edit prices. The website and the contact form follow at once. Nothing already recorded or agreed changes.
  - **Give a subscription**, one page: a center or a teacher, the package, a special price, paid or not yet (or free, for a teacher), and a summary before you save.
  - **Subscriptions has a search and a tab for each status**, with its count.
  - **The "it signs me out" bug.** Nobody was signed out. What is KayEdu is one copy for everybody, so its header said Sign in to a teacher who was signed in. It now says **Go to my dashboard**. The same on Contact us, Terms and Privacy.
  - **Ways to the plans**: Plans in the header, buttons at the top of What is KayEdu, "For centers" and "For teachers" under Create account.
- Decisions taken (D-SUB-1 … -6, in full in `docs/00` §5.1). The ones that were mine:
  1. A longer package can not cost more than its months one by one.
  2. "Month free" is said only when the saving is whole months; otherwise "Save EGP …".
  3. A center's plan has a price for its whole period, so 6 months owe EGP 5,000 and not 6 × EGP 1,000.
  4. Free of charge gives a teacher the days and records no payment.
- Migration: `20270105090000_plan_prices` (adds only). Applied to dev, and to staging at FIX1 (29 Dec 2026); **not yet to production**.
- Seed: none.
- Student pages: none changed.
- Checks run: `tsc`, `eslint` (0 errors), `npm run build`, `check:design`, `check:rtl`, `check:messages`, `check:public`, `check:account`; on a throwaway local database `check:admin`, `check:permissions`, `check:security`, `check:notifications`, `check:audit-retention`, the seed and `seed:verify`: passed. On the built app, a price saved in the database reached the ready-made page after its 5 minutes. Not run: e2e, `check:all`; no gate on dev or staging.
- Tests written: `scripts/lib/subscription-cases.ts`, run by `check:admin`: who may change a price, the offers, the period price, Give for a center and a teacher, the search and the counts. Written, not run: the billing test of `e2e/admin.spec.ts`.
- Assertions changed, OLD → NEW:
  1. **Prices live only in `lib/plans.ts`, and the first month is free → the admin's prices over that file, and no free first month** (asked for): `check:public`, `check:admin`.
- Docs changed: `docs/00`, `01`, `02`, `03`, `04` (§27 new), `06`, `CLAUDE.md`.
- Manual checks:
  1. As a teacher, Account → Premium → See plans. Expected: **Go to my dashboard** at the top, not Sign in.
  2. As the admin, Subscriptions → Edit prices: change one, save, open the website. Expected: the new price.
  3. Give a subscription to a center: 6 months, a special price. Expected: the summary says the days and the amount before you save.
- For review: none open.

## FULL — A full-screen button

- Status: done. Asked for in the chat, 29 Dec 2026, after SUB2.
- What changed: a button in the top bar, after light/dark, makes the page fill the screen; the same button, with another icon, goes back. Esc and F11 change the icon too. From tablet size up; not on phones, and hidden in a browser that can not do it.
- Good to know: a full screen opened with the F11 key can only be left with F11 (a browser rule), so the button says that. A reload also ends full screen.
- Migration, seed, student pages: none.
- Checks run: `tsc`, `eslint`, `check:design`, `check:rtl`, `check:messages`, `npm run build`. Not opened in a browser.
- Assertions changed: none.
- Docs changed: `docs/04` §5.
- Manual checks: press it, open another page, press it again; press it, then Esc; press F11, then the button. In both languages, light and dark.

## SUB2 — Receipts, proof, reminders, ending soon, a free trial

- Status: done. Waiting for your review and commit.
- Notes: none of the 44. The four things I recommended after SUB, and your request for a receipt with the transfer attached.
- What changed:
  - **A receipt for every payment.** Record a payment, or give one that is paid, and its receipt opens: a number (KE-000123), who paid, for what, the days, the method and the amount, in the payer's language. **Send on WhatsApp**, **Share as a picture** or **Print**. The payments you already had are numbered too.
  - **Proof and notes.** While you record a payment, or later, attach the InstaPay or Vodafone Cash screenshot, or write a note for cash ("the owner paid, at the branch"). Up to 6 for a payment. Only KayEdu sees them; they are never on the receipt. In the history a paperclip shows which payments have some.
  - **The methods start with InstaPay, then Vodafone Cash or other wallet, then Cash.**
  - **Remind on WhatsApp**, beside every center or teacher who is due soon, due or overdue. It opens a message already written, in their language, with the day and the amount. You read it and send it: the app sends nothing by itself.
  - **Ending soon**, at the top of the admin's dashboard: everybody whose subscription, trial or Premium ends within 7 days or has ended, the latest first, each with its reminder.
  - **A free trial for one center**: Give a subscription → **Free trial first** → 7, 14 or 30 days, then the package. The website never mentions it.
- Decisions taken (D-SUB-7 … -11, in full in `docs/00` §5.1). The ones that were mine:
  1. The receipt says **"It is not a tax invoice"**, because KayEdu has no tax registration in the app.
  2. The transfer number, the picture and the note stay out of the receipt.
  3. If the picture can not be stored, the payment is still recorded, and its page asks for the picture again.
  4. A picture or a note can be removed for good. The payment itself still changes only by a void.
  5. A reminder goes to the number of the center's Owner. With no number, WhatsApp asks you for the chat.
  6. A center gets one trial, only before its first subscription. To make it longer, move the plan's start date.
  7. A center on trial does not count in the expected month until its first paid day.
  8. A voided payment can be printed, marked, but not sent.
- Fixed on the way, before it reached you: on a list with one status open, recording a payment took the row away, and the receipt would not have opened.
- Migration: `20270106090000_payment_receipts_proofs_trial` (adds only). Applied to dev, and to staging at FIX1 (29 Dec 2026); **not yet to production**.
- Seed: none.
- Student pages: none changed.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`, `check:public`, `check:account`; on a throwaway local database `check:admin`, `check:permissions`, `check:security`, `check:notifications`, `check:audit-retention`, `check:isolation`, `check:export`, the seed and `seed:verify`: passed. The database matches the schema with no difference.
- Not run: e2e and `check:all`; no gate on dev or staging. No page was opened in a browser, no picture was sent to Cloudinary, and no WhatsApp message was opened: see the manual checks.
- Tests written, and run by `check:admin` (`scripts/lib/receipt-cases.ts`): the number never changes, even with a void; only a platform admin reads a payment, a proof or a phone; at most 6 proofs; the audit never says what a note says; the list, day by day; the trial, its end, a second one refused; the receipt and the five reminders in both languages with nothing left unfilled. Written, not run: the billing test of `e2e/admin.spec.ts`, which now goes through the receipt's page.
- Assertions changed, OLD → NEW:
  1. The number of billing actions that must ask for the platform admin: 8 → 10 (`check:admin`). Each still must.
- Docs changed: `docs/00`, `01`, `02`, `03`, `04` (§27.5, §27.6 new), `06`, `13`, `CLAUDE.md`, and the **Privacy page** in both languages: what KayEdu keeps about a payment, the pictures at Cloudinary, and WhatsApp.
- Manual checks (English and Arabic, light and dark, at 375 and 1366), as the platform admin:
  1. Subscriptions → **Record payment** on a center. Choose InstaPay, attach a screenshot, save. Expected: the receipt opens, with the picture under Proof and notes.
  2. **Send on WhatsApp**. Expected: WhatsApp opens on the Owner's chat with the receipt written. Do not send it to a real person from a test center.
  3. **Share as a picture**, on a phone and on a computer. Expected: the phone's share window; a PNG in Downloads. Try it in Arabic: the text starts on the right.
  4. **Print**. Expected: one small page, light also in dark mode.
  5. Switch the receipt's language. Expected: the preview, the message, the picture and the print all follow.
  6. Add a note, then remove it. Expected: a message each time, and the payment stays the same.
  7. Open a filter such as Overdue and record a payment there. Expected: the receipt still opens.
  8. Give a subscription to a center that has none → **Free trial first**, 14 days. Expected: "Free until …" in the summary, then a **Free trial** badge and no payment.
  9. Dashboard → **Ending soon** → Remind on WhatsApp. Expected: a message with the right name, day and amount.
- For review:
  1. **Read the ten WhatsApp messages** (five in each language) under `AdminBilling.messages` in `messages/ar.json` and `en.json`. They are in KayEdu's voice, so the wording is yours.
  2. **A screenshot of a transfer can show a name, a phone or an account number.** How long to keep it is one more question for the lawyer (`docs/13`).
  3. **The receipt is not a tax invoice.** When KayEdu is registered, an accountant should say what it must carry.

## FIX1 — The last fixes before the additions

- Status: done. Waiting for your review and commit.
- Notes: none of the 44. The items of `docs/FINISH-batch.md`:

| Item | Status | What it was | What to look at |
|---|---|---|---|
| 1. Staging is behind | done | Two migrations were on dev only. Both are on staging now, and this prompt's too. Compared with the schema, both databases have no difference; `check:rls` passes on staging (99 tables) | Production needs three migrations before the code (For review 1) |
| 2. Approval 4, a private class's room | done | A single session that a student booked was read with its room | Manual check 1 |
| 3. Approval 6, the browser tests | done | Six lines looked for the price field's old name | Written, not run |
| 4. An online exam stays when the hours change | done | It did stay, but nobody was told | Manual checks 2 to 4 |
| 5. Something else at that time | done | Adding a student never asked about their other classes | Manual checks 5 to 8 |
| 6. Your own list | nothing to do | It was empty | |

- What changed:
  - **A student sees the room of a private class nowhere**, also on a single session they booked or asked for: the schedule, the calendar, the session's page, and what is sent to the browser. At a branch the room shows as before.
  - **New hours say that the online exam stays.** Change hours and Overtime show "The online exam is still from 5:00 PM to 6:00 PM." as soon as you change the time: at the branch, at the desk and in a teacher's private workspace. The exam itself is not touched.
  - **The exam's teacher gets a notice**: the session's new time, the exam's own time, and a press opens the exam. Whoever made the change gets none.
  - **Adding a student warns about what they already have at that time**, in the same window as the grade: "Sara already has Physics · Grade 10 at this time: Sunday, January 3, 4:00 – 6:00 PM, and 11 more times." Cancel, or **Continue anyway**. It never blocks.
  - **A teacher reads only "Sara already has another class at this time."**, unless the class is their own. The name of a colleague's class is not even in what is sent to the browser.
  - Nothing about another branch or a private class is read or hinted at.
- Decisions taken (D-FIX1, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-FIX1-4.** A branch reads the times of a published exam only: not its name, and not that a draft exists. A teacher in their own workspace reads a draft's too.
  2. **D-FIX1-5.** It is said when the time changes, not when only the branch's cut does. A session moved to another day still takes its exam along, as in BUG7.
  3. **D-FIX1-6.** The notice goes to the teacher the exam belongs to. With a substitute that is not whoever gives the lesson, because only the exam's own teacher can change it.
  4. **D-FIX1-7.** One answer is for both questions, the grade and the time. When there is only the time to ask about, the window is titled "Another class at the same time".
  5. **D-FIX1-8.** What counts: the lessons of their classes, a single session they booked that is confirmed, and one they are checked in to. A request that nobody answered does not count, nor does a revision they did not book. One that ends when the other starts is no clash.
  6. **D-FIX1-9.** A lesson that a teacher gives for a colleague is their own, so it is named to them.
  7. **D-FIX1-10.** It is asked wherever the grade is asked about a student who is already at the branch. It is not asked for a new student, for a student who comes to the session they booked, when you answer a student's own request (their window warned them), in the Excel import, in Copy to next term, or in a private workspace.
  8. **D-FIX1-11.** Each class is said once, with its first day and time, and how many more times.
- Migration: `20270107090000_fix1_exam_times_kept` (one new kind of notice and its shape, adds only) — applied to staging and dev. The numbers of sessions, exams and notices were the same before and after on both. `20270105090000_plan_prices` and `20270106090000_payment_receipts_proofs_trial` were applied to staging. No row of the new kind is on dev until this code runs there.
- Seed: none.
- Student pages, questions to the database: the schedule 82 before and 82 after, the calendar 56 and 56.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: passed. The named ones, each on its own throwaway local database: `check:student-portal` 367, `check:workspaces` 606, `check:enrollment` 177, `check:reception` 138, `check:one-off-sessions` 136, `check:class-creation` 211, `check:teacher-portal` 164, `check:isolation` 91, `check:assessments` 673, `check:notifications` 314, `check:approvals` 244. Also, because the change touches them: `check:security` 109, `check:permissions` 236, `check:session-lifecycle` 190, `check:public` 179, `check:people` 327, `check:assistants` 204, `check:phone-match` 179, `check:rooms` 124, `check:schedule` 103, `check:timezone` 84, `check:visibility` 68, `check:audit-retention` 43, `check:gate-fixtures` 14: passed. On staging, `check:rls` only, which writes nothing.
- **One failed, and still does: `check:parent`**, 268 passed and 1 failed. It is an old test that BUG10 made out of date, not a leak: number 7 in "Needs your approval".
- Two failed once on the way. `check:enrollment` showed a shortcut of mine, and I changed the code, not the test. `check:teacher-portal` is under "Assertions changed".
- Not run: `check:all`, e2e, the seed; no gate that writes on staging or dev. **No page was opened in a browser**: the windows were checked by their code and by the pages' real output, not by eye.
- Tests written, and run (`scripts/lib/fix1-cases.ts`):
  - The real student pages in both languages, for a private class and for a branch: no room of the private one, and every room of the branch's as before. The printed week does not open for a student or a parent.
  - New hours: the exam's row is the same to the last field, one notice for each change, none for whoever made it, none for homework or for an exam that is over, no draft and no exam name for a branch, and the database refuses a notice of any other shape.
  - Adding a student, through the real actions at the desk, on the session's page, on the class's page and by a teacher: each thing that counts and each that does not, one question with both, Continue, and nothing written by asking.
  - Another center, another branch of the same center and a private class at the same hour: no question, to staff or to a teacher who teaches them there.
  - **Fifteen rules were then broken on purpose**, and a test failed for each one: a teacher told every name, another branch read, a cancelled session that counts, a warning that blocks, a branch that hears of a draft, a change with no notice, and nine more.
- Written, not run: the six `Cut.price` lines in `e2e/manager.spec.ts`, `e2e/support/live-session.ts` and `e2e/workspaces.spec.ts`. No other browser test needed a change.
- Assertions changed, OLD → NEW:
  1. **A clash with the student's other classes is not asked → it is asked, for this branch only** (allowed). In `scripts/lib/bug5-cases.ts`, the case "added again later, the same enrolment starts a new period" adds a student who has a colleague's class at that hour. It now answers Continue, and a new line checks that the question was asked, with no name. What it said about the enrolment is the same.
  2. **The browser tests look for `Cut.price`** (allowed, approval 6).
  - Approval 4 changed no test: none protected the old behaviour. The list of notice kinds gained its new one (`scripts/lib/expected-notification-kinds.ts`), and one call in `scripts/lib/bug3-cases.ts` passes what the function now needs; what it checks is the same.
- Docs changed: `docs/00` (§5.1, and notes on D-W11, D-BUG5-5 and D-BUG7-6), `01`, `02`, `03`, `04`, `05` (entry 15), `13`, `CLAUDE.md`, and one sentence of the **Privacy page** in both languages: a teacher who adds a student may be told that the student has another class at the same time, and not which one.
- Manual checks (English and Arabic, light and dark, at 375 and 1366), with the seeded accounts. **Do 2, 3 and 4 on staging or locally, not on the dev database, until this code is on Vercel** (For review 2):
  1. As `student.workspace@…`, open Schedule and Calendar. Expected: no room on a session of the workspace "Premium Physics". As a student of Downtown: the rooms as before.
  2. As `manager.downtown@…`, **New session** for Physics · Grade 11, kind Exam. As `teacher.premium@…`, open it → **New online exam**, and publish it. As the manager again, open the session → **Change hours**, and change the end. Expected: "The online exam is still from … to …" in the window, before you save. Change only the cut. Expected: no such line.
  3. Save new hours, then open the bell as `teacher.premium@…`. Expected: one notice, with the session's new time and the exam's own. Press it. Expected: the exam opens, with its times as they were.
  4. As `teacher.premium@…`, do the same in the workspace. Expected: the line in the window, and no notice.
  5. As `manager.downtown@…`, make two classes on the same day at the same hour. Add a student to the first, then to the second. Expected: "Another class at the same time", with the class, the day, the time and how many more. **Cancel** adds nobody; **Continue anyway** adds them.
  6. The same with a student of another grade. Expected: one window with both, and one answer.
  7. As `receptionist.downtown@…`, check in that student to the second class on the day. Expected: the same question for **This session only** and for the whole class; the days are counted for the whole class only.
  8. As the teacher of one of the two classes, **Add a student** who is in the other teacher's. Expected: "… already has another class at this time.", with no name and no hour. If both classes are yours, the other one is named.
- For review:
  1. **Production needs three migrations before the code**: `20270105090000`, `20270106090000`, `20270107090000`. All three only add.
  2. **The code on Vercel today can not read the new notice.** The migration alone changes nothing for the team. But if new hours are saved on the dev database with this code, before it is deployed, that teacher's notices may fail to open on Vercel until it is.
  3. **Number 7 in "Needs your approval"**: `check:parent` will stop BUG-FINAL until you answer it.
  4. **With a substitute, the exam's own teacher gets the notice** (decision 3). You wrote "the session's teacher". Only the exam's teacher can open it and change it, so a substitute would get a link that does not open.
  5. **A branch now reads the times of a published online exam** in the Change hours window. Before, a branch read nothing about it. It is the sentence you asked for, and no name goes with it.

## ADD1 — Notebook homework

- Status: done. Waiting for your review and commit.
- Notes: none of the 44. First, **approval 7 is applied**: `check:parent` names the three printed pages that may show a room, and a fourth or a different one fails (269 passed, 0 failed). Then the decisions of `docs/FINISH-batch.md`:

| Decision | Status | What to look at |
|---|---|---|
| 1. Give it | done | Manual checks 1, 7 |
| 2. Check it | done | Manual checks 2, 3 |
| 3. Fast on a phone | done, by its code only: nobody has held it in a hand yet | Manual check 4 |
| 4. Who ticks | done | Manual checks 5, 6 |
| 5. Before this session | done | Manual check 2 |
| 6. The student and the parent | done | Manual check 8 |
| 7. Performance | done | Manual check 8 |
| 8. The log and the export | done | Manual check 9 |

- What changed:
  - **On a class session's page the teacher writes "Homework for next time"**, up to 500 characters: before, during or up to 7 days after the session, until a student is ticked.
  - **The class's next session shows "Homework from last time"**: the text, and Done, Partly or Not done for each student. "Everyone did it" fills whoever has no answer, then the exceptions are changed. One Save for all.
  - **It is free**, at a branch and in a private workspace.
  - **Staff can tick too**, on the branch's page of the session, with a new permission **Check homework**: on for the Owner and the Manager, off for the Receptionist until the Owner switches it on, never for an Accountant. Staff never write the homework.
  - **A co-teacher assistant** writes and ticks for the teacher, and the log names both.
  - **Before this session**: one card with the homework to check, who did not do the last online homework, who was absent last time, and essays that wait for a mark. The Dashboard has the short version for today.
  - **The student and the parent** see the text and the student's own answer: on the schedule, on the session's page, and in Homework & exams under "In your notebook". Performance has one line.
  - **The Owner's export** has a sheet "Notebook homework".
- Decisions taken (D-ADD1, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-ADD1-1.** Which session checks the homework is worked out each time and not stored, so a cancelled, moved or added session needs no repair. The homework of a cancelled session shows nowhere to students. A session that has homework is never removed by the class's schedule, and Delete session refuses it.
  2. **D-ADD1-2.** Free also in a private workspace whose premium has ended. Every other write there needs premium.
  3. **D-ADD1-3.** Seven days end with the 7th day after. Ticking opens on the day of the checking session. Homework written ahead is seen by students when its session starts.
  4. **D-ADD1-4.** The ticks belong to whoever teaches the session that checks them, so a substitute sees the list. An assistant is never wider than the teacher: where the branch switched off the teacher's own exams and homework, the assistant there has none of this, though the teacher has.
  5. **D-ADD1-5.** A student reads "Not checked" only once the session that checks it has begun. The answer of a student who left stays stored.
  6. **D-ADD1-6.** Where two people changed the same student, the first answer stays and the second person reads the name. What is not saved yet is kept in that browser tab, without names, until it is saved or the person signs out.
  7. **D-ADD1-7.** "The last online homework" is the class's own that closed since the session before. The assistant has no such card.
  8. **D-ADD1-8.** In the export, homework nobody was ticked on has one row, which says "Not checked".
  9. **D-ADD1-9.** Performance counts the last 10 that were checked. In "7 of 9", the 9 are those checked, not those given.
- Migration: `20270108090000_add1_notebook_homework` (one enum, two tables with RLS on, and the permission for the Owner and the Manager of each branch; adds only) — applied to staging, then dev. Compared with the schema afterwards, both have no difference. Permission rows: staging 2,325 → 2,375 (25 branches), dev 558 → 570 (6 branches). `check:rls` passes on staging (101 tables). **Not yet on production.**
- Seed: none. The prompt SEED makes the demo data; notebook homework, some of it checked and some not, belongs in it.
- Student pages, questions to the database, before → after: schedule 82 → 80; a session at a branch 26 → 26, in a workspace 25 → 25; Homework & exams 18 → 17; Performance 31 → 30; calendar 68 → 67; My classes 27 → 26. The new reading is paid for by no longer asking twice for the same rows. The parent's pages ask a little more: a session 21 → 22, Homework & exams 16 → 18, Performance 29 → 31, the schedule 52 → 52.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 447, `check:rtl` 7, `check:messages` 89: passed. The named ones, each on its own throwaway local database: `check:homework` 96 (new, and in CI), `check:permissions` 242, `check:security` 109, `check:isolation` 91, `check:teacher-portal` 164, `check:student-portal` 367, `check:parent` 269, `check:assistants` 204, `check:workspaces` 606, `check:session-lifecycle` 190, `check:export` 101, `check:audit-retention` 43: passed. Also, because the change touches them: `check:assessments` 673, `check:people` 327, `check:notifications` 314, `check:approvals` 244, `check:class-creation` 211, `check:class-periods` 152, `check:schedule` 103, `check:visibility` 68, `check:filters` 36, `check:gate-fixtures` 14, `check:performance` 6, `check:account` 182, `check:public` 179: passed.
- Five gates failed once on the way: `check:security`, `check:assistants`, `check:student-portal`, `check:audit-retention` and `check:rtl`. In each I changed my code, not the test.
- Not run: `check:all`, e2e, the seed; no gate that writes on staging or dev. **No page was opened in a browser**: the pages were checked by their code and by what they really send, not by eye, and not on a phone.
- Tests written, and run (`scripts/homework-check.ts`):
  - The next session is cancelled, moved, a revision or an exam; a student who joined or left between the two; two people at once, on different students and on the same one; a tick and a change of the text at once.
  - By the app's own actions: a colleague, a teacher and a Manager of another branch, a student, a Receptionist before and after the switch, an Accountant with a stored row, a grader and a co-teacher, before and after being removed.
  - A teacher without premium does all of it; so does the owner of a workspace whose premium has ended.
  - The real pages of the student, the parent and the teacher, in both languages: "Not checked" and never "Not done", nothing about another student, and a parent of a closed branch.
  - **Sixteen rules were then broken on purpose**, several at a time, and a test failed for each one. All were put back.
- Written, not run: no browser test needed a change, and none was added.
- Assertions changed, OLD → NEW:
  1. **The permission lists gain Check homework** (allowed): new lines in `scripts/permissions-check.ts`; the lists there grew by themselves.
  2. **The export has 15 sheets, not 14** (allowed): `scripts/export-check.ts`, with new lines for the sheet.
  3. **Three printed pages may show a room, each named** (approval 7): `scripts/lib/bug5-cases.ts`.
  - The lists that must know a new audit action or a new gate gained theirs (`scripts/lib/bug4-audit-cases.ts`, `scripts/lib/gate-fixtures.ts`).
- Docs changed: `docs/00` (§4 and §5.1), `01`, `02`, `03`, `04`, `13`, `CLAUDE.md`, and the **Privacy page** in both languages: what is kept, what a teacher sees and what a parent sees.
- Manual checks (English and Arabic, light and dark, at 375 and 1366), with the seeded accounts:
  1. As `teacher.downtown@…` (no premium), open a class session of today or of the last 7 days. Write "Pages 20 to 25" in **Homework for next time** and save. Expected: "Saved", and the day until which it can change.
  2. Open the class's next session, on its day or later. Expected: **Homework from last time** with every student and nothing chosen, and **Before this session** above it. Whoever was absent has "Was absent" under the name.
  3. Press **Everyone did it**, change two students, press **Save**. Expected: one save. Go back to the first session: its homework can no longer change, and it says why.
  4. **On a real phone**, with a class of about 40: tick with one thumb, switch the internet off, press Save. Expected: a message and Retry, and nothing lost, also after you reload the page.
  5. As `manager.downtown@…`, open the same session. Expected: the same card, and no place to write homework. As `receptionist.downtown@…`: the card is not there. As the Owner, Settings → Permissions, switch on **Check homework** for the Receptionist. Expected: now it is.
  6. Open the list in two browsers, as the teacher and as the Manager. Tick the same student differently and save both. Expected: the first one stays, and the second person reads the name.
  7. Reschedule a session that has homework. Expected: the homework is on the new one. Cancel the next session. Expected: the one after it shows the list.
  8. As the student, open Schedule, the session, Exams & homework and Performance. Expected: the text and their own answer; "Not checked" where nobody ticked. The same as a parent of that child.
  9. As the Owner, download the center's data. Expected: a sheet "Notebook homework". In the Audit trail: who gave and who checked, with numbers and no names.
- For review:
  1. **Production needs four migrations before the code**: `20270105090000`, `20270106090000`, `20270107090000`, `20270108090000`. All four only add.
  2. **Free in a workspace whose premium has ended** (decision 2). You wrote "free for every teacher", so I took it literally. If a workspace should need premium for this too, it is one condition.
  3. **An assistant follows the teacher's switch for exams** (decision 4). A branch that switched it off for its teachers will see that the teacher gives notebook homework and the assistant there can not.
  4. **"Not done" is what the teacher pressed, and the parent reads it at once.** No notice is sent: that is ADD2.

## ADD2 — Parents are told

- Status: done. Waiting for your review and commit.
- Notes: none of the 44. The decisions of `docs/FINISH-batch.md`:

| Decision | Status | What to look at |
|---|---|---|
| 1. Four notices for a parent | done | Manual checks 1 to 5 |
| 2. Only what this parent may see | done | Manual check 6 |
| 3. One event, one notice; nothing from before | done | Manual checks 2, 7 |
| 4. The parent chooses | done | Manual check 7 |
| 5. The teacher is told once | done | Manual check 8 |
| 6. Nothing outside the app, no job, few questions | done | "Questions to the database" below |
| 7. "You see these when you open KayEdu." | done | Manual check 7 |

- What changed:
  - **A parent's bell tells of the child's day**: absent, homework not done, a result is out, a session cancelled or moved. Each says the child's name, the class and the branch, and opens the right page. A result notice never says the score.
  - **Account → Family has four switches**, all on at first.
  - **A teacher is told once** when their homework or exam closes: "6 of 24 did not hand it in", or "Everyone handed it in". It opens Results.
  - **The place where a teacher ticks a notebook** now says that Not done tells the student's parents.
- Decisions taken (D-ADD2, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-ADD2-1.** A session's new hours count as "moved", as they do for the student.
  2. **D-ADD2-3.** A switch is kept as "on since this moment". So nothing from before it is told, also when it is switched off and on again. Switched off, what is already in the inbox stays. A change leaves no line in the Audit trail.
  3. **D-ADD2-4.** Absent is told for a class's ordinary session only: nobody is expected at a revision or an exam session. If the attendance is corrected later, the notice stays as it was told.
  4. **D-ADD2-5.** Partly tells nobody. A student who opened an online homework counts as having handed it in, as everywhere in the app. A missed **exam** tells the parent nothing.
  5. **D-ADD2-6.** A tick changed from Not done hides an unread notice, and Not done again brings the same one back. One that was read stays.
  6. **D-ADD2-7.** The result of an exam in an exam session is told only for a child who was checked in to it.
  7. **D-ADD2-8.** The teacher's numbers are counted when the notice is read, by the Results page's own rule. It needs no premium. No notice when the homework was for nobody.
  8. **D-ADD2-10.** The line beside the ticks, so that no teacher tells a parent without knowing.
- Migration: `20270109090000_add2_parent_notices` (seven notice kinds, five columns on the account, one index, and the rule on what a notice may hold; adds only) — applied to staging, then dev. Compared with the schema afterwards, both have no difference. All switches are on: staging 244 accounts, dev 221. No notice of a new kind was written on either. `check:rls` passes on staging (101 tables). **Not yet on production.**
- Seed: none. The prompt SEED makes the demo data; a parent with some of these notices belongs in it.
- Student pages: a student's bell asks as many questions as before. Questions to the database, before → after, on the seeded data:

| Who | Every page (the shell) | Account → Family |
|---|---|---|
| Student at a branch | 60 → 60 | 87 → 87 |
| Student of a private teacher | 36 → 36 | 73 → 72 |
| Parent | 28 → 32 | 70 → 73 |
| Teacher at a branch | 38 → 41 | 73 → 76 |
| Teacher with a workspace | 38 → 41 | 73 → 76 |
| Manager | 38 → 38 | 73 → 73 |

  Twice as many children or notices ask the same number of questions; a test holds this.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 447, `check:rtl` 7, `check:messages` 89: passed. The named ones, each on its own throwaway local database: `check:notifications` 358, `check:parent` 283, `check:isolation` 95, `check:security` 117, `check:session-lifecycle` 196, `check:assessments` 695, `check:workspaces` 610, `check:account` 187, `check:homework` 99: passed. Also, because the change touches them: `check:student-portal` 367, `check:people` 327, `check:approvals` 244, `check:permissions` 242, `check:assistants` 204, `check:public` 179, `check:phone-match` 179, `check:teacher-portal` 164, `check:gate-fixtures` 14, `check:performance` 6: passed.
- **One real mistake was found by the new tests, and fixed.** The teacher's notice read a missing permission as "allowed". A missing one means no, so a teacher whose branch has no such row would have been told about results they may not open. A test now compares the notice with the Results page for no row, off and on.
- Failed once on the way: `check:notifications` (the teacher's text did not say when it closed; it does now) and `check:parent` (a name in my code; the test is as it was).
- Not run: `check:all`, e2e, the seed; no gate that writes on staging or dev. **No page was opened in a browser**: neither the switches nor the notices have been looked at by eye, and not on a phone.
- Tests written, and run (`scripts/lib/add2-cases.ts`, called by the nine named gates):
  - GO3B's attacks, against the notices: a parent of another child, of another branch, a closed branch, a parent who also works there; two children and two branches, one closed; a parent removed and let back in.
  - A session closed by hand, and by the end of its day; the same event twice at the same moment; a homework ticked, changed and ticked again.
  - A score that is hidden from the child, an essay that is not marked yet, an exam session without a check-in: the parent hears nothing.
  - Each switch, off and on again; nothing from before the feature, the link or the switch.
  - The real bell and the real pages, in English and Arabic.
  - **Twenty-four rules were then broken on purpose**, and a test failed for each one. One was missed at first ("Partly tells too"); I made that test stricter. All were put back.
- Written, not run: no browser test needed a change, and none was added.
- Assertions changed, OLD → NEW:
  1. **A tick sends one kind of notice, to a parent** (allowed: "parents are not notified" → decision 1): `scripts/homework-check.ts`. It said "nothing is sent when it is given or ticked". Now nothing is sent when it is given, and a tick may write that one kind and no other.
  - The list of notice kinds and the texts that every kind must have gained the seven new ones (`scripts/lib/expected-notification-kinds.ts`, `scripts/notifications-check.ts`).
  - "The parent portal has one action, the consent" is unchanged.
- Docs changed: `docs/00` (§4, §5.1), `01`, `02`, `03`, `04`, `05` (36 closed, 71 narrowed), `13`, `CLAUDE.md`, and the **Privacy page** in both languages.
- Manual checks (English and Arabic, light and dark, at 375 and 1366). Use a parent linked to a child of the class, and only events you make now, because nothing older is told:
  1. As a teacher or staff, open a class session of today, leave one enrolled student unticked and close it. As the parent, open KayEdu. Expected: "… was absent from … at … on …", and it opens that session.
  2. As the teacher, open **Homework from last time**, read the new line about parents, tick the child Not done and save. Expected: the parent has one notice. Change the tick to Done before the parent opens it. Expected: the notice is gone.
  3. Give an online homework that closes in a few minutes and leave it unanswered. Expected: after it closes, the parent reads that it was not handed in.
  4. Let the child finish an exam that shows the score. Expected: "… result … is out", with no score in it. Do the same with the score hidden. Expected: nothing.
  5. Cancel one session, move another, and change the hours of a third. Expected: one notice each, with the child's name.
  6. As a branch, remove the parent on the student's page. Expected: that branch's notices are gone from the parent's bell and inbox, the others stay, and nothing says why.
  7. As the parent, open Account → Family. Expected: "What you are told about your children", "You see these when you open KayEdu.", four switches that are on. Switch one off, save, make such an event. Expected: no notice. Switch it on again. Expected: still nothing about that event.
  8. As the teacher, wait for a homework or an exam to close. Expected: one notice with the numbers, and it opens Results. Their assistant has none.
- For review:
  1. **Production needs five migrations before the code**: `20270105090000`, `20270106090000`, `20270107090000`, `20270108090000`, `20270109090000`. All five only add.
  2. **The code on Vercel today can not read the new notices.** The migration alone changes nothing for the team. But if somebody runs this code against the dev database, a parent's or a teacher's inbox may fail to open on Vercel until the code is there.
  3. **An absence is told when the session is closed.** A session that nobody closes is closed when somebody at the branch opens the app on a later day, and the parent hears then. That is "no job", and it means the evening's absence can arrive the next morning.
  4. **A missed exam tells the parent nothing** (decision 4). You named homework only. If you want it, it is a small addition.
  5. **"Everyone at once" at the first deploy:** what happens between the migration and the deploy is told when the parent first opens the new version. It is at most what is new since the migration ran.
  6. **A session that comes back.** When a pause ends early, cancelled sessions return without a notice, for students today and now for parents. The old "cancelled" notice stays (backlog 38). I did not change it.
  7. **Taken back and published again:** a homework that closed with no answers, was taken back, and was published with a new date does not ring a second time for the parent, because it is one homework and one notice.

## ADD3 — Follow up, and Contact on WhatsApp

- Status: done. Waiting for your review and commit.
- Notes: none of the 44. The decisions of `docs/FINISH-batch.md`:

| Decision | Status | What to look at |
|---|---|---|
| 1. The page Follow up, with its own permission | done | Manual checks 1, 9 |
| 2. Who is on it | done | Manual checks 1, 2 |
| 3. One Contact button and window, everywhere | done | Manual checks 3 to 6, 8 |
| 4. Contacted | done | Manual check 2 |
| 5. Absent (4) on a closed session | done | Manual check 4 |
| 6. One line on the Dashboard | done | Manual check 1 |
| 7. The notes are the branch's own | done | Manual checks 2, 7, 10 |
| 8. No Follow up page in a private workspace | written in the backlog, entry 94 | |

- What changed:
  - **Follow up**, after Students in the center's menu: each student to call, with every reason, the class and the last time they came. The longest away is first.
  - **Contact** opens one window: to whom, what about, Arabic or English, a text you can change, then Open WhatsApp or Call. It is on Follow up, the Students list, a student's page, a class's roster, a session's list, Booked but not arrived, and a request in Approvals.
  - **A session's page** has Absent (4) after it closes, and Tell the students (12) after it is cancelled or moved.
  - **Contacted** takes the student off the list until something new happens. The student's page shows the history, and the owner's file has a sheet Contacts.
  - **A private teacher** has the button on their own student's page and their session's list.
- Decisions taken (D-ADD3, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-ADD3-3.** The 21 days count from the last time they came to **anything** at the branch, and they must have missed a session in those days. So a holiday, a pause or the time between two terms makes nobody "away". **A branch whose staff see less than 21 days of history cannot know who is away**, and the page says so.
  2. **D-ADD3-4.** "Something new" is another absence, once its session is closed, or another homework ticked Not done. Then all the reasons show again. The same press twice within a minute is one contact.
  3. **D-ADD3-6.** The numbers are asked for when somebody presses Contact, and never before: no page carries a phone. The right that opens them is the one that shows them on the student's page today. So an Accountant to whom an Owner gave the students has the button too, and switching off Follow up does not take the button away.
  4. **D-ADD3-7.** In a private workspace the message is in the teacher's name. It also works when their premium has ended. Their assistant has no button, even one who may see phones.
  5. **D-ADD3-8.** "This parent uses KayEdu, but their number is not on this record" is said only when the record has no parent number at all, and only about a parent who already follows the child **at this branch**.
  6. **D-ADD3-9.** Tell the students lists who was expected: the class, and whoever had a place booked. It is on the old page and on the new one, also when only the hours changed, until the session starts.
  7. **D-ADD3-2.** KayEdu in support mode can read the page and cannot write a contact in the branch's name.
  8. **D-ADD3-11.** The Audit trail says who contacted whom and the result, never the note. It is routine, so it is kept 30 days.
- Migration: `20270110090000_add3_follow_up` (one table, and one permission row for the Owner, the Manager and the Receptionist of each branch; adds only) — applied to staging, then dev. Permission rows: staging 2,375 → 2,450 (25 branches), dev 570 → 588 (6 branches). Every other count was the same before and after, and both databases match the schema. `check:rls` passes on staging. **Not yet on production.**
- Seed: none. The prompt SEED makes the demo data, and already names this page.
- Student pages: none changed. For staff: Follow up asks the database 18 questions for 2 students and 18 for 500; the Dashboard 20 and 20. A test holds both.
- **One slow thing was found and fixed.** For 500 students the list took more than a second, and the Dashboard asks for it each time. The cause was old: the app built a new clock reader for every row it compared with a branch's time. It builds one for each timezone now (`lib/scheduling.ts`), and gives the same answers. The list takes about 0.1 second for 500 students with a month of history, and 0.2 with three months, on this computer.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 447, `check:rtl` 7, `check:messages` 89: passed. The named ones, each on its own throwaway local database: `check:follow-up` 116 (new), `check:permissions` 250, `check:isolation` 95, `check:security` 117, `check:visibility` 68, `check:branches` 68, `check:people` 327, `check:reception` 138, `check:approvals` 244, `check:teacher-portal` 164, `check:workspaces` 610, `check:session-lifecycle` 196, `check:export` 103, `check:audit-retention` 43: passed. Also, because the change touches them: `check:notifications`, `check:student-portal`, `check:parent`, `check:assistants`, `check:homework`, `check:account`, `check:public`, `check:admin`, `check:phone-match`, `check:enrollment`, `check:catalog`, `check:one-off-sessions`, `check:rooms`, `check:schedule`, `check:timezone`, `check:filters`, `check:performance`, `check:gate-fixtures`: passed.
- Failed once on the way, each a mistake in my own code, fixed there and not in the test: `check:security` (the workspace's action did not name its sign-in guard), `check:audit-retention` (the log's row held a field that no sentence says; it is gone), `check:timezone` ("today" worked out by hand), `check:account` (how the center's layout is written), `check:public` (a folder with the name of the public Contact form's; it is `components/student-contact` now), `check:design` (a colour, and where the two new lists stood on the session's page).
- Not run: `check:all`, e2e, the seed; no gate that writes on staging or dev. **No page was opened in a browser, and no chat was opened in WhatsApp.** Manual check 3 is the first time a real phone sees it.
- Tests written, and run (`scripts/follow-up-check.ts`; its fixtures and the CI step are registered):
  - All the cases of the prompt: a branch's teacher and their assistant get no phone and no button, on 12 real pages and in the data; a linked parent with no number on the record; an Arabic number typed any way; 108 ready messages in both languages with nothing left unfilled, no money and no other name; a holiday and a pause; a student who joined yesterday; removed, blocked and inactive ones; contacted, then absent again; no phone at all; 500 students; another branch.
  - The real pages in English and Arabic, and the real actions as each role, KayEdu's support mode included.
  - **Ten rules were then broken on purpose**, in a copy of the code, and the test failed for each one. An unchanged copy passed.
- Written, not run: `e2e/navigation.spec.ts` reads the menu from the same list, which has Follow up now. No other browser test needed a change, and none was added.
- Assertions changed, OLD → NEW, all allowed by the prompt:
  1. **The center's menu**: `scripts/lib/expected-nav.ts`, Follow up after Students for Owner, Manager and Receptionist.
  2. **The permission lists**: `scripts/permissions-check.ts` gained "Follow up with students".
  3. **The export**: `scripts/export-check.ts`, 15 sheets → 16, with lines for the new one.
- Docs changed: `docs/00` (§3, §4, §5.1), `01`, `02`, `03`, `04` (§28), `05` (94 and 95 new), `06`, `13`, `dev-accounts.md`, `CLAUDE.md`, and the **Privacy page** in both languages.
- Manual checks (English and Arabic, light and dark, at 375 and 1366):
  1. As `manager.downtown@…`, open the Dashboard. Expected: "… students to follow up" when there are any; it opens Follow up. Each row has its reasons, the class and "Last came". Try each filter.
  2. Press **Contacted** on a student, choose No answer, write a note, Save. Expected: they leave the list, and the student's page shows it under Contacts with your name. Close a session where they are absent again. Expected: they are back, with "Contacted …" on the row.
  3. **On a real phone with WhatsApp**, press **Contact**. Expected: the parent is chosen first, the message is in the page's language, and Open WhatsApp opens the right chat with the whole text. Nothing is sent until you press send. Come back: the window is still open. Try the student, the other language, "Write your own", and Call.
  4. Close a session with absent students. Expected: **Absent (n)** at the top of its page, with a button for each.
  5. Cancel a coming session, and move another. Expected: **Tell the students (n)** on both, with the new time in the message of the second.
  6. Open Contact for a student with no numbers. Expected: "No phone on this record" and Add a phone. Take the parent's number off a student whose parent uses KayEdu. Expected: "This parent uses KayEdu, but their number is not on this record", and no number.
  7. As `teacher.downtown@…`, open a class, a session and a student. Expected: no Contact, no phone, and nothing about contacts.
  8. As `teacher.premium@…`, open Premium Physics → a student, and a session. Expected: Contact, with the numbers you typed and your own name in the message, and no Contacted. As `assistant.premium@…`: no button.
  9. As the Owner, Settings → Permissions, switch off **Follow up with students** for the Receptionist. Expected: the page, the Dashboard's line, Contacted and the history are gone for them; Contact stays.
  10. As the Owner, download the center's data. Expected: a sheet Contacts. In the Audit trail: "… contacted …: will come", without the note.
- For review:
  1. **Production needs six migrations before the code**: `20270105090000`, `20270106090000`, `20270107090000`, `20270108090000`, `20270109090000`, `20270110090000`. All six only add.
  2. **A student marked Stopped comes back** at their next absence, as long as they are still in the class. "Stopped" offers to open the class and removes nobody, as you decided.
  3. **There is no undo for Contacted** pressed on the wrong student (backlog 95). They stay in Students, and come back to the list at their next absence.
  4. **Something new for the lawyer**: a branch now keeps notes about its calls with families. The Privacy page says so, and `docs/13` has a new question: must these notes be handed over when a parent asks for everything?
  5. **Settings → how far back staff can see.** A branch that set fewer than 21 days never sees who is away. The page tells the staff; the owner may want to change it.

## ADD4 — A report for the parent

- Status: done. Waiting for your review and commit.
- Notes: none of the 44. The decisions of `docs/FINISH-batch.md`:

| Decision | Status | What to look at |
|---|---|---|
| 1. The report, on a student's page and a private student's page | done | Manual checks 1, 6 |
| 2. What is on it | done | Manual check 1 |
| 3. A score only if the parent could see it | done | Manual check 3 |
| 4. Never on it | done | Manual check 1 |
| 5. Picture, print, WhatsApp, Arabic or English | done | Manual checks 2, 4 |
| 6. Print all for a class | done | Manual check 5 |
| 7. Nothing is stored, one audit row | done | Manual check 8 |
| 8. The parent's own copy | done | Manual check 7 |

- What changed:
  - **Report for the parent**, a button on a student's page. Choose this month, last month or other dates, and Arabic or English. Write a comment if you want one. Then Print, Share as a picture, or Send on WhatsApp.
  - **Print all reports**, on a class's page: one page for each student.
  - The same two in a teacher's private workspace, under the teacher's name.
  - **Print this month**, on the parent's Performance page.
  - KayEdu's own receipt uses the same picture code now. **It had a bug**: its background used a colour name that does not exist. It is fixed, and I looked at the receipt's picture.
  - On every page that is printed: a small notice ("The picture is saved…") no longer comes out on the paper, and neither does the page's grey.
- Decisions taken (D-ADD4, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-ADD4-1.** The days end today and are a year at most. If the branch's history is shorter than the days asked for, the page says so, and the paper shows the days it really covers. KayEdu in support mode cannot open a report.
  2. **D-ADD4-2.** Notebook homework counts on the day it was **checked**: Done, Partly, Not done. "Not checked" is never counted. One-time sessions are one line together.
  3. **D-ADD4-3.** The score is read from the student's own list in the app, so the paper and the app cannot differ. The other answers are "Not taken", "Not handed in" and "Still open". A record that is not active has no exams on its report.
  4. **D-ADD4-4.** No teacher's name on a branch's report. A private class's report carries the **teacher's** name, not the workspace's.
  5. **D-ADD4-5.** Send on WhatsApp opens the Contact window of ADD3 with one short message.
  6. **D-ADD4-6.** Print all needs both rights, managing classes and managing students. Each page has all the student's classes at the branch, not only this one. More than 100 students are printed in parts.
  7. **D-ADD4-7.** The audit row is written when the report opens, because that is when a score is seen. The same report again within 10 minutes is one row. It is kept 30 days. A parent's own print writes none.
- Migration: none.
- Seed: none. The prompt SEED makes the demo data.
- Student pages: the parent's Performance gained links only, and asks the database nothing new (23 questions for one child at one place; a test holds it there). The new pages: a student's report 27, the parent's 25, a class of two 49. A class of 100 was read in about a third of a second on this computer.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 452, `check:rtl` 7, `check:messages` 89: passed. The named ones, each on its own throwaway local database: `check:report` 76 (new), `check:parent` 283, `check:permissions` 250, `check:isolation` 95, `check:security` 117, `check:assessments` 697, `check:visibility` 68, `check:workspaces` 610, `check:audit-retention` 43: passed. Also, because the change touches them: `check:follow-up` 116, `check:homework` 99, `check:student-portal` 367, `check:teacher-portal` 164, `check:assistants` 204, `check:notifications` 358, `check:admin` 532, `check:people` 327, `check:classes` 63, `check:performance` 6, `check:card-layout` 136, `check:account` 187, `check:public` 179, `check:timezone` 84, `check:gate-fixtures` 14: passed.
- Failed once on the way, each a mistake in my own code, fixed there and not in the test: `check:audit-retention` (it could not read which action the row has), `check:timezone` (a day worked out by hand), `check:design` (the new pages were not in `docs/06`).
- **Looked at in a headless browser**, on a throwaway local database, with a stand-in for the sign-in: Arabic and English, a long month (15 exams), a short one, a student with nothing, a long name, a class, a private student, the parent's copy; on A5, as a picture, at 375 and at 1366, light and dark. Found and fixed, then looked again:
  1. The footer went alone to a second page in a normal month. The rows are closer on paper now, and four exams with a comment fit on one page.
  2. The "picture is saved" notice and the grey of the page were printed.
  3. "٧٨٪" had its sign on the wrong side in Arabic, and the comment's counter had English digits.
- Not run: `check:all`, e2e; no gate that writes on staging or dev. **No real printer, no real phone, and no chat in WhatsApp.**
- Tests written, and run (`scripts/report-check.ts`; its fixtures and the CI step are registered):
  - All the cases of the prompt: 16 exams and homework with each reveal setting, before and after closing, compared with the parent's own list; two classes, one ended; a student who joined in the middle; another branch's student by address; no other name, phone, note, question, answer or money in what is sent to the browser; the class print word for word as the single ones.
  - 27 tries by people who may not, or with an id that is not theirs. Nothing opens.
  - **Eleven rules were then broken on purpose**, in a copy of the code, and the test failed for each one.
- Written, not run: none. No browser test reads anything that changed.
- Assertions changed, OLD → NEW: none edited. `check:assessments` gained two lines for the one exception the prompt allows (D-W11): only the report reaches a score, and only through the student's own list. `scripts/lib/page-output-render.mjs`, a test tool, can now read a page's texts in a language other than the page's.
- Docs changed: `docs/00` (§4, §5.1, D-W11), `02`, `03`, `04` (§29), `05` (96 new), `06`, `13`, `CLAUDE.md`, and the **Privacy page** in both languages.
- Manual checks (English and Arabic, light and dark, at 375 and 1366):
  1. As `manager.downtown@…`, open a student → **Report for the parent**. Expected: this month, the branch's logo and name, attendance for each class, homework, exams. No money, and no teacher's name.
  2. Write a comment, change the language and the dates. Expected: the comment stays. Press **Print**: an A5 page with only the sheet on it. Print one on **real paper**.
  3. As the student's teacher, turn off "show the score" on a closed exam. Expected: "Not shown yet" on the report. Turn it on: the score is there, the same as in the student's app.
  4. **On a real phone**, press **Share as a picture**. Expected: the phone's share list, and a picture that is easy to read in a WhatsApp chat. Then **Send on WhatsApp**: a short text with the dates. Nothing is sent until you press send.
  5. Open a class → **Print all reports**. Expected: one page for each student, the same as their own report, without a comment.
  6. As `teacher.premium@…`, open Premium Physics → a student, and a class. Expected: the same, with the teacher's name at the top. As `teacher.downtown@…`, on a branch's student: no button.
  7. As a parent, open Performance → **Print this month**. Expected: the report without a comment and without WhatsApp. A parent who opens two places has a button for each.
  8. As the Owner, open the Audit trail. Expected: who made a report, for which student or class, and the dates. Not the comment.
- For review:
  1. **"Last month" is often cut.** Staff see one month back by default, so on 5 January the report of December starts on 5 December. The page says so. Three ways: make the reports before the month ends, set a longer history in Settings, or tell me to let this report alone read the whole last month. The last one changes a protected rule (what staff may see), so I did not do it.
  2. **A private class's report has the teacher's name**, not the workspace's. Say if you prefer the workspace's.
  3. **For the lawyer**: branch staff now meet a student's results in this one place, and may give them on paper to a parent with no account. The Privacy page says it, and question 9 in `docs/13` asks it.

## FIX2 — Hard limits on codes, and the whole last month

- Status: done. Waiting for your review and commit.
- **One mistake to know about: the migration reached dev before staging, and before my local test.** A command that should have used my throwaway local database had an empty variable, so it used `.env`, which is dev. What happened there: the additive migration was applied once, completely. No row was changed or lost, and the code on Vercel does not notice it. Undoing it would mean dropping tables, so I left it. Then I tested it locally, applied it to staging, and compared both databases with the schema: no difference. Since then every local command goes through a small script that refuses any address except this computer.
- Notes: none of the 44. The decisions of `docs/FINISH-batch.md`:

| Decision | Before FIX2 (since GO2) | Built now | What to look at |
|---|---|---|---|
| 1. One gate | Counts in the database; three callers, each with its own list of limits | One function for all, one lock, nothing sent when it cannot count | `check:phone-verification` |
| 2. The wait grows | One short limit for a phone | 1 min, 5 min, 30 min, 2 h, shown on the page, also after a refresh | Manual check 1 |
| 3. The most in a day | Phone, account and network | The new numbers; the browser; the network's day | Manual check 7 |
| 4. A number that never answers | Nothing | Stopped for 24 hours after 3 | Manual check 2 |
| 5. All of KayEdu | 500 a day | 1,000, up to 10,000; the last 100 for resets | Manual check 7 |
| 6. The answer says nothing new | The answer was equal; the limits partly | Waits, limits and words are equal, also when nothing was sent | Manual check 3 |
| 7. The founder sees it | Sent and not sent today | The tracker, three marks, Stop all codes, Let them ask again | Manual checks 4, 5, 6 |
| 8. Turnstile | On sign-in, sign-up and reset | On every request for a code; needed beside real keys | Manual check 8 |
| 9. The report | Cut at the branch's window | From the 1st of last month | Manual check 9 |

- **Limits for the person and for the network** (decision 8). A direct call cannot pass any of them: each is counted in the action, on the server.

| What | For the person | For the network | |
|---|---|---|---|
| Sign up | 5 an hour for an email | 10 an hour | was there |
| Sign in | 10 in 10 minutes for an email, and for a phone | 50 in 10 minutes | was there |
| Reset by email | 3 an hour for an email | 10 an hour | was there |
| Reset by code | 3 an hour and 5 a day for a phone, the waits, 10 a day for a browser, 8 a day for an account | 10 an hour for resets; 60 an hour and 200 a day for codes | waits, browser and network's day are new |
| Send the email again | 3 in 10 minutes for an email | 10 in 10 minutes | was there |
| Confirm a phone by code | 5 a day for a phone, the waits, 8 for an account, 10 for a browser | 60 an hour and 200 a day | waits, browser and network's day are new |
| Type a code | 5 tries for a code | 30 in 10 minutes | was there |
| Link by phone ("Is this you?", "Is this your child?") | 40 answers an hour for an account | **400 an hour: it was missing** | added |

- What changed:
  - **After a code, the page says how long to wait** for another one. A refresh or another browser does not change it.
  - **A number that got 3 codes and never typed one correctly** gets no more for 24 hours.
  - **"Forgot password?"** says the same for a number with an account and one without. It also offers "I already have a code".
  - **`/admin/platform` has "WhatsApp codes today"**: used of 1,000 with a bar, for what, not delivered, refused and why, when the count starts again, the last 30 days, and an estimated cost.
  - **Stop all codes**, on the same page. **Let them ask again**, on a person's page.
  - **KayEdu's admins get a notice** at 50, 80 and 100 % of the day.
  - **The report for the parent** holds all of last month, one student or Print all.
- Decisions taken (D-FIX2, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-FIX2-1.** A refused request is not counted, so pressing again never makes the wait longer. The page tells the limit that lasts longest.
  2. **D-FIX2-2.** The day starts at 00:00 UTC (2 or 3 in the morning in Cairo). A wait that is running goes on after it.
  3. **D-FIX2-4.** The third unanswered code itself starts the 24 hours. So the waits of 30 minutes and 2 hours are met only by a number that typed a right code in between.
  4. **D-FIX2-6.** A reset that WhatsApp refused still counts as unanswered, although decision 4 says a message that was not delivered does not. Otherwise the page would show who has an account.
  5. **D-FIX2-7.** "Not delivered" is what WhatsApp refuses at once. Later failures are told only to a public address, which we don't have.
  6. **D-FIX2-8.** No new variable: the browser's cookie is signed with a key made from a secret the server already has.
  7. **D-FIX2-9.** A private class's report has the same rule, for a teacher who chose a shorter history.
- Migration: `20270111090000_fix2_code_limits` — on staging and dev (the order: see the mistake above). `check:rls` on staging passes.
- Seed: none. The prompt SEED adds the 30 days of counts.
- Student pages: none changed.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 452, `check:rtl` 7, `check:messages` 89: passed. The named ones, each on its own throwaway local database: `check:phone-verification` 193, `check:security` 118, `check:admin` 535, `check:account` 187, `check:public` 179, `check:notifications` 362, `check:audit-retention` 43, `check:report` 79, `check:visibility` 72: passed. Also, because the change touches them: `check:phone-match` 179, `check:parent` 283, `check:permissions` 250, `check:timezone` 84, `check:gate-fixtures` 14: passed.
- Failed once on the way: `check:audit-retention` (the audit row of Stop all codes held a value no sentence said; the value is gone), `check:admin` (it counted 8 admin actions), `check:report` (my own new case looked for a session on a page that never lists any).
- Not run: `check:all`, e2e; no gate that writes on staging or dev. **No real WhatsApp message, no real Cloudflare box, no browser.** The new screens were not looked at: please do manual checks 1 to 6.
- Tests written, and run:
  - `scripts/lib/fix2-code-limits.ts` (in `check:phone-verification`): every case of the prompt. Each limit alone and one below it, a new cookie each time, 20 requests at once for one phone and for 20 phones on one network, the last 100, the same answer with and without an account, Stop all codes in the middle of a sign-up, a stopped number after 24 hours, the 80 % notice once, real keys without Turnstile.
  - `check:report` and `check:visibility`: on 5 January the report holds 1 December. The real pages, at a branch that sees one day back: the report has the 1st of last month, the student's page and the sessions list do not.
  - `check:security`: the gate counts under its lock, an error sends nothing, only KayEdu's admins reach the two buttons, RLS on the five tables.
  - **Three rules of the gate were then broken on purpose** (its lock was one of them): 6 cases failed, and the file was put back.
- Written, not run: `e2e/phone.spec.ts` (its second code no longer waits a minute).
- Assertions changed, OLD → NEW:
  - `scripts/phone-verification-check.ts`: the limits of D-GO2-2 → decisions 2 to 5; Cloudflare down → no code either (allowed).
  - `scripts/report-check.ts`: the two branch reports use the branch's window → `parentReportFloor` of that window (allowed).
  - `scripts/admin-check.ts`: "every Users action starts with requirePlatformAdmin()" expects 9 actions, not 8, because "Let them ask again" is one more. The rule is the same.
  - The gates that turn on real keys now set the two Turnstile keys as well, as a real site must.
- Docs changed: `docs/00` (§1, §2.1, §3, §5.1), `01`, `02`, `03`, `04` (§11.53, §21), `06`, `13`, `14` (§4, §5, §6, new §9), `16` (steps 9 and 10 changed places), `deploy-vercel`, `FINISH-batch`, `CLAUDE.md`, `.env.example`, and the **Privacy page** in both languages.
- Manual checks (English and Arabic, light and dark, at 375 and 1366). Codes are shown on the screen in test mode, so nothing is sent:
  1. Sign up with a new email → **Send code**. Expected: the code, and a line that counts down from one minute. Refresh the page: the time goes on, and the field for the code is there.
  2. Ask three times without typing the code (after 1 and 5 minutes). Expected: after the third, the page says when that number may ask again, tomorrow. **Skip for now** works.
  3. On your own computer, **Forgot password?** with a phone that has an account, then with one that has none. Expected: the same words and the same wait.
  4. As `admin@example.com`, open **Platform** → **WhatsApp codes today**. Expected: the codes you just used, of 1,000, and why the others were refused. No number or name.
  5. Press **Stop all codes** and confirm. In another browser ask for a code. Expected: "Codes are paused. Please try again later", Skip for now works, and signing in works. Turn it on again. Both are in the admin's Audit trail.
  6. Open the person of check 2 in **Users** → **Let them ask again**. Expected: they can ask at once.
  7. Open **Limits** → One-time codes. Expected: the numbers of decisions 2 to 5, with minutes and hours in words.
  8. Follow `docs/14` §9 with the Vercel address. Expected: the Cloudflare box on sign-in, sign-up, Forgot password and Send code, on a phone too.
  9. As `manager.downtown@…`, set the branch's history to one month, open a student → **Report for the parent** → Last month. Expected: it starts on the 1st, with no "older than what you can see". **Print all reports** on a class: the same.
- For review:
  1. **Anybody can stop a number for a day** by asking for 3 codes to it. That is decision 4 working: it protects that person from more messages. They still sign in, reset by email, or you press **Let them ask again**.
  2. **One busy center**: 60 codes an hour for one Wi-Fi. On a first day with many sign-ups at one branch, raise it on **Limits** in the morning.
  3. **Before the merge**: the site on Vercel uses dev, which has the migration already. A new production database gets it with the others.
  4. **For the lawyer**: the new cookie, and a phone number kept for a week after its last code, also when it has no account (`docs/13` §2).

## ADD5 — Required homework and exams are checked at the door

- Status: done. Waiting for your review and commit.
- Notes: none of the 44. The decisions of `docs/FINISH-batch.md`:

| Decision | Before ADD5 | Built now | What to look at |
|---|---|---|---|
| 1. The switch | Nothing | In the builder, and on a published homework or exam of a class | Manual checks 1 and 2 |
| 2. Which session | Nothing | The class's next regular session, worked out each time, named while the time is chosen | Manual check 1 |
| 3. Who | Nothing | In the class now, and when it was published | `check:required` |
| 4. Done | Results says it | The same rule as Results; several are one warning | Manual check 3 |
| 5. No account | Nothing | Its own words at the door, its own list for the teacher, in no number | Manual check 6 |
| 6. At the door | The grade warning only | One more question in the same window, at every place that checks in | Manual checks 3 and 8 |
| 7. Not let in | Nothing | One small record; it stops counting when they come in | Manual check 4 |
| 8. Not the same as absent | "Absent" | Absent, with the reason, in every place | Manual check 5 |
| 9. The teacher | Results only | A card on the session's page, and one notice when it closes | Manual checks 5 and 9 |
| 10. The student and the parent | Nothing | "Required to enter Sunday's session", in three places | Manual check 7 |
| 11. Branch staff | Nothing about an exam (except the report, ADD4) | The title, and done or not, for that session's students | Manual check 3 |
| 12. Speed and the log | | One question more for a check-in; ids only | "Counts" below |

- What changed:
  - **A switch, "Required to enter the next session"**, for the online homework and exams of a class. The builder says for which session: "Needed to enter Sunday, 5:00 PM".
  - **At check-in**: "Sara did not do the required homework: Kinematics." Then **Let in anyway**, **Not let in** or Cancel. On the desk by scan and by search, on the session's page, in a private workspace, and for the assistant.
  - **Not let in** records no attendance and no payment. If the student does the homework and comes back, check-in is as always.
  - **When the session closes** they are Absent, with "Came, but was not let in: homework not done", for the branch, the teacher, the student and the parent. The parent's notice says it too.
  - **The teacher's session page**: "Required: 18 of 24 did it", who did not, who was let in anyway, who was not.
  - **Contact** has one more ready message: "Came and was not let in".
  - **The Owner's export** has one more column, "At the door", on the attendance sheet.
- Decisions taken (D-ADD5, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-ADD5-2.** More time for the homework moves the requirement to a later session, also while the class is at the door. The builder and the page say the new one.
  2. **D-ADD5-3.** Who left the class and came back after it was published is not asked.
  3. **D-ADD5-6.** The desk waits 1.5 seconds for the answer, then checks in without it. The number is `ENTRY_QUESTION_MS` in `lib/limits.ts`.
  4. **D-ADD5-7.** A refusal is asked again before it is written. When they did it meanwhile, or another desk let them in, nothing is written and the desk is told.
  5. **D-ADD5-8.** With a homework and an exam both missing, the reason says homework. A student who was not let in counts as "came" for "not seen for 21 days".
  6. **D-ADD5-8.** The report for the parent (ADD4) still counts it as Absent, with no reason. Tell me if you want the reason there.
  7. **D-ADD5-9.** Who did it after the door asked stays on the teacher's list, with "Did it after that".
  8. **D-ADD5-10.** The calendar says only Absent; the session's page says why.
- Migration: `20270112090000_add5_required_to_enter` — on staging first, then dev. Only adds; no row changed. After it, both databases equal the schema, and `check:rls` passes on both.
- Seed: none. The prompt SEED adds required homework.
- Student pages, questions to the database (before → now; with something required):

| Page | Student | Parent |
|---|---|---|
| Exams & homework | 19 → 19 (20) | 21 → 21 (22) |
| One homework or exam | 19 → 19 (20) | 20 → 20 (21) |
| One session | 28 → 28 (29) | 27 → 27 (28) |
| Schedule | 73 → 73 | 79 → 79 |

- Counts elsewhere: one check-in of a student of the class, 1 more, the same for a class of 6 and of 66. The branch's session page 95 → 96. The teacher's session page 67 → 72, with something required.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: passed. The named ones, each on its own throwaway local database: `check:required` 111 (new), `check:reception` 138, `check:assessments` 697, `check:assistants` 204, `check:workspaces` 610, `check:session-lifecycle` 196, `check:student-portal` 367, `check:parent` 283, `check:teacher-portal` 164, `check:notifications` 362, `check:follow-up` 116, `check:permissions` 250, `check:security` 118, `check:isolation` 95, `check:payments` 150, `check:audit-retention` 43, `check:export` 104: passed. Also, because the change touches them: `check:homework` 99, `check:report` 79, `check:people` 327, `check:visibility` 72, `check:settlements` 131, `check:enrollment` 177, `check:approvals` 244, `check:class-periods` 152, `check:one-off-sessions` 136, `check:public` 179, `check:account` 187, `check:rooms` 124, `check:schedule` 103, `check:timezone` 84, `check:performance` 6, `check:gate-fixtures`: passed.
- Failed once on the way: `check:assessments` (it counted two places that publish; the switch is a third), and mistakes in my own new test, not in the app.
- Not run: `check:all`, e2e; no gate that writes on staging or dev. **No browser.** The new screens were not looked at: please do manual checks 1 to 9.
- Tests written, and run:
  - `scripts/required-check.ts` (new, `check:required`): every case of the prompt, through the app's real actions and real pages, in English and Arabic. Each kind of person; a session moved, cancelled, or a revision; two at once; one in progress; let in, refused, refused then let in, each with the payment; two desks at once; no account; premium ended; switched off at the door; an answer that is late (check-in went through after about 1.6 seconds) or fails; and that the desk receives a title and nothing more.
  - `check:export`: the new column.
  - **Twelve rules were then broken on purpose**, in four runs: 14, 6, 15 and 2 cases failed. Every file was put back.
- Written, not run: none. No browser test looks for a text that changed.
- Assertions changed, OLD → NEW (allowed):
  - `scripts/assessments-check.ts`: two counts, 2 → 3. Publish and extend were the only actions on a published one; the switch is the third (D-W08).
  - `scripts/lib/expected-notification-kinds.ts`: one kind more.
- Docs changed: `docs/00` (§4, D-W08, D-W11, §5.1), `01`, `02`, `03`, `04` (§11.31, §14.5, new §30), `06`, `13`, `FINISH-batch`, `CLAUDE.md`, and the **Privacy page** in both languages.
- Manual checks (English and Arabic, light and dark, at 375 and 1366):
  1. As a teacher with premium, New homework for a class → turn on **Required to enter the next session**. Expected: the line under it names the session. Move the deadline past that session: it names the next one.
  2. Publish it and open it. Expected: a card with the same line and **Stop requiring it**. Press it, then **Make it required to enter**.
  3. After the deadline, on the day of the session, check in a student of that class who did not do it: by scan, by name, and from the session's page. Expected: "… did not do the required homework: …" with three buttons, and nothing about a score or a time. **Let in anyway** checks in and takes the payment.
  4. Give a homework whose deadline is the **start** of the session, and check in before it starts. **Not let in**. Expected: no attendance, no payment. Then do the homework as that student and check in again. Expected: no question.
  5. **End session**. Expected: whoever was not let in is Absent with the reason under it, on the branch's page, the teacher's, the student's and the parent's. The parent's notice says "came … but was not let in". The teacher has one notice with the numbers.
  6. A student with no KayEdu account. Expected: "No KayEdu account yet, so it could not be done", and on the teacher's card a list of their own.
  7. As the student, then the parent: Exams & homework, the homework's page and the session's page. Expected: "Required to enter Sunday's session".
  8. In a private workspace, as the teacher, then as an assistant who may check in: the same question on the session's page.
  9. As a co-teacher assistant, the class's page. Expected: a folded row "Required: … did it" on the session, and no notice.
- For review:
  1. **A child who is sent away.** The parent is told when the session **closes**, not at the door, because that is when absences are told (ADD2). A center that sends a young child home should call the parent: **Contact** is on the session's list. If you want the notice at once, it is a small change; tell me before FINAL.
  2. **"Does it at the door and comes back" works only while the homework is open**, so when its deadline is the start of the session and the student is early. After the deadline nobody can do it. If the teacher then gives more time, the requirement moves to a later session and check-in asks nothing (decision 2). Tell teachers: a deadline at the session's start leaves this chance, one on the evening before does not.
  3. **Before the merge**: the site on Vercel uses dev, which has the migration already. Its older code cannot read the teacher's new notice, so until this is deployed don't close a session that something was required for with this code on the dev database. A new production database needs the migration before the code.
  4. **For the lawyer**: "who was not let in, who decided and when" is kept with no end date, like attendance (`docs/13` §2).

## ADD6 — A teacher's private students, part 1: the wall

- Status: done, and committed on `dev` as you asked. **ADD6 and ADD7 are one feature: neither goes to `main` without the other.** *(ADD7 is done, below: review point 5 is closed by it.)*
- Notes: none of the 44. The decisions of `docs/FINISH-batch.md`:

| Decision | Before ADD6 | Built now | What to look at |
|---|---|---|---|
| 1. The wall | A new student at a branch needs a phone | The branch's record has none. The teacher's copy is in a table of its own, behind one file | `check:private-students`, "What the database holds" below |
| 2. The right | Nothing | Premium now **and** this branch's answer. Ask, Allow, Decline, Withdraw, a switch on the teacher's page, on hold | Manual checks 1, 2 and 8 |
| 3. Adding them | By hand, with the phone going to the branch | By hand, from their lists, from Excel (500), by a link (1 or 7 days) | Manual checks 3 to 6 |
| 4. The same student | One phone, one record | The same, without telling the teacher whom the branch knows; **Same name** for the branch | Manual check 7 |
| 5. The branch's work | | Everything but the contact; "Private student of …" and "… contacts this student." | Manual check 4 |
| 6. Search by phone | Finds the student | Finds nobody, like a number nobody has | Manual check 4 |
| 7. Money | | No money file changed; a payment and a settlement equal an ordinary student's, to the piastre | `check:private-students` |

- What changed:
  - **Branches** (teacher): a card **Bring my own students**. They ask each branch once. Without premium the card says what it is, and nothing can be sent.
  - **Approvals** (branch): a tab **Private students**, with Allow and Decline. **The teacher's page** has the same as a switch, with how many private students are here.
  - **Add a student** (teacher): the switch **Private student: the center will not get the contact details**, on at first.
  - **Add many private students** (teacher): from a class or a session of theirs. Their own lists, Excel, and a registration link for the class.
  - **The branch** finds them by name, code or card, checks them in, takes the money, prints, enrols, blocks and exports them as before. Where a phone, a parent or a Contact button would be, it reads who contacts the student.
  - **The teacher** sees the numbers they typed on the student's page, the class and the session. Their assistant does too, with "See students' phone numbers".
  - **Premium** names it on Plans, Account and What is KayEdu.
- **What the database holds, and what it cannot:**
  - It **refuses**: a phone, an email or a parent on a private record; a contact on the person behind it while they have no login; making an ordinary student private; a private student in a private workspace; a teacher's copy for a record of another branch; a registration link at a branch without the right.
  - It **cannot refuse a read**. It cannot stop a page from showing the teacher's copy, or the email of an account that is linked to a private record. Two tests hold that: one follows every import of the branch's pages, prints, export, notices, audit trail and KayEdu's admin, and one opens the pages and looks for the numbers. ADD7 makes the second one open **every** page.
- Decisions taken (D-ADD6, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-ADD6-5.** When the class is full or the student is blocked, **nothing is saved** for a private student. An ordinary new student is still registered first (BUG3).
  2. **D-ADD6-5.** Already in the class is also "Added". A student who is blocked or not active gets one answer: "This student can't be added here. Ask the branch." Otherwise the teacher would learn that the branch knows them.
  3. **D-ADD6-1.** When the right ends while the form is open, nothing is saved, and it says why. A private student never becomes an ordinary one by accident.
  4. **D-ADD6-2.** The staff switch needs "Manage teachers". Switching it on answers a waiting request.
  5. **D-ADD6-6.** A contact brought from another branch has no grade with it, so it takes the class's grade and system.
  6. **D-ADD6-8.** A link joins at once, also when the class is not open for joining online. If the student's phone is on a record of this branch, "Is this you?" comes first.
  7. **D-ADD6-10.** The teacher's pages show only the numbers they have themselves, and never say whether the student is private or the center's.
  8. **D-ADD6-4.** The branch's parents' card says "Parent 1", and the Audit trail says "A parent". Staff can unlink an account from a private record, and cannot link one.
  9. **D-ADD6-4.** When staff type the phone or the email of a private student's **own account** for somebody new, the answer is the one for a contact nobody has.
  10. **D-ADD6-4.** The branch does not press Contacted for a private student: Follow up shows who contacts them instead of the buttons.
- Migration: `20270113090000_add6_private_students` — on staging first, then dev. Only adds; no row changed and no student became private. After it, both databases equal the schema, and `check:rls` passes on both.
- Seed: none. The prompt SEED adds private students.
- Speed: at the desk, and on a class's and a session's page, nothing more is asked when nobody there is private; with private students, 2 questions for the whole page, however many they are. The students list and a student's page ask 1 more to know that nobody is private at the branch, and at most 5 in all when somebody is (**Same name**).
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 452, `check:rtl` 7, `check:messages` 89: passed. The named ones, each on its own throwaway local database: `check:private-students` 149 (new), `check:security` 118, `check:isolation` 95, `check:permissions` 250, `check:teacher-portal` 164, `check:approvals` 244, `check:people` 327, `check:enrollment` 177, `check:class-creation`, `check:reception` 138, `check:workspaces` 610, `check:assistants` 204, `check:notifications` 362, `check:export` 104, `check:audit-retention` 43, `check:settlements` 131, `check:payments` 150, `check:admin` 535, `check:public` 179: passed. Also, because the change touches them: `check:account` 187, `check:phone-match` 179, `check:follow-up` 116, `check:parent` 283, `check:student-portal` 367, `check:report` 79, `check:required` 111, `check:homework` 99, `check:schedule` 103, `check:filters` 36, `check:timezone` 84, `check:gate-fixtures` 14: passed.
- Failed once on the way, and fixed in the app: `check:people` (two new places searched names by themselves; both use `lib/search.ts` now), `check:audit-retention` (five sentences without a test case, and an id in an audit row that nobody reads: removed), `check:account` and `check:security` (which file may write an account's numbers when it is unlinked). `check:design`: the new page was not in `docs/06`.
- Not run: `check:all`, e2e; no gate that writes on staging or dev. **No browser.** The new screens were not looked at: please do manual checks 1 to 9.
- Tests written, and run:
  - `scripts/private-students-check.ts` (new, `check:private-students`, nine parts): every case of the prompt, through the app's real actions, the real import route and real pages, in English and Arabic. The wall in the code and in the database; no premium by page and by direct call, for each way of adding; premium that ends between opening and saving, and its renewal; switched off in another window; every match of decision 4, by hand, by Excel and by link; two teachers with the same student at the same moment; somebody else's contact asked for by id; an assistant with and without the right to phones; the money compared with an ordinary student's; a link used by somebody who is there, blocked, or when the class is full; unlinking an account.
  - **Seven rules were then broken on purpose**: the wall's import, the premium question, the lock on the phone, the assistant's right, the hidden account, the parent's name, and the refusal of a phone on a private record. Each was caught. Every file was put back.
- Written, not run: none. No browser test looks for a text that changed.
- Assertions changed, OLD → NEW (allowed):
  - `scripts/security-check.ts`, SEC-25: four request lists → five ("the Approvals tabs gain one").
  - `scripts/lib/expected-notification-kinds.ts`: three kinds more.
  - `scripts/assistants-check.ts`: "an assistant's right to students' phones opens nothing at a branch" → "it opens the teacher's own copies there" ("except contacts that are his own"). The two other workspace rights still open nothing at a branch.
  - Not a test, but a rule: the database's "a registration link only in a private workspace" also allows a class of a teacher with this right.
- Docs changed: `docs/00` (§4, §4.6, five older decisions, §5.1), `01`, `02` (new §21), `03`, `04` (new §31), `06`, `13`, `FINISH-batch`, `CLAUDE.md` (rule 4), and the **Privacy page** in both languages.
- Manual checks (English and Arabic, light and dark, at 375 and 1366). You need a teacher with premium and one without, at the same branch:
  1. As the teacher without premium, **Branches**. Expected: the card says it is part of premium, with a way to contact KayEdu and no button to ask. As the premium teacher: **Ask the branch**, with a note, then **Withdraw**, then ask again.
  2. As the Owner, **Approvals → Private students → Allow**. Expected: the teacher gets a notice, and their Branches card says **Allowed**. On the teacher's page at the branch: the switch, and "None here yet".
  3. As the teacher, a class at that branch → **Add a student** → Register a new student. Expected: the switch **Private student** is on. Add one with a parent's phone. Expected: "Added", and the number beside the name on the class page.
  4. As the Receptionist, find that student by name, then by the phone you typed. Expected: by name yes, with "Private student of …"; by phone nobody. Check in, take the payment, open the student's page, print the card and the paper, and end the session. Expected: nowhere a phone or a parent, and "… contacts this student." in its place.
  5. As the teacher, the class → **Add many, or share a link**. Tick students of a private workspace; then import an Excel file with one wrong row. Expected: one notice to the Owner for each act, with the number of students, and the wrong row named.
  6. Make a link for 1 day and open it as a student with an account. Expected: the teacher, the class, the branch, "The center gets your name and grade. Your number goes to your teacher only.", then **Join the class**. As the Owner, that student's page. Expected: Account says linked, with no email.
  7. As the teacher, add a private student with the phone of a student the branch already has. Expected: "Added", and nothing else. As the Owner: that student is in the class, still the center's, with the phone the center had. Then add a private student with a new phone but the same name and grade as another student. Expected: **Same name** on both, on the Students page.
  8. End the teacher's premium in the admin. Expected: the card says **On hold**, the switch is gone from Add a student, the link does not open, and the branch's student pages are as before. Renew it: everything works, without asking again.
  9. Plans, Account → Premium, and What is KayEdu: private students are named in what premium adds.
- For review:
  1. **What the teacher can still learn.** A center's own student whom they add by phone joins their class with **the name the branch has**. So a teacher who types a number sees that name in the class afterwards. They may already do this with BUG5's Find, by whole phone. The Owner can switch both off with "Add and remove students in own classes".
  2. **The branch cannot reach the family.** If a private student is hurt or sick at the branch, only the teacher has a number. The desk reads whose student it is. The lawyer's list has the question (`docs/13` §6, 1b).
  3. **Two people at the same second**: staff add a new student while the teacher adds the same one as private. Both are saved, and **Same name** shows on both. One combined record is in ADD7.
  4. **500 at once** are written one after another, in one request. On Vercel a request has a time limit. Whoever was added stays added and pressing again adds the rest; no student is added twice.
  5. **Until ADD7**: the teacher has no list of their private students and no Contact button for them, "Is this you?" is not asked by the teacher's number, and a private student who joins another teacher's class stays private.
  6. **Before the merge**: a new production database needs the migration before the code. The site on Vercel uses dev, which has it. Its older code cannot read the three new notices or the new request, so don't ask, allow or bring students with this code on the dev database until this is deployed.

## ADD7 — A teacher's private students, part 2: accounts, contact, and becoming the center's

- Status: done. Staged on `dev`, **not committed** (you asked for ADD6's commit and for ADD7 to start). **ADD6 and ADD7 are one feature: they go to `main` together.**
- Notes: none of the 44. The decisions of `docs/FINISH-batch.md`:

| Decision | Before ADD7 | Built now | What to look at |
|---|---|---|---|
| 1, 2. The accounts | The teacher's number asked nobody | It asks "Is this you?" and "Is this your child?" about that one record, with the branch, the teacher and the classes | Manual checks 1 and 2 |
| 3. The limit | | Only while everything on the record is that teacher's, now or once, on the locked record. A parent who came that way sees that teacher's part alone | "The risk that stays" below; manual check 2 |
| 4. After a link | "Linked" | The same everywhere, also after the student becomes the center's by a typed number; nothing offers the record in "Send it to your centers?" | `check:private-students` |
| 5. Contact | Nobody had a button | The teacher, and the assistant with "See students' phone numbers"; the branch sees these students apart; a notice when the branch cancels or moves a session | Manual checks 3 and 4 |
| 6. Becoming the center's | Never | Three ways, each with a contact the center gets itself. The app never copies or compares | Manual checks 5 to 7 |
| 7. The teacher is not told | | No notice, label, word or answer changes. Two teachers and an assistant read word for word the same before and after | Manual check 5 |
| 8. The Students page | One student at a time | Filters Teacher, Class, Private students; Remove from class, Deactivate, Delete, up to 500 | Manual check 8 |
| 9. My private students | | A page for the teacher: search, edit, Excel, delete. It stays theirs | Manual check 9 |
| 10. The test that matters most | A few pages | Every page, print, Excel, search, notice and action, for 12 visitors, and all 109 tables | "The big test" below |
| 11. Said honestly | Partly | Where the teacher asks, where they add, on their list, and on the Privacy page | Manual check 10 |

- **The risk that stays, and how it is undone.** A teacher types a phone of their own as the student's, makes a student account with it and answers "That's me" before the student does. While everything on the record is theirs, the app believes the number. They see the student's side of their own classes, nothing else; and nothing of another teacher, because once the student joins anybody else that number asks nobody.
  - **What the branch sees:** "Linked" on the student's page, for a student who says they have no account.
  - **The branch undoes it:** the student's page → Account → **Unlink**. That login leaves with its own number and is not asked again. Then **Add the student's number**, with the number the student gives. From then on only the center's number asks, and the real owner is asked "Is this you?".
  - **KayEdu undoes it:** the admin sees which account is linked, with its phone and email, on the account's page. It can suspend that account or take the number off it, and do the branch's Unlink in support mode.
- What changed:
  - **The student** is asked "Is this you?" as for a center's own number. If they later ask for a class or a session of another teacher there, the confirmation says that their phone and email go to the branch.
  - **The parent** of a private student sees that teacher's classes, sessions, payments, homework and results on every page. They see the rest when the branch writes their number, prints a code, or the student invites them.
  - **The teacher:** Contact beside each private student; Absent and Tell your private students; a notice when the branch cancels, moves or changes the hours of such a session; **My private students**.
  - **The assistant** has Contact with "See students' phone numbers", and no list and no file.
  - **The branch:** **Add the student's number** on a private student; "Is it the same person?" when a new student's phone is one a teacher typed; private students last on Follow up, Absent and Tell the students; the filters and many-at-once actions.
- Decisions taken (D-ADD7-1 to -24, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-ADD7-3.** When two private teachers brought the same student, neither one's number links anybody. Everything on the record is not one teacher's then.
  2. **D-ADD7-8.** When the teacher says "Wrong person", the answer is always "Saved", whether or not the account was taken off. A different answer would tell them that the student has something elsewhere at the branch. The window says beforehand when it works.
  3. **D-ADD7-9.** After staff type a number, the page still says "Linked" and not the account's email: that account came through the teacher.
  4. **D-ADD7-12.** The line says "12 are private students of Mr Ahmed. Only this teacher contacts them." The app does not know who is a he or a she.
  5. **D-ADD7-14.** Only the **student's own** number asks "Is it the same person?". The same name, or a parent's number, does not.
  6. **D-ADD7-15.** The student's email goes to the branch with their number, confirmed or not, as at any branch they join. A session that a stand-in teaches still belongs to the class's teacher.
  7. **D-ADD7-16.** A parent who came through the teacher's number stays without a name for the branch, also after the student becomes the center's.
  8. **D-ADD7-19.** The many-at-once buttons need the permission of the single one. All or nothing in one step.
  9. **D-ADD7-20.** Editing the list needs premium. Reading, calling, downloading and deleting do not.
  10. **D-ADD7-21.** A number typed while the right is off, or without premium, asks nobody. After a renewal it asks once the contact is saved again.
  11. **D-ADD7-22.** The teacher's own changes to their list are in no branch's audit trail.
- Migration: `20270114090000_add7_private_accounts` — on staging first, then dev. Only adds; the only rows it writes are the teachers' contacts, whose names it folds for search. After it, both databases equal the schema, and `check:rls` passes on both.
- Seed: none. The prompt SEED adds private students.
- Speed: "Is this you?" and a new student's form ask the database one thing more. The Students page reads the branch's classes for its two new filters, and the ids for **Select all** only while one of them is on. A parent's page reads as many times as before.
- **The big test** (`check:private-students -- everywhere`, about 2 minutes). One world where 53 phones, emails and names of private students and their parents are known. It lists the 163 pages and frames of the branch, the teacher, the assistant, the prints and KayEdu's admin from the folders, and opens them as the Owner (English and Arabic), the Manager, the Receptionist, the Accountant, KayEdu in support mode, KayEdu's console, another teacher (in both languages, and on the branch's pages) and two assistants. Then the Owner's Excel in both languages, all Server Actions as everybody, and the 109 tables. Each number is looked for in every way it can be written. **Nothing was found.** A new page or action falls under it by itself, and fails until the test knows how to open it.
  - Two things are left out, on purpose: `/teacher/requests/[id]` only sends the reader on, and KayEdu cannot open the parent's report in support mode.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 452, `check:rtl` 7, `check:messages` 89: passed. The named ones, each on its own throwaway local database: `check:private-students` 288, `check:phone-match` 179, `check:parent` 283, `check:security` 118, `check:isolation` 95, `check:people` 327, `check:account` 187, `check:follow-up` 116, `check:student-portal` 367, `check:teacher-portal` 164, `check:assistants` 204, `check:workspaces` 610, `check:reception` 138, `check:enrollment` 177, `check:export` 104, `check:report` 79, `check:notifications` 362, `check:permissions` 250, `check:filters` 36, `check:phone-verification` 193, `check:audit-retention` 43, `check:visibility` 72: passed. Also, because the change touches them: `check:admin` 535, `check:approvals` 244, `check:public` 179, `check:schedule` 103, `check:required` 111, `check:homework` 99, `check:timezone` 84, `check:gate-fixtures` 14: passed.
- Failed on the way, and fixed: `check:security` (many audit rows were written beside the one writer: `writeAuditRows` is its new half), `check:design` (the new page was not in `docs/06`), and source patterns that looked for the old line of code: listed below.
- Not run: `check:all`, e2e; no gate that writes on staging or dev. **No browser.** The new screens were not looked at: please do manual checks 1 to 10.
- Tests written, and run:
  - `scripts/lib/add7-cases.ts` and `scripts/lib/add7-everywhere.ts` (new, in `check:private-students`, 288 cases with ADD6's): the accounts, ten attacks by the teacher, every parent page (42 openings), the three ways and what looks like one and is not, two teachers and an assistant word for word, the race with That's me, a released number, the right off, premium ended and renewed, the teacher gone, many at once with a mix, pressed twice.
  - **Nine rules were then broken on purpose**: a sale and an ended enrolment left out of the limit, a parent's purchases not limited, an answer about another number accepted, a sale not counted as history, the account's email shown, an action that returns the teacher's contacts, the wall's import, and the student's question skipped in the writer. Each was caught. The last one was missed at first, because the button's own check stood in front of it; the case that calls the writer directly was added for it. Every file was put back.
- Written, not run: none.
- Assertions changed, OLD → NEW (allowed):
  - `scripts/assistants-check.ts`: five action files of the assistant → six (Contact, decision 5).
  - `scripts/lib/expected-notification-kinds.ts`: two kinds more (decision 5).
- Only the look of the code changed; what is checked is the same or stricter: `scripts/lib/bug3-cases.ts` (the student's question about grade now also waits for the number), `bug5-cases.ts`, `bug8-cases.ts`, `add2-cases.ts`, `scripts/workspaces-check.ts`, `student-portal-check.ts`, `aa14-money-cases.ts`, `parent-check.ts`, `report-check.ts` (the parent's readers take the part), `scripts/design-check.ts` (Add student also waits for "the same person?"), `scripts/lib/audit-actions.ts` (it now follows rows written many at once).
- **Needed your approval** (a case of ADD6's own gate, not in the prompt's list). **Approved and applied** (at FIX3, 31 Dec 2026): `scripts/private-students-check.ts` already read this way since ADD7, and it passes.
  1. **"The branch registers that number itself: an ordinary new student, with the very answer of a free number"** → "it is asked first whether it is the same person; No gives an ordinary new student". Your decision 6 asks for the question, and it does tell the branch that this number is written for a private student here. I built it as decided.
- Docs changed: `docs/00` (§4, §4.5, §5.1 and three older decisions), `01`, `02` (§21), `03`, `04` (§31.5 to 31.7), `05` (entry 97), `06`, `13`, `FINISH-batch`, `CLAUDE.md` (rule 4, Contact, private students), and the **Privacy page** in both languages.
- Manual checks (English and Arabic, light and dark, at 375 and 1366). You need a premium teacher whom a branch allows, with private students in one class, and another teacher there:
  1. As the teacher, add a private student with the phone of a student account you can open. Sign in as that student. Expected: "Is this you?" with the branch, the teacher and the class. Press **That's me**. As the Owner, the student's page. Expected: "Linked", and no email or phone.
  2. Give a private student a parent's phone that is a parent account's, and sign in as the parent. Expected: the child, with that teacher's sessions only. Put the student in the other teacher's class as staff. Expected: the parent sees nothing of it. Then, as staff, type the parent's number on the record. Expected: the parent sees both.
  3. As the teacher, the student's page, the class and a session → **Contact**. Expected: the numbers you typed, and WhatsApp opens with a ready message in your name.
  4. As staff, cancel a session of that class. Expected: "Tell the students" shows the private students last, with whose they are, and no button. As the teacher: a notice that opens **My private students**, with whom to tell on top.
  5. As staff, a private student's page → **Add the student's number**. Save with no tick, then with it. Expected: refused, then "is an ordinary student of your branch now", with Contact and search by phone. As the teacher, look at the same student everywhere. Expected: nothing is different.
  6. At the desk, register a new student with the phone of a private student. Expected: after Save, "This number is already a student here", with a name and a code. **Yes**: the old record, with its history. Do it again with another private student and **No**: a second student. The same from Excel with two such rows.
  7. As a student linked to a private record, ask to join the other teacher's class on Discover. Expected: before Confirm it says that your number and email go to the branch. After it, staff see them.
  8. As the Owner, **Students** → Teacher → tick **Select all** → **Delete**. Expected: how many are deleted and how many only deactivated, with the names of those who are also with another teacher, before anything happens. Then filter by class → **Remove from class**.
  9. As the teacher, **My private students**: search by name and by phone, edit a phone (it asks whose it is), download the Excel, delete one. Then end the premium. Expected: you can still read, call, download and delete.
  10. Read the words where the teacher asks a branch, where they add a student, on My private students and on the Privacy page. Expected: the center can still have a number of its own, and the teacher is not told.
- For review:
  1. **"Is it the same person?" tells the branch something**: that this number is written for a student a teacher brought, with that student's name and code. It is asked only when a complete form is saved, and it counts on the lookup limit.
  2. **A teacher can guess.** They are never told. But a teacher who sees their student in another teacher's class at the branch can think of it themselves.
  3. **"Delete" for one student** still looks only at attendance, payments and exams, as before. The new one also counts a workbook, a booking, a notebook tick and an answer at the door as history. Say if the single one should too. **Done at FIX3: one rule for both.**
  4. **After a renewal** old numbers typed during the pause ask nobody until the teacher saves that contact again.
  5. **"My child" about a number typed as the student's** is asked only of an account that is a parent's, as for every branch (GO3B).
  6. **A student who was private once and whose account was then unlinked**: in the branch's audit trail their old parent stays without a name.
  7. **Before the merge**: the migration first, then the code. The older code on Vercel uses the dev database and works with it; it cannot read the two new notices.

## ADD8 — Fast attendance with names only, and a quick session

- Status: done. Staged on `dev`, not committed. SEED was not started.
- Notes: none of the 44. The decisions of `docs/FINISH-batch.md`:

| Decision | Before ADD8 | Built now | What to look at |
|---|---|---|---|
| 1. The button | Everybody at the desk had to be registered | **Fast attendance** on the desk and on a session's page, for today's sessions that can take a check-in now. No new permission | Manual checks 1 and 6 |
| 2. One field | | A name, Enter, and the field is empty. **Add many**, 100 at most, with a look first. The same name is asked about | Manual checks 2 and 3 |
| 3. The money | | The same payment writer. A session of 10 students and 10 names equals one of 20 students, figure by figure | `check:fast-attendance` |
| 4. How it is stored | Every row had a student | The preferred way: a student **or** a fast name, exactly one, held by the database on both tables | "How it is stored" below |
| 5. A group of its own | | **Fast attendance (12)** on the session's page, the receipt and the prints: pay, void, refund, correct the method, correct the name, remove | Manual check 6 |
| 6. Present | | Always Present. They take a seat, and the desk's room warning counts them | `check:fast-attendance` |
| 7. Names from last time | | From the class's session before, or the teacher's one-time session before; nobody ticked | Manual check 4 |
| 8. Quick session | New session, with a registered teacher | One window; the teacher may be new with a name only; Fast attendance opens after it | Manual check 5 |
| 9. Never a student | | In no list, search, count or notice of students. One line in Analytics, marked in the Owner's file | Manual check 7 |
| 10. Who sees them | | The session's teacher and their assistant, names only | Manual check 8 |
| 11. Later | | Backlog 98 (a name becomes a student) and 99 (a private workspace) | |

- **How it is stored, and why it is safe.** I first listed every reader of attendance and payments. A reader that starts from the student cannot reach a fast name, because the row has no student id. For the rest, the student is now "may be empty" in the types, so the type checker stopped at each place that shows whose a row is, and each one was decided. A hidden student record was not needed.
- What changed:
  - **The desk** has **Fast attendance**. It asks which session, or opens on the one the desk is attending.
  - **Fast attendance** (`/reception/fast`): the name, a payment method that stays chosen or **Not paid**, Add many, Names from last time, and the names that are in. A list is saved whole or not at all. If the connection drops, **Try again** adds nobody twice.
  - **The session's page**, its short receipt, Details and both prints have the group. The teacher's session page and print show the names; the assistant sees them under each session of the class.
  - **Quick session**, on the same page, for whoever may create sessions. It is today's one-time session, with the same warnings.
  - **Analytics** has one line under its cards. **The Owner's file** says "Fast attendance" where a student's code would be, and has a new column for why a name was removed.
  - **The audit trail** has two new sentences: a name was corrected, a name was removed.
- Decisions taken (D-ADD8-1 to -12, in full in `docs/00` §5.1). The ones that were mine:
  1. **D-ADD8-2.** A line with a phone number or an email is refused: "Type the name only". Nothing else is kept about these people, so the field must not become a place for it.
  2. **D-ADD8-3.** After a void or a refund the name stays in the session as **Not paid**. A student goes back to "Not arrived", but nobody expected this person.
  3. **D-ADD8-4.** No workbook is sold to a name.
  4. **D-ADD8-5.** Removing a name needs the right to correct attendance, and its reason may be left empty: the payment's void already has one.
  5. **D-ADD8-6.** KayEdu in support mode may add a name as Not paid, never with a payment.
  6. **D-ADD8-7.** Only the one session just before is looked at. If it had no names, nothing is offered.
  7. **D-ADD8-8.** Quick session starts now, rounded down to 5 minutes, and lasts 2 hours until changed. It cannot run past midnight. A new teacher needs the right to add teachers.
  8. **D-ADD8-9.** "People in the session" counts them. "Students" never does.
  9. **D-ADD8-12.** Correcting and removing are audited, ids only, for 5 years. Adding is not, as a check-in is not; its payment is.
- Migration: `20270115090000_add8_fast_attendance` — on staging first, then dev. Additive: a new table with RLS on, two new columns, one column that may be empty, and CHECKs. Before it, no attendance row and no payment was without a student, on both. **After it, every count and total is the same:**

| | Attendance rows | Payments | Amount (piastres) | Branch | Teachers | Discounts | Voided / refunded | Refunds | Settlements | Claims |
|---|---|---|---|---|---|---|---|---|---|---|
| Staging, before = after | 1,086 | 947 | 13,434,500 | 2,291,750 | 11,142,750 | 42,500 | 42 / 1 | 1 / 15,000 | 77 / 6,460,600 | 536 |
| Dev, before = after | 1,071 | 883 | 12,913,300 | 2,113,850 | 10,799,450 | 17,700 | 13 / 2 | 2 / 33,000 | 77 / 6,478,550 | 538 |

  - One rule of an old key changed with it: deleting a student who has an attendance row is refused by the database. Before, that row would have lost its student; now it would be about nobody. The app never deletes such a student.
  - `check:rls` passes on both, and both equal the schema.
- Seed: nothing changed in `prisma/seed*`. **For SEED:** a session of the demo center with some fast names, through `addFastNames` (paid, one Not paid, one voided and removed), and one Quick session with a teacher who has a name only.
- Student pages: none changed.
- Checks run (only the ones the prompt names): `tsc`, `eslint` (0 errors), `prisma validate`, `check:messages`, `check:design`, `check:rtl`: passed. `check:fast-attendance`, 48 checks on a throwaway local database: passed. `check:rls` and the read-only comparison with the schema, on staging and on dev: passed. `npm run build`: passed.
- Failed on the way, and fixed: `check:design` twice (the new page was not in `docs/06`; the group stood outside the check-in's own frame on the session's page). The new gate's first run had 6 wrong expectations of its own. After it passed I changed one thing it tests, the time a long list may take, so I ran it again.
- Not run: every other `check:*`, `check:all`, e2e (the founder, 31 Dec 2026). **No browser:** the new screens were not looked at. Please do the manual checks.
- Tests written, and run: `scripts/fast-attendance-check.ts` (`check:fast-attendance`, in CI after `check:payment-methods`, so `check:all` runs it), with the prompt's cases and no more.
- **For FINAL to look at first** (the old gates this touches, the money ones first; **the first ten but `check:security`, and `check:people`, were run at FIX3 and pass**): `check:payments`, `check:settlements`, `check:analytics`, `check:payment-methods`, `check:reception`, `check:session-lifecycle`, `check:export`, `check:isolation`, `check:security`, `check:private-students`; then `check:permissions`, `check:admin`, `check:class-creation`, `check:approvals`, `check:people`, `check:audit-retention`, `check:workbooks`, `check:assistants`, `check:teacher-portal`, `check:one-off-sessions`, `check:timezone`, `check:schedule`, `check:branches`, `check:gate-fixtures`.
- **Changed, not run** (old gates that this would have made stale):
  - `scripts/lib/add7-everywhere.ts` (`check:private-students`): examples for the new page and its four actions.
  - `scripts/permissions-check.ts`: adding a name with a payment joins the money actions that support mode refuses.
  - `scripts/admin-check.ts`: its test world had one attendance row with no student. That row is the student's own now, with the voided payment on it (OLD → NEW allowed).
  - `scripts/lib/bug1-cases.ts`: the short receipt prints the method through one shared line now.
  - `scripts/lib/bug1b-cases.ts`: two type fixes.
  - `scripts/lib/bug2-cases.ts`: Quick session joins the forms whose warning belongs to its question.
  - `scripts/class-creation-check.ts`: Quick session joins the callers of the one teacher writer.
  - `scripts/seed-verify.ts`: two lines more, a name on another center's session.
- Assertions changed, OLD → NEW (allowed by the prompt): "every attendance row and payment has a student" → "a student or a fast name, exactly one" (`admin-check`, above). "A new teacher needs a phone" → "not in Quick session": no old test had to change for it.
- Needs your approval: none.
- Docs changed: `docs/00` (§4.1, §5.1), `01`, `02`, `03`, `04` (§32), `05` (entries 98 and 99), `06`, `13`, `FINISH-batch`, `CLAUDE.md` (rule 2 and one line on Fast attendance), and the **Privacy page** in both languages.
- Manual checks (English and Arabic, at 375 and at 1366; once in dark). As a Receptionist unless it says otherwise, with a session today that has a price:
  1. **The desk** → **Fast attendance**. Expected: today's open sessions as cards. Go back, press **Start attending** on one, then **Fast attendance** again. Expected: it opens on that session.
  2. **Fast attendance:** type a name in Arabic, Enter, then one in English, Enter. Expected: the field is empty and ready each time; both are in the list as paid. Choose **Not paid** and add one more. Type a phone number. Expected: "Type the name only".
  3. Type one of the names again. Expected: it asks whether this is another person. Then **Add many** with ten lines, one of them a repeat and one of them just "5". Expected: a look first, with both marked, and nothing saved until you press Add.
  4. The next session of a class that had fast names. Expected: **Names from last time**, nobody ticked. Tick two and add them.
  5. **Quick session** (as the Owner or a Manager): **New teacher**, a name in both languages, a room, a price and the branch's part. Expected: Fast attendance opens on it. Then Teachers: the teacher is there with no phone. Do it again with a room that is busy now. Expected: it asks first.
  6. **The session's page:** the group **Fast attendance** under the students. Void one payment, refund one, correct a method, correct a name, remove the voided name. Then **End session**, look at the receipt and Details, and print both. Expected: a group of their own on paper, the totals include them, and after the end nothing but a method can change.
  7. **Students**, the desk's search and the class: look for one of the names. Expected: nowhere. **Analytics:** one line, "Fast attendance: … people, EGP …". **Pay teacher** on that session. Expected: their money is in it.
  8. As that session's teacher, then as the teacher's assistant. Expected: the names, with no payment beside them. As another teacher: nothing.
- For review:
  1. **A center could use it for everybody.** Then there are no students, parents, cards or reports, only names. Nothing in the app limits how often it is used.
  2. **A child's name with no consent.** Nobody asks about their age or a guardian. It is on the Privacy page and is question 7b for the lawyer (`docs/13`).
  3. **A list of 100 paid names** takes a second or two beside the database. From a laptop against staging it can take a minute or two, and its limit grows with the list for that reason.
  4. **Refunded, and still Present.** Somebody who was refunded still counts as a person in the session, until the name is removed.
  5. **Before the merge:** the migration first, then the code. Production needs it before the new code runs. The code on Vercel now does not know of a payment without a student: **add no fast names on the dev database until the new code is there.**

## FIX3 — One delete rule for students, and the money checks after fast attendance

- Status: done. Staged on `dev`, not committed. SEED was not started.
- Notes: none of the 44. What was asked in the chat, 31 Dec 2026:

| Item | Result | What to look at |
|---|---|---|
| 1. ADD7's approval 1 | Marked approved and applied. The test already read this way, so nothing in it changed now | "ADD7", Needed your approval |
| 2. One delete rule | Done: one function for one student and for many | Manual check 1 |
| 3. Ten older gates, `tsc`, `eslint`, the build | All pass. No app bug and no stale line was found in them | "Checks run" below |
| 4. Failures | One, in my own new test | "Failed on the way" below |

- What changed:
  - **Delete on a student's page** now also refuses a student who only has a booking (a cancelled one too), a workbook, a notebook tick, or an answer at the door. Before, it deleted them: the tick and the door's answer went with them, and a workbook sale or a booking stayed without the student's record. Attendance, payments and exams counted already.
  - It says why: "This student has history at this branch, such as attendance, a booking, a payment, a workbook, homework or an exam, so they cannot be deleted. Deactivate them instead." The student stays as they were, active. The card above the button says the same beforehand.
  - A delete is now one step: the student, the blocks on them, the person nobody else knows and the audit row are saved together or not at all. A student who pays at the same moment is kept.
- Decisions taken (D-FIX3-1, in full in `docs/00` §5.1). The ones that were mine:
  1. **The single Delete refuses, and deactivates nobody by itself.** The Delete for many deactivates whoever has history, because its confirmation says so first. On one student's page the button said Delete, so the person presses Deactivate.
  2. **The person behind the record** follows the stricter rule of the Delete for many: they also stay while a request to join, a class, a session or a payout still names them.
  3. **The Privacy page** and `docs/13` said "a record with attendance or payments cannot be deleted". They name the other history too now, in both languages.
- Migration: none.
- Seed: none.
- Student pages: none changed.
- Checks run, on a throwaway local database (each gate on its own copy): `check:payments` 150, `check:settlements` 131, `check:analytics` 107, `check:payment-methods` 52, `check:export` 104, `check:reception` 138, `check:session-lifecycle` 196, `check:isolation` 95, `check:people` 327, `check:private-students` 293: passed. Then `tsc`, `eslint` (0 errors) and `npm run build`: passed.
- `check:private-students` was run in five parts side by side, all of its parts, to be quicker.
- Failed on the way, and fixed: one of the five new cases. A stranger to the branch is sent away by a redirect, and the test took any redirect for "deleted". It looks at the record itself now. Only the part of the gate it is in was run again.
- Not run: every other `check:*` (also `check:messages`, `check:design`, `check:rtl` and `check:public`, although three texts changed in both languages), `check:all`, e2e. No browser, and no rule was broken on purpose.
- Tests written, and run: five cases in `scripts/lib/add7-cases.ts` (`check:private-students`): each of seven kinds of history alone is refused, attendance of more than a year ago too; nothing is written then; the preview for many says the same of the same students; the desk and a stranger delete nobody; pressed twice at once deletes once, with one audit row.
- Assertions changed: none. ADD7's approval 1 was in the test already.
- Needs your approval: none.
- **For FINAL:** ADD8's list, without the ten gates above: `check:security` first.
- Docs changed: `docs/00` (§5.1), `01`, `02`, `03`, `05`, `13`, `FINISH-batch`, `CLAUDE.md` (one line), this log, and the **Privacy page** in both languages.
- Manual checks (English and Arabic, at 375 and at 1366), as the Owner or a Manager:
  1. Open a student who never came and only booked a session, or only bought a workbook → **Delete**. Expected: refused, with the reason above, and the student is still active. Then **Deactivate**. Expected: it works.
  2. Register a new student, put them in a class, then **Delete**. Expected: you are back on the Students list, and they are gone.
- For review:
  1. **A family that asks for deletion:** more students can now only be deactivated. There is still no erase button (`docs/13`, question 11).

## SEED — A full demo center

- Status: done. Staged on `dev`, not committed. Staging and dev were not touched: everything ran on a throwaway local database. FINAL was not started.
- Notes:

| Item of the prompt | Result | What to look at |
|---|---|---|
| 1. A new center only for showing | Done: Bright Path Center (مركز الطريق المشرق), Maadi and Heliopolis. The older world is as it was | "Demo tour" in `docs/dev-accounts.md` |
| 2. Its size | Done, see "The real numbers" | `owner.demo`, both branches |
| 3. It looks real | Done: it grows, some days are busy and some quiet; about 80% come on time, 10% late, 10% not | Analytics, three months |
| 4. Everything has an example | Done, but for "Not in it" below | The second table of the tour |
| 5. Accounts | Done: the ten asked for, and two more | The account table |
| 6. Money by `lib/money.ts`, everybody invented | Done | `seed:verify`, section 13 |
| 7. Questions counted, time estimated, stop and start again | Done | "How long" below |
| 8. `seed:verify` opens every page of every demo account | Done: 323 pages, none empty that should not be | Section 13; "Pages it cannot read" below |

- What changed:
  - **The seed adds Bright Path Center** after the older world: 90 days behind it, three weeks ahead, and a "today" with finished, running and coming sessions at any hour.
  - **`seed:verify` has a section 13**: totals against their rows, at least so many examples of each feature, and every page of the twelve accounts opened for today, 7 days, this month and last month, without a browser.
  - **`docs/dev-accounts.md` starts with the tour**: ten minutes for the owner of a center, then everything, account by account.
  - Nothing in the app itself changed.
- **The real numbers** (seeded 31 Dec 2026):

| | Maadi | Heliopolis | Karim's Physics (private) |
|---|---|---|---|
| Rooms | 6 | 4 | |
| Teachers | 12, and one with a name only | 8 | 1 |
| Active students | 225 (49 of them private, brought by two teachers; one more has become the center's own) | 90 | 22 |
| Classes | 24 | 12 | 2 |
| Past sessions, the weekly ones | 614 | 306 | 50 |
| Payments in them | 7,598 | 3,703 | 429 |
| Payouts to teachers | 561 | 280 | none, by rule |

  Also: 41 past revisions, one-time and quick sessions; 52 expenses; 12 workbooks and codes; 26 corrected methods; 26 exams and homework with 175 taken; 11 requests of teachers waiting; 32 notes on who was contacted. On the seeded day (a Thursday) Maadi had 11 sessions and Heliopolis 7: one or two more than asked, because the "today" of any hour is added to the weekly ones.
- Decisions taken (D-SEED-1 to -10, in full in `docs/00` §5.1). The ones to know:
  1. **The dates are fixed by the first run.** A second run changes nothing. To have a fresh "today", wipe and seed again.
  2. **Numbers are `0159 00x xxxx`.** Egypt's mobile numbers start with 010, 011, 012 or 015, and no public list says which numbers after 0159 are given out. So a real person is unlikely to have one, and it is not certain. None was opened or called. Do not send a prepared WhatsApp message from the demo.
  3. **Many students read as having an account, and nobody can sign in as them.** The id behind it is made up.
  4. **No sessions of classes on Fridays**, only revisions and one-time ones.
  5. **Audit rows of what the app's own writers did carry the day of the seed**, not the day the story says; the past's money rows carry their own day.
- **Found on the way:** straight after the seed, Settlements took more than two minutes. Postgres had not counted the new rows yet. The seed now asks it to (`ANALYZE`) at the end, and the page opens at once.
- **How long:** the whole seed sends about 56,000 statements to the database, and the demo center's part is 32,520 of the app's questions. On this computer it takes 45 seconds, and a second run 9. From Cairo to Frankfurt: **56 minutes**, 28 of them for the demo center. That was measured, not guessed: the same seed on a local database, behind a small program that holds every message for 35 ms each way. The real line may be faster or slower. Section 13 of `seed:verify` took under 5 minutes the same way (about 12,000 questions). It is under the 2 hours asked for, so nothing was shortened.
- **Pages it cannot read** (please look at them by hand): `/admin/teachers` (it shows nothing until you search), Settings' own first page, the data export and the permissions table (no list that could be empty), Fast attendance before a session is chosen, every window that opens on a click, and what the browser draws by itself from the list it was sent (for the reception cards, the Schedule, the catalog and the rosters, the list sent is checked). The staff's pages were opened in English only.
- **Not in it:** photos and a logo; a changed KayEdu price or an offer (it would change the platform for everybody); a subject KayEdu added on request; a picture as proof of payment (there is a note). "Is this you?" and the new number of `student.joining` show only where phone codes and `SIGNUP_PHONE_AUTOLINK` are on.
- Migration: none.
- Seed: this prompt.
- Student pages: none changed.
- Checks run, all on a local database:
  - The whole `db:seed` on an empty database, then again: both finished. The second run changed **nothing** of Bright Path; in the older world it renews its codes and saves some settings again, as it always did.
  - The demo part also under a clock set to four other moments: Friday 1 January 08:30 (also the first morning of a month), Sunday 21:50, Saturday 16:00, and the evening of 31 December. Section 13 passes at each.
  - The demo part stopped by force and started again, six times in two rounds, at different steps. It went on where it was, and section 13 passes after each round.
  - `seed:verify`: everything passes but one line, which failed before this prompt too: "downtown INSTANT: sessions in the coming two weeks". In these two weeks that class's lesson falls on a holiday. It depends on the day of the seed.
  - `tsc`, and `eslint` (0 errors).
- Failed on the way, and fixed: `seed:verify` stood still on Settlements (above). On the first days of a month "New students" and KayEdu's income were 0: two students now register on the seeded day at each branch, and two payments to KayEdu are dated that day. Seven lines of the older sections counted "at Downtown and nowhere else".
- Not run, as the prompt says: every `check:*`, `check:all`, e2e, the build. No browser.
- Tests written: section 13 (run). Two lines of `e2e/student.spec.ts` (written, not run).
- Assertions changed, all of the kind the prompt allows (counts of the whole platform, and their order), OLD -> NEW:

| Where | Old | New |
|---|---|---|
| `scripts/seed-verify.ts`, the money of each active branch (section 3) | every active branch | the branches of before; Bright Path's is in section 13, which also proves refunds and payouts |
| the same, a payment's shares are the class's cut | every branch | the branches of before: Bright Path has classes whose cut was changed, as the app allows |
| the same, "default cut" on the settings | no branch | no branch but Bright Path's two |
| the same, opening hours and special days | only Downtown | only Downtown, and Bright Path's two |
| the same, the discounted payments | exactly 6, everywhere | exactly 6, in the branches of before |
| the same, unpaid sessions of the last days | everywhere | in the branches of before |
| the same, six workbooks | everywhere | in the branches of before |
| the same, KayEdu's internal notes | no other | no other but Bright Path's |
| the same, premium accounts | the listed ones | the listed ones, `teacher.demo` and `teacher.private` |
| the same, the list of accounts in the docs | 32 | 44 (it reads the plan) |
| `e2e/student.spec.ts`, two lines | the first Physics revision on Discover | the first Physics revision **at Downtown** |

- Needs your approval: none.
- **For FINAL to look at first** (these see the whole platform, and now see Bright Path too; nothing in them was seen to be wrong, none was run):
  1. `e2e/student.spec.ts`: Discover and Explore have more classes, revisions and branches; the sign-up test takes the first class that offers Enrol, which may now be one at Bright Path.
  2. `e2e/admin.spec.ts`: Branches, Subscriptions and the platform's page have more rows; the test looks for its own by name.
  3. `check:phone-verification` and `check:security`: thirty days of code counts are in the database now.
  4. `check:admin`, `check:workspaces`, `check:student-portal`: totals of the platform, compared before and after, so they should hold.
  5. `check:private-students`, `check:parent`, `check:security`, `check:report`: they use the page reader (`scripts/lib/page-output.ts`), which now also takes cookies and stops a page after 60 seconds.
- Docs changed: `docs/00` (§5.1), `02`, `03`, `FINISH-batch`, `dev-accounts` (the tour, the accounts), `staging` (§4, §6b, §7), this log.
- Manual checks, after staging is wiped and seeded (English and Arabic, light and dark, at 375 and at 1366):
  1. Follow the ten minutes of the tour with a watch. Expected: every step finds what the table says.
  2. Sign in as each of the twelve accounts and open every page of its menu. Expected: no empty list.
  3. `receptionist.demo` → Reception desk → today's last Physics lesson, Grade 12 (Karim Darwish) → check in a student without the homework. Expected: the desk is warned and may let them in.
  4. The pages of "Pages it cannot read" above.
- For review:
  1. **Staging has to be wiped before this seed**, or its "today" will be the day it is first run beside the old rows. The steps are in `docs/staging.md` §7.
  2. **The demo ages.** After a week "today" and "this week" get thin; three months of history stay.
