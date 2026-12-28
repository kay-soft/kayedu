# GO batch: everything we can finish before the domain, then the one full check

Run in this order, one session each: **GO1 -> GO2 -> GO3 -> GO3B -> GO4 -> the team's bugs batch (its own file) -> GO-FINAL**. Commit on `dev` after each one, with the message it prints. Merge to `main` after GO-FINAL. **GO3 never goes to `main` without GO3B.**

## Rules for every prompt

- `docs/batch-AA-rules.md` applies: unattended, decide and log, apply your own migrations to staging and dev, stage but never commit or push. Name decisions `D-GO<n>-<k>`.
- **The team is testing on Vercel against the dev database today.** Every migration is additive and must not break the code already deployed from `main`. Never wipe, seed or clean dev.
- GO1 to GO4 run `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:design` and `check:rtl`, plus the gates each prompt names, **on a throwaway local Postgres only**. No `check:all` and no e2e. Write the gates and e2e specs for what you build and list them as "written, not run". GO-FINAL runs everything.
- A feature that needs an outside account is built complete, **off until its keys are set**, and tested with a fake provider. With the keys missing, the app works as it does today and shows no dead button.
- No new runtime dependency, except the Sentry package in GO4.
- Never print or log a code, key, phone, email or signed URL.
- Everything works in EN and AR (RTL), light and dark, at 375 and 1366.
- Log to `docs/batch-GO-log.md` (same template as `docs/batch-OF-log.md`). Keep `docs/00` to `docs/05`, `CLAUDE.md`, `docs/02` §16, `docs/deploy-vercel.md` and the env example files in step.
- **PROVE IT FIRST (GO2, GO3 and GO3B).** Where a prompt has this section, write those tests before the fix and run them on the unchanged code. A case that fails is a real problem: fix it, and log the result before and after. A case that already passes means the code prevents it: log that with the file and line, keep the test, and **do not change that code**.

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

# GO2: accounts: phone sign-in, password reset, WhatsApp codes, bot protection

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** GO2

## READ FIRST
`docs/02` §3, `docs/00` §2.1 A, D-Z13, D-AA9-5 to D-AA9-8, the UI2 and GO1 logs, `lib/auth/*`, `lib/rate-limit.ts`, `lib/limits.ts`, `lib/db/family-auto-link.ts`. Read Meta's **current** WhatsApp Cloud API docs for authentication templates, and Cloudflare's for Turnstile. Do not rely on memory.

## PROVE IT FIRST
An account types a number that is not its own and never confirms it. The real owner then signs up with that number. Expected on today's code: she is refused, so she can never reach the code that would prove the number is hers. The same when she changes her number in Account.

## 1. Phone first: sign-in and password reset (SEC-66; approved by the founder)
- **Sign-in with phone or email**, and the password. The phone works only while verification is on, and only when it is **confirmed** on that account. A wrong phone, a wrong email and a wrong password give the same answer. Today's sign-in limits also count per phone.
- **Email stays required** at sign-up. It is the way back when the number is lost.
- **"Forgot password?"** takes a phone or an email. The answer is always the same, whether the account exists or not. Rate limited per phone, email and IP. A link or code is single-use, a reset signs out the person's other devices, and the person is told.
  - **By email:** a link. Offered only when email really works (`REQUIRE_EMAIL_CONFIRMATION=true`).
  - **By phone:** a WhatsApp code to the account's confirmed number, with the rules of section 2. Offered only while verification is on.
  - **The 60-day rule:** the WhatsApp code is enough only if the account was used in the last **60 days** (in `lib/limits.ts`). Otherwise the person must open a link sent to the account's email too. This stops a stranger who gets an old number from taking the account. Say "We also sent a link to the email on this account" and never show the address. If email does not work yet, refuse and say to ask KayEdu.
  - "Used" means a signed-in visit. Save the day at most once a day. Asking for a reset, or a failed sign-in, never counts. Unknown counts as not used.
  - A KayEdu admin's account always needs the email too.
- With neither way available, sign-in says to ask the branch or KayEdu. Staff never see or choose a password.

