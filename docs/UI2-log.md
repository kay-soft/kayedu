# UI2 log: the four approvals, and the sign-up security fix

- **Date:** 25 December 2026, on `ui-overnight`, beside the logo work
- **Brief:** `docs/UI2-approvals.md`
- **State:** built and checked on a local database. `npm run build` passes on `a11be1b`, after the logo was committed.
- **Migration:** none. **Reseed:** not needed.

## In short

- **The attack no longer works.** A branch can't type its own phone or email on a person that another branch also holds, sign up with it, and become that person.
- **On production, a phone links nobody at sign-up** until M20 sends codes. A confirmed email still links, and staff can still link by hand.
- **The two out-of-date checks pass again**, and three small problems from `docs/12` are fixed.
- **One variant was left open** and is now decided, see GO3 (`docs/GO-batch.md`): "Needs your approval" below.

## What a user will notice

- **On production, someone a branch already registered** who signs up with the same phone gets a normal, empty account. Staff open the person's page and press **Link to an account**, with the email the person signed up with. The new account shows no phone until then, because the branch's record holds it.
- **The sign-up form** promises "your account opens with your classes" only where the phone link is on.
- **What is KayEdu** now says: if a branch has registered you, ask it to link your account.
- **Link to an account, refused for a person at two branches:** the message now says to contact KayEdu. The old one said they could sign up with the contact on their record, which is no longer always true.
- **A receptionist** finds a teacher on Sessions by name, not by phone.
- **Staff who add a person** at the moment that person signs up are asked to check the form and try again.

## Decisions

- **D-UI2-1 to D-UI2-5:** as given in the brief.
- **D-UI2-6 (mine):** "that one center" is read as one **branch**. Branches are how records are separated, and Unlink and Link by hand already work that way. Someone at two branches of the same center links only by their own phone or email.
- **D-UI2-7 (decided, see GO3):** the variant below.
- **D-UI2-8 (mine):** when staff confirm "Use this person", the match is checked again while the record is being added. Otherwise a sign-up in between could receive the new record.
- **What counts as a record elsewhere:** student profiles, memberships, workspace profiles, classes, sessions, payouts, workbooks, requests and bookings, active or not. Also a staff role, an assistant link, or a child. A parent's link to a student does not count, or most students with a linked parent could not link.
- **Can staff change a shared person's own phone or email?** No. Every place that writes them was read. Only the person, the login itself, and Unlink or Link by hand do, and those two refuse a shared person. A test now fails if a new place appears.

## Needs your approval

**Decided, see GO3** in `docs/GO-batch.md`. The question, as it was asked:

**D-UI2-7: the branch that registers a person first.** When a branch registers someone new, the phone it types becomes the person's own phone. If it types **its own** number with the person's real email, and another center later adds them by that email, that number still opens both centers' records. Tried on the local database: it works where the phone link is on. It can't happen on production while the switch is off, but a WhatsApp code would not stop it, because the number really is the attacker's.

- OLD: the person's own phone always links.
- NEW (proposed): for a person at more than one branch who has never signed in, the phone links only if **every** branch's record of them has that same phone.
- The cost: some people at two branches would need the email, or KayEdu, to link.
- Answer it before `SIGNUP_PHONE_AUTOLINK` is turned on at M20.

## The three small problems of docs/12

| Problem | Result |
|---|---|
| Error reports could fill the server log | Fixed: 120 an hour per network, adjustable on /admin/limits |
| The size of an Excel upload was checked late | Fixed: reading stops at the limit |
| Teachers' phones sent to a receptionist on Sessions | Fixed: sent only to who may open Teachers |

Left from item 5, with what each needs:
- **A premium teacher typing any parent phone:** needs the WhatsApp code of M20. The parent link is off on production until then.
- **The content security policy only reports:** already on the M20 list; needs a browser pass over every page.
- **Every page carries all texts:** needs the texts split by area. Speed, not security.

## Tests

**Before the fix**, on the old code, 10 of the new cases failed: the attack by phone, by email and on a student; a record elsewhere as an ended membership, a sister branch, a workspace and a class; a record added at the same moment; and the two cases with the switch off. The cases that should still link passed. **After the fix, all pass.**

**On a throwaway local database, final code:**

| Gate | Result |
|---|---|
| `check:security` | 91 passed |
| `check:permissions` | 149 passed |
| `check:people` | 240 passed |
| `check:parent` | 132 passed |
| `check:account`, `check:approvals`, `check:notifications`, `check:teacher-portal`, `check:class-creation` | all passed |
| `check:enrollment`, `check:workspaces` | all passed, before only docs changed |
| `check:admin` | 404 passed, **4 failed**, the same 4 as on the last commit (below) |

