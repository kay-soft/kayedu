# KayEdu — Phase 2 Backlog

> Everything deliberately **not** built in Phase 1, with the reasoning attached. `00-master-product-spec.md` §6 points here; this file is the detail.
>
> **Why this file exists.** §6 used to be one comma-separated line. That is enough to say "no" in a meeting and nowhere near enough to *re-decide* six months later, when the person asking has a real reason and nobody remembers what the item actually depended on. Every entry below therefore carries three things: **what it is**, **why it was deferred**, and **what it depends on** — the concrete precondition that would have to exist before building it is even sensible.
>
> **How to use it.** A center request that lands in the "Roadmap / Phase 2" bucket of `00-master-product-spec.md` §8 gets written down here, not remembered. An entry moving into a milestone gets deleted from here and written into `03-build-order.md` — an item living in both places is a bug, the same way a doc disagreeing with code is.
>
> **Not the same as Open Decisions.** `00-master-product-spec.md` §2.2 tracks questions with no answer yet. This file tracks answers we already have: "yes, later, and here is why not now."

---

## 1. Dynamic, session-aware QR check-in tokens

**What it is.** Replace the static printed card payload (`KAYEDU|{centerId}|{studentCode}`) with a rotating token that encodes the *session* as well as the person — a per-session or short-TTL code shown on a phone, verified server-side against a clock.

**Why deferred.** Phase 1's static card is a deliberate decision, not an oversight — see `00-master-product-spec.md` §5 "Check-in & the QR payload". A printed card works with no smartphone, no battery, no signal and no app install, which is the actual condition at the reception desk of an Egyptian center. A dynamic token converts a working offline flow into one that needs connectivity at exactly the moment (the rush) when connectivity is least reliable.

**Depends on.** A real, observed impersonation problem that reception's photo check does not catch; and either a student mobile app or a reliable in-browser student session on a phone the student actually carries. Also depends on the offline story (M21) — a rotating token and an offline queue are in direct tension and would have to be designed together, not separately.

---

## 2. Cross-center teacher conflict detection *(teacher-side warning built at AA10; the branch side stays here)*

**What it is.** Warn **a branch** when its teacher's session there overlaps that teacher's session at another branch — a genuinely cross-tenant read.

**Why deferred.** Every conflict check in Phase 1 is deliberately **within one center** (`00-master-product-spec.md` §5 "Scheduling", `02-architecture.md` §11). Detecting a cross-center clash means one center learning that a teacher works somewhere else, when, and with which class — precisely the leak M12's teacher-detail fix closes on purpose. The feature is not hard to build; it is hard to build *without* breaking the isolation guarantee the product is sold on.

*(Y5: the time picker's busy times, `checkBusyTimesAction`, are `centerId`-scoped like every other conflict read — they mark only the active branch's bookings.)*

*(AA10, D-AA10-4 — narrowed: the **teacher-side** half is built. When a teacher writes a slot in their own workspace, or files a class or session request to a branch, the teacher is warned about **their own** sessions at every branch and workspace they hold ("You already have … at … at this time" — **Continue anyway**), never blocked and never shown another teacher's data (`lib/db/own-schedule.ts`, a union of per-centre scoped reads of the teacher's own rows). What stays here is the **branch** side: a branch still never sees where else its teacher works, and its own room/teacher conflict check is unchanged and `centerId`-scoped.)*

**Depends on.** A teacher-consented disclosure model: the teacher, not the center, opting in to publish busy/free intervals (never class, student or center identity) across their own centers. That is a new consent entity plus a free/busy read path that is not `centerId`-scoped — a category of query this codebase currently has exactly one of (`lib/db/discover.ts`) and treats as an explicit exception.

---

## 3. Waitlist + reservation expiry

**What it is.** When a class is full, let a student join a waitlist and be promoted automatically as seats free up; and expire a `PENDING` reservation nobody acts on after N days.

**Why deferred.** Phase 1's rule is the simple one: enrollment is hard-capped by room capacity, a student may still *request* a full class, and staff cannot approve past the cap (`00-master-product-spec.md` §5 "Capacity"). A waitlist adds ordering, fairness, promotion timing, and a notification the moment a seat opens — and notifications are themselves deferred, so a waitlist would silently promote people who never find out.

