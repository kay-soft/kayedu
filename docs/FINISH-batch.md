# FINISH batch: a few last fixes, four useful additions, then the full check (29 Dec 2026)

One new session each, in this order: **FIX1 -> ADD1 -> ADD2 -> ADD3 -> ADD4 -> SEED -> FINAL**. Commit on `dev` after each one. Merge to `main` after FINAL.

| Prompt | What it gives | Can be skipped? |
|---|---|---|
| FIX1 | Two approvals, two reminders, the founder's own list, staging up to date | No |
| ADD1 | Notebook homework: given in the session, ticked in the next one | Yes, then ADD2 to ADD4 leave out what needs it |
| ADD2 | Parents are told: absent, homework not done, a result, a session moved | Yes |
| ADD3 | Follow up: whom the center should call, and a Contact button (parent or student) wherever staff see a student | Yes |
| ADD4 | A report for the parent, as a picture, on paper or by WhatsApp | Yes |
| SEED | A full demo center: many sessions, students and teachers, nothing at 0 | No |
| FINAL | The one full check. **It replaces BUG-FINAL in `docs/BUGS-batch.md`** | No |

A prompt whose earlier one was skipped leaves that part out, and says so in the log.

## Rules for every prompt

- **"Rules for every prompt" in `docs/BUGS-batch.md` apply, all of them.** Log in `docs/batch-BUGS-log.md`, with the same template and a row in its Summary. Decisions are `D-<ID>-<k>`.
- **Migration names must sort after the newest folder** in `prisma/migrations` (`20270106090000` or later).
- No service worker, no scheduled job, no polling. Nothing is sent by itself outside the app.
- Nothing here writes or changes money, attendance or a grade.
- Only the OLD -> NEW lines of your prompt may change a protected assertion. Propose anything else in the log.
- **START:** the prompt before it is committed and the tree is clean. If not, stop and say so.

---

# FIX1: the last fixes before the additions

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** FIX1

1. **Staging is behind.** `20270105090000_plan_prices` and `20270106090000_payment_receipts_proofs_trial` went to dev only. Apply them with `npm run db:deploy:staging`, run `check:rls` there, and compare both databases with the schema (read only).
2. **Approval 4 in the log: yes.** A student sees the room of a private class nowhere, also on a single session they booked: schedule, calendar, session page, and the data sent to the browser. Add a case like the parent's.
3. **Approval 6 in the log: yes.** The six browser-test lines look for the new price name (`Cut.price`). What they check stays the same.
4. **An online exam does not move when the session's hours change** (BUG7). Keep that. When someone changes the hours of a session with an online exam that is not over, say it in the same window: "The online exam is still from 5:00 to 6:00." The session's teacher gets a notice with a link to the exam. Nothing is changed for them.
5. **A student who already has something at that time.** When staff or a teacher add a student to a class or a session, warn if it overlaps another class or booking of this student **in the same branch**. Name the class and the time. It warns and never blocks, beside the grade warning, in one window. The class is compared by its coming sessions. Never read or hint at another branch or a private class. A teacher sees only "has another class at this time", without its name, unless it is his own.
6. **The founder's own list** (fill in before running; empty means none):
   -

**OLD -> NEW allowed:** "a clash with the student's other classes is not asked" (D-BUG5-5) -> "it is asked, for this branch only". Approvals 4 and 6 as written in the log.
**MIGRATION:** a notice kind for item 4, if needed, additive.
**GATES (local):** `check:student-portal`, `check:workspaces`, `check:enrollment`, `check:reception`, `check:one-off-sessions`, `check:class-creation`, `check:teacher-portal`, `check:isolation`, `check:assessments`, `check:notifications`, `check:approvals`.
**COMMIT:** `fix: last fixes before the final check`

---

# ADD1: notebook homework

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** ADD1

## GOAL
Most homework in Egypt is in a notebook: "Pages 20 to 25". The teacher says it at the end of a session and checks it at the start of the next one. KayEdu should hold exactly that. **Free for every teacher, no premium.** The online homework stays as it is, with premium.

