# Y-batch log — the 29 Nov testing round

The Y-batch is the 29 Nov 2026 testing round: 39 items, fixed by prompts Y1–Y24. Every Y prompt reads this log first (it says what the earlier prompts changed) and appends its own section at the end, in the template below, then updates the table. Each prompt's decisions are recorded under its own ID (D-Y01 for Y1, D-Y02 for Y2, and so on) in `docs/00-master-product-spec.md` §5.1 "Y-batch — testing round, Nov 2026"; its delivery note is in `docs/03-build-order.md` "Y-batch".

## Prompts

| ID | Title | Status | Migration |
|---|---|---|---|
| Y1 | Forms keep what was typed, guest entry, English default and saved language, parent nav, mandatory rating, expense categories dialog | done | `20261129100000_y1_user_locale_default_en` |
| Y2 | *(title set when the prompt lands)* | pending | — |
| Y3 | *(title set when the prompt lands)* | pending | — |
| Y4 | *(title set when the prompt lands)* | pending | — |
| Y5 | *(title set when the prompt lands)* | pending | — |
| Y6 | *(title set when the prompt lands)* | pending | — |
| Y7 | *(title set when the prompt lands)* | pending | — |
| Y8 | *(title set when the prompt lands)* | pending | — |
| Y9 | *(title set when the prompt lands)* | pending | — |
| Y10 | *(title set when the prompt lands)* | pending | — |
| Y11 | *(title set when the prompt lands)* | pending | — |
| Y12 | *(title set when the prompt lands)* | pending | — |
| Y13 | *(title set when the prompt lands)* | pending | — |
| Y14 | *(title set when the prompt lands)* | pending | — |
| Y15 | *(title set when the prompt lands)* | pending | — |
| Y16 | *(title set when the prompt lands)* | pending | — |
| Y17 | *(title set when the prompt lands)* | pending | — |
| Y18 | *(title set when the prompt lands)* | pending | — |
| Y19 | *(title set when the prompt lands)* | pending | — |
| Y20 | *(title set when the prompt lands)* | pending | — |
| Y21 | *(title set when the prompt lands)* | pending | — |
| Y22 | *(title set when the prompt lands)* | pending | — |
| Y23 | *(title set when the prompt lands)* | pending | — |
| Y24 | *(title set when the prompt lands)* | pending | — |

## Log template (append one section per prompt)

```
## <ID> — <title>
- Status: done | stopped (why)
- Testing items: <numbers from the list>
- What changed: <3-8 bullets, in terms a user would see>
- Decisions taken (D-<ID>): <numbered — every choice the prompt left to the agent>
- Migration: <folder name> — applied to staging and dev | none
- Seed: <what was added or changed> | none
- Checks run: <command -> result>. Not run: <list and why>
- Assertions changed: <file: old -> new, and why> | none
- Docs changed: <list>
- Manual checks: <numbered, EN + AR, 375px + 1280px>
- For review: <anything to look at before the final run>
```

---

## Y1 — Forms keep what was typed, guest entry, language, parent nav, mandatory rating, expense categories
- Status: done
- Testing items: not numbered in the prompt (six small fixes from testing — see "What changed").
- What changed:
  - **A refused form keeps everything typed.** Register, sign-in, Account's profile, email and password forms, and the three join forms (family, assistant, workspace share code) now check the form on the client with the same zod schema the server uses — email shape, the password policy with its live checklist, confirm-password match, a required "I'm joining as" — show each error under its field, and send nothing while the form is invalid. They submit through `startTransition`, so a server refusal (wrong password, an email already used, a bad code) leaves every field as typed. The server still validates everything.
  - **"Continue as guest"** — a ghost link to the public Explore pages under the main button of sign-in and register, in both languages.
  - **English is the default language.** `User.locale`'s default is now `en` (existing rows untouched). Using the language toggle while signed in also saves that language to the person's own `User.locale`, so the next sign-in lands in it; guests keep using the `NEXT_LOCALE` cookie. Account → Preferred language reads and writes the same field.
  - **Parent nav highlights one item.** `/parent` is Schedule, `/parent/calendar` is Calendar — the shell now lights only the longest matching item. The student and teacher shells were checked: their items have no prefix relation, but they now share the same rule.
  - **Rating is mandatory.** The pop-up has no Skip and no close button, ignores Escape and outside clicks, and keeps focus until every listed session has a score; Submit enables once all have one and saves them together. Heading: "Rate your recent sessions to continue". Skips written earlier are still honoured; nothing writes a new one.
  - **Expense categories moved into a dialog.** A "Categories" button in the Expenses header opens a dialog with Add, Rename, Deactivate/Activate, and Delete only for a category no expense uses. The expense form still offers active categories only.
