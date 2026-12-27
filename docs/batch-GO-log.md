# Batch GO — the last steps before release

- Date: started 25 Dec 2026
- Branch: dev

The prompts and their rules are in `docs/GO-batch.md`. Every prompt appends its own section at the end of this log using the template below, and updates its row in "Summary". Decisions are recorded as D-GO<n>-<k>, here and in `docs/00-master-product-spec.md` §5.1.

## GO-FINAL — The one full check (25 to 27 Dec 2026)

**Result: green.** All 41 checks pass on staging. Of the 544 browser tests, 526 passed, 18 are skipped on purpose, none failed and none was left out. One app bug was found and fixed.

- **Is it ready for a demo? Yes**, once `dev` is on `main`. The Vercel site still runs the version from before this batch, without the legal pages, "Is this you?", the corrected parent links or the data export. GO3 and GO3B go to `main` together. All migrations are already on the dev database that Vercel uses.
- **Is it ready for a real center? No.** The code is ready. What is missing is work outside the code, and none of it can be skipped. It is the list in `docs/16-go-live.md`:
  - **On paper:** the signed pilot contract (step 0). The lawyer's answers and the company's five facts (step 12): Terms and Privacy are still drafts, and two of the questions decide whether a real center may start at all.
  - **The real site:** a domain, paid plans, a new empty database, email sending, the demo switches removed (steps 1 to 8).
  - **The keys:** WhatsApp codes, the robot check, error reports (steps 9 to 11). They were tested with test settings, never with the real services.
  - **Proof:** a backup that was really restored. **Nobody has done this yet** (step 15). Then the smoke test on the real site (step 16).
  - The team's bugs batch also comes after this check. After it, run again the checks and tests it touches.

### Numbers

| What | Passed | Failed | Skipped | Not run |
|---|---|---|---|---|
| `tsc`, `eslint`, `prisma validate`, `npm run build` | all | 0 | 0 | 0 |
| Migrations on staging, `check:rls` | 106 of 106, pass | 0 | 0 | 0 |
| `seed:verify`, right after the reseed | 408 | 0 | 0 | 0 |
| `check:all` on staging | 41 of 41 checks (6,101 lines) | 0 | 0 | 0 |
| e2e, read-only tests | 378 | 0 | 2 | 0 |
| e2e, tests that write | 148 | 0 | 16 | 0 |

These are the **last** results of each test. Two things to know about how they were reached:

- **`check:all` was 40 of 41 at first.** `check:workspaces` failed 3 of its 550 lines because it was running at midnight, and the date changed under it. Run again alone: 550 of 550.
- **The clean e2e run was not one sitting.** It was paused twice and ran over two connections, so it is made of parts, each on the same app build. 20 tests failed at least once in it and passed when run again: 18 because of the office connection (the 4-minute limit of a test, or a lost connection), and the daily loop in both languages because of the test itself (below).
- One stretch on the office Wi-Fi (26 Dec, 07:48 to 09:06) is not counted at all: the connection was too bad to say anything about the app. All of it was run again on a cable.

**Skipped, and why (18):** 2 are a phone-width test that does not apply at desktop width. 16 are journeys that run in English at desktop width only, because most of them create accounts and sign-ups are limited to 10 an hour. All 16 passed there.

### Bugs found and fixed: 1

- **Copy to next term gave the wrong reason.** When a class was only outside the opening hours, the window said that it "double-books a room or a teacher". Now it says that the class "clashes with another booking or falls outside the opening hours", in both languages (`Classes.copy.waiting`). Only the sentence was wrong; the copy itself was right.

### Tests changed, old → new

No test was loosened to make it pass. **Two protect permissions or privacy, and the founder approved both on 25 Dec 2026:**

1. **`check:assessments`.** OLD: no parent file declares a Server Action. NEW: only `consent-actions.ts` does (GO1, D-GO1-9), and it names no assessment and no attempt.
2. **`seed:verify`.** OLD: every menu item needs its page's permission. NEW: the same, except `/teacher/approvals`, as already approved for `check:permissions` (D-UI2-4).

The rest are not protected. The app had changed on purpose and the test had not:

| Test | Old | New |
|---|---|---|
| `check:rooms` | Every decision takes `options.confirmConflicts` | Every decision takes `conflictsAgreed(conflicts, options)`, and a new line: no tick and nothing confirmed before is never an agreement |
| `check:class-periods` | Each type spells out `confirmConflicts: boolean` | Both types extend `ConflictAgreement` |
| `owner.spec` | Ten settings pages; the old copy-hours button | Eleven, with Data export; the button by its new name; a branch is chosen first |
| `data-export.spec` | Starts on whichever branch was open | Chooses the branch first; the manager test also checks that a normal settings link is there |
| `teacher.spec` | The room hint after a term is chosen | First the hint for "no time yet", then the same as before |
| `manager.spec`, Copy to next term | Copies at once | 05:00 is outside the hours: the message, a button that cannot be pressed, the tick, then the copy |
| `legal.spec` | Finds the consent state anywhere on the page | Reads it from its badge |
| `reception.spec` | Presses Delete under a message; ticks a clash once | Moves the mouse off the message first; ticks whenever the window asks, for up to 60 s |
| `e2e/support/ui.ts` | Clicks a list or calendar row as soon as it appears; saves within about 35 s | Waits until the row has stopped moving for a quarter of a second; saves within 90 s |

**About the last line.** The daily loop failed twice because the click landed while the list was still moving. The recordings of the failed runs show it, but it could not be made to happen on purpose in 58 tries. After the change the daily loop passed 8 times out of 8, and all 12 files that use this step were run again: 253 passed, 0 failed.

### Needs approval

**Nothing.** The two protected changes above are already approved.

### For later (not bugs that people see today)

- **Adding a branch with "copy setup" saves about 88 permissions one by one**, in one transaction. On the slow office connection it ran out of time and was undone cleanly. Near the database it is fast. Written as entry 88 of `docs/05-phase-2-backlog.md`.
- **The student's pages ask the database 100 to 160 questions each.** On Vercel, beside the database, this is probably not felt. It should be measured there, not from Cairo.

### How it was run