## DECISIONS
1. **Give it.** On a session of a class (branch or private), the teacher or his co-teacher assistant writes **Homework for next time**, up to 500 characters. It can be written before, during or up to 7 days after the session, and changed until somebody is ticked. A rescheduled session takes it along. Not on one-time, revision or exam sessions.
2. **Check it.** The class's next regular session that is not cancelled shows **Homework from last time**: the text, and each student with **Done**, **Partly** or **Not done**. One button, **Everyone did it**, then he changes the exceptions. A student who was absent when it was given is marked "Was absent" beside the name, and can still be ticked. Someone who joined the class later is not listed. Nothing is chosen in advance, and "Not checked" is never shown as "Not done". Ticks can be changed for 7 days.
3. **Fast on a phone.** 40 students in one hand: big targets, the list in the order of the roster, one save for all, and what was ticked survives a lost connection until it is saved.
4. **Who ticks.** The teacher, his co-teacher assistant, and staff with a new permission **Check homework**: on for Owner and Manager, off for Receptionist, never Accountant. An Owner can switch it. Only the teacher and his assistant write the homework itself.
5. **Before this session.** On the teacher's page of a coming or running class session, one card: the homework from last time, who did not do the last online homework (premium, his own), who was absent last time, and essays that wait for a mark. Only lines that have something. Also a short version on his Dashboard for today's sessions.
6. **The student** sees the text and his own tick on the schedule, the session page and in Homework & exams, in a part of its own called **In your notebook**. **The parent** sees the same for a child, only where GO3B allows. Never another student, never a count of who did it.
7. **Performance** gains one line: "Notebook homework: 7 of 9 done, 1 partly". It is never mixed with exam scores.
8. Audited with ids and counts only, routine (30 days). It joins the Owner's export as one sheet. Notes of a session, attendance and money do not change.

**MIGRATION:** `add1_notebook_homework`, additive, RLS on, with the new permission for existing branches.
**OLD -> NEW allowed:** the permission lists gain **Check homework**; the export gains one sheet.
**GATES (local):** a new `check:homework` (register its fixtures), `check:permissions`, `check:security`, `check:isolation`, `check:teacher-portal`, `check:student-portal`, `check:parent`, `check:assistants`, `check:workspaces`, `check:session-lifecycle`, `check:export`, `check:audit-retention`.
**CASES TO ADD:** the next session is cancelled, moved, or is a revision; a student who joined or left between the two; two people ticking at once; another teacher's class, another branch, by page and by direct call; a free teacher can use all of it; "not checked" never reads as "not done", anywhere; a parent of a closed branch.
**DOCS:** besides the usual, the Privacy page and `docs/13` (a tick is a new thing kept about a student).
**COMMIT:** `feat(homework): notebook homework, given in a session and checked in the next`

---

# ADD2: parents are told

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** ADD2

## GOAL
Today a parent gets no notice about a child's day. Backlog 36 says why. Build it, in the app's own notices (the bell and the inbox).

## DECISIONS
1. **Four notices for a parent**, each with the child's name, the class and the branch:
   - **Absent:** "Sara was absent from Physics on Sunday, 5:00 PM." Only after the session is closed, only for an enrolled student, never for a drop-in.
   - **Homework not done:** a notebook homework ticked Not done (ADD1), or an online one that closed without an answer.
   - **A result is out:** an exam or homework whose score **the child can see**. The notice says that it is there, and never the score.
   - **A session was cancelled or moved.**
2. **Only what this parent may see.** Written, and checked again each time it is read, by GO3B's one rule (`opensRecord`). A branch that closes for a parent hides its notices. Nothing hints that another branch exists. A private class counts as a branch.
3. **One event, one notice** for each parent and child, however often it is saved. A tick changed from Not done to Done hides the notice while it is unread. Events from before this feature tell nobody.
4. **The parent chooses.** Account -> Family has four switches, all on at first. They belong to the parent's own account.
5. **The teacher is told once** when an online homework or exam of his closes: "6 of 24 did not hand in". It opens Results. Not one notice for each student. His assistant is not told, as today.
6. No email, no SMS, no WhatsApp. No new job: written by its event, or worked out when the bell is read, with few and bounded questions to the database. Log them.
7. The text on the switches says it plainly: "You see these when you open KayEdu."

