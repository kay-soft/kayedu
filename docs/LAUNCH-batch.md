# LAUNCH batch: a clean project, and the founder's list after FINAL (2 Jan 2027)

One new session each, in this order: **GUIDE-A -> TIDY -> UP1 -> UP2 -> UP3 -> UP4 -> UP5 -> UP6 -> UP7 -> CHECK -> GUIDE-B** (both GUIDE prompts are in `design-review/guide/GUIDE-batch.md`). Commit on `dev` after each one, except GUIDE, which commits nothing.

| Prompt | What it gives | Effort |
|---|---|---|
| GUIDE-A | A draft guide of today's app, for Kamal | high |
| TIDY | Old prompts, logs and unused files are gone | high |
| UP1 | "Saved" is seen where you are, and six small changes | high |
| UP2 | The class list at the desk, leaving and deleting, the contact window, Discover, Find a free time | high |
| UP3 | A teacher's own students, and a full student page for the teacher | xhigh |
| UP4 | Follow up: rules for each class, by the center or by the teacher, and in workspaces | xhigh |
| UP5 | KayEdu's admin: every workspace, opened in support mode | high |
| UP6 | Opening hours up to 24 hours, and sessions after midnight | xhigh |
| UP7 | What the founder finds while he tests. Skipped when its list is empty | high |
| CHECK | One check of this batch, shorter than FINAL | high |

Good moments to merge to `main` and test on Vercel: after UP2, after UP4, after UP6 or UP7. Not needed after each one.

## Rules for every prompt

These are complete. No older batch file is needed.

**How to work**
- Unattended. Decide, write the decision down (`D-<ID>-<k>`), carry on. Stop only for the reasons under "Stop".
- **START:** the prompt before it is committed and the tree is clean. If not, stop and say so.
- READ FIRST, every time: `CLAUDE.md`, the top of `docs/batch-LAUNCH-log.md`, and the parts of `docs/00`, `01`, `02` and `04` that your items touch. `docs/00` is about 1 MB: search it, do not read it whole. **The code wins over this file about how things work today.**
- If something asked for exists already, log the file and line, make it easy to find if the founder could not find it, and build only what is missing.
- Fix it everywhere: when an item names one screen, look for the same thing on the others and change the shared component.
- Stage with `git add -A` and print the COMMIT message. Never commit or push.

**Never**
- Never reset, wipe, drop or seed a database. Never run `prisma migrate dev`, `migrate reset`, `db push`, `npm run db:migrate`, `db:wipe-dev`, `db:seed`. CHECK alone may seed staging, once.
- Never weaken sign-in, bans, the session cut-off, email confirmation, RLS, rate limits, the filter by `centerId`, or the refusal of money in support mode.
- Never change a recorded payment's amounts. Money is integer piastres and every cut goes through `lib/money.ts`.
- No service worker, no scheduled job, no polling. Nothing is sent outside the app by itself.
- Never put a name, contact or free text in an audit row. Never log a code, key, phone, email or signed URL.

**Protected assertions** (money, permissions, isolation, reveal rules, audit) change only by the OLD -> NEW lines of your prompt. Propose anything else under "Needs your approval" in the log, and carry on. Adding one is always allowed.

**Migrations.** Additive. The name sorts after the newest folder (`20270115090000_add8_fast_attendance` or later). Edit the schema; read-only `prisma migrate diff --from-url <staging DIRECT_URL> --to-schema-datamodel prisma/schema.prisma --script`; write the SQL by hand (new tables get RLS, new trigger functions get REVOKE, every generated `DROP INDEX` of a hand-written index is deleted: `CLAUDE.md` rule 7); `npm run db:deploy:staging`; then `npx prisma migrate deploy` with `KAYEDU_ENV` unset; then `npx prisma generate`. **Print the target before each of the two.** The site on Vercel still runs the older code on dev: the migration must not break it. A new enum value goes in a migration of its own.

**Checks.** `tsc`, `eslint`, `prisma validate`, `npm run build` once at the end, `check:messages`, `check:design`, `check:rtl`, and the gates your prompt names, **on a throwaway local Postgres**. No `check:all`, no e2e, no browser. When a gate fails, fix it and run that gate again, not all of them. Update the e2e specs your change makes stale and list them as "written, not run". After a migration: `check:rls` and the read-only comparison, on staging and on dev.

**Always**
- English and Arabic, light and dark, 375 and 1366. Run `npm run messages:write` when a page gains texts.
- A new kind of record or column that a branch types is considered for the Owner's export. A change in what is kept or who sees it changes the Privacy page in both languages and `docs/13`.
- A new page, print or action gets its example in `scripts/lib/add7-everywhere.ts`. A new gate goes into `.github/workflows/ci.yml` and its fixtures into `scripts/lib/gate-fixtures.ts`.
- **Seed:** add examples of what you built to the demo center (Bright Path), its accounts, `seed:verify` and "Demo tour". Do not run it.
- Docs in step: `00` to `05`, `CLAUDE.md` where a rule changes. Keep `CLAUDE.md` short: one or two lines for a rule, the rest in `00`.
- **Log:** `docs/batch-LAUNCH-log.md`, one section for each prompt: a table of its items (done, partly, not done, and what to look at), decisions, migration, checks run with numbers, tests written and not run, assertions changed, manual checks. Under 150 lines.