- **Wipe and reseed of staging:** once, as allowed. The founder ran the wipe. **Dev was not wiped, seeded or tested.**
- **e2e:** against a production build, one file at a time, with a connection check before each; 4 workers for reading (2 for `student.spec`), 1 for writing.
- **Afterwards:** `e2e:clean-users` and `e2e:clean-assessments` found nothing left. All servers are stopped. After the last change: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:messages`, `check:public` and `check:gate-fixtures` pass.
- Migration: none. Decisions about the product: none.
- Docs changed: this log, `docs/03`, `docs/05` (entry 88), `docs/16` (step 0b), `docs/staging.md`.

## Summary

| Prompt | Goal | What changed (one line) | Migration | Assertions changed | Status |
|---|---|---|---|---|---|
| GO1 | Leftovers, Terms and Privacy, guardian consent | Two public legal pages (**drafts**), an agreement box and an under-15 question at sign-up, a guardian's consent per branch, package updates | `20261226000000_go1_terms_consent` | `check:admin` (approved), `check:parent` (listed in the prompt) | done |
| GO2 | Phone sign-in, password reset, WhatsApp codes, Turnstile | A code proves a phone; sign in with it; "Forgot password?"; a number belongs to whoever proves it; a robot check. **All off until its keys are set** | `20261226120000_go2_phone_verification` | `check:security` UI2-LINK and SYS-STORAGE, `check:admin` (all approved) | done |
| GO3 | One account, many centers | "Is this you?" for each center that wrote her phone on a record; only That's me opens it; a changed or new number; a parent never becomes her child | `20261227120000_go3_phone_answers` | `check:security`, `check:people`, `check:account`, `check:phone-verification` (only the five changes the prompt allows) | done; **not to `main` without GO3B** |
| GO3B | A branch's parent link opens only that branch | A parent sees what the link was made for: one branch, or everything when the student invited them; a branch closes only itself; "Is this your child?"; "Missing a center?" | `20261228120000_go3b_parent_branches` | `check:parent`, `check:security` (only changes the prompt allows) | done; `check:catalog` approved afterwards |
| GO4 | Ready to run | Error reports without personal data (off until the key is set); page headers that block; the owner's Excel export; lighter pages; a backup guide and a go-live list | none | `check:security` SEC-28, `check:design`, `check:public`, `check:account` (all because the code moved or got stricter) | done; **a restore was not run**, as the prompt says |
| GO-FINAL | The one full check, on staging | Every check and every browser test; one wrong sentence fixed in Copy to next term | none | `check:assessments`, `seed:verify` (both approved); `check:rooms`, `check:class-periods` and seven e2e files (old tests) | done, **green** (report above) |

## Decisions register

- **D-GO1-1…12**: `docs/00-master-product-spec.md` §5.1 "GO1", and the GO1 section below.
- **D-GO2-1…12**: `docs/00-master-product-spec.md` §5.1 "GO2", and the GO2 section below.
- **D-GO3-1…20**: `docs/00-master-product-spec.md` §5.1 "GO3", and the GO3 section below. 1 to 9 are the founder's, 10 to 20 the agent's.
- **D-GO3B-1…19**: `docs/00-master-product-spec.md` §5.1 "GO3B", and the GO3B section below. 1 to 10 are the founder's, 11 to 19 the agent's.
- **D-GO4-1…10**: `docs/00-master-product-spec.md` §5.1 "GO4", and the GO4 section below. The scope of the export (3, 4, 6) is the founder's, the rest the agent's.

## Needs your approval

**Nothing is waiting.** The request found at GO3B was approved by the founder on 25 Dec 2026, applied, and passes:

- **`check:catalog`, AA13, "no name is resolved by the account's remembered User.locale"**. **Approved.** Before: 1 failed, 185 passed. After, on a throwaway local database: 186 passed, 0 failed.
  - **The founder's condition:** the exception is only for copying the language to a new person's record. Checked in the code: the file reads it once and passes it to the new person, nothing else. A comment beside the entry says so.
  - **Why:** the test lists the files that may read the language a person chose. GO3 added one: when staff choose **Wrong person**, the record gets a new person, and the person's language is copied to it. GO3 did not run this gate, so nobody saw it.
  - **OLD:** `MAY_READ_REMEMBERED_LOCALE`, a list of 3 files.
  - **NEW:** the same list plus `"lib/db/student-phone.ts"`.
  - **Why it is safe:** the file only copies the language to the new person. `lib/db/approvals.ts`, already on the list, does the same. It shows no name with it.
  - It was not edited during GO3B, because it was not in that prompt's list of allowed changes. No app code changed.

**The three below, from GO1 and GO2, were approved by the founder on 25 Dec 2026, applied as written, and pass.** GO3 needed nothing outside the five changes its prompt allows. No other assertion was changed. Your two conditions are now assertions of their own, in `check:security`:
- **The Terms (1):** `lib/db/terms-acceptance.ts` makes one write, of `termsVersion` and `termsAcceptedAt` alone. Its only caller is the accept-terms action, with the signed-in person's own id. On a real row, nothing else changes except `updatedAt`, the row's own "last changed" time.
- **The password reset (2):** a new line, GO2-RESET. Only the reset action names `lib/supabase/reset-auth.ts`, and the flow calls it once. The real flow is run: a wrong code, 61 days without use, and a KayEdu admin's account each set no password. A right code on an account used today sets one, once.
- **Result on a throwaway local database:** `check:security` 93 passed, 0 failed. `check:admin` 409 passed, 0 failed. `tsc` and `eslint` pass. No app code had to change.
- **The new lines were tested too:** with the 60-day and admin rules removed, and one more column written with the Terms, `check:security` failed on each. The code was put back.

The three requests, as they were written:

1. **`check:security`, UI2-LINK, "only the known modules update a User row"** (GO1). It fails until you approve: 1 failed, 91 passed.
   - **Why:** the test holds a list of the files allowed to change a person's account. GO1 adds one, for a person who agrees to a new version of the Terms. The test did its job.
   - **OLD:** the list of 11 files.
   - **NEW (proposed):** the same list plus `"lib/db/terms-acceptance.ts", // the person's own agreement to the Terms (GO1)`.
   - **Why it is safe:** the file writes only the version and the time, only on the signed-in person's own account, and never a phone or an email. New `check:security` GO1 cases hold it to that.
   - It was not edited, because it protects who can become whom and was not in GO1's list.
   - **Still open after GO2.** GO2 adds no file to this list. In the same edit, the note beside `lib/db/admin-users.ts` ("never User.phone or email") should say "never User.email; User.phone only to empty it (GO2, Release this number)".
2. **`check:security`, SYS-STORAGE, "only the adapter, … import the service-role client"** (GO2). It fails until you approve.
   - **Why:** the test lists the files that may use Supabase's strongest key. A person who resets a password by phone code is not signed in, so only that key can save the new password. GO2 adds one small file for it.
   - **OLD:** `file !== "lib/storage/supabase.ts" && file !== extraAdminImporter && file !== adminAuthWrapper`
   - **NEW (proposed):** the same, plus `&& file !== "lib/supabase/reset-auth.ts"`, and its name in the test's sentence.
   - **Why it is safe:** the file does one thing, setting one login's password. Only `reset-actions.ts` calls it, after the code, the 60-day rule and the limits. `check:phone-verification` fails if a second file imports it.
3. **`check:admin`, "Every Users action starts with requirePlatformAdmin()"** (GO2). It fails until you approve: 1 failed, 408 passed.
   - **Why:** the test counts the actions on the Users page. "Release this number" is one more.
   - **OLD:** `exportedActions.length === 7`
   - **NEW (proposed):** `exportedActions.length === 8`
   - **Why it is safe:** the new action starts with the same admin check as the other seven. The rest of the assertion still tests that for all eight.

## Log template (append one section per prompt)

