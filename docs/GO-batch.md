# GO batch: everything we can finish before the domain, then the one full check

Run in this order, one session each: **GO1 -> GO2 -> GO3 -> GO4 -> GO-FINAL**. Commit on `dev` after each one, with the message it prints.

## Rules for every prompt

- `docs/batch-AA-rules.md` applies: unattended, decide and log, apply your own migrations to staging and dev, stage but never commit or push. Name decisions `D-GO<n>-<k>`.
- **The team is testing on Vercel against the dev database today.** Every migration is additive and must not break the code already deployed from `main`. Never wipe, seed or clean dev.
- GO1 to GO4 run `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:design` and `check:rtl`, plus the gates each prompt names, **on a throwaway local Postgres only**. No `check:all` and no e2e. Write the gates and e2e specs for what you build and list them as "written, not run". GO-FINAL runs everything.
- A feature that needs an outside account is built complete, **off until its keys are set**, and tested with a fake provider. With the keys missing, the app works as it does today and shows no dead button.
- No new runtime dependency, except the Sentry package in GO4.
- Never print or log a code, key, phone, email or signed URL.
- Everything works in EN and AR (RTL), light and dark, at 375 and 1366.
- Log to `docs/batch-GO-log.md` (same template as `docs/batch-OF-log.md`). Keep `docs/00` to `docs/05`, `CLAUDE.md`, `docs/02` §16, `docs/deploy-vercel.md` and the env example files in step.

---

# GO1: leftovers, and the Terms and Privacy pages

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** GO1

## READ FIRST
`CLAUDE.md`, `docs/batch-AA-rules.md`, `docs/UI2-log.md`, `docs/batch-UI-log.md`, `docs/12-ui1-security-and-function-check.md`, `docs/00` §2.1 and §2.2 (OD-2, OD-3), D-Z13, D-AA10-13, `docs/04` §11.59, `lib/db/account-link.ts`.

## START
Check that LOGO1 and UI2 are both committed and `npm run build` passes. If UI2 is uncommitted, stop and say so.

## A. Leftovers

1. **Sign-up linking: change nothing here.** The open question D-UI2-7 is decided and built in **GO3**, after phone codes exist. Mark it "decided, see GO3" in `docs/00` and `docs/UI2-log.md`.
2. **`check:admin`, 4 user-list assertions: approved**, as proposed in `docs/UI2-log.md` "Found on the way". OLD: search for `watchc` (the middle of a word) and part of an email without `@`. NEW: search from the start of a word, and use an email with its `@`. Nothing else in that gate changes.
3. **Packages** (the tables in `docs/UI2-log.md`):
   - `semver` to 7.8.6.
   - Under `exceljs` only, force `unzipper` 0.12.5 and `uuid` 11.1.1. Then prove the Excel import, its templates and the 40 MB guard still work in EN and AR. If either breaks them, put it back and log it.
   - Developer tools: the fixes npm offers without a major upgrade, `cross-spawn` first.
   - **Leave Prisma on 6** (its warning is in the command line, not the running app). Do not move Next or React to a new major version.
   - Re-sync the lockfile the way `docs/deploy-vercel.md` §2 says, and list what is left and why.
4. **An out-of-date doc line:** `docs/UI2-log.md` says the build was not run. It passes on `a11be1b`.

## B. Terms of Use and Privacy Policy

These are **drafts for a lawyer**. Say that plainly in the log. Do not claim that KayEdu complies with any law.

1. **Pages:** `/terms` and `/privacy`, in `(landing)`, public and static, EN and AR, with a contents list, print-friendly. Link them from the public footer, sign-in, sign-up, Account and `/kayedu`.
2. **Company facts in one file** (`lib/legal.ts`): legal name, commercial registration, address, contact email, data protection contact, version, effective date, `status: "draft" | "final"`. **Never invent one.** An empty fact shows as "To be completed". While `draft`, both pages show "Draft, under legal review".
3. **Write what the app really does.** Read the code and docs for every statement. Plain words, short sections. The Arabic is written as natural Arabic, not translated word for word.
   - **Privacy:** what is collected, per role; why; who sees it (branch staff by permission, teachers, parents, assistants); that each branch keeps its own record; where it is stored and by whom (Supabase in Frankfurt, Vercel, Cloudinary, and later Resend, WhatsApp/Meta and Sentry), so data leaves Egypt; how long (audit log 30 days or 5 years; other periods "under legal review"); children and guardian consent; a person's rights and how to ask; what happens after a breach; cookies; changes. **It must say that KayEdu staff can open a branch in support mode, and can view a teacher's private workspace read-only for support and abuse, without telling the teacher.**
   - **Terms:** accounts; who is responsible for what (the branch for the data it types and for guardian consent, KayEdu for running the service); acceptable use; **KayEdu records payments and does not process or hold money**; refunds are between the family and the branch; exams and ratings; suspension; ending a contract and getting data back; liability and governing law as marked drafts.
