# 12: Security and function check (UI1)

- **Date:** 25 December 2026, on the branch `ui-overnight`
- **How:** by reading the code added since the last audit (`docs/07-security-audit.md`), by direct requests to a local server on the **staging** database with the seeded accounts, and by gate cases on a throwaway local Postgres
- **Updated at UI2 (25 December 2026):** items 1 to 4 are **closed**; item 5 is partly closed. Log: `UI2-log.md`.
- **In one line, as found:** two ways to take over a person's record were open and needed the founders' decision before real centers. Three problems were fixed tonight. Branch separation, permissions, money rules and exam answers held in everything that was tried.

## Found, worst first

### 1. High: a branch can take over a person that another center registered — CLOSED at UI2

**Closed (D-UI2-1)**, as proposed below, by phone and by email; the attack is now a test, `check:security` UI2-LINK. **One variant was left for the founders (D-UI2-7), and GO3 closed it (D-GO3-3):** a branch that registers the person *first* with its own phone. A phone now opens nothing by itself, and the question it asks is about the one record the number is written on: that branch is offered its own record back, never center A's. Both are tests in `check:phone-match` and `check:security` UI2-LINK.

- **Where:** `lib/db/account-link.ts:64` (`contactWhere`) and `:89` (`findLinkTarget`); adding by email is allowed by `lib/db/identity.ts:56` (`isLinkableMatch`).
- **How it could be used.** Center A registered a teacher or student who has no login yet. A person working at center B adds the same person by their email. Center B now has its own contact details for them, which it may edit. The worker changes the phone or email there to their own, and signs up with it. The sign-up looks at the contact details of **every** branch, finds this person, and gives the new login **all** their records, center A's too: a teacher's classes, students and earnings, or a student's record.
- **Shown to work** on a local database. It needs a staff member who acts in bad faith and a person with no login. `account.link` is written in the audit trail.
- **Proposed fix.** A contact written on a branch's own record links a sign-up only when **all** of the person's records are at that one center. Otherwise only the person's own `User.phone` or `User.email` counts. This changes D-Z13, so it was not done tonight.

### 2. High until M20: a sign-up's phone is not checked — CLOSED on production at UI2

**Closed (D-UI2-2):** `SIGNUP_PHONE_AUTOLINK`, off on production until M20. **Since GO3** nowhere does a phone link by itself: the person is asked, center by center, and a stranger who only typed the number is asked nothing while phone codes are on.

**GO2 (D-GO2-9) built the missing check:** while phone codes are on, only a phone its owner confirmed with a code counts for anything, a typed one for nothing. They are on once the WhatsApp keys are set (`14-whatsapp-setup.md`). In test mode the code is on the screen, so it proves nothing: it must be off before real centers.

- **Where:** `lib/auth/identity-link.ts:181`, `lib/db/account-link.ts:89`.
- **How it could be used.** Anyone who knows the phone number on the record of a student or teacher with no login can sign up with that number and becomes that person. No code is sent to the phone.
- **Known:** D-Z13 accepts this until M20 sends WhatsApp codes. But the parent link has a switch that is off in production (`PARENT_PHONE_AUTOLINK`, `lib/auth/auth-config.ts:31`), and the student and teacher link has **none**.
- **Proposed fix.** The same kind of switch for this link, off in production until M20. Before real centers join, this matters more than anything else on this page.

### 3. Low: an open door for filling the log — CLOSED at UI2

**Closed (D-UI2-5):** 120 an hour per network (`errorReportPerIp`, on /admin/limits).

- **Where:** `app/[locale]/error-report-actions.ts:28` (`reportBoundaryErrorAction`).
- Anyone, also signed out, can call it as often as they like. It writes one short line to the server log each time, from a fixed list of values, and nothing else.
- **Proposed fix.** The same rate limit as the other public actions.

### 4. Low: the size of an uploaded Excel file is checked late — CLOSED at UI2

**Closed (D-UI2-5):** reading stops at the limit (`lib/body-limit.ts`).

- **Where:** `app/api/people-import/[kind]/route.ts:108`.
- The size is checked from what the browser says first. A request that hides its size is read in full before it is refused. It needs a signed-in staff member with the right to register people.
- **Proposed fix.** Stop reading at the limit.

### 5. Information

- **A premium teacher and a parent's phone.** A premium teacher may add a workspace student with any parent phone. Where `PARENT_PHONE_AUTOLINK` is on, the parent with that number then sees that child. It is off in production. **Closed at GO3B (D-GO3B-1):** they see the child in that workspace only, never at a branch or in another workspace. A teacher who types their own number learns nothing they did not type themself. Tests: `check:parent`, GO3B.
- **Teachers' phones on the Sessions page.** The page sends each teacher's branch phone to a receptionist, because the teacher picker searches by it (`app/[locale]/(center)/sessions/page.tsx:233`). A receptionist cannot open the Teachers page. **Closed at UI2:** the phone goes only to who may open it.
- **The Content-Security-Policy only reports** (`next.config.ts:51`). It does not block yet. In the backlog. **Closed at GO4:** it blocks.
- **Every page carries all the texts of its language**, about 400 KB before compression. No secrets are in them. It makes pages heavier on a phone. **Closed at GO4:** each area sends only its own.