`tsc`, `eslint`, `prisma validate`, `check:design`, `check:rtl` and `check:public` pass.

**Not run:** `check:all`, e2e, any seed. `npm run build` was run later and passes on `a11be1b`. **e2e steps made stale:** none found. `e2e/claim.spec.ts` "by phone" needs the switch on, as it is on staging.

## Assertions changed

1. `check:security` SEC-25: one waiting status -> `PENDING` and `AWAITING_TEACHER`; three lists -> four, each still limited to one page. (Approved)
2. `check:permissions`: `/teacher/approvals` is left out of the general comparison and has three checks of its own. One proves that another teacher's request is never returned. (Approved)

New: `check:security` UI2-LINK, UI2-SWITCH and UI2-SMALL.

## Found on the way

- **`check:parent` was already failing** on the last commit. AA14's test paid a student again after a void without checking them in first, which the product requires. I added that step to the set-up. No assertion changed.
- **`check:admin` was already failing** on the last commit, in 4 places, all in the Users list. They search for `watchc`, the middle of a word, and for part of an email without `@`. AA14's search rule (D-AA14-1) finds neither, so the tests look out of date. Proposed: search from the start of a word, and use an email with its `@`. **Approved and done in GO1.** One correction: `watchc` is the start of the test's surname "Watchcase", not the middle of a word. Only the emails were wrong.

## Packages with warnings (`npm audit`, not changed)

*Handled in GO1: what was updated and what is left is in `docs/batch-GO-log.md`.*

**In production** (5 high, 2 moderate):

| Package | What it affects in KayEdu | Fixed in |
|---|---|---|
| `exceljs` 4.4.0 (high, through the next two) | Import from Excel and its templates | No fixed release. npm offers 1.7.0, an old version: don't |
| `unzipper` 0.10.14 (high) | A way of reading Excel files that KayEdu doesn't use | after 0.12.4 (latest is 0.12.5), by forcing the version under `exceljs` |
| `uuid` 8.3.2 (moderate) | Used inside `exceljs` | 11.1.1, by forcing the version under `exceljs` |
| `prisma` 6.19.3, `@prisma/config`, `effect` 3.21.0 (high) | The database command line, not the running app | `prisma` 8.0.1 (major) |
| `semver` 7.8.5 (moderate) | Used inside `sharp`, for images | 7.8.6, **no major upgrade needed** |

**Developer tools only**, none in the running app. npm says each can be fixed without a major upgrade:

| Package | Comes with | Fixed in |
|---|---|---|
| `cross-spawn` (critical) | `eslint`, `shadcn` | 7.1.0 |
| `shadcn`, `@shadcn/registry`, `ts-morph`, `@ts-morph/common` | the component command line | a `shadcn` release after 4.23.0 |
| `zod` 3.25.76 (the app itself uses 4.6.7) | `shadcn` | 4.6.6 |
| `undici` | `shadcn` | 7.30.1 |
| `body-parser` | `shadcn` | 2.4.0 |
| `systeminformation` | `shadcn` | 5.33.16 |
| `hono` | `shadcn` | after 4.13.24 |
| `@hono/node-server` | `shadcn` | 2.1.6 |
| `fast-uri` | `shadcn` | 3.1.9 |
| `qs` | `shadcn` | after 6.16.0 |
| `postcss-selector-parser` | `shadcn` | 7.1.8 |
| `minimatch` | `typescript-eslint`, `shadcn` | after 11.0.7 |
| `typescript-eslint` and its four parts | `eslint` | after 8.72.2 |
| `semver` 6.3.1 | `eslint`, `shadcn` | 6.3.2 |

## Manual checks (staging, English and Arabic, 375 and 1280 wide)

1. Register a student at one branch with a new phone. Sign up with that phone. Expected: the student's portal opens with their class.
2. Register a teacher at a branch of center A with an email. At center B, add the same email and choose "Use this person". Change the phone on B's record to a new number, and sign up with it. Expected: an empty account, and no word about a record.
3. Set `SIGNUP_PHONE_AUTOLINK=false`, restart, and repeat 1. Expected: an empty account, and the phone's hint has no promise. Then link it by hand from the student's page, by email.
4. As a receptionist, open New session and find a teacher by name.
5. Import a filled Excel template of students. Expected: the preview, then the import, as before.
6. As a teacher whom no branch lets approve students, open Approvals. Expected: only your own requests.
