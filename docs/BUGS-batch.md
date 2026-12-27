# BUGS batch: the founder's 46 notes, as 44 items (25 Dec 2026)

A batch of its own. It starts **after GO-FINAL is finished and merged to `main`**. Run one new session each: **BUG1 -> BUG1B -> BUG2 -> ... -> BUG9 -> BUG10 -> the founder's walk-through -> BUG-FINAL**. Commit on `dev` after each one. Merge to `main` after BUG-FINAL.

| Prompt | What it covers | Notes |
|---|---|---|
| BUG1 | Where the money is, by payment method | 1, 6, 9 |
| BUG2 | Sessions, rooms and joining | 2, 3, 4, 10 |
| BUG3 | The desk, students and parents | 5, 7, 8, 11, 12, 13, 14, 15, 16 |
| BUG4 | The catalog and KayEdu's admin | 17, 18, 19, 20, 21, 22, 23, 24 |
| BUG5 | Teachers and students, day to day | 25, 26, 27, 28, 29, 30, 31, 32 |
| BUG6 | Premium, plans and contact | 39, 40, 41 |
| BUG7 | Exam sessions and taking an exam | 33, 34, 35 |
| BUG8 | Private classes and the teacher's lists | 36, 37, 38 |
| BUG9 | Logo, home screen and account tabs | 42, 43, 44 |
| BUG10 | The center's Schedule page (new, 27 Dec) | |
| BUG-FINAL | One full check of the batch | |

BUG1B (correct a wrong payment method) was given in chat on 27 Dec and is done. Its section is in `docs/batch-BUGS-log.md`.

A note keeps its number in the logs, even when the numbers in a prompt are not in order.

## Rules for every prompt

- **"Rules for every prompt" in `docs/GO-batch.md` apply**, and `docs/batch-AA-rules.md`: unattended, decide and log, additive migrations applied to staging then dev, stage but never commit or push. No `check:all`, no e2e, no seed, no wipe. Named gates run on a throwaway local Postgres only. Decisions are `D-BUG<n>-<k>`.
- **READ FIRST, every time:** `CLAUDE.md`, `docs/batch-GO-log.md` (GO1 to GO-FINAL changed a lot), `docs/batch-BUGS-log.md`, and the parts of `docs/00`, `02` and `04` your items touch. The code wins over this file about how things work today.
- **For a bug: find the cause, reproduce it in a test, then fix it.** Log the cause in one line. If it already works, log that with the file and line and change nothing.
- **Fix it everywhere.** When a note names one screen, search for the same problem elsewhere and fix it in the shared component.
- The team uses the Vercel site, with the code of the last merge, on the **dev** database. Create no rows on dev that the older code cannot read (a new enum value, for example). Update the seed files and do not run them.
- Everything in EN and AR, light and dark, at 375 and 1366. Existing data is never lost, archived or changed by a new limit.
- **Only the OLD -> NEW lines of your prompt may change protected assertions.** Propose anything else in the log.
- Checks: `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:design`, `check:rtl`, and the gates named. Update the e2e specs your change makes stale and list them as "written, not run".
- **Log:** `docs/batch-BUGS-log.md` (BUG1 creates it, same template as `docs/batch-OF-log.md`), one section per prompt, with a table of its notes: done, partly or not done, the cause, and what to look at. Keep the docs in step.
- **Migration names must sort after the newest folder in `prisma/migrations`.** GO3B's is `20261228120000`, a date ahead of today, so a name made from today's date would come before it. Check this before you apply one.
- **Since GO4:** run `npm run messages:write` when a page or a client component gains texts, and `check:messages` in every prompt, because a missing text now shows as nothing. The security policy blocks: no inline script and no new outside host without `lib/csp.ts`, and a new static page joins `STATIC_PAGES`.
- **The Owner's data export** (`lib/db/center-export.ts`) gets every new column or kind of record that a branch types. Then also run `check:export`.
- **A change in what is kept or who sees it** also changes the Privacy page, in both languages, and `docs/13-legal-review.md`. Notes 13, 25, 29 and 37 do.
- **A new money action** follows support mode's rule: refused there, in the code and in the database trigger's list (`CLAUDE.md` rule 7).
- Student pages already ask the database 100 to 160 questions each. Do not raise that. Log the count before and after for each student page you change.
- **START of every prompt:** the prompt before it is committed and the tree is clean. If not, stop and say so.

---

# BUG1: where the money is, by payment method

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** BUG1