**Stop:** a migration fails or would break existing rows; staging cannot be reached for a migration; the work would break a "Never".

---

# TIDY: a clean project

- **MODEL:** Opus · **EFFORT:** high · **ID:** TIDY

## GOAL
The founder: "I feel like it's a mess." Whoever opens the folder sees only what is used. Nothing that works changes.

## A. Documents
1. Create `docs/batch-LAUNCH-log.md`. Put in it: "## FINAL" (the whole report from the top of `docs/batch-BUGS-log.md`), then an empty Summary table for this batch.
2. **Before deleting, save what is still open.** Read the files of step 3 for open approvals, "later" and "not done". Whatever is still true and is in no kept document goes into `docs/05`, or `docs/07` when it is about security. That includes number 5 of "Needs your approval" in `batch-BUGS-log.md` (old invitation and share-code functions, about a month after release).
3. **Delete:** `batch-Y-log`, `batch-Z-log`, `batch-AA-log`, `batch-AA-rules`, `batch-OF-log`, `batch-UI-log`, `batch-GO-log`, `batch-BUGS-log`, `GO-batch`, `BUGS-batch`, `FINISH-batch`, `UI1-overnight`, `UI2-log`, `UI2-approvals`, `LOGO1-morning`, `08-system-audit`, `09-design-review`, `10-offline-discovery`, `12-ui1-security-and-function-check`, and any older finished prompt or log in `docs/` not named here.
4. **Keep:** `CLAUDE.md`, `docs/00` to `07`, `11`, `13` to `16`, `dev-accounts`, `staging`, `deploy-vercel`, `LAUNCH-batch`, `batch-LAUNCH-log`.
5. Look first for scripts, gates and CI that **read** a file you delete, and move what they need. Then turn links to deleted files into plain words, in the docs, in code comments and in `CLAUDE.md`. Do not rewrite old decisions.
6. **Correct `docs/14`, §2 step 6, and `docs/16` step 10.** An account that Meta has not verified cannot make the authentication template, which is the only kind KayEdu sends. So: the domain and the website with the company's facts, then the verification, then the template. Until then phone codes stay off and the site works by email. Write that this comes from WhatsApp providers' help pages (Vonage, 360dialog), read on 31 Dec 2026, and that Meta's own page does not say it.

## B. Files
1. **Tracked files that nothing uses.** A file goes only when you can show all of this: no import, no `package.json` script, no CI step, no other script, no config, no Next.js special name, no document that tells somebody to run it. Also one-time scripts whose work is finished, old pictures and empty folders. You may run a tool such as `knip` through `npx` to find candidates, without adding it to the project. It only points; you check each one.
2. Unused packages in `package.json`, with the same proof. No upgrades.
3. **Ignored folders, which git cannot bring back:** empty only `tmp/`, `test-results/`, `playwright-report/` and `design-review/`, **except `design-review/guide/`**.
4. **Never touch:** `.env*`, `.git`, `prisma/migrations`, `brand-source/`, `public/brand/`, the seed, the gates, the e2e specs, `node_modules`, and the deprecated columns and functions that `docs/05` keeps on purpose.
5. Anything untracked that is not ignored: list it, do not delete it.

## CHECKS
`tsc`, `eslint`, `prisma validate`, `npm run build`, `check:messages`, `check:design`, `check:rtl`, every gate that reads files only, and the local gates whose scripts you touched.
**LOG:** what was deleted with its size, what was nearly deleted and why not, and the size of `docs/` before and after. If in doubt about a file, keep it and list it.
**COMMIT:** `chore: remove finished prompts, old logs and unused files`

---

# UP1: saved, seen, and small changes

- **MODEL:** Opus · **EFFORT:** high · **ID:** UP1

## DECISIONS
1. **"Saved" is seen where the person is.** Pressing Save at the bottom of a long window shows "Changes saved" at its top, out of sight. New rule for **every** button that saves, adds, removes, sends or answers, on every page and in every window, for every role:
   - **Success:** the notification (`components/ui/toast.tsx`), always visible, above an open window, above the phone's bottom bar and its keyboard. Not only a line at the top. A window that turns into its result (a code, a receipt) is the exception.
   - **Error about the whole form:** the same notification in red, **and** the line in the form. The line is beside the button that was pressed, not only at the top.
   - **Errors in fields:** the view moves to the first one and it gets the focus.
   - While it saves, the button says so and cannot be pressed twice.
   - One answer, once: never two notifications for one press. A screen reader hears it once.
   - **Backlog 100 is part of this:** the message must survive when its row, window or page goes away. Go through its list, and try each in a test.
   - Write the rule in `docs/04` §14.2. A static test in `check:design` fails on a form or button with a Server Action that reports nothing. Log how many places there were and how many you changed.