4. **Agreement at sign-up:** a required, unticked box linking both pages. Save the version and time on the account (`termsVersion`, `termsAcceptedAt`), written on the server. When a new **final** version is published, each person is asked once at their next visit. While `draft`, existing users are not interrupted. A support session or an assistant never accepts for someone else.
5. **Under 15 and guardian consent** (recorded, nothing blocked yet; the lawyer decides):
   - Sign-up as a student asks one question, "Are you under 15?". Do not collect a birth date. Under 15 shows "Ask a parent or guardian to agree", and the account is marked as needing consent.
   - A student's page at a branch gets **Guardian consent**: needed or not, received (signed paper, or the linked parent's own confirmation), by whom and when. Add a printable consent form (EN and AR, marked draft) and a **Consent missing** filter on Students.
   - A linked parent can confirm from their own portal. This is the portal's first write, so update `check:parent`'s "no write path" rule to "only this one action", listed as OLD -> NEW.
   - Audited with ids only (`student.consent`), added to `lib/audit-retention.ts`.
6. **A page for the lawyer:** `docs/13-legal-review.md`, in simple English: every kind of data held and where, who can see it, every outside company, the questions to answer (KayEdu's and the branch's legal roles, licences or permits, data protection officer, transfer outside Egypt, consent under 15 and under 18, retention, erasure, breach notice), and what in the app waits for each answer. Move OD-2's open points there by link.

**MIGRATION:** `go1_terms_consent`, additive.
**GATES (local):** `check:security`, `check:people`, `check:parent`, `check:admin`, `check:permissions`, `check:public`.
**COMMIT:** `feat(legal): terms, privacy, guardian consent; package updates`

---

# GO2: accounts: password reset, WhatsApp codes, bot protection

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** GO2

## READ FIRST
`docs/02` §3, `docs/00` §2.1 A, D-Z13, D-AA9-5 to D-AA9-8, the UI2 and GO1 logs, `lib/auth/*`, `lib/rate-limit.ts`, `lib/limits.ts`, `lib/db/family-auto-link.ts`. Read Meta's **current** WhatsApp Cloud API docs for authentication templates, and Cloudflare's for Turnstile. Do not rely on memory.

## 1. Password reset (SEC-66)
- "Forgot password?" on sign-in -> email -> new password. The answer is always the same, whether the account exists or not. Rate limited per email and per IP. The link is single-use, and a reset signs out the person's other devices.
- Shown only when email really works (`REQUIRE_EMAIL_CONFIRMATION=true`). Until then, sign-in says to ask the branch or KayEdu. It never lets staff see or choose a password.