**Note 1. Where is my money, by payment method.**
- **Receipt of a session:** beside each student's paid amount, the method frozen on the payment (Cash, InstaPay...).
- **Pay teacher asks how he was paid.** One method for the full amount by default, or a split over several ("10,000 Cash + 20,000 InstaPay"). The parts must add up to the exact amount, checked on the server. Save each part with the method's id and its frozen name, in the same transaction as the settlement. A PAID settlement stays final. **Pay all** takes one split for the total and divides it over the sessions in a fixed order, to the piastre. The slip and the teacher's own slip show the parts.
- Do the same, with one method, for **expenses**, **refunds** (default Cash) and **Pay teacher on a workbook**. Without these, "where is my money" would be wrong.
- **Analytics gets "Money by payment method"** for the chosen period: for each method, money in (sessions, workbooks and codes), money out (teachers, refunds, expenses) and what is left, with a total that equals the figures already on the page. Same permission as profit today. Old rows with no method show as **"Not recorded"** and are never guessed.
- One line says what it is: "What your records say for this period. It is not a bank balance."
- Everything reads frozen values. Voided payments count nowhere. No existing money row is updated.
- **The data export shows the method** of each settlement, expense, refund and workbook payout, with its parts, and "Not recorded" for older rows.

**Note 6. Receipt:** "Physics booklet (3)", not the same name three times. The same product at different prices stays on separate lines. Also on the printed receipt.

**Note 9. Price arrows move by 1 EGP**, not 0.01, in every money field. Typing 250.50 still works, and nothing goes below zero.

**OLD -> NEW allowed**
1. "A settlement, expense, refund or workbook payout has no method" -> "it has one, or parts that add up to its amount; older rows have none".
2. "No analytics by method" -> note 1.

**MIGRATION:** `bug1_payment_methods`, additive, RLS on new tables. No backfill.
**GATES (local):** `check:payments`, `check:settlements`, `check:analytics`, `check:payment-methods`, `check:workbooks`, `check:workspaces`, `check:permissions`, `check:security`, `check:export`.
**CASES TO ADD:** the export's method totals equal Analytics; parts one piastre off are refused; Pay all divides to the piastre; the method totals equal the page's totals; an old row reads "Not recorded"; the same form sent twice pays once.
**COMMIT:** `feat(money): payment methods on receipts, payouts, expenses and analytics`

---

# BUG2: sessions, rooms and joining

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** BUG2

**Note 2. Busy rooms in red.** In Edit rooms, Reschedule, New session and class forms, on staff and teacher side.
- Every room that clashes from the session's start to its end is **red**, before anything is chosen, and it updates as the date, time or length changes. The session itself never counts as its own clash. Rooms used together count.
- A red room says **when it can hold this session**: the first time that day with a free gap as long as the session. Example, a 2-hour session at 1:00: the room is taken 1:00 to 1:30 and 2:00 to 3:00, so it is free from 3:00, not 1:30. Show "Free from 3:00 PM". When the session is today, add a live countdown ("in 2 h"). Nothing free before closing: "Not free for the rest of the day".
- Pressing that time in a form that has a time field fills it in.
- The branch's clash setting stays: Deny disables a red room, Warn allows it with today's confirmation. Teachers see busy or free and seats only, never who (AA14).

**Note 3. Changing the joining options clears the waiting requests.** For a class, and a session with its own booking.
- Needs approval -> Instant: approve every waiting request through the normal writers, oldest first. What cannot be approved (full, blocked) stays waiting, and staff see the number and why.
- "Accept new students" off: decline the waiting enrolment requests. Single-session attendance off: decline the waiting single-session requests. Accepted ones never change.
- Before saving, one confirmation with the numbers: "This will approve 5 requests." Each student gets the normal notice.

**Note 4. A warning that stays after the problem is fixed.** The teacher's "You already have something at this time" stays after he changes the time. Any change to date, time, length, room or teacher clears the old warning at once and checks again, and a late answer to an old question is ignored. Check **every** form that shows a clash, hours, seats or grade warning.

**Note 10. Remove "Max single-session seats per session"** from classes, and "Most bookings online" from revisions, everywhere. The room's or the session's own seats still count. Mark the columns DEPRECATED, stop reading them, and drop nothing.

**OLD -> NEW allowed**
1. "A booking is refused when the booking cap is reached" -> "only the seats limit it".

**MIGRATION:** none expected (note 10 only marks columns DEPRECATED).
**GATES (local):** `check:rooms`, `check:one-off-sessions`, `check:enrollment`, `check:approvals`, `check:class-periods`, `check:session-lifecycle`, `check:student-portal`, `check:teacher-portal`, `check:notifications`.
**CASES TO ADD:** note 2's example; combined rooms; a room free only after closing time; approve-all stops at the last seat; two staff change the option at the same moment.
**COMMIT:** `feat(sessions): busy rooms with the next free time, joining options clear requests`

---

# BUG3: the desk, students and parents

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** BUG3

**Note 5. Selling a workbook.** In a session, and from the workbook's page when a session is chosen: a list of the session's students, those who attended first, then the others, by name, that filters as you type. Typing any student code of this branch still works for someone who is not in the list.