2. **"Allow teacher assistants" goes away** from KayEdu's admin page of a branch. It is always on. Nothing reads the column any more: mark it DEPRECATED, and a branch that had it off becomes on. Premium and the teacher's own toggles decide, as now.
3. **Guardian consent is deleted** (the founder, 2 Jan 2027). Not hidden: the code goes. The card on a student's page, the filter on Students, the printed form, the request and its button in the parent's portal, the writer, the texts, the seed's examples and the tests of it.
   - **The question "Are you under 15?" at sign-up goes too,** because its only purpose was this consent. The one rule that read it (a student account marked under 15 cannot become a parent) goes with it; the rest of that rule stays.
   - The parent's portal writes nothing again, and `check:parent` says so.
   - The database columns are marked DEPRECATED and nothing reads them. They are not dropped now: the site on Vercel still reads them until the next merge. Add them to the list in `docs/05` of columns to drop later. The sentence for old audit rows stays, so that they can still be read.
   - **The legal texts:** nothing says that KayEdu asks for, records or checks a consent. One sentence stays in the Terms: the center, or the teacher with a private workspace, is responsible for having the family's agreement. In `docs/13`, the lawyer's question about children under 15 stays open, with a note: KayEdu has no tool for it now; the old one is in git, before this commit. The same note in `docs/16`, step 12.
4. **The payment method starts on the first one in the branch's list, every time.** Not the last one used. Everywhere money is recorded: the desk, a session, a workbook sale, pay a teacher, refund, expense. It may stay chosen only inside one open Fast attendance window. The first is the order of Settings → Payment methods; if staff cannot change that order, add Move up and Move down.
5. **The full-screen button** is for the center's staff and teachers only. Not for assistants, students, parents, guests or KayEdu's admin.
6. **The student's schedule** shows what is coming, and the past **7 days** only. Under it, **Earlier sessions** opens the rest, a month at a time. The same on the parent's page. The address of an old session still opens.
7. **Account tabs:** for a person who does not have it yet, **Join as an assistant** and **Join as premium**. Once they have it, the names of today. Old links to the tabs still open them.
8. **From FINAL, approved by the founder:** the Privacy sentence in `phone-match-check`, the reading of `recordCheckIn` in `workbooks-check`, the time limits, and 6 minutes for the Owner's menu test. Accountants stay without "Money by payment method".

**MIGRATION:** `up1_small_changes`, for item 2, and item 4 if there is no order yet. It drops nothing.
**OLD -> NEW allowed:** "a branch can switch assistants off" -> "always on". "A guardian's consent is recorded, and the parent's portal has that one write" and "a student is asked if they are under 15" -> item 3: both are gone. "Success at the top of the form is enough" -> item 1.
**GATES (local):** `check:assistants`, `check:parent`, `check:people`, `check:account`, `check:student-portal`, `check:payment-methods`, `check:payments`, `check:fast-attendance`, `check:admin`, `check:permissions`, `check:phone-match`, `check:public`, `check:audit-retention`, `check:export`.
**COMMIT:** `feat(app): every save is seen, and small changes from the founder's list`

---

# UP2: the desk, leaving and deleting, the contact window, Discover, free times

- **MODEL:** Opus · **EFFORT:** high · **ID:** UP2

## DECISIONS
1. **The class list at the desk.** When a session is chosen (Start attending), the desk shows its people under the search, as the session's page does: enrolled and booked, not arrived first, by name, with a count ("18 of 24 arrived"). A field filters the list as you type. One press on a row opens **the same confirm window** a scan opens (price, method, warnings, required homework), so money and attendance have one way only. Arrived people move to the end with Present or Late, and can be opened. The scan field keeps the focus, and after each check-in gets it back. Fast: a class of 100 asks the database a fixed, small number of questions. On a phone it is a list, not a table. A private student shows the badge and no number.
2. **Deactivating a student takes them out of everything at this branch.** In one transaction: every active enrolment ends, upcoming bookings are cancelled (the seat is free), waiting requests are declined with no 7-day wait. Attendance, payments, exams and the record stay. Check first what happens today, for one student and for many: log it, then make both the same function.
   - **The confirmation says it before:** "Sara will be taken out of 3 classes and 2 upcoming sessions", with their names, and that other branches are not touched. The teachers of those classes get one notice each.
   - Activating again does not put them back in the classes. The confirmation says so.
3. **Deleting says what will really happen, before the button is pressed.**
   - No history: "Sara will be deleted for good."
   - With history: "Sara can't be deleted, because she has 12 attendances and 9 payments here. She will be deactivated instead", with the same list as in item 2, and the button says **Deactivate**.
   - Already deactivated and with history: no Delete button. In its place the reason, with the counts.
   - The same for a **teacher**: say what holds him (classes, sessions, settlements, workbooks), offer Deactivate with today's rules, and when he is already deactivated say why he cannot be deleted.
   - For many at once, the one confirmation has the numbers of each kind.
