# Y-batch log — the 29 Nov testing round

The Y-batch is the 29 Nov 2026 testing round: 39 items, fixed by prompts Y1–Y24. Every Y prompt reads this log first (it says what the earlier prompts changed) and appends its own section at the end, in the template below, then updates the table. Each prompt's decisions are recorded under its own ID (D-Y01 for Y1, D-Y02 for Y2, and so on) in `docs/00-master-product-spec.md` §5.1 "Y-batch — testing round, Nov 2026"; its delivery note is in `docs/03-build-order.md` "Y-batch".

## Prompts

| ID | Title | Status | Migration |
|---|---|---|---|
| Y1 | Forms keep what was typed, guest entry, English default and saved language, parent nav, mandatory rating, expense categories dialog | done | `20261129100000_y1_user_locale_default_en` |
| Y2 | Access changes take effect at once and say so; sign out of all other devices; remove a former staff member | done | `20261129120000_y2_session_cutoff_staff_removal` |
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

---

## Y2 — Access changes take effect at once; sign out everywhere; remove a staff member
- Status: done
- Testing items: 2, 15
- What changed:
  - **Account → Sign-in & security → "Sign out of all other devices"** (asks first). Every other browser signed in to the account is signed out on its next click and lands on sign-in with "You were signed out because this account was signed out of all other devices"; this one stays. A password change with "Sign out other devices" ticked does the same ("…because this account's password was changed").
  - **When an Owner changes someone's role**, that person's next click shows "Your role at <branch> is now <role>"; a page the new role can't open takes them to the Dashboard, with the same toast. Never an error page.
  - **When their access to a branch ends** (deactivated, removed, a branch grant revoked, a teacher membership ended), the next click lands them on their own landing page (their one experience, the parent portal or workspaces, else the hub) with "You no longer have access to <branch>". The same sentences stay in the notification inbox for whoever was away.
  - **Users & roles → Remove**: a deactivated member's row offers Remove (Owner only, confirmed, naming the person and the branch). They leave the list and every staff read; their history still names them. Inviting the same email and role again brings the same row back.
  - Y19's admin "Sign out everywhere"/ban has its writer ready (`endEverySession`, notice "You were signed out by the platform administrator").