**Note 7. A student was not found:** the phone or name just typed fills the matching field of the new-student form. In the desk, sessions and classes.

**Note 8. The page jumps to the top** when a student is chosen for a class or session roster. Keep the scroll position and the focus. Check every search-and-pick field and every row action.

**Note 11. Students page:** Contact shows the **student's** phone. A parent's phone shows only when it is labelled as the parent's.

**Note 12. Education system warnings, like the grade warning.** Whenever a student and a class or session differ in **grade or education system**, ask first and name both: "Sara is in American. This class is IG. Continue?" It warns and never blocks.
- **Staff:** enrol, check in, add to a session, single-session booking, the student's own page, and Excel import (a line in the preview).
- **Student:** Discover and Explore, class or session. There is no warning at all today.
- A new student added from a class or session starts with that class's system and grade.
- Discover opens filtered to the student's own system and grade, shown as normal filters they can clear.

**Note 13. A linked account takes the center's grade and system.** When a student presses **That's me** (GO3), or is linked by email or by staff, and the account's grade or system is empty, copy them from that center's record. With several centers, the first one answered. Never overwrite what the student chose. Do not ask for them again at sign-up or in onboarding when a link already gave them.

**Note 14. At most 2 parents, not 3**, counted the way GO3B counts. A student who already has 3 keeps them. New ones are refused until there is room. Update every text that says 3.

**Note 15. A new parent code shows nothing.** "New code" on the student's Account and on the branch's student page creates a code without showing it, and the old one stops working. Show the same window as the first time: the code, Copy, WhatsApp, Print. Find every place that makes a one-time code.

**Note 16. Default subject for a teacher:** add it to Add teacher (Teachers page and the class form) and to Edit teacher, as in the Excel import. It only pre-fills new classes and sessions and never limits what he can teach.

**OLD -> NEW allowed**
1. "At most 3 parents" -> "at most 2; a student who has more keeps them".

**MIGRATION:** `bug3_students` only if a column is really needed, additive.
**GATES (local):** `check:reception`, `check:people`, `check:parent`, `check:enrollment`, `check:workbooks`, `check:phone-match`, `check:account`, `check:student-portal`, `check:class-creation`.
**CASES TO ADD:** every place in note 12, by page and by direct call; That's me never overwrites a chosen grade; a third parent is refused and an existing third stays.
**COMMIT:** `feat(students): system warnings, linked details, two parents, faster desk`

---

# BUG4: the catalog and KayEdu's admin

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** BUG4

**Note 17. Academic catalog:** choose **several** entries and add them together. Already added ones are marked. One bad entry does not lose the others.

**Note 18. Ask KayEdu for a missing catalog entry** (re-decides the removed suggestion queue).
- A center (whoever may edit the catalog) chooses system, grade or subject, types the name in English and Arabic and why, and sends it. It sees its requests and their state.
- `/admin/catalog` gets **Requests** with a count. An admin can press **Added** (after adding it by hand), **Reject** with a message, or **Ask for changes** with a message. The center then edits and sends it again. The whole exchange stays on the request.
- Notices both ways. At most 10 open requests per center, in `lib/limits.ts`. Audited with ids only.

**Note 19. Price per session, or per student?** The two labels in the catalog's education systems confuse people. Say it in words: **"Price a student pays for one session"** and **"The branch's part of each student's payment"** (an amount or a percent), with a small live example: "Student pays 100. Branch 20, teacher 80." Change words only, never the calculation. Use the same words wherever a cut is set.

**Note 20. Change a center's owner** (`/admin/organizations/[id]`, KayEdu admins only).
- See the current Owner, type the new Owner's email, get an invitation link to copy. If the first Owner never accepted, this replaces that invitation.
- Choose what happens to the current Owner: **stays an Owner too**, **stays with another role** (Manager, Receptionist or Accountant, at chosen branches), or **is removed**.
- It takes effect **only when the new Owner accepts**, in one transaction, so a center is never without an Owner. Until then the admin can cancel it. The old Owner's sessions end if the role changed, and he is told.
- Confirmation, a reason (kept on the record), audited with ids only. If the same person only needs another email, link to the user page's existing tool.

**Note 21. Suspend a center.** The founder can move a branch to active but cannot find how to suspend it. On `/admin/centers/[id]`, show **Suspend** and **Reactivate** as clear buttons with a reason and a confirmation that says what stops. On `/admin/centers`, add a filter by state, so suspended ones are easy to find. Fix any missing move between states.

**Note 22. A guest does not see a new branch on Explore.** Likely cause: a new branch starts as ONBOARDING, which signed-in people see and guests do not. Prove the cause. Then **one rule for both**: a branch is shown when "List this branch on Explore" is on and it is ONBOARDING, ACTIVE or GRACE. Its logo, classes and teacher pages follow the same rule. If a cache also delays it, fix that. The setting's text says who sees it.