4. **The contact window on Follow up.**
   - The result now called Stopped reads **Will not come**. The stored value does not change.
   - After **Will not come, No answer or Other** is saved, the same window shows the student's classes at this branch, each with a tick and **Select all**, and one button, **Remove from 2 classes**. **Close** leaves everything as it is. Nothing is ticked in advance, and saving the contact never depends on it. Only for who may manage classes; others do not see this step. "Remove from class" is how this app ends an enrolment: one action, not two.
   - **It comes back, with a memory.** Keep the rule of today: a contacted student leaves the list and returns when something new happens, such as the next absence. The row then says what was tried: "3 Jan, Mona: No answer. 'Phone is off.' Absent 1 more time since." When it happened before: "No answer 2 times". The last 3 open in place.
5. **Discover** (signed in), and the same on the public Explore.
   - A branch's name opens that branch's page, everywhere it is written: on a class, a revision, a teacher.
   - **Inside a branch:** the filters of the main page (teacher, subject, grade, education system) and the search, over this branch's classes, sessions and teachers, kept in the address. For a signed-in student they start as on Discover and can be cleared. Only values that exist there are offered.
   - **A teacher's page:** make it a page people like: photo, name, rating, what they teach, a short text, then open classes and upcoming revisions as cards with the branch, days, price and seats. Filters by branch, grade, education system and subject, from what this teacher really has. Today's rules on what is listed and hidden stay.
6. **Find a free time, on the center's Schedule,** is a small panel today, and its text can hardly be read. Make it a window of its own, opened by a clear button **Find a free time** at the top of the page.
   - **Big:** wide on a computer, the whole screen on a phone. The questions (how long, how many students, which teacher) stay in sight at the top, or at the side on a wide screen. The results scroll under them.
   - **The days are clearly apart:** each day is a card with a border and its own title ("Sunday, 4 January"), the opening hours, and how many free times it has. A day with nothing says so in one line. Buttons at the top jump to a day.
   - **Inside a day,** one row for each free time, in order: from and to, how long it is, the room or the joined rooms, the seats. Large enough to read from a step away. Filters for morning, afternoon and evening, and for the room.
   - Pressing a time opens New session filled in, as today, and closing that comes back to the results as they were. **Copy free times** is for one day or for all.
   - The rule of what is free does not change (`lib/schedule-week.ts`), and the page asks the server nothing more.

**MIGRATION:** none expected.
**OLD -> NEW allowed:** "a deactivated student keeps their enrolments", if that is today's rule -> item 2. "Stopped removes nobody and only links to the classes" -> item 4. "The single Delete refuses" -> "says it first and offers Deactivate".
**GATES (local):** `check:reception`, `check:people`, `check:private-students`, `check:enrollment`, `check:follow-up`, `check:required`, `check:payments`, `check:student-portal`, `check:public`, `check:teacher-portal`, `check:notifications`, `check:filters`, `check:isolation`, `check:permissions`, `check:schedule`.
**CASES TO ADD:** two people at the desk press the same row; a student deactivated while the desk checks them in; deactivated at one branch and active at another; delete pressed when a payment arrives in between; removing from two classes when one has just ended; a contact without the right to manage classes; a filter on Discover never shows an unlisted branch.
**COMMIT:** `feat: class list at the desk, clear leaving and deleting, better Discover`

---

# UP3: a teacher's students

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** UP3

## READ FIRST
D-ADD6, D-ADD7, D-BUG5, D-ADD3-6, D-W41 in `docs/00`; `lib/db/private-*.ts`, `lib/db/record-part.ts`, `lib/db/teacher-students.ts`, `lib/db/private-contact-card.ts`; `/teacher/students`, `/teacher/students/private`, `/teacher/students/bring`, `/teacher/centers`.

**The rule above all others here:** a teacher is never told, and can never work out, that the center has a number of its own for a student he brought (D-ADD7-17). Every item below is checked against it.

## DECISIONS
1. **A teacher who brings his own students does not look into the center's.** At a branch where this right is on or on hold, **Add a student** has no Find by code, phone or name of the branch's students, on the page and by a direct call. He can: choose from his own students, add a new one, use Excel or a link. What he adds there is always private, so the switch goes away. If the number is on a record of this branch, the record is joined quietly and he reads "Added", as today. On hold he can add nobody, and the window says why. Teachers without this right keep BUG5's way.
2. **One session only.** On a session of his class, and on his one-time session at the branch, adding a private student asks **This session only** or **Enrol in the class** (a one-time session: this session only). For one student and for many ticked at once. It makes a confirmed booking by the normal writer: seats, blocks and clashes as today, and the desk checks them in and takes the money.
3. **My private students is his own list, not only what he brought to a branch.**
   - **Add a student** there, with no branch and no class: names, phone, grade, system, parent. It is his contact only and no branch learns of it. Also from Excel. Needs premium, like editing.
   - His copy keeps the **grade and the education system**. For the ones already there, take them once from the record they are on.
   - Filters: branch or workspace, **Not at a center yet**, grade, education system, and search. In the address.