### 6. `npm audit` (report only)

| | Critical | High | Moderate |
|---|---|---|---|
| Everything | 1 | 11 | 16 |
| What production uses | 0 | 5 | 2 |

- The critical one (`cross-spawn`) is in developer tools only.
- In production: `prisma`, `@prisma/config` and `effect` (its command line, not the running app); `exceljs` through `unzipper` (a fault in a way of reading files that KayEdu does not use); `uuid`; and `semver`.
- Most fixes in production need a new major version of a package. Do it as its own task, with the full test suite. The list, package by package, is in `UI2-log.md`.

## Fixed tonight

| Was | Problem | Fix |
|---|---|---|
| High | **"Link to an account" gave away another center's person.** Staff could give a login to a person whom another center also held, or reach a teacher of the same branch through their student record. Shown to work, then fixed. | `lib/db/account-link.ts:428` refuses when the person has any other record (D-UI1-9). New cases in `check:security` SEC-01. `7e0c7d9` |
| Medium | **A small Excel file could unpack to gigabytes** and stop the server. | At most 40 MB unpacked, measured before reading (`lib/xlsx-guard.ts`, D-UI1-10). New step `UI1-XLSX`. `7e0c7d9` |
| Low | The Link button told whether an account exists, without the limit the Find button has. | One limit covers both. `7e0c7d9` |
| Small | A teacher whose place at a branch had ended could still decline an old offer (SEC-44). | Refused (D-UI1-5). `9a62ea2` |
| Money | A form sent twice recorded two payments to a teacher, two expenses, or two stock movements. | One form, one record. `36b1de4` |

## What was tried and held

**Opening other people's pages** (about 1,600 requests, 10 accounts and signed out). Each account asked for every page of every other role, and for sessions, students, classes, teachers, receipts, slips, exams and workspaces of **another branch of the same center**, of **another center**, and of **another teacher**.

| Asked by | Result |
|---|---|
| Signed out, 166 private pages | 164 go to sign-in, 1 not found, 1 refused. None opened. |
| Receptionist, accountant, manager, teacher, teacher whose premium ended, assistant, student, parent, KayEdu admin | None of another branch's, center's or teacher's records opened. |
| Pages that do open for everyone signed in | Explore, the join pages, their own account, and the student and parent areas, which show only the person's own data. |

**Hidden data in pages.** Every page of every role was read as the browser receives it, without the texts. It holds the reader's own email, and contact details only where that role may see them.
- No branch cut or teacher share in any student, parent, teacher or assistant page. A premium teacher sees the 0% cut of their own workspace.
- No correct answer in a student's or a parent's page.
- No name of the person who graded, voided or recorded.

**Read in the code and found right:** the branch, permission, input check, limit and audit row of the 337 server actions, above all: accepting and declining offers, room availability, request terms, opening hours, class copy, approvals, student notes, signatures, assistants' requests, exams and grading, exam attempts, photos and covers, year decisions, family and workspace codes, changing a session's hours, session discounts, promotions, logo and photo addresses, sign-in confirmation, and where a sign-in may send you next.

## Functions, in the browser

| What | Result |
|---|---|
| Every menu link, for all 12 accounts, and Back | All work |
| Language and theme, on a page of each role | All work; the page and its filters stay |
| Typed text after a language switch, 13 long forms | Kept in all |
| Search, and next page | Work in the lists tried (students, users, sessions, classes, catalog) |
| Every pop-up opened and closed | All work, at three sizes |
| The main button of an empty form, about 150 forms | Every one answers beside its field |

**Found and fixed**
- A tapped link showed nothing until the next page came. It now shows a thin line at the top.
- An empty branch or teacher said "no longer available". It now says "This field is required".
- Six picture, workspace and lookup forms answered in the browser's language. They now answer in the page's.

**Worth knowing**
- Pages take 3 to 6 seconds here, because this computer is in Egypt and the staging database is in Frankfurt. The deployed app sits beside its database. It was not measured there.
- A student with unrated sessions cannot do anything before rating them all. This is on purpose, but it is the first thing they meet.

## Not checked

- **Nothing that records money was pressed.** Payments, voids, refunds, sales and settlements were read in the code and run in the local gates only.
- `check:all`, `gates:users` and the full e2e suite were not run, as agreed.
- The deployed site, its settings, and its rules at Vercel, Supabase and Cloudinary.
- Attacks with many requests at once, and password guessing.
- Emails, because sending is off.
- The database's own access rules (RLS) were not tested again. `docs/07` covers them.
- Pop-ups that need a rare state, for example an offer that ran out while it was open.
