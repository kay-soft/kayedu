# UI2: the four approvals from last night, and the sign-up security fix

- **MODEL:** Opus
- **EFFORT:** high
- **ID:** UI2
- **Branch:** `ui-overnight`. Run after LOGO1 is committed. If the working tree is not clean, stop and say so.

## READ FIRST
`CLAUDE.md` (rules 4 and 7), `docs/batch-AA-rules.md`, `docs/12-ui1-security-and-function-check.md`, "Needs your approval" in `docs/batch-UI-log.md`, `docs/00-master-product-spec.md` §5.1 D-Z13 and D-AA9-8, `lib/db/account-link.ts`, `lib/auth/identity-link.ts`, `lib/auth/auth-config.ts`.

## GOAL
Nobody can take over a person's records by signing up with a phone or email that someone else typed on a branch's record. The two out-of-date checks pass again.

## DECISIONS (all four are approved by the founder)

**D-UI2-1 Sign-up linking is stricter.**
- A phone or email on a branch's record links a sign-up only when **every** record that person has is at that one center. Count student profiles, memberships, workspace profiles and anything else attached to the person, active or not.
- Otherwise only the person's own `User.phone` or `User.email` counts.
- Check also that staff of one branch cannot change a shared person's own `User.phone` or `User.email`. If they can, close that too, because it would reopen the same hole.
- Take the decision inside the linking transaction, so a record added at the same moment cannot slip past it.
- When nobody is linked, the person gets a normal new account, and nothing says that a record exists.

**D-UI2-2 The phone link is off in production until M20 sends codes.**
- Add `SIGNUP_PHONE_AUTOLINK`, built exactly like `PARENT_PHONE_AUTOLINK`: "true" or "false"; when it is not set, on everywhere except a production deployment.
- With it off, a phone links nobody at sign-up. The email link stays, under the confirm-email rule. Staff can still link by hand from the person's page.
- Add it to the env example files, `docs/deploy-vercel.md` and the M20 checklist in `docs/00` §2.1.

**D-UI2-3 and D-UI2-4 The two out-of-date checks.** Apply the text proposed in the log, and nothing wider.

**D-UI2-5 The three small problems in `docs/12`.** Fix each one whose fix is small and makes a rule stricter. For any other, write in the log what it needs.

## OLD -> NEW assertions allowed
1. Sign-up linking: "a phone or email on any branch's record links the sign-up" -> "only when all of that person's records are at that one center; otherwise only the person's own phone or email".
2. The phone link: "always on" -> "off on a production deployment unless `SIGNUP_PHONE_AUTOLINK=true`".
3. `check:security` SEC-25: one waiting status and three request lists -> AA14's two waiting statuses and four lists. Each list must still be bounded.
4. `check:permissions`, `/teacher/approvals`: "the page needs the same permission as its menu item" -> "any teacher may open it, and without that permission sees only their own requests". Add an assertion that another teacher's request is never returned.

Nothing else. Propose any other change in the log.

## TESTS TO ADD
- The attack from `docs/12`: branch B adds a person of center A by email, changes the phone on its own record, and signs up with that phone. The new login must **not** become that person. Do the same with the email. Prove that it fails on the old code first.
- A person with records at one center only still links, with the switch on.
- With the switch off: the phone links nobody, and a confirmed email still links.
- A person who already has a login is never relinked.

## MIGRATION
None expected. If one is needed, follow `docs/batch-AA-rules.md`.

## CHECKS
`tsc`, `eslint`, `npm run build`, `check:design`. Run `check:security`, `check:permissions`, `check:people` and `check:parent` on a **throwaway local Postgres** only. Do not run `check:all`, e2e, a seed or a wipe. Update any e2e step that these decisions make stale, and list it as not run.

## NOT IN THIS PROMPT
The `npm audit` warnings need major version upgrades and get their own prompt. In the log, list for each one: the package, what it affects in KayEdu, and the version that fixes it.

## DOCS
`CLAUDE.md` rule 4, `docs/00` (§2.1, §5.1 D-UI2, and D-Z13 marked "Re-decided at UI2"), `docs/02` §3, `docs/03`, `docs/07`, `docs/12` (mark what is closed), and a UI2 section in `docs/batch-UI-log.md`.

## STANDING RULES
`docs/batch-AA-rules.md` applies. Never weaken a guard. Never reset a database. Stage the changes. Do not commit or push.

## DONE WHEN
The attack test failed before the fix and passes after it, the four gates pass on the local database, the docs match the code, the changes are staged, and a commit message is printed: `fix(auth): stricter sign-up linking, phone link off in production`.