4. **Add many from my list** says what the list is: "Your own students: from your list, your private classes, and those you brought to another center." The same filters as in item 3, sorted by name, each row with where the student is from, grade and system, and **Select all** of what the filter shows. Those already in this class are marked and cannot be ticked. **Add a new student** is on this page too, and the new one appears ticked. A different grade or system is asked about once, for all.
5. **My students** is everybody he teaches: his own and the centers'. A filter: **All, My own, From a center, My private classes**, beside today's filters. "My own" means that he keeps a contact of his own for that student, and **nothing else**: it must not change when the student becomes the center's.
6. **Asking for the right.** It exists since ADD6, on the teacher's **Branches** page, for a premium teacher, and it waits in its own tab in Approvals. The founder tested and did not find it: find out why (a missing button, its place, or only shown in some state) and fix that. Then:
   - On each branch's card it is a third button, beside **Request a class** and **Request a session**: **Bring my own students**. The card shows where it stands: not asked, waiting, allowed, on hold, declined. Without premium it is visible and says what it needs.
   - In both request windows, one line with the state and the same button. For a class, a tick "I also want to bring my own students" sends both requests, each answered on its own.
   - He can ask before, with or after a class.
7. **A student's page, for the teacher.** From My students and My private students, for every student he teaches, also those the center added:
   - **Who:** name, code, grade, education system, phone, second phone, the parent's name and phones, and **Contact** (ADD3's window, in the teacher's name).
   - **With me:** the classes she takes with him (Remove from class, as today), coming and past sessions with him, her attendance, notebook homework, exams and homework of his. At a branch and in his workspaces, each with its place.
   - **Never:** another teacher's classes or sessions, not even a count; money; the branch's notes or follow-up; the card; her other branches.
   - **Which number he sees.** If he keeps a contact of his own, or ever did, for this student at this branch: **only his own copy**, and "No number" after he deletes it. Otherwise the number on the branch's record. For a private student of another teacher: "No number", with no reason.
   - **No switch and no permission** (the founder, 2 Jan 2027): a teacher always sees the contacts of his own students. The Owner cannot turn it off. It belongs to being the student's teacher, like the roster does.
   - For every student on his My students page at this branch, for as long as he teaches there. Nothing after he leaves the branch.
   - **Lists, rosters, prints and Excel carry no number of the branch.** One student's page at a time, with a limit for an hour. Opening the numbers is audited with ids only.
   - His assistant sees the same page with `students.phones`, never wider than he does.
   - The Privacy page and `docs/13` say that a student's teachers see the student's and the parent's contacts.

**MIGRATION:** `up3_teacher_students`: grade and system on the teacher's copy, a copy without a branch if it is not possible today.
**OLD -> NEW allowed:** "a teacher at a branch sees no phone but those he typed" and "a teacher at a branch has no Contact button for the center's students" -> item 7. "A teacher with the right has the switch Private student" -> item 1. "A private student is brought to a class, never to a single session or only to a list" -> items 2 and 3.
**GATES (local):** `check:private-students` (the long one, once at the end and after any fix it needs), `check:teacher-portal`, `check:assistants`, `check:workspaces`, `check:permissions`, `check:isolation`, `check:security`, `check:people`, `check:approvals`, `check:phone-match`, `check:follow-up`, `check:visibility`, `check:enrollment`, `check:notifications`, `check:audit-retention`.
**CASES TO ADD:** everything the teacher receives for a student he brought is the same, word for word, before and after the center types a number, after he deletes his copy, and after the right is switched off; find by code with a direct call for a teacher with the right, on hold, and without it; two teachers with the same student; a student who left his class yesterday; a teacher who left the branch while the page is open; another teacher's student by a direct address; "This session only" when the class is full; 500 ticked at once, pressed twice; a contact with no branch is read by nobody else, KayEdu's support mode at a branch included.
**COMMIT:** `feat(teacher): my own students, one session only, and a full student page`

---

# UP4: follow up, for each class

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** UP4

## READ FIRST
D-ADD3, D-ADD5, D-ADD1-5, D-W17, D-W37, D-W41, UP2 and UP3 in the log; `lib/follow-up.ts`, `lib/db/follow-up.ts`, `lib/db/student-contact.ts`, `lib/assistant-catalog.ts`. Backlog 94.

