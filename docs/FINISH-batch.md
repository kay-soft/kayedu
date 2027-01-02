# FINISH batch: a few last fixes, four useful additions, then the full check (29 Dec 2026)

One new session each, in this order: **FIX1 -> ADD1 -> ADD2 -> ADD3 -> ADD4 -> FIX2 -> ADD5 -> ADD6 -> ADD7 -> ADD8 -> FIX3 -> SEED -> FINAL**. Commit on `dev` after each one. FIX1 to FIX3 are done (31 Dec 2026; FIX3 was asked for in the chat, its log is in `docs/batch-BUGS-log.md`). SEED is done too (31 Dec 2026). **FINAL is done (1 Jan 2027): staging is seeded and everything passes; the report is at the top of `docs/batch-BUGS-log.md`.** After ADD8 the docs go to the Claude Project and the reviewer checks FIX2 to ADD8. Then merge to `main`, so that the founder can test on Vercel, then SEED and FINAL, and merge again.

| Prompt | What it gives | Can be skipped? |
|---|---|---|
| FIX1 | Two approvals, two reminders, the founder's own list, staging up to date | No |
| ADD1 | Notebook homework: given in the session, ticked in the next one | Yes, then ADD2 to ADD4 leave out what needs it |
| ADD2 | Parents are told: absent, homework not done, a result, a session moved | Yes |
| ADD3 | Follow up: whom the center should call, and a Contact button (parent or student) wherever staff see a student | Yes |
| ADD4 | A report for the parent, as a picture, on paper or by WhatsApp | Yes |
| FIX2 | Hard limits on codes, a daily tracker, the whole last month in the parent's report | No |
| ADD5 | Online homework and exams that are required to enter the next session: a warning at the door | Yes |
| ADD6 | A premium teacher's private students, part 1: the center never gets their contacts | Only together with ADD7 |
| ADD7 | Part 2: accounts, contact, and becoming the center's | Only together with ADD6 |
| ADD8 | Fast attendance: names only, for a session of today, and a quick session | Yes |
| SEED | A full demo center: many sessions, students and teachers, nothing at 0 | No |
| FINAL | The one full check. **It replaces BUG-FINAL in `docs/BUGS-batch.md`** | No |

A prompt whose earlier one was skipped leaves that part out, and says so in the log.

## Rules for every prompt

- **"Rules for every prompt" in `docs/BUGS-batch.md` apply, all of them.** Log in `docs/batch-BUGS-log.md`, with the same template and a row in its Summary. Decisions are `D-<ID>-<k>`.
- **Migration names must sort after the newest folder** in `prisma/migrations` (`20270110090000` or later).
- No service worker, no scheduled job, no polling. Nothing is sent by itself outside the app.
- Nothing here changes how money, attendance or a grade is worked out.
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

# FIX2: hard limits on codes, and the whole last month

- **MODEL:** Opus · **EFFORT:** high · **ID:** FIX2

## GOAL
Before KayEdu is connected to Meta, nobody can waste our WhatsApp messages, and nobody can use up the day's messages so that real people get none.

## READ FIRST
`docs/14-whatsapp-setup.md`, GO2 in `docs/batch-GO-log.md`, D-GO2 and D-Z11 in `docs/00`, `lib/limits.ts`, `lib/rate-limit.ts`, `lib/db/phone-codes.ts`, `lib/auth/phone-verification.ts`, `lib/auth/turnstile.ts`, `lib/auth/password-reset.ts`. For item 9: ADD4 in the log.

## DECISIONS
Much of this exists since GO2. Check each item first, log what was already there, and build only what is missing. **Every number below is a default on `/admin/limits`.**