**MIGRATION:** `add2_parent_notices`, additive.
**OLD -> NEW allowed:** "parents are not notified" (W1, D-W32) -> decision 1. "The teacher gets no assessment notice" (D-W32) -> decision 5. "The parent portal has one action, the consent" stays: the switches are on Account.
**GATES (local):** `check:notifications`, `check:parent`, `check:isolation`, `check:security`, `check:session-lifecycle`, `check:assessments`, `check:workspaces`, `check:account`, `check:homework`.
**CASES TO ADD:** GO3B's attacks against the notices; two children, two branches, one closed; a parent removed and let back in; a session closed by hand and by the end of its day; a score that is hidden from the child tells the parent nothing; each switch; nothing from before; the same event twice at the same moment.
**DOCS:** besides the usual, close backlog 36, narrow 71, the Privacy page and `docs/13`.
**COMMIT:** `feat(notifications): parents hear about absence, homework, results and changes`

---

# ADD3: follow up, and Contact everywhere

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** ADD3

## GOAL
A student who stops coming is lost money, and nobody notices for weeks. One page tells the center **whom to call today**, and one button reaches the parent or the student on WhatsApp from every place where staff see them.

## DECISIONS
1. **Follow up**, a page in the center's menu after Students. One branch at a time, like Sessions. For Owner, Manager and Receptionist, by a new permission **Follow up with students** that an Owner can switch off.
2. **Who is on it**, worked out when the page is read, inside the data window:
   - absent **2 times in a row** in one class (the streak the app already counts)
   - enrolled, and did not come to anything for **21 days** although the class had sessions
   - notebook homework **not done 2 times in a row** (ADD1)
   The numbers are in `lib/limits.ts`. One row for each student, with every reason, the class, and the last time they came. The longest away first. Filters: reason, class, teacher.
3. **One Contact button, one component, everywhere.** It opens a small window:
   - **To whom:** Parent, Parent's second number, Student. Only the numbers on **this branch's own record**. The parent is chosen first. A number that is missing is not offered. With none at all: "No phone on this record", with a link to add one.
   - **What about:** a ready message that fits the place it was pressed from, and "Write your own". Arabic or English, with a choice. Staff can change the text before it opens.
   - **Open WhatsApp** and **Call**. Staff send it themselves. **The app sends nothing.** Use the WhatsApp helper that receipts and codes already use.
   - **Where, at a branch:** Follow up, the Students list, a student's page, a class's roster, a session's student list, the students who booked and did not arrive, and a student's request in Approvals (when this branch has a record of that student with a phone).
   - **After a session is cancelled or moved by staff:** "Tell the students", the list of who was expected, with the button for each and the new time in the message.
   - **In a teacher's private workspace:** on his own student's page and his session's list, with the numbers he typed.
   - **The messages:** absent once; absent several times ("Sara was absent from the last 2 Physics sessions. Is everything all right?"); has not come for a while; homework not done; a session cancelled or moved; a booking that was missed; an empty one that starts with the greeting. Short, polite, with the branch's or the teacher's name. Never money, another student, or the note for the branch.
   - **Who sees it:** only people who can already see that phone today. **A teacher at a branch sees no phones today, and still sees none**, and no button. The number is not in the data sent to anyone else's browser.
   - **A linked parent whose number is not on the record:** the branch is not shown the number of the parent's account. It says "This parent uses KayEdu, but their number is not on this record".
   - Opening WhatsApp is not proof that something was sent, so nothing is marked by itself. The window offers **Mark as contacted** (decision 4).
4. **Contacted:** one press, from Follow up, the Contact window or the student's page, with a result (Will come, No answer, Stopped, Other) and an optional note of 300 characters. The student leaves the list and comes back only when something **new** happens. The student's page shows the history of contacts. Pressing "Stopped" only offers to open the class to remove them; it removes nobody.
5. **After a session is closed,** its page has **Absent (4)** with the Contact button for each.
6. **The Dashboard** shows one line: "7 students to follow up".
7. The notes are the branch's own. Never shown to a student, a parent, a teacher or another branch, and never in an audit row. They join the Owner's export.
8. The Follow up **page** is not for private workspaces now (the Contact button is): write it in the backlog.