## DECISIONS
1. **Every class has a Follow up part,** in New class, Edit class and the teacher's request for a class. One-time sessions have none.
   - **Who follows up:** **The center** (the default), **The teacher**, or **Nobody**.
   - **When to show a student,** a number for each. Empty or 0 means never:

   | Reason | Starts at |
   |---|---|
   | Absent in a row | 2 |
   | Not seen for this many days | 21 |
   | Notebook homework not done, in a row | 2 |
   | Online homework not done, in a row | 0 |
   | Online exams missed, in a row | 0 |

   - Every class of today gets these numbers and "The center", so nothing changes until somebody changes it. Limits in `lib/limits.ts`. One line says it in words: "Shown after 3 absences in a row, or 2 missed exams."
2. **Who sets it.** At a branch, whoever manages the class chooses who follows up. When it is the teacher, he sets the numbers. In his request he proposes both, and the branch can change them like any other part of a request. In a workspace the teacher sets everything, and the choice is The teacher or Nobody.
3. **One rule, two lists.** `lib/follow-up.ts` stays the only rule and now reads the class's numbers. A student is on the center's list for the classes the center follows, and on the teacher's list for the classes he follows. "Not seen" counts only the classes of that list. Online ones count after they close, as Results counts them. Nobody who joined later, and nobody without an account for online work.
   - The center learns only how many online ones were not done. Never a title, a score or an answer.
   - The center's page says once: "4 classes are followed up by their teachers", with their names.
4. **The teacher's Follow up page,** a tab in his own menu, also for a teacher with workspaces only. All his lists together: his classes at every branch that he follows, and his workspaces. Filters: branch or workspace, class, reason, in the address. Each row: name, place, class, reasons, last time seen, and what was tried before, as in UP2. Inside a workspace, the same page shows that workspace only. His Dashboard has one line with the count. The tab is there when he follows at least one class or has a workspace; the empty page explains how to switch it on.
   - **In a workspace it is premium**, like the rest of it: when premium ends it can be read, and nothing can be written. At a branch the teacher's list is free.
5. **Contact and its result work as on the center's page,** with UP3's rule for which number he sees, and the step that offers to remove the student from **his own** classes. Where there is no number, the row says so and he can still write the result.
   - **Two notebooks that never mix.** The center's notes are the center's, the teacher's are his: neither sees the other's, nor that they exist. Teacher's notes stay out of the branch's export and trail. When a class moves from one side to the other, notes stay with who wrote them.
6. **His assistant** gets a new permission, **Follow up with students**: the page, the numbers with `students.phones`, and writing a result in his name. Off for every assistant of today; say in the log how a "Full" assistant reads after this. Audited with both people.
7. The parent's own notices (ADD2) do not change, whoever follows up.
8. Fixed, small number of questions to the database for each page, whatever the number of classes. Log them, for a teacher with 3 branches, 4 workspaces and 600 students.

**MIGRATION:** `up4_follow_up_rules`, additive, RLS on.
**OLD -> NEW allowed:** the numbers of D-ADD3-1 are fixed -> each class has its own, with the same start. "Only the center follows up, and a teacher has no Follow up" -> decisions 1 to 5. "No Follow up in a workspace" (D-ADD3-7) -> decision 4. "Branch staff read nothing about an exam" -> also a count of missed ones. The teacher's menu, the assistant's list and the permission lists gain it.
**GATES (local):** `check:follow-up`, `check:workspaces`, `check:assistants`, `check:teacher-portal`, `check:class-creation`, `check:approvals`, `check:permissions`, `check:isolation`, `check:security`, `check:private-students`, `check:homework`, `check:assessments`, `check:export`, `check:audit-retention`, `check:visibility`.
**CASES TO ADD:** each reason at its number and one below; 0 and empty; a student in two classes, one followed by each side; the class changes side in the middle; a cancelled session, a holiday and a paused class count nowhere; an exam closes while the page is open; the center opens the teacher's list by a direct address, and the other way round; an assistant without the permission; premium ended; the numbers of today give exactly today's list.
**COMMIT:** `feat(follow-up): rules for each class, by the center or the teacher, and in workspaces`

---

# UP5: every workspace, for KayEdu's admin

- **MODEL:** Opus · **EFFORT:** high · **ID:** UP5

## READ FIRST
"Support mode" and "A teacher's workspaces, read-only" in `docs/00` (Y20, AA10), D-BUG4-13, `CLAUDE.md` rules 7 and 13, `lib/db/center-kind.ts`, the trigger `AuditLog_support_mode`.

## DECISIONS
1. **A tab Workspaces** in KayEdu's admin menu, after Teachers. Every teacher's workspace: name and colour, teacher, premium now or ended, active or archived, classes, students, last session. Newest activity first, 50 on a page. Filters in the address: **teacher** (search by name or email; premium teachers first), premium, archived. Choosing a teacher shows all of theirs with the totals on top. Workspaces stay out of every other list, page and count of centers (rule 13).
2. **Open as support,** like a branch: a reason, 60 minutes, one open visit for each admin, the red banner with Exit. The admin then uses **the teacher's own workspace pages**, for this workspace only: classes, sessions, students, workbooks, follow up, settings. The short read-only view stays as the page before it.
3. **What support cannot do there,** in the code and in the database:
   - Money is read-only, exactly as at a branch.
   - Nothing outside this one workspace: not the teacher's other workspaces, branches, private contact list, assistants, account or earnings page.
   - Nothing is sent or said in the teacher's name: no Contact, no marking of an exam, no publishing.
   - An archived workspace, and one whose premium ended, stay as locked as for the teacher.
