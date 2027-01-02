# KayEdu — Dev accounts (demo seed)

> Every account the demo seed (`npm run db:seed`, `prisma/seed.ts`) owns in Supabase Auth. **All fictional, all on one reserved domain: `@example.com` by default, or whatever `SEED_EMAIL_DOMAIN` says in your `.env`** (the table below is regenerated for the configured domain by `npm run seed:docs`). The password of every one is the value of **`SEED_PASSWORD`** in your `.env` (≥ 6 characters, never committed, never printed by any script) — **except the platform admin**, whose password is **`SEED_ADMIN_PASSWORD`** (≥ 6 characters and different from `SEED_PASSWORD`; SEC-2a, D-21). Sign in at `/en/login` or `/ar/login`.
>
> **Language (Y1, D-Y01):** every seeded account is English — `User.locale` is `en`, set explicitly (the schema default is now `en` too) — so signing in lands at `/en/...` for all of them. Switching the language while signed in saves the choice to that account, and the next sign-in follows it. `npm run seed:verify` checks it.
>
> **Names (Z12, D-Z12):** every seeded and generated person has **two names** — the English one listed here and its Arabic spelling (`prisma/seed-data/names.ts`: generated people draw a matching pair; named accounts take theirs from `arabicNameFor`, so Mona El-Sayed is منى السيد). Arabic pages show the Arabic name, English pages the English one; search finds either. Branch records, parent contact names, workspace students and the declared parents of family invitations carry both. Before Z12 every tenth generated student was written in Arabic script *instead* of English; now nobody is — each has both. `seed:verify` checks it ("Z12 — every seeded person has a name in English and in Arabic").
>
> The blueprint these come from is `prisma/seed-data/plan.ts` — `npm run seed:verify` checks this file lists every account in it, at the configured domain.

## Demo tour (SEED)

**Bright Path Center (مركز الطريق المشرق)** is there only to be shown: two branches, **Maadi** (busy) and **Heliopolis** (smaller), with three months behind them and three weeks ahead. Everybody in it is invented. Every account has the seed's password (`SEED_PASSWORD`).

- **"Today" is the day the seed first ran.** That day has finished, running and coming sessions at whatever hour the seed ran. A day later the past is still full, but "today" is quieter. For a demo, wipe and seed again the same morning (`docs/staging.md` §7), then sign in.
- **On Friday** the branches have revisions and one-time sessions only, as real centers do. A demo on any other day looks fuller.
- **Never open or call a number.** They are written `0159 00x xxxx` so that no real person should have one, but nobody can promise that. Do not send the WhatsApp messages the app prepares.
- The older world (Center 60, Al Nokhba Academy, the two workspaces) is unchanged and described below the tour.

### Ten minutes, for the owner of a center

| Minute | Sign in as | Open | Say and show |
|---|---|---|---|
| 0–1 | `owner.demo` (Tarek Mansour) | **Dashboard**, Maadi | Today's sessions, who came, what was collected, the branch's part of it |
| 1–2 | | Switch to **Whole Management** → **Analytics** | Both branches added up. Then *Money by payment method*: cash, InstaPay and wallet, in and out |
| 2–4 | `receptionist.demo` (Rasha Fahmy) | **Reception desk** → a running session | Check a student in, take a payment, sell "Physics: 400 solved problems" in the same window |
| 4–5 | | **Reception desk** → Karim Darwish's Physics, Grade 12, later today | It asks for "Homework 5: before the next lesson". Check in somebody who did not do it: the desk is warned, and decides |
| 5–6 | `owner.demo` | **Schedule** | The week by room: what is free, and a very full day in the next days |
| 6–7 | | **Settlements** | What each teacher is owed for each session, and *Pay teacher* with its printed slip |
| 7–8 | | **Follow up** → Adam Rizk | This student stopped coming, and did not answer twice. *Contact* prepares the message to the parent; do not send it |
| 8–9 | `parent.demo` (Hoda Khalil) | **Schedule**, **Exams & homework** | Three children, Malak, Ziad and Farida, one of them at both branches. The bell tells about an absence |
| 9–10 | `teacher.demo` (Karim Darwish) | **Dashboard** → **Earnings** | What the teacher sees: their own sessions, exams and money, never the branch's |

### Everything, account by account

**The center's side**