**Note 23. "View my public profile" fails for a teacher added by a center.** Likely cause: a profile with no open class is a 404 on purpose. New rule: a profile that is not hidden opens when the teacher is active at a listed branch, and says "No open classes yet". A hidden one stays a 404 for others, but its own teacher sees a preview that says it is hidden. The same for a guest and a student.

**Note 24. Audit trail.**
- Each line says who, what, which record (with a link), and from what to what: "Mona changed the price of Physics, Grade 10 from EGP 80 to EGP 100", not "Class updated". Names are looked up when the page is read. **The stored row still holds ids and amounts only.** Go through every action the app writes; none may show a general sentence when it holds more.
- **A branch never sees that KayEdu came in.** Hide the support rows that still show there (`platform.support.access`, and any other). They stay complete on KayEdu's own audit. Check the branch's dashboard, notices and export too.

**OLD -> NEW allowed**
1. "ONBOARDING is hidden from Explore" -> "shown when the listing is on".
2. "A profile with nothing to show is a 404" -> note 23.
3. "A branch's trail shows when KayEdu looked at it (`platform.support.access`)" -> "only KayEdu's audit shows it".
4. "No catalog suggestion queue" -> note 18.

**MIGRATION:** `bug4_catalog_requests_owner_change`, additive, RLS on.
**GATES (local):** `check:catalog`, `check:branches`, `check:notifications`, `check:admin`, `check:permissions`, `check:security`, `check:isolation`, `check:public`, `check:student-portal`, `check:audit-retention`, `check:people`.
**CASES TO ADD:** an owner change accepted twice or at the same moment; a center never without an Owner; every audit action has a specific sentence in EN and AR; no support row on any branch page, notice or export.
**COMMIT:** `feat(admin): catalog requests, owner change, suspend, Explore, clearer audit`

---

# BUG5: teachers and students, day to day

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** BUG5

**Note 25. A teacher adds students to his own class or session at a center**, with **no payment**.
- Find a student of that branch by **exact code or full phone**, or by name among the students he already teaches there. No browsing of the branch's students, and other centers are never searched. Or add a new student: name, phone, grade and system.
- One new permission, **"Add and remove students in own classes"**, for the Teacher role: on by default, also for existing branches, and an Owner can switch it off. Rate limited.
- Same rules as staff: seats, blocks, clashes, note 12's warnings. The branch gets a notice. The student shows as not paid, and only the branch takes the money. Audited with ids only.
- A new student goes through the branch's own writer, with its rules on phones and duplicates (GO3) and on consent (GO1). The teacher never learns anything about other centers.

**Note 26. A student's page, for the teacher:** the classes he takes **with this teacher**, with **Remove from class** (note 25's permission; it ends the enrolment from now on, past attendance and payments stay, the branch and the student are told), and for each session whether he came as **Enrolled** or **One session only**.

**Note 27. The cut, in the teacher's session details:** price, the branch's part and the teacher's part for each student. The branch's session details show it to staff who may see shares. Not to assistants, students or parents.

**Note 28. Notes on a session.** The branch's session details show **both** notes, Note for students and Note for the branch. **Only the teacher writes them** (and his co-teacher assistant, as today). Branch staff read them.

**Note 29. A student opens a session** from the schedule, calendar or class page: date, time, room, teacher, the note for students, his own status (Present, Late, Absent, Not marked yet), **the time he checked in**, and what he paid. Nothing about anyone else, never the note for the branch, never a cut. A parent sees the same for a child, only where GO3B allows.

**Note 30. Sessions tab: Requested**, as the Classes tab has: his session requests with their state, the branch's changes to answer, and Withdraw.

**Note 31. Tell whoever asked.** Every request that is accepted or declined sends a notice to the person who made it, teacher or student: class, session, reschedule, end class, enrolment, single session, revision. List which ones already do and add the missing ones. A notice only. The confirm step stays only where the branch changed something (AA14).

**Note 32. Request a class or a session** on a teacher's Branches page opens a **pop-up** instead of stretching the card. The draft survives a language or theme switch.

**OLD -> NEW allowed**
1. "A teacher never enrols or creates a student at a branch" -> "only with the new permission, in his own classes and sessions, and never with money".
2. "Staff with `session.manage` write the note for students" -> "only the teacher and his co-teacher assistant".
3. "A teacher never sees the branch's part" -> "he sees the cut of his own sessions".

**MIGRATION:** `bug5_teacher_adds_students`, additive, with the new permission for existing branches.
**GATES (local):** `check:permissions`, `check:security`, `check:isolation`, `check:teacher-portal`, `check:student-portal`, `check:enrollment`, `check:approvals`, `check:notifications`, `check:parent`, `check:assistants`.
**CASES TO ADD:** a teacher cannot reach a student by part of a name, another branch's code or another teacher's class; no money writer is reachable for him; a parent sees note 29 only where GO3B allows.
**COMMIT:** `feat(teacher,student): teachers add students, session details, requests and notices`