4. Every write is marked as KayEdu's in the audit, with the visit. The teacher is not told, and nothing of his shows it, as at a branch (the founder's rule).
5. **How the app speaks about support** (the founder, 2 Jan 2027). Short and friendly, and the same everywhere.
   - **One sentence**, on the Privacy page and in the Terms where they speak of support, for centers and for teachers alike: **"Support from KayEdu is available. To help you or to fix a problem, our support team can open a center or a private workspace."** In Arabic, the same meaning in natural words.
   - Everything longer goes: what support may touch, that it only reads, money, reasons, minutes, who is told. Also from the app's own windows, such as the lines about KayEdu's admins where a teacher asks to bring his students, types a contact or opens a workspace.
   - **No text may say or suggest the opposite:** that only the teacher or only the center can see something, or that KayEdu comes in only when asked. Look for such sentences and correct them.
   - The full facts stay in `docs/13`, for the lawyer, with one question: is this sentence enough?

**MIGRATION:** only if the trigger or a CHECK must know a workspace visit.
**OLD -> NEW allowed:** "KayEdu reads a workspace and writes nothing" (D-AA10-10 to -13) -> decisions 2 and 3. The words about support on the Privacy page, in the Terms and in ADD7's honest lines (D-ADD7-24, its part about KayEdu's admins only) -> decision 5. The admin's menu gains one.
**GATES (local):** `check:admin`, `check:workspaces`, `check:security`, `check:isolation`, `check:permissions`, `check:audit-retention`, `check:private-students`, `check:public`, `check:assessments`.
**CASES TO ADD:** every money action of a workspace refused in support, by page, by direct call and by the database; a second workspace by address during a visit; the visit ends in the middle of a save; a normal account opens the tab; the teacher works at the same moment; nothing of the visit on the teacher's pages or notices.
**COMMIT:** `feat(admin): every teacher's workspace, with support mode`

---

# UP6: after midnight

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** UP6

## GOAL
A center opens at 10 AM and closes at 2 AM. Today nothing can be set after 11:59 PM, and no session can pass midnight. Some centers never close. In Ramadan and before exams this is normal work.

## FIRST, THE LIST
Find every place that compares a start with an end, asks "which day is it", builds a day's range, or closes a day. Write the list in the log before changing anything: sessions, class weeks, clashes, busy rooms and free times (BUG2, BUG10), the Schedule page and its print, opening hours, holidays, pauses, the desk's "today", Present or Late, the end-of-day close, overtime and changed hours, requests, exams tied to a session, required homework, follow up, ratings, calendars, settlements by day, analytics, workspaces, the seed. Then **one file** answers these questions and everything else asks it. A static test fails on a second answer.

## DECISIONS
1. **Opening hours, up to a whole day.** The closing time can be any time up to 24 hours after the opening: open at 10:00 AM, close at 2:00 AM or at 9:59 AM the next day. It reads "2:00 AM (next day)".
   - **Open 24 hours** is a tick of its own for each day, with **Open 24 hours every day** above the week. Then no times are asked.
   - Also for special dates. When one day's hours run into the next day's, that is no mistake: together they are one open time.
2. **A session may end after midnight,** at any time of the next day, and is at most 12 hours long. It **belongs to the day it starts on**, everywhere: lists, Schedule, money, Pay teacher, analytics, holidays. Shown as "11:00 PM to 1:00 AM (next day)".
3. **A session may also start after midnight.** Then its date is the new day, and it is inside the opening hours when the evening before is still open, or the branch is open 24 hours. The form says it: "This counts on Monday."
4. **Stored plainly:** a flag beside the time, "ends the next day", on sessions, weekly rows and hours. Nobody guesses it from the times. The same for "open 24 hours". Every row of today has both off.
5. **Clashes look at the neighbour days.** A session from 11 PM to 1 AM makes its room and teacher busy at 12:30 AM of the next day. Free times across midnight are one piece.
6. **The desk after midnight** still shows last night's sessions that are not over, first, marked "Since yesterday evening". Check-in, payment, Late, overtime and Fast attendance work on them.
7. **The end-of-day close:** a session that ends the same day closes as today, also at a branch that never closes. One that ends after midnight closes by itself **6 hours after its end**, if nobody closed it. Absences are written then.
8. A teacher outside the hours is refused and staff are warned, as today, with the right hours in the sentence. Saving new hours touches no session.
9. Teachers' requests, rescheduling, copying to the next term, workspaces and the seed follow all of this. Backlog 81 is closed.
10. **The Schedule page** of a branch open 24 hours shows the whole day and stays readable: it opens at the time now, and quiet hours take less room. Free times run on past midnight.
11. Test the two nights when Egypt changes its clock.