```
## <ID> — <title>
- Status: done | stopped (why)
- Testing items: <numbers from the list>
- Items: T.. (done / partly / not done, why)
- What changed: <3-8 bullets, in terms a user would see>
- Decisions taken (D-<ID>): <numbered — every choice the prompt left to the agent>
- Migration: <folder name> — applied to staging and dev | none
- Seed: <what was added or changed> | none
- Checks run: <command -> result>. Not run: <list and why>
- Assertions changed: <file: old -> new, and why> | none
- Docs changed: <list>
- Manual checks: <numbered, EN + AR, 375px + 1366px>
- For review: <anything to look at before the final run>
```

---

## GO1 — Leftovers, Terms and Privacy, guardian consent
- Status: done. The one assertion that waited was approved after GO2 (above).
- **The Terms of Use and the Privacy Policy are drafts for a lawyer.** Nobody with legal training has read them, and nothing here says that KayEdu complies with any law. Both pages say "Draft, under legal review".
- Testing items: none.
- Items:
  - A1 sign-up linking: nothing changed in the rule. D-UI2-7 is marked "decided, see GO3".
  - A2 `check:admin`: done, as approved.
  - A3 packages: **partly.** `unzipper` was put back; see "Packages".
  - A4 the out-of-date line in `docs/UI2-log.md`: done.
  - B1 to B6: done.
- What changed:
  - **Terms of Use and Privacy Policy** at `/terms` and `/privacy`, in both languages, with a contents list and a print button. Linked from the public footer (so also from What is KayEdu?), sign-in, sign-up and Account.
  - **Sign-up** has a required box, "I agree to the Terms of Use and the Privacy Policy". It is never ticked for the person. Invited staff see it too.
  - **A student answers "Are you under 15?"**, yes or no. Yes explains that a parent or guardian has to agree. Nothing is blocked.
  - **A student's page has a Guardian consent card:** needed or not, received or not, how, when and by whom. Staff can record a signed paper, remove it, and print the form in Arabic or English.
  - **The Students list has a "Consent missing" filter.**
  - **A linked parent sees "Your consent is needed"** and can agree for their child. It is the only thing a parent can change in the portal.
  - **When a final text is published**, everybody with an account is asked once to agree. A draft interrupts nobody.
- Decisions taken (D-GO1):
  1. The two pages are static and share one layout. They read no data and no session.
  2. The text says what the app does today, including what KayEdu's staff can see without telling the branch or the teacher. What the law decides is written as "under legal review".
  3. The company's facts and the version live in `lib/legal.ts`. All five facts are empty. A check refuses a final text with a missing fact.
  4. The saved version is the server's, and the time is the sign-in service's own, never the browser's. Both belong to the **login**: they move with it when an account is linked or unlinked. No audit row of its own.
  5. A new final version is asked about when a page opens, never in the middle of saving a form. A person can answer only for themselves. Agreeing to a draft does not count for the final text.
  6. The under-15 question is for students only. It keeps yes or no, never a birth date. Older accounts were never asked, and show as "Not known yet".
  7. Consent belongs to **each branch**, not to the account. Staff's answer wins over the student's. Whoever may edit students may record it. KayEdu's staff cannot, in support mode.
  8. The printed form is in the language staff pick, whatever language they work in. It carries the draft mark.
  9. A parent can agree in the portal but not take it back there: they ask the branch. No notice is sent either way.
  10. A teacher's private workspace has no consent record yet (`docs/05` entry 84). The policy says the teacher asks on their own.
  11. `unzipper` stays at the version `exceljs` asks for, because the forced one breaks the production build.
  12. The long legal texts are not sent to the browser with every page.
- Packages:
  - **Updated:** `semver` 7.8.6 and 6.3.2; `uuid` 11.1.1, forced under `exceljs` only; `cross-spawn` 7.1.2; `shadcn`, `typescript-eslint`, `undici`, `systeminformation`, `fast-uri`, `postcss-selector-parser`, `minimatch` and the rest npm fixes without a major upgrade. Next, React and Prisma did not move. No new runtime dependency.
  - **Put back:** `unzipper` 0.12.5. It asks for an Amazon storage package that KayEdu does not have, so `npm run build` fails on the Excel import. The import itself worked with it.
  - **What `npm audit` still lists:** 5 high, 0 critical, 0 moderate. `prisma`, `@prisma/config` and `effect` are the command line and need Prisma 8, which the prompt rules out. `unzipper`, and `exceljs` because of it: the warning is about a way of reading files that KayEdu doesn't use, and an upload is still checked against 40 MB before it is opened.
- Migration: `20261226000000_go1_terms_consent`, applied to staging and dev. One new type and seven empty columns; no row was changed. A read-only comparison of both databases with the schema shows no difference afterwards.
- Seed: none. The new columns may be empty, so no reseed is needed. Seeded students show "Not known yet".
- Checks run: `tsc`, `eslint`, `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:audit-retention`: all pass. On a throwaway local database: `check:people` 254, `check:parent` 144, `check:admin` 409, `check:permissions` 149, `check:public` 125 and `check:account` 147 passed, none failed. `check:security`: 91 passed, **1 failed**, waiting for your approval (above).
- Not run: `check:all` and e2e (GO-FINAL runs them). Nothing was opened in a browser.
- Tests written:
  - Run: `scripts/lib/go1-cases.ts`, used by `check:account`, `check:people`, `check:parent`, `check:public` and `check:security`; the Excel template round trip in `scripts/lib/aa9-cases.ts`.
  - **Written, not run:** `e2e/legal.spec.ts` (new); `e2e/support/signup.ts` and `e2e/owner.spec.ts` (tick the box, answer the question).
- Assertions changed:
  1. `check:admin`, 4 user-list assertions (approved): part of an email without `@` -> with its `@`. `watchc` stayed: `docs/UI2-log.md` called it the middle of a word, but it is the start of the test's surname "Watchcase". The four pass. New: the middle of a word finds nobody.
  2. `check:parent` (listed in the prompt): "no Server Action under the parent portal" -> "only this one: `confirmChildConsentAction`".
  3. `check:design`: the four new pages joined the list of pages that carry their own heading, as `/kayedu`, the sign-in pages and the print sheets do.
  4. `check:account` and `check:security` U1: the test sign-ups now tick the box and answer the question. No assertion changed.
- Docs changed: `docs/00` (§2.1, OD-2, §3, §4.5, §5.1), `01`, `02`, `03`, `04` §20, `05` entry 84, `06`, `12`, **`13` (new, for the lawyer)**, `UI2-log.md`, `deploy-vercel.md`, `CLAUDE.md`. No environment variable was added.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. Signed out, open Explore and press **Terms of Use**, then **Privacy Policy**, in the footer. Expected: the draft notice, "To be completed" for the company, and a contents list that jumps to each part. Press **Print**: only the text is on paper.
  2. Open sign-up and pick each role. Expected: only Student is asked "Are you under 15?". Submit without the box: a message under it, and what you typed stays.
  3. Pick Student, answer the question, then switch language. Expected: the role and the answer stay; the box and the password do not.
  4. Sign up as a student under 15. Open Account. Expected: Terms and privacy shows the version and today's date.
  5. As a manager, open a student and find **Guardian consent**. Press "Consent is needed". Expected: Missing, and the student appears under Students, Filters, Consent missing.
  6. Print the form in Arabic, then in English. Expected: each in its own language and direction, on one page, with the draft mark and room to sign.
  7. As a parent linked to that student, open the portal. Expected: "Your consent is needed". Agree. The branch then shows Received, with the parent's name and the date.
  8. As a manager, remove the consent. Expected: Missing again, and the parent is asked again.
  9. As KayEdu's admin in support mode, open the same student. Expected: the card can be read but not changed.
  10. Import a filled Excel template of students. Expected: as before.