**Depends on.** The notification layer (entry 9's announcements — delivered at Y22 as one-way in-app notices, D-Y22 — or an SMS/WhatsApp channel). Expiry additionally depends on a scheduled job — and since R4 removed the session-generation cron, the product has none at all; expiry would introduce the first.

---

## 4. Employee HR: staff attendance, leave and payroll

**What it is.** Treat staff as employees, not just accounts — shift schedules, clock-in/out, leave balances, salaries and payroll runs.

**Why deferred.** KayEdu's financial model is per-session student payments and teacher shares. Payroll is a different ledger with different legal obligations (tax, insurance, Egyptian labour law) and different auditors. Bolting it onto the payment ledger would put two unrelated kinds of money in one place and break the "one snapshot rule for all money" clarity `01-data-model.md` §3 rests on.

**Depends on.** Teacher settlements (M14) proving out first — a payout record with DRAFT/APPROVED/PAID is the smaller, session-derived cousin of a payroll run, and its shape should inform payroll's rather than the reverse. Also depends on a legal review of Egyptian payroll requirements.

---

## 5. Learning content: materials, question bank, richer assessments, grades, progress, teacher notes

> **Narrowed again at AA11 (19 Dec 2026, D-AA11-1):** **essay (free-text) questions with manual marking** by the teacher or an assistant are built (`03-build-order.md` AA-batch AA11), so they are no longer deferred here.
>
> **Narrowed by the W-batch (3 Nov 2026, W-C1).** Teacher-built **multiple-choice exams and homework** — one correct option, text only, one attempt, auto-graded, in centre classes and PERSONAL workspaces — moved into `03-build-order.md` W2–W4 and W9 (`00-master-product-spec.md` D-W01…D-W11, D-W26), so they are no longer listed here. What stays deferred is everything else below. That includes **images in questions** (wait for Cloudinary, M20 — at branches and in workspaces alike, D-W42), **any other question type** (multi-select, file answers), **more than one attempt**, **assessments seen by centre staff or parents** (D-W11), a **gradebook** across assessments, and a **reusable question bank**.

**What it is.** The LMS half of an education platform — uploading materials, a reusable question bank, question types beyond single-answer multiple choice and essays (multi-select, file answers), gradebooks, per-student progress tracking, and private teacher notes on a student.

**Why deferred.** This is a second product, not a feature. KayEdu Phase 1 is an **operations** system: who came, who paid, who gets what share. Every item here is content and pedagogy, needs its own storage/permission/ownership model (who owns a question a teacher wrote at a center they later leave?), and none of it is what a center pays for on day one.

**Depends on.** A settled answer to content ownership under the teacher-is-portable model (`01-data-model.md` §1 principle 1); plus session-level file uploads actually shipping — `session-uploads/` is provisioned as a bucket with no code path writing to it (`02-architecture.md` §10). Grades and progress additionally depend on academic terms (entry 11).

---

## 6. AI: paper-to-digital capture and question generation

**What it is.** Photograph a handwritten attendance sheet, exam or worksheet and digitize it; generate exam questions from material.

**Why deferred.** It presupposes the content layer in entry 5 and, for paper capture, a level of trust in extracted data that an append-only financial/attendance ledger cannot casually grant — an OCR mistake on an attendance sheet is a wrong money row. Any capture path must land in a **staging** area a human confirms, never straight into `SessionAttendee`/`Payment`.

**Depends on.** Entry 5; a staging-and-review pattern (shared with entry 10's import); and a per-center cost model, since inference is a real recurring cost the current pricing does not account for.

---

## 7. Online payments: gateway, checkout and webhooks

**What it is.** Students or parents paying online (Fawry, Paymob, InstaPay APIs, cards) with a webhook confirming settlement.

**Why deferred.** Phase 1 records payments taken at the desk; it never *processes* one (`00-master-product-spec.md` §2). A gateway introduces asynchronous, externally-authored money events — a webhook can arrive twice, late, or for a payment the center already recorded by hand — a fundamentally different reliability problem from a receptionist pressing a button. It would also reopen the debt question, since online payment naturally implies paying ahead.

**Depends on.** Idempotent, externally-keyed money writes (M21's client-UUID dedupe is the same primitive one layer out); a settled position on prepayment/credit, which Phase 1 explicitly does not have (§2 "Student debt"); and a payment-provider contract per center.

---

## 8. Zoom / Google Meet integration

**What it is.** Attach a live meeting link to a session, auto-create it from the class schedule, and reconcile online attendance.

**Why deferred.** Online teaching is out of Phase 1 scope. A meeting link on its own is a text field nobody needed; the version worth building reconciles *who actually joined* against the roster, which is a second attendance source with its own truthfulness problem sitting next to the desk's.

**Depends on.** A decision that KayEdu supports hybrid/online sessions at all, and per-center OAuth credentials for a provider.

---

## 9. Platform operations: support tickets, module entitlements *(billing plans delivered at Y21; announcements delivered at Y22)*

**What it is.** In-app support ticketing between a center and KayEdu; and gating features per plan (module entitlements). *(Billing plans for invoicing and reminders were delivered at Y21, D-Y21, and platform-wide or per-center announcements at Y22, D-Y22 — see the notes below.)*

**Why deferred.** `Center.plan` was a free-text field with an editor and no behavior behind it; it **was removed entirely at M19** rather than left to imply a billing system that does not exist (`00-master-product-spec.md` §5 "Center lifecycle"). Module entitlements are explicitly rejected for Phase 1 — one product, configured, never forked per center (§8) — and a plan flag that switches features on and off is the first step toward that fork. Support tickets and announcements both need the messaging entity this app has nowhere: the Approvals screen's "contact" action was punted for exactly this reason (`03-build-order.md`, Approvals).

**Depends on.** A real billing relationship with more than one paying customer (the `Organization` model at M11 is the entity that would carry it); and one messaging/notification substrate serving tickets, announcements and Approvals-contact together, rather than three one-off inboxes.

**Y21 note (3 Dec 2026, D-Y21) — narrowed.** **Billing plans for invoicing and reminders are delivered**: an organization may carry a billing plan (`OrganizationBilling`), KayEdu records what it is paid (`PlatformPayment`), statuses are worked out on read, and owners and premium teachers are reminded in the bell (`00-master-product-spec.md` §5.1 D-Y21, `03-build-order.md` Y21). What stays here: **module entitlements** (still rejected — a plan switches nothing on or off), **gating features per plan**, **support tickets** and **announcements**. Self-serve payment stays backlog entry 7.

**Y22 note (3 Dec 2026, D-Y22) — narrowed again.** **Announcements are delivered**: a platform admin publishes one to everyone, all owners, all staff, all teachers, all students, all parents or one center, in Arabic, English or both, and each person sees it in their bell — computed on read, never fanned out — until it is unpublished (`00-master-product-spec.md` §5.1 D-Y22, `03-build-order.md` Y22). What stays here: **support tickets** (a two-way conversation between a centre and KayEdu, which announcements are not), **module entitlements** and **gating features per plan** (still rejected). Announcements stay one-way and in-app only: no email, SMS or WhatsApp delivery (backlog entries for those channels), no scheduling, no read receipts per person.

**W-batch note (3 Nov 2026, W-C2 / W-C5).** Two things nearby are now in the build and are **not** this entry. (1) **Premium teachers** (`03-build-order.md` W6, D-W14): a platform admin sets an end date on a *teacher's* account, with no payment flow. It is not a centre plan and switches nothing on or off for a centre, so "module entitlements" for centres stay rejected. (2) **The in-app inbox** (W1, D-W12) is the notification substrate this entry depends on, and it carries system notices only. Support tickets, announcements and Approvals-contact stay here and would build on it.

---

## 10. Data import with a staging area and duplicate review

*(Partly delivered at AA9, T3 — D-AA9-11: a branch imports students' and teachers' **records** from an Excel template, with a preview — valid rows, errors, duplicates under the hand-add rules — and nothing written until "Import N rows" (`03-build-order.md` AA9). What stays here is the rest, below: a staging table, a row-by-row review with the match panel (link or new, per row — the import links a global-email match itself and refuses the others), and importing classes, enrollments or history.)*

**What it is.** Onboarding import — a center arrives with its students in a spreadsheet — landing in a staging table, run through the duplicate-match workflow, reviewed row by row, then committed.

**Why deferred.** Listed as a pre-deployment item since M10 and not reached; a half-built import (or an import without duplicate review) is worse than none, because it is the fastest possible way to create exactly the duplicate-person mess `01-data-model.md` §6 exists to prevent. **Export is different** — it is a Phase 1 pre-deployment requirement and stays in M20.

**Depends on.** M3's duplicate-match panel, which already exists and is the right reviewer UI; plus a staging model that is deliberately *not* a tenant table of real records until commit.

---

## 11. Academic year and term entities (beyond R4's term presets)

**What it is.** First-class `AcademicYear` / `Term` records that enrolments, billing, analytics and grade promotion **hang off**: term-based enrolment (enrol a student "for Semester 2" rather than in a class open-endedly), billing by term, term-scoped analytics, automatic grade promotion at a term boundary, and report cards.

**What R4 already built — and why it is not this.** R4 shipped centre **term presets** (`CenterTerm`: a name and two dates, Settings → Terms — `03-build-order.md` R4, `00-master-product-spec.md` §5.1 "Class periods and centre terms"). A preset only **fills** a class's `startDate`/`endDate`; the dates are copied, so renaming, redating or deleting it never moves a class. (AA5, D-AA5-1: the class also remembers which preset it came from, so a term's classes can be copied to the next one with their students, or ended together. That is grouping; enrolment, billing and promotion still hang off nothing.) That is a form convenience over a class's own period, not an entity anything hangs off — which is exactly what this entry still describes, so it stays here and does not appear in `03-build-order.md`.

**Why deferred.** Phase 1 is date-ranged, not term-ranged: analytics filters by day/week/month, a class's sessions come from its own period (R4), and no entity says "this is the end of a term" in a way enrolment, money or promotion could act on. **This resolves a live inconsistency the docs carried until now** — `00-master-product-spec.md` §4.1 item 4 promised "promote grade **at term end**" while no `Term` or `AcademicYear` model existed anywhere in `prisma/schema.prisma`. The shipped behavior is a **manual, staff-initiated bulk grade promotion** with no term trigger, and §4.1 now says exactly that.

**Depends on.** Mostly a modelling decision waiting on demand. Everything that would consume it (term-scoped analytics, automatic promotion, term-bounded enrolment, report cards) is itself deferred, so introducing the entity first would add a dimension to every query for no current reader. Entries 5 (grades/progress) and 17 (reporting) are its real customers. **Billing by term** additionally depends on prepaid packages/subscriptions, which Phase 1 excludes outright (`00-master-product-spec.md` §2 "Prepaid / packages / discounts / monthly subscriptions" — pay-per-session only — and this file's "Also deferred" row on packages). A future entity should be able to adopt R4's presets (a preset becomes, or links to, a `Term`) without moving any class, since classes only ever stored dates.

---

## 12. Phone / OTP registration and multi-factor authentication

**What it is.** Signing up and signing in with a phone number and a one-time code, and a second factor for staff and owners.

**Why deferred.** Supabase Auth owns credentials and email/password is what Phase 1 wires (`02-architecture.md` §3). SMS OTP has a real per-message cost and needs a provider contract — the same one the deferred notification layer needs — and MFA is a hardening step that belongs after there is production data worth protecting.

**Depends on.** An SMS provider (M20 provisions the account; the *feature* is this entry). **Z13 note (re-decided at GO3, D-GO3-2):** a phone links nobody by itself; its owner is asked, center by center. Verifying that phone by a WhatsApp code was not this entry, and **GO2 built it** (D-GO2-9): a code by WhatsApp confirms the phone, a confirmed phone signs in with the password, and the code resets a forgotten password. What stays here: a code **instead of** a password, SMS for people without WhatsApp, and MFA. **F3 note:** parent access no longer keys on a phone (OD-6 decided — a one-time code from the student or the branch, `00-master-product-spec.md` §5.1 "Parent role & portal"). An OTP to the parent phone the student declared stays a possible **extra factor** on accepting a code — it would narrow the residual risk recorded there (a student handing a code to a non-student adult) — and needs OD-2's answer on minors' data before it is built.

---

## 13. Teacher substitution

**What it is.** A named substitute teaching one session in the regular teacher's place, with the money attributed correctly.

**Why deferred.** `Session.teacherId` is a single value and `Payment.teacherId` is a denormalized snapshot of it (`01-data-model.md` §2) — the whole by-teacher analytics and settlement path assumes one teacher per session. Substitution means deciding whose share a session's `teacherShareSnapshot` belongs to, which is a money question, and CLAUDE.md rule 2 forbids guessing at those.

**Depends on.** Teacher settlements (M14) existing, so there is a payout record to attribute a substituted session against; and a center-level rule for who is paid — the regular teacher, the substitute, or a split.

---

## 14. Teacher qualification mapping

**What it is.** Recording which subjects, grades and education systems a teacher is qualified to teach, and using it to filter class assignment and the centre directory.

**Why deferred.** Phase 1 lets a center assign any of its teachers to any of its classes; the center knows who can teach what. The mapping only starts paying for itself when *matching* matters — a center browsing for a teacher, or a teacher browsing centers.

**Depends on.** The global academic catalog (M13), which is what makes a qualification portable at all: "qualified for IGCSE Physics" is meaningless while subjects are center-local rows. Also depends on the teacher centre-directory (M15), the first screen that would actually filter on it.

---

## 15. ~~Student schedule-conflict warnings~~ — delivered at Y17 (D-Y17)

**Delivered, not dropped.** Before a student enrols, asks to join, or books a session or a revision on Discover, the confirmation warns when it overlaps their own ACTIVE enrolments (branch and private classes) or confirmed bookings — a warning with **Continue anyway** and a link to leave that class, never a refusal, read through the student's own profiles only and never shown to a branch (`03-build-order.md` Y17, `00-master-product-spec.md` §5.1 D-Y17 items 3–5). The number is kept so older references still resolve; an item lives in one list only. **FIX1 (D-FIX1-7)** added the staff side within **one branch**: adding a student warns about what they already have there at that time. What stays deferred is staff-side detection of a student's clashes across branches — entry 2's cross-tenant consent problem, unchanged.

---

## 16. Expenses: recurring entries, attachments and cost-centre attribution

**What it is.** Rent that repeats monthly without re-typing; a receipt image on an expense row; and attributing an expense to a branch, a room or a teacher rather than only to the center.

**Why deferred.** M6 shipped expenses as the minimum that makes net profit correct: category, amount, date. Recurrence needs a generator and a "was this month's actually paid?" state; attachments need a fifth storage bucket and its policies; attribution needs a decision about whether an attributed expense should reduce a *teacher's* net in analytics, which is a money-semantics question, not a UI one.

**Depends on.** Branch-level analytics (M11) for attribution to have a scope worth naming; and, for recurrence, the same scheduled-job infrastructure entry 3 wants.

---

## 17. Room-utilisation and reservation-conversion reports

**What it is.** Analytics beyond money — how full each room is by hour, which classes convert requests into enrollments, where a center is leaving capacity unused.

**Why deferred.** Phase 1 analytics answers the owner's first question (where did the money go) exactly and provably, reconciled against frozen snapshots. Operational analytics answers a second-order question a center only asks once the first one is trusted, and it needs history the pilot has not accumulated yet.

**Depends on.** A pilot center with real history; and, for utilisation to mean anything, branch-level roll-up (M11) so "which room, at which branch" is a question with a scope.

---

## 18. Full database rename: `Center` → `Branch`, `Organization` → `Center`

**What it is.** Renaming the models, columns and every reference so the schema uses the vocabulary the business actually uses — the paying customer is a *Center*, and each location is a *Branch*.

**Why deferred.** M11 introduces the `Organization` model and makes `Center` the branch-level tenant, but keeps `center_id` as the sole isolation key, untouched (`01-data-model.md` §2, `02-architecture.md` §5). The rename would touch every table, every scoped helper, every gate script and every migration — a very large, purely cosmetic change to the one part of the system the whole product's correctness rests on. **The naming mismatch is resolved in the i18n layer instead**: the UI says "Branch" where the DB says `Center`, and "Center" where the DB says `Organization` (`02-architecture.md` §8). Nobody outside the schema ever sees the old vocabulary.

**Depends on.** A quiet period with no in-flight milestone touching isolation, and a mechanical migration plan with every isolation gate (`check:isolation`, plus each gate asserting cross-center denial) green before and after. Do this as its own dedicated pass or not at all — never folded into a feature milestone.

---

## 19. Layout-independent card payload (a digits-only code a scanner types identically under any keyboard layout)

**What it is.** A card payload — printed in the QR, or an additional short numeric code beside it — that a USB keyboard-wedge scanner types as the *same characters* whatever the OS keyboard layout is. Today `KAYEDU|{centerId}|{studentCode}` carries Latin letters (the prefix and the hex centre id) that arrive as Arabic letters when an Arabic layout is active, so the desk has to scan with the English layout.

**Why deferred.** The static payload is a recorded decision (`00-master-product-spec.md` §5.1 "Check-in & the QR payload") and R7 was explicitly told not to change the format; changing it invalidates every card already printed. R7 instead makes the failure *visible* (a payload-shaped scan with an unreadable prefix says "check the keyboard language" rather than "no student") and keeps the bare digits-only code working under any layout. Student codes also restart at 1001 in every centre, so a digits-only payload cannot identify the centre by itself — the desk's own centre scoping would have to carry that, and a card from another branch would then be indistinguishable from a student of this one.

**Depends on.** A decision on transition (accept both payloads for a period, or reprint), a way to keep a card from another branch refusable without the centre id in the text (a per-centre numeric prefix, or a check digit over centre + code), and the ID-card editor, where the card layout and the QR block are edited (R9 shipped the editor's styling and drag fixes with the payload deliberately untouched, so this dependency is still open).

---

## 20. The card font actually drawn: embed Cairo in the card SVG

**What it is.** Make the "Cairo (card font)" choice in the ID-card editor render as Cairo everywhere — the editor preview, the print view and the stored `id-cards/` file — by embedding the font in the card SVG (a subset as a base64 `@font-face`), so the three-way font choice (card font / system sans / system serif) is three visibly different faces on every machine.

**Why deferred.** The app loads Cairo through `next/font`, which serves it under a generated family name; the card SVG asks for `Cairo` by its plain name, which resolves only on a machine that has Cairo installed, and otherwise falls back to `'Segoe UI'` / `system-ui`. That is how the card has always rendered, and R9 deliberately added **no new web font** and kept every layout saved before it byte-identical. Embedding a font changes the size of every stored card file and the bytes of every card, which is a decision of its own — not something to slip into a styling pass. In practice today the "card font" and "system sans" options look alike in a browser; the serif option is visibly different.

**Depends on.** A decision on how large a stored card may be (a subset of Cairo's Arabic + Latin ranges, with weights 400/500/600/700, is tens of KB per file), and on whether stored cards from before the change are regenerated or left as they are.

---

## 21. A platform-admin "repair this centre's baseline" action

**What it is.** A button on `/admin/centers/[id]` that runs `provisionCenterBaseline` (`lib/db/provision.ts`) for a centre that lacks part of it — missing settings, missing baseline `PermissionGrant` rows, no active payment method — and writes an audit row saying what it added, with a preview of exactly which rows are missing (`centerBaselineGaps`) before anything is written.

**Why deferred.** P1 fixed the cause (every centre-creating path now goes through that one function) and deliberately did **not** backfill existing centres: re-adding a grant row an Owner removed or never wanted is a permission change made by side effect, and the only centres known to lack the baseline were the two dev Center 60 branches, which a wipe + reseed replaces. There is no production centre in that state. A repair that is a visible, audited, deliberate platform action is the right shape if one ever appears; building it before one does would be speculative.

**Depends on.** A decision on whether a repair may only *add* missing rows (the function's behaviour today — it never flips an existing row) or may also reset a centre's matrix to the baseline, which is a different and more dangerous operation; and on who may run it (platform admin only, per `00-master-product-spec.md` §3).

---

## 22. ~~Enforce the Content-Security-Policy~~ — done at GO4

**Done at GO4** (D-GO4-2, `02-architecture.md` §13): the policy blocks, with a nonce for each request. The number is kept so older references still resolve.

---

## 23. A dedicated Postgres role for the app that does not bypass RLS

**What it is.** Connect Prisma as a `kayedu_app` role with exactly the table privileges the app needs and **no** BYPASSRLS, so the row-level-security backstop also covers the app's own connection — today it only covers the Supabase Data API (SEC-57).

**Why deferred.** On Supabase the `postgres` role Prisma uses has BYPASSRLS, and the app's tenant isolation is enforced in code (`lib/db/scoped.ts`, CLAUDE.md rule 1). A non-bypass role only helps once there are **policies** that express tenant isolation per request (a `centerId` set per transaction, read by the policies) — a per-query design the audit lists as D-19 (c) and the project chose not to build (D-19 (a): deny-all, no policies). Without those policies a non-bypass app role would simply see nothing.

**Depends on.** A decision to move from deny-all to per-tenant policies (setting the tenant per transaction from `getTenantContext()`), a migration path for the role and its grants that `prisma migrate deploy` can run, and connection-pooler support for per-transaction settings.

---

## 24. Identity merge: one person recorded as two `User` rows

**What it is.** A platform-admin tool to merge two global `User` rows that turn out to be the same person (registered twice before the duplicate-match caught it, or a sign-up whose account claim was declined and who is later proven to be the staff-created person): move every `Membership`, `StudentProfile`, `FamilyLink` (both sides) and `FamilyInvitation`, rating and claim from one `User` to the other, in one audited transaction, and retire the loser.

**What GO3 already solves, and what is left (D-GO3).** One person at several centers is no longer a duplicate: each center keeps its own record, and the student's own **That's me** brings them into one account, with no merge. A merge tool is still needed for:
1. **Two accounts of one person** (two logins, for example one by email and one by a new number).
2. **Two student records of one person at one branch.** An account can take only one there. It happens when staff add the student twice, and when a student's own request to join is approved at a branch that already has her record under the same phone: the request makes a second record. The branch's page does not warn about it.
3. **A teacher's record with a history, for an account that is already somebody** (D-GO3-13). Classes, sessions, payments, refunds, payouts, workbooks and their sales, advances, ratings, student blocks and requests name the teacher by `User` id (`teacherId`, `requestedBy`, `StudentBlock.refId`, `TeacherRequestBlock.userId`). Moving them means changing `teacherId` on frozen money rows, in one transaction that no payment being recorded can slip past. The amounts would not change, but nothing in the app may write those rows today. Until then: the branch adds the teacher by email, or the teacher asks to teach there.
4. **A brother or sister with the same phone at one branch, when first added.** The branch's own duplicate rule still refuses the second child with that number, by hand and in Excel. Adding him with no number, or another one, works. This is a rule to decide, not a merge.

**Why deferred.** Earlier docs described "merge is a manual, audited admin action" as if it existed; the SYS audit found no such tool. The match workflow (M3, SEC-2a) already prevents most duplicates by refusing to create a second `User` for a known global email, and an `AccountClaim` (D-01) covers the sign-up case without a merge. A merge touches money-bearing history across centres (`Payment.studentProfileId`, `Settlement.teacherId`, `Payment.teacherId`) and the identity rules of CLAUDE.md rule 4, so it needs its own design — including what happens when both rows hold a profile at the same centre.

**Depends on.** A decision on conflict rules (two profiles at one centre; two Supabase logins), the verified-phone/OTP work (entry 12) for proving the merge is wanted, and the retention/erasure rule (OD-2) for the retired row.

---

## 25. Drop `ParentLink` after the pilot

**What it is.** A migration that drops the deprecated `ParentLink` table, its `ParentLinkStatus` enum and the three relations to it (`User.parentLinks`, `StudentProfile.parentLinks`, `Center.parentLinks`), plus `gate-db`'s orphan filter on it.

**Why deferred.** F3 replaced it with `FamilyLink` and copied its VERIFIED rows across (`LEGACY_VERIFIED`), and nothing reads or writes it any more — but every migration in the F3 batch is additive, so the live build and the dev database can be migrated in either order. Dropping a table is the one change that is not; it waits until the pilot has run on family links and nobody needs to look back at the old rows. *(GO3B's migration reads its VERIFIED rows once, to know which branch an old link opens. Drop the table only after that migration has run on every database.)*

**Depends on.** The pilot (M20 → first centre live) having run on F3's family links; a backup taken before the drop (M20's tested restore).

---

## 26. A platform-admin screen to find and revoke a family link

**What it is.** A small `/admin` tool: look up a family link by either person's account, see how it was made, and revoke it with a reason — the screen for `revokeFamilyLink({ by: "admin" })`, which F3 built and gates (`lib/db/parents.ts`, asserted in `check:parent`).

**Why deferred.** F3's revocation paths that a centre operates — the branch (from the student's page) and the parent (Account → Family) — cover the cases a pilot will meet; a platform admin is the escalation path for a link no branch can see (a child at no branch yet), which needs a support process before it needs a screen. Building a cross-tenant people lookup for the admin is a privacy surface of its own.

**Depends on.** A support process (backlog entry 9's support tickets, or the pilot's own escalation route); OD-2 for what an admin may see of a minor's family.

*(Y19, D-Y19: the admin's user page now lists a parent's linked children, read-only, inside the Users console — the "cross-tenant people lookup" exists. Revoking a link from there is still this entry.)* *(GO3B: a branch now closes only itself, so ending a wrong link at every branch at once is this screen, or the parent's own Unlink.)*

---

## 27. ~~A real order for catalog grades (a "next grade" in promotion)~~ — delivered at Y7 (D-Y07)

**Delivered, not dropped** (and since AA4 one order shared by every education system, D-AA4-1). `CatalogGrade.sortOrder`, reordered at `/admin/catalog` and read through the one `nextGrade` helper; Promote students now moves a grade to its next grade only (`03-build-order.md` Y7, `00-master-product-spec.md` §5.1 D-Y07). The number is kept so older references still resolve; an item lives in one list only. What stays deferred is entry 11's automatic, term-driven promotion.

---

## 28. Written reviews of teachers and classes

**What it is.** Free-text reviews a student (or parent) writes about a teacher or a class, shown beside the star average on Explore (F5), Discover and the teacher's own view.

**Why deferred.** Today a rating is a 1–5 score and what is published is the **average only, never a count** (spec §5 "Teacher ratings") — nothing a person wrote is ever shown. Written reviews change that in three ways the product has no answer for yet: **moderation** (who reads every review before it is public, what is removed, how fast, and who answers an appeal); **minors** — most reviewers are school students, so a public text field is a child's words published under (or traceable to) their name, with the retention and erasure questions of OD-2; and **defamation** — a public claim about a named teacher is the platform's liability the moment it is shown. F5's public pages make the exposure larger, not smaller: a review would be readable by anyone, without an account. Explore therefore shows the star average only, by design.

**Depends on.** A moderation workflow and the people to run it; OD-2's retention and erasure rule (legal review for minors' data, M20); a terms-of-use and takedown policy (needs the domain and legal entity, OD-1); a decision on whether reviews are anonymous (and how anonymity holds with small classes — the same reasoning that keeps the count hidden).

---

## 29. Booking a plain (non-revision) one-time session online

*Narrowed at Y16 (D-Y16): a one-time session marked **Revision** is bookable — its own seats, booking mode and cap, listed on the Revisions tab, approved by the branch and its own teacher. Narrowed again at BUG7 (D-BUG7-1): one marked **Exam** is bookable the same way. What remains is the rest.*

**What it is.** Let a student book a one-time session that is **neither** a revision **nor** an exam (R5 — `Session.classGroupId` null, `kind` REGULAR) from the student portal.

**Why deferred.** Y16 made the revision the bookable shape of a session outside a class: it carries the booking settings and a place students find it. A plain one-time session has neither — no setting says it is bookable and nothing lists it — and every case seen so far is a revision day or an exam session, which are both bookable. Making plain one-time sessions bookable too would be a second way to say the same thing.

**Depends on.** A real case of a one-time session that should be bookable and is neither; then whether it should simply be marked Revision or Exam.

---

## 30. A pending-approvals count that updates without navigating

**What it is.** The sidebar Approvals badge and the Approvals tab counts (F7) refresh the moment a request is made, in a manager's or teacher's already-open tab, without them navigating or acting.

**Why deferred.** F7 reads the counts on every navigation and after each approval action (the action's `revalidatePath` refreshes the page and the shell together) and deliberately does not poll: polling every open tab multiplies pooled-connection load for a number that is usually unchanged, and the pooler is the product's scarce resource (`02-architecture.md` §14). A request made while someone sits on another page therefore shows on their next click. Doing better needs a push channel, which the product does not have anywhere yet.

**Depends on.** A realtime transport (Supabase Realtime or server-sent events) that carries only "a request landed for branch X" — never the rows — and re-reads `pendingApprovalCounts` on receipt, subscribed per branch so `center_id` stays the sole isolation key; a decision on the load it adds against the connection budget.

**W1 note (3 Nov 2026).** The notification bell's unread count (D-W12) is in the same position, for the same reason: server-rendered on every navigation, never polled. The same transport would serve it, carrying "a notice landed for user X" only.

---

## 31. A note on a staff-cancelled booking

**What it is.** When staff cancel a student's confirmed single-session booking (T7), an optional one-line note — "the room is closed that day", "duplicate booking" — that the student sees beside **Cancelled by the branch** in My requests.

**Why deferred.** T7 was an explicitly no-schema-change session. `SessionBooking` has no text column, and an `AuditLog` row may not carry free text (D-20 — ids, amounts, statuses only), so there is nowhere to put the note without a migration. The cancel itself (reason `STAFF`, seat freed, audited with ids) is delivered without it.

**Depends on.** A nullable note column on `SessionBooking` (length-capped, cleared with the booking like the rest of the row), an optional textarea in the Cancel booking confirm dialog, and a line in My requests. The audit row stays free of the text — it lives on the record, like `Payment.voidReason`.

---

## 32. Drop the catalog's deprecated columns and table after the pilot

**What it is.** A migration that drops `CatalogSubject.gradeId` (U3 — the subject's old single parent grade) and, since AA4 (D-AA4-1, D-AA4-5, D-AA4-10), `CatalogGrade.educationSystemId`, the `CatalogSubjectGrade` table, and `CenterSettings.defaultShareType` / `defaultShareValue`. All are kept and unread.

**Why deferred.** U3 made a subject grade-independent (links live in `CatalogSubjectGrade`) and its migration was expand-only, so the build deployed before U3 kept working on the migrated database until the new code shipped. Nothing reads or writes the column since U3, and its FK and index are already gone; dropping it is the one step that is not backward-compatible, so it waits until no build that reads it can be running and nobody needs the old values to look back at.

**Depends on.** The pilot (M20 → first centre live) on the U3 build; a backup taken before the drop (M20's tested restore). Remove the column and its schema comment in the same change.

---

## 33. Purge a deleted branch

**What it is.** Permanently removing a branch a platform admin soft-deleted (U5) — its `Center` row and everything that hangs off it: classes, sessions, attendance, payments, settlements, students' records there, staff memberships, pauses — after its 30-day `restorableUntil` has passed. Today the row stays in the database for good once deleted: it is invisible everywhere (`ACCESSIBLE_CENTER`, `COUNTED_BRANCHES`), the admin's Restore is refused after the window, and bringing it back later is a manual database fix.

**Why deferred.** It deletes minors' records and money history, so what may be erased, after how long, and with what export first is exactly the retention question **OD-2** (legal review for minors' data, D-20's retention half) is open on. Building an eraser before that answer would either erase what the law requires us to keep or keep what it requires us to erase. A soft delete is reversible and harmless meanwhile.

**Depends on.** OD-2 answered (retention and erasure rules); the Owner's export exists since GO4 (a centre may be owed one before its data goes); a tested backup/restore (M20). The audit log is append-only by trigger, so a purge also needs a decided answer for the branch's own audit rows. *(Z10, D-Z10: the audit log now has a retention prune — routine rows go after 30 days, money and security rows after 5 years, through the trigger's maintenance path. A deleted branch's rows age out on those clocks like any other; deleting them sooner, with the branch, is still this entry's open question.)*

---

## 34. Drop `CenterSettings.dataVisibilityDays` after the pilot

**What it is.** A migration that drops the deprecated `CenterSettings.dataVisibilityDays` column (U6) — the single M19 window, replaced by `centerDataVisibilityDays` and `teacherDataVisibilityDays`.

**Why deferred.** U6's migration was additive and backfilled both new fields from it, so the build deployed before U6 kept working on the migrated database until the new code shipped. Since U6 the only code touching it is the branch-copy carry-over in `lib/db/branches.ts` (kept so `check:branches`' existing copy assertion still holds); dropping the column is the one step that is not backward-compatible, so it waits until no build that reads it can be running.

**Depends on.** The pilot (M20 → first centre live) on the U6 build; a backup taken before the drop (M20's tested restore). Remove, in the same change: the column and its schema comment, the carry-over line in `copyBranchSetup`, the `dataVisibilityDays` fixture/assertion in `check:branches` (moved to the two new fields), and the allowance for it in `check:visibility`'s "no file reads the deprecated column" assertion.

---

## 35. Drop `User.avatarUrl` after the pilot

**What it is.** A migration that drops the deprecated `User.avatarUrl` column (U9).

**Why deferred.** It has never been written: F8's personal profile photo had no storage destination, and U9 removed that feature (only teachers have photos, per branch, on `Membership.photoKey`). Dropping the column is not backward-compatible with a build that still selects it (any `User` `include` returns it), so it waits until no such build can be running.

**Depends on.** The pilot (M20 → first centre live) on the U9 build; a backup taken before the drop (M20's tested restore). Remove, in the same change: the column and its schema comment in `prisma/schema.prisma`, and the mention in `docs/01-data-model.md` (User).

---

## 36. ~~Notify parents~~ — delivered at ADD2 (D-ADD2)

**Delivered, not dropped.** A parent hears, in the app's own notices, that a child was absent, did not do a homework, has a result, or that a session was cancelled or moved, with four switches on Account → Family. The questions that this entry waited for are answered: the parents of a record are asked for by one rule (`openParentsOf`, `lib/db/family-access.ts`), each notice is checked again when it is read, and a link that ends or a branch that closes hides its notices. The answer to an enrolment or a booking request still goes to the student only: the founder's list of four does not name it.

---

## 37. Prune old notifications

**What it is.** A retention rule for `Notification` rows — for example, read notices older than 90 days removed.

**Why deferred.** W1 keeps every notice (decision 11 of the W1 prompt): volumes are small at pilot scale, the inbox is paged, and a deletion needs a scheduled job, which the product does not run anywhere (the R4 / D-W10 / D-W12 rule — no cron).

**Depends on.** A decision on the retention period and whether unread notices are kept longer; a place to run it without a cron — lazily on the owner's own inbox read (delete that person's expired rows, D-W10's shape) is the likely answer; the `(userId, readAt, createdAt)` index already serves it.

---

## 38. A notice when "End pause now" restores a session

**What it is.** When a platform admin ends a branch pause early and a session the pause cancelled is restored to SCHEDULED (U5), the students who were told it was cancelled are told it is back on.

**Why deferred.** W1's producers are the four events the prompt named; a restore is a fifth. Until then a student who got "cancelled" sees the session reappear on their schedule with no notice, and the old "cancelled" notice stays in their inbox (it is history, not a status).

**Depends on.** A `SESSION_RESTORED` kind and a producer inside `endBranchPause`'s per-session write; a decision on whether restoring also notifies bookers (bookings are not restored — U5).

---

## 39. ~~Parents seeing exams, homework and results~~ — delivered at AA12 (T50, D-AA12-10)

**Delivered, not dropped.** The user decided it (T50): a parent reads the child's published homework and exams, the child's status and — only when the child could — the score, the child's answers, correctness and feedback, through the child's own profile and the child's own readers (so rule 11 holds for the parent exactly as for the child), read-only (`03-build-order.md` AA-batch AA12, `00-master-product-spec.md` §4.5 item 5, D-AA12-10). The number is kept so older references still resolve; an item lives in one list only.

---

## 40. CSV export of an assessment's results

**What it is.** Downloading a results table, and perhaps the per-question analysis, as a CSV from the results page.

**Why deferred.** W4's job is reading results on screen (D-W33). An export is a new way for students' names and marks to leave the system, so it needs its own answer on what it carries and whether it is audited.

**Depends on.** W4's `readAssessmentResults`; a decision on columns and audit; the same owning-teacher authority.

---

## 41. Manual regrade and point overrides *(the essay half delivered at AA11)*

> **Narrowed at AA11 (D-AA11-5):** marking an **essay** by hand, and correcting that mark later, is built — the score is set when the marking finishes (`autoScore` + the marks) and every correction is audited `attempt.grade`. What stays here is the **multiple-choice** half: changing a question's correct option, or overriding a multiple-choice answer's points, after attempts are final.

**What it is.** A teacher correcting a multiple-choice question's key or awarding points by hand to a multiple-choice answer after attempts are final.

**Why deferred.** Scores are frozen at submit and never recomputed (D-W09), and that is what makes the results reconcile. A regrade needs a designed answer for how a corrected score sits beside the frozen one, what the student is told, and how it is audited.

**Depends on.** A decision that replaces "never recomputed" for this one case, with an audited, append-only correction (the void-and-recreate shape of rule 2); the lock (D-W08).

---

## 42. Comparing a student across assessments

> **Narrowed at AA12 (D-AA12-12):** the student's own **Performance** tab (and the parent's, per child) is built — the last 5 exams and 5 homework the student is shown, with their average against the 5 before. What stays here is the teacher's side: one student's scores over time within a class, and any weighting of homework against exams.

**What it is.** One student's scores over time, across every exam and homework in a class or from a teacher.

**Why deferred.** W4 is per assessment (D-W11). A longitudinal view is the gradebook and progress tracking entry 5 keeps deferred, and it raises questions W4 does not: how homework and exams weigh against each other, and what happens across a left and rejoined class.

**Depends on.** Entry 5's gradebook decision; W4's reads.

---

## 43. Changing the reveal toggles after a student has started

**What it is.** A teacher turning `showScore` or `showCorrectAnswers` on or off once an attempt exists, for example to show answers after the exam, having published with them off.

**Why deferred.** W2 and W3a let the teacher choose them before publishing, and D-W08/D-W31 fix everything except the closing time once an attempt exists. The W4 plan named these toggles as editable afterwards, which contradicts that lock, so the founder deferred them at W4 (D-W33). Turning `showCorrectAnswers` on reaches rule 11 directly, since it changes who can read correct answers.

**Depends on.** A recorded exception to D-W08/D-W31; audit of the change; a `check:assessments` proof that the reveal still needs a final attempt and a closed assessment; whether students are told.

---

## 44. ~~An admin premium overview and an expiring-soon list~~ — delivered at Y19 (D-Y19)

**Delivered, not dropped.** Y19 re-decided D-W35's lookup-only rule: the platform admin's **Users** list (`/admin/users`, platform admins only) filters by premium — **Premium now**, **Ending within 15 days** (the card's 14-day "ending soon" window, inclusive), **Expired** and **Never premium** — with each account's status and end date, 50 a page, over a new `User(premiumUntil)` index (`03-build-order.md` Y19, `00-master-product-spec.md` §5.1 D-Y19). The number is kept so older references still resolve; an item lives in one list only. What stays deferred is entry 45's grant and renewal notices (its expiry half was delivered at Y21).

---

## 45. Notices for a premium grant or renewal *(the expiry half delivered at Y21)*

**What it is.** An inbox notice (and, once `EMAIL_ENABLED` has a sender, an email) when an account is granted premium and when it is renewed. **Narrowed at Y21 (D-Y21):** the expiry half — "Premium ends on <date>" 7 days before and "Premium ended" the day after, computed on read (`PREMIUM_ENDING_SOON`, `PREMIUM_ENDED`) — is delivered; so is the admin's own reminder of premium teachers due soon or overdue.

**Why deferred.** Out of scope at W6 (D-W35, item 7), and Y21 shipped only what billing needed. A grant or a renewal is an event (the W6 writer, or a premium payment), so its notice would be written by the event — simple, but not asked for yet.

**Depends on.** A new notification kind or two (an additive enum migration), written by the W6 writer in its own transaction; the audience (the account holder only); and the M20 email sender for anything beyond the inbox.

---

## 46. Inviting an assistant by email

**What it is.** The teacher types an assistant's email on `/teacher/assistants` and KayEdu sends the invite: a link to `/assistant-join` with the code in its fragment, so the person never has to be handed the code.

**Why deferred.** W7a (D-W36) ships the code only, shown once and handed over by the teacher (D-W16: "an email invite comes later, behind `EMAIL_ENABLED`"). There is no email sender until M20, and an emailed invite is the first feature that addresses an assistant by contact before they accept, which needs the D-02 / W-C6 rule written for it (an email may address an invitation; it never links).

**Depends on.** M20's SMTP sender and `EMAIL_ENABLED`; the same `createAssistantInvite` (one code, one slot), with the address used only to send and never stored on the invite or the audit row (D-20); a rate limit on sends per teacher; copy in both locales.

---

## 47. A notice when an assistant joins or leaves

**What it is.** An inbox notice to the teacher when someone redeems their code ("<name> is now your assistant"), and when an assistant leaves; optionally one to the assistant when the teacher removes them or changes their permissions.

**Why deferred.** Out of scope at W7a (D-W36): the teacher sees the new assistant on their own page at the next request, and nothing yet acts on an assistant's grants. The planned `ASSISTANT_INVITATION` kind does not fit a code invite at all (nobody is addressed before redemption), so these are new kinds, each a decision about who is told what.

**Depends on.** New `NotificationKind` values (an additive enum migration), written in the redemption's and the leave's own transactions (`notify(tx, …)`, D-W12), ids only in the payload (the link id), names loaded at read time — and only while the link is effective, so a lapsed teacher's name is never shown.

---

## 48. Notices to and about assistants

**What it is.** An assistant receives the notices that matter to their work (a student submitted, a request the assistant filed was approved or declined), and the teacher is told when an assistant acts for them ("<assistant> published <exam>").

**Why deferred.** W7b (D-W37 item 11) sends nothing to or about an assistant. Each kind is a decision about who learns what about whom, and an assistant has no centre relation, so the read-time access re-check notices use (D-W12) has no reach to test them against. A notice about an assistant's act would also be the first place the teacher sees the assistant's name tied to an action.

**Depends on.** New `NotificationKind` values (an additive enum migration) written in the event's own transaction; a reach rule for assistants built on `resolveAssistantActing` (an effective link, the branch allowing assistants), re-checked on read; ids only in the payload, names at read time.

---

## 49. A teacher's view of their assistants' activity

**What it is.** On the teacher's own side, a list of what each assistant did for them: the exams published, the requests filed, each with "via <assistant>". The teacher's request list could also tag a request filed through an assistant.

**Why deferred.** D-W37 item 10 puts the "via assistant" tag on the teacher's own audit-style views only where one exists, and the teacher portal has none: its pages list rows, not who acted on them. The audit rows already carry both people (`actorUserId` = the assistant, `onBehalfOfUserId` = the teacher), so the data is there.

**Depends on.** A teacher-facing read of `AuditLog` by `onBehalfOfUserId`. Unlike every centre read it would show the assistant's name to the teacher, who sees their assistants already (the Assistants page). It also needs a page under the teacher nav (P1: the nav permission, the baseline, the expected navs).

---

## 52. Student phones for the teacher and the assistant

**What it is.** A teacher sees their students' phone numbers on their class roster, and an assistant sees them only when the teacher grants `students.phones`. *(W8d, D-W41: in the teacher's PERSONAL workspaces — whose Students tab already shows the phone the teacher typed — `students.phones` now shows phones on the assistant's workspace rosters. What stays here is the branch half.)*

**Why deferred.** The teacher's own portal shows no student phone today; it searches by phone but never displays one. An assistant is never wider than the teacher (CLAUDE.md rule 6, D-W19). So in W7b `students.phones` stays in the catalogue and reveals nothing, and every assistant roster is names only (decided with the founder). Showing phones to teachers is a product decision about student contact data.

**Depends on.** The decision for teachers first. Then the teacher's roster read, and the assistant's `assistantClassDetail`, select the profile phone only when allowed (`assistantCan(…, "students.phones")` returns true once the equivalent teacher view exists). It is formatted through `lib/phone.ts` and never written to an audit row.

---

## 53. Workspace sessions in the teacher's Sessions list

**What it is.** A premium teacher's PERSONAL-workspace sessions shown in `/teacher/sessions` beside their branch sessions, marked as the workspace's. *(Narrowed at W8d — D-W41 item 8: the **calendar** half is delivered; `/teacher/calendar` reads each owned workspace as a second source, tagged Private.)*

**Why deferred.** The W8d prompt decided the calendar only. The Sessions list has filters (grade, student search, status) and a request form that are branch concepts, and its rows open the branch session page; a workspace row needs its own link and a decision on which filters apply. Each workspace's sessions stay on its own Sessions page meanwhile.

**Depends on.** The calendar's pattern (W8d): `listOwnedWorkspaces` + `getWorkspaceContext` per workspace, the same `teacherSessionListWhere` search under the teacher's history floor, merged in memory; a decision on the filters for a workspace row.

---

## 54. A live conflict preview in workspace forms

**What it is.** The debounced "this clashes with…" preview the branch class and session dialogs show while the teacher types, in the workspace's New class, Add slot, New session and Reschedule forms — and, since Y5, the time picker's **busy times** those branch forms mark (`checkBusyTimesAction`). The workspace forms' refusal list already links each clash to the workspace's class or session page (Y5).

**Why deferred.** The preview action (`checkSlotConflictsAction`) reads the branch context (`getTenantContext("center")`), which a workspace never resolves. In W8a the workspace forms show the server's own refusal list with the same "I understand" tick (`useSlotConflicts(null, state)`; since Z-FIX2 `useRefusedSlotConflicts(state)` from `components/shared/slot-conflicts.tsx`), so nothing double-books silently — the teacher just learns of a clash on submit rather than while typing.

**Depends on.** A workspace twin of the preview action that resolves `getWorkspaceContext` and runs the same `findSessionConflicts` — and of the busy-times read (`loadBusySessions` with the workspace's `centerId`, teacher only).

---

## 55. ~~A grade and subject on a workspace one-time session~~ — delivered at AA4 (D-AA4-4)

**Delivered, not dropped.** A workspace's one-time session now names its education system (required), grade and subject like a branch's, through the same picker and the one rule `isOffered`, whose PERSONAL branch offers every active catalog entry (`03-build-order.md` AA4, `00-master-product-spec.md` §5.1 D-AA4). The number is kept so older references still resolve; an item lives in one list only.

---

## 56. ~~A share code or link to link a workspace student~~ — delivered at W10 (D-W43)

**Delivered, not dropped.** Built as `WorkspaceShareCode` and `/workspace-join` (`03-build-order.md` W10, `00-master-product-spec.md` §5.1 D-W43): a per-profile, single-use, sha256-stored code the teacher shares by WhatsApp or a copied link, redeemed from the student's own account after a confirmation, through W8b's move. The number is kept so older references still resolve; an item lives in one list only. What W10 left out is entries 73–76.

---

## 57. ~~Parent visibility of workspace classes~~ — delivered at AA9 (T49, D-AA9-9, D-AA9-10)

**Delivered, not dropped.** The user decided the consent question (T49): `activeChildLinks` reads the child's active profiles at accessible branches **and live PERSONAL workspaces**, so the parent sees the child's workspace sessions, classes (as private classes) and attendance, never money; a workspace student has a parent block and the teacher can issue a parent code (`03-build-order.md` AA-batch AA9, `00-master-product-spec.md` §5.1 D-AA9). The number is kept so older references still resolve; an item lives in one list only.

---

## 58. ~~Editing a workspace student's record after creation~~ — delivered at BUG8 (D-BUG8-3)

**Delivered, not dropped.** **Edit** on the student's page changes the names, the phone, the grade, the system and the parent. The rule it waited for: a new number cancels the invitation sent to the first, and asks *Same student* or *Wrong person* when the record is linked. The number is kept so older references still resolve.

**What it was.** Changing a workspace student's phone (and name or grade) after they were added.

**Why deferred.** The phone is what an invitation matched on; changing it after an invitation exists raises "re-match, cancel, or keep?" questions W8b did not need. The add dialog says the phone cannot be changed later.

**Depends on.** A rule for pending invitations when the phone changes (cancel them, then the 24-hour "Invite again" window), and the centre's local-record editor (`components/center/person-fields.tsx`) reused for the workspace.

---

## 59. Deactivating or removing a workspace student

**What it is.** Taking a student out of a workspace — deactivating the profile (history kept) or deleting one that never attended or paid.

**Why deferred.** W8b adds, invites and enrols; removing a student from a class (REMOVED) covers the day-to-day need. A delete must honour the rule of what is history (`withHistory`, `lib/db/student-bulk.ts`) and the placeholder's own removal, which waits for attendance and payments in workspaces (W8c).

**Depends on.** W8c (attendance and payments in workspaces), then the centre's deactivate / delete rules applied with `workspaceCan`.

---

## 60. Drop-in attendees in a workspace *(partly delivered at AA10)*

**What it is.** Checking in a workspace student who is not enrolled in the session's class — and so any check-in or payment on a workspace **one-time session**, which has no class and therefore no enrolled students.

*(AA10, D-AA10-6: a student **registered for the session through the workspace's registration link** — a CONFIRMED booking — is listed on the roster and checked in and paid like an enrolled one, which is how a one-time session takes a check-in at all. What stays here is the **walk-in**: a workspace student with neither an enrolment nor a booking, picked at the session.)*

**Why deferred.** W8c (D-W40 item 4) checks in ACTIVE-enrolled students only, by direct call, so a workspace's roster is exactly its class. Drop-ins raise questions a branch answers with its desk (search, the confirm panel's photo, blocks) that a workspace does not have yet.

**Depends on.** W8c's `workspaceCheckIn` with an `isDropIn: true` branch, a student picker over the workspace's own profiles, and a decision on whether a one-time session lists the whole workspace.

---

## 61. Expenses in a workspace

**What it is.** A teacher recording their own costs (rent, printing) against a workspace, as a branch records expenses.

**Why deferred.** W8c is about money in (payments), not money out; a workspace has no expense categories and no Expenses screen, and the Earnings page (W8d) shows the teacher share collected only.

**Depends on.** The branch expense model (`Expense`, `ExpenseCategory`) under `workspaceCan`, and a place on the Earnings page for "net of expenses".

---

## 62. A refunds report for the workspace teacher

**What it is.** A list of every refund in a workspace over a period — the branches' Refunds page for the teacher.

**Why deferred.** W8c records refunds and shows them on each session's receipt; a period report belongs with the Earnings page and is not in W8d's scope.

**Depends on.** W8d (Earnings), then a scoped `Refund` read per workspace.

---

## 63. Receipts shared with workspace students

**What it is.** A student (or parent) seeing or downloading the receipt of what they paid for a workspace session.

**Why deferred.** D-W40 item 10: a Private class row shows attendance and no money. Showing a student their own payments in a workspace is a separate decision from a branch's, where the past list shows the amount.

**Depends on.** A decision on what a student may see of a workspace's money, and a student-side receipt view.

---

## 64. Payment methods other than Cash in a workspace

**What it is.** InstaPay, Vodafone Cash or a teacher-named method in a workspace, with a picker on the payment form.

**Why deferred.** W8c gives each workspace one hidden "Cash" method (D-W40 item 2) so `recordPayment` has the active method it requires, with nothing to configure. Several methods need a workspace settings screen and the picker.

**Depends on.** `lib/db/payment-methods.ts`'s writers under `workspaceCan`, and the payment form's `PaymentMethodSelector`.

---

## 65. CSV export of the teacher's Earnings

**What it is.** A download of the Earnings page's figures — per source, per class, per week — for the period shown.

**Why deferred.** Out of scope for W8d by decision (D-W41). GO4's export (OD-4) is a branch's records for its Owner; a teacher's own file is another surface to review.

**Depends on.** GO4's writer (`lib/xlsx-stream.ts`); the same per-source reads (`lib/db/teacher-earnings.ts`), formatted through `lib/format.ts`; the assistant's windows applied identically.

---

## 66. More charts on the Earnings page

**What it is.** Charts beyond the one weekly trend list — by source, by class, attendance over time.

**Why deferred.** D-W41 item 2 allows one small trend, a table or a chart, not both; W8d shipped the list. More visuals need a design pass and the dataviz rules (`04-design-system.md`).

**Depends on.** A chart component that meets §6 (375px, no colour alone) and the same summed reads.

---

## 67. Notices to the teacher about payments

**What it is.** An in-app notice when a payment is recorded, voided or refunded in the teacher's workspace (for example by an assistant), or when a branch settlement is paid.

**Why deferred.** Out of scope for W8d by decision (D-W41). Notices to and about assistants are already deferred (entry 48), and a money notice needs a rate rule so a busy session does not flood the bell.

**Depends on.** The W1 notice kinds (one new kind per event), the audit rows' ids (D-W18), and entry 48's decision on assistant-related notices.

---

## 68. Assistants managing workspace students and classes

**What it is.** An assistant adding or enrolling workspace students, editing classes or sessions for the teacher.

**Why deferred.** D-W41 item 9 limits assistants to check-in, payments and reads in a workspace. Adding a student sends an invitation that names the teacher (D-W27), and editing classes changes money (the price); both widen what an assistant can do beyond the W8d catalogue.

**Depends on.** New catalogue keys (or a decision to reuse `classes.view` / a new `classes.manage`), the W8a/W8b writers taking a `WorkspaceActor` like the W8c ones, and the on-behalf audit (D-W18).

---

## 69. Centre-side visibility of a teacher's workspaces

**What it is.** A branch's staff seeing that a teacher also runs private classes, or their size.

**Why deferred.** D-W20/D-W41: a workspace is private and every centre-side surface spreads `BRANCH_ONLY`. Showing any of it to a centre is a product and privacy decision, not a missing feature.

**Depends on.** A founder decision on what (if anything) a centre may see, and the teacher's consent.

---

## 70. Earnings forecasts

**What it is.** Projected earnings from upcoming sessions and enrolments.

**Why deferred.** Out of scope for W8d by decision (D-W41). A forecast is computed from current prices, which the money rules keep strictly apart from frozen snapshots (CLAUDE.md rule 2); it must never be confused with collected money.

**Depends on.** A design that labels it as an estimate, never sums it with collected figures, and reads prices only for sessions with no payment.

---

## 71. Exam and homework notices to the teacher *(the close is delivered at ADD2)*

**What it is.** The teacher told when a student submits, or when everyone has submitted before the end; and their **assistants** told anything at all — at a branch or in a workspace. *(**Narrowed at ADD2, D-ADD2-8:** the teacher is told once when their homework or exam closes, with how many did not hand it in.)*

**Why deferred.** One notice for each student would flood a large class, and the founder decided that the assistant is not told. The teacher reads the same facts on the list, the calendar and Results.

**Depends on.** A decision that they are wanted. The rest is there: the audience `results` and its re-check (`lib/db/closed-assessments.ts`). For an assistant, a re-check against their link and its permissions.

---

## 72. Copying an assessment across workspaces (or from a branch)

**What it is.** "Copy to…" on an exam or homework: its questions and settings as a new draft in another of the teacher's workspaces or classes.

**Why deferred.** Out of scope for W9 by decision (D-W42). A copy crosses centres, so it is a read in one tenant and a write in another, and it must never copy attempts, scores or notices.

**Depends on.** A copy through the builder's own `createAssessment` in the target (its authority and gate, never a raw insert), the source re-resolved for the same teacher, and a decision on copying between a branch and a workspace (a branch's row belongs to the centre's records). A reusable question bank (entry 5) would supersede it.

---

## 73. Emailing a workspace share code

**What it is.** A "Send by email" beside Copy code, Copy link and WhatsApp on the Share code dialog: the join link mailed to an address the teacher types. *(Moot since BUG8: no share code is made any more. Kept for the number.)*

**Why deferred.** Out of scope for W10 by decision (D-W43). Email is off (`EMAIL_ENABLED`, W1), and a typed address is a contact the teacher would be handing to the platform for someone who has not agreed to anything.

**Depends on.** `EMAIL_ENABLED` and a real provider (M20), a decision on whether the typed address is stored (it must not become a matching key — CLAUDE.md rule 4), and the same rate limit as Share code.

---

## 74. Generating share codes in bulk

**What it is.** "Share codes for all unlinked students": one code per unlinked profile of a workspace at once, listed for copying or printing. *(Moot since BUG8, like entry 73.)*

**Why deferred.** Out of scope for W10 by decision (D-W43). Each code is shown once, so a bulk list is a page of secrets the teacher must hand out one by one without mixing them up; one at a time keeps each code beside its student's name.

**Depends on.** A printable or exportable list that is never stored (the codes stay sha256-only), the 30-a-day limit reconsidered for a batch, and each code still revoking that profile's previous one.

---

## 75. A class-wide join link

**What it is.** One link per workspace class that any student can open to join it, creating or linking their own profile — not tied to a profile the teacher typed.

**Why deferred.** Out of scope for W10 by decision (D-W43). W10's code links an existing profile the teacher created; a class link would let anyone holding it create a record in the workspace, which is enrolment by self-service — something a workspace has never had (it is never browsable, D-W20, D-W22).

**Depends on.** A decision on approval (the teacher confirms each joiner, or not), on the profile's local record (who types the name and phone), on a cap and expiry for the link, and on how it interacts with the one-profile-per-account rule.

---

## 76. A parent redeeming a workspace share code

**What it is.** A parent redeeming the code on their child's behalf, so the child's account is linked from the parent's.

**Why deferred.** Out of scope for W10 by decision (D-W43). Parents see nothing from a workspace yet (entry 57), and redemption links the profile to the **redeemer's own** account — a parent redeeming would link the parent, not the child.

**Depends on.** Entry 57 (parent visibility of workspace classes), and a redemption that targets a linked child's account through an ACTIVE `FamilyLink` with the child's consent rules decided.

---

## 77. Discounts in a PERSONAL workspace

**What it is.** The Y11 discount — on one payment or session-wide — for a teacher's own workspace sessions: the same dialog, badge and receipt lines on the workspace roster.

**Why deferred.** Out of scope for Y11 by decision (D-Y11 item 11). A workspace's cut is a forced 0 (D-W24), so the teacher already bears every piastre: "who bears it" has one answer, and the branch-side surfaces (Analytics' by-staff view, the matrix actions) do not exist in a workspace. Workspace payments pass `discount: none` explicitly.

**Depends on.** A workspace authorisation for it (`workspaceCan`, and an assistant catalogue entry if assistants may give one — W-C3 / D-W17), the workspace roster and receipt, and the teacher's Earnings showing discounts given in a workspace.

---

## 78. Drop the deprecated `AccountClaim` table after the pilot

**What it is.** A migration that drops `AccountClaim` and its enum `AccountClaimStatus` (SEC-2a's claim queue), with the `User.accountClaims` back-relation.

**Why deferred.** Z13 (D-Z13) removed account claims — a sign-up links itself to an unlinked branch person by phone, then email — and its migration resolved every PENDING row; nothing writes or reads the table since. The batch is additive by rule, so the table stays until no build that still knows it can be running. Two gate fixtures still touch it on purpose (`check:approvals` writes one legacy PENDING row to prove it is counted nowhere; `scripts/lib/gate-db.ts` filters on it) and go with it.

**Depends on.** The pilot (M20 → first centre live) on the Z13 build; a backup taken before the drop (M20's tested restore). Remove, in the same change: the model, the enum and the relation in `prisma/schema.prisma`, the two gate references above, the `AccountClaim` line in `check:security`'s RLS table list, and the deprecated entry in `docs/01-data-model.md`.

---

## 79. Student photo at the desk

**What it is.** A photo on each student's record, shown at the reception desk when a card is scanned so staff can compare the face with the person in front of them — the anti-impersonation control the static QR card rested on (§5.1 "Check-in & the QR payload", M18 criterion 16).

**Why deferred.** Removed at AA9 (T7, D-AA9-4) by the user's decision: students have no photo on the desk, the student's page, the forms or the ID card. `StudentProfile.photoUrl` is DEPRECATED and never read; the stored objects stay (2 on staging, 2 on dev). Bring it back if impersonation appears — a borrowed card checked in by someone else.

**Depends on.** An observed impersonation problem. Then: the upload and remove actions and their audit rows (D-27, D-28) and the photo on the desk's confirm header, or the dynamic token of entry 1 instead. Separately, a decision to delete the old objects and drop the column (after the pilot, with a backup).

---

## 80. A class average beside a student's result

**What it is.** A "show the class average" choice on an exam or homework, and the class's average shown beside the student's own score — on the result and on the Performance tab (T51: "class average if the teacher shows it").

**Why deferred.** AA12 (D-AA12-12): no assessment has such a setting, so "if the teacher shows it" is never true and no average is shown. An average is a figure computed from other students' scores reaching a student and a parent: it needs its own reveal rule (graded attempts only? a minimum class size so one student's score cannot be worked out?) beside `showScore` and `showCorrectAnswers`.

**Depends on.** A decision on the setting and its rule; an `Assessment` column; a read that returns only the average, never a row (rule 11's spirit); the lock (D-W08) if it may not change once a student has started.

---

## 81. Opening hours past midnight

**What it is.** A branch open from, say, 18:00 to 02:00, as one row on its opening hours.

**Why deferred.** The user's decision for the first version (AA14, D-AA14-6): closing must be after opening on the same day, and the last closing time is 23:59. A session cannot cross midnight either, so hours that do would describe a time no session can be planned in.

**Depends on.** Sessions that end on the next day (`Session` stores one date with a start and an end), then `lib/branch-hours.ts` and the two CHECKs on the hours tables.

---

## 83. ~~Send only the texts a page needs (UI1)~~ — done at GO4

**Done at GO4** (D-GO4-7, `02-architecture.md` §8). The number is kept so older references still resolve.

## 84. A guardian's consent in a private workspace (GO1)

**What it is.** The Guardian consent card, the printed form, the filter and the parent's own confirmation, for a student in a teacher's PERSONAL workspace. Today only a branch has them; the draft Privacy Policy says the teacher asks for the consent on their own.

**Why deferred.** GO1 asked for it on the branch's student page (D-GO1-10). A workspace has no students' list filter and its own student page, and what a teacher with no center must do is one of the lawyer's questions.

**Depends on.** The lawyer's answer about under 15 and about who is responsible in a private workspace (`13-legal-review.md`, questions 1 and 5).

## 85. Confirm a phone by writing to KayEdu first (GO2)

**What it is.** A **Confirm by WhatsApp** button that opens WhatsApp with a ready message; the person sends it, and the message proves the number because it comes from it. Messages from people cost KayEdu nothing.

**Why deferred.** The code KayEdu sends costs $0.0036 to an Egyptian number (Meta's rate card, 25 Dec 2026), so the saving is under $4 for 1,000 people. This way also needs a public address that receives messages from Meta and checks their signature, and it is easier to trick someone into sending a message than into reading out a code. The comparison is in `14-whatsapp-setup.md` §6.

**Depends on.** The WhatsApp keys in use, and enough codes a month to matter (about 50,000).

## 86. Readable line numbers in the error reports (GO4)

**What it is.** Sending Sentry the map from the built files back to our source, so that a report names `components/…/file.tsx:42` and not a place in a compressed file.

**Why deferred.** It needs a second, secret Sentry key on Vercel and a change to the build, and the maps are our source code, held by another company. A report already names the page, the kind of error and the digest that leads to the full error in Vercel's log.

**Depends on.** The Sentry account (`16-go-live.md` step 11), and a week of real reports that show whether it is needed.

## 87. More in the owner's export (GO4)

**What it is.** A sheet with which student is in which class, and the export of a teacher's private workspace.

**Why deferred.** The founder's list for the first version does not have them (D-GO4-3). Attendance and payments already show which classes a student came to.

**Depends on.** An owner or a teacher who asks for it, or the lawyer's answer on copies (`13-legal-review.md`, question 12).

---

## 88. Copy a branch's permissions in one write (GO-FINAL)

**What it is.** Adding a branch with "copy setup" saves about 88 permission rows one by one, inside one transaction (`copyBranchSetup`, `lib/db/branches.ts`). One write for all of them would be faster and would hold the transaction open for less time.

**Why deferred.** It works. It ran out of time only from Cairo on a slow connection, and was undone cleanly. GO-FINAL is a check, not the place to change how permissions are written.

**Depends on.** Nothing. It fits the team's bugs batch; run `check:branches`, `check:permissions` and `check:admin` after it.

## 89. Money by the day it was handed over (BUG1)

**What it is.** "Money by payment method" counts a payment, its refund and the teacher's pay on the session's day (D-BUG1-6). A second view would count each on the day it changed hands, to compare with the cash box or the InstaPay statement of one day.

**Why deferred.** Every other figure on Analytics uses the session's day, and the request was a table that equals them. Two bases on one page need a design that nobody can confuse.

**Depends on.** Nothing: `recordedAt`, `refundedAt` and `paidAt` are already stored.

---

## 90. *(closed — built at BUG1B)*

Correcting how a teacher was paid is built, for every kind of recorded money (`docs/00` §5.1, D-BUG1B). The number is kept so that older notes still point somewhere.

---

## 91. A student's new number, sent to a private teacher too (BUG8)

**What it is.** When an account confirms a new number, it is asked once "Send it to your centers?" (D-GO3-9). Only branches are listed. A private teacher learns the new number from the student.

**Why deferred.** Note 37 asked for That's me and My child. Sending the number needs **Use it** / **Ignore** on the workspace student's page and a notice to the teacher, which is a new way for something about an account to reach them.

**Depends on.** The founder's yes. The branch's version (`StudentNewNumber`, `lib/db/student-phone.ts`) can be reused as it is.

---

## 92. Who follows a student, on the workspace's page (BUG8)

**What it is.** The list of linked parents, with **Remove**, that a branch has on its student page. In a workspace a parent is removed by taking the number off in **Edit**; one who came by a parent code stays until KayEdu, the parent or the student unlinks.

**Why deferred.** Note 37 lists what the page shows, and this is not on it.

**Depends on.** Nothing: `FamilyAccess` already holds the workspace's own rows, and `removeParentHere`'s rule is the same.

---

## 93. An offline desk — not planned (founder, 27 Dec 2026)

**What it is.** A reception desk that keeps checking in and taking payments without internet, and sends them when it returns (the former milestone M21 and decision OD-7). It was studied on 24 December 2026: six prompts, a second desk that runs in the browser. The study was deleted at TIDY with the other finished documents; `git show f4753363:docs/10-offline-discovery.md` prints it.

**Why it is not planned.** The founder's decision of 27 Dec 2026. It is the largest single piece since the money ledger, and two desks without internet cannot see each other's payments.

**Depends on.** A new decision by the founders, with real numbers on how often a center loses its internet. The constraints are in `02-architecture.md` §15. **No code goes away:** the "one form, one record" table (`OfflineMutation`, OF-FIX1) is used by every sale and every new student today.

---

## 94. Follow up in a private workspace (ADD3)

**What it is.** The **Follow up** page, **Contacted** and its history for a teacher's own private students. Today their workspace has the Contact button only, on a student's page and a session's list.

**Why deferred.** The founder's decision in the ADD3 prompt: the page is for branches first. A private teacher knows their few students by name.

**Depends on.** Teachers asking for it. The rule already works for any center (`lib/follow-up.ts`, `followUpRows`); it needs a page, `student.contact` written in the teacher's name, and the refusal in `markContacted` lifted for a workspace that is not archived.

---

## 95. Undo or correct a contact (ADD3)

**What it is.** Taking back a **Contacted** that was pressed on the wrong student, or changing its result or note.

**Why deferred.** Not in the prompt, and nothing is lost: the student stays findable, and comes back to the list at the next absence. A second contact with the right result stands above the wrong one.

**Depends on.** A decision: may only the person who wrote it change it, and for how long.

---

## 96. Send the report for the parent by itself (ADD4)

**What it is.** The report sent to every parent of a class at the end of the month, without a person printing it or sharing each picture; or kept in the portal as a list of past reports.

**Why deferred.** The founder's decision in the ADD4 prompt: nothing is stored, and the picture is shared by hand. Sending needs the WhatsApp provider and a paid message for each parent; keeping it needs a table of children's marks.

**Depends on.** Entry 9's provider accounts, the lawyer's answer on marks sent through WhatsApp (`docs/13`, question 9), and centers asking for it.

---

## 97. One combined record when the same person is there twice under two numbers (ADD7)

**What it is.** A branch has two records of one student: one with the number it typed, one that a teacher brought with another number (a mother's phone and a father's). **Same name** shows on both, and staff want one record with both histories.

**Why deferred.** The founder's decision in the ADD7 prompt. "Is it the same person?" asks before a second record is made, and only when the number is the same. Joining two records that both have attendance, payments, exams and parents has to say, for each of them, which one stays, and frozen money must not be touched. Until then staff use one record and deactivate the other.

**Depends on.** Decisions: which code and name stay, what happens when both were in one session or one exam, whose account and parents remain, and whether it can be undone. Also what a teacher whose private student it was is shown (D-ADD7-17: nothing).

---

## 98. Turning a fast name into a student (ADD8)

**What it is.** Somebody came by a name alone (Fast attendance) and now joins the center. The desk wants one button that registers them, with the visits and payments they already have.

**Why deferred.** The founder's decision in the ADD8 prompt: a name typed there never becomes a student by itself, and there is no button for it now. A name proves nobody: two people may have the same one, and the same person may have been typed in two ways. Moving a payment from a name to a student also touches a recorded payment, which must stay as it was written. Until then staff register the student as new, and the old visits stay where they are.

**Depends on.** Decisions: whether old visits and payments move or only a link is kept, who may do it, whether it can be undone, and what the teacher sees. Also how a closed session's paper stays the same.

---

## 99. Fast attendance in a private workspace (ADD8)

**What it is.** A teacher with their own workspace types names only for people who come once to a private class, as the desk of a branch does.

**Why deferred.** The founder's decision in the ADD8 prompt. A workspace has no desk: the teacher checks students in on the class's page, and its students pay the teacher, with no cut and no settlement. It would need its own screen, and a second look at every place that lists a workspace's students.

**Depends on.** Teachers asking for it, and entry 98's answer. The writer (`lib/db/fast-attendance.ts`) and the table are ready: both work for any center id, and no page or action of a workspace reaches them today.

---

## 100. Buttons whose message may be lost with their row (FINAL)

**What it is.** When a button takes its own row off the page, its message ("Removed", "Cancelled") can go with it. The work is saved; only the message is missing. FINAL proved this for Reschedule and Cancel of a private session and fixed them, with Delete beside them. These use the same older way (`useActionFeedback`) and were **read in the code only, not tried**: a student's Leave class, Cancel booking and Cancel request; a class's Remove and Block student; Staff's revoke an invitation or a branch; a teacher's revoke an invitation, remove an assistant and stop bringing students; an assistant's Leave; a family's Cancel invitation and Unlink; a student page's Cancel code and Remove parent; the approvals of a teacher's requests; Undo promotion; in a private class, remove a weekly time and remove a student.

**Why deferred.** FINAL found it in its last hours. Changing some fifteen buttons on every side of the app would have needed most of the browser tests again. Nothing is lost or wrong in the data.

**Depends on.** Nothing. Try each one; where the message is missing, use `useDepartingActionState` (`lib/ui/action-feedback.ts`, `docs/04` §14.2), and give its browser test a line that waits for the message.

---

## 101. Remove old code that no screen uses (BUG8, Y1, Z9)

**What it is.** Code that stays only because something old, or a check, still calls it:
- **A private workspace's old invitations and share codes:** `inviteWorkspaceStudentAgain` and `cancelWorkspaceInvitation` (`lib/db/workspace-students.ts`), `createWorkspaceShareCode` (`lib/db/workspace-share-codes.ts`). Later also the invitation card on the hub and the page `/workspace-join`. No screen makes either of them since BUG8 (D-BUG8-1).
- `skipSessionRating` (`lib/db/ratings.ts`): rating has no Skip since Y1.
- `searchOwnSessionStudentsTypeAheadAction` (`app/[locale]/(teacher)/teacher/sessions/actions.ts`): no page has called it since Z9.

**Why deferred.** Invitations and codes that were already sent must work: a code lives 7 days, an invitation waits until it is answered. **Approved by the founder on 2 January 2027**, to be done about a month after the release. BUG8 reached `main` on 29 December 2026, so not before about 29 January 2027.

**Depends on.** That date, and a prompt of its own. Count the invitations still waiting first; the card and the page go only when there are none. The seed (`w-world.ts`), `check:workspaces`, `check:assistants`, `check:security`, `check:ratings`, `bug8-cases.ts` and `e2e/workspaces.spec.ts` use these functions to make old rows, so they change in the same prompt. Some of those lines protect permissions, so they need an OLD -> NEW.

---

## 102. Drop the other deprecated columns after the pilot

**What it is.** One list for the old columns that have no entry of their own (the others are entries 25, 32, 34, 35, 78 and 79). A later prompt that stops reading a column adds it here.

| Column or table | Old since | To know before the drop |
|---|---|---|
| `CenterSettings.scheduleConflictPolicy`, and `DENY` of `ConflictPolicy` | Z3: a clash always warns | A new branch still writes `WARN` in it, the type is passed through the writers, and three checks set `DENY` to prove that it changes nothing. They go together |
| `ClassGroup.maxBookingSeats`, `Session.maxBookingSeats` | BUG2 (D-BUG2-8) | Nothing reads or writes them |
| `WorkbookCode`, its guard trigger, and `CLASS_WARN`, `CLASS_ONLY` of who can buy | AA8 (D-AA8-5) | The label of an old written-off code still reads it (`usedCodeWriteOffs`). Decide whether old sales keep their code |
| `ExpenseCategory.name` | AA1 | Still written, with the English name |
| `PlatformSetting.premiumMonthlyPrice` | BUG6 (D-BUG6-1) | Old audit rows describe it |

**Why deferred.** Every migration only adds, so that the version on Vercel keeps working on a database that is already ahead of it. A drop is the one step that breaks it.

**Depends on.** The first real center running on a build that reads none of them, and a tested backup (M20).

---

## 103. The roll-up's branches are chosen in two places (Z5)

**What it is.** "Whole management" on Analytics works out which branches it may read, and how far back, inside its own page. The Discounts page and the payment-method corrections do the same through `resolveAnalyticsRollup` (`analytics/rollup-scope.ts`). Both are right today. One rule should have one home.

**Why deferred.** `check:security` SEC-48 and `check:visibility` read the rule in the Analytics page. Moving it changes checks that protect what one branch may see of another.

**Depends on.** An OLD -> NEW for those two checks. Then Analytics uses the helper.

---

## 104. The dashboard's Staff number leaves out accountants (DES)

**What it is.** The Staff card on a branch's dashboard counts Owners, managers and receptionists. An accountant is staff too since M12, and is not counted (`app/[locale]/(center)/dashboard/page.tsx`).

**Why deferred.** Found by the design review, which could not change what a page counts. Nobody picked it up after that.

**Depends on.** Nothing. One line, and the same number in `seed:verify` if it checks it.

---

## 105. Measure the speed on Vercel, beside the database

**What it is.** All measuring was done from Cairo, where each question to the database crosses the sea. Near the database most of it should not be felt, but nobody has looked. What to measure there:
- **The student's pages:** 100 to 160 questions each (GO-FINAL).
- **What every page asks first:** the proxy's reads (access notices, the account's state), the bell, and the list of sign-ins on `/admin/centers`.
- **A teacher who brings 500 private students at once** (ADD6): they are saved one after another in one request, and Vercel stops a request that takes too long. Nobody is lost or added twice, and pressing again adds the rest.

**Why deferred.** It needs the site and its database side by side, with real use.

**Depends on.** The real site (`16-go-live.md`). If a page is slow, the biggest step left is Prisma's `relationLoadStrategy: "join"`, which asks for nested rows in one question: a preview feature and a change for every read, so it needs its own prompt. On the database, `idle_in_transaction_session_timeout` is not set: a minute or two would end a transaction that a lost connection left open. On staging one held a row for 12 minutes (23 December 2026).

---

## 106. The same Excel file imported twice (BUG3)

**What it is.** Import from Excel finds somebody who is already there by phone or email. A row with neither is added again when the same file is imported a second time.

**Why deferred.** Nothing in such a row says that it is the same person, and a name never matches anybody (`CLAUDE.md` rule 4). It was so before BUG3.

**Depends on.** A decision: for example a warning, in the preview, that a student with exactly this name and grade is already here. It warns and never refuses.

---

## Also deferred (carried forward, no change in reasoning)

Already listed in `00-master-product-spec.md` §6 before it became a pointer. Recorded here so the single list is complete.

| Item | Why it stays out |
|---|---|
| **Native mobile apps** | The web app is responsive to a 375px floor (`04-design-system.md` §6). A native shell adds two store pipelines and an update cadence for no capability the browser lacks in this product. |
| **Online live teaching** | Same reasoning as entry 8 — KayEdu manages in-person operations. |
| **Advanced LMS / content library** | Entry 5. |
| **University workflows** | A different institution shape entirely (credits, faculties, semesters) — not a configuration of the current model. |
| **Marketplace monetization** | Discover is a browse surface, not a market; taking a platform cut of a center's revenue is a business-model change, not a feature. |
| **Student debt / credit balances** | Explicitly rejected (§2): attend = pay, or not counted. Refunds at M14 are **cash-back only** and deliberately create no balance (`00-master-product-spec.md` §5 "Refunds"). |
| **Packages / subscriptions / prepaid** | Every one of these breaks the "one session, one price, one snapshot" model that makes the ledger auditable. **Discounts left this row at Y11 (D-Y11)** with the designed answer it asked for: a discount is an amount off one payment's price, frozen on that payment with the part each side bore (`00-master-product-spec.md` §5 "Center cut with a discount"). A package or subscription still needs its own: money taken once for many sessions has no single session to snapshot against. |
| **SMS / WhatsApp notification features** | The *provider accounts and credentials* are provisioned pre-deployment (M20) so the channel exists; the notification features that would use them — reminders, absence alerts, waitlist promotion, parent messaging — stay Phase 2. Provisioning a channel is not shipping the feature, and this row is the line between the two. *(GO2 uses WhatsApp for one thing: a code to confirm a phone or reset a password. It is not a notification.)* |
| **Full parent portal (as previously scoped)** | **No longer deferred.** A parent role and a per-child mirror of the student portal are Phase 1 as of M16 (`00-master-product-spec.md` §4.5). What stays out is everything §6 originally bundled under "parent portal" that belongs to other entries here: parent messaging (entry 9), homework/grades visibility (entry 5), and online payment by a parent (entry 7). |