## 2. Phone verification by WhatsApp
- **One module and one provider interface:** `meta` (Cloud API by `fetch`) and `console`. `console` prints the code in the local terminal **on a developer's machine only** and refuses on any Vercel or production deployment. No keys means verification is off, unless test mode is on.
- **Test mode: the code on the screen (approved by the founder, until the real sender exists).** A third provider, `screen`, on only with `PHONE_CODE_ON_SCREEN=yes`. It sends nothing and counts as verification **on**, so the whole flow can be tested.
  - After "Send code", a box marked **"Test mode: no message was sent"** shows the message as it will look in WhatsApp, in the page's language and from the same template text as `docs/14`, with the code and a **Use this code** button that fills it in. All the rules of the code (time, tries, limits) work as for real.
  - On Vercel it works **only while `ALLOW_AUTO_CONFIRM_DEMO` is on**. It refuses, with a clear start-up error, beside WhatsApp keys or `REQUIRE_EMAIL_CONFIRMATION=true`. With the switch off, no answer from the server ever holds a code.
  - **Password reset:** the code shows on the screen on a developer's machine only. On Vercel, reset by phone is not offered in test mode, because anyone could type another person's number and take that account.
  - This is the one exception to "never print a code". It is never logged. Keep it in one component and one provider file, so that it is easy to delete, and list its removal in `docs/14` and in GO4's go-live list.