1. **One gate before every code.** Sign-up, Account, password reset and any later use ask one function before a message is sent. It counts in the database, so a refresh, a new tab, a cleared browser or a restarted device resets nothing. Two requests at the same moment count as two. If the count cannot be read, nothing is sent.
2. **Waiting grows, for each phone:** after the 1st code 1 minute, after the 2nd 5 minutes, after the 3rd 30 minutes, after the 4th 2 hours. The page shows the time left from the server's own clock, and a direct call is refused the same way.
3. **The most in a day:** 5 for a phone, 8 for an account, 10 for a browser, 200 for a network, and 60 an hour for a network. A whole center shares one Wi-Fi, so the network's number is high on purpose. The browser is a random id in a signed, HttpOnly cookie. It is only one more count: a missing or new cookie never gives anybody more than the other limits allow.
4. **A number that never answers:** 3 codes in a row that nobody typed correctly stop that number for 24 hours. A correct code starts its count again. A message that WhatsApp could not deliver does not count here.
5. **All of KayEdu: 1,000 a day** (was 500), up to 10,000 on `/admin/limits`. The last **100** are kept for password resets.
6. **The answer says nothing new.** For "Forgot password?" the wait, the limit and the words are the same whether the number has an account or not, and also when nothing was sent.
7. **The founder sees it.** On `/admin/platform`: **"WhatsApp codes today: 250 / 1,000"** with a bar, how many were for sign-up and Account and how many for a reset, how many were not delivered, how many requests were refused and by which limit, when the count starts again, and the last 30 days. Never a number or an account. The cost is an estimate, with the price in one constant and `docs/14` as its source.
   - KayEdu's admins get one notice a day at 50%, one at 80% and one at 100%, and at 80% and 100% one line goes to Sentry through `lib/monitoring`, with no personal data. No job: the send that passes the mark writes it.
   - **Stop all codes**: a switch with a confirmation, audited. While it is on, nothing is sent, people read "Codes are paused. Please try again later", sign-in works, and confirming a phone can be skipped. The switch does **not** count as "verification off": an unconfirmed phone still links nothing.
   - On a user's page an admin can press **Let them ask again**, which clears the waits of that account's number once. Audited, ids only.
8. **The robot check (Turnstile) is built since GO2.** Two additions:
   - With real WhatsApp keys, KayEdu refuses to start without the two Turnstile keys.
   - With real WhatsApp keys, every request for a code passes the check, also "Send a new code". If Cloudflare cannot be reached, **no code is sent** and the page asks to try again. Sign-in stays as it is.
   - `docs/16` step 10 now comes before step 9. Write in `docs/14` how to try it on the Vercel address today, before the domain.
   - Check that sign-up, sign-in, both kinds of reset, resending an email, and linking by phone each have a limit for the person and for the network that a direct call cannot pass. List them in one table in the log, with any that was missing.
9. **The parent's report reads the whole last month** (approved 30 Dec 2026). For ADD4's report only, one student or Print all, the earliest day is the 1st of last month, or the branch's own window if that is longer. Attendance, notebook homework and scores, never money. Nothing else on the student's or class's page changes.

**OLD -> NEW allowed:** the limits of D-GO2-2 -> decisions 2 to 5. "If Cloudflare is down, sign-up and reset ask to try again" -> also every request for a code. "Staff read nothing older than the window" -> "except this report, from the 1st of last month".
**MIGRATION:** `fix2_code_limits`, additive, RLS on.
**GATES (local):** `check:phone-verification`, `check:security`, `check:admin`, `check:account`, `check:public`, `check:notifications`, `check:audit-retention`, `check:report`, `check:visibility`.
**CASES TO ADD:** each limit alone, and one below it; a new cookie each time; 20 requests at once for one phone, and for 20 phones on one network; the last 100 are only for resets; a number with an account and one without get the same answer; Stop all codes in the middle of a sign-up; a stopped number after 24 hours; the 80% notice comes once; real keys without Turnstile do not start; the report on the 5th of January holds the 1st of December, and the student's page does not.
**DOCS:** besides the usual, `docs/14` (limits, price, the ceiling), `docs/16`, `docs/deploy-vercel.md`, the Privacy page and `docs/13` (the new cookie and what is counted).
**COMMIT:** `feat(security): hard limits on codes, a daily tracker, the whole last month in the report`

---

# ADD5: required to enter

- **MODEL:** Opus · **EFFORT:** high · **ID:** ADD5

## GOAL
A teacher can say: "Whoever did not do this homework does not come in." The person at the door sees it at check-in. **It is a warning, never a lock.** Only for online homework and online exams. Notebook homework (ADD1) has no part in this.

## READ FIRST
`lib/db/assessments.ts`, `lib/db/assessment-audience.ts`, `lib/session-kinds.ts`, `lib/grade-warning.ts`, FIX1 (one window for grade and time), ADD2, ADD3, D-W08, D-W11.