---

# BUG6: premium, plans and contact

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** BUG6

**Note 39. Plans and contact.** One file, `lib/plans.ts`, holds the packages, so a price changes in one place:

| Plan | 1 month | 6 months | 12 months |
|---|---|---|---|
| **Center** | EGP 1,000 | EGP 5,000 | not offered |
| **Premium teacher** | EGP 180 | EGP 800 | EGP 1,500 |

- **The first month is free for a center.** Not for a teacher.
- **A Plans section on What is KayEdu**, and a **Contact us** page. The footer of every public page links Contact us, Terms and Privacy.
- Each package has **Contact KayEdu to buy**. It opens a short form with the package already chosen: name, phone, center name (for a center), how they want to pay, when to start, how to reach them (call, WhatsApp or email), and a note.
- The form prepares an email to **kayyalisoft@gmail.com** with a clear subject and all the details. Three buttons: **Open my email app**, **Open in Gmail**, and **Copy the message**, because many PCs have no email app. Show the address as text too. KayEdu stores nothing from this form, and the page says so. Test the three buttons with the security policy on.
- Every "Premium, contact KayEdu" in the app goes to this page with the premium package chosen. Put the same address in `lib/legal.ts` as the contact email.
- `/admin/billing`: recording a premium payment offers 1, 6 and 12 months with these prices filled in, and they can still be edited. Past payments do not change.
- No online payment. No price is typed anywhere else.

**Note 40. Exams and homework are premium** (re-decides "assessments at centers stay free").
- A teacher without premium cannot create, edit, publish or copy an exam or homework, at a center or in a workspace, by page or by direct call. Nor can his assistant. The page explains it, with a link to Plans.
- **Nothing already made is lost.** What is published finishes normally for students, in-progress attempts are never cut, and he can still read results and finish grading. Drafts stay, locked. The same when premium ends.
- A paper exam session (note 33, BUG7) is free. Attaching an online exam needs premium.
- Add it to the premium features on Account, Plans and What is KayEdu.
- The seed: give premium to the seeded teachers whose exams the demo and the tests use, or move those exams to `teacher.premium`. Update the gates and e2e fixtures the same way.

**Note 41. Workspaces: 25 with premium, 100 with a yearly plan.** Both numbers on `/admin/limits`. Yearly means the current premium came from a 12-month payment, or an admin marked it yearly when granting it. Someone over the limit keeps every workspace and cannot add more. The refusal says how to get 100.

**OLD -> NEW allowed**
1. "Assessments in center classes are free" -> note 40, in `check:assessments`, `check:assistants`, `check:permissions` and `check:admin`.
2. "100 active workspaces with premium" -> "25, or 100 with a yearly plan".
3. The premium price: "one price times months" -> "the packages in `lib/plans.ts`".

**MIGRATION:** `bug6_premium_plan`, additive. Existing premium accounts: yearly if their current premium came from a 12-month payment, otherwise not.
**GATES (local):** `check:assessments`, `check:assistants`, `check:workspaces`, `check:admin`, `check:permissions`, `check:security`, `check:account`, `check:public`.
**CASES TO ADD:** every exam and homework writer refuses without premium, also by direct call and through an assistant; an attempt in progress survives premium ending; the 26th and the 101st workspace; the contact form sends nothing to our server.
**COMMIT:** `feat(premium): plans and contact, premium exams, workspace limits`

---

# BUG7: exam sessions and taking an exam

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** BUG7

**Note 33. Exam session,** beside Revision. A new session is Regular, Revision **or** Exam, only one.
- Everything works as for a revision: length, seats, booking, its own price and **its own cut**, in New session and in the teacher's request. Nobody is marked Absent automatically. Shown with an **Exam** badge everywhere a revision is, and the Revisions tab becomes "Revisions and exams".
- It is a paper exam by default. **Optionally** the teacher attaches one online exam (premium, note 40): then **only students checked in to this session** can open it, also those not enrolled in the class. The server checks this on every step, and the reveal rules do not change.
- The new enum value goes in its own migration, before anything uses it.

**Note 34. Calendar colours:** upcoming stays blue, exams are **orange**, as a new token of its own for light and dark that passes contrast and is not the amber of Late and Pending. A word or icon says it too.

**Note 35. Taking an exam.** Previous and Next float in the middle. Fix them to the **bottom** of the screen, with the time and progress always visible at the top, the question in a comfortable width, large answers to tap, a list of questions showing which are answered, and a clear last step before submitting. At 375 with the keyboard open, on a phone held sideways, on a tablet and on a PC. Change no timing, saving or grading.

**OLD -> NEW allowed**
1. "A session is Regular or Revision" -> "or Exam".
2. "An exam opens for enrolled students" -> "one attached to an exam session opens only for students checked in to it".