- **The code:** 6 digits, 10 minutes, 5 tries, one live code per phone, stored hashed, compared in constant time. Limits per phone, account, IP and per day in total, all in `lib/limits.ts`, so nobody can run up the bill.
- After sign-up: "Confirm your phone", which can be skipped and done later in Account. Changing the phone clears the confirmation.
- **While verification is on, only a confirmed phone links anything**: a student or teacher record (with UI2's rules; GO3 replaces them for phones) and a parent's child. Then the two `*_PHONE_AUTOLINK` switches are safe to use, and the docs say so. While it is off, today's behaviour stays.
- **A number belongs to whoever proves it (approved by the founder).**
  - While verification is on, sign-up and Account refuse a number only when another account holds it **confirmed**. The refusal says to sign in instead.
  - A number that someone holds **unconfirmed** is accepted. `User.phone` is unique, so the number waits on the new account, somewhere else, until she confirms it. Nothing tells her that someone else typed it.
  - When she confirms it, it moves to her. The other account loses only the phone field and is told. If the number sits on a person with no login, and confirming it links nobody, that person gives it up and every branch keeps its own copy on its own record.
  - A confirmed phone is never taken this way.
- **"Release this number"** (approved by the founder), for a number that now belongs to someone else. On `/admin/users/[id]`, KayEdu admins only, with a confirmation and a reason (kept on the record, never in the audit row).
  - The old account loses only its phone field and is told. Its records, links, email and password stay.
  - The new owner can then sign up with the number and confirm it. She gets her own new account.
  - **After a release, the number links nothing by itself and asks no question on a record where it was written before the release**, as a student's phone or a parent's. It counts again only when that center writes it again. GO3 and GO3B keep this rule.
  - The refusal at sign-up adds: "Is this a new number for you? Contact KayEdu."
  - Audited `platform.user.phone.release`, ids only, added to `lib/audit-retention.ts`.
- Store what the message costs to track: a daily count on the admin console, never the numbers.
- Write `docs/14-whatsapp-setup.md`: what Kamal must do at Meta, step by step, the template text in EN and AR, the variables, how to test, and today's price with its source. Compare it with the cheaper option where the user sends the first message, and what that would take to build.

## 3. Turnstile on sign-up, sign-in and password reset
Checked on the server. Off without keys. If Cloudflare is down, sign-in still works under today's rate limits and sign-up asks the person to try again.

## OLD -> NEW assertions allowed
"A phone that another account holds is refused, at sign-up and in Account" -> "while verification is on, only a **confirmed** phone is refused. While it is off, as before". Also "sign-in is by email only" -> "by email, or by a confirmed phone while verification is on". Nothing else changes. Propose anything more in the log.

**MIGRATION:** `go2_phone_verification`, additive, RLS on.
**GATES (local):** `check:security`, `check:people`, `check:parent`, `check:account`, `check:admin`, plus a new `check:phone-verification` (wrong, expired, reused and sixth-try codes; two at once; a moved phone; the real owner signs up while someone else holds her number unconfirmed; two accounts waiting for one number, and the first to confirm gets it; a confirmed number is refused; `console` refused on production; test mode shows the code, refuses beside real keys or without the demo switch on Vercel, never shows a reset code on Vercel, and with the switch off no response holds a code; nothing links unconfirmed; sign-in by a confirmed phone, refused by an unconfirmed one; a reset by code at 59 days, and at 61 days only with the email too; a reset request does not count as use; an admin's reset needs the email; a released number signs up as a new, empty account, and the old account keeps everything but the phone; a released number on an old parent field links nobody until the center writes it again). Register its fixtures.
**COMMIT:** `feat(auth): phone sign-in and reset, WhatsApp codes, Turnstile (off until keys are set)`

---

# GO3: one account, many centers, joined by the student's own phone

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** GO3

## READ FIRST
`CLAUDE.md` rule 4, `docs/00` (D-02, D-Z13, "Sign-up intent and the two-layer grade", the UI1 and UI2 decisions), `docs/02` §3, `docs/12`, `docs/UI2-log.md`, the GO1 and GO2 logs, `lib/phone.ts`, `lib/db/identity.ts`, `lib/db/account-link.ts`, `lib/db/student-writes.ts`, `lib/db/people-import.ts`, and how accepting a workspace invitation moves a student's record to their own account (W8b, W10).

## GOAL
A center adds a student normally: name, phone, grade. It never searches other centers and never learns anything about them. When the student signs up and confirms that phone, she sees **every center that has a record with it**, and answers **That's me** or **Not me** for each one.

## PROVE IT FIRST
1. **A mother becomes her child.** A center writes the mother's number as the student's phone. She signs up as **Parent** with it. Expected on today's code: her login becomes the student. Test it by email too: her email is written on the child's record.
2. **Two children, one number.** The first child signs up with it. The second child tries to sign up with it too. Expected: refused, because one number belongs to one account.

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
- **Brothers and sisters on one phone: one number, one account.** Each record in the list shows its own name. The child who has the number takes their own record and answers Not me for the others. At one branch, one account can take only one record. **The second child signs up with another number, and the branch puts that number on his record** (D-GO3-5), so he gets the question. When a number is refused at sign-up because an account has it, the message adds: "Sharing a phone with a brother or sister? Use another number, and ask your center to write it on your record." A child with no phone of their own uses the parent portal.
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

**D-GO3-8 A parent is not asked "That's me".** GO3B gives her a question of her own: "Is this your child?" (D-GO3B-10). Build nothing for it here.
- An account that signed up as **Parent**, or that is already linked to a child and did not sign up as a student, **never gets "That's me"** for a student record. Its sign-up never becomes a student's record by email either. Teacher questions (D-GO3-6) are not affected.
- **She is not locked out for good.** Every such account has one line in Account: **"I also study at a center"**. It is always there, so it says nothing about whether a record exists. She presses it and confirms once. From then on she gets the student questions for her own confirmed number too. The button itself opens nothing. Her children stay linked.
- An account that already has a student record of its own is a student and is asked as in D-GO3-2.
- The sign-up answer still grants nothing. It only hides a question, so update `check:account`'s rule about who reads it for this one place, as OLD -> NEW 5 below.

**D-GO3-9 A student gets a new number.**
- **He never signed up:** the center changes the number on his record (D-GO3-5), and the new number gets the question. Under the phone field on a student's edit form: "New number? Change it here. Don't add the student again."
- **He has an account:** he signs in with his email if the old number is lost, changes the number in Account and confirms it. His links stay. **No center's record changes by itself.**
- Then he is asked once: **"Send it to your centers?"**, with the centers he is linked to. No changes nothing, and no center is told.
- Yes: each of those centers sees **"This student has a new number"** on his page, with **Use it** and **Ignore**, and its Owners and Managers get a notice. Use it changes that center's copy, keeps the link and does not count toward the 3 changes an hour. Ignore leaves its record as it is. A newer number replaces one that is still waiting.
- A center sees only its own line, and never which other centers got it. Audited with ids only (`student.phone.share`).
- Only for a confirmed number, so it is not shown while verification is off.

## Phones, typed any way
`lib/phone.ts` stays the **only** normalizer. All of these must give the same number everywhere a phone is typed or searched: sign-up, sign-in, Account, students, teachers, parents, desk search, Excel:

`01004266880` · `0100 426 6880` · `0100-426-6880` · `(0100) 4266880` · `+201004266880` · `+20 100 426 6880` · `201004266880` · `00201004266880` · `+20 01004266880` · `1004266880` · `٠١٠٠٤٢٦٦٨٨٠` · with spaces at either end or hidden direction marks from a paste

A wrong or incomplete number says what is wrong ("An Egyptian mobile has 11 digits and starts with 010, 011, 012 or 015"). Excel often drops the first zero: accept it. The desk's own search (AA14: from 4 digits, own branch only) does not change, but it accepts the same shapes.

## Say it clearly to people (EN and AR)
On the Privacy page, and as one line under the phone field at sign-up and in Account:

> When you confirm your number, KayEdu shows you the centers that registered a student with it. You choose which records are yours. Centers cannot see each other's records.

*(BUG8, 28 Dec 2026: private teachers ask too, so the sentence is now "KayEdu shows you the centers **and private teachers** that registered a student with it. You choose which records are yours. **They** cannot see each other's records.")*

A person who picks **Parent** at sign-up does not see this line. GO3B gives her one of her own.

## OLD -> NEW assertions allowed
1. "A sign-up's phone links it at once" -> "it is asked for each center, and only That's me links".
2. "Several matches link nobody", by phone -> "each match is its own question".
3. UI2-LINK, by phone, for a person at two centers: "nothing links" -> "each center's record is offered only to the number written on it".
4. "A sign-up whose email is on a student's record links, whatever it joined as" -> "not when it joined as Parent".
5. `check:account`: "no linking code reads the sign-up answer" -> "only D-GO3-8 reads it, and only to hide the student question or skip a student's record".

**Every attack case stays and must still fail.** Nothing else changes. Propose anything more in the log.

## TESTS: new gate `check:phone-match`, fixtures registered
- Sara is added at A, B and C with the same phone before she has an account. She signs up, confirms, presses That's me at A and B and Not me at C. She sees A and B only. Every payment, session and settlement is unchanged.
- Added at D after she has an account: the question appears.
- UI2's attack and its variant: B adds Sara by email or phone, writes its own number on its record, and signs up with it. It is offered **B's record only, never A's**. The same when B registered her first.
- A stranger signs up with her number and does not confirm it: no question, no name.
- Two siblings with one phone, at one branch and at two centers: the first takes only their own. The second is refused that number, signs up with another, the branch writes it on his record, and he gets the question. The first child's records never move.
- A Parent sign-up whose number, or email, is on her child's student record: no "That's me", and she does not become the child. Her child still links by parent phone. After "I also study at a center" she is asked, and her children stay linked.
- Undo within 7 days, and refused after. The number changed and put back asks again; the third time in 30 days does not.
- A wrong number corrected, in every state of D-GO3-5. The old account loses the record, the center loses nothing.
- The fourth phone change in an hour is refused with the minutes left. Two at the same moment count as two.
- Two accounts press That's me on one record at the same moment: one gets it.
- Adding a student whose number another center uses gives exactly the same answer, on the screen and in the response, as a new number.
- A student changes and confirms his number: his links stay and no center's record changes. With No, no center learns it. With Yes, A presses Use it and B presses Ignore: A has the new number, B the old one, and both links stay.
- A number released by KayEdu (GO2) gets no question on a record where it was written before the release, and gets it after the center writes it again.
- Every phone shape above, and ten wrong ones.

**MIGRATION:** `go3_phone_answers`, additive, RLS on.
**GATES (local):** `check:phone-match`, `check:security`, `check:people`, `check:parent`, `check:account`, `check:isolation`, `check:workspaces`, `check:phone-verification`.
**DOCS:** besides the usual, `CLAUDE.md` rule 4; backlog entry 24 (what a merge tool is still needed for).
**COMMIT:** `feat(people): students confirm their centers by phone`

---

# GO3B: a parent link made by a branch opens only that branch

- **MODEL:** Opus · **EFFORT:** xhigh · **ID:** GO3B

## READ FIRST
`CLAUDE.md` rules 1, 4 and 6, `docs/00` §5.1 "Parent role & portal" and D-AA9-5 to D-AA9-10, D-AA12-10, D-AA12-11, D-AA14-22, `docs/01` FamilyLink, FamilyInvitation and ParentLink, `docs/02` §3 "Parent accounts", the GO1, GO2 and GO3 logs, `lib/db/parents.ts`, `lib/db/family-auto-link.ts`, `getParentChildren` and `requireParentUser` in `lib/auth/tenant.ts`, every page under `(parent)`, Account -> Family, and the student page's **Parent access** card.

## START
Check that GO3 is committed. If it is not, stop and say so.

## GOAL
A parent link joins two people and names no center, so by the docs it opens the child's records **everywhere**. A branch must be able to open only **its own** records. Only the student can open all of them.

## PROVE IT FIRST
Sara has an account and records at centers A and B.
1. **By code.** B's manager makes a parent code for Sara and uses it with his own account. Can he read her schedule, attendance, payments or exams at A?
2. **By phone.** B types its manager's own number as Sara's parent phone. His account has that number, confirmed. The same question.
3. **By That's me.** B did 1 or 2 while its record of Sara was still separate. She then presses That's me at B. The same question.
4. **Removing.** B removes a parent whom A linked, or whom Sara invited. Does the parent lose A too?
5. **Hints.** Does B's Parent access card show a parent linked by A, or the words "another branch's code"? Do three parents linked by B make A's code refused?

## DECISIONS (approved by the founder; they re-decide D-AA9-5, D-AA9-7 and the F3 rules on reading, removing and slots)

**D-GO3B-1 What a link opens.** A teacher's private workspace counts as a branch here.

| How the parent was linked | What it opens |
|---|---|
| The student's own invitation | Every place where the child has a record, now and later |
| A code printed by a branch | That branch only |
| Parent phone | Only the branches whose **own record** of the child holds the phone that made the link (`parentPhone` or `parentAltPhone`) |
| She answered "My child" (D-GO3B-10) | Only the branch whose record she answered for |
| Unknown | Nothing |

- Several ways for one parent and child add up. The access belongs to the branch's record, so when GO3 moves or separates a record, its parents' access goes with that record and still opens only that branch.
- Keep the phone that made the link with the link. A parent who later changes the number on her own account loses nothing.

**D-GO3B-2 Links that already exist.**
- `CENTER_CODE`: the branch in the accepted invitation's `issuingCenterId`.
- `PARENT_PHONE`: the branches whose own record holds the parent account's phone today.
- `LEGACY_VERIFIED`: the branch of the old VERIFIED `ParentLink` row for the same parent and child. Read that table in the migration's SQL only.
- `STUDENT_INVITE`: unchanged.
- **If the answer cannot be found, the link opens nothing.** Do not delete the link. Log how many links of each kind were changed or closed on staging and on dev, with counts only.
- The code on `main` keeps making links on dev until this is merged. A link without the new data must still get the answer above, from its source. Say in the log how you made sure.

**D-GO3B-3 Another branch opens too.**
- A second branch saves the same parent phone, or its code is accepted: that branch opens as well, and nothing else.
- A code for a parent who is already linked is accepted when it opens something new. "Already linked" stays only when it opens nothing new.
- The student's own invitation, accepted by a parent whom a branch linked, opens everything.
- The message and the notices name only the branch that opened.

**D-GO3B-4 Every place a parent looks.** One rule, in one function (`activeChildLinks`), used by all of these: the child selector, schedule, calendar, classes, attendance, payments, purchases, exams and homework with their results, performance, notifications (stored, and computed on read), the hub, Account -> Family, and guardian consent (GO1: a parent confirms only for a branch she can see).
- A direct address, a changed id or a Server Action call for a closed branch answers exactly like one that does not exist.
- Totals and "last 10 sessions" count only what she can see.
- The child's name comes from a record she can see.

**D-GO3B-5 The parent understands, and nothing is revealed.**
- Under the child selector and in Account -> Family, one quiet line: **"Missing a center? Ask it for a parent code, or ask your child to invite you."**
- **Every parent sees it, always**, also a parent who sees everything. If it showed only when something is hidden, it would tell her that something is hidden.
- A child whose centers she cannot see looks the same as a child who has not joined a center yet. No count, no name, no lock icon, no slower answer.

**D-GO3B-6 Ending it.**
- **A branch removes a parent:** only that branch closes for her, however she was linked. Only a new code from that same branch opens it again, not a phone and not the student's invitation.
- **A branch takes a parent phone off its record:** what that number opened at that branch closes at once. Putting it back opens it again, unless the branch had removed the parent.
- The parent's own Unlink, and a KayEdu admin's, still end everything. A student still cannot remove a parent.

**D-GO3B-7 A branch learns nothing about others.** Its Parent access card shows only the parents who can see its own records, and never mentions another branch. The limit of 3 counts only the parents (and waiting codes) that open this branch, and the student's own invitations. So no refusal ever depends on another center.

**D-GO3B-8 One person, both parent and student.**
- An account that signed up as **Parent** and later became a student too (D-GO3-8) keeps every way of linking a child.
- An account that signed up as a **student** and is also a parent can use a **code printed by a branch**, which opens only that branch. Still refused for it: the parent phone, another student's invitation, its own code, and any code while the account is marked under 15 (GO1). The refusal says: "Ask your child's center for a parent code."

**D-GO3B-9 Trail.** Opening and closing a branch for a parent is audited with ids only, and added to `lib/audit-retention.ts` as security rows. A branch's own audit page shows only its own.

**D-GO3B-10 "Is this your child?"** Centers often write the mother's number as the **student's** phone. She must be able to say so.
- A Parent account (as in D-GO3-8) with a confirmed number is asked about every branch's own student record that holds this number and has no login: the branch's name, the student's name, **My child** and **Not mine**. Nothing opens before she answers.
- **My child** makes a parent link that opens that branch only. She sees the child in the parent portal. The record does not move, she does not become the student, and the child can still get their own account later. She can say My child for several children.
- **Not mine** links nothing. It works like Not me (D-GO3-4): "Are you sure?", 7 days to undo, the same limit on asking again, and the center is not told.
- An account that is a parent **and** turned on "I also study at a center" gets three answers: **That's me**, **My child**, **Not me**.
- She is not asked when she already sees that record, when that branch removed her as a parent, or when the record belongs to a login.
- **When the branch changes the student's number later**, staff get the two choices of D-GO3-5. **Same student, new number** keeps the mother linked, and the child who owns the new number gets "That's me". **Wrong person** closes this branch for her.
- The limits stay: 3 parents (D-GO3B-7) and 10 children. With phone verification off, it follows `PARENT_PHONE_AUTOLINK`.
- One line under the phone field for a Parent, and on the Privacy page: "When you confirm your number, KayEdu asks you about students registered with it. You say which ones are your children."

## OLD -> NEW assertions allowed (`check:parent`, `check:security`, `check:isolation`)
1. "An active link opens every active record of the child" -> "only what D-GO3B-1 says; the student's own invitation still opens all".
2. "A branch that removes a parent ends the link" -> "it closes only its own branch".
3. "Changing a parent phone ends no access" -> "taking the number off a branch's record closes what it opened at that branch".
4. "An already linked parent is refused" -> "only when the code opens nothing new".
5. "A student account is always refused" -> "refused, except as D-GO3B-8 says".
6. "At most 3 parents for each student" -> "at most 3 that open a branch, counted as D-GO3B-7 says".
7. "A student's own phone never makes a parent link" -> "only after the parent answers My child, and only for that branch".

Nothing else changes. The 10 children for each parent, the code's own rules, and "never more than the child sees" stay. Propose anything more in the log.

## TESTS, in `check:parent` and `check:isolation`
- The five cases of PROVE IT FIRST, by page and by direct call, for every item in D-GO3B-4.
- Each row of the table in D-GO3B-1, alone and added together. A third center added later opens for the student's invitation only.
- Each kind of existing link in D-GO3B-2, with an unknown source, and a link made by the old code after the migration.
- Two branches of one center: a code from one does not open the other.
- Removed by B: A stays open. B's phone and the student's new invitation do not reopen B. B's new code does.
- The parent changes her own number: nothing closes. The branch corrects a wrong parent number: the wrong person loses that branch, and the right one gets it.
- That's me and Wrong person (GO3): the access goes with the record.
- A child with a hidden center and a child with no center give the same page and the same response.
- "Is this your child?": two children on her number at one branch and at two centers, My child for one and Not mine for the other. Only the first opens, and only at its branch. Then the child gets a new number, signs up and presses That's me: both the child and the mother see that branch. Wrong person closes it for her.
- Both directions of D-GO3B-8, and an account marked under 15 refused.
- A premium teacher types any parent phone: it opens the workspace only.
- A released number (GO2) on an old parent or student field: no parent link and no "Is this your child?" until that center writes it again.

**MIGRATION:** `go3b_parent_branches`, additive, RLS on.
**GATES (local):** `check:parent`, `check:security`, `check:isolation`, `check:people`, `check:account`, `check:workspaces`, `check:notifications`, `check:phone-match`.
**DOCS:** besides the usual, `CLAUDE.md` rules 1 and 4; `docs/12` item 5 (the premium teacher's case); `docs/13`; the Privacy page's words on what a parent sees.
**COMMIT:** `fix(parent): a branch's parent link opens only that branch`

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
- Run after GO4 **and the team's bugs batch** are committed. If `docs/batch-GO-log.md` says nothing about a bugs batch, stop and say so, unless the founder wrote in this chat that there is none. **Nobody changes code while it runs.** It takes hours. Leave the PC on.

## READ FIRST
`docs/staging.md`, AA-FINAL in `docs/batch-AA-log.md` (how it ran, and how it handled staging's connection drops), `docs/batch-GO-log.md`, the bugs batch's file and log, `docs/UI2-log.md`, `docs/batch-UI-log.md`.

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