- For review:
  1. **The company's five facts are empty** (`lib/legal.ts`). We need them from you.
  2. **What is KayEdu?** has a question about who sees the data, and its answer does not mention that KayEdu's staff can open a branch. The policy does. You may want them to say the same.
  3. **A parent's identity is not proven**, so a child could get someone else to agree. It is question 5 in `docs/13-legal-review.md`.
  4. **`unzipper`:** one line in `next.config.ts` might let the forced version build. It would change how the Excel import is packed on Vercel, so I did not do it without a test there.

---

## GO2 — Phone sign-in, password reset, WhatsApp codes, bot protection
- Status: done. The three assertions that waited, one from GO1 and two from GO2, are approved and pass (above).
- **Nothing changes for people until the keys are set.** With no key and no test mode, sign-in, sign-up and Account work as before, and no screen mentions phone codes. One new line on sign-in says who can help with a forgotten password.
- Testing items: none.
- Items: section 1 (sign-in by phone, reset): done. Section 2 (codes, test mode, ownership, release, daily count, `docs/14`): done. Section 3 (Turnstile): done.
- **Prove it first:** on the old code, the real owner of a number was refused at sign-up and in Account when someone else had only typed it. Both cases failed there, are fixed, and are in the new gate.
- What changed (with verification on):
  - **After sign-up, "Confirm your phone".** A 6-digit code comes by WhatsApp. It can be skipped and done later in Account, which says Confirmed or Not confirmed.
  - **Sign in with a confirmed phone or an email.** A wrong phone, email or password all get the same words.
  - **"Forgot password?"** sends a link to the email, or a code to the confirmed phone. It never says whether an account exists. The other devices are signed out and the person is told.
  - **After 60 days without use, the code alone is not enough:** a link goes to the account's email too. The same always holds for KayEdu's admins.
  - **A number belongs to whoever proves it.** A typed number no longer blocks its real owner. When she confirms it, it moves to her, and the other account loses only its phone.
  - **"Release this number"** on `/admin/users/[id]`, with a reason, for a number that now belongs to someone else.
  - **Only a confirmed phone links** a student, a teacher, a parent's child or a private-class invitation.
  - **`/admin/platform`** shows how many WhatsApp codes were sent today and in 30 days. **`/admin/limits`** has the new limits, with 500 codes a day in total.
  - **Turnstile** on sign-in, sign-up and reset, once its two keys are set.
- Decisions taken (D-GO2; the full text is in `docs/00` §5.1, where each one says what the prompt gave and what was mine):
  1. One switch decides who sends a code. A refused setting stops the server and also counts as off.
  2. The code's limits: 6 an hour and 12 a day for a phone, 4 and 8 for an account, 30 an hour for a network, 500 a day in total.
  3. Test mode as you approved it.
  4. A phone and an email have separate sign-in counts. One shared count would tell a stranger which phone belongs to which email.
  5. The reset does its work after the answer, so the time it takes says nothing.
  6. The 60-day rule counts days in UTC and saves one date per account.
  7. Changing the phone in Account gives the old number up at once.
  8. The database itself dates when a branch wrote a number, so no screen can forget it.
  9. An account that is still nobody becomes the branch's person when it confirms the phone. Any other account stays itself.
  10. The confirmed phone, the last day used and the sign-out rules move with a login when staff link or unlink it.
  11. A wrong Turnstile key of ours counts as "Cloudflare is down", so a typing mistake cannot lock everybody out of sign-in.
  12. The daily count holds two numbers: sent and not sent.
- Migration: `20261226120000_go2_phone_verification`, applied to staging and then dev. It adds columns, three small tables with row security, and three triggers. No row was changed. A read-only comparison of both databases with the schema shows no difference afterwards.
- Seed: `prisma/seed.ts` now marks the phone of a demo account with a login as confirmed. **Not run.** Nothing breaks without a reseed. Until the next one, a demo account's phone shows Not confirmed in test mode, and cannot be invited to a private class.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design` 430, `check:rtl` 7, `check:audit-retention`, `check:gate-fixtures`: all pass. On a throwaway local database: `check:phone-verification` 133, `check:people` 254, `check:parent` 144, `check:account` 147, `check:public` 125, `check:notifications` 310, `check:workspaces` 550: none failed. `check:rls` passes locally, on staging and on dev.
  - `check:security`: 90 passed, **2 failed**. `check:admin`: 408 passed, **1 failed**. These are the three lines above. **After your approval: 93 and 409 passed, none failed.**
  - The new gate was tested too: four rules were broken on purpose, one at a time, and it failed each time.
- Not run: `check:all` and e2e (GO-FINAL runs them). Nothing was opened in a browser. **No real WhatsApp message was sent and Cloudflare was not called:** both were tested with stand-ins.
- Tests written:
  - Run: `scripts/phone-verification-check.ts`, new, in CI after `check:people`.
  - **Written, not run:** `e2e/phone.spec.ts` (new, four tests; three need test mode). `e2e/support/signup.ts`, `support/fixtures.ts`, `claim`, `owner`, `admin` and `workspaces` specs: they now work with phone codes on or off.
- Assertions changed: the three approved ones (above), and no other about security. `check:design` has the three new pages in its list of pages that carry their own heading, and one more form that keeps a draft. The list of notice kinds has two more. **All gates now ignore the phone-code, WhatsApp and Turnstile settings of the computer they run on** (`scripts/lib/gate-db.ts`), so a gate can never send a real message.
- Docs changed: `docs/00` (§2.1, §2.2, §4, §5.1), `01`, `02` (§2, §3, §13, §16, §17), `03`, `04` §21, `05` (entry 85 and two notes), `06`, `07` (SEC-27, SEC-66), `12`, `13`, **`14` (new, for Kamal)**, `deploy-vercel.md`, `staging.md`, `CLAUDE.md`, both env example files. The Privacy Policy draft now names WhatsApp and Cloudflare.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide). Your `.env` has test mode on, so they work on your computer today:
  1. Sign up with a new number. Expected: "Confirm your phone". Press **Send code**: an amber box says that no message was sent, and shows the message. Press **Use this code**, then **Confirm**.
  2. Sign up again with another number and press **Skip for now**. Expected: you go on, and Account says Not confirmed, with a link to confirm.
  3. Sign out, and sign in with the confirmed number. Then try the number from step 2. Expected: "Wrong phone, email or password."
  4. Type a wrong code five times, then the right one. Expected: refused. A new code works.
  5. Press **Forgot password?** and type the confirmed number. Expected: a code box and two password fields. Save, then sign in with the new password. Your other browser is signed out.
  6. Type a number that no account has. Expected: the same sentence and the same next step.
  7. Sign up as a second person with the number from step 2, and confirm it. Expected: she gets it. The first account finds a notice, and its phone is empty.
  8. As KayEdu's admin, open that second person and press **Release this number**. Expected: a reason is required, the phone goes, and the person is told.
  9. In Arabic, check that the number, the code and the message read correctly, and that the code field goes left to right.
  10. Remove `PHONE_CODE_ON_SCREEN` from `.env` and restart. Expected: sign-in asks for an email, and nothing mentions a code.