## DECISIONS
1. **The switch.** In the builder, for homework and exams of a **class**: **Required to enter the next session**. Off at first. Not for an exam attached to an exam session. It needs what every edit needs (premium). It may be switched on until the exam or homework closes, and off until the session starts, also after students have started: it changes no question, time or score. Without premium it can still be switched off.
2. **Which session.** The class's first regular session, not cancelled, that starts at or after the closing time. It is worked out each time and never stored, like ADD1, so a moved or cancelled session needs no repair. The builder says it while the time is chosen: "Needed to enter Sunday, 5:00 PM". With no such session: "Needed to enter the class's next session". It counts for **that one session**.
3. **Who.** A student who is enrolled in the class now, and was enrolled when it was published. **Never** somebody who joined after it was published, booked one session, or comes as a drop-in.
4. **Done** means what Results means by it, whatever the score. Several required ones are one warning with each title.
5. **A student with no KayEdu account** cannot do it online. The desk reads "No KayEdu account yet, so it could not be done". It does not count as "did not do it" for the teacher's numbers.
6. **At the door.** Everywhere a student is checked in (the desk by scan and by search, the session's page, a private workspace, the assistant), in the same window as the other warnings: **"Sara did not do the required homework: Kinematics."** Three answers: **Let in anyway** (checks in and takes the payment as always), **Not let in**, and Cancel. If the question cannot be answered quickly, check-in goes on without it: this feature never stops a queue.
7. **Not let in** writes no attendance and no payment. It keeps one small record: the session, the student, who pressed it and when. If the student does the homework at the door and comes back, check-in works as always and that record no longer counts.
8. **Not the same as absent.** When the session closes, a student who was not let in is Absent as today, and every place says why: the session's page, the student's and the parent's page ("Came, but was not let in: homework not done"). ADD2's parent notice uses these words in place of "was absent". ADD3 does not count it in "absent 2 times in a row".
9. **The teacher and his co-teacher assistant** see on the session's page, before it starts and after: "Required: 18 of 24 did it", who did not, who was let in anyway and who was not. After it closes the teacher gets **one** notice with the numbers. The assistant gets none, as everywhere, and sees it on the page.
10. **The student and the parent** see **"Required to enter Sunday's session"** on it, in the list, on its page and on the session's page.
11. **Branch staff** learn the title, and done or not done, for the students of that session only. Never a score, an answer, a time, or another exam.
12. The desk asks the database a fixed, small number of questions more, whatever the number of students. Log it. Audited with ids only (`attendance.entry.refused`, `attendance.entry.allowed`), routine.

**MIGRATION:** `add5_required_to_enter`, additive, RLS on.
**OLD -> NEW allowed:** "nothing changes once a student has started" (D-W08) -> "except this switch". "Branch staff read nothing about an exam" (D-W11) -> decision 11. The parent's "was absent" -> decision 8.
**GATES (local):** a new `check:required` (register its fixtures), `check:reception`, `check:assessments`, `check:assistants`, `check:workspaces`, `check:session-lifecycle`, `check:student-portal`, `check:parent`, `check:teacher-portal`, `check:notifications`, `check:follow-up`, `check:permissions`, `check:security`, `check:isolation`, `check:payments`, `check:audit-retention`, `check:export`.
**CASES TO ADD:** each kind of person in decision 3; closes after the next session has started; the next session is moved, cancelled, or is a revision; two required at once; one in progress at the door; let in, refused, and refused then let in, each with the payment; two people at the desk answer at once; no account; the score is nowhere in what the desk receives; premium ended; switched off while the class is at the door; the answer comes late or fails.
**DOCS:** besides the usual, the Privacy page and `docs/13`.
**COMMIT:** `feat(exams): required homework and exams are checked at the door`

---

# ADD6: a teacher's private students, part 1: the wall

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** ADD6
- ADD6 and ADD7 are one feature. **Neither goes to `main` without the other.**

## GOAL
Some teachers will not give a center their students' phone numbers: they fear that the center will keep the students when they leave. So a teacher can bring **his own private students** to a center. The center works with them as with any other: name, code, card, attendance, payments, settlement. **It never receives their phone, email or parent.**

## READ FIRST
`CLAUDE.md` rules 1, 4, 6 and 7. In `docs/00`: D-GO3, D-GO3B, D-UI2-1, D-BUG5, D-BUG8, D-AA10-5 to -8, D-ADD3. `lib/db/teacher-students.ts`, `lib/db/student-writes.ts`, `lib/db/student-phone.ts`, `lib/db/people-import.ts`, `lib/db/identity.ts`, `lib/db/account-link.ts`, `lib/db/phone-questions.ts`, `lib/db/center-export.ts`, the teacher requests (Y9, Y10, AA14) and the Contact window.

## DECISIONS (the founder's, 30 Dec 2026)

1. **The wall: the number is not on the center's record at all.** It is not "hidden". A new table holds the teacher's own copy of the contact: the teacher, the student's record at the branch, both names, phone, second phone, email, the parent's names and phones. The branch's `StudentProfile` keeps all its contact columns empty, and so does the `User` behind it when it has no login.
   - **One file** reads and writes that table. It asks for the teacher himself, or his assistant with `students.phones`. No branch reader, export, search, print, notice, audit row or error may import it. A static test holds this, and a second test looks for the number in everything the branch receives (ADD7, decision 10).
   - The database refuses a branch-side mistake where it can. Say in the log what it can and cannot hold.
   - It is **premium** (decision 2).
2. **The right to do it needs two things at once: the teacher has premium now, and this branch allows him.** It is off for every teacher at every branch. One function answers it, asked inside every write, never only on the page.
   - The teacher asks: on his Branches page, **Bring my own students**, a request like a class or a session, with a note. It has its own type and its own tab in **Approvals**. Whoever answers class requests answers it: Allow or Decline. He gets a notice. Withdraw works, one waiting request for each branch. Without premium he sees what it is, with `ContactKayEduLink`, and cannot send it, also by a direct call.
   - Staff can also switch it on or off on the teacher's own page, without a request. For a teacher without premium it cannot be switched on: "This needs a premium teacher." A waiting request of a teacher whose premium ended cannot be allowed until he renews. **The center allows the teacher once, not each student.**
   - **When his premium ends, the right is on hold, not lost.** He cannot add private students in any way, his links stop working, and he cannot edit contacts. When he renews, everything works again **without asking the branch again**. The branch's answer is kept, and "on hold" is worked out when it is read: no job.
   - Switched off, by the branch or by himself: he can add no more.
   - **In both cases the students already there stay as they are and stay private.** They are checked in, pay and are settled as before. He still opens his list, contacts them, downloads it and deletes from it. Ending premium never gives the branch a number. His assistant's access ends with the premium, as everywhere.
   - Add it to the premium features on Plans, Account and What is KayEdu.
   - Only for an active teacher of that branch. `student.manage.own` (BUG5) is still needed on top.
3. **Adding them, always into his own class or session at that branch.** In **Add a student**, a switch **Private student: the center will not get the contact details**, on at first for a teacher who has the right, and not shown to anyone else.
   - **By hand:** both names, phone, grade and system. The parent's phone if he wants.
   - **From his own lists:** tick many from his private workspaces, and from the private students he already brought to another branch. Only contacts that are his own: never a number that belongs to a center. His other branches are never named to this one.
   - **From Excel:** the existing import with its preview, for one class, at most 500 rows.
   - **By a link** for one of his classes at the branch, 1 day or 7 days, built on AA10's registration link. The student signs in or signs up, sees the teacher, the class and the branch, and presses **Join**. The page says: "The center gets your name and grade. Your number goes to your teacher only." A link can be switched off.
   - The branch's rules hold: seats, blocks, the grade and system question, clashes, the limits on adds. One form adds one student. The branch gets one notice for each act ("Mr Ahmed added 40 students to Physics, Grade 11"), not one for each student.
4. **The same student is one record.** The typed phone is compared with this branch only.
   - **On the branch's own record:** use that record, and add her to his class. She stays the center's, and his own copy of the contact is kept for him like any other. He reads only "Added". He is **not** told that the center has her number.
   - **On a private record at this branch, his own or another teacher's:** use that record. Each teacher keeps his own contact, and neither learns the other's number or name.
   - **No phone match, but the same name and grade as an active student there:** the student is added, and the branch sees **Same name** on both. The teacher is not told.
5. **What the branch can do:** find them by name, code or card, check in, take money, sell, print the card, enrol, block, edit names, grade and system, print the parent's report. Nothing in the queue is slower or different. **The branch works with his classes as with any other:** it enrols its own students in them, books single sessions, and adds or removes private students, all by today's rules. A student the branch adds itself is an ordinary student of the center, and he sees no phone of hers. Beside a private student's name: **Private student of Mr Ahmed**. Where a phone would be: "Mr Ahmed contacts this student."
6. A search by phone number never finds a private student for the branch, and gives the same answer as a number nobody has.
7. Attendance, payments, cuts and settlements work exactly as today. No money code changes.

**MIGRATION:** `add6_private_students`, additive, RLS on. No existing student becomes private.
**OLD -> NEW allowed:** "a registration link exists only in a private workspace" (AA10) -> "also for a class of a teacher with this right". "A teacher at a branch sees no phones" -> "except the contacts that are his own". The request types and the Approvals tabs gain one. "A new student at a branch needs a phone" -> "not a private one". The list of what asks for premium gains this.
**GATES (local):** a new `check:private-students` (register its fixtures), `check:security`, `check:isolation`, `check:permissions`, `check:teacher-portal`, `check:approvals`, `check:people`, `check:enrollment`, `check:class-creation`, `check:reception`, `check:workspaces`, `check:assistants`, `check:notifications`, `check:export`, `check:audit-retention`, `check:settlements`, `check:payments`, `check:admin`, `check:public`.
**CASES TO ADD:** a teacher without premium, by page and by direct call: ask, be allowed, add in each way, use an old link; premium that ends between opening the form and saving, and its renewal; what still works on hold; the branch enrols and books its own students in his class; without the right, after it was switched off in another window, and at another branch, by page and by direct call; every match in decision 4, by hand, by Excel and by link; two teachers with the same student at the same moment; a teacher asks for somebody else's contact by id; an assistant with and without `students.phones`; a payment and a settlement for a private student equal those of a normal one to the piastre; the link used by a student who is already there, is blocked, or when the class is full.
**DOCS:** besides the usual, `CLAUDE.md` rule 4, the Privacy page, and `docs/13` with a question for the lawyer: who is responsible for these students' data and for a guardian's consent, the teacher or the center?
**COMMIT:** `feat(teacher): a teacher brings his own private students to a center`

---

# ADD7: a teacher's private students, part 2: accounts, contact, and becoming the center's

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** ADD7

## START
ADD6 is committed. READ FIRST: the same, ADD6's section of the log, `lib/db/family-access.ts`, `lib/db/family-auto-link.ts`, `lib/db/follow-up.ts` or its present name.

## DECISIONS

1. **The student's account.** The teacher's private phone asks **"Is this you?"** (GO3) about that one branch record, with the branch, the class and the teacher's name. That's me links it. The same rules, limits, switches and answers as a branch's own number.
2. **The parent.** His private parent phone, and My child, open that one branch record by GO3B's rules, with the limit in decision 3.
3. **A teacher must not use this to open a student's other classes.** His typed number, the student's or the parent's, links somebody **only while everything on that branch record belongs to his own classes and sessions**: enrolments, bookings, attendance, payments and sales, ended ones too. After that only a number on the branch's own record links. It is decided on the locked record, inside the linking transaction. His "Wrong person" has the same limit. Write UI2's and GO3B's attacks again with this teacher as the attacker, and show each one refused.
   - **A parent who came in through his number sees only his classes and sessions** of that child, also after she joins another teacher's class. The rest opens only when the branch writes the parent's number, prints a code, or the student invites the parent.
   - One risk stays, as with a center that types a wrong number: he signs up himself as the student before she does. Write it in the log, with how the branch and KayEdu undo it.
4. **After a link the branch still learns nothing.** It sees **Linked**, never the account's email or phone: the Account card, Unlink, Link to an account, the parents' card (a number of parents, no name), notices, "Send it to your centers?", and anything that fills a branch's record from an account. A private record is not offered in "Send it to your centers?": the student tells the teacher.
5. **Contact.** The teacher, and his assistant with `students.phones`, get ADD3's Contact button for **his own** private students: on their page, his class, his session, Absent, and Tell the students. The branch has no button for them. Its Follow up and Tell the students show them apart: "12 are Mr Ahmed's private students. He contacts them." When the branch cancels or moves such a session, he gets a notice that opens his own list.
6. **When the student becomes the center's too.** The record stops being private **only when the center gets a contact of its own**, in one of three ways:
   - **Staff type the student's or the parent's phone or email** on the record, and confirm "The student or the parent gave us this".
   - **Staff add a new student, by hand, at the desk or by Excel, whose phone equals a private contact at this branch.** They are asked: "This number is already a student here: Sara, code 1023. Is it the same person?" Yes: the two become **one record**, hers, with her code, history and classes, and the number they typed is now on it. No: a new student is made as today. The question comes only when a complete new-student form is saved, never while searching, and it counts on the lookup limit.
   - **The student herself**, signed in, asks to join or books something of **another** teacher at this branch. As for any center, her number goes with it, and the window tells her so. Joining another class of the same private teacher does not do this.
   
   Staff enrolling her in another teacher's class is allowed, and by itself gives the center **no** number. The window then asks for her number, and it can be skipped. **The app never copies the teacher's contact to the center, in any case.** The center is never told whether its number is the same as his.
7. After that she is a normal student of the center: Contact, Follow up, search by phone, export. The code, card and history are the same. The teacher keeps his own copy. **He is not told, and nothing of his shows it:** no notice, no label, no changed word, no different answer, on any page, in his Excel file, or for his assistant (the founder's decision). If the center's number is deleted later, she does not become private again.
8. **The center's Students page** gains two filters, **Teacher** (of his classes) and **Class**, and **Private students**, alone or together, kept in the address. With a filter on, whoever may manage students can tick many and choose:
   - **Remove from class**, for the class or teacher in the filter
   - **Deactivate**, or **Delete** those who never attended, booked or paid. Whoever has history is only deactivated, because money and attendance records must stay. One confirmation says how many of each, before anything happens.
   - Deactivating a student who is also in another teacher's class is named in that confirmation.
   Up to 500 at a time, safe to press twice, with one audit row for each student, ids only.
9. **The teacher's own list.** On his Students page, **My private students**, from every branch: names, contacts, branch and class. It never says whether the center has a number of its own. Search, edit his copy, download as Excel. **It stays his** when his right is switched off, when he leaves the branch, and when the center deletes the student. Then only the contact is there: nothing new from the branch. He can delete a contact himself. Editing the phone follows decision 3.
10. **The test that matters most.** For a branch with private students whose phones, emails and parents are known to the test, open **every page, print, Excel file, search, notice, error and Server Action answer** of the Owner, Manager, Receptionist, Accountant, another teacher, his assistant, and KayEdu in support mode. Look for each number in every way it can be written, for each email and for each parent's name. Nothing may be found. A new page of the branch must fall under this test by itself.
11. **Say it honestly,** to the teacher where he asks for the right and where he adds them, and on the Privacy page: KayEdu does not give the center the contacts he types. The center can still have a number of its own, from the student or the parent, **and he is not told when it does**. The center sees the student's name, grade, attendance and payments, and KayEdu's own admins can see contact details for support.

**MIGRATION:** `add7_private_accounts` only if needed, additive.
**OLD -> NEW allowed:** "only a number on a branch's own record asks That's me or My child" -> decisions 1 to 3. "The Account card shows the login's email" -> "not for a private student". "Contact is on every student" -> decision 5.
**GATES (local):** `check:private-students`, `check:phone-match`, `check:parent`, `check:security`, `check:isolation`, `check:people`, `check:account`, `check:follow-up`, `check:student-portal`, `check:teacher-portal`, `check:assistants`, `check:workspaces`, `check:reception`, `check:enrollment`, `check:export`, `check:report`, `check:notifications`, `check:permissions`, `check:filters`, `check:phone-verification`, `check:audit-retention`, `check:visibility`.
**CASES TO ADD:** decision 3 before and after she joins another class, with the number changed in between, for the student and for a parent, on every parent page; each way in decision 6, and each thing that looks like one and is not; staff type a brother's number (No, not the same person); two private teachers, and she becomes the center's: neither is told, neither learns of the other, and everything the two teachers receive is the same before and after, word for word; the center types the number while she presses That's me; a number released by KayEdu; the right switched off; premium ended and renewed; the teacher leaves; bulk remove with a mix of new, attended, paid and shared students, pressed twice.
**DOCS:** besides the usual, the backlog: one combined record when the same person is there twice under two numbers.
**COMMIT:** `feat(people): private students link, are contacted by their teacher, and can become the center's`

---

# ADD8: fast attendance

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** ADD8

## GOAL
A teacher walks in once with his students, or a teacher will not give any details. The desk picks the session, types **names only**, takes the money and goes on. It will not happen often, and it must take seconds. These people are **not** students of the center: no code, card, phone, account or parent, and they are never in the Students list.

## READ FIRST
`CLAUDE.md` rules 1, 2, 3 and 7, `lib/db/payments.ts`, `lib/db/attendance.ts`, the desk (`docs/04` §14.5, §18), the session's page, its receipt and prints, `lib/db/settlements.ts`, `lib/db/analytics.ts`, `lib/db/center-export.ts`, the walk-in of a workbook sale (Y13), R5's one-time session, ADD3, ADD4 and ADD5.

## DECISIONS
1. **Fast attendance**, a button on the Reception desk. It lists today's sessions that can take a check-in now, by the desk's own rule. Also a button on such a session's page. For whoever has the desk's rights to check in and to take a payment, no new permission.
2. **One field: the name.** One line, in Arabic or English, 2 to 80 characters. Enter adds it and the field is empty again. **Add many** takes a pasted list, one name on each line, at most 100, with a look before saving. The same name twice in one session is asked about, not refused.
3. **The money is real.** Each name takes the session's price, with a payment method that stays chosen, or **Not paid**, exactly as the desk allows today. It goes through the **same** payment writer: frozen price, cut, shares, method, session discount and audit row. So the receipt, Pay teacher, Analytics, "Money by payment method", void, refund and a corrected method all work, and their totals agree to the piastre. A session with 10 students and 10 fast names earns what 20 students would. No second way to record money.
4. **How it is stored.** A fast name belongs to one session of one branch. First list every reader of attendance and payments that needs a student. Preferred: the attendance row, and its payment, name **either a student or a fast name, exactly one**, held by a database CHECK, so that the type checker shows every place that must decide. A hidden student record is the worse choice, because a forgotten filter would put them in a list. If the list shows that the preferred way is not safe, choose another and say why in the log.
5. **On the session's page and on paper** they are a group of their own, **Fast attendance (12)**, with name, paid or not, method, and the same void and refund. A name can be corrected until the session closes. Adding by mistake: void the payment, if there is one, then remove the name, by the same rights and reasons as the desk.
6. They are **Present**. They are never expected, Late or Absent. They take a seat, and the desk warns when the room is full, as today.
7. **Names from last time.** For the class's session before this one, or this teacher's last one-time session at the branch, its fast names are offered with a tick, inside the data window. Each session still makes its own rows. Nothing joins the same name over two sessions.
8. **Quick session.** From the same page, whoever may create sessions can press **Quick session**: teacher, room, start (now), length, price and the branch's part. Everything else is optional or has a sensible value. The usual warnings stay: clash, opening hours, seats. The teacher can be **new, with a name only** in both languages, no phone and no login. He is an ordinary teacher record without a phone, so Pay teacher works, and his details can be added later. After saving, Fast attendance is open on that session.
9. **Never:** in Students, the desk's search, enrolments, promotion, Follow up, Contact, reports for parents, ratings, exams, ADD5's question, "Is this you?", notices, or any count of students. Analytics shows one line, "Fast attendance: 12 people, EGP 1,200", already inside the totals. The Owner's export marks them in the attendance and payment sheets.
10. The session's teacher and his assistant see the names as they see a roster. No other teacher does.
11. A name typed here never becomes a student by itself, and there is no button for it now. Write it in the backlog, with fast attendance in a private workspace.

**MIGRATION:** `add8_fast_attendance`, additive, RLS on. Any column that becomes nullable gets a CHECK. The counts and money totals of existing rows are the same before and after, on staging and on dev.
**OLD -> NEW allowed:** "every attendance row and payment has a student" -> "a student or a fast name, exactly one". "A new teacher needs a phone" -> "not in Quick session". Nothing else about money.
**CHECKS: only the new ones** (the founder, 31 Dec 2026). This goes before `CLAUDE.md` rule 8 and before the rules of `docs/BUGS-batch.md`. FINAL runs every old gate and the browser tests.
- **Run:** `tsc`, `eslint` and `prisma validate`; `check:messages`, `check:design` and `check:rtl` (seconds); one new gate, `check:fast-attendance`, on a throwaway local database; `npm run build` once, at the end. After the migration: `check:rls` and the read-only comparison with the schema, on staging and on dev.
- **Do not run** any other `check:*`, `check:all` or e2e, also not "because the change touches it".
- **Add the new gate to `.github/workflows/ci.yml`.** `check:all` reads its list there, so without it FINAL would not run it.
- **The new gate holds the cases below and no more.** Do not break rules on purpose to test it, and do not run it again once it passes, unless the code it tests changed.
- **Old gates that you know go stale** (a list of pages, actions, audit rows or fixtures; a line of source they look for): change the list or the line, do not run them, and write them in the log as "changed, not run". A new page or action needs its example in `scripts/lib/add7-everywhere.ts`.
- **Log, "For FINAL to look at first":** the old gates this prompt touches, the money ones first: `check:payments`, `check:settlements`, `check:analytics`, `check:payment-methods`, `check:reception`, `check:session-lifecycle`, `check:export`, `check:isolation`, `check:security`, `check:private-students`, and any other you find.

**CASES (all in the new gate, its fixtures registered):** the money of a mixed session against the same session with students only, through receipt, Pay teacher, Pay all, Analytics and the export; paid, not paid, voided, refunded, a corrected method, a session discount, a changed cut on an open session (AA6); a closed session refuses a new name; the same list sent twice adds it once; 100 names; two people at the desk at once; KayEdu in support mode; another branch's session by a direct call; no fast name in any list, search or count of decision 9.
**NO BROWSER.** Write a short numbered list of what the founder should look at: the desk, Fast attendance, Quick session and the session's page, at 375 and 1366, in English and Arabic.
**DOCS:** besides the usual, `docs/01`, `CLAUDE.md` rule 2 or 4, the Privacy page and `docs/13` (names of people who have no record here).
**COMMIT:** `feat(reception): fast attendance with names only, and a quick session`

---

# SEED: a full demo center

- **MODEL:** Opus · **EFFORT:** high · **ID:** SEED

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
   - **Required to enter (ADD5):** one that closed before today's session, with students who did it, did not, joined late, and have no account. Past sessions with somebody let in anyway and somebody not let in.
   - **Private students (ADD6, ADD7):** a premium teacher at Maadi with about 40 of them in two classes: linked and not linked, one in another teacher's class and still private, one who became the center's, one with the same name as a center's student. One more teacher whose request to bring his own students is waiting in Approvals, and one whose premium ended, on hold, with 10 private students who still come.
   - **Fast attendance (ADD8):** two past sessions and one of today with fast names, paid by different methods, one not paid, one voided. One quick session with a teacher who has a name only.
   - **Code limits (FIX2):** 30 days of counts for the tracker. Counts only: the seed sends nothing.
   - **KayEdu's own admin:** several months of subscription payments with receipts, a proof waiting, a trial, a yearly premium, one that ends soon and one that ended.
   Go through the BUGS log and this batch. Any feature that is missing from this list gets an example too.
5. **Accounts that show the most,** on the seed's usual domain and passwords, all in English:

| Account | Who |
|---|---|
| `owner.demo@` | Owner of both branches |
| `manager.demo@`, `receptionist.demo@`, `accountant.demo@` | Maadi |
| `teacher.demo@` | Premium (yearly), the busiest teacher, at both branches, with a full private workspace and two assistants |
| `teacher.free@` | A teacher without premium, at Maadi |
| `teacher.private@` | Premium, with private students at Maadi |
| `assistant.demo@` | Co-teacher of `teacher.demo` |
| `student.demo@` | Four classes, results, homework, purchases |
| `parent.demo@` | Three children: one doing well, one often absent, one at both branches |

   `student.demo` has nothing left to rate and no year-end question, so no window blocks the first look.
6. **The rules hold.** Money comes from `lib/money.ts` with its snapshots, methods, parts and audit rows. Only past sessions may be written in bulk, and `seed:verify` proves that every total equals its rows. Everyone is invented, with a name in both languages. Phones are made so that no real person is likely to have them, because the Contact button opens WhatsApp for real: say in the log how, and never open or call one.
7. **Time.** Count the questions the seed asks the database and estimate the time from Cairo to Frankfurt. The whole seed should stay under 2 hours. If not, write more of the past in bulk first, then shorten the oldest history. It can be stopped and started again, as today.
8. **Proof that nothing is empty.** `seed:verify` gets a section for this center. For each demo account, it runs the reads behind every page in its menu, for **today, this week, this month and last month**, and fails on an empty list or a 0 that is not on a short, explained list.

## NO BROWSER
Decision 8 is the proof that nothing is empty. The founder looks at the pages with the "Demo tour", after FINAL. A page that `seed:verify` cannot read goes in the log.

## DOCS
`docs/dev-accounts.md` starts with **"Demo tour"**: which account to open for which feature, page by page, with what to look at and real examples by name (which teacher, class, student and day). One table for a 10-minute demo to a center's owner, and one for testing everything. The account table and `docs/staging.md` are brought up to date.

**OLD -> NEW allowed:** counts of the whole platform (admin totals, lists on Explore and Discover, the number of seeded accounts) and the order of such lists, because there is one more center. Nothing about money, permissions, isolation, reveal rules or audit. List each one in the log.
**MIGRATION:** none.
**NEVER:** seed, wipe or write to staging or dev in this prompt.
**CHECKS: only the new ones** (the founder, 31 Dec 2026). This goes before `CLAUDE.md` rule 8 and before the rules of `docs/BUGS-batch.md`. FINAL runs every old gate and the browser tests on this data.
- **Run:** `tsc` and `eslint`; the seed twice on a throwaway local Postgres (the second time must change nothing); `seed:verify` with its new section (decision 8).
- **Do not run** any `check:*`, `check:all`, e2e or `npm run build`. The seed is not part of the site.
- When something fails, run again only what failed. Do not start the whole seed again for a small fix, if it can go on from where it stopped.
- **Old tests that count the whole platform:** change the numbers you know, do not run them, and write them in the log under "For FINAL to look at first".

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
- One table: the 44 notes, BUG1B, BUG10, SUB, SUB2, FULL, FIX1, FIX2, ADD1 to ADD8 and SEED: done, partly or not done.
- Bugs found and fixed. Everything that needs approval.
- The **20 most useful manual checks**, the money ones first.
- `docs/16-go-live.md` brought up to date: what is still missing before a real center, in order, and who does it.
- **Which accounts to open**: the "Demo tour" of `docs/dev-accounts.md`, checked against what was really seeded.
- A plain answer: ready for a demo? Ready for a real center?

**COMMIT:** `test: full check on staging, fixes`

## AFTER FINAL (the founder)
FINAL fills **staging**. The Vercel site reads **dev**, so the demo center is not there yet.
1. Merge to `main` (FINAL's fixes) and wait for Vercel.
2. Tell the team: everything they typed on dev will be erased.
3. Wipe and seed dev yourself, by "Running it" at the end of `docs/dev-accounts.md`, with `KAYEDU_ENV` unset. Then `npm run seed:verify`.
4. Test on Vercel with the Demo tour, within four days, because some examples depend on the date.
5. **Clean the docs.** Put the final docs in the Claude Project first. The reviewer decides which finished prompts and logs go, and gives one command. A last small prompt then checks that no script reads a deleted file and turns links to them into plain text.