**MIGRATION:** `bug7_session_kind_exam` (the enum value alone), then `bug7_exam_session`, additive.
**GATES (local):** `check:one-off-sessions`, `check:assessments`, `check:assistants`, `check:student-portal`, `check:teacher-portal`, `check:approvals`, `check:public`, `check:settlements`, `check:export`.
**CASES TO ADD:** an attached exam refuses a student who is enrolled but not checked in, on every step; a checked-in student who is not enrolled can take it; no correct answer reaches the browser early; an exam session with its own cut settles correctly.
**COMMIT:** `feat(exams): exam sessions, a better exam screen, calendar colours`

---

# BUG8: private classes and the teacher's lists

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** BUG8

**Note 36. Long session lists.**
- **A workspace class:** the last finished session and the next 3, with a from-to date filter.
- **The teacher's Sessions, for branches and workspaces:** the last 3 that ended or were cancelled and the next 6, with a date filter and a class filter. The filters stay in the address.
- **Registration link:** above Students, valid for **1 day or 7 days** only. "Until the class ends" goes away for new links. A link that is already out keeps its date.

**Note 37. Workspace students, made simple.**
- The list has no Parent code, Share code or Invite again buttons. A row opens the student's page, like a branch's: details with Edit, classes with me, sessions attended, payments, homework and exams.
- **Linking happens by the phone.** The student signs up or signs in with that number, confirms it, and presses **That's me** (GO3). The parent's phone links the parent to this workspace only (GO3B). GO3 left workspaces out (D-GO3-12), and this note re-decides that: extend **That's me** and **My child** to them, with the same rules, limits and switches, instead of the invitation. Never link without her answer, and the teacher is never told whether an account exists.
- Keep "Parent code" inside a small More menu on the student's page, because GO3B tells some parents to ask for one. Codes and invitations already sent still work.

**Note 38. Teacher earnings in parts:** All together, Classes and sessions at centers, Private classes, Workbooks and codes. Each with its total, refunds taken off, and the parts add up to All exactly. Private classes also show money by payment method.

**OLD -> NEW allowed**
1. "A workspace student joins by invitation or share code" -> "also by That's me on a confirmed phone".
2. "Only a center asks That's me and My child, never a workspace" (D-GO3-12) -> "a workspace asks too, by the same rules", in `check:phone-match`, `check:parent` and `check:workspaces`.
3. "A registration link can last until the class ends" -> "1 day or 7 days; a link already out keeps its date".

**MIGRATION:** `bug8_workspaces` only if needed, additive.
**GATES (local):** `check:workspaces`, `check:phone-match`, `check:parent`, `check:analytics`, `check:teacher-portal`, `check:assistants`, `check:isolation`, `check:security`.
**ALSO (approved 27 Dec):** rename the one workspace test that BUG1B proposed, as written in the log under "Needs your approval". The test itself does not change. BUG1B's choice stays too: a correction counts on the money's own day in Analytics.
**CASES TO ADD:** GO3's attack cases with a workspace as the attacker, all refused: a premium teacher who types someone's number opens nothing outside his own workspace; the teacher gets the same answer whether or not an account exists; codes and invitations already sent still work; the earnings parts add up to All.
**COMMIT:** `feat(workspaces): simpler students and sessions, earnings in parts`

---

# BUG9: logo, home screen and account tabs

- **MODEL:** Opus · **EFFORT:** high · **ID:** BUG9

## START
Look in `brand-source/` for `KAYEDU-logo-transparent`, `KAYEDU-horizontal-transparent` and `KAYEDU-logo-light-mode`. If one is missing, do everything else, leave that place as it is, and say so first in your report.

**Note 42. The logo.** Use `npm run brand:import` and extend it where needed.
- **The background decides, not the theme**: on dark or navy, `KAYEDU-logo-transparent`; on white or light, `KAYEDU-logo-light-mode`. So each switches with the theme wherever the background does. The navy plate goes away.
- **Explore, top left:** the logo fills the height of the bar, clearly bigger than now.
- **Admin, and every menu with no branch of its own:** `KAYEDU-horizontal-transparent`, big, across the top of the navy sidebar. The narrow sidebar uses the icon.
- **Icons (browser tab, phone, "Powered by KayEdu"):** the **full logo**, not the cap alone, centred in a square. The phone icon needs a solid background. Produce 16, 32, 48, 180, 192 and 512.
- Never stretch, redraw or recolour. A branch keeps its own logo, and the ID card stays without KayEdu's. Update `docs/11`.

**Note 43. Put KayEdu on the home screen.** In Account, for every role: **Add to home screen**. Chrome, Edge and Android open the browser's own install window. iPhone and iPad show the short steps for Safari. Already installed: say so. Other browsers: explain simply. Add the web manifest (name, icons from note 42, colours, opens at the person's home, EN and AR). No service worker, and nothing works offline. The security policy, the language redirect and the sign-in check must all let the manifest and its icons through, also for a guest.