- For review:
  1. **Test mode is on in your `.env` and `.env.staging`.** On Vercel, set it only while the demo switch is on. Without that switch, or beside a WhatsApp key, the server refuses to start.
  2. **A phone confirmed in test mode was not really proved.** Clear those confirmations before the WhatsApp keys go in (`docs/14` §7).
  3. **Deploy `main` soon after merging.** The old version on Vercel shares the dev database and does not know the two new notices. If you test a reset, a release or a moved number from your computer, the bell of that account can fail on the old version until the new one is there.
  4. **The Arabic template text is ours.** Meta publishes only the English one. Kamal compares it when he creates the template.
  5. **Someone can still annoy:** they can ask for up to 6 codes an hour to one phone, or use up the day's 500. The limits are on `/admin/limits`, and the most it can cost is about $1.80 a day.
  6. **A reset link by email works only in the browser that asked for it,** until you change one line in Supabase's email template (`docs/deploy-vercel.md` §3).
  7. The Privacy Policy draft changed without a new version number, because nobody has been asked to agree to a final one.
- **For GO4's go-live list (`docs/16`):** set the WhatsApp keys (`docs/14`, Kamal); delete `PHONE_CODE_ON_SCREEN` everywhere, clear the confirmations made with it, and remove test mode from the code (`docs/14` §7); set the two phone-link switches; set the Turnstile keys; change the reset email's link; reset a password by email once, on the real domain.

## GO3 — One account, many centers, joined by the student's own phone
- Status: done. **It must not go to `main` before GO3B** (your rule at the top of `docs/GO-batch.md`).
- Testing items: none.
- Items: D-GO3-1 to D-GO3-9: done, except one part of D-GO3-6. A teacher with a history whose account is already somebody cannot be moved yet (below, "What is missing for teachers").
- **Prove it first,** on the old code, on a local database:
  1. A mother signs up as Parent with the phone on her child's record: **her login became the child.** By email: the same. Both are fixed.
  2. A second child signs up with the number his sister has: refused, as expected. The refusal now says what to do.
- What changed:
  - **Centers add students as always.** A number that another center uses is accepted, and the screen and the answer are the ones for a new number. It is the same in Excel and at the desk. Attaching a person by email no longer fills in their phone.
  - **"Is this you?"** A person who proves a number sees every center that wrote it on a record: the center, the name on the record, **That's me** and **Not me**. Only That's me opens the record, with its classes, attendance and payments unchanged. A center that adds her later asks on her home page and in her notifications.
  - **Not me** asks "Are you sure?", can be undone in Account for 7 days, and tells the center nothing.
  - **A center changes a student's phone.** When the record belongs to an account, staff choose **Same student, new number** or **Wrong person**. At most 3 changes an hour; the refusal says in how many minutes.
  - **A student with a new number** is asked once "Send your new number to your centers?". Each center then sees **Use it** and **Ignore**.
  - **A parent is never asked "That's me" about a student,** and never becomes one by email. She has **"I also study at a center"** in Account.
  - **Phones are accepted in every shape in your list,** also with hidden marks from a paste, and a wrong one says what is wrong.
  - Your privacy sentence is on the Privacy page, under the phone field at sign-up and in Account. A person who picks Parent does not see it.
- Decisions taken (D-GO3; the full text is in `docs/00` §5.1):
  - 10: `SIGNUP_PHONE_AUTOLINK` is the one switch for the questions, also when WhatsApp codes are on. On production it is off until you set it.
  - 11: a question is worked out each time a page opens, and only the answers are saved. At most three notices about one record in 30 days.
  - 12: only centers ask. A private workspace keeps its invitation and share code.
  - 13: how a teacher's record moves (next bullet).
  - 14: the email is now looked at on its own. Before, a phone that matched several people also stopped the email link.
  - 15: with phone codes off, an account takes a number that only a person with no login holds. Each center keeps its own copy.
  - 16: after **Unlink**, that login is not asked about the record again until the center writes the number again. Else Unlink would undo itself.
  - 17: a center sees the account's phone only when it equals its own copy. So it cannot notice a number the student did not send.
  - 18: the 3 changes are counted in any 60 minutes, and emptying the field counts. When staff are asked or refused, nothing on the form is saved.
  - 19: "Send it?" also comes after a first confirmation, when a center has another number for her, or none.
  - 20: a child's own record asks a linked parent once more before That's me. The parents of a record follow it when it moves.
- **What is missing for teachers (D-GO3-6).** Classes, sessions, payments and payouts name the teacher by their person id, on rows that nothing in the app may change.
  - A teacher record with nothing on it yet moves like a student's.
  - A teacher with a history: the login moves onto the teacher instead, and no money row is touched. This works once, for an account that is still nobody.
  - Any other teacher record is not shown. The center adds them by email, or they ask to teach there. The list of what would have to move is in `docs/05` entry 24.