| Sign in as | Page | What to look for |
|---|---|---|
| `owner.demo` | Dashboard, Whole Management | Maadi, Heliopolis, and both together |
| | Analytics | Any period up to three months back. *Discounts*, *Corrected payment methods*, *Money by payment method* |
| | Sessions | A finished one of Karim Darwish's Physics, Grade 12 · Egyptian National: late, absent, a void, a refund, a book sold, notebook homework |
| | Sessions, by name | "Open day: physics by experiment" and "Robotics evening" (one-time, with fast names); "Mock exam in the hall" sits on an exam session on a Friday |
| | Schedule | The next three weeks, one very full day, one day with special hours, one holiday |
| | Approvals | A new class (Hala Mekky), new sessions (Mina Gerges, Rania Helmy), moving a session (Dina Moussa, Hanan Osman), a cancellation (Omar Shehata), ending a class (Wael Metwally), bringing private students (Hesham Bakr). One waits for the teacher's answer (Karim Darwish). *Enrollments*: Yassin Shawky, Adam Rizk and others wait for a place |
| | Classes | 24 at Maadi, 12 at Heliopolis. One Physics class of Grade 12 is Wael Metwally's, one is Karim Darwish's |
| | Students → Yassin Shawky | Four classes, payments, results, *Report for the parent* |
| | Students → Salma Fekry | A private student of Sameh Lotfy: the badge, "Linked", and no phone |
| | Students, not active | Amr Reda, Ziad Wagdy, Hassan Badawy and three more: out of every class. On any active student, **Deactivate** says first what it ends |
| | Follow up | Adam Rizk stopped coming; Jana Salah does not do the homework. Each row says what was tried before. In *Contact*, **Will not come** then offers the student's classes |
| | Teachers | Ratings. Hisham Ezzat was added with a name only, by a quick session |
| | Expenses, Refunds | Rent, salaries, paper; refunds with their reasons |
| | Settlements | Paid ones, some with two methods, and the sessions still to pay |
| | Settings → Payment methods, at Heliopolis | InstaPay is first, so every money form there starts on it; Maadi starts on Cash. *Move up* and *Move down* change it |
| | Workbooks, Codes | "Arabic grammar pocket book" ran out; "Online codes: electricity revision" are code cards |
| | Audit trail | Who did what. KayEdu's own visits are never shown here |
| | Settings | Rooms, opening hours, payment methods, terms, what the branch teaches (with three requests to KayEdu's catalog: one waits, one was sent back with a question, one was refused), *Users & roles* with an invitation not yet accepted, the export of all data |
| `manager.demo` | the same, Maadi only | What a manager has without the owner's own settings |
| `receptionist.demo` | Reception desk, Fast attendance, Follow up | The front desk only: no analytics, no settlements |
| `accountant.demo` | Dashboard, Analytics, Expenses, Workbooks | Money only: no students, no check-in |

**Teachers and assistants**

| Sign in as | Page | What to look for |
|---|---|---|
| `teacher.demo` (premium for a year) | Dashboard, Sessions, Calendar | Both branches and a private class in one week |
| | Exams & homework | Open now: "Quick test: circuits". Essays to mark: "Waves: exam with an essay". Results hidden: "Motion: monthly exam". Ahead: "Final revision exam". A draft: "Magnetism (still writing it)" |
| | Exams & homework | Needed to enter: "Homework 7: do it before you come" (some let in anyway, two not) |
| | Workspaces → Karim's Physics | Two classes, 22 students, their own workbook, a registration link |
| | Earnings, Settlements, Codes | Three months, by branch and by kind |
| | Assistants | Nourhan Taha (Co-teacher) and Mazen (marks only), and one code nobody used |
| | Approvals | One request the branch changed waits for an answer; one was refused |
| `teacher.free` (Hanan Osman, no premium) | Exams & homework, Workspaces | What a teacher without premium reads there; notebook homework still works |
| `teacher.private` (Sameh Lotfy, premium) | Students → Private students | 39 in two classes, with the teacher's own copy of each contact. One more has become the center's own since |
| `assistant.demo` (Nourhan Taha) | Home → Karim Darwish | Works for Karim: classes, exams, essays to mark, the workspace |

Noha Younes (no sign-in) shows the other side: their premium ended, the ten private students still come, and no new one can be added. Look from `owner.demo` → Teachers.

**Students and parents**

| Sign in as | Page | What to look for |
|---|---|---|
| `student.demo` (Yassin Shawky) | Schedule, Classes, Exams & homework, Performance, Discover, My requests | Four classes; "Quick test: circuits" to take; results that are out, and one that is not; a request for Arabic that waits |
| `student.private` (Salma Fekry) | the same | Brought by a teacher: one class, their results, one booked revision |
| `student.joining` (Omar Fawzy) | Home, Account | A new number the branch still has not got, and "Is this you?" about a record at Maadi. Both show only where phone codes and `SIGNUP_PHONE_AUTOLINK` are on |
| `parent.demo` (Hoda Khalil) | Schedule, Classes, Exams & homework, Performance, the bell | Choose Malak, Ziad or Farida at the top. Farida studies at both branches |

**KayEdu's side**

| Sign in as | Page | What to look for |
|---|---|---|
| `admin` | Subscriptions | Bright Path pays every month; the last payment has a proof to look at. "Step Ahead Center" is on its free trial. Teachers whose premium ends soon (Hesham Bakr) |
| | Branches → Maadi; Owners | An owner change that waits for `owner.next.demo` to accept |
| | Watch | Thirty days of phone codes, sent and refused, by reason |
| | Platform, Catalog, Audit trail | The platform's totals, now with Bright Path in them; three requests for the catalog |

**What is not in it:** no photos or logo for Bright Path; no changed KayEdu price and no offer (that would change the platform for everybody); the proof of payment is a note, not a picture.

## Accounts

<!-- accounts:start -->
| Email | Person | Role | Centre |
|---|---|---|---|
| `admin@example.com` | Sherine Abdelhamid | Platform admin (Super Admin) | — (whole platform) |
| `owner.center60@example.com` | Tarek Hegazy | Owner (organization level — both branches) | Center 60 — Downtown |
| `manager.downtown@example.com` | Hala Mostafa | Manager | Center 60 — Downtown |
| `receptionist.downtown@example.com` | Mina Gerges | Receptionist | Center 60 — Downtown |
| `accountant.downtown@example.com` | Ehab Lotfy | Accountant | Center 60 — Downtown |
| `receptionist.former@example.com` | Sameh Adly | Receptionist (deactivated — try Remove on Users & roles) | Center 60 — Downtown |
| `manager.nasrcity@example.com` | Wael Shaker | Manager | Center 60 — Nasr City |
| `receptionist.nasrcity@example.com` | Noha Fouad | Receptionist | Center 60 — Nasr City |
| `accountant.nasrcity@example.com` | Samar Khalil | Accountant | Center 60 — Nasr City |
| `owner.nokhba@example.com` | Hisham Badawy | Owner | Al Nokhba Academy |
| `receptionist.nokhba@example.com` | Rasha Younes | Receptionist | Al Nokhba Academy |
| `owner.onboarding@example.com` | Mervat Salah | Owner | Al Amal Learning Hub (ONBOARDING) |
| `owner.suspended@example.com` | Kamal Osman | Owner | Future Skills Academy (SUSPENDED) |
| `teacher.shared@example.com` | Hesham Mansour | Teacher | Center 60 — Downtown + Center 60 — Nasr City |
| `teacher.downtown@example.com` | Mona El-Sayed | Teacher | Center 60 — Downtown |
| `teacher.nasrcity@example.com` | Salma Reda | Teacher | Center 60 — Nasr City |
| `teacher.crossorg@example.com` | Mahmoud Gaber | Teacher | Center 60 — Nasr City + Al Nokhba Academy |
| `teacher.new@example.com` | Walid Ashour | Teacher (no centre yet — requests to teach) | — |
| `student.downtown@example.com` | Youssef Hassan | Student | Center 60 — Downtown |
| `student.both@example.com` | Farida Salah | Student (studies at both organizations) | Center 60 — Downtown + Al Nokhba Academy |
| `student.nasrcity@example.com` | Mariam Ibrahim | Student | Center 60 — Nasr City |
| `student.new@example.com` | Omar Metwally | Student (no centre — has a pending reservation) | — |
| `parent.family@example.com` | Hanan Kamel | Parent (2 linked children) | Center 60 — Downtown + Nasr City |
| `parent.nokhba@example.com` | Ashraf Salah | Parent (one child at two branches) | Al Nokhba Academy + Center 60 — Downtown |
| `teacher.premium@example.com` | Amira Soliman | Teacher, premium (Downtown class + a personal workspace) | Center 60 — Downtown + workspace “Premium Physics” |
| `teacher.expired@example.com` | Khaled Fawzy | Teacher, premium lapsed (workspace only, read-only) | workspace “Chemistry Circle” |
| `assistant.premium@example.com` | Laila Hamdy | Assistant of teacher.premium (Full) | — (works at Downtown and in the workspace) |
| `assistant.checkin@example.com` | Bassem Naguib | Assistant of teacher.premium (Custom: check-in + payments) | — (works in the workspace “Premium Physics” only) |
| `student.workspace@example.com` | Seif Ragab | Workspace student (linked by invitation) | workspace “Premium Physics” |
| `student.invited@example.com` | Malak Ezzat | Student (with a pending workspace invitation) | Center 60 — Downtown |
| `multi.experience@example.com` | Rami Wahba | Teacher + student + parent (the role switcher) | Center 60 — Downtown (+ student.new's parent) |
| `user.banned@example.com` | Tamer Fathy | Banned account (sign-in shows only “Your account is suspended”) | — |
| `owner.demo@example.com` | Tarek Mansour | Owner (both branches) — demo center | Bright Path — Maadi + Heliopolis |
| `manager.demo@example.com` | Mona Sabry | Manager — demo center | Bright Path — Maadi |
| `receptionist.demo@example.com` | Rasha Fahmy | Receptionist — demo center | Bright Path — Maadi |
| `accountant.demo@example.com` | Sherif Wagdy | Accountant — demo center | Bright Path — Maadi |
| `teacher.demo@example.com` | Karim Darwish | Teacher, yearly premium (busiest, both branches, full workspace, two assistants) — demo center | Bright Path — Maadi + Heliopolis + workspace “Karim's Physics” |
| `teacher.free@example.com` | Hanan Osman | Teacher without premium — demo center | Bright Path — Maadi |
| `teacher.private@example.com` | Sameh Lotfy | Teacher, premium, with private students — demo center | Bright Path — Maadi |
| `assistant.demo@example.com` | Nourhan Taha | Assistant of teacher.demo (Co-teacher) — demo center | — (works for Karim Darwish) |
| `student.demo@example.com` | Yassin Shawky | Student (four classes) — demo center | Bright Path — Maadi |
| `parent.demo@example.com` | Hoda Khalil | Parent (three children) — demo center | Bright Path — Maadi + Heliopolis |
| `student.private@example.com` | Salma Fekry | Student a teacher brought (private, linked) — demo center | Bright Path — Maadi |
| `student.joining@example.com` | Omar Fawzy | Student with a new number and an “Is this you?” question — demo center | Bright Path — Maadi + Heliopolis |
<!-- accounts:end -->

## What each should see

Navigation is gated on the stored permission matrix (`PermissionGrant`), with each item showing on exactly the permission its page asserts (docs/02 §6.2). A freshly provisioned centre carries the baseline from `provisionCenterBaseline`, so:

| Role | Sidebar |
|---|---|
| Owner / Manager | Dashboard · Reception desk · Schedule (BUG10) · Sessions · Approvals · Classes · Students · Follow up (ADD3) · Teachers · Analytics · Expenses · Refunds · Settlements · Workbooks · Codes · Audit trail · Settings |
| Receptionist | Dashboard · Reception desk · Schedule (BUG10) · Sessions · Students · Follow up (ADD3) · Workbooks · Codes |
| Accountant | Dashboard · Analytics · Expenses · Workbooks · Codes |
| Teacher (with a branch; premium or not — premium does not change the nav) | Dashboard · Sessions · Calendar · Students · Classes · Branches · Exams & homework · Approvals · Earnings · Settlements · Workbooks · Codes · Assistants · Workspaces · Centers profile (Z9; was "Profile") — **Workbooks** and **Codes** show only to a teacher who has a workbook or a codes product (Y13/Z7: `teacher.downtown`, `teacher.shared`; not `teacher.nasrcity`) |
| Teacher with only a workspace (`teacher.expired`) | Workspaces · Calendar · Exams & homework · Earnings · Assistants · Branches |
| Assistant, Full (`assistant.premium`) | Home · Exams & homework · Classes · Workspaces · Requests · Overview · Earnings |
| Assistant, custom check-in + payments (`assistant.checkin`) | Home · Workspaces |
| Student | My schedule · My classes · Calendar · Exams & homework · Discover · My requests |
| Parent | My schedule · My classes · Calendar |
| Platform admin | Branches · Platform · Catalog · Teachers · Users · Owners · Watch · Audit trail · Billing · Announcements · Limits (Z11) |
| Deactivated staff member (`receptionist.former`, Y2) | No sidebar: no branch resolves, so sign-in lands on the hub's empty state; the bell holds "You no longer have access to Center 60 — Downtown." Downtown's **Users & roles** lists the row with **Activate** and (Owner only) **Remove** |
| Banned account (`user.banned`, Y19) | No sidebar: every page is "Your account is suspended" with the reason and **Sign out** |
| A new Owner from the dev invitation (`owner.invited`, Y3 — no account until you register from the link) | After registering: the Owner sidebar above, at Al Amal Learning Hub (ONBOARDING) |
| Several experiences with a default view (`multi.experience`, Y3) | Sign-in lands on the **teacher** sidebar (its default); the role switcher reaches Student and Parent |

The lists are the hand-written oracles in `scripts/lib/expected-nav.ts` (`EXPECTED_CENTER_NAV`, `EXPECTED_TEACHER_NAV`, `EXPECTED_WORKSPACE_ONLY_TEACHER_NAV`, `EXPECTED_ASSISTANT_NAV`, `EXPECTED_STUDENT_NAV`, `EXPECTED_PARENT_NAV`, `EXPECTED_ADMIN_NAV`), shown here with their English labels (`messages/en.json` → `Nav`); `seed:verify`, `check:permissions`, `check:admin` and `e2e/navigation.spec.ts` read them.

`owner.suspended@example.com` resolves no centre at all and is sent to the select-centre screen's empty state; `owner.onboarding@example.com` signs in normally. A parent with a linked child lands on `/parent` (SYS — the select-centre hub used to tell them they were not connected to a branch); `teacher.new@example.com` lands on the hub, whose "Find a branch to teach at" leads to the directory, and any `/teacher/*` URL sends them there directly. `npm run e2e` (SYS) signs in as these accounts and checks each row of this table.

## The world behind them

- **Organization "Center 60"** — two branches, **Downtown** (centre data window **30 days**, teacher window 30) and **Nasr City** (centre window **60 days**, teacher window 30, a styled ID card). One org-level Owner; per branch a Manager, Receptionist and Accountant; six teachers at Nasr City and **eight at Downtown** (Hesham Mansour teaches at both; Mahmoud Gaber also teaches at Al Nokhba; X1 adds teacher.premium and multi.experience at Downtown); five rooms each with two joinable pairs (Downtown also has the **Studio**, Y6); **77 student records and 13 classes at Downtown** (X1 adds teacher.premium's class and its new students, Y6 Arabic · Grade 10 and 20 Grade 10 students, Y17 English · Grade 11), **45 students and 10 classes at Nasr City** (counts from the Y24 dry run's `seed:verify` section 7). Downtown has a custom payment method ("Bank transfer").
- **Opening hours (AA14)** — Downtown: Saturday to Thursday 10:00–22:00, Friday 14:00–22:00, and one special day about a week after the seed day (12:00–20:00). No other branch has any, so nothing is restricted there. A few seeded Downtown sessions fall outside these hours; that is expected, because hours never touch a session.
- **Branch limits (F1, U5)** — Center 60 may have **3** branches (it has two, so the platform admin can add one more at **Branches → Add to an existing center**; a fourth is refused until the limit is raised at **Branches → Centers & branch limits**). Al Nokhba Academy and both test centres have a limit of **1** and are at it. Re-running the seed puts these limits back. Since U5 **no centre account can add, edit, pause or delete a branch** — there is no Settings → Branches; the platform admin does all of it from `/admin/centers/[id]` and `/admin/organizations/[id]`.
- **Organization "Al Nokhba Academy"** — one smaller branch (20 students, 4 classes): the isolation test bed. Farida Salah studies here *and* at Downtown.
- **Two sign-in test centres** — Al Amal Learning Hub (ONBOARDING) and Future Skills Academy (SUSPENDED), one staff account each.
- **Catalog** — three education systems (Egyptian National, American, IGCSE), 19 grades and **11 subjects, each once**, linked to the grades that teach them (71 subject–grade links — Mathematics alone to 14 grades across the three systems), all bilingual (U3).
- **History** — the last five weeks of closed sessions (≈ 80% present, 10% late, 10% absent; payments over Cash / InstaPay / Vodafone Cash and the custom method; a few live absent-switch voids; one auto-closed, one cancelled session per branch), then **today, relative to when you ran the seed**: a live session (started earlier today, not ended), upcoming sessions, a one-time session, an extra session and one rescheduled session.
- **Money and workflow** — settlements (Y12: every closed session up to eight days ago paid per session, the last seven days unsettled, and one legacy APPROVED period per Center 60 branch — see **Settlements (Y12)**), expenses in Rent / Salaries / Utilities / Supplies / Marketing, ratings inside the last seven days (the three signed-in students' own sessions are left unrated so the pop-up appears), reservations (pending, confirmed, and rejected inside the 7-day cooldown) and teacher change requests (NEW_CLASS, NEW_SESSION, and a zero-centre teacher's request to teach).
- **Not signed-in people** — about 130 students (Y6 added 20 Grade 10 students at Downtown), parents' phone numbers and the other teachers are real rows with no login. Their emails are `@example.com` too and mean nothing.
- **Phones** are stored in E.164, `+201XXXXXXXXX` (010 / 011 / 012 / 015), produced through `lib/phone.ts`, and shown as `+20 1XX XXX XXXX`; you can search by any spelling (`0101…`, `+20 101…`); no photos exist (`photoUrl` is empty).

## Bookable classes — single-session attendance (F6, seeded since U3)

Three existing term-long classes take single-session bookings. Each has sessions every week of the coming two weeks and enrolled students, so its seats are partly used. Book from **Discover → the class → Upcoming sessions** with a student who is **not** enrolled in it (an enrolled student is refused as already enrolled).

| Branch | Class | Booking | Test with |
|---|---|---|---|
| Center 60 — Downtown | **English · Grade 6** (Karim, Wednesdays 16:00–17:30) | **Instant** (only the room's seats limit it) | `student.nasrcity@…` (Mariam) |
| Center 60 — Downtown | **English · Grade 10** (American, Karim, Thursdays 17:00–19:00) | **Instant** (only the room's seats limit it) | `student.nasrcity@…` (Mariam) |
| Center 60 — Nasr City | **Mathematics · Grade 12** (Hesham, Sundays 15:00–17:00) | **Needs approval** — the booking waits in Nasr City's Approvals and Hesham's own queue | `student.downtown@…` (Youssef); approve as `manager.nasrcity@…` or Hesham, `teacher.shared@…` |

There is no separate cap on bookings since BUG2 (D-BUG2-8): only the seats count. `seed:verify` asserts the three classes and their modes, that each has sessions in the coming two weeks, and that its enrolments leave seats free.

## Family links and the two dev parent codes (F3)

Parents are linked to children by one-time codes (`docs/00-master-product-spec.md` §5.1 "Parent role & portal"). The seed links them through the real code paths, and leaves **two waiting codes** with fixed, **dev-only** plaintexts so a tester can link a parent by hand. Every other code is random, shown once and stored only as its hash — these two are known only because this file prints them.

| Code | What it is | Use it to test |
|---|---|---|
| `SEED-PRNT` | **Farida Salah's** (`student.both@…`) own invitation for a second parent, "Nadia Salah" (a student invitation) | Sign up a new account (not a student), open `/en/family/join#SEEDPRNT` and link — Farida then appears at both her branches, because the invitation is her own (GO3B). Farida's Account → Family shows it as waiting until then. |
| `SEED-BRCH` | **Center 60 — Downtown's** printed code for **Mazen Kamel**, who has no login (a branch code) | The same, at `/en/family/join#SEEDBRCH` — a code for a student with no account. It opens Downtown only (GO3B). Downtown's student page for Mazen shows it waiting ("ending CH"). |

- **`parent.family@…`** (Hanan Kamel) — two linked children: **Yara** (Downtown, by Yara's own invitation) and **Ziad** (Nasr City, by Nasr City's printed code). Mazen's code is the waiting one above.
- **`parent.nokhba@…`** (Ashraf Salah) — one child, **Farida**, linked by her own invitation; she studies at Al Nokhba **and** Downtown, so both appear in the child selector. *(GO3B: before, this link was Al Nokhba's printed code, which now opens Al Nokhba only. A database seeded before GO3B shows Ashraf Al Nokhba alone until it is seeded again.)*
- On a database that had the old verified `ParentLink`s, the F3 migration already copied them into family links (shown as "Linked before codes"); the seed then leaves those links as they are.
- **At most 2 parents (BUG3).** Farida has one parent and one waiting invitation, so both her places are in use: **Invite a parent** is off until the code is used, cancelled or replaced. No seeded child has more than two.
- Each code works **once**. After one is used, re-running the seed reports it as `ACCEPTED`; to test again, use the student or branch screens to make a fresh code. **Never** seed these codes into a production project (the seed refuses one anyway).

## Premium, assistants and workspaces (W6–W10, seeded since X1)

The seed's X1 phase (`prisma/seed-data/w-world.ts`) builds this through the W writers, after the branches, their history and the families. **Only `teacher.premium` and `teacher.expired` are ever premium in the seed**; `teacher.downtown` (the free teacher, and the e2e premium target), `teacher.shared` and every other seeded account never are.

| Account | What it shows | Try |
|---|---|---|
| `teacher.premium@…` (Amira Soliman) | Premium for 12 months from the **first day of the seeded history** (45 days before the seed run, so it covers the workspace's back-dated history and exams; AA-FINAL) — one recorded **premium payment** (Y21: `recordPremiumPayment`, which grants premium through the W6 writer). A TEACHER at **Downtown**, teaching **Physics · Grade 11** (Thursdays 15:00–16:30, Lab, **FIXED 30 EGP** of 150 EGP — the branch cut, from tomorrow on; no history and no money, so Downtown's analytics and settlements are unchanged), and the owner of the workspace **"Premium Physics"**. The teacher nav is the same as any teacher's. | Workspaces → Premium Physics: Classes, Students, Sessions (today's live one), Workbooks and Codes (Z8), Settings; Assistants (two linked, one waiting invite); Earnings (Downtown + the workspace, the workspace never settled); Exams & homework with the Source filter. |
| `teacher.downtown@…` (Mona El-Sayed) | The **free** teacher: never premium, no workspace, no assistant. Assistants and Workspaces show the premium card ("Contact KayEdu") and no action. **Exams & homework too since BUG6**: the list opens, with why making one needs premium and the way to Plans. The e2e exams are teacher.premium's. | Compare with teacher.premium. |
| `teacher.expired@…` (Khaled Fawzy) | Premium that **has lapsed** (granted on a clock 50 days back, ending 40 days later). No branch: the workspace-only shell. Its workspace **"Chemistry Circle"** has one class, one student and one closed past session, all **read-only** with the "renew premium" banner; Earnings reads it; Assistants shows its one assistant with **Remove** only (revoking and removing need no premium, D-W37). | Try to add a student or a session: refused. |
| `assistant.premium@…` (Laila Hamdy) | teacher.premium's assistant on the **Full** preset — every key but `students.phones`. Works at Downtown (Exams & homework, Classes, Requests, Overview) and in the workspace (check-in, payments, Earnings). It is also teacher.expired's assistant, but that link is **not effective** while the premium has lapsed, so that teacher's name is never shown. | Account → Assistant roles lists one teacher. Check a student in on today's workspace session. |
| `assistant.checkin@…` (Bassem Naguib) | teacher.premium's assistant, invited as **Co-teacher**, then cut down to **`checkin.workspace` + `payments.workspace`** — the teacher's page reads **Custom**. The workspace keys grant nothing at a branch, so this assistant does nothing at Downtown, and with no `analytics.view` sees no Earnings. | Only Home and Workspaces in the sidebar; check in and take a payment on the live workspace session. |
| `student.workspace@…` (Seif Ragab) | A login whose User.phone the teacher typed: the invitation was **accepted**, so the profile in Premium Physics is linked (no branch profile). Enrolled in the workspace's Physics · Grade 12 class; has submitted the closed workspace exam. | Calendar shows the workspace sessions tagged Private; Exams & homework shows the open quiz, the homework and the revealed "Forces test". |
| `student.invited@…` (Malak Ezzat) | A Downtown student (enrolled in teacher.premium's Downtown class) whose User.phone matches a **PENDING** invitation from Premium Physics. | The bell and the hub show the invitation; Accept or Decline. | *(BUG8: the invitation is one sent before; nobody is invited any more. With "Is this you?" on, the hub shows the question instead of the card.)*
| `multi.experience@…` (Rami Wahba) | **The one seeded multi-experience account** (W5): a TEACHER at Downtown (no classes), a Downtown student (in teacher.premium's class), and the parent of `student.new`. The parent link is a **fixture** the writer would refuse (a student account cannot accept a parent code), inserted in the shape `e2e/experience-switcher.spec.ts` uses, as the student's own invitation; that spec still inserts its own account. | Sign in: **Y3:** its default view is **Teacher**, so sign-in lands on the teacher dashboard rather than the hub; the switcher marks Teacher **Default** and offers **Remove default** (then sign-in shows the hub with Teacher, Student and Parent). Switch between them from the header. |

**The workspace "Premium Physics".** Two classes, both at the forced **PERCENTAGE 0** cut (a workspace class is never FIXED, D-W24): Physics · Grade 12 (Sundays 19:00–20:30, 200 EGP) and Physics · Grade 11 (Wednesdays 19:00–20:30, 150 EGP). Nine students: six typed with a phone only, `student.workspace` (linked), `student.invited`'s typed profile (invitation pending) and **Hazem Lotfy** (unlinked, holding the dev share code). The last 45 days are closed sessions with check-ins and payments over the hidden **Cash** method, with **one void** and **one refund**, so Earnings shows payments − refunds (`seed:verify` prints the reconciliation). After 00:40 Cairo the seed also starts an extra session about 20 minutes before it runs, partly checked in and partly paid (through the real workspace writers), so check-in, pay and End session can be tried. Exams and homework: "Kinematics quiz" (open now), "Forces test" (closed, score and answers revealed), "Homework: motion graphs" (published) and "Energy exam (draft)".

**Downtown, teacher.premium's class.** student.downtown, student.invited, multi.experience and eight new students without a login. "Electricity quiz" (open now), "Homework: circuits" (published), "Waves exam" (closed, score and answers **revealed**) and "Optics exam" (closed, **still hidden** — no score, no answers). student.downtown has taken both closed exams, and the published ones raise **student.downtown's bell**. **teacher.premium's bell stays empty by design:** no notification kind is addressed to a teacher (W1, D-W12).

### The two dev assistant and share codes

Like the parent codes above: fixed, **dev-only** plaintexts, stored only as their sha256 through the writers' own hash function. Every other code is random, shown once and never stored.

| Code | What it is | Use it to test |
|---|---|---|
| `SEED-ASST-NVTE` | **teacher.premium's** unredeemed assistant invite (Co-teacher preset) | Sign in as any account that is not teacher.premium (a fresh sign-up, or e.g. `student.nasrcity@…`), open **Join as an assistant** (`/en/assistant-join`), type the code and Confirm. teacher.premium's Assistants page lists it as waiting until then. |
| `SEED-SHRE-KEYS` | The **share code** of Hazem Lotfy, an unlinked typed profile in Premium Physics | Sign in as an account with no profile in that workspace, open the join link (`/en/workspace-join#SEEDSHREKEYS`, or type the code), confirm — the profile is linked. Until then, More → **Revoke code** is on the student's page (BUG8; no new code can be made). |

- Each code works **once**. Both expire **7 days** after the seed run that last touched them. **Re-run `npm run db:seed` to renew an expired dev code**: a waiting code (unused, unrevoked) gets a fresh 7-day expiry — a direct update of its `expiresAt` only; a used or revoked code is never touched or resurrected. `seed:verify` checks that both are waiting and unexpired right after a seed.
- **Never** seed these codes into a production project (the seed refuses a production target anyway).

### The dev Owner invitation (Y3)

Like the codes above: a fixed, **dev-only** token. Every other invitation token is random (`randomBytes(32)`) and shown once to the inviter.

| Link | What it is | Use it to test |
|---|---|---|
| `/en/invite/seed-owner-invite-al-amal-dev-only` (or `/ar/…`) | A waiting **OWNER** invitation at **Al Amal Learning Hub** (ONBOARDING) for **`owner.invited@…`** — an address with **no account** | Open the link signed out → **Create an account**: the register page says "You're joining Al Amal Learning Hub as Owner", the email is fixed, there are no Student/Parent/Teacher cards. Register → you land on Al Amal's dashboard with "You're now Owner at Al Amal Learning Hub". Opening the link again says it was already accepted. |

- It works **once**. A re-run of `npm run db:seed` renews a waiting one's expiry (7 days, `expiresAt` only); an accepted, revoked or expired one is left as it is (`seed:verify` then reports it). To test again, invite a fresh address from Users & Roles.
- `owner.invited@…` is not in the accounts table above: the seed creates no Auth account for it — registering creates it. **Never** seed this into a production project (the seed refuses a production target anyway).
- On a throwaway **local** database (no Supabase Auth) the accounts have no login, so the two workspace invitations are not sent and `seed:verify` skips the checks that need a login.

## A holiday ahead, and a class bigger than its room (Y6)

| Branch | What | Use it to test |
|---|---|---|
| Center 60 — Downtown | **Founders' Day (demo)** — a holiday on the first day **4–13 days ahead** whose sessions are all plain class sessions (no extra or one-time session, booking, attendance or homework on them), added through the real writer, so that day's sessions are **cancelled and tagged** with it | Classes → **Holidays**: the date is marked in the calendar and listed. **Remove** → "Restore these N sessions?" → **Restore** brings exactly those back (a clash you add first is listed; Warn needs the tick, Block leaves it cancelled), **Keep cancelled** leaves them cancelled. Add another holiday on a day with sessions: the preview lists what it cancels and what has already started. |
| Center 60 — Downtown | **Arabic · Grade 10** (Mona, Saturdays 13:00–14:30) in the **Studio** (a new room, **20** seats), with **Allow more students than the room holds** on and **Maximum students 30** — every Grade 10 student at Downtown (**21** — 20 generated and Mazen) is enrolled | The class page: "21 of 20 seats — over the room's capacity" in amber, and "Maximum students: 30"; the Classes list shows 21 / 20 in amber. Enrol students from the roster until 30 — the 31st is refused as full. At the desk on a Saturday, checking in more than 20 shows the amber line on the card (never a refusal). |

- A re-run of `npm run db:seed` leaves a future **Founders' Day (demo)** as it is; once it has passed, the next run adds a new one ahead. `seed:verify` checks the holiday (4–13 days ahead, its tagged sessions all cancelled, none of that day's sessions left scheduled) and the class (on, maximum 30, a 20-seat room, more than 20 and at most 30 enrolled).
- Every other seeded class keeps the booking mode it was given (**Off** unless listed above), so the seed world reads as before; a class **you** create now opens with single-session attendance **Instant** (Y6).

## Grades in order, one-year promotion and the list filters (Y7)

| Where | What | Use it to test |
|---|---|---|
| The global catalog (`admin@…`, `/admin/catalog` → Grades) | **One list, Grade 1 → Grade 12**, shared by Egyptian National, American and IGCSE (AA4) | Each grade shows "3 of 12"; **Move up** / **Move down** swap a grade with its neighbour (try it with the keyboard), and the platform audit list shows `platform.catalog.reorder`. Put it back afterwards — promotion follows this order. |
| Center 60 — Downtown (`manager.downtown@…`) | Promote students follows the order: From **Grade 10** shows To **Grade 11** (read-only); **Grade 6** leads to **Grade 7**; **Grade 12** is the last grade | `/students/promote`: pick Grade 10 → the preview (21 students) → **Promote 21 students to Grade 11** → the dialog "Move 21 students from Grade 10 to Grade 11 at Downtown…" — Promote stays disabled until **I've checked this list** is ticked. Pick Grade 12: "…is the last grade". Undo from the banner afterwards. |
| Center 60 — Downtown | **Students** and **Teachers** list filters, both on **Active** by default | Students: Status, Grade (Grade 10 → 21), and the header chip **Grade differs from account** with its count. Teachers: Subject / Grade taught here (ever) and **Current classes only**; only Downtown's own classes count, so a subject a teacher teaches only at Nasr City never matches at Downtown. At 375px the filters open in a sheet from **Filters**. |

- The seed writes the order only when it differs (`reorderCatalogGrades` is no write — and no audit row — for the same order), so a re-run is a no-op; a grade added by hand stays after the twelve. `seed:verify` checks the one list, its 1..12 numbering and `nextGrade` along it.

## Education systems, the branch's own cut and where a subject is taught (AA4)

| Where | What | Use it to test |
|---|---|---|
| Center 60 — Downtown (`owner.center60@…`, Settings → Academic catalog) | Default prices: Egyptian National 120, American 200, IGCSE 240 EGP. **IGCSE's branch cut is 20 %**; the other two have none, so forms start from the platform's 30 and 40 EGP | Classes → New class: choose IGCSE → 240 and 20 %; choose Egyptian National → 120 and 30 EGP; type a price, change the system → the typed price stays. |
| Al Nokhba Academy (`owner.nokhba@…`, Settings → Academic catalog) | **Arabic is taught in Egyptian National only** ("Where we teach it"); every other subject everywhere | New class: with IGCSE chosen, Arabic is not listed. Try limiting Arabic to IGCSE: refused, an active class teaches it. |
| Any teacher (`teacher.downtown@…`, Classes → Request a class) | The branch's cut for the chosen system and the split of the price typed | Downtown, IGCSE, 200 → "the branch takes EGP 40 → you receive EGP 160". Without a price it is refused. |
| `student.downtown@…`, `student.both@…` | Account: Egyptian National, Grade 11 | Discover opens on both; **All** lifts each. The year-end prompt follows the account's system. |

## Adding a student who isn't enrolled, and the grade warning (Y8)

| Where | What | Use it to test |
|---|---|---|
| Center 60 — Downtown (`manager.downtown@…`) | **The grade-warning student**: the lowest-numbered generated Egyptian National **Grade 10** student (the seed prints the name — "grade warning: <name> — Grade 10 here, Grade 11 on the account"), enrolled in **Arabic · Grade 10** like every Grade 10 student, whose own account grade is **Grade 11** | Classes → **Physics · Grade 12** → search the student → **Enroll**: "Is this the right student?" names both grades; **Change their grade here to Grade 12 and continue** shows disabled (they are still in Arabic · Grade 10); **Move them to Grade 12: leave their Grade 10 classes and continue** (Z4) opens a confirmation listing Arabic · Grade 10 — confirming moves them (this fixture is then used up until the next reseed); **Continue anyway** enrols. The same from the student's page → **Enrol in a class**. On Students the chip **Grade differs from account** counts one more. |
| Center 60 — Downtown (`receptionist.downtown@…` / `manager.downtown@…`) | Any student who isn't enrolled, at the desk (session mode) on today's class session | The confirm panel shows **This session only / Enrol in the class** beside the payment method; the receptionist sees Enrol disabled ("needs the Manage classes permission"); the manager's Enrol enrols, checks in as **Enrolled** and takes the payment. A one-time session shows no choice. |
| Center 60 — Downtown (`manager.downtown@…`) | Any class session on a later day (Sessions → a future date) | Add a student → the panel reads **Book this session** (no price, no method) or **Enrol**; a booked student appears under **Booked — not arrived** with **Cancel booking**, whatever the class's booking mode (try **Physics · Grade 12**, booking Off). |

- The seed sets the account grade through the student's own writer (`setAccountGrade`) and only when the account has none, so a re-run is a no-op. `seed:verify` checks the student (both grades, in Arabic · Grade 10, not in Physics · Grade 12).

## Expected only while enrolled (Z4)

| Where | What | Use it to test |
|---|---|---|
| Center 60 — Downtown (`manager.downtown@…`) | **The late joiner**: the highest-numbered generated **Grade 6** student (the seed prints "late joiner: <key> in dt-english-p6 from <date>"), whose **English · Grade 6** enrolment began **14 days into the seeded history** (`activeSince` = the history's first day + 14). Their other Grade 6 class is unchanged. | Sessions → filter English · Grade 6, open a closed session from the first two weeks: the student is not on the roster (no Absent, no check-in) and the "/ expected" count on the list is one lower than on later sessions; a closed session after the date has their row. As that student (or on their page), the schedule/calendar starts from the date. Classes → remove a student, then open a later session of that class: they are not on it; re-enrol them: they are expected again from now. |
| Center 60 — Downtown (`manager.downtown@…`) | The grade-warning student above | The fourth answer, **Move them to Grade 12**, from Physics · Grade 12 (class page, student page, the desk, the session page). |

- `seed:verify` (section 12, Z4) checks exactly one such enrolment in English · Grade 6, that the class has closed sessions on both sides of it, that the student has no row before and one on every closed session after, and — over the whole seed world — that no enrolled student is Absent at a session that started before their enrolment did.

## Teacher requests from any teacher; approve with edits (Y9)

| Where | What | Use it to test |
|---|---|---|
| Center 60 — Downtown (`manager.downtown@…`) | **Walid Ashour's** (`teacher.new@…`, no branch) pending class request: Physics · Grade 12, Thursdays 13:00–15:00 and Sundays 13:00–14:30, a period two weeks ahead for 90 days, 180 EGP proposed, enrolment needs approval, single sessions by approval, his phone | Approvals → Class requests: the card's **About the teacher** (Not a teacher here, his phone, no ratings, 0 classes here). **Approve** → the New class dialog prefilled; change a time, pick a room, set the price → **Create class and approve**: the class exists, the request is approved and Walid is a teacher at Downtown (Teachers list). Or **Decline** with **Block requests from this teacher**, then see him in Settings → General → Blocked from sending requests |
| Center 60 — Nasr City (`manager.nasrcity@…`) | **Salma Reda's** (`teacher.nasrcity@…`) pending session request: an extra session on her English · Grade 11 class, 8 days ahead, 18:00–19:30, preferred room Room C | Approvals → Session requests: **Approve** → the New session dialog with the room prefilled → **Create session and approve** |
| `/teacher/centers` as `teacher.downtown@…` | Every active branch, Downtown marked **You teach here** | Request a class or a one-time session at Nasr City or Al Nokhba (approving makes them a teacher there) |
| Settings → General (`manager.downtown@…`) | **Teacher requests** switch (on) | Turn it off: a teacher who doesn't work at Downtown sees "This branch isn't taking requests right now"; Downtown's trusted teachers still can |

- Both requests are written with the shared payload builders (`classRequestPayload` / `sessionRequestPayload`), once per teacher and type — a re-run is a no-op. `seed:verify` checks both. Walid's request at Downtown is pending, so the directory's one-pending-per-branch rule refuses him a second one there; ask Nasr City instead.

## My classes; schedule requests and withdrawing (Y10)

| Where | What | Use it to test |
|---|---|---|
| `/teacher/classes` as `teacher.downtown@…` (Mona) | **My classes** (the default tab): her Downtown classes with schedule, period, students and next session. **My requests**: her pending **Reschedule** of an Arabic · Grade 12 Sunday session (the first one 14 or more days ahead) to the Monday after, 17:00–19:00, with a reason | Open a class → next sessions with **Ask to reschedule** / **Ask to cancel**, the roster's names; **Ask to end the class** in the header. The session already asked about shows **Waiting for the branch** with **Withdraw** |
| `/teacher/classes` as `teacher.shared@…` (Hesham) | Under **All branches**, his classes at Downtown and Nasr City with the Branch filter. **My requests**: his pending **End class** for Mathematics · Grade 11 at Downtown, last day four weeks from the seed day, with a reason | The Math · Grade 11 class page shows the waiting end request with **Withdraw** |
| Approvals → **Schedule changes** (`manager.downtown@…`) | Both requests, each with the session or class, the proposal and the reason | **Approve** Mona's → the Reschedule dialog opens on her proposed day and time — change a time or room → **Reschedule and approve**; the session is moved (Sessions shows "Moved from …"). **Approve** Hesham's → "End this class?" → the class ends on the last day; later sessions with nothing on them are removed. Or **Decline** either |

- Both are filed through the teacher's own writer (`fileScheduleRequest`), once per teacher and type — a re-run is a no-op. Their targets are 14 or more days ahead, beyond the seeded holiday, so nothing in the seed cancels them. `seed:verify` checks both.

## Opening hours, free rooms, and a request the branch changed (AA14)

| Where | What | Use it to test |
|---|---|---|
| Downtown → **Settings → Opening hours** (`manager.downtown@…`) | The seeded week and one special day | **Copy to all days**, **Add special hours** on two dates with **Repeat for next week**; close a weekday that has sessions → the list of sessions left outside, **Save anyway** |
| `/teacher/approvals` as `teacher.shared@…` (Hesham) | **Waiting for you**, at the top: his Mathematics session, asked for 16:00–17:30 and offered by Downtown at 18:00–19:30 | **See the changes** → both versions, the time in amber, the price split → **Accept** (the session is created) or **Decline** (Downtown's Owner and Manager are told). It expires three days after the seed |
| Downtown → **Approvals** (`manager.downtown@…`) | The same request under **Waiting for the teacher**, with the deadline | **Withdraw offer** → it is back among the requests to answer. Approve another request with a changed time → it moves here and nothing is created |
| `/teacher/classes` → **Request a class**, or `/teacher/sessions` → **Request a session**, at Downtown (`teacher.downtown@…`) | The day's opening hours, and every room with its seats, **Free** or **Busy** | A time outside the hours is refused by name; a busy room can still be asked for, with a red note |
| Today's session at Downtown (`receptionist.downtown@…`) | **Overtime** and **Change hours** | The cut and **Void all** are off for a receptionist once there is a payment |
| `/parent` as a parent with a linked child | **Paid EGP …** on each session, and **Purchases** | Refunded and voided amounts say so; no cut or share anywhere |

## Teachers and students, day to day (BUG5)

| Where | What | Use it to test |
|---|---|---|
| A class or a session at Downtown as `teacher.downtown@…` (Mona) | **Add a student** | A student's whole code (from the manager's Students page) finds them; one digit less finds nobody; a name finds only students Mona teaches. Added to a class: on the student's schedule at once, not paid. Added to a session: booked, and the desk checks them in |
| The same, as `teacher.shared@…` (Hesham) at Nasr City | A Downtown student's code | "No student found": another branch is never mentioned |
| `/teacher/students` → a student | **Classes with you**, **Enrolled** or **One session only** on each session | **Remove from class** → gone from the class from now on; past attendance and payments stay; the manager and the student have a notice |
| Downtown → **Settings → Permissions** (`owner.center60@…`) | Teacher column → **Add and remove students in own classes** | Switch it off: Add a student and Remove from class are gone for the teachers there |
| `/teacher/sessions` → **Requested** as `teacher.downtown@…` or `teacher.shared@…` | Mona's pending move; Hesham's session that Downtown changed | **Withdraw**; **See the changes** → Accept or Decline. Decline Mona's as the manager → Mona has a notice, and the row says Declined |
| `/student/schedule` as `student.downtown@…` (Youssef), and `/parent` as `parent.family@…` | A session's title | Its own page: when, where, the note for students, the status, the check-in time, what was paid. Nothing about anyone else |

No seeded row was added for BUG5: the permission comes with every new branch's defaults, and the requests above were there (Y10, AA14).

## Discounts (Y11)

| Where | What | Use it to test |
|---|---|---|
| Downtown → Sessions, about six days back: **Revision clinic (discounts)** (`manager.downtown@…`) | A closed one-time session with Mr. Yasser, 150 EGP, a 20 % cut (branch 30, teacher 120). Three paid drop-ins, one discount per bearer: **10 % the branch bears** (collected 135, branch 15, teacher 120), **20 EGP the teacher bears** (collected 130, branch 30, teacher 100), **30 EGP split, branch 10** (collected 120, branch 20, teacher 100) | The green **Discount** badge on each paid row; the receipt's **Gross**, **Discounts borne by the branch / by the teacher** and the **Discounts** section (each line's price, discount, who bore it, collected); the print view |
| Downtown → Sessions, about eight days back: **Mock exam (session discount)** | A closed one-time session with a **session-wide 10 % the branch bears** (badge in the header) and two drop-ins who paid with it (source SESSION, the session's reason) | The **Session discount · 10%** badge; the two discounted lines on the receipt |
| Downtown → Sessions, about ten days back: **Exam prep (percent split)** (Z5) | A closed one-time session, 150 EGP, 20 % cut. One paid drop-in with **20 % off (EGP 30), split by percent — the branch bears 25 % of it**: branch part 7.50, teacher part 22.50 (collected 120, branch 22.50, teacher 97.50); frozen as PERCENT 25 | The receipt's discount line "Split: branch EGP 7.50 (25%), teacher EGP 22.50 (75%)"; the new summary block (Collected large, shares, attended / expected, Discounts) and the bold Total collected row |
| Analytics (`owner`/`manager.downtown@…`), a range covering the last two weeks | **Discounts**: 6 discounted payments — the total, borne by the branch, borne by teachers, and **See discount details** | That collected + discounts + refunds = gross for the period |
| **Analytics → See discount details** (`/analytics/discounts`, same accounts and range) (Z5) | Totals; **By who gave them** (the seeded receptionist); **By teacher** (Mr. Yasser: what the branch and he bore); **Sessions with the most discount** (Revision clinic, Exam prep, Mock exam — each a link); **Session-wide discounts** (Mock exam's 10 %, set by the seed's actor, 2 payments) | Every section adds up to the totals; as `owner.center60@…` under Whole Management, the **Branch** filter |
| `/teacher/earnings` and the session pages as Mr. Yasser (when his account has a sign-in) | "Discounts you bore" — 40 EGP over the two Revision clinic payments the teacher bore | The teacher's receipt reads **Discounts you bore** |
| Any live session today (`manager.downtown@…`) | **Discount for this session** in the action bar; the **Discount** button beside the payment method at the desk and on Record payment | Set 10 % on a session, check a student in at the desk as `receptionist.downtown@…` (pre-filled, no Change / Remove), then as the manager change it for one student; void and re-record with a different discount |

- All three sessions (Exam prep since Z5) are created once (found by title) and closed at the end of their slot; the payments go through `recordPayment` with `historicalBackfill` (and `setSessionDiscount` for the session-wide one), each with its `payment.record` and `payment.discount` audit rows. A re-run is a no-op. They come before the settlements step, so a seeded payout claims their net teacher share: **Mock exam** (about eight days back) is paid and its slip shows the branch's discount; **Revision clinic** (about six days back) is left unsettled for Pay teacher; **Exam prep** (about ten days back, Z5) is paid, its claim the net teacher share 97.50. `seed:verify` checks a payment per bearer, the session-wide one, the reasons, the audit rows, and every payment's split through `discountedSplit` (amount = price − discount).

## Settlements (Y12)

| Where | What | Use it to test |
|---|---|---|
| Downtown → **Settlements** (`manager.downtown@…` or `owner.center60@…`), **Today** | Today's sessions: the live and upcoming ones listed muted (**Not closed yet**); any that ended earlier today closed and payable | The day view; **Pay teacher** after ending a session (one step, no draft); **Print slip** on the row once paid |
| The same, **Yesterday** or any day of the last seven | Closed sessions, **Not settled**, each with **Pay teacher** (Revision clinic about six days back carries all three discount kinds) | Pay one; the row turns **Settled** with the payer and the day; the slip lists the discounts by who bore them and the teacher's share paid, with signature lines |
| The same, a day eight or more days back (Downtown's window is 30 days, Nasr City's 60) | Every closed session **Settled** by the manager that evening (Mock exam about eight days back carries the branch-borne session discount) | **Print slip** on an old row; the session page's "Teacher paid … on …" line and its Print slip |
| **Not settled only** (last 30 days) | The last seven days' unpaid shares, one card per teacher with the total held and **Pay all for <teacher>** | Pay all: one settlement per session, all or none; the per-teacher totals; the Teacher filter |
| **Older settlements** panel (bottom of the page) | Downtown: Mona El-Sayed's **APPROVED** period (the first history week), drafted by the manager and approved by the owner. Nasr City: Salma Reda's, the same way | As `manager.downtown@…`: the "you created this" hint and no Mark paid (D-12 still applies to legacy rows); as `owner.center60@…`: **Mark paid** — the panel empties. Those sessions read **In an older settlement** on the day view until then |
| `/teacher/settlements` as `teacher.downtown@…` (Mona) or `teacher.shared@…` (Hesham, both branches) | Per branch: each closed session **Settled** (paid date, amount) or **Held by the branch**, and the two totals | Read-only; the Branch filter under All branches; the period presets |

- Built through the real writers: the legacy period with `createPeriodSettlement(…, { legacyFixture: true })` (the only caller besides the gates — new periods are otherwise refused) and `approveSettlement`; every payout with `payTeacherForSession` at the session's end + 10 minutes, each with its `settlement.pay` audit row on its transaction. A re-run skips any session already holding a settlement. Al Nokhba has no settlements. `seed:verify` checks the shapes per Center 60 branch, the unsettled last seven days, the audit rows, and the SEC-2b claim invariants (one live claim per payment, total = live claims).

## Workbooks (Y13)

| Where | What | Use it to test |
|---|---|---|
| Downtown → **Workbooks** (`manager.downtown@…` or `owner.center60@…`) | Two workbooks: **Physics revision workbook** (Mona El-Sayed, on one of her classes, EGP 120 a copy, a FIXED cut of EGP 20 a copy) and **Algebra problem book** (Hesham Mansour, EGP 80 a copy, a 25 % cut) | The list's filters (teacher, class, status), the cut column, on hand, sold and the position badges: Mona **Owed EGP 100**, Hesham **Paid ahead EGP 300** |
| **Physics revision workbook** | 40 received; an EGP 300 advance; six copies sold over the last week (three students, one walk-in "Walk-in parent", Cash and InstaPay); an EGP 200 payout — **34 on hand**, earned EGP 600, owed EGP 100 | **Sell** (a student or a walk-in, a method) → **Print receipt**; **Void** a sale (the copies return); **Receive / Return / Adjust**; **Pay teacher** — the payout pre-filled with EGP 100 |
| **Algebra problem book** | 30 received; four copies sold (one walk-in with no name); an EGP 240 payout of everything owed, then an EGP 300 advance — **26 on hand**, **paid ahead EGP 300** | Payout is disabled while nothing is owed; an advance; the summary strip |
| Downtown → Workbooks as `receptionist.downtown@…` | The list and pages, **Sell** and **Void**, no New workbook / Edit / stock / Pay teacher; no cut column | `workbook.view` + `workbook.sell` without `workbook.manage` |
| As `accountant.downtown@…` | The list and pages, read-only | `workbook.view` only (Owner can grant `workbook.manage`) |
| Analytics (`owner`/`manager.downtown@…`), a range covering the last week | **Workbooks and codes** (with Y14's booklet, Z6's two workbooks and Z7's codes): 21 sold, EGP 1,850; branch EGP 359; teachers EGP 1,491 — the lines **Workbooks · 18 copies** (EGP 1,400 · branch 269 · teachers 1,131) and **Codes · 3 codes** (EGP 450 · branch 90 · teachers 360) — and Net includes the branch share | That branch + teacher = total, and the two lines add up to it |
| `/teacher/workbooks` as `teacher.downtown@…` (Mona) or `teacher.shared@…` (Hesham) | Their own workbook at Downtown: on hand, sold, earned, paid, **Owed to you EGP 100** / **Paid ahead EGP 300**; the nav item shows | Read-only; a teacher with no workbook (e.g. `teacher.nasrcity@…`, Salma) has no Workbooks item |

- Built through the real writers (`createWorkbook`, `recordStockMovement`, `sellWorkbook`, `payWorkbookTeacher`), each with its audit row on its transaction, back-dated with an explicit time. A re-run finds each workbook by title and skips every step whose row exists. Nasr City and Al Nokhba have no workbooks. `seed:verify` checks both workbooks' teacher, cut, class, stock, sales (one walk-in), one advance and one payout, the position, every sale's split through `workbookSaleSplit`, no negative stock, and one audit row per write.

## Workbooks at check-in (Y14)

| Where | What | Use it to test |
|---|---|---|
| Downtown → **Workbooks** → **Exam-week booklet** | Mona El-Sayed's, EGP 50 a copy, a 20 % cut, no class; 20 received, **3 sold at check-in, 17 on hand** | Its Sales list shows the three copies, each from a session |
| Downtown → Sessions → **Revision day (workbooks at check-in)** (a closed one-time session three days back, Mona, EGP 100) | Three check-ins paid at the desk; two bought the booklet with the check-in (1 and 2 copies), one didn't | The roster's **book badge** and each sale's line; the receipt's **Workbooks** section: 3 copies, **EGP 150** collected, branch EGP 30, teacher EGP 120 (with profit view) — apart from the EGP 300 of attendance money; the print view |
| Downtown → the **next upcoming session of Mona's class** | The booklet attached to that one session, beside the class's own **Physics revision workbook** | The **Workbooks** card: From the class / This session only, Remove, Attach; on its day, the check-in panel's two **Bought** rows |
| A live session of your own (`manager.downtown@…`) | Attach the booklet, then check a student in at the desk as `receptionist.downtown@…` with **Bought** ticked | One confirm writes the payment and the sale; **Sell workbook** for a walk-in; voiding the payment leaves the sale |

- Built by `seedWorkbookCheckIns` through the real writers: `attachSessionWorkbook`, then per check-in **one transaction** of `recordPayment` + `writePaymentRecordAudit` + `sellSessionWorkbooksOrThrow` (`historicalBackfill`), then `closeSession`. A re-run finds the booklet and the revision day by title, finishes an open one and skips a check-in that has its payment. `seed:verify` checks the booklet's stock, the revision day's two sales and their totals, that each sale sits on its own roster row with a payment, both links and their audit rows, and that every link and session-linked sale stays on its branch.

## Workbooks: stock, who can buy, settle and delete (Z6)

| Where | What | Use it to test |
|---|---|---|
| Downtown → **Workbooks** → **Physics past papers (class only)** | Mona El-Sayed's, on her class (the Physics revision workbook's), EGP 60 a copy, a 20 % cut, **Who can buy: Students of this teacher** (AA8 — the seed's title is kept); created with **15 copies** (one Received row "at EGP 60.00 a copy"), 2 sold to a student of that class — **13 on hand** | **Sell**: no Walk-in choice; pick a student who was never Mona's → "Not one of this teacher's students: they can't buy it." and Sell is disabled; one enrolled in any of her classes, or seen at any session of hers, sells. **Sell at** (in Details) → Chosen sessions → tick one: only that session of the class offers it at check-in; Every session puts it back on all |
| Downtown → **Workbooks** → **Chemistry summary sheets (sold out)** | Mona's, no class, EGP 30 a copy, a FIXED cut of EGP 5; created with 4, 3 sold, the last copy returned — **0 on hand, Out of stock**; an EGP 75 payout — **Settled** | The red **Out of stock** badge (list, page); **Receive copies** makes it active again (and can set a new price); **Delete workbook** at the foot of **Settlement** → it leaves the list, and Analytics' Workbooks block still counts its 3 copies (EGP 90). Reseed to try again |
| Any workbook → **Receive copies** | The dialog's **Price from now on** (pre-filled) | A new price reaches the next sale only; the stock row shows the price in force |
| **New workbook** | **Copies received now** and **Who can buy** | Created with stock in one step; the class choices need a class |
| Teacher → **Earnings** as `teacher.downtown@…` (a period covering the last week) | The Downtown card's **Workbooks** line: copies sold, earned, paid, and the position now | It counts the sold-out workbook even after you delete it |
| Downtown → Teachers → **Mona El-Sayed** (`manager.downtown@…`) | The side column's **Workbooks** card: this month's copies, earned, paid, and **Position now** | **See their workbooks** opens the list filtered to her |

- Built by `seedZ6Workbooks` (after Y14's step) through the real writers — `createWorkbook` with `initialCopies`, `sellWorkbook` (the class-only sale to a student enrolled in the class), `recordStockMovement` (the return), `payWorkbookTeacher` (the payout of everything owed) — back-dated with an explicit time. A re-run finds each by title (a workbook you deleted stays deleted) and skips every step whose row exists. `seed:verify` checks both workbooks' teacher, price, cut, class, rule, stock, the price on every Received row, that every class-only sale is to an enrolled student, the sold-out one's 0 on hand, inactive, payout and zero position, and that nothing seeded is deleted.

## Code cards (Z7, counted since AA8)

| Where | What you see | What to try |
|---|---|---|
| Downtown → **Codes** (`manager.downtown@…` or `owner.center60@…`) | One code-card product: **Algebra online sessions (access codes)** — Hesham Mansour's, no class, EGP 150 a card, a 20 % cut; **17 on hand**, 3 sold, **Paid ahead EGP 140** | **New code product**: title, teacher, price, cut, who can buy and **Quantity received** — no class |
| Its page | Stock: one **Received** row of 20 "at EGP 150.00 a card"; Sales: a walk-in and two students, each "1 card × EGP 150.00" — never a code; Settlement: an EGP 500 advance | **Receive cards**, **Return to teacher**, **Write off** (a reason) move a quantity; **Sell** 2 to a walk-in → 15 on hand, the A6 receipt shows the count; **Void** puts them back. Sell or return the rest, pay what's owed, and **Delete codes product** appears |
| Downtown → **Reception** (`receptionist.downtown@…`) | A **Sell** button in the header | **Sell** → the product select lists the code cards first ("… · code cards · EGP 150.00") → 2 cards to a walk-in |
| Any session page | No codes product on the Workbooks card, in its attach picker or in the "Bought" rows — code cards are never sold at a session | — |
| Teacher → **Workbooks** / **Codes** as `teacher.shared@…` (Hesham) | The product under Downtown: On hand 17, and for the period Sold, Revenue, Your share; **Paid ahead EGP 140**; the **Sales** tab lists the three sales (the walk-in as "Walk-in") | Change the period to Last 30 days or a custom range |

- Built by `seedZ7Codes` (after Z6's step) through the real writers — `createWorkbook` (`kind: "CODE"`, `initialCopies: 20`), `payWorkbookTeacher` (the advance), `sellWorkbook` (three sales with no session). A re-run finds the product by title and skips each step whose rows exist. `seed:verify` checks the product's kind, teacher, price, cut, rule and no class, the one RECEIVED of 20, 17 on hand, three one-card sales with no session (EGP 450: branch 90, teacher 360), the advance and the position, that the seed writes no code text, and that no codes product has a class or a session link. **An older database** (seeded before AA8) still has the codes, the check-in session "Online access day (codes at check-in)" and its link: the codes stay unread, and the session no longer offers the product.

## Workbooks and codes in a workspace (Z8)

| Where | What you see | What to try |
|---|---|---|
| `teacher.premium@…` → Workspaces → **Premium Physics** → **Workbooks** | **Physics S3 revision booklet** — the Grade 12 class's, EGP 50 a copy, 18 on hand, 2 sold; no teacher, cut or position column; the third figure is **Yours** (EGP 100) | **New workbook** (no cut, no teacher field; "Copies received now"); open the booklet: **Receive copies** at a new price (no cut), **Sell** (a workspace student by name or code, or a walk-in; no method — Cash), **Void**, the receipt; **Settlement** reads **Settled** — "You earned EGP 100.00, all yours" — and no Pay button |
| Its sales | One sale at a check-in (Youssef Mahran, on the closed extra session two days back, 16:00–17:00, with his session payment) and one from the page (Nour Elshamy) | Sell out the copies (or **Return** the rest): **Delete workbook** appears though it earned money — a workspace is always settled |
| **Codes** tab | **Physics online sessions (access codes)** — EGP 80 a card, 4 on hand, 1 sold (to Seif Ragab) | **Receive cards** (no cut), **Return to teacher**, **Write off** — a quantity, no code text |
| Today's live workspace session (after 00:40 Cairo) | Side column: **Workbooks and codes** — the booklet **From the class** | Check a student in, tick **Bought …** on **Record payment** → paid, the sold line; **Sell workbook** for a walk-in; **Void** a sale under **Sold at this session** (code cards are not offered at a session) |
| Teacher → **Workbooks** (`teacher.premium@…`) | Premium Physics among the places, badged **Workspace**, its products **Settled · all yours**; the **Sales** tab lists the workspace sales with the buyers' names | — |
| `assistant.checkin@…` (check-in + payments) on that session | The same card without Attach or product links; the roster's "Bought …" rows | Sell and void at the session; no Workbooks or Codes tab exists for an assistant; Audit (as the owner, nothing at a branch) |
| Earnings (`teacher.premium@…`) → **Workbooks and codes** (BUG8: the fourth part) | The Premium Physics card — "2 copies sold · 1 code sold · earned EGP 180.00", "All yours…"; the four totals add up to **All together** | Downtown's card and Analytics at any branch are unchanged — a workspace product never shows at a branch |
| Lapsed premium (`teacher.expired@…`'s workspace "Chemistry Circle") | The Workbooks and Codes tabs read only (empty) | No New, no Sell |

- Built by `seedZ8WorkspaceProducts` (prisma/seed-data/w-world.ts, after the share code) through the real writers — `workspaceCreateWorkbook` (20 copies), the check-in on a closed extra session (`createAttendance`, then `recordPayment` + `sellSessionWorkbooksOrThrow` on one transaction, backdated, then `closeSession`), `workspaceSellWorkbook` from the page, and the code-card product with 5 cards received at creation and one sale. Resumable by title; every sale at the forced 0 cut.

## Sign up and answer "Is this you?" by phone (Z13; GO3)

Two people a branch registered who have **never signed in** — no email, no login. Signing up with either phone asks **"Is this you?"** about that branch's record, and **That's me** brings it into the new account (D-GO3-2). While phone codes are on, the question comes after the phone is confirmed. (Where `SIGNUP_PHONE_AUTOLINK` is on: dev and staging, unless you set it to "false" — D-UI2-2.)

| Phone | Who | What to try |
|---|---|---|
| **`01000001301`** | **Salma Fathy** (سلمى فتحي) — a Downtown student, enrolled (from the seed day) in one class of her grade | `/en/register` (or `/ar/register`): any names, **Mobile number `01000001301`**, a new email (on dev any address works — sign-ups are auto-confirmed) → **Is this you?** lists "Center 60 — Downtown", Salma Fathy. **That's me** → the **student portal** with her Downtown class on the schedule. **Not me** → your own empty account, and Account → **Centers with your number** can undo it for 7 days. The branch is not told either way. After That's me, as `manager.downtown@…`: Students → Salma → **Account**: **Linked account** = your email, **Unlink** |
| **`01000001302`** | **Sherif Hamdy** (شريف حمدي) — a Nasr City teacher (no classes) | Sign up with **`01000001302`** → the question, with a **Teacher** badge → **That's me** → the **teacher portal**, Nasr City listed. As the Nasr City manager or `owner@…`: Teachers → Sherif → **Linked account** |

- **Unlink** (on the person's page, `student.manage` / `teacher.manage`): the login keeps working as a new, empty account; Salma's record and history stay, unlinked again. **Link to an account**: type that account's exact email or phone → **Find account** → **Link** — refused for an account that already is someone.
- **Try a refusal:** register again with **`01000001301`** after an account has it → "…already has an account — sign in instead", and what to do when a brother or sister shares the phone.
- **Change the number (GO3):** as the manager, change Salma's phone after That's me → **Same student, new number** or **Wrong person**. After three changes in an hour the form says in how many minutes you can change it again.
- **By email** (no phone match): add a student with an email at a branch, then sign up with that email and a new phone — linked the same way.
- A re-seed leaves a linked Salma or Sherif as they are (found by phone). To try again from scratch, Unlink first: the record is free again, the old login keeps a blank account with the phone, and that login is not asked about the record until the branch writes the number again (D-GO3-16). So write a new number on the record and sign up with that one, or Link it back.
- Built by `seedLinkTargets` (prisma/seed.ts, after the Owner invitation): `createPerson` + the student code + the profile (as `ensureStudents`) and one enrolment from the seed day (a non-bookable class with a free seat), and `createTeacherMembership`. `seed:verify`: "Z13 — a student and a teacher a branch registered…".

- **As a parent (GO3B):** sign up as a **Parent** with a phone a branch wrote as a student's own (a new student is best) → **"Is this your child?"** → **My child** → the parent portal shows that branch only. **Not mine** links nothing, and Account can undo it for 7 days. Where `PARENT_PHONE_AUTOLINK` is on: dev and staging, unless you set it to "false".

## Branch locations, Discover branches and the Branch filter (Y15)

| Where | What | Use it to test |
|---|---|---|
| Downtown → Settings → General → **Location** (`owner.center60@…` or `manager.downtown@…`) | Address **15 Talaat Harb St, Downtown, Cairo**, a Google Maps search link | Edit both; a non-Google link is refused ("Use a Google Maps link…"); clearing both hides the location |
| Nasr City → Settings → General → **Location** | Address **42 Abbas El-Akkad St, Nasr City, Cairo**, a Google Maps search link | The same, per branch |
| `/explore` → Branches → Center 60 — Downtown (signed out) | The address on the card; on the page, the address and **Open in Maps** | A listed branch's location is public; the other seeded branches show none |
| `student.downtown@…` → Discover → **Branches** | Branch cards with logo, name, address and "n open classes" | Open one: the Discover branch page (classes, teachers, location) |
| Discover / Explore → Classes → **Branch** filter | Every listed branch, the same on both (BUG4; an unlisted one shows on Discover to its own students only; Al Amal Learning Hub, still ONBOARDING, is one of them) | The cards narrow to that branch; the whole card opens the class page; a class page lists at most 3 upcoming sessions |

- Written by `seedCentre` from `BRANCH_EXTRAS` (only while the branch has neither value), each link checked by `lib/map-url.ts` first. `seed:verify` checks both branches' values.

## Revisions and teacher profiles (Y16)

| Where | What | Use it to test |
|---|---|---|
| Downtown → Sessions, 16 days ahead (`manager.downtown@…`) | **Physics · Grade 12** class revision, 10:00–13:00, **60 seats**, Instant, EGP 120 (its own price), badged **Revision**; 3 bookings (student.nasrcity, student.downtown, an enrolled student) | The session page's seats and booking line; Booked — not arrived; the class page's Upcoming sessions does not list it |
| Nasr City → Sessions, 17 days ahead (`manager.nasrcity@…`) | One-time **Biology final revision** (Omar), 11:00–13:30, **Needs approval**; 3 requests, 1 confirmed | Approvals → Bookings: two pending requests on a one-time session; approve or decline |
| `student.downtown@…` → Discover → **Revisions** | Both revisions with date, time, subject, grade, teacher, branch, price and a seat status | Filters (branch, grade, subject, day); open a card → the revision page; a new account books the Downtown one |
| `/explore?view=revisions` (signed out) | The same two revisions (both branches are listed) | **Sign in to book** goes through sign-in to the Discover revision page |
| `/explore` → a class card → **Hesham Mansour** | teacher.shared's **profile**: bio, Teaches, Grades, classes at Downtown and Nasr City | `teacher.shared@…` → Centers profile → **Public profile**: hide it → the links open his page at each branch; the photo choice lists branches with a photo |
| `teacher.nasrcity@…` → Sessions | Her pending session request is marked **Revision** | Approve it as `manager.nasrcity@…`: New session opens with **Revision** chosen under Kind of session (BUG7) |

- Written by `seedRevisions` / `seedTeacherProfile` (`prisma/seed.ts`) through `createManualSession` / `createOneOffSession`, `requestBooking`, `confirmBooking` and `saveTeacherPublicProfile`; resumable. No seeded teacher has an uploaded photo, so the profile shows initials until a Downtown photo is uploaded (then it is the chosen one). `seed:verify` has a Y16 section.

## My classes and the clash warning (Y17)

| Where / as whom | What you see | Try |
|---|---|---|
| `student.downtown@…` → **My classes** | His running classes: **Pure Mathematics · Grade 11** (Downtown, Hesham, Saturdays 16:00–18:00), **Physics · Grade 11** (teacher.premium's, Thursdays 15:00–16:30) — each with its weekly schedule, next session, **Open class** and **Leave class** | Open a class → the schedule and period, **Your attendance in this class** (Present / Late / Absent), and the three columns: next 3 sessions, upcoming exams, upcoming homework (teacher.premium's class lists "Electricity quiz" and "Homework: circuits"; no score anywhere) |
| `student.downtown@…` → Discover (Grade 11 pre-selected) → **English · Grade 11** at Downtown | Karim's class, **Saturdays 16:00–18:00**, Instant, no one enrolled — the same weekday and time as his Mathematics | **Enrol** → the dialog opens with "This overlaps your schedule — This overlaps Pure Mathematics · Grade 11 at Center 60 — Downtown on Saturdays 4:00 – 6:00 PM" and **Leave that class**; the confirm reads **Continue anyway** (Cancel to leave the seed as it is) |
| `student.workspace@…` → **My classes** | The workspace's Physics · Grade 12, tagged **Private class** with "Premium Physics" | The class page lists the open quiz and the homework |
| `parent.family@…` → **My classes** | The selected child's classes at that branch, with no Leave; the child selector when there are two | Open a class → schedule, attendance counts and the next 3 sessions — no exams or homework (parents see none in v1) |

- Written by `seedClashClass` (`prisma/seed.ts`, `DEV_Y_CLASH` in `prisma/seed-data/plan.ts`) through `createClassWithSessions`, from tomorrow to the full-year term's end; found again by subject, grade and teacher, so a re-run adds nothing. `seed:verify` has a Y17 section.

## The school year's end (Y18)

Egyptian National's school year ends on **30 June** — always already past at seed time (the latest 30 June is the current year end), so the 2025/26 prompt (or whichever year it is when you test) is open.

| Where | What you see | Try |
|---|---|---|
| Sign in as `student.downtown@…` (account grade **Grade 11**) | After any rating pop-up: **"The 2025/26 school year has ended. Move to Grade 12?"** with **Move to Grade 12 · Stay in Grade 11 · Remind me later**; the bell has "The 2025/26 school year has ended for Egyptian National…" | **Move** → refused: "Finish or leave these classes first." listing Pure Mathematics · Grade 11 (Downtown) and Physics · Grade 11, each with **Leave class**. **Remind me later** → gone until the next sign-in (nothing is written). Don't press Stay unless you mean it — it records this year's answer |
| `student.downtown@…` → Account → **Study details** | The same question in an amber block with Move · Stay above the grade picker | Pick Grade 12 and Save → refused with the same list |
| Sign in as `student.both@…` (Farida, account grade Grade 11) | No dialog, no notice | Account → Study details: "2025/26 school year: you chose to stay in your grade on <seed day>." |
| `admin@…` → `/admin/catalog` → Education systems | Egyptian National's row: "School year ends June 30" | Edit it: **School year ends — month** / **Day** (both "Not set" = never asked) |

- Written by `seedYearEnd` (`prisma/seed.ts`, `DEV_Y_YEAR_END` in `prisma/seed-data/plan.ts`): the two account grades through `setAccountGrade` **before** the year end is set (so neither counts as "set their grade themselves"), then the year end through `updateCatalogEntry`, then Farida's Stay through `recordYearDecision`. Each step is skipped when already done. `seed:verify` has a Y18 section.
- e2e answers the dialog **Remind me later** on every signed-in page (`e2e/support/year-end.ts`), which writes nothing — the seeded state survives a run.

## Users, a banned account and account support (Y19)

`user.banned@…` (Tamer Fathy) is banned by the platform admin with the reason *"Dozens of fake session bookings across branches in one week. Contact KayEdu to discuss reinstating the account."*

| Where | What you see | Try |
|---|---|---|
| Sign in as `user.banned@…` | Only **"Your account is suspended"** with the reason, "Contact KayEdu…" and **Sign out** | Open any address (`/en/explore`, `/en/account`, `/en/student/discover`) → back on the suspended page |
| `admin@…` → **Users** | Every account, newest first, 50 a page | Search `user.banned`, part of a name, or a seeded phone in any format (`+20 10…`, `010…`, Arabic digits); filter Kind, Banned, Premium (Premium now: `teacher.premium`; Expired: `teacher.expired`), Created |
| `admin@…` → Users → Tamer Fathy | Banned badge, the reason, who banned and when; the recent platform rows (Banned, Sessions ended) | **Unban** → sign in as `user.banned` works normally; ban again with a reason (they are signed out at once) |
| `admin@…` → any non-admin account → **Set a temporary password** | The password once, with Copy | Sign in with it → **Choose a new password** before anything else |
| `admin@…` → **Owners** | Every Owner with their center and its branches | Open an Owner's account or a branch |
| `admin@…` → **Watch** | Accounts ranked by self-service activity in the last 7 days (reservations, bookings, teacher requests, rate-limit window) and the self-service limits | **Ban** from a row |

- Written by `seedBannedAccount` (`prisma/seed.ts`, `BANNED_USER` and `DEV_Y_BAN` in `prisma/seed-data/plan.ts`) through the real writer `banUser`; an account already banned is left as it is. `seed:verify` has a Y19 section.
- Setting a temporary password on a seeded account replaces its seed password: on the **Choose a new password** screen, type the seed password again to put it back.

## KayEdu billing (Y21)

Every date is relative to the seed run's Cairo today, so the statuses hold for a few days after a reseed (Al Nokhba turns from Due soon to **Due** four days later).

| Where | What you see | Try |
|---|---|---|
| `admin@…` → **Billing** | Collected this month; **Premium prices**: 1 month EGP 180, 6 months EGP 800, 12 months EGP 1,500 (BUG6, from `lib/plans.ts`); **Centers**: Al Amal Learning Hub **Overdue** (with **Suspend**), Al Nokhba Academy **Due soon** ("in 4 days"), Center 60 **Paid up** (quarterly, paid about 3 months ahead), Future Skills Academy **No plan**; **Premium teachers**: teacher.expired **Overdue** (premium ended), teacher.premium **Paid up** | **Record payment** on Al Nokhba (the next month pre-filled) → Paid up, paid through moves. **Set plan** on Future Skills Academy. **Suspend** on Al Amal → the dialog lists its branch ("Will be suspended") — don't confirm unless you mean it (reinstate on the branch's page) |
| `admin@…` → Billing → Center 60 | Plan (quarterly, EGP 4,000/month, internal notes), Standing, branches, and **three payments — one voided** ("Recorded twice by mistake…") | **Void** a payment with a reason → paid through moves back at once |
| `admin@…` → Billing → teacher.premium | Premium until about a year ahead; one 12-month premium payment (EGP 1,500; EGP 6,000 on a database seeded before BUG6), a **Yearly** badge | **Record premium payment** → 1, 6 or 12 months with the price filled in; with a year left, any one of them passes and starts when the year ends; a second 12 months on top of that is refused ("at most 2 years from today") |
| `admin@…` → the bell | "Al Nokhba Academy's KayEdu subscription is due on <date>", "Al Amal Learning Hub's … is overdue …", "Khaled Fawzy's premium ended on <date> …" | Open one → that payer's billing page |
| `owner.nokhba@…` → the bell | "Your KayEdu subscription for Al Nokhba Academy is due on <date>. Contact KayEdu to pay." | Opens the dashboard |
| `owner.onboarding@…` → the bell | "Your KayEdu subscription for Al Amal Learning Hub is overdue — it was due on <date>…" | — |
| `teacher.expired@…` → the bell | "Premium ended on <date>. Contact KayEdu to renew." | Opens Account → Premium |

- Written by `seedBilling` (`prisma/seed.ts`, `DEV_Y_BILLING` in `prisma/seed-data/plan.ts`) through the admin's own writers (`setOrganizationBillingPlan`, `recordOrganizationPayment`, `voidPlatformPayment`) before the X1 phase, which records teacher.premium's premium payment (`recordPremiumPayment`). A plan is set only while the organization has none, payments only while it has none. `seed:verify` has a Y21 section.
- A plan switches nothing on or off: Al Amal stays **ONBOARDING** however overdue it is.

## Admin dashboard, branch health, announcements and notes (Y22)

| Where | What you see | Try |
|---|---|---|
| `admin@…` → **Platform** | The **Platform dashboard**: KayEdu's money (collected this month, expected per month — the three plans of centers with a live branch plus premium accounts: EGP 125 for the yearly one — and the overdue total from Al Amal), centers by state, branches, teachers (and how many premium), students, parents, sign-ups per week, sessions held and payments recorded per month, the most active branches | Open a most-active branch → its admin page. **Open billing** → Billing |
| `admin@…` → **Branches** | Each card's health: last session held, last staff sign-in, active students, sessions this week, **Setup: n of 5**. A branch with no recent sessions or unfinished setup (e.g. Al Amal Learning Hub — ONBOARDING, no session ever held) shows **Needs attention** with its reasons | **Needs attention (n)** filters the cards |
| `admin@…` → **Announcements** | Two published: "New: your admin dashboard shows branch health" (**All owners**) and "Exam season: check your schedule" (**All students**), both in Arabic and English | **New announcement** → All parents, English only → publish; **Unpublish** one |
| `owner.center60@…` (any Owner) → the bell | "KayEdu: New: your admin dashboard shows branch health" with its message under it; **not** the students' one | Open it → the inbox, the whole message |
| `student.downtown@…` (any student) → the bell | "KayEdu: Exam season: check your schedule"; **not** the owners' one. In Arabic: "KayEdu: موسم الامتحانات: راجع جدولك" | Unpublish it as the admin before opening it → gone from the bell; open it first → it stays |
| `admin@…` → Branches → **Centers & branch limits** → Al Nokhba Academy | **Internal notes**: "Asked about a second branch in March. Call the Owner before the next renewal." — by the platform admin | **Add note**; the same section is on every user's page (`/admin/users/[id]`) |

- Written by `seedAnnouncementsAndNotes` (`prisma/seed.ts`, `DEV_Y_ANNOUNCEMENTS` / `DEV_Y_NOTE` in `prisma/seed-data/plan.ts`) through `publishAnnouncement` and `addAdminNote`, near the end of the seed so every seeded account signed up before them (an announcement reaches only people who signed up before it was published). An announcement is published only while none has its English title; the note only while Al Nokhba has none with its text. `seed:verify` has a Y22 section.
- No notice is written at publish: each person's bell works out their announcements the first time it is read.

## Tester checklist (Y-batch)

One line per role, the account in parentheses: what the sidebar or first screen shows, then what to try. It keeps the X1 lines (premium, assistants, workspaces, the switcher) and adds every Y feature. Sidebar counts are the shared lists in `scripts/lib/expected-nav.ts`; the other figures come from the seed and its Y24 dry run (`seed:verify` section 10). Everything dated is relative to the day of the reseed — test within four days of it (Al Nokhba's "Due soon" turns "Due" on the fifth). Each line works in English and Arabic, at 375px and 1280px.

1. **Platform admin** (`admin@…`, password `SEED_ADMIN_PASSWORD`): 11 items (Z11 added Limits) — Branches · Platform · Catalog · Teachers · Users · Owners · Watch · Audit trail · Billing · Announcements · Limits. Try: **Platform** = the Platform dashboard (money, centers by state, sign-ups, most active branches); **Branches** = health per branch, **Needs attention** includes Al Amal Learning Hub; **Catalog** = Egyptian National's 12 grades in order with Move up/down and "School year ends June 30"; **Teachers** = premium by exact email; **Users** → search `user.banned` → Unban / Ban, Set a temporary password on another account; **Owners**; **Watch**; **Billing** = Al Amal **Overdue** (Suspend), Al Nokhba **Due soon** (in 4 days), Center 60 **Paid up** (three payments, one voided), Future Skills **No plan**, teacher.premium Paid up, teacher.expired Overdue, premium EGP 500/month; **Announcements** = two published (All owners, All students); Al Nokhba's page has the internal note; a branch page → **Open as support** with a reason (60 minutes) → the red banner, money refused, **Exit**, then **Audit trail** shows the support rows (the branch's own trail doesn't). The bell: Al Nokhba due soon, Al Amal overdue, Khaled Fawzy's premium ended.
2. **Owner, Center 60** (`owner.center60@…`): 17 items — Dashboard · Reception desk · Schedule · Sessions · Approvals · Classes · Students · Follow up · Teachers · Analytics · Expenses · Refunds · Settlements · Workbooks · Codes · Audit trail · Settings, at both Center 60 branches. Try: Downtown **Users & roles** → `receptionist.former` shows Activate and **Remove**; **Settlements** → Older settlements → **Mark paid** Mona's legacy APPROVED period; **Classes → Holidays** → Founders' Day (demo) 4–13 days ahead → Remove → Restore; Settings → General → **Location**; the bell: "KayEdu: New: your admin dashboard shows branch health" (never the students' one); the branch sidebar foot reads "Powered by KayEdu".
3. **Manager, Downtown** (`manager.downtown@…`): the same 17 items. Try: **Approvals** → Class requests → Walid Ashour's (not a teacher here, his phone) → **Approve** opens New class prefilled → Create class and approve; Schedule changes → Mona's reschedule (Approve → Reschedule dialog) and Hesham's end class; **Settlements** day view → a day in the last seven → **Pay teacher** → Print slip; **Not settled only** → Pay all; a day 8+ back is Settled; **Sessions** → Revision clinic (discounts) (6 days back): three discounts, one per bearer; Mock exam (session discount) (8 days back): Session discount · 10%; **Classes** → Arabic · Grade 10: "21 of 20 seats" in amber, maximum 30; Physics · Grade 12 → enrol the grade-warning student (printed by the seed) → "Is this the right student?"; **Students** → Grade differs from account chip, **Promote** Grade 10 → 21 students → Grade 11; the Physics · Grade 12 revision 16 days ahead (60 seats, 3 booked); **Workbooks**: Physics revision workbook Owed EGP 100, Algebra problem book Paid ahead EGP 300, Exam-week booklet 17 on hand, Physics past papers (class only) 13 on hand (Students of this teacher), Chemistry summary sheets (sold out) Out of stock and Settled — Delete it; **Codes**: Algebra online sessions (access codes), 17 cards on hand — Receive cards, sell one, void it; a live session → **Discount for this session**.
4. **Receptionist, Downtown** (`receptionist.downtown@…`): 8 items — Dashboard · Reception desk · Schedule · Sessions · Students · Follow up · Workbooks · Codes. Try: the desk on today's class session → a student who isn't enrolled → **This session only** (Enrol disabled, "needs the Manage classes permission"); check in with **Bought** ticked on an attached workbook; Workbooks → **Sell** / **Void**, no New workbook, no cut column.
5. **Accountant, Downtown** (`accountant.downtown@…`): 5 items — Dashboard · Analytics · Expenses · Workbooks · Codes (read-only; every code masked). Try: Analytics over the last ten days → **Discounts**: 6 discounted payments (Z5 added Exam prep); over the last week → **Workbooks and codes**: 21 sold, EGP 1,850 (branch 359, teachers 1,491) — Workbooks 18 copies EGP 1,400, Codes 3 codes EGP 450; Expenses → Categories.
6. **Former receptionist** (`receptionist.former@…`): no sidebar — the hub's empty state; the bell: "You no longer have access to Center 60 — Downtown." Try: after the Owner's Activate, sign in again → the Receptionist sidebar.
7. **Manager, Nasr City** (`manager.nasrcity@…`): the 17 items at Nasr City (Workbooks and Codes show by permission; Nasr City's lists are empty). Try: Approvals → Session requests → Salma's (Room C preferred, marked Revision) → New session opens with Revision ticked; Bookings → Biology final revision (17 days ahead): 2 pending, 1 confirmed; Settlements → Salma's legacy APPROVED period (no Mark paid for the manager who drafted it).
8. **Receptionist / Accountant, Nasr City** (`receptionist.nasrcity@…`, `accountant.nasrcity@…`): 6 and 5 items, as at Downtown; Nasr City has no workbooks.
9. **Owner, Al Nokhba** (`owner.nokhba@…`): the 17 items at Al Nokhba Academy. Try: the bell — "Your KayEdu subscription for Al Nokhba Academy is due on <date>. Contact KayEdu to pay." (opens the dashboard) and the owners' announcement. **Receptionist, Al Nokhba** (`receptionist.nokhba@…`): 6 items.
10. **Owner, onboarding** (`owner.onboarding@…`): the 17 items at Al Amal Learning Hub (ONBOARDING). Try: the bell — "Your KayEdu subscription for Al Amal Learning Hub is overdue — it was due on <date>. Contact KayEdu to pay."
11. **Owner, suspended** (`owner.suspended@…`): no branch — the select-centre empty state.
12. **New Owner from the invitation** (`owner.invited@…`, no account yet): signed out, open `/en/invite/seed-owner-invite-al-amal-dev-only` → **Create an account** → "You're joining Al Amal Learning Hub as Owner", the email fixed, no intent cards → register → Al Amal's dashboard with "You're now Owner at Al Amal Learning Hub". Once only.
13. **Teacher at both branches** (`teacher.shared@…`, Hesham): 15 items — Dashboard · Sessions · Calendar · Students · Classes · Branches · Exams & homework · Approvals · Earnings · Settlements · Workbooks · Codes · Assistants · Workspaces · Centers profile. Try: **Classes** → My classes under All branches with the Branch filter; My requests → End class (Mathematics · Grade 11) → **Withdraw**; **Centers profile** → Public profile (bio; hide it); **Workbooks** → Paid ahead EGP 300 (and the codes product, badged Codes); **Codes** → Paid ahead EGP 140, no code shown; **Settlements** per branch (Settled / Held by the branch).
14. **Teacher, Downtown** (`teacher.downtown@…`, Mona): 15 items (Codes shows with her workbooks; its page is empty). Try: **Classes** → My classes → Arabic · Grade 12 → the session already asked about shows **Waiting for the branch** → Withdraw; Ask to reschedule / cancel another; **Workbooks** → Owed to you EGP 100; the free teacher: Assistants and Workspaces show the premium card.
15. **Teacher, Nasr City** (`teacher.nasrcity@…`, Salma): 13 items — no Workbooks or Codes (she has neither). Try: Sessions → her pending session request marked **Revision**.
16. **Teacher across organizations** (`teacher.crossorg@…`, Mahmoud): Nasr City and Al Nokhba under All branches. Try: **Branches** → request a class at Downtown.
17. **Teacher with no branch** (`teacher.new@…`, Walid): the hub → "Find a branch to teach at" → **Branches** (the directory); his pending request at Downtown — a second one there is refused; ask Nasr City instead.
18. **Premium teacher** (`teacher.premium@…`, Amira): 13 items — no Workbooks or Codes (she has no product at a branch; her workspace's are on its own tabs). Try: Workspaces → **Premium Physics** (2 classes, 9 students, today's live session, the share code, the Workbooks and Codes tabs — Z8); Assistants (two linked, one waiting invite `SEED-ASST-NVTE`); Earnings (Downtown + the workspace); Account → Premium (about a year ahead, from a 12-month premium payment).
19. **Premium lapsed** (`teacher.expired@…`, Khaled): 6 items — Workspaces · Calendar · Exams & homework · Earnings · Assistants · Branches. Try: Chemistry Circle is read-only with the renew banner; the bell — "Premium ended on <date>. Contact KayEdu to renew." → Account → Premium.
20. **Assistant, Full** (`assistant.premium@…`): 7 items — Home · Exams & homework · Classes · Workspaces · Requests · Overview · Earnings. Try: check a student in on today's workspace session. **Assistant, check-in** (`assistant.checkin@…`): 2 items — Home · Workspaces; check in and take a payment there, no Earnings.
21. **Student, Downtown** (`student.downtown@…`, Youssef): 6 items — My schedule · My classes · Calendar · Exams & homework · Discover · My requests. Try: the rating pop-up first (no close, Escape ignored, Submit after every star), then **"The 2025/26 school year has ended."** → Move to Grade 12 → refused with his running classes → **Remind me later**; **My classes** → Pure Mathematics · Grade 11 and Physics · Grade 11; Discover → **English · Grade 11** at Downtown → Enrol → the clash warning (Cancel); Discover → **Revisions** (both) and **Branches** (addresses); the bell — "KayEdu: Exam season: check your schedule".
22. **Student at two organizations** (`student.both@…`, Farida): 6 items. Try: no year-end dialog; Account → Study details: "you chose to stay"; the child selector of her two parents shows both branches.
23. **Student, Nasr City** (`student.nasrcity@…`, Mariam): 6 items. Try: she is booked on the Downtown revision; book English · Grade 6 at Downtown (Instant, at most 3 per session).
24. **Student with no branch** (`student.new@…`, Omar): Discover; My requests shows his pending reservation.
25. **Workspace student** (`student.workspace@…`, Seif): My classes → Physics · Grade 12, tagged **Private class**; Exams & homework → the open quiz, the homework, the revealed "Forces test". **Invited student** (`student.invited@…`, Malak): the bell and hub show the workspace invitation → Accept / Decline.
26. **Parent of two** (`parent.family@…`, Hanan): 3 items — My schedule · My classes · Calendar. Try: My classes for Yara (Downtown) and Ziad (Nasr City) with the child selector, no Leave, no exams. **Parent of one child at two branches** (`parent.nokhba@…`, Ashraf): Farida at Al Nokhba and Downtown.
27. **Several experiences** (`multi.experience@…`, Rami): lands on the teacher dashboard (its default view); the switcher marks Teacher **Default** → Remove default → sign-in shows the hub with Teacher, Student and Parent.
28. **Banned** (`user.banned@…`, Tamer): only "Your account is suspended" with the reason, whatever address you open; Sign out.
29. **Guest** (signed out): sign-in → **Continue as guest** → `/explore`: Classes with the Branch filter, **Revisions** (both), Branches (Downtown and Nasr City with an address and Open in Maps; since BUG4 also Al Amal Learning Hub, which is still being set up), a class card → Hesham Mansour's public profile; the KayEdu logo in the header.

## Tester checklist (Z-batch)

One line per role, the account in parentheses, in the Y list's style: the sidebar, then what to try for each Z feature (the prompt in brackets). Sidebar counts are the shared lists in `scripts/lib/expected-nav.ts` (a teacher's Workbooks and Codes show only with a product at a branch); the figures come from the seed and its Z18 dry run (`seed:verify` sections 9–12). Test within four days of the reseed, in English and Arabic, at 375px and 1280px. Z15–Z17 apply everywhere: on a phone a list's main action sits in a bar at the thumb, filters are one **Filters · n** button opening a bottom sheet, dialogs rise from the bottom, buttons press, nothing moves with reduced motion on.

1. **Platform admin** (`admin@…`): 11 items — Branches · Platform · Catalog · Teachers · Users · Owners · Watch · Audit trail · Billing · Announcements · Limits. Try: **Limits** — 28 limits in eight groups, each with what it counts, the value in force, the default and the range; **Edit** one (type Arabic digits too) → **Changed** and when → **Reset to default**; the **Security floor** badges cap at 3× the default [Z11]; **Audit trail** → Category **Discounts**, **Who**, **From / To** with times, the `platform.limits.update` row and, after the first read of the day, one `audit.prune` row [Z10, Z11]; **Watch** → limits in force, **Change limits** [Z11]; **Users** → an account → Edit asks for the name in English and in Arabic [Z12]; no "Join a private class" anywhere [Z3].
2. **Owner, Center 60** (`owner.center60@…`): 17 items at both branches. Try: the top bar shows the full branch name, wrapping on a phone [Z3]; **Settings → General** has no scheduling-conflicts card [Z3]; **Analytics** → **See discount details** under Whole Management → the **Branch** filter narrows every section [Z5]; **Audit trail** → the **Discounts** tab, the **Who / From / To** row, "Showing the last 30 days" and how long rows are kept [Z10]; after a tester signs up with `01000001301`, the bell: "Salma Fathy signed up and was linked to their record at Center 60 — Downtown" [Z13].
3. **Manager, Downtown** (`manager.downtown@…`): 17 items. Try: **Sessions** → English · Grade 6 → a closed session from the history's first two weeks: the late joiner (the seed prints "late joiner: …") is not on the roster and the "/ expected" count is one lower; a later one has their row [Z4]; **Classes → Physics · Grade 12 → Enrol** the grade-warning student (the seed prints the name) → **Move them to Grade 12** → the confirmation lists Arabic · Grade 10 → they leave it and join [Z4]; **Exam prep (percent split)** (about ten days back) → the receipt leads with **Total collected** large, the split line "branch EGP 7.50 (25%), teacher EGP 22.50 (75%)", a bold Total collected row; print it — the totals are on page one [Z5]; a live session → **Record payment** → Discount 20 % → Split → **Branch's part as Percent** 25 → "EGP 6.00 · 25%" for a 120 EGP session [Z5]; **Analytics → See discount details**: 6 payments, EGP 125 — branch 62.50, teachers 62.50 [Z5]; **Workbooks** → Physics past papers (class only), 13 on hand — sell to a student who was never Mona's is refused [Z6, AA8]; Chemistry summary sheets (sold out) — Out of stock, Settled → **Delete workbook** [Z6]; **Codes** → Algebra online sessions, 17 cards on hand → Sell, Void [Z7, AA8]; **Sessions → New session**: Teacher first, picking one narrows the classes; a clash shows the amber list and **I understand** [Z3]; the roster is compact cards with a **⋯** menu (Record payment, Void, Refund open dialogs) [Z15]; **Students → Salma Fathy → Account**: "Not linked yet" → **Link to an account**, or after the sign-up **Unlink** [Z13]; **Register student**: both names required, each in its own script [Z12].
4. **Receptionist, Downtown** (`receptionist.downtown@…`): 8 items. Try: the grade warning's **Move** is disabled with "Moving a student up needs permission …" [Z4]; **Codes**: in-stock codes masked, no Show, no Add codes; **Sell** shows the sold code in full [Z7]; the class-only workbook refuses a walk-in [Z6]; at the desk the newest **Recent check-in** pulses once [Z17]; on `/ar/…` every list shows Arabic names [Z12].
5. **Accountant, Downtown** (`accountant.downtown@…`): 5 items. Try: **Analytics** (a range covering the last two weeks) → Discounts: 6 payments → **See discount details** [Z5]; **Codes**: every code masked, sold ones too [Z7].
6. **Manager, Nasr City** (`manager.nasrcity@…`): 17 items. Try: **Teachers → Sherif Hamdy** → Identity → **Linked account**: "Not linked yet"; after a sign-up with `01000001302`, the email and **Unlink**; the bell's link notice [Z13].
7. **Teacher at both branches** (`teacher.shared@…`, Hesham): 15 items, the last **Centers profile** [Z9]. Try: **Sessions** opens on **Today**, then **Upcoming** and **Past** tabs with counts [Z9]; a session page → **Session note**, then **Exams and homework** → **Add exam for this session** (the builder names the session; Back returns to it) [Z9]; **Codes** → In stock 17, Sold 3, Earned EGP 360, **Paid ahead EGP 140**, never a code [Z7].
8. **Teacher, Downtown** (`teacher.downtown@…`, Mona): 15 items. Try: **Sessions → Request a session** (a dialog; at the thumb on a phone) [Z3, Z17]; **Exams & homework → New**: **Publish** is the primary button, **Save as draft** beside it; with items missing, Publish says how many [Z3]; **Earnings** (last week) → the Downtown card's Workbooks line still counts the sold-out workbook after the manager deletes it [Z6].
9. **Teacher, Nasr City** (`teacher.nasrcity@…`, Salma): 13 items. Try: Sessions' three tabs; nothing seeded for her in Z.
10. **Premium teacher** (`teacher.premium@…`, Amira): 13 items. Try: **Workspaces → Premium Physics → Workbooks**: Physics S3 revision booklet, 18 on hand, 2 sold, **Yours** EGP 100, **Settled**, no Pay button; **Codes**: Physics online sessions, 4 cards on hand [Z8, AA8]; **Earnings** → Premium Physics: "2 copies sold · 1 code sold · earned EGP 180.00" [Z8]; today's live workspace session (after 00:40 Cairo) → **Workbooks and codes** card, **Add exam for this session** [Z8, Z9].
11. **Premium lapsed** (`teacher.expired@…`, Khaled): 6 items. Try: Chemistry Circle's Workbooks and Codes tabs read only — no New, no Sell [Z8].
12. **Assistant, Full** (`assistant.premium@…`): 7 items. Try: a workspace session → **Add exam for this session** beside Add homework [Z9]. **Assistant, check-in** (`assistant.checkin@…`): 2 items; on today's workspace session sell and void the booklet, no Workbooks or Codes tab [Z8].
13. **Student, Downtown** (`student.downtown@…`, Youssef): 6 items. Try: the hub's **Join a private class** card and Account → Private classes [Z3]; My schedule and Calendar start each class from the day he joined it [Z4].
14. **Workspace student** (`student.workspace@…`, Seif): Exams & homework → the revealed "Forces test" shows the percentage large with "n / m points" under it [Z3].
15. **Parent of two** (`parent.family@…`, Hanan): 3 items. Try: **Join a private class** shows [Z3]; on `/ar/parent` the children's names in Arabic [Z12].
16. **A new sign-up** (signed out, `/en/register` or `/ar/register`): the form asks for a **mobile number** and the name in English and in Arabic [Z12, Z13]. With **`01000001301`** → the student portal as **Salma Fathy**, her Downtown class, the bell "Your account is linked to Center 60 — Downtown's record"; with **`01000001302`** → the teacher portal as **Sherif Hamdy** at Nasr City; the same phone again → "This phone number already has an account — sign in instead" [Z13]. A reseed keeps a linked record linked — Unlink first to try again.
17. **Guest** (signed out): **`/en/kayedu`** and **`/ar/kayedu`** — the hero, the four bands (centres first), eight questions, the contact line; **What is KayEdu?** in every Explore header and under the sign-in card [Z14]; on a phone, Explore's filters are one **Filters · n** button [Z16]; Discover/Explore → a class: **Enroll** on the first screen on a phone [Z17].

## Running it

```text
npm run seed:preflight           # BEFORE the wipe: password, project refs, service-role key, one probe auth user (created, read back, deleted)
(bash) export ALLOW_DEV_WIPE=yes      (PowerShell) $env:ALLOW_DEV_WIPE="yes"
npm run db:wipe-dev              # you type the project ref to confirm
npm run db:seed                  # re-runs the same Auth check first; safe to run again if it is interrupted
npm run seed:verify
(bash) unset ALLOW_DEV_WIPE           (PowerShell) Remove-Item Env:ALLOW_DEV_WIPE
```

**`seed:verify` section 10 (Y24)** checks every Y feature above with expectations written out in `scripts/seed-verify.ts` itself, never read from the seed's code. Some are relative to the seed day (the holiday 4–13 days ahead, the requests, Al Nokhba due in 4 days, unsettled last 7 days), so run it right after `db:seed`, as above. **Section 12 (Z18)** does the same for the Z-batch, one heading per prompt (Z1 … Z17): the ones whose data sits in an earlier section's fixture (Z2 → 11, Z5's split, Z6 and Z7 → 10, Z8 → 9) are named there. On a local database (no Supabase Auth) the login-dependent steps print SKIP and the images INFO; staging and dev run every check.

The wipe empties the application tables only, then puts back the rows a migration seeds (Z10's `AuditPruneMarker` row — Z-FIX1). It never touches `_prisma_migrations`, the `auth` / `storage` schemas, RLS settings or any Supabase-owned object — so Supabase Auth users from earlier seeds stay.

**Auth users the seed does not own.** The seed stamps each account it creates with a marker (`app_metadata.kayedu_seed`, writable only through the admin API) and resets only accounts that carry it. An auth user outside its list is never modified or deleted — the preflight and the seed's summary list them. If an auth user already has a *seed address* but no marker, the preflight fails and the seed refuses to run rather than reset someone else's password: delete it in the Supabase dashboard or pick another `SEED_EMAIL_DOMAIN`.

**After the wipe, an old account that signs in** (one of the other auth users above, e.g. your own) still authenticates — Auth was not touched — but its application `User` row is gone, so the first request creates a fresh, blank one: no centre, no role, `isPlatformAdmin` false. It lands on the select-centre / Discover empty state. Use `admin@…` for the platform admin, or re-flag your own user afterwards (`UPDATE "User" SET "isPlatformAdmin" = true WHERE email = '…'`, in the Supabase SQL editor).