**Note 44. Account in tabs:** Profile, Security, Family, Study, Teacher, Assistants, Premium and so on. Show only the tabs the person has. The tab stays in the address, Back works, and old links to a section open the right tab. On a phone the row of tabs scrolls sideways or becomes a menu. Unsaved typing asks before leaving a tab.

**OLD -> NEW allowed**
1. `check:design` lines about the logo's files, sizes and plate.

**MIGRATION:** none.
**GATES (local):** `check:account`, `check:public`, `check:permissions`.
**CASES TO ADD:** every old link to an Account section opens the right tab; a person never sees or opens a tab that is not theirs.
**COMMIT:** `feat(app): the new logo, add to home screen, account in tabs`

---

# BUG10: the center's Schedule page

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** BUG10

## GOAL
Someone calls the center: "Are you free on Sunday at 5?" The person at the desk opens one page and answers in five seconds. The same page shows how the week looks.

## READ FIRST
`docs/04` (tokens, §6, §15, §18, §19), the AA14 opening hours and `roomAvailability`, BUG2's busy rooms and "Free from", `lib/db/slot-conflicts.ts` (`loadSessionOccupancy`), `lib/branch-hours.ts`, the teacher's Calendar, `components/shell/nav.ts`, `scripts/lib/expected-nav.ts`.

## THE PAGE
**Schedule**, in the center's sidebar just above Sessions, with the Sessions page's permission. One branch at a time: under Whole Management it asks for a branch, as Sessions does. Nine days: **yesterday, today and the next 7 days**, in the branch's own timezone.

**1. The week, on top.** One row for each day, all nine on one screen at 1366x768.
- Each row has the day and date, the opening hours, the number of sessions, and **one bar across the day's hours**. The bar shows how busy the rooms are: empty when every room is free, stronger as rooms fill, and clearly **Full** when none is left. Words back up the colour: "4 of 5 rooms free".
- **Yesterday is dimmed** but still readable (contrast AA). Today stands out, with a line at the time now, and the hours already gone are quiet.
- A closed day, a holiday and a pause each say so in the row, with the holiday's name.
- Hovering, focusing or tapping a part of the bar gives the time and the free rooms by name.
- Selecting a day opens it below. Today is open at the start. The day stays in the address.

**2. The chosen day, below.** A room-by-time grid: one lane for each active room, with its seats, and time across.
- Each session is a block: time, class or title, teacher, and seats taken ("18 of 24"). Regular, Revision and Exam look different, with the colours and badges they have elsewhere (BUG7). Live, finished and cancelled look different too; cancelled ones are hidden until asked for and never take a room.
- A session that uses two rooms is drawn in both lanes. One with no room goes in a **No room yet** lane, so nobody misses it.
- **The free gaps can be seen and pressed.** A gap of 30 minutes or more says "Free 2:00 to 5:00". Someone who may create sessions presses it, and New session opens with the branch, room, date and time filled in. A past gap cannot be pressed.
- Outside the opening hours is gray. With no hours set, show 8 AM to 10 PM, wider if a session needs it.
- Pressing a session shows a small card with its main facts and **Open session**. No student names, phones or money on this page.
- **Things to look at** sits above the grid, only when there is something: a room or teacher booked twice, a session with no room, a session outside the hours. Each one links to the session.
- Whoever answers requests also sees waiting class and session requests as **dashed** blocks, "Asked for", with a switch to hide them. They never count as busy.

**3. Find a free time.** A small panel beside the week.
- "How long?" (30 minutes to 4 hours, 2 hours at first), "How many students?" (optional), and "Which teacher?" (optional). It lists the next free times in these nine days, grouped by day: "Sunday, 2:00 to 6:00 PM, Room 1 (24 seats)". With a teacher chosen, times when that teacher is busy **at this branch** are left out. Linked rooms count as one bigger room when a single room is too small.
- Pressing a result opens New session, filled in. Without that right it only shows the time.
- **Copy free times** makes a clean text to paste in WhatsApp, in the page's language, for one day or the whole week. It has days, times and seats, and never a class, a teacher or a student.

**4. Small helpers.**
- Filters for teacher and room, kept in the address. A filter never makes a busy room look free.
- **Print the week**: A4 landscape, for the wall, with days, times, rooms, classes and teachers.
- "Updated at 4:32 PM" with **Refresh**. No polling and no timer that asks the server.
- On the Dashboard, one link beside today's sessions: **See the week**.

**On a phone:** a strip of nine days at the top, with how busy each is, then the chosen day as a list by time with the free gaps between the sessions. Never a sideways scroll of the page. Find a free time opens as a sheet.