**MIGRATION:** `add3_follow_up`, additive, RLS on, with the new permission for existing branches.
**OLD -> NEW allowed:** the center's menu, the permission lists and the export gain it.
**GATES (local):** a new `check:follow-up` (register its fixtures), `check:permissions`, `check:isolation`, `check:security`, `check:visibility`, `check:branches`, `check:people`, `check:reception`, `check:approvals`, `check:teacher-portal`, `check:workspaces`, `check:session-lifecycle`, `check:export`, `check:audit-retention`.
**CASES TO ADD:** a branch's teacher and his assistant get no phone and no button, on the page and in the data; a linked parent with no number on the record; an Arabic number typed any way opens the right chat; the ready messages in both languages with nothing left unfilled; a class on holiday or paused makes nobody "away"; a student who joined yesterday; removed, blocked or inactive students are not listed; contacted, then absent again; no phone at all; a branch of 500 students asks the database a fixed, small number of questions; another branch; the message names no other student and no money.
**DOCS:** besides the usual, the Privacy page and `docs/13` (notes about contacts).
**COMMIT:** `feat(students): follow up, and contact parents and students on WhatsApp`

---

# ADD4: a report for the parent

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** ADD4

## GOAL
At the end of the month a center hands every parent one clean page: did my child come, do the homework, and how were the exams? Parents show it to other parents.

## DECISIONS
1. **Report for the parent**, on a student's page at a branch (whoever may manage students), and on a private student's page (its teacher). Choose this month, last month or two dates, inside the data window.
2. **What is on it:** the branch's logo and name (or the teacher's), the student's name and code, the dates; attendance for each class with Present, Late and Absent; notebook homework done and not done (ADD1); online exams and homework with their score; and an optional comment of 300 characters, typed for this report.
3. **A score is there only if the parent could see it in the app**, by the child's own reveal rules. Otherwise "Not shown yet". This is the one place where branch staff see a child's scores, because they are giving the paper to the parent. Never the questions or answers.
4. **Never on it:** money, another student, a rank or a class average, the note for the branch, follow-up notes, or anything from another branch or teacher.
5. **How it leaves:** Share as a picture, Print (A5, always light), and Send on WhatsApp (a short text; the picture is shared by hand). Arabic or English, chosen on the page. Use the picture and print pieces of KayEdu's own receipts.
6. **For a whole class:** Print all, one page for each student of the class, at most 100, without comments.
7. **Nothing is stored:** not the report and not the comment. One audit row with ids and dates.
8. **The parent** has the same page in the portal, in Performance: **Print this month**. Without a comment, and only where GO3B allows.

**Make it look good.** It carries the center's name. Look at it in a headless browser on a throwaway local database, for this prompt only: Arabic and English, a long and a short month, a student with nothing, a long name, on A5 and as a picture. Fix what looks wrong and look again.

**MIGRATION:** none expected.
**OLD -> NEW allowed:** "centre staff never read an exam's score" (D-W11) -> "only on this report, and only a score the parent could see".
**GATES (local):** a new `check:report` (register its fixtures), `check:parent`, `check:permissions`, `check:isolation`, `check:security`, `check:assessments`, `check:visibility`, `check:workspaces`, `check:audit-retention`.
**CASES TO ADD:** each reveal setting, before and after closing; a student in two classes, one ended; a student who joined in the middle; another branch's student by a direct address; no other name anywhere in what is sent to the browser; the class print says exactly what the single ones say.
**DOCS:** besides the usual, the Privacy page and `docs/13`.
**COMMIT:** `feat(reports): a report for the parent, as a picture or on paper`

---

# SEED: a full demo center

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** SEED

## GOAL
The founder signs in, opens any page of any role, and sees a busy, believable center. No empty list, and no card that says 0 unless 0 is the right answer.

## READ FIRST
`docs/dev-accounts.md`, `docs/staging.md` §7, `prisma/seed.ts`, `prisma/seed-data/*`, `scripts/seed-verify.ts`, `scripts/lib/expected-nav.ts`, and the log of every prompt since GO-FINAL.

## DECISIONS
1. **A new center, only for showing.** "Bright Path Center" (مركز الطريق المشرق), with two branches, Maadi and Heliopolis. The tests count on exact numbers at Center 60, Al Nokhba and the workspaces already there, so **that world does not change**. The seed adds beside it.
2. **How much** (targets; log the real numbers):

| | Maadi | Heliopolis |
|---|---|---|
| Rooms | 6, two of them linked | 4 |
| Teachers | 12, two of them also at Heliopolis | 8 |
| Active students | about 220, every grade the branch teaches, all 3 systems | about 90 |
| Classes | about 24, small and nearly full, FIXED and PERCENTAGE cuts | about 12 |
| Sessions on a normal day | 7 to 10, several at the same time | 3 to 5 |
| History | 90 days, the last 30 the busiest | the same |

   Then the next 3 weeks, planned. **Today** always has finished, running and coming sessions, at whatever hour of the opening day the seed runs.