- Decisions taken (D-Y02): see `docs/00-master-product-spec.md` §5.1 "Y-batch" — D-Y02 (1)–(10). The choices this prompt left open, in short:
  1. Sign-in time = the **earliest** `amr` timestamp, compared in whole seconds (`amr`'s precision); a token with no readable sign-in time is refused once a cut-off exists, unless it is the kept session.
  2. The cut-off is checked in `getAppIdentity` (it already has the `User` row: zero extra queries without a cut-off); signing out needs a route handler (`/[locale]/auth/session-ended`), because a Server Component cannot clear cookies. The route re-checks, so a link to it signs nobody out.
  3. "Sign out other devices" still also calls Supabase scope "others" (real revocation of the refresh tokens); since that clears the other browser's cookies before any page runs, the **proxy** labels such a session from its stored token (`endedByCutoff`) — one read, only on that refusal — and sends it to `/login?reason=`.
  4. The login notice's reason is the latest `user.sessions.cutoff` audit row's `trigger` (no extra column); every cut-off is audited centre-less, ids and enums only.
  5. "Sign out of all other devices" asks no password (it only removes the person's own other sessions), is rate-limited with the account limits, and refuses when the session id is unreadable (it would otherwise cut this device too). The password form's "others could not be signed out" warning was removed — the cut-off now guarantees it.
  6. The `ACCESS_CHANGED` notice is written by comparing the person's real reach (`resolveCenterRelations`) before and after the change, inside its transaction, one notice per branch that differs (`withAccessNotices`). Writers: role change, activate/deactivate, branch grant **and** grant revoke, the teacher's activate/deactivate and delete. Activation and grants (gains) notify too ("Your role at … is now …"). Removal writes none (deactivation already told them). Its payload `{ centerId, access }` needed the payload CHECK widened for exactly that key and kind (replaced under the same name).
  7. Audience `self`: the notice is always visible to its own person (a relation re-check would hide "you no longer have access" exactly when it matters). Opening it leads to the hub. Toasting does not mark it read.
  8. The toast travels by the **proxy**: layouts don't re-render on a client navigation and nothing may poll, so the proxy (already verifying the session per request) flags unseen notices in a 5-minute non-httpOnly cookie, with an httpOnly high-water mark; the root layout's `AccessNoticeToasts` turns the flag into toasts and clears it 1.5 s after they are shown. Prefetches never use up a flag. The sentences come from a **route handler** (`/api/access-notices`), not a Server Action: an action posts to the current page, and the page that flags a lost role is the one that redirects, so its answer came back as the redirect. A page Next is redirecting away (its streamed `__next-page-redirect` meta) does nothing, so the toast shows on the destination rather than on a document about to be replaced.
  9. A stale active-branch cookie now goes to `singleExperienceHome` (resolving at that branch when the landing is one staff branch, to avoid a redirect loop); a person with no relation left goes to `homeWithoutBranch` (parent portal, workspaces, else the hub) instead of always the hub.
  10. A Server Action posted from a page loaded before the change is still refused with its own message (server-side, fail closed); the notice shows on the next navigation. Not changed per action.
  11. Remove deletes the member's branch grants; refuses a TEACHER row, one's own row, an active member, an Owner row without `center.ownership.manage`, and the branch's last active Owner; every staff-screen action treats a removed row as not found. The new CHECK `Membership_removed_inactive_check` backs "removed ⇒ inactive". Re-invite: `acceptInvitationMembership` clears `removedAt`/`removedBy` as it reactivates.
  12. The (de)activation write moved into `setStaffMembershipActive` (`lib/db/staff-membership.ts`) so the seed uses the real writer; every new transaction uses `WRITE_TRANSACTION_OPTIONS` (the default 5 s timed out over the Cairo → Frankfurt link once the reach is resolved twice inside it).
  13. Remove's success toast is raised from the action's own callback (a `useTransition`), not the row's `useActionFeedback` hook: the re-render that delivers the result also removes the row, so the hook unmounted before it could speak (found by the e2e).
- Migration: `20261129120000_y2_session_cutoff_staff_removal` — `User.sessionCutoffAt`/`sessionCutoffKeepId`, `Membership.removedAt`/`removedBy`, `NotificationKind.ACCESS_CHANGED`; hand-written `Membership_removed_inactive_check`, and `Notification_payload_ids_only_check` dropped and re-added under the same name to allow `access` for `ACCESS_CHANGED` only (the kind compared as text, so the new enum value is not used in its own transaction). The generated diff held no `DROP INDEX`. Applied to staging and dev.
- Seed: `receptionist.former@<domain>` (Sameh Adly), a RECEPTIONIST at Downtown, created then deactivated through `setStaffMembershipActive` (its audit row and one `ACCESS_CHANGED` notice with it), resumable (a run that finds it inactive leaves it). `byRole` skips a deactivated member. `seed:verify` checks it is listed (not removed), inactive, resolves no branch and has one notice; `docs/dev-accounts.md` regenerated (`npm run seed:docs`). The seed was not run.
- Checks run: `npx tsc --noEmit` -> pass; `npx eslint .` -> pass; `npm run check:design` -> pass; `npm run check:rtl` -> pass; `npm run check:public` -> pass; `npx prisma validate` -> pass; `npm run check:gate-fixtures` -> pass. `check:security` (staging) -> run 1: F2 and the new Y2 pass; SEC-42 failed (its static regex wants `tx.membership` after the claim in `acceptInvitationAction` — fixed by passing `tx.membership` to `acceptInvitationMembership`; the assertion untouched), SEC-13 failed on a 20 s transaction timeout, SEC-11 on its window; run 2: everything passes **except SEC-11** ("two instances share one budget: 40 of 50", "the 21st lookup is refused") — a window-edge timing flake: its 50 sequential round trips from Cairo outlast the 20 s margin, so the minute window rolls (40 = 20 per window); `lib/rate-limit.ts` and `lib/db/identity.ts` are untouched (the gate's own comment at the 21-lookup loop records the same flake). `check:permissions` (staging) -> pass, including the new part 9. E2E (staging, en-1280, `e2e/account.spec.ts`, port 3005): both journeys pass against the final code — "Sign out of all other devices" passed on eight runs (once failing only in the fixture's teardown when the staging pooler was unreachable), and "demote → deactivate → Remove" passed on the last run (`-g demoted`, 20 passed incl. setup). Getting there found and fixed four real defects: the proxy cleared a revoked session's cookies before a page could say why (fixed: `endedByCutoff`); the default 5 s transaction timeout; the toast's sentences fetched by a Server Action that the redirecting page answered with its redirect (fixed: `/api/access-notices`, plus skipping a page Next is redirecting away); and Remove's toast lost with its unmounted row. Spec-side fixes: the role select is a Base UI combobox (`choose`), toasts are watched from before the click (an info toast lives 5 s), and the journey gets `test.setTimeout(10 min)` (~20 s per write from Cairo). The very last full-spec run did not reach the spec: the shared setup's sign-in of `manager.downtown` was answered "Wrong email or password" after ~200 sign-ins from this IP today — most likely Supabase's auth rate limit (the sign-in action maps every refusal to that message); no seed password is touched by this prompt. Afterwards `e2e:clean-users` (staging) removed 2 leftover e2e accounts. Not run: `check:all`, the full e2e suite, `seed`/`seed:verify` (batch rule — once, at the end); `check:notifications` (its expected-kinds list gained `ACCESS_CHANGED`; it runs in the final `check:all`).
- Assertions changed:
  - `scripts/notifications-check.ts`: the hand-written `EXPECTED_KINDS` gains `ACCESS_CHANGED`, "eleven" -> "twelve" (a kind was added; the one shared list).
  - `scripts/security-check.ts`: F2's `callerFor` passes a `sessionId` (the new required field); a new F2 step (the password change sets the cut-off); a new `Y2` block. Within this session, the Y2 block's own static step was widened from two files to three when the proxy started labelling sessions Supabase ended. No existing assertion changed meaning.
  - `scripts/permissions-check.ts`: a new part 9 (Remove, removed members, re-invite, notices); its cleanup now deletes the two centres' audit rows (append-only opt-in) before deleting them. No existing assertion changed.
  - New `e2e/account.spec.ts` (two `@write` journeys on throwaway sign-ups). No existing e2e assertion expected an error page after a membership change, so the OLD -> NEW list's e2e line had nothing to change.
- Docs changed: `docs/00` (§4.6, §5.1 M12 note, R9 note, D-Y02, Y-batch "delivered"), `docs/01` (User, Membership, Notification), `docs/02` (§2 tree, §3, §6), `docs/03` (Y2 entry), `docs/04` (§11.20, §11.31, §14.2, §14.6), `docs/dev-accounts.md`, `docs/batch-Y-log.md`.
- Manual checks (EN, then AR; 375px and 1280px):
  1. Sign in as one account in two browsers. In A: Account → Sign-in & security → **Sign out of all other devices** → confirm → toast. In B, click anything: B lands on sign-in with the one-line notice; A keeps working. Sign in again in B: it stays signed in. At 375px the card stacks under Password and the button is full width; in Arabic the notice and dialog read right-to-left.
  2. Change the password in A with "Sign out other devices" ticked: B's next click shows "…because this account's password was changed".
  3. As `owner.center60`, demote `manager.downtown` to Receptionist while the manager has Settings open in another browser. The manager's next click lands on the Dashboard with "Your role at Center 60 — Downtown is now Receptionist"; the bell has the notice. Restore the role afterwards.
  4. Deactivate a member who is signed in elsewhere: their next click lands on their own home (hub/onboarding) with "You no longer have access to …" — no error page. Revoke a branch grant from a granted manager who has that branch active: same.
  5. Users & roles at Downtown: `receptionist.former` shows **Activate** and **Remove** (Owner only; a Manager sees no Remove). Remove → the dialog names "Sameh Adly" and "Center 60 — Downtown" → the row goes. Its past audit entries still name them. Invite `receptionist.former@…` as Receptionist again and accept: the same person is back, active.
  6. Arabic at 375px: Remove + Activate share one row of two buttons; the dialog is a full-screen sheet.
- For review:
  - **Prisma in the proxy.** The proxy now does one indexed read per signed-in page request (the access-notice flag) and, only when Supabase refuses a session, one more. It is Node runtime (Next 16), compiled and served fine in dev; please watch the first Vercel build/deploy and the per-request latency.
  - **Staging latency.** From Cairo, a role change takes ~20 s end to end in dev (two reach resolutions inside the transaction, then the page re-render); production runs beside the database. If it is slow on Vercel too, `withAccessNotices` can move its "before" read out of the transaction (it is informational).
  - **The dev server** stopped on a Next.js upgrade notice on its first launches (as in Y1); the e2e runs used a dev server started through `node scripts/with-env.ts --staging --exec npx next dev` (verified on staging by its CSP origin). An earlier `npm run dev` with only `KAYEDU_ENV=staging` read the dev project's `.env` — it was stopped after serving one GET of `/en/login`; nothing was written.
  - **Sign-up rate limit**: the e2e retries hit the 10-an-hour sign-up limit on this IP once; the final run waited for the next window.
  - A Server Action as the **very first** click of a device that was signed out elsewhere gets a plain sign-in page (no reason): the proxy does not redirect action posts. The next navigation is the common case.
  - **Order of runs.** `check:security` and `check:permissions` last ran before four later fixes (the proxy's `endedByCutoff`, `/api/access-notices`, `WRITE_TRANSACTION_OPTIONS` on the new transactions, Remove's toast). None changes what those gates exercise except the Y2 static step (widened to the three files that call `isSessionCutOff`, verified by grep); the static list passed after them, and the e2e exercised them. The final `check:all` will re-run both.