**In Arabic** the time runs from right to left, and the clock numbers still read correctly.

**Make it look good.** This is the page an owner will show to other owners. Calm surfaces, clear blocks, few borders, the design system's tokens only. Use motion as `docs/04` allows. Empty states are friendly and useful: no rooms yet links to Settings, and a free day says "Nothing booked. All 5 rooms are free."

You may add one or two ideas of your own if they help answer "when are we free?". Log them. No dragging of sessions, no month view, nothing for teachers, students or parents.

## RULES
- **One answer to "is this room free?"** Use the same source as the clash check and BUG2. A gap this page calls free must save with no room warning, and a busy time must give one. Write no second implementation.
- **Fast.** The nine days come from a fixed, small number of database questions, whatever the number of days, rooms or sessions. Log it. Load the chosen day without asking the server again.
- Times are the branch's wall-clock times. Test the days when Egypt changes its clock.
- Everything filtered by `centerId`. No other branch is read, and the page never hints that a teacher is busy somewhere else.
- A keyboard and a screen reader can use the week, the grid and the gaps. Colour is never the only sign.

## LOOK AT IT
For this prompt only, you may open the built app in a **headless** browser, on a throwaway local database with made-up sessions. Look at it with 1, 5 and 12 rooms, an empty week and a very busy one: 375, 768, 1366 and 1920 in English, 375 and 1366 in Arabic and in dark. Fix what looks wrong, and look again.

## OLD -> NEW allowed
1. The center's menu in `scripts/lib/expected-nav.ts`, `check:permissions` and the e2e menu tests: gains **Schedule** for every role that has Sessions. Nothing else changes.

**MIGRATION:** none. If the page is slow without an index, propose it in the log.
**GATES (local):** a new `check:schedule` (register its fixtures), `check:rooms`, `check:one-off-sessions`, `check:permissions`, `check:isolation`, `check:visibility`, `check:branches`, `check:approvals`.
**CASES TO ADD:** every gap the page calls free passes the real New session check with no warning, and five minutes longer gives one; combined rooms; a session with no room; a cancelled and a rescheduled session free their room; closed day, holiday, pause, special hours; today counts only from now; a teacher or room filter does not change what is free; a receptionist without the right to create sessions; another branch by a direct address; the copied text holds no name.
**E2E (written, not run):** a manager finds a free time on another day and creates the session from it.
**DOCS:** besides the usual, `docs/04` gets a section for this page. In `docs/05` and `docs/10`, mark the offline desk **not planned** (founder, 27 Dec 2026). Remove no code: the "one form, one record" table is used every day.
**COMMIT:** `feat(schedule): the center's week, free rooms and free times`

---

# BUG-FINAL: one full check of the batch

- **MODEL:** Opus · **EFFORT:** high · **ID:** BUG-FINAL
- Run after BUG10 is committed and the founder has finished his walk-through and its fixes. **Nobody changes code while it runs.** It takes hours. Leave the PC on.

## READ FIRST
`docs/staging.md`, GO-FINAL in `docs/GO-batch.md` and its report in `docs/batch-GO-log.md`, `docs/batch-BUGS-log.md`.

## BEFORE YOU START THIS PROMPT (the founder)
1. All BUG migrations are on staging (every prompt applied its own).
2. **You wipe staging yourself**, by `docs/staging.md` §7, up to and including `db:wipe-dev`. It asks you to type the staging ref, so an unattended run cannot do it. Do not seed.
3. Use a cable, not Wi-Fi. Start in the morning.

## PERMISSION
Claude Code may seed STAGING once. Before it, print the target and check that it is the ref in `.env.staging` and not the one in `.env`. If it does not match, or staging is not empty, stop. **Dev is never wiped, seeded or tested.**

## STEPS
Do GO-FINAL's STEPS 1 to 7 again, on this batch's code: static checks, migrations, `check:rls`, seed staging (the founder has wiped it), `seed:verify`, `check:all` alone, then e2e against a production build, one spec file at a time. Follow `docs/staging.md` "Running it from Cairo (GO-FINAL)": `check:all` takes about 3 and a half hours and **must not cross midnight in Cairo**, and `student.spec` gets 2 workers. Include every spec this batch wrote. A failure is an **app bug** (fix it), an **old test** (fix it, and list OLD -> NEW if it is protected) or the **connection** (run it again). Never loosen a test to make it pass. Finish with one clean e2e run.

## REPORT, at the top of `docs/batch-BUGS-log.md`
- Real numbers: passed, failed, skipped and why, not run.
- One table of all 44 notes, BUG1B and BUG10: done, partly or not done.
- Bugs found and fixed, and everything that needs approval.
- The **20 most useful manual checks**, the money ones first.
- A plain answer: is it ready for a demo, and what is still missing for a real center?

**COMMIT:** `test(bugs): full check on staging, fixes`