**MIGRATION:** `up6_after_midnight`, additive. The CHECKs on times change to allow only the flagged case. Before and after: the count of sessions, hours and money of existing rows is the same.
**OLD -> NEW allowed:** "closing is after opening on the same day, at most 23:59" (D-AA14-6) -> decision 1. "A session cannot pass midnight" -> decision 2. "The day's end closes every session of that day" -> decision 7.
**GATES (local):** a new `check:after-midnight`, `check:session-lifecycle`, `check:schedule`, `check:rooms`, `check:one-off-sessions`, `check:class-periods`, `check:class-creation`, `check:classes`, `check:timezone`, `check:reception`, `check:approvals`, `check:fast-attendance`, `check:payments`, `check:settlements`, `check:analytics`, `check:required`, `check:follow-up`, `check:assessments`, `check:workspaces`, `check:student-portal`, `check:teacher-portal`, `check:parent`.
**CASES TO ADD:** decisions 1 to 7 one by one; two sessions that touch at midnight; a room free from 1 AM; open 10:00 AM to 9:59 AM, and open 24 hours, for one day and for all; a day open 24 hours beside a closed one; a holiday on one of the two days; a check-in at 12:30 AM and its payment in yesterday's totals; Pay teacher for that night; a session with no flag behaves exactly as before.
**COMMIT:** `feat(hours): opening hours and sessions after midnight`

---

# UP7: what the founder found while testing

- **MODEL:** Opus · **EFFORT:** high · **ID:** UP7
- **If the list below is empty, skip this prompt.** The reviewer fills it in from the founder's messages before it runs.

## THE LIST
-

For each item: find the cause, prove it in a test, fix it everywhere it happens, log it in one line. Name the local gates your changes touch and run those. If an item changes money, permissions, isolation, reveal rules or audit and has no OLD -> NEW here, propose it in the log and do not build it.
**COMMIT:** `fix: findings from testing the launch batch`

---

# CHECK: one check of this batch

- **MODEL:** Opus · **EFFORT:** high · **ID:** CHECK

## BEFORE YOU START THIS PROMPT (the founder)
1. UP6 is committed, and UP7 if it had a list. No app and no other Claude Code chat is running.
2. **You wipe staging** (`docs/staging.md` §7, up to `db:wipe-dev`). Do not seed it.
3. Cable, no sleep. Start in the morning. Not on a Friday, and not on the 1st or 2nd of a month.
4. **Optional, for faster browser tests: the site on Vercel, on the staging database.** A page on Vercel sits beside the database in Frankfurt; from Cairo every question crosses the sea.
   - Look at Vercel → Usage first. On the free plan skip this: these tests use much of the month's computing time, and Vercel can pause the whole site when it runs out.
   - Push the tested commit to a branch named `check`. Vercel → Settings → Environment Variables: add staging's values for **Preview**, for the branch `check` only. Nothing of Production changes. Deploy it.
   - If previews ask for a Vercel sign-in, make the bypass key for automation under Deployment Protection, and put it in `.env.staging` as `CHECK_BYPASS`, beside `CHECK_BASE_URL` with the preview's address. The key is sent as the header `x-vercel-protection-bypass`, to that address only. No Turnstile keys in this preview.

## PERMISSION
Seed STAGING once. Print the target and check that it is the ref in `.env.staging` and not the one in `.env`. If it does not match or staging is not empty, stop. Dev is never touched.

## STEPS
FINAL took about 19 hours, most of it from the distance to the database. This one is shorter on purpose: **the gates run on local copies, staging is for the seed and the browser.**
1. Static checks, build, migrations, `check:rls`, staging and dev against the schema.
2. **Every gate of `check:all` on throwaway local databases,** side by side as FINAL did. Fix what fails, run again only that.
3. Seed staging, `seed:verify`.
4. **Browser tests on staging.** With `CHECK_BASE_URL` set: first prove that the address reads **staging** and not dev (write one row on staging, see it there, remove it), then run one spec there and here, compare the times, and use the faster one for all. Never solve a robot check: if one appears, use the local build. Without it: a local production build. One spec at a time, nothing beside them: every test that writes, and every spec that this batch wrote or changed. Read-only tests in two sizes only: English wide and Arabic phone.
5. Each failure: app bug, old test or connection, as in FINAL. Never loosen a test.
6. After the last fix, run again the gates and specs it touches.
7. Clean the test users and exams. Stop your servers. Write results as you go: "continue CHECK" goes on without seeding again.

**REPORT,** at the top of `docs/batch-LAUNCH-log.md`: real numbers, what was **not** run on staging, bugs fixed, approvals, the 15 most useful manual checks, `docs/16` brought up to date, and a plain answer: ready for a demo? One line more: the full `check:all` on staging is still to do once, on the last code before the first real center.
**COMMIT:** `test: check of the launch batch, fixes`
