# Batch GO — the last steps before release

- Date: started 25 Dec 2026
- Branch: dev

The prompts and their rules are in `docs/GO-batch.md`. Every prompt appends its own section at the end of this log using the template below, and updates its row in "Summary". Decisions are recorded as D-GO<n>-<k>, here and in `docs/00-master-product-spec.md` §5.1.

## Summary

| Prompt | Goal | What changed (one line) | Migration | Assertions changed | Status |
|---|---|---|---|---|---|
| GO1 | Leftovers, Terms and Privacy, guardian consent | Two public legal pages (**drafts**), an agreement box and an under-15 question at sign-up, a guardian's consent per branch, package updates | `20261226000000_go1_terms_consent` | `check:admin` (approved), `check:parent` (listed in the prompt) | done; one assertion needs your approval |

## Decisions register

- **D-GO1-1…12**: `docs/00-master-product-spec.md` §5.1 "GO1", and the GO1 section below.

## Needs your approval

1. **`check:security`, UI2-LINK, "only the known modules update a User row"** (GO1). It fails until you approve: 1 failed, 91 passed.
   - **Why:** the test holds a list of the files allowed to change a person's account. GO1 adds one, for a person who agrees to a new version of the Terms. The test did its job.
   - **OLD:** the list of 11 files.
   - **NEW (proposed):** the same list plus `"lib/db/terms-acceptance.ts", // the person's own agreement to the Terms (GO1)`.
   - **Why it is safe:** the file writes only the version and the time, only on the signed-in person's own account, and never a phone or an email. New `check:security` GO1 cases hold it to that.
   - It was not edited, because it protects who can become whom and was not in GO1's list.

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
- Status: done, with one assertion waiting for your approval (above).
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