- Decisions taken (D-Y01): see `docs/00-master-product-spec.md` §5.1 "Y-batch" — D-Y01 (1)–(11).
- Migration: `20261129100000_y1_user_locale_default_en` (one statement: `ALTER TABLE "User" ALTER COLUMN "locale" SET DEFAULT 'en'`; the diff against the dev database held nothing else, so there was no `DROP INDEX` to remove) — applied to staging and dev.
- Seed: every seeded account is English. `parent.family` and `student.invited` were `ar`; the generated students' `arabicScript ? "ar" : "en"` is now `"en"` (names can still be Arabic script). `seed:verify` gains one check (every `@<seed domain>` account has `User.locale = en`) and `docs/dev-accounts.md` says so. The seed was not run.
- Checks run: `npx tsc --noEmit` -> pass; `npx eslint .` -> pass; `npm run check:design` -> pass (it caught a void Server Action and an empty `.catch` in the first draft of the language toggle — both fixed); `npm run check:rtl` -> pass; `npm run check:public` -> pass; `npx prisma validate` -> pass; `check:ratings` (staging) -> pass; `check:account` (staging) -> pass; e2e (staging, en-1280, port 3005: `student.spec` rating test + `manager.spec` expense test, with the new setup/teardown) -> 21 passed. The static checks were re-run after the last refactor (hook consolidation) -> pass. Not run: `check:all`, the full e2e suite, `seed` and `seed:verify` (the batch rule — once, at the end); `check:gate-fixtures` (no gate fixtures changed).
- Assertions changed:
  - `scripts/ratings-check.ts`: "Skippability" section -> "Mandatory since Y1": the explicit `skipSessionRating` call became a direct insert of a pre-Y1 `SessionRatingSkip` row (it must still hide its session); the "skipping twice is a no-op" assertion was replaced by two static assertions (no student Server Action writes a skip; the pop-up has no Skip, `showClose={false}`, `disablePointerDismissal`, Escape ignored). The exported-surface list is unchanged. Allowed by the prompt's OLD -> NEW list.
  - `e2e/student.spec.ts`: "the rating pop-up closes without a decision" -> "is mandatory — no skip, no close, Escape ignored — and rating clears it".
  - `e2e/assessments.spec.ts` (`closeRatingPopup`) and `e2e/navigation.spec.ts` (`dismissRatingPopup`): close button -> rate a 5 on every listed session and Submit, through the new shared `e2e/support/ratings.ts` `rateThroughPopup`. These are the only helpers that skipped or closed the pop-up (the student spec's test was the third).
  - New `e2e/ratings.setup.ts` (marks the run's start) and `e2e/ratings.teardown.ts` (deletes the `SessionRating` rows written after that mark by an account the suite signs in as, behind `assertSafeToWrite`), wired in `playwright.config.ts` as the `setup` project's teardown, so the seeded "unrated" state survives a run.
  - No assertion on `User.locale`'s default existed in the gates; none changed. No money, permission, tenant-isolation, reveal or audit assertion changed.
- Docs changed: `docs/00` (§3 student portal item 3, §4.6, §5.1 "Teacher ratings", new §5.1 "Y-batch" with D-Y01), `docs/01` (User.locale), `docs/02` (§3 preferred language, §8 i18n), `docs/03` (Y-batch heading + Y1), `docs/04` (§11.5 rating pop-up, forms, Expenses), `docs/dev-accounts.md`, `docs/batch-Y-log.md` (new).
- Manual checks (EN, then AR; 375px and 1280px):
  1. Register with a weak password and a mismatched confirmation: both errors show under their fields, nothing is sent, nothing typed is lost. Fix them, submit with an email that already has an account: the "check your email" panel appears (the form never reveals which emails exist). Leave "I'm joining as" empty: its error shows.
  2. Sign in with a wrong password: the email and password stay as typed, the error shows. "Continue as guest" opens `/explore`; the link is a ghost button under the main one, full width at 375px.
  3. Account: change the password with a wrong current password — new and confirm fields keep their text. Email form likewise. Join forms (`/family/join`, `/assistant-join`, `/workspace-join`) with an empty code: "This field is required" under the field.
  4. Toggle the language while signed in, sign out, sign in again: you land in the language you toggled to. A brand-new account (register in English) lands in English.
  5. `/parent/calendar`: only Calendar is highlighted; `/parent`: only Schedule.
  6. As `student.downtown` (a student with attended, unrated sessions in the last 7 days): the pop-up has no close button; Escape and a click outside do nothing; Tab stays inside; Submit is disabled until every row has a star, then saves all; the pop-up does not return. At 375px it is a full-screen sheet with the Submit bar pinned at the bottom.
  7. Expenses: a "Categories" button in the header (full width under the title at 375px). In the dialog: add, rename, deactivate (confirmed), activate; Delete appears only inside the Rename form of a category with no expenses. Add an expense: the category select lists active categories only; a recorded expense keeps its category name after the category is deactivated.
- For review:
  - **e2e:** the first attempt did not start — `next dev` stopped on a Next.js upgrade notice — and the same command passed on retry. The student test passed, but staging currently has no unrated attended session in the last 7 days (the seed is stale), so the pop-up did not open and its mandatory behaviour (no close, Escape ignored, Submit gating, rating through it) was **not exercised end to end**; the teardown removed 0 rows. Please check manual step 6 after the reseed, or re-run `student.spec` then.
  - `skipSessionRating` stays in `lib/db/ratings.ts` (marked retired, no caller): `check:security` and `check:workspaces` assert its refusal rules, which are tenant/workspace assertions this prompt may not edit. Y24 (or you) can remove it together with those two assertions.
  - A person who registers on `/ar/register` still gets `locale = ar` (the form's language rides in the sign-up metadata); the new `en` default applies when no language is known (invitations, admin-created users, the seed). I read "new accounts default to English" that way — say if you want every sign-up forced to `en`.
  - The invite-acceptance form (`/invite/[token]`) has no typed field, so it was left as it was.
  - `useKeptForm` is a thin wrapper over the existing `useClientValidation` (it does not validate on its own).
