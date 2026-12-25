# Batch GO — the last steps before release

- Date: started 25 Dec 2026
- Branch: dev

The prompts and their rules are in `docs/GO-batch.md`. Every prompt appends its own section at the end of this log using the template below, and updates its row in "Summary". Decisions are recorded as D-GO<n>-<k>, here and in `docs/00-master-product-spec.md` §5.1.

## Summary

| Prompt | Goal | What changed (one line) | Migration | Assertions changed | Status |
|---|---|---|---|---|---|
| GO1 | Leftovers, Terms and Privacy, guardian consent | Two public legal pages (**drafts**), an agreement box and an under-15 question at sign-up, a guardian's consent per branch, package updates | `20261226000000_go1_terms_consent` | `check:admin` (approved), `check:parent` (listed in the prompt) | done |
| GO2 | Phone sign-in, password reset, WhatsApp codes, Turnstile | A code proves a phone; sign in with it; "Forgot password?"; a number belongs to whoever proves it; a robot check. **All off until its keys are set** | `20261226120000_go2_phone_verification` | `check:security` UI2-LINK and SYS-STORAGE, `check:admin` (all approved) | done |

## Decisions register

- **D-GO1-1…12**: `docs/00-master-product-spec.md` §5.1 "GO1", and the GO1 section below.
- **D-GO2-1…12**: `docs/00-master-product-spec.md` §5.1 "GO2", and the GO2 section below.

## Needs your approval

**Nothing is waiting. All three below were approved by the founder on 25 Dec 2026, applied as written, and pass.** No other assertion was changed. Your two conditions are now assertions of their own, in `check:security`:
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