3. **It looks real.** Busy and quiet days, some teachers and subjects clearly ahead, and growth from month to month. About 80% present, 10% late, 10% absent, but not the same for every student: some never miss, some are slipping away. Set both branches' data window to the longest allowed, so that long ranges have something to show.
4. **Everything has examples,** at Maadi unless it cannot be there:
   - **Money:** every payment method, one of the branch's own, voids, refunds, discounts of each kind and bearer, corrected methods, a session whose cut was changed, expenses in every category in each month, teachers paid in one method and in several, and sessions not settled yet.
   - **Workbooks and codes:** in stock, low, sold out, owed to a teacher, paid ahead, sold at check-in and to a walk-in.
   - **Sessions:** regular, one-time, revision, exam, cancelled, moved, closed by the end of the day, in two rooms, with no room, a nearly full day, a holiday ahead and special hours.
   - **Requests:** each kind that Approvals can hold, waiting, and some already answered. A branch's change waiting for the teacher, and catalog requests.
   - **Learning:** exams and homework open, closed, with results shown and hidden, and essays waiting for a mark. Notebook homework given, done, partly, not done and not checked (ADD1).
   - **People:** ratings for every teacher, families, guardian consent given and missing, a student with a new number, someone waiting for "Is this you?", inactive and blocked students.
   - **Follow up (ADD3):** students for each reason, some contacted, with a history. **Notices** for every role, the parent's included (ADD2). A month that makes a good **report** (ADD4).
   - **KayEdu's own admin:** several months of subscription payments with receipts, a proof waiting, a trial, a yearly premium, one that ends soon and one that ended.
   Go through the BUGS log and this batch. Any feature that is missing from this list gets an example too.
5. **Accounts that show the most,** on the seed's usual domain and passwords, all in English:

| Account | Who |
|---|---|
| `owner.demo@` | Owner of both branches |
| `manager.demo@`, `receptionist.demo@`, `accountant.demo@` | Maadi |
| `teacher.demo@` | Premium (yearly), the busiest teacher, at both branches, with a full private workspace and two assistants |
| `teacher.free@` | A teacher without premium, at Maadi |
| `assistant.demo@` | Co-teacher of `teacher.demo` |
| `student.demo@` | Four classes, results, homework, purchases |
| `parent.demo@` | Three children: one doing well, one often absent, one at both branches |

   `student.demo` has nothing left to rate and no year-end question, so no window blocks the first look.
6. **The rules hold.** Money comes from `lib/money.ts` with its snapshots, methods, parts and audit rows. Only past sessions may be written in bulk, and `seed:verify` proves that every total equals its rows. Everyone is invented, with a name in both languages. Phones are made so that no real person is likely to have them, because the Contact button opens WhatsApp for real: say in the log how, and never open or call one.
7. **Time.** Count the questions the seed asks the database and estimate the time from Cairo to Frankfurt. The whole seed should stay under 2 hours. If not, write more of the past in bulk first, then shorten the oldest history. It can be stopped and started again, as today.
8. **Proof that nothing is empty.** `seed:verify` gets a section for this center. For each demo account, it runs the reads behind every page in its menu, for **today, this week, this month and last month**, and fails on an empty list or a 0 that is not on a short, explained list.

## LOOK AT IT
For this prompt only: seed a **throwaway local Postgres** twice (the second time must change nothing), and open the built app on it in a headless browser. Local accounts have no Supabase login, so use the way earlier prompts used to sign in locally. If that is not possible, say so and rely on decision 8. Look at every page of the demo accounts at 1366, and the main ones at 375 and in Arabic. A page that looks empty, repeated or false gets better data.

## DOCS
`docs/dev-accounts.md` starts with **"Demo tour"**: which account to open for which feature, page by page, with what to look at and real examples by name (which teacher, class, student and day). One table for a 10-minute demo to a center's owner, and one for testing everything. The account table and `docs/staging.md` are brought up to date.