- Migration: `20261227120000_go3_phone_answers`, applied to staging and then dev. It adds two small tables with row security, two empty columns on the person and three kinds of notice. No row was changed. A read-only comparison before it showed exactly these additions on both databases, and no difference afterwards.
- Seed: no data changed, only the comments about the two people to sign up as (Salma and Sherif). **Not run, and no reseed is needed.**
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:audit-retention`: all pass. On a throwaway local database, none failed: `check:phone-match` 139 (new), `check:security` 93, `check:people` 255, `check:parent` 144, `check:account` 149, `check:isolation` 48, `check:workspaces` 550, `check:phone-verification` 135; and, because this touches them, `check:notifications` 310, `check:admin` 409, `check:class-creation` 198, `check:gate-fixtures` 14, `check:rls`.
  - The new gate was tested too: five rules were broken on purpose, one at a time (whose number counts, the parent rule, a record that has a login, the end of the repeats, the hourly limit), and it failed each time. The code was put back.
- Not run: `check:all` and e2e (GO-FINAL runs them). No gate ran on staging or dev. Nothing was opened in a browser, and no WhatsApp message was sent.
- Tests written:
  - Run: `scripts/phone-match-check.ts`, new, in CI after `check:phone-verification`.
  - **Written, not run:** `e2e/claim.spec.ts`. Its journey by phone is now "Not me, undone, That's me; then the center changes the number". Its journey by email is unchanged. The suite signs up as many accounts as before.
- Assertions changed, old → new, all five allowed by the prompt. **Every attack case is still there and still fails.**
  1. "A sign-up's phone links it at once" → "it is asked, and only That's me links": `check:security` SEC-01 (the phone's holder), UI2-LINK ("one branch only: its record's phone") and UI2-SWITCH; `check:people` Z13; `check:phone-verification` (with codes off, and after confirming).
  2. "Several matches by phone link nobody" → "each match is its own question", and "the one whose own phone it is" → "only the record it is written on": `check:security` SEC-01.
  3. UI2-LINK, a person at two centers, by their own phone: "still links" → "opens neither record, because it is written on none".
  4. "An email on a student's record links whatever it joined as" → "not when it joined as Parent": the new gate.
  5. `check:account`: the two linking files may read the sign-up answer, and two new lines hold them to D-GO3-8.
  - **Added:** `check:security` tries the attacks by email too, because the email is the link that still happens by itself. That is: a student's record, the four kinds of record a person can have elsewhere, and a record added at the same moment. It also checks that each attacker is offered center B's own record only.
  - No security rule was changed elsewhere. The list of notice kinds has three more, and `check:design` knows the new page.
- Docs changed: `docs/00` (§2.1, §4, §5, §5.1), `01`, `02` (§2, §3, §16, §17), `03`, `04` §22 (new) and §11.58, `05` (entry 24 and a note), `06`, `07`, `12`, `13`, `14`, `deploy-vercel.md`, `staging.md`, `dev-accounts.md`, `CLAUDE.md` rule 4, both env example files. The Privacy Policy draft has your sentence and says that the answers are kept.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide). Your `.env` has test mode on, so the codes show on the page. **Use new students and new accounts:** your computer writes to the dev database that the team is using.
  1. As the manager of Downtown and then of Nasr City, add one new student with the same new phone. Expected: both save, and Nasr City gets no message about Downtown.
  2. Sign up as a **Student** with that phone and confirm it. Expected: "Is this you?" with both centers and the name each one typed, and nothing else.
  3. Press **That's me** at Downtown. At Nasr City press **Not me** and confirm. Expected: you see Downtown only.
  4. Open Account → **Centers with your number** and press **Undo**. Expected: Nasr City asks again. Press **That's me**. Expected: both centers are in your account.
  5. At Downtown, open the student and type the same phone as `+20 …`. Expected: it saves and asks nothing.
  6. Change it to another number. Expected: "Whose is the new number?", and nothing saved. Choose **Same student, new number** and save. Expected: the account stays linked.
  7. Change it again and choose **Wrong person**. Expected: the account loses Downtown and gets a notice; the student's history stays at Downtown. After three changes in an hour, a fourth says in how many minutes you can change it.
  8. As the student, change your phone in Account and confirm it. Expected: "Send your new number to your centers?". Press **Send it**. Expected: on the student's page at Nasr City, "This student has a new number" with **Use it** and **Ignore**.
  9. Write a new number on another student's record, and sign up with it as a **Parent**. Expected: no question about the student, no privacy sentence under the phone field, and **"I also study at a center"** in Account.
  10. Sign up with a number that another account has confirmed. Expected: the refusal ends with the sentence about a brother or sister.
  11. In Arabic, check the questions page, the two choices on the student's form, and that every number reads left to right.
- For review:
  1. **Do not test this branch on an account the team uses.** Your computer writes to dev, and the version on Vercel does not know the three new notices. An account that gets one can lose its notifications page on Vercel until `main` is deployed.
  2. **For the go-live list (GO4):** `SIGNUP_PHONE_AUTOLINK` has to be set to `true` together with the WhatsApp keys. If it is forgotten, nobody is asked anything.
  3. **A second child with the same phone at one center** is still refused when he is first added, by hand and in Excel. That is the center's own duplicate rule, which you asked to keep. Staff add him with no number, or with his own. Do you want that rule to stay?
  4. **A student who asks to join a center that already has her record** gets a second record when the center approves. It was like this before; a merge tool would fix it (`docs/05` entry 24).
  5. **A wrong number shows a name.** If a center types a wrong number on a record, its owner sees the center's name and the student's name, and could press That's me. The center takes it back with **Wrong person**. It is in `docs/13` for the lawyer.
  6. People who were already linked by phone on dev and staging stay linked. Nobody is asked again.

## GO3B — A parent link made by a branch opens only that branch
- Status: done. GO3 and GO3B can go to `main` together, after GO-FINAL.
- Testing items: none.
- Items: D-GO3B-1 to D-GO3B-10: done.
- **Prove it first,** on a local database. Sara has records at centers A and B, and B's manager attacks. **On the old code all 12 attacks worked. On the new code all 12 are refused.**

| # | What B does | Before | After |
|---|---|---|---|
| 1 | Uses the code he printed for Sara | He read A too: schedule, attendance, payments, exams | B only |
| 2 | Types his own number as her parent phone | The same | B only |
| 3 | Does 1 or 2, then she presses That's me at B | The same | B only |
| 4 | Removes a parent whom A linked, or whom Sara invited | The parent lost A too | Only B closes |
| 5 | Looks at his Parent access card | It showed A's parent, and "Another branch's code". Three parents at B made A's code refused | Nothing about A |

- What changed:
  - **A parent sees only what the link was made for.** A code printed by a branch opens that branch. The parent phone opens the branches that wrote it. The student's own invitation still opens everything, now and later. A private workspace counts as a branch.
  - It is the same on every parent page, in the notices, in the counts and for the guardian's consent. A changed address for a closed branch answers "not found".
  - **A branch that removes a parent closes only itself.** Only its own new code lets the parent back in. Taking the parent phone off the record closes it too, and writing it back opens it again.
  - **"Is this your child?"** A parent whose number a center wrote as the student's phone is asked, with **My child** and **Not mine**. My child opens that center's record in the parent portal and moves nothing.
  - **One person can be both.** A student's account can use a code printed by a branch. It cannot use anything else, and nothing at all when it is marked under 15.
  - **"Missing a center? Ask it for a parent code, or ask your child to invite you."** Every parent sees this line, always.
  - A child with nothing to show now reads "No branch to show yet". "Not at a branch yet" could be untrue.
- Decisions taken (11 to 19 are mine; the full text is in `docs/00` §5.1):
  - 11: the access is kept on each branch's record, so it moves with the record.
  - 12: a code the branch printed **before** it removed the parent does not let the parent back in.
  - 13: the student's own invitation needs a free place at every center, because it opens every center. Only the student is told when there is none.
  - 14: when staff **Unlink** a login, the parents that person had invited keep the records that exist, and get no later ones.
  - 15: when a record moves, its parents move with it, inside the 3 places and the 10 children.
  - 16: **Wrong person** closes only what "My child" opened. A parent who also has the branch's own code keeps it, and the branch can remove them.
  - 17: a parent who presses Unlink is not asked about that child again at once. They can undo it for 7 days.
  - 18: the notice about a phone now says "Tell us whose it is", because it serves both questions.
  - 19: a link that a branch had ended before today stays ended.
- Migration: `20261228120000_go3b_parent_branches`, applied to staging and then dev. It adds one small table with row security, one empty column on the link, two kinds of notice and one kind of answer. A read-only comparison afterwards showed no difference from the schema on either database.
- **Links that already existed** (the counts were the same on staging and on dev, which hold the same demo families):

| Kind of link | Active links | Still open something | Lost a branch | Closed completely |
|---|---|---|---|---|
| Code printed by a branch | 2 | 2 | 1 | 0 |
| The student's own invitation | 2 | 1 (the other child has no record yet) | 0 | 0 |
| Parent phone | 0 | | | |
| From before codes | 0 | | | |

- **Links that the code on `main` still makes.** The database answers for them itself: when a link is written without the new data, a trigger fills it in from the link's source, by the same rules. The gate writes such links the way the old code does, after the migration, and checks what each one opens. Until this is merged, the version on Vercel reads as before: a parent there still sees every branch.
- Seed: Ashraf is now linked to Farida by her own invitation, not by Al Nokhba's code. Before, his link opened both branches, and the seed's own check wants both. **The seed was not run.** Until staging is seeded again, Ashraf sees Al Nokhba only.
- Checks run: `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:audit-retention`, `check:gate-fixtures`: all pass. On a throwaway local database, none failed: `check:parent` 212 (68 are new), `check:isolation` 64 (16 are new), `check:security` 93, `check:people` 255, `check:account` 149, `check:workspaces` 550, `check:notifications` 310, `check:phone-match` 139; and, because this touches them, `check:phone-verification` 135, `check:admin` 409, `check:branches` 68, `check:student-portal` 249, `check:rls`.
  - `check:rls` also ran on staging. It only reads, and it passes.
  - **`check:catalog`: 185 passed, 1 failed.** GO3 caused it, not GO3B, and GO3 did not run this gate. Fixed after your approval: 186 passed, 0 failed ("Needs your approval").
  - The new tests were tested too. Seven rules were broken on purpose, one at a time, in a copy of the code. Six were caught. The seventh (a code waiting at A must take no place at B) was not, so I added three tests for the places, and now it is caught.
- Not run: `check:all` and e2e (GO-FINAL runs them). No gate that writes ran on staging or dev. Nothing was opened in a browser.
- Tests written:
  - Run: `scripts/lib/go3b-cases.ts` and `go3b-world.ts`, called by `check:parent` and `check:isolation`.
  - **Written, not run:** `e2e/claim.spec.ts` (a parent answers Not mine, undoes it, then My child) and `e2e/parent.spec.ts` (the "Missing a center?" line on every parent page; the branch removes the parent). The suite signs up one more account than before.
- Assertions changed, old → new, all allowed by the prompt:
  - `check:parent`: "staff revoke with a reason: the link is REVOKED" → "this branch is closed, with the reason on its own row, and the link stays" (2). "Reads stop after revocation" → "reads of that branch stop" (2). "Relinking needs a new code" → "a new code from that same branch, never the student's invitation" (2).
  - `check:security` SEC-03: "a classmate cannot accept the child's code" → three lines: a classmate is refused the child's own invitation; an account marked under 15 is refused every code; a branch's code opens that branch alone for a student's account (5).
  - `check:security` SEC-04: "staff revoke the link: REVOKED" → "this branch is closed, with the reason on its own row" (2).
  - The other changes on your list (1, 3, 4, 6, 7) needed no edit of an old line. New lines test them.
  - Test data, not assertions: the made-up links in eight files now say "the student's own invitation", because a made-up "branch code" with no code behind it opens nothing now.
- Docs changed: `docs/00` (§2.1, §3, §4.5, §5.1), `01`, `02` (§2, §3, §16, §17), `03`, `04` (§11.22, §11.62, §22), `05` (entries 25, 26, 36), `06`, `07`, `12` item 5 (closed), `13`, `14`, `deploy-vercel.md`, `staging.md`, `dev-accounts.md`, `CLAUDE.md` rules 1, 4 and 6, both env example files. The Privacy page now says what each kind of parent sees, and has your sentence about a parent's number.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide). **Use new students and new accounts:** your computer writes to the dev database that the team is using.
  1. Add one new student with the same new phone at Downtown and at Al Nokhba. Sign up as a **Student** with that phone, confirm it, and press **That's me** for both. As the manager of Al Nokhba, open her page and press **Generate parent code**. Sign up as a **Parent** and use the code. Expected: "Child linked. You can now see" Al Nokhba, and only Al Nokhba in the child selector.
  2. On every parent page and in Account → Family, look for the "Missing a center?" line. Expected: always there.
  3. As the manager of Downtown, open her page. Expected: Parent access shows no parent, and nothing about Al Nokhba.
  4. As that student, Account → Family → **Invite a parent**, and use the code with the same Parent account. Expected: both centers.
  5. As the manager of Al Nokhba, press **Remove access** and type a reason. Expected: the parent still sees Downtown. Print a new code at Al Nokhba and use it. Expected: Al Nokhba is back.
  6. Add another new student with a new phone as the **student's** phone. Sign up as a **Parent** with that phone and confirm it. Expected: "Is this your child?" with **My child** and **Not mine**.
  7. Press **Not mine** and confirm, then Account → **Centers with your number** → **Undo**, then **My child**. Expected: the parent portal shows that center only.
  8. As the manager, change that student's phone and choose **Wrong person**. Expected: the parent no longer sees the child.
  9. Type a Parent account's number as the **parent phone** of a student, save, then take it off and save. Expected: the child appears for that parent, then is gone.
  10. As a **Student** account, use a code printed by a branch for another student. Expected: it works, for that branch only. Use another student's own invitation. Expected: "Ask your child's center for a parent code."
  11. In Arabic, check the questions page, the "Missing a center?" line, and the Parent access card.
- For review:
  1. **Do not test this branch on an account the team uses,** as for GO3. The version on Vercel does not know the two new notices, and that account's notifications page can stop loading there until `main` is deployed.
  2. **On Vercel, until the merge,** a branch that removes a parent still ends the whole link, for every branch. It stays ended after the merge. The parent then needs a new code.
  3. **For the go-live list (GO4):** `PARENT_PHONE_AUTOLINK` is now also the switch for "Is this your child?". Set it to `true` together with the WhatsApp keys.
  4. **A wrong number shows a child's name.** If a center types a wrong number as the student's phone, a parent with that number sees the center's name and the student's name, and could press My child. The center takes it back with **Wrong person**. It is in `docs/13` for the lawyer.

---

## GO4 — Ready to run: error monitoring, safer headers, data export, backups

- Status: done
- Testing items: none
- Items:
  - **1. Sentry:** done, off until `NEXT_PUBLIC_SENTRY_DSN` is set.
  - **2. Content-Security-Policy:** done, **enforced**. Nothing blocks it.
  - **3. Data export:** done (OD-4 answered).
  - **4. Backups:** done, except the restore itself. The prompt forbids running one, so nobody knows yet that it works.
  - **5. Lighter pages:** done, not reverted.
  - **6. Going live:** done. `docs/00` §2.1 is ticked where this batch finished something.
- What changed:
  - An owner has **Settings → Data export**: one Excel file of the branch, after typing their password.
  - The six pages measured are 54% to 84% smaller (table below).
  - If the whole page fails, a person sees "This screen didn't load" in their language, not a bare English page.
  - The browser now refuses any script that is not ours.
  - The Terms and the Privacy Policy say that an owner can download the branch's records, and what Sentry will receive.
  - Two new guides: `docs/15-backup-and-restore.md` and `docs/16-go-live.md`.
- Page sizes, in KB, before → after. "Sent" is what travels to the phone (compressed):

| Page | EN, full | EN, sent | AR, full | AR, sent |
|---|---|---|---|---|
| Sign in | 446 → 81 | 118 → 21 | 606 → 96 | 141 → 24 |
| Center: Dashboard | 512 → 119 | 125 → 20 | 673 → 126 | 150 → 23 |
| Center: Sessions | 534 → 248 | 129 → 54 | 697 → 301 | 154 → 62 |
| Teacher: Sessions | 503 → 158 | 125 → 34 | 665 → 188 | 149 → 39 |
| Student: Schedule | 653 → 286 | 129 → 32 | 822 → 310 | 154 → 36 |
| Parent: Home | 541 → 149 | 126 → 22 | 706 → 160 | 151 → 24 |

- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: the error's **message** is never sent to Sentry, because it can quote a name or a phone. A report says what kind of error, on which page, and where in our code.
  - 2: `/kayedu`, `/terms` and `/privacy` stay static, so they keep the weaker rule for scripts. They show no data.
  - 3 to 6: what the export holds, who may take it (only an Owner, 3 an hour, 6 a day for a branch), and that it leaves in pieces.
  - 7: the list of texts for each area is written by a command from the code, and a check fails when it is old.
  - 8 and 9: a copy is proved by comparing figures. Our own backup is the data only; the tables come from our migrations.
  - 10: the first KayEdu admin is made by hand in the database. There is no button for it.
- Migration: none
- Seed: none
- New package: `@sentry/nextjs` 11.29.0. The lockfile is accepted by npm 11.6 and 11.21. `npm audit`: the same 5 high findings as at GO1.
- Checks run:
  - `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`: pass.
  - No database: `check:design` 431, `check:rtl` 7, `check:public` 125, `check:account` 149, `check:audit-retention` 26, `check:gate-fixtures` 14, `check:timezone` 84, and the new `check:messages` 87: none failed.
  - On a throwaway local database: `check:security` 96, `check:analytics` 75, and the new `check:export` 82; and, because this touches them, `check:permissions` 149, `check:admin` 409, `check:branches` 68, `check:catalog` 186, `check:class-creation` 198, `check:isolation` 64, `check:parent` 212, `check:people` 255, `check:reception` 129, `check:settlements` 90, `check:student-portal` 249, `check:visibility` 68: none failed.
  - **In a headless browser** (the prompt asks for it, item 2), on the built app: 710 page visits in English and Arabic, over every kind of area, and 30 print views. **Nothing was blocked that should not be.** Turnstile (Cloudflare's test keys), the scan field, pictures and the export work. Three scripts put into a page on purpose were refused.
  - Not visited, because the test data has none: a workspace on `/admin/workspaces/[id]`, `/confirm-phone`, `/accept-terms`, a parent's assessment page, a teacher's public page, `/student/profile`.
  - **Sentry, against a fake receiver:** 13 reports, from the server and the browser, in both languages. No name, phone, email, id or cookie in any. No report was sent to the real Sentry.
  - **`backup:compare`:** an exact local copy passes (1,143 figures). A copy with one piastre changed, one index missing or row security off fails.
- Not run: `check:all` and e2e (GO-FINAL runs them). No gate ran on staging or dev. **No restore was run**; the copy command for the logins needs a real Supabase project and was not tried.
- Tests written:
  - Run: `scripts/export-check.ts`, `scripts/messages-check.ts`, and three groups in `check:security` (GO4-SENTRY, GO4-GLOBAL-ERROR, GO4-EXPORT). Both new checks are in CI.
  - **Written, not run:** `e2e/data-export.spec.ts` (the owner reaches it; a manager does not; a wrong password; a whole file).
- Assertions changed, old → new. None is about money, permissions, tenant isolation, reveal rules or audit content:
  - `check:security` SEC-28: "the policy is report-only for now" → "the policy is enforced", with new lines for the nonce, the theme script's hash and the list of static pages. Stricter.
  - `check:design`: under Whole Management the settings layout returns "the page alone" → "the page alone, inside its texts (`AreaMessages`)".
  - `check:public` GO1, "the long legal texts are not sent to the browser": the layout filters them out → no area's list holds them. Same promise.
  - `check:account`, "the password check never uses this session": it read `account/actions.ts` → it reads `lib/supabase/password-probe.ts`, where the code now lives, and also that the file touches no cookie and the action has no second way. Stricter.
- Docs changed: `docs/00` (§2.1, §2.2, §5.1), `01`, `02` (§2, §6, §8, §13, §16), `03`, `04` (§23), `05` (22 and 83 done, 86 and 87 new), `06`, `07` (SEC-28, SEC-75), `08`, `12`, `13`, the new `15` and `16`, `deploy-vercel.md`, `CLAUDE.md`, both env example files.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. As an owner, open Settings → **Data export**. Leave the dates empty, type a wrong password. Expected: "That is not your password." on the field, and no file.
  2. Type the right one. Expected: an Excel file. Open it: ten sheets and the totals, in the language you used, right to left in Arabic.
  3. Pick last month, download again, and compare the totals sheet with Analytics for the same month. Expected: the same.
  4. Open Audit trail. Expected: "Branch data exported", with your name.
  5. As a manager, look at Settings. Expected: no Data export. Open `/en/settings/export` by hand. Expected: you are not let in.
  6. As a KayEdu admin in support mode, do the same. Expected: refused.
  7. Walk through every menu item as each role. Expected: **no empty label or button without words**. A missing text now shows as nothing.
  8. On the reception page, scan a card. Print a receipt, a student card and a settlement slip. Expected: as before.
- For review:
  1. **The restore is the one part nobody has proved.** `docs/16` step 15 asks for it before the first real center.
  2. **`docs/16` steps 1, 9 and 12 need other people** (domain, Meta, lawyer). Start them now.
  3. The export has no sheet for "which student is in which class", because your list did not. It is backlog entry 87.
  4. **A person who only opens the site when Sentry has an error:** their browser talks to Sentry directly, so Sentry sees their network address for that moment. We tell it not to keep it. It is in the Privacy draft and in `docs/13` for the lawyer.
  5. Two small faults from before GO4 were fixed on the way: opening hours could show a flicker on a phone (the server and the browser write the space in "4:00 PM" differently), and `check:timezone` failed on two lines of `lib/branch-hours.ts` from AA14. What people see did not change.