## 2. Phone verification by WhatsApp
- **One module and one provider interface:** `meta` (Cloud API by `fetch`) and `console`. `console` prints the code in the local terminal **on a developer's machine only** and refuses on any Vercel or production deployment. No keys means verification is off.
- **The code:** 6 digits, 10 minutes, 5 tries, one live code per phone, stored hashed, compared in constant time. Limits per phone, account, IP and per day in total, all in `lib/limits.ts`, so nobody can run up the bill.
- After sign-up: "Confirm your phone", which can be skipped and done later in Account. Changing the phone clears the confirmation.
- **While verification is on, only a confirmed phone links anything**: a student or teacher record (with UI2's rules; GO3 replaces them for phones) and a parent's child. Then the two `*_PHONE_AUTOLINK` switches are safe to use, and the docs say so. While it is off, today's behaviour stays.
- **If someone confirms a phone that another account holds unconfirmed,** it moves to the person who proved it. The other account loses only the phone field and is told. A confirmed phone is never taken this way.
- Store what the message costs to track: a daily count on the admin console, never the numbers.
- Write `docs/14-whatsapp-setup.md`: what Kamal must do at Meta, step by step, the template text in EN and AR, the variables, how to test, and today's price with its source. Compare it with the cheaper option where the user sends the first message, and what that would take to build.

## 3. Turnstile on sign-up, sign-in and password reset
Checked on the server. Off without keys. If Cloudflare is down, sign-in still works under today's rate limits and sign-up asks the person to try again.

**MIGRATION:** `go2_phone_verification`, additive, RLS on.
**GATES (local):** `check:security`, `check:people`, `check:parent`, plus a new `check:phone-verification` (wrong, expired, reused and sixth-try codes; two at once; a moved phone; `console` refused on production; nothing links unconfirmed). Register its fixtures.
**COMMIT:** `feat(auth): password reset, WhatsApp phone codes, Turnstile (off until keys are set)`

---

# GO3: one account, many centers, joined by the student's own phone

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** GO3

## READ FIRST
`CLAUDE.md` rule 4, `docs/00` (D-02, D-Z13, the UI1 and UI2 decisions), `docs/02` §3, `docs/12`, `docs/UI2-log.md`, the GO1 and GO2 logs, `lib/phone.ts`, `lib/db/identity.ts`, `lib/db/account-link.ts`, `lib/db/student-writes.ts`, `lib/db/people-import.ts`, and how accepting a workspace invitation moves a student's record to their own account (W8b, W10).

## GOAL
A center adds a student normally: name, phone, grade. It never searches other centers and never learns anything about them. When the student signs up and confirms that phone, she sees **every center that has a record with it**, and answers **That's me** or **Not me** for each one.

## DECISIONS (approved by the founder; they re-decide D-Z13 for phones, D-UI2-1 for phones, D-UI2-6 and D-UI2-7)

**D-GO3-1 Centers add students normally.**
- No search across centers, in any form. A phone that another center already uses is never refused, and nothing hints that it exists elsewhere. Today's lookup inside the center's own students stays.
- Each center has its own separate record. Several centers can hold the same number while the student has no account. The same is true for the Excel import and the desk's "new student".
- Attaching an existing person by **email** stays as it is, with one change: do not prefill the phone from that person. The center types it.

**D-GO3-2 She answers for each center.**
- After her phone is confirmed (GO2), at sign-up or later in Account, she sees one list: the branch's name, the student's name on that record, **That's me** and **Not me**. Nothing else from the record is shown before she answers.
- **Nothing opens until she presses That's me.** Then that center's record moves to her account, the way a workspace invitation moves one, with its classes, attendance and payments untouched.
- A center that adds her later, with her number, appears as the same question on her home page and in her notifications.
- A question waits until she answers it and never blocks her from using her account.
- Brothers and sisters on one phone: each record shows its own name, so each child picks their own. At one branch, one account can take only one record.
- With phone verification off, the questions follow `SIGNUP_PHONE_AUTOLINK` as today: on in dev, staging and the demo, off in production.

**D-GO3-3 A number opens only the record it is written on.** What counts is the phone on **that center's own record**, never the phone of a shared person. So when two centers share one person, That's me at one center moves only that center's record. The other center needs its own That's me. A record that already belongs to a login is never offered to anyone else.

**D-GO3-4 Not me.**
- It asks "Are you sure?". The center keeps everything and is **not told**.
- She can undo it in Account for 7 days.
- After that, the center can bring the question back by changing the number and putting it back (D-GO3-5). The same number asks again on the same record **at most 2 more times in 30 days** (`lib/limits.ts`). After that nothing is shown, and the center is not told why.

**D-GO3-5 A center changes the phone on a student's record.**
- **Nobody has pressed That's me:** the old number loses the question at once, and the new number gets it.
- **Someone has pressed That's me:** ask the staff member. **Same student, new number** changes the center's copy and keeps the link. **Wrong person** separates the record from that account, keeps all its history at the center, and the new number gets the question. The account that lost it gets a short notice.
- **Limit:** 3 phone changes an hour for each student, adjustable on `/admin/limits`. The refusal says when to try again: "You can change this number again in 24 minutes." Saving without changing the number does not count, and neither does typing the same number another way.
- Today's Unlink and "Link to an account" stay. Where "Link to an account" is refused because the student is at another branch too, the message now says: ask the student to confirm her number in her KayEdu account.

**D-GO3-6 Teachers.** The same question, for a teacher record with no login. Moving a teacher also touches classes, sessions and payouts. If the teacher's account already has records elsewhere, move the new one only if it can be done in one transaction with every frozen money value unchanged. Otherwise keep today's ways (email, or the request to teach at a branch) and write in the log what is missing. Owners, managers, receptionists, accountants and admins still join by invitation only.

**D-GO3-7 Trail.** Audit with ids only: `person.phone.yes`, `person.phone.no`, `person.phone.undo`, `student.phone.change`. Add them to `lib/audit-retention.ts`. The branch's own audit page does not show the first three.

## Phones, typed any way
`lib/phone.ts` stays the **only** normalizer. All of these must give the same number everywhere a phone is typed or searched: sign-up, sign-in, Account, students, teachers, parents, desk search, Excel:

`01004266880` · `0100 426 6880` · `0100-426-6880` · `(0100) 4266880` · `+201004266880` · `+20 100 426 6880` · `201004266880` · `00201004266880` · `+20 01004266880` · `1004266880` · `٠١٠٠٤٢٦٦٨٨٠` · with spaces at either end or hidden direction marks from a paste

A wrong or incomplete number says what is wrong ("An Egyptian mobile has 11 digits and starts with 010, 011, 012 or 015"). Excel often drops the first zero: accept it. The desk's own search (AA14: from 4 digits, own branch only) does not change, but it accepts the same shapes.

## Say it clearly to people (EN and AR)
On the Privacy page, and as one line under the phone field at sign-up and in Account:

> When you confirm your number, KayEdu shows you the centers that registered a student with it. You choose which records are yours. Centers cannot see each other's records.

## OLD -> NEW assertions allowed
1. "A sign-up's phone links it at once" -> "it is asked for each center, and only That's me links".
2. "Several matches link nobody", by phone -> "each match is its own question".
3. UI2-LINK, by phone, for a person at two centers: "nothing links" -> "each center's record is offered only to the number written on it".

**Every attack case stays and must still fail.** Nothing else changes. Propose anything more in the log.

## TESTS: new gate `check:phone-match`, fixtures registered
- Sara is added at A, B and C with the same phone before she has an account. She signs up, confirms, presses That's me at A and B and Not me at C. She sees A and B only. Every payment, session and settlement is unchanged.
- Added at D after she has an account: the question appears.
- UI2's attack and its variant: B adds Sara by email or phone, writes its own number on its record, and signs up with it. It is offered **B's record only, never A's**. The same when B registered her first.
- A stranger signs up with her number and does not confirm it: no question, no name.
- Two siblings with one phone, at one branch and at two centers.
- Undo within 7 days, and refused after. The number changed and put back asks again; the third time in 30 days does not.
- A wrong number corrected, in every state of D-GO3-5. The old account loses the record, the center loses nothing.
- The fourth phone change in an hour is refused with the minutes left. Two at the same moment count as two.
- Two accounts press That's me on one record at the same moment: one gets it.
- Adding a student whose number another center uses gives exactly the same answer, on the screen and in the response, as a new number.
- Every phone shape above, and ten wrong ones.

**MIGRATION:** `go3_phone_answers`, additive, RLS on.
**GATES (local):** `check:phone-match`, `check:security`, `check:people`, `check:parent`, `check:account`, `check:isolation`, `check:workspaces`, `check:phone-verification`.
**DOCS:** besides the usual, `CLAUDE.md` rule 4; backlog entry 24 (what a merge tool is still needed for).
**COMMIT:** `feat(people): students confirm their centers by phone`

---

# GO4: ready to run: error monitoring, safer headers, data export, backups

- **MODEL:** Opus · **EFFORT:** high · **ID:** GO4

## READ FIRST
`docs/03` M20, `docs/08` §5.2, `docs/07` SEC-28 and SEC-75, `docs/deploy-vercel.md`, `docs/00` §2.2 OD-4, `next.config.ts`, `instrumentation.ts`, `lib/db/people-import.ts`.

1. **Sentry**, server and browser, off without its key. **Send no personal data:** no names, phones, emails, form contents, cookies, addresses with ids, or session replay. Add `app/global-error.tsx`, in both languages, without the translation provider.
2. **Content-Security-Policy.** Move from report-only to enforced only if every route group, print view, image, the scanner and Turnstile work headless in EN and AR. Public static pages must stay static. If anything still breaks, keep report-only and list exactly what blocks it.
3. **Data export (OD-4, decided here).** An **Owner**, for one branch at a time, downloads one Excel file: students, parents' contacts as that branch typed them, teachers, classes, sessions, attendance, payments (with voids and refunds marked), expenses, workbooks and sales, settlements.
   - **Only that branch's own records.** Never another branch's view of a shared person, never whether they have an account, never exam answers, photos, signatures or codes.
   - Money comes from the frozen snapshots and is never recalculated. Totals match Analytics for the same period.
   - Cells that start with `=`, `+`, `-` or `@` cannot run as formulas.
   - The data window does **not** apply to the export. The Owner confirms with their password. It is rate limited, audited (`center.data.export`) and refused in support mode.
   - Large branches are written in pieces, so that the server's memory stays small.
4. **Backups:** `docs/15-backup-and-restore.md`: what Supabase keeps on each plan (check their current docs), how to take our own copy, how to restore into a **new empty project**, and how to prove it worked. Write a read-only script that compares row counts and money totals between two databases. Do not run a restore.
5. **Lighter pages.** Every page now carries all the texts of its language, about 400 KB before compression. Send each area only the message groups it uses. A missing text must fail a check, never show a raw key to a user. Log the size of six pages before and after, in EN and AR. If it cannot be done safely tonight, revert it and log why.
6. **Going live:** `docs/16-go-live.md`, one checklist in order: domain, Resend, Supabase production project, migrations, `check:rls`, variables, demo switches removed, WhatsApp, Turnstile, Sentry, final legal pages, first admin account, first branch, backup test, smoke test. Each step says **who** (Kayyali, Kamal, lawyer) and what proves it is done. Tick what this batch finished in `docs/00` §2.1.

**MIGRATION:** none expected.
**GATES (local):** `check:security`, `check:analytics`, plus a new `check:export` (isolation, formula cells, totals, roles, support mode).
**COMMIT:** `feat(ops): error monitoring, owner data export, go-live and backup guides`

---

# GO-FINAL: the one full check

- **MODEL:** Opus · **EFFORT:** high · **ID:** GO-FINAL
- Run after GO4 is committed. **Nobody changes code while it runs.** It takes hours. Leave the PC on.

## READ FIRST
`docs/staging.md`, AA-FINAL in `docs/batch-AA-log.md` (how it ran, and how it handled staging's connection drops), `docs/batch-GO-log.md`, `docs/UI2-log.md`, `docs/batch-UI-log.md`.

## PERMISSION
The founder allows **one wipe and reseed of STAGING only**, by `docs/staging.md` §7. Before it, print the target and check that it is the ref in `.env.staging` and not the one in `.env`. If it does not match, stop. **Dev is never wiped, seeded or tested.**

## STEPS
1. Clean tree. `tsc`, `eslint`, `prisma validate`, `npm run build`. Migrations up to date on staging. `check:rls`.
2. Wipe and reseed staging, then `seed:verify`.
3. `check:all`, alone.
4. e2e against a production build, the AA-FINAL way: one spec file at a time, a health check before each, read-only tests with 4 workers and `@write` tests with 1. Include every spec written since AA-FINAL, and set the time so the daily-loop tests do not skip.
5. For each failure decide: **app bug** (fix it), **old test** (fix the test, and list OLD -> NEW for approval if it is a protected assertion), or **connection** (run it again). Never loosen a test to make it pass.
6. After the last fix, run again every gate and spec that the fixes touch, then **one clean e2e run**.
7. Run `e2e:clean-users` and `e2e:clean-assessments`. Stop your servers.

## REPORT, at the top of `docs/batch-GO-log.md`
Real numbers: passed, failed, skipped (and why), not run. Every bug found and fixed. Everything that needs approval. A plain answer to "Is it ready for a demo?" and to "Is it ready for a real center?", with what is missing for each.

**COMMIT:** `test(go): full check on staging, fixes`