**OLD -> NEW allowed:** counts of the whole platform (admin totals, lists on Explore and Discover, the number of seeded accounts) and the order of such lists, because there is one more center. Nothing about money, permissions, isolation, reveal rules or audit. List each one in the log.
**MIGRATION:** none.
**NEVER:** seed, wipe or write to staging or dev in this prompt.
**GATES (local):** the seed twice, `seed:verify`, `check:analytics`, `check:settlements`, `check:payments`, `check:isolation`, `check:schedule`, `check:follow-up`, `check:homework`, `check:report`, `check:permissions`, `check:admin`, `check:public`.
**COMMIT:** `feat(seed): a full demo center with every feature`

---

# FINAL: one full check of everything since GO-FINAL

- **MODEL:** Opus · **EFFORT:** high · **ID:** FINAL
- It replaces BUG-FINAL. It covers BUG1 to BUG10, SUB, SUB2, FULL and this batch, with SEED's new data. **Nobody changes code while it runs.** Leave the PC on.

## BEFORE YOU START THIS PROMPT (the founder)
1. The prompt before it is committed, and no app or other Claude Code chat is running.
2. **You wipe staging yourself**, by `docs/staging.md` §7, up to and including `db:wipe-dev`. It asks you to type the staging ref. Do not seed.
3. Use a cable, not Wi-Fi. Turn off sleep. Start at about 8 or 9 in the morning.

## READ FIRST
`docs/staging.md` (all of §6 and §7), GO-FINAL in `docs/GO-batch.md`, its report in `docs/batch-GO-log.md`, `docs/batch-BUGS-log.md`.

## PERMISSION
You may seed STAGING once. Before it, print the target and check that it is the ref in `.env.staging` and not the one in `.env`. If it does not match, or staging is not empty, stop. **Dev is never wiped, seeded or tested.**

## STEPS
1. Clean tree. `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:messages`, `check:design`, `check:rtl`.
2. **Every migration in the repository is on staging.** Prove it with the list, then `check:rls`, then a read-only comparison of staging and of dev with the schema.
3. Seed, then `seed:verify`, with SEED's section: nothing empty for the demo accounts. Log how long the seed took.
4. `check:all`, alone. It must not cross midnight in Cairo. If it would, do step 5's read-only tests first and run it in the morning.
5. e2e against a production build, one spec file at a time, the way `docs/staging.md` "Running it from Cairo (GO-FINAL)" says, with every spec written since GO-FINAL. Tests that write run before 22:30 Cairo; the read-only ones may run at night.
6. For each failure decide: **app bug** (fix it), **old test** (fix it, and list OLD -> NEW if it is protected), or **connection** (run it again). Never loosen a test to make it pass.
7. After the last fix, run again every gate and spec it touches, then one clean e2e run. A run in parts on the same build counts, as in GO-FINAL: say so.
8. `e2e:clean-users`, `e2e:clean-assessments`, stop your servers.

**If you are interrupted:** after each gate and each spec file, write its result in the log. A new session that is told "continue FINAL" reads it and goes on from there. It does not seed again.

## REPORT, at the top of `docs/batch-BUGS-log.md`
- Real numbers: passed, failed, skipped and why, not run.
- One table: the 44 notes, BUG1B, BUG10, SUB, SUB2, FULL, FIX1, ADD1 to ADD4 and SEED: done, partly or not done.
- Bugs found and fixed. Everything that needs approval.
- The **20 most useful manual checks**, the money ones first.
- `docs/16-go-live.md` brought up to date: what is still missing before a real center, in order, and who does it.
- **Which accounts to open**: the "Demo tour" of `docs/dev-accounts.md`, checked against what was really seeded.
- A plain answer: ready for a demo? Ready for a real center?

**COMMIT:** `test: full check on staging, fixes`

## AFTER FINAL (the founder)
FINAL fills **staging**. The Vercel site reads **dev**, so the demo center is not there yet.
1. Merge to `main` and wait for Vercel.
2. Tell the team: everything they typed on dev will be erased.
3. Wipe and seed dev yourself, by "Running it" at the end of `docs/dev-accounts.md`, with `KAYEDU_ENV` unset. Then `npm run seed:verify`.
4. Test on Vercel with the Demo tour, within four days, because some examples depend on the date.
5. **Clean the docs.** Put the final docs in the Claude Project first. The reviewer decides which finished prompts and logs go, and gives one command. A last small prompt then checks that no script reads a deleted file and turns links to them into plain text.
