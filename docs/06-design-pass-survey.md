# KayEdu — Design pass survey (R10a)

> Written **before** any R10a code change, from the code as it stood at `c27448c` — not from the docs. Each entry says what was wrong visually and, in the last line, what R10a did about it. Entries marked **R10b** belong to the second design pass (add-student / add-teacher dialogs and the class, session, teacher and student detail pages). Their "wrong now" text was written **before** any R10b code change, from the code as it stood at `ea7f645`; the closing **R10b:** line of each was added when the pass was done.
>
> `npm run check:design` asserts that every `page.tsx` under `app/[locale]` has an entry here.

## What the survey found overall

Several things the R10a brief lists as broken had **already been fixed** by earlier presentation work, and were confirmed fixed rather than redone:

| Brief's known problem | State at `c27448c` |
|---|---|
| Analytics filter bar: raw native `<select>` | **Already fixed** — `TeacherFilter` used the shared `Select`. |
| Analytics filter bar: three date affordances | **Already fixed** — one `DateFilter` trigger. (Its label was inline, though, so the bar had no shared baseline — see below.) |
| Orphaned KPI row | **Partly** — `StatGrid` chose columns per count, but a **3-card row left one tile alone on its second line at 640–1023px** (`sm:2 → lg:3`), and the 5-card row did the same at `lg`. This is the orphan. |
| Weak login / register | **Partly** — a two-column layout and `Field`s existed; no password toggle, cards drew their own padding, and the four auth screens each hand-rolled a different `Card`. |
| Bare Approvals empty state | **Partly** — an icon/title/hint existed, but no way forward from it. |

And things that were genuinely wrong:

1. **The language control was a two-segment track** (`LocaleSwitcher`), and its links were `href={pathname}` — **the query string was dropped on every switch**. A filtered Analytics view or a `?next=` return path was lost.
2. **Three places hand-drew a centre initial with `name.trim().charAt(0)`** (teacher dashboard, teacher "Find a branch" card, admin centres grid) — the exact bug `lib/initials.ts` was written to fix. They disagreed with the sidebar for any centre named `مركز …` / "… Academy".
3. **Semantic colours used as decoration**: `StatCard accent="success|warning|danger|info"` painted a green/amber/red/blue top border on "Live now", "Not started", "Expenses", teacher KPIs, etc.
4. **Double padding**: `Card` already pads 16px top and bottom, and ten `CardContent className="… pt-6"` added 24px more — the "large gap" between a card border and its first row (dashboard Today's sessions, Analytics tables, admin, teacher settlements, student reservations).
5. **Nine copies** of the list-header `<li>` class string, drifting.
6. **One disabled nav item with a "Soon" badge** (`/teacher/analytics`).
7. **Bare muted-text empty states** in six places (`<p className="text-sm text-text-muted">`).
8. **Unstyled header links**: the dashboard's "View all sessions" and the admin centres grid's "Open" were bare `text-brand hover:underline` links floating in a header.
9. **Sidebar had no sections** — twelve items in one run — and the mobile drawer had a blank row above the brand with a loose close button.
10. Two scrims hand-coloured with `bg-slate-900/50` instead of the sidebar token.

A note on the sidebar-initial complaint: the sidebar, the header label and the branch switcher **already take the same `brand.name`**, and the avatar is the shared `BrandAvatar`. The initial skips a leading generic word (`مركز`, "Academy") **by recorded design** (`lib/initials.ts`, docs/04 §5 "Avatar"). The screens that really disagreed were the three `charAt(0)` ones above — fixed, and gated.

---

## Shell (not a page)

### `components/shell/app-shell.tsx` (sidebar, header, drawer)
Twelve nav items with no grouping; drawer opened on an empty row with a detached close button; header carried `LocaleSwitcher` (segmented track, query lost). **R10a:** nav grouped (Front desk / Academics / Money) with headings, hairlines on the icon rail; close button moved onto the brand row; `LocaleToggle`; scrim on the sidebar token.

**T1:** the nav list wears `scrollbar-sidebar`; the header's start cluster (toggle, switcher) sits at the main column's start edge instead of centred on `content-shell`; under Whole Management the brand and the switcher name the organization (`brandFromRollup`), Reception / Sessions / Approvals render as `RollupNavItem`, and `RollupNotice` names the branch whose data a page shows. See 04 §11.1, §14.3. **T6:** every item but Analytics is a `RollupNavItem`, `RollupNotice` is removed, and every centre page but Analytics renders `PickBranchScreen` under a roll-up (04 §11.1).

**F2:** the user menu gains **Account settings** (a `UserCog` row, 44px, above Sign out) in every experience. Each experience's shell data moved out of its layout into a frame builder (`(group)/*-shell.ts(x)`: `centerShell()` …); the layout and `/account` both render `<AppShell {...frame.props}>`, so the account page wears the shell of the experience it was opened from.

### `components/shell/nav.ts` / `nav-item.tsx`
`teacher/analytics` was `disabled: true` with a "Soon" pill. **R10a:** removed (see "Removed nav items" in the R10a summary).

---

## Auth (route group `(auth)`)

### `app/[locale]/(auth)/login/page.tsx`
Own `Card` with `p-2 sm:p-4` plus `CardHeader` — heading was 20px, spacing different from register. No password toggle (in the form). **R10a:** `AuthCard`, `PasswordField`, divider above the register link. **Z14:** a quiet **What is KayEdu?** link (info icon, 44px) under the card (`AboutKayEduLink`).

### `app/[locale]/(auth)/register/page.tsx`
Same as login; two password fields with no visibility toggle. **R10a:** `AuthCard`, `PasswordField` ×2. **Z14:** **What is KayEdu?** under the card, as on sign-in — not when opened from a staff invitation.
**F4:** the form opens with **I'm joining as** — three radio cards (Student / Parent / Teacher, required; Parent pre-ticked from a join link) — above the name fields; one column on a phone, three from `sm` (docs/04 §11.23).
**T7:** the optional **Phone** field is gone (it was stored nowhere and matched nowhere since F3); the form is intent, name, email, password, confirm password. A contact phone lives only in Account settings.

### `app/[locale]/(auth)/invite/[token]/page.tsx`
Two hand-built `Card`s (invalid / valid) with a third spacing. **R10a:** both on `AuthCard`.

### `app/[locale]/(auth)/account-pending/page.tsx`
**SEC-2a (new).** Where a login with no app user yet lands — a pending account claim, an unconfirmed email, or an email held by another account. Built on `AuthCard` like its siblings: the heading and description name the reason, an amber notice says what to do next, and a full-width-on-phone outline Sign out button. Nothing on it names the matched record.

### `app/[locale]/(auth)/family/join/page.tsx`
**F3 (new).** Where a parent accepts a code; open to guests. `AuthCard` (title "Link your child", one-line description), then "Signed in as {name}" when signed in, the code field (LTR, monospaced, upper-case, `one-time-code` autofill, hint "Capitals and the dash don't matter") and **Link my child** (full width on a phone, `w-fit` from `sm`). A guest gets an info notice and **Sign in** / **Create a parent account** instead of the submit, both returning here with the code kept in the tab. A signed-in student account gets the refusal up front, with Sign out. A refusal is a `FormMessage` above the field; success toasts and lands on the parent portal.

### `app/[locale]/(auth)/assistant-join/page.tsx` — **W7a (new)**
Where any account redeems an assistant code; open to guests. `AuthCard` (title "Join as an assistant"), "Signed in as {name}" when signed in, the code field (LTR, monospaced, upper-case, `one-time-code`, hint "12 letters and numbers") and **Continue** (full width on a phone). Continue writes nothing: it swaps the field for a bordered confirmation — "Become {teacher}'s assistant?", the preset, the permission list with a check per line, a note that the teacher can change or remove it — with **Cancel** and **Confirm** (stacked full width at 375px, end-aligned from `sm`). A guest gets an info notice and **Sign in** / **Create an account**, both returning here with the code kept in the tab (never in a query). One `FormMessage` above the field for any refusal; success toasts and opens the assistant experience. `04-design-system.md` §11.36.

### `app/[locale]/(auth)/workspace-join/page.tsx` — **W10 (new)**
Where any signed-in account redeems a teacher's private-class share code (D-W43); open to guests. `AuthCard` (title "Join a private class"), "Signed in as {name}" when signed in, the same code field as `/assistant-join` (LTR, monospaced, upper-case, `one-time-code`, hint "12 letters and numbers") and **Continue** (full width on a phone, 44px). Continue writes nothing: it swaps the field for a bordered confirmation — "Join {teacher}'s private classes in “{workspace}”?", "Nothing is linked until you confirm", a muted note that the teacher sees only that the record is linked — with **Cancel** and **Confirm** (stacked full width at 375px, end-aligned from `sm`). A guest gets an info notice and **Sign in** / **Create an account**, both returning here with the code kept in the tab (never in a query). One `FormMessage` above the field for every refusal (one generic line for an unknown, expired, used or revoked code); success toasts and opens the student calendar. A ghost **Back** to the hub. `04-design-system.md` §11.37.

### `app/[locale]/(auth)/join/[token]/page.tsx` — **AA10 (new)**
**ADD6:** a link to a teacher's class at a branch opens here too: who, which class, which branch, who gets what, **Join** (docs/04 §31.3).
A workspace registration link (D-AA10-5 … D-AA10-9); open to guests. `AuthCard`. Signed out: **Sign in** (primary) and **Create an account** (outline), full width, both returning to the link through `next=`. Signed in: "Signed in as …", a `bg-surface-subtle` panel with the class or session, the workspace's colour dot and name "· with <teacher>", a two-column fact list and "Registering is free. You pay the teacher at the session"; a session has one **Register**, a class two 44px radio cards (**Enroll in the class** / **Just this one session**, with a **Session** select). One `FormMessage` for every refusal (one line for an unknown, expired or revoked link). `04-design-system.md` §11.63.

### `app/[locale]/(auth)/forgot-password/page.tsx` — **GO2 (new)**
"Forgot password?" from the sign-in screen; open to guests. `AuthCard` with one field (a phone, an email, or either, by what works on the deployment) and **Continue**. By email it ends in an info panel ("Check your email"). By phone the same card goes on to the 6-digit code and the new password twice, with **Ask for another code** (outline) below. **FIX2:** the time left before another code, **I already have a code**, and **Use another number or email**. An account unused for 60 days ends in an info `FormMessage` that a link went to its email too. With neither way available: one info line, no field. A ghost **Back to sign in** closes every state. The answer never says whether an account exists. `04-design-system.md` §21.

### `app/[locale]/(auth)/reset-password/page.tsx` — **GO2 (new)**
Where an emailed reset link ends: `AuthCard` with the new password twice and **Save and continue**. A visit no fresh link opened gets an amber notice and **Ask for a new link**. `04-design-system.md` §21.

### `app/[locale]/(auth)/confirm-phone/page.tsx` — **GO2 (new)**
"Confirm your phone", after sign-up or from Account. `AuthCard`: the number (LTR), **Send code**, then the code field, **Confirm** and **Send a new code**; below a rule **Skip for now** with "You can confirm it later in Account" and **Wrong number?**, or **Back to Account** when it was opened there. In test mode an amber box, "Test mode: no message was sent", shows the WhatsApp message with its code and **Use this code**. **FIX2:** the time left before the next code, also after a refresh. `04-design-system.md` §21.

### `app/[locale]/(auth)/your-centers/page.tsx` — **GO3 (new)**
"Is this you?", after the phone is confirmed, and from the home card, the bell and Account. `AuthCard`: one bordered row per record — the branch's name, then the name on its record (a teacher's with a neutral **Teacher** badge) — with **That's me** (primary) and **Not me** (outline) side by side at 44px; Not me asks "Are you sure?" first, and a child's own record asks once more before That's me. Under the list, one line about brothers and sisters. "Send your new number to your centers?" with **Send it** / **Don't send** is a second section below a rule, or the whole card when nothing else is asked. **Answer later** (ghost) closes it. Nothing left: it goes on by itself, or an `EmptyState`. **GO3B:** a parent reads "Is this your child?" with **My child** and **Not mine**; a parent who also studies gets three buttons. `04-design-system.md` §22.

### `app/[locale]/(auth)/select-center/page.tsx`
Branch cards had hover but **no selected state** — the branch you are already in looked like the others — and the "Whole Management" card was always brand-tinted, even when not selected. **R10a:** `AuthCard`; the active branch/roll-up gets a brand outline, tint and a check (not colour alone); idle cards share one hover state.
**F3:** the empty state gains a third start, **I'm a parent: link my child** (to `/family/join`); a staff member or teacher who is also a parent gets a ghost **Your children (parent view)** link under their branches.
**F4:** the three starts are ordered by the person's sign-up intent (theirs first and highlighted); no intent keeps the old order and emphasis.

---
**W8b:** a pending workspace invitation (D-W39) shows as a card above the choices — an amber-tinted `article` with an Invitation badge, "<teacher> invited you to their private classes in “<workspace>”", one line of what Confirm does, and **Cancel** (outline) / **Confirm** (primary), 44px, full width and stacked below `sm`; Cancel turns the card into a one-line "You declined…" status in place, Confirm opens the student calendar. While one is pending the hub no longer skips straight to a single experience.
**W10:** a last choice card, **Join a private class** ("Have a code from a teacher? Enter it here"), in the idle choice style with a graduation-cap mark and the chevron, opening `/workspace-join` (D-W43).

**BUG8 (note 37):** the "Is this you?" cards name a private class too: the workspace, "With <teacher>" and a **Private class** badge.

## Restricted (route group `(restricted)`, Y19)

Both pages render in the signed-out frame (`AuthFrame`) with the language toggle only; `AuthCard` carries the heading, so they are `PageHeader`-exempt like the auth screens (`check:design`). The group has its own `error.tsx` and `not-found.tsx`.

### `app/[locale]/(restricted)/account-suspended/page.tsx` — **Y19 (new)**
"Your account is suspended": the reason in a red block with a `Ban` icon, "Contact KayEdu…", and an outline full-width **Sign out**. One column at every width, 44px. `04-design-system.md` §11.50.

### `app/[locale]/(restricted)/change-password/page.tsx` — **Y19 (new)**
"Choose a new password": `NewPasswordField` with its live checklist, a confirm field (kept form), **Save and continue** full width and a ghost **Sign out**. One column, 44px. §11.50.

### `app/[locale]/(restricted)/accept-terms/page.tsx` — **GO1 (new)**
"Our terms have changed": links to both texts, the agreement box, **Agree and continue** full width and a ghost **Sign out**. One column, 44px. Shown only once a final text is published. docs/04 §20.

## Account (every experience)

### `app/[locale]/account/page.tsx`
**F2 (new).** Account settings, reached from the user menu (and the branch hub) by every signed-in role, rendered inside the shell of the experience it was opened from (`?from=`). `PageHeader`, then two `PageSection`s: **Profile** — one card (first/last name side by side from `sm`, contact phone LTR with its hint, preferred-language `Select`) and, below it, one read-only card per branch record ("How {branch} has you on file": role, local name, phone, "Ask the branch to update this"), two columns from `md`; **Sign-in & security** — Email and Password cards, side by side from `lg`, stacked below. Email shows the current address LTR and is read-only with an info notice until the override or confirmation is on. Password uses `PasswordField` ×3 and a `Checkbox` "Sign out other devices", ticked by default, in a 44px label row. Two named extension points between the sections render nothing until F3/F4 fill them.

**Y4 (density, docs/04 §15):** the page is `dense` and every section is a **grid of cards** — two columns from `lg`, three from `xl`. Profile: *Your details* takes two cells (first + last name, then contact phone + preferred language, paired by the card's own width), the Y3 *Default view* card and each branch's record fill the rest; Sign-in & security: Email, Password and Other devices side by side from `xl`; Study details, Teacher portal and Premium are one cell each instead of a full-width row. At 375px every card stacks.

**F4 (new section):** Account → **Study details** (a `PageSection` between Profile and Family, only for a student account): one card with the education-system → grade picker, a muted note that a branch's record is never changed, and **Save**.

**BUG8 (note 37):** **Records with your number** lists private classes beside centers, with the teacher's name.

### `app/[locale]/notifications/page.tsx`
**W1 (new).** The notification inbox (D-W12; docs/04 §11.31), reached from the bell's **See all notifications** in every shell and the hub, rendered inside the shell it was opened from (`?from=`, as Account settings). `PageHeader` (title + description) with **Mark all as read** in the action slot while anything is unread; one `Card` of whole-row 44px notice buttons (kind icon tile, sentence, relative time; unread bold + brand dot + "Unread:" for screen readers); `Pagination` at 20 per page inside `ResultsRegion`; `EmptyState` (`info`) when there is nothing. Same rows at 375px and 1280px — they already stack.

---

## Center experience (route group `(center)`)

### `app/[locale]/(center)/dashboard/page.tsx`
"Live now" (green), "Not started" (amber), "Collected today" (blue) tiles wore semantic top borders; the Today's-sessions card stacked 24px `pt-6` on 16px card padding, and its mobile rows were bordered boxes inside a bordered card; "View all sessions" was a bare link; the money row could be a lone full-width tile. **R10a:** neutral tiles; card owns no vertical padding, rows own 12px and are separated by hairlines; ghost `LinkButton`; empty state with next action kept; grids fill evenly.

### `app/[locale]/(center)/analytics/page.tsx`
Filter bar: date control and teacher select had **different label treatment** (date inline in the trigger, teacher visually hidden), so they shared no baseline; Reset floated; `pt-6` gaps on the table cards; accent borders on KPIs. **R10a:** `FilterBar` + labelled `FilterField`s, the date control is the only date affordance, KPI cards neutral, table cards even. Tables were already stacked cards below `md`.

### `app/[locale]/(center)/analytics/discounts/page.tsx` — **Z5 (new)**
The Discounts page (D-Z05 item 2): `PageHeader` ("Discounts", back to Analytics), one filter card (the shared date filter; the Branch select under the roll-up), then Totals, By who gave them, By teacher, Sessions with the most discount and Session-wide discounts — stacked rows in a `Card` at every width, never a sideways scroll; one `EmptyState` when the period has none. `04-design-system.md` §11.42. *(Added in CP-A: Z5 left it out of this survey.)*

### `app/[locale]/(center)/analytics/method-corrections/page.tsx` — **BUG1B (new)**
Corrected payment methods (D-BUG1B-8): the Discounts page's shape — `PageHeader` with the way back to Analytics, one filter card (the shared date filter, the teacher, the Branch select under the roll-up), one `Card` of stacked rows at every width with the amount at the end edge, `Pagination`, and one `EmptyState` when the period has none. `04-design-system.md` §11.66.

### `app/[locale]/(center)/approvals/page.tsx`
**ADD6:** one more tab, **Private students**: Allow or Decline; on All, the section shows only when a request waits.
Empty state: icon + title + hint but **no action**; Approve/Decline buttons were different widths (text length) and right-aligned on mobile. **R10a:** empty state links to Teachers; the two actions are equal-width in a two-column grid, full-width below `lg`. **W7b:** a class or session request filed by the teacher's assistant shows a neutral "via assistant" badge beside the kind badge; the requester is still the teacher.

### `app/[locale]/(center)/students/page.tsx`
**ADD6:** "Private student of …" and **Same name** beside the name; the contact note in the phone's place (docs/04 §31.4).
Header, filter, list and empty states already on the shared parts; hand-copied list-header row. **R10a:** `ListHeader`.
**ADD7:** the filters Teacher, Class and Private students; with one on, a check box on each row and the bar for many at once (docs/04 §31.7).

**F4:** the Promote card is gone — a **Promote students** button joins Add student in the header (stacked on a phone); an amber **undo banner** names the latest promotion while it can be undone; a **Grade differs from account** pill filter sits beside the search (`SoftLink`, 44px). *Y7: the chip moved to the header beside Promote students, with its count; Status and Grade filters sit under the search (a sheet on a phone).*

### `app/[locale]/(center)/follow-up/page.tsx` — **ADD3 (new)**
**ADD6:** a private student's row has the contact note in place of its buttons.
Whom to call today (D-ADD3-1): `PageHeader`, one `Card` with the filters (reason, class, teacher) and stacked rows at every width — name and code, each reason with its class, last time here, then Contact and Contacted — `Pagination`, and one `EmptyState` when nobody needs a call. Its own section: docs/04 §28.
**ADD7:** private students come last, under one line that names their teachers.

### `app/[locale]/(center)/students/promote/page.tsx`
**F4 (new).** Promote students (docs/04 §11.23): `PageHeader` with a back link; **Choose the grades** (From, To and Preview in one `FilterBar`; nothing pre-selected for To); *Y7: To is From's next grade, read-only, and the confirm opens a dialog with "I've checked this list" — docs/04 §11.23;* **Preview** (search, Select all / none, a ≥56px checkbox row per student with the code, name, an amber "Account says" badge and "Enrolment is kept", one confirm button that names the count); **Promotion history** (a bordered row per batch with an **Undo** on the latest open one). Stacked below `md`.

### `app/[locale]/(center)/teachers/page.tsx`
As students. **R10a:** `ListHeader`.

### `app/[locale]/(center)/classes/page.tsx`
Filters were a `grid sm:grid-cols-3` of hand-labelled selects; hand-copied list-header row. **R10a:** `FilterField`, `ListHeader`.

### `app/[locale]/(center)/schedule/page.tsx` — **BUG10 (new)**
The branch's nine days: the week's bars, the chosen day room by room (a list on a phone) and Find a free time (a sheet below `xl`). `session.view`; New session opens from a free time for `session.manage`. Its own section: docs/04 §26.

### `app/[locale]/(center)/sessions/page.tsx`
"Live now" (green) and "Collected" (blue) KPI borders; hand-labelled filter grid; hand-copied list header. **R10a:** neutral KPIs, `FilterBar`/`FilterField`, `ListHeader`.

### `app/[locale]/(center)/expenses/page.tsx`
**SEC-2b (D-24):** Delete is gone — "Void" opens an inline reason field (required) and a destructive confirm; a voided row stays in the list struck through with a red "Voided" badge and a "Voided by … · time · reason" line under it, and leaves both totals.
Red "Total" KPI border (money going out is not an error); the date filter sat in a bare `<form>`; hand-copied list header. **R10a:** neutral KPI, `FilterBar`, `ListHeader`.

**DES (Phase 3):** the add form checks the action's own schema before posting, opens with an error summary at two or more field errors, and toasts "Expense added"; voiding toasts too (docs/04 §14.2).

### `app/[locale]/(center)/settlements/page.tsx`
**SEC-2b (D-12, D-16):** a DRAFT gets a ghost "Cancel draft" beside Approve; CANCELLED has a red badge; a settlement the viewer created (and the viewer is not an OWNER) shows no Approve/Mark-paid buttons, only a muted line saying another manager or the owner must do it.
"No teachers" was a bare muted sentence in a card. **R10a:** compact `EmptyState`.

**Y12 (D-Y12) — the day view.** `PageHeader`, then one filter card (the shared date filter with this page's presets — Today, Yesterday, Last 7 / 30 days — the Teacher select and the **Not settled only** switch). In the `ResultsRegion`: three `StatCard`s (closed sessions, paid to teachers, not settled yet), then a card per day (or, with Not settled only, per teacher with **Pay all for <teacher>** in its header). Each session is a ledger row from `lg` (who and when · attended · collected · discounts · branch share · teacher share · status and action) and a stacked card below it; live and upcoming sessions are muted. **Older settlements** (legacy drafts and approved rows with their actions; paid periods in a `<details>`) closes the page while it has anything. The period form and the register are gone. docs/04 §11.43.

### `app/[locale]/(center)/workbooks/page.tsx` — **Y13 (new)**
The workbooks list: `PageHeader` with New workbook (`workbook.manage`), one filter card (Teacher, Class, Status), three `StatCard`s, and the list — a stacked card below `lg`, a ledger row from `lg` (eight figures), with the position badge. docs/04 §11.44.

### `app/[locale]/(center)/workbooks/[id]/page.tsx` — **Y13 (new)**
One workbook: `PageHeader` (Edit, Sell), the stat cards, then Details, Stock (Receive / Return / Adjust), Sales (receipt link, Void) and Teacher payments (Pay teacher) as `PageSection`s; every dialog is the shared `DialogShell`. docs/04 §11.44.

### `app/[locale]/(center)/codes/page.tsx` — **Z7 (new)**
The branch's codes products (D-Z07 item 5): the Workbooks list's own `WorkbookListView` for the CODE kind — its `PageHeader` (New codes product), filters, `StatCard`s, stacked cards below `lg` and ledger rows from `lg`, with "codes" for "copies". No code is shown on the list. `04-design-system.md` §11.54. *(Added in CP-A.)*

### `app/[locale]/(center)/codes/[id]/page.tsx` — **Z7 (new)**
One codes product: `WorkbookDetailView` for the CODE kind — its `PageHeader`, the stat cards, Details, Stock with **Add codes**, **Codes in stock** (masked, oldest first), Sales (Void with "This code was already used"), Settlement and Delete. `04-design-system.md` §11.54. *(Added in CP-A.)*

### `app/[locale]/(center)/refunds/page.tsx`
Consistent (PageHeader, card, empty state, bordered rows). No change.

### `app/[locale]/(center)/audit/page.tsx`
**SEC-2b (new, D-06).** The centre audit trail, `audit.view` only, reached from the Dashboard and Analytics headers (not the nav — `check:permissions` pins each role's nav list; adding it there is a one-line change awaiting a decision). `PageHeader`, then a row of filter pills — Everything, Voids, Switched to absent, Refunds, Settlements, Price and cut changes, Present-not-paid — each a link with a 44 px touch height and `aria-current` on the active one, wrapping at 375 px. Every row is a stacked card at every width (nothing scrolls sideways): action, amount on the end side, "time · actor", the person it concerns, the reason, the before → after of any price/cut/status field, and an "Open the session" link. An OWNER's self-approved settlement carries an amber badge. Paged at 50. **W7b:** an assistant's row names the teacher in the meta line and adds a neutral "via assistant" badge after it (it wraps below on a phone); never the assistant. **Z10:** a **Discounts** pill after Refunds; under the pills (not on Present-not-paid) the filter row — Who, From, From time, To, To time (a Filters sheet below `md`) — kept by the pills; the last 30 days by default with a muted line saying so. §11.56.

### `app/[locale]/(center)/reception/page.tsx`
**ADD6:** the badge on a result and in the confirm panel; nothing else moves.
Page chrome already on the shared parts. Its "Recent check-ins" panel showed a bare muted sentence when empty. **R10a:** compact `EmptyState` there (`recent-check-ins.tsx`). Filter chips already use the single brand selected state.
**ADD5:** the confirm panel's third question, "Required to enter, and not done", in the grade warning's place and dress (docs/04 §30.1).
**ADD7:** "Is it the same person?" in the new student's form, after Save (docs/04 §31.5).

### `app/[locale]/(center)/reception/fast/page.tsx` — **ADD8 (new)**
Fast attendance: `PageHeader` (Quick session for whoever may create one, and back to the desk), then either the sessions that can take a check-in now — cards in the desk's own grid, each one a link — or, with one chosen, its banner, the **Add a name** card (one field, a sticky payment choice, Add many) beside **Names from last time** from `xl`, and the group of names under them. No sticky bar and nothing that scrolls sideways; the field and its button stand side by side from `sm`. The desk's header has a **Fast attendance** button to it. `04-design-system.md` §32. *(Added in ADD8.)*

### `app/[locale]/(center)/settings/page.tsx` (General)
Section header under the settings layout's `PageHeader`; consistent. No change. **W7b:** a card **Teacher assistants** after Public listing — one `ToggleRow` "Allow teacher assistants" with its hint, saved by the same Save bar. **Y5:** that card is gone (the switch moved to `/admin/centers/[id]`); *Scheduling conflicts* is a **Warn · Block** segmented control with a one-paragraph explanation under it (docs/04 §11.12).

**DES:** the result is said once, in the sticky save bar — no second toast; client validation with the action's schema and an error summary (docs/04 §14.2, §14.8).

### `app/[locale]/(center)/settings/payment-methods/page.tsx`
Consistent (`EntityManager`). **R10a:** its list header uses `ListHeader` via the manager. **T1:** the manager's rows are the shared settings-list layout (04 §14.8) — Status in its own column, the Actions header over its buttons.

### `app/[locale]/(center)/settings/hours/page.tsx`
AA14 (U2): the week's opening hours and the special days. Added to this survey at UI1, which looked at it for the first time (`docs/batch-UI-log.md`).

### `app/[locale]/(center)/settings/export/page.tsx` (Data export)
**GO4:** new, the Owner's only and never in support mode. Two cards: the form first — an optional From / To for the file's totals sheet, the password, one Download button (full width on a phone, and it says so while the file is being written) — then what the file holds and what it leaves out. A wrong password is said on its field; every other answer above the button. Same at 375 and 1366, both languages, both themes. docs/04 §23.

### `app/[locale]/(center)/settings/rooms/page.tsx`
**T3:** the separate "Rooms that can be combined" card and its "needs two rooms" note are gone; the list is `rooms-manager.tsx` (Add room button, shared settings list with a "Combines with" column) and add/edit are one dialog that carries "Can be combined with" (chips + checklist, 04 §11.12). **T1:** the Status badge was hidden under the Edit button and the Actions header did not line up with the buttons; the rooms list is now the shared settings-list layout (04 §14.8).

### `app/[locale]/(center)/settings/terms/page.tsx`
Consistent (`EntityManager`). **T1:** shared settings-list layout (04 §14.8) — same fix as Rooms.

### `app/[locale]/(center)/settings/catalog/page.tsx`
Page stack used `gap-8` where every other settings page uses `gap-6`. **R10a:** `gap-6`. **T1:** each section's rows are the shared settings-list layout with a header (Name, Details when there is a price or a parent, Status, Actions); the retired badge sits under Active in the Status column; Edit / Deactivate / Remove in that order.

### `app/[locale]/(center)/settings/card/page.tsx`
Consistent header; the editor itself is a canvas tool (R9) — no change.

### `app/[locale]/(center)/settings/branding/page.tsx`
**F8:** new. `SectionHeader` + one card: the branch's current mark (`BrandAvatar`), a file field with hint, Upload (full-width on a phone), and a confirmed Remove. Stacked at 375, same at 1280.

### `app/[locale]/(center)/settings/permissions/page.tsx`
Consistent; matrix already collapses to cards below `md`. No change.

### `app/[locale]/(center)/settings/staff/page.tsx`
Hand-copied list header. **R10a:** `ListHeader`. **T1:** the members list is the shared settings-list layout (name + email, role, Status, one-button Actions); invitations keep their own rows (no status).

**DES (Phase 3):** revoking an invitation and granting or removing branch access return a result and toast it (`staff-result-actions.tsx`) — they had been silent `void` actions; role and access changes toast; the invitation link is `CopyLinkField`, which says when a copy is refused (docs/04 §14.2).

**F1:** with more than one branch where the Owner may invite, the invite form opens with a **Branch** select (default: the active branch); an invitation for another branch confirms with that branch's name. Hidden for a one-branch Owner.

### `app/[locale]/(center)/settings/branches/page.tsx` — **F1, removed at U5**
**Removed at U5** (only KayEdu manages branches — the admin's tools are on `/admin/centers/[id]` and `/admin/organizations/[id]`, `04-design-system.md` §11.21). The F1 entry, kept as the record: New. OWNER only (`organization.branch.create`). A usage card ("2 of 3 branches used") holding **Add branch** — disabled at the limit, with the reason under it — and the branch list (name, English name, "You're here", lifecycle badge; a card per branch below `md`). The Add branch dialog is the shared `DialogShell`: Branch (Arabic name, English name, timezone), Theme colour (native picker + swatches, 44px), Copy setup (source select + six ticks, all on, and a "never copied" note); a full-screen sheet on a phone.

### `app/[locale]/(center)/classes/[id]/page.tsx` — **R10b**
**ADD6:** the badge on the roster.
*Wrong now (at `ea7f645`):* the header's action slot is a loose flex row holding the Edit dialog button, an Active badge and the "All classes" link — three different heights and three different jobs, so the one verb on the page does not read as an action bar. The body is `xl:grid-cols-2` over a `display: contents` wrapper, so three cards of very different heights (key facts, the weekly-schedule builder, sessions) are dealt into two columns by the browser: the schedule builder is a tall card beside a 3-row facts card, leaving a blank block under it. Below `xl` (1024–1279px — a laptop with the sidebar open) it is a single column of full-width, mostly-empty cards. The roster, the most-used part of the page, is a full-width card *below* both. There is no upcoming-sessions list and no centre-cut figure on the page today, and the kept-sessions warning is buried inside the "Sessions" card.
**R10b:** header with the period and rooms and **Edit class** as its action bar; the kept-sessions warning is a full-width amber panel directly under the header; `DetailLayout` — schedule and roster in `main`, Key facts and Sessions in a sticky `side` (the roster is no longer a separate full-width row). Not added: an upcoming-sessions list and a requests/approvals card (no such data on the page today — see the R10b entry in 03).

**Y4 (density, §15):** `DetailLayout split="xl"` — the two columns start at 1280px, and between 1024 and 1279px (a 1280px screen at 125% zoom) the side cards sit under the schedule and roster in a two-up grid, so nothing is squeezed to ~230px. The weekly-schedule row (and the add-slot row) lays out by the card's own width: day, the two times and Save on one line from 36rem, otherwise day and times on their own rows with Save under them — the end edge is no longer cut off by the card's `overflow-hidden`. `DetailRow` stacks label over value in a narrow card. New class / Edit class are the only `wide` dialogs (*Teacher & rooms* beside *Class period*; *Pricing*, *Attendance & joining* full width).

### `app/[locale]/(center)/sessions/[id]/page.tsx` — **R10b**
**ADD6:** the badge on the roster and on who booked and did not arrive; the contact note in Absent and Tell the students.
*Wrong now (at `ea7f645`):* the session's verbs (Reschedule · Edit rooms · Cancel · Delete) are in an `ActionBar` **at the bottom of the side column's facts card** — below the date/time/room/seats/price rows, far from the title and, on a phone, below the entire roster. The header's own action slot holds only badges and the "All sessions" link, in a loose row. End session is a separate strip between header and body, with its hint left and the button right, in its own bordered box. The two columns are `3fr/2fr` from `xl` only; the receipt card moves above/below the facts card depending on `closed`, so the side column's order changes with state. The roster card is tall while the side stack has no matching rhythm (facts card is short, receipt card is long) — the columns end at unrelated heights. The closed banner is correct (R2) and stays.
**T7:** the "Booked — not arrived (n)" list gains an outlined **Cancel booking** beside Check in (`approvals.manage`; asks first; full width below `sm`; docs/04 §11.25).
**R10b:** all five verbs (End session, Reschedule, Edit rooms, Cancel, Delete) are one `ActionBar inHeader` under the title, each behind the same condition as before (none once closed/cancelled/rescheduled, none without the permission — and no empty bar then); the End-session and Delete hints are muted text under the header; badges, time and rooms are the header's `meta`; the roster is `main`, the details and receipt are a sticky `side` (receipt first once closed, as R2 had it).
**ADD7:** private students come last in Absent and Tell the students, under one line that names their teachers; "Is it the same person?" in Add a student.

**SEC-2b (D-06, D-13, D-26, SEC-19):** the receipt adds a "Payments" count, "Refunded (n) −amount", a red "Voided — not counted (n)" row and an amber "Present or late without a payment" row, then named sections — present-but-unpaid students, voided payments (amount, who, when, why, on a red tint), refunds — each absent when empty; the same receipt prints and shows on the teacher's session page and in the reception dialog. A session priced at 0 gets an amber "Free session" badge in the header and on the receipt. The roster's "Mark absent and void payment" dialog now requires its reason (field marked required, the server's refusal shown under it). The New session dialog, at a price of 0, shows an amber tick box "I understand this session is free" that the server requires.

### `app/[locale]/(center)/teachers/[id]/page.tsx` — **R10b**
**ADD6:** a **Private students** card with the switch, what it means now, and how many are here.
*Wrong now (at `ea7f645`):* the header is title + "Active" badge + back link in one loose row, with no initial or avatar. The main column is a single tall **edit form** card whose footer carries *Save* and, on the far side, *Delete* (a destructive button sharing a row with the primary action). The "trusted teacher" switch sits inside that same form between the fields and the buttons. The side column is two small cards (identity/rating, classes) — so under the form there is a large blank area at 1280px whenever the form is taller than them, and the block-list is a full-width card below both with its own search. The identity card is titled for a concept (`identityTitle`) the user does not recognise and carries a 'claimed account' row. There is no list of upcoming/recent sessions or of the teacher's students on the page today.
**R10b:** header with a first-letter avatar, the Active badge and the phone; `main` is one grouped record form (person · branch settings, one Save) and the classes taught; `side` is the rating/account card and the block list (candidate rows stack in the narrow column); Delete is a danger zone at the foot, behind `teacher.delete`. No other-centre data is read or shown (security fix 16).

### `app/[locale]/(center)/students/[id]/page.tsx` — **R10b**
**ADD6:** the badge, the contact note, no contact fields in the form, "Linked" with no email, "Parent 1" with no name.
*Wrong now (at `ea7f645`):* the header mixes the student code, the Active badge and a back link in one row, with no photo or initial (the photo lives in its own card two screens down). The left column is one tall edit-form card (person, contact, grade, four parent fields, Save and — beside it — Delete); the right column is **four** stacked cards (ID card, photo, parent summary, parent links) that are much taller than the form, so the form card ends and the left column is blank for hundreds of pixels. Enrolments and "blocked by" are a separate two-up row below, at `lg`, while the rest is `xl` — two different breakpoints for one page. The parent summary card repeats the parent fields the form above it already edits. The ID-card actions are three differently-shaped buttons in a wrapping row. There is no attendance or payment history on the page today.
**R10b:** header with the photo (a signed URL) or first letter, code, Active and grade, and **Print ID card / Print paper form** as its action bar; `main` is the record (person · grade · parent contact, one Save), enrolments with the absence-streak alerts, and "blocked by"; `side` is the ID card (preview and the stored-card control), photo, parent summary and parent links (with the placeholder verify, behind `parent.link.manage`); Delete is a danger zone at the foot. The columns now end within a card of each other at 1280px. Not added: attendance/payment history (no data on the page today).
**F3:** the "Parent accounts" card (pending phone matches and a disabled Verify) is replaced by **Parent access** (docs/04 §11.22): one bordered row per active parent account — account name, a neutral "how linked" badge, the date, and the parent the student declared when there is one — with **Remove access** (an inline reason panel) per row; the slot count; an info notice for this branch's waiting code (its hint in an LTR run); **Generate parent code** / **Replace the code** and **Cancel code**. Without `parent.link.manage` the list shows with a muted "ask a manager" line and no controls.
**ADD7:** **Add the student's number** on a private student (docs/04 §31.5).

**F4:** when the student's own account names a different grade, the header meta gains an amber **Account says: {grade}** badge with a **Use account grade** button (hidden, with a note, when the branch does not offer that grade).

**DES (Phase 3):** removing the photo confirms first (it deletes the file); photo save/remove toast.

### Add student and Add teacher dialogs (`students/add-student-dialog.tsx`, `teachers/add-teacher-dialog.tsx`) — **R10b**
*Wrong now (at `ea7f645`):* both open the **old narrow `Dialog`** (`max-w-lg`) — not the R6 `DialogShell` the class and session dialogs use — so there is no sticky header/footer, no Cancel, and the submit button is the last thing at the bottom of a long, scrolling single column. The structure is one undifferentiated stack: a grey "look up by phone" box, a section heading, names (2-up), then email / phone / alt-phone (2-up, in that order, so the *real* phone is the second control after the lookup's own phone box), then — for a student — grade and four parent fields in **one** 2-up grid with no grouping. The duplicate-match panel (`MatchPanel`) renders **after** all of that, next to the submit button, a screenful away from the phone that caused it; its "Link to this person…" button is the same default button as the dialog's own submit. Both forms submit through `<form action>`, which React 19 resets after the action returns — so a failed or "match found" submit clears what was typed. The student form offers no photo (the create action has none; the upload lives on the student page) and says nothing about it.
**R10b:** both are the `DialogShell` mounted by `DialogLauncher` (wide, sticky header and footer, Cancel + primary, full-screen sheet below `sm`); sections are `FormSection` cards — Person · Grade · Parent contact · Photo (a note) for a student, one Person card for a teacher; the phone leads, and the match panel is a full-width row directly under it, with **Use this person** as its own solid button while the dialog's primary is held back; both forms submit through `startTransition`, so a refused or "match found" submit keeps what was typed. The phone lookup's controls are 44px.

---

## Teacher experience (route group `(teacher)`)

### `app/[locale]/(teacher)/teacher/dashboard/page.tsx`
Hand-drawn `charAt(0)` initial per centre; 5-card KPI row stranded two tiles at `lg`; blue/brand/amber KPI borders. **R10a:** `BrandAvatar`; five-up grid built on a six-column track; neutral KPIs. **W8d (D-W41 item 6):** for a teacher who owns a workspace, one card under the KPI row — "Collected this month, including workspaces: <amount>" with its hint and **Open Earnings** (stacked on a phone, side by side from `sm`); the branch KPIs and cards are unchanged.

### `app/[locale]/(teacher)/teacher/sessions/page.tsx`
Blue KPI border; hand-labelled filter grid (in `session-filters.tsx`). **R10a:** neutral KPI, `FilterField`. (Its forward-looking day/week/month filter stays bespoke — docs/04 §11.7.)

**DES:** "Request a new session" is a closed disclosure above the list (docs/04 §14.9); Arabic counts in Arabic-Indic digits with proper plural forms.

**Z9 (D-Z09 item 1):** the filter grid, the student search and the two KPI cards are gone (`session-filters.tsx` deleted). The page opens on **Today** (a Live session highlighted green), with **Upcoming** (14 days) and **Past** (newest first, U6) as `QueueTabs` with counts, the teacher `BranchFilter` under All branches, and `Pagination` (docs/04 §11.55).

**BUG8 (note 36):** two tabs, **My sessions** and **Requested**. My sessions reads **Next sessions** (6) then **Last sessions** (3); under the tabs one filter card with the shared date filter (Next and last · Today · Next 30 days · from-to), Place, Class, Grade and Education system, all in the address. Chosen days give one list, oldest first, 25 a page. `04-design-system.md` §11.29.

### `app/[locale]/(teacher)/teacher/calendar/page.tsx` — **U7 (new)**
The teacher's month calendar on the shared `SessionCalendar` (docs/04 §11.28): Held green, Upcoming blue, Cancelled grey, a legend, and the tapped day's sessions below with a text badge, branch (under All branches), room, present/late/absent counts and a link to each session. A Branch filter under All branches. Dots only at 375px, 44px day targets. **W8d (D-W41 item 8):** the teacher's own workspace sessions join the month (left out when the Branch filter names a branch): the workspace's name on the branch line, a neutral **Private** text badge, no room, the counts and a link to the workspace session page.

### `app/[locale]/(teacher)/teacher/profile/page.tsx` — **U9 (new)**
The teacher's own picture and their classes' covers. A `PageSection` of one card per branch in view (the teacher's `PersonAvatar` with their photo at that branch, the shared `ImageUploadForm`, and — when they teach at more than one branch — a "Use this photo at all my branches" checkbox), then a `PageSection` of the shared `ClassCard`s with the cover controls in the card's action slot, so the teacher sees exactly what a student will. Flag off: each control is replaced by the "Coming soon" note. One column at 375px, two from `lg`; 44px targets.

**Y4 (density, §15):** the page is `dense`; the branch cards fill the row (`auto-fit`, 22rem each) — one branch is one card across the page, with the photo and name beside the upload form from 42rem; three branches sit side by side. No half-empty row.

### `app/[locale]/(teacher)/teacher/assistants/page.tsx` — **W7a (new)**
Assistants (D-W36). Not premium: `PageHeader` and one card — a brand sparkle, "Assistants come with premium" with the text premium badge, what premium allows, the lapsed note and "Contact KayEdu"; **W7b:** below it, when there is anything to reduce, the unused invites with **Revoke** and the assistants with **Remove** (no Invite, no Edit permissions). Premium: a slots card ("n of 5 places in use" and **Invite an assistant**, disabled with its reason when full), then `PageSection` **Unused invites** (a card per invite: preset, "Expires <date, time>", **Revoke** behind `ConfirmAction`; one column on a phone, two from `md`) and `PageSection` **Your assistants** (a card per assistant: name, a neutral preset badge or "Custom", "Assistant since", the compact permission list, **Edit permissions** and **Remove**; two columns from `lg`). Invite is a narrow `DialogShell` (the preset as three radio tiles, Co-teacher preselected, each with its summary and a check on the chosen one; the 7-day note) that turns into the once-only code reveal (code in an LTR run, expiry line, warning, Copy code / Copy link). Edit permissions is a narrow `DialogShell`: a preset `Select` and eight 44px checkbox rows; a single change reads Custom. Full-screen sheets below `md`. `04-design-system.md` §11.36. **W8a:** a teacher with no branch (a workspace-only account) sees the `PageHeader` and one card with one line — assistants work at branches, workspaces take none yet (D-W38) — and nothing to act on. **W8d (D-W41 item 11):** a workspace-only teacher gets the whole page; only an account with neither a branch nor a workspace sees the one-line card ("assistants work at your branches and in your workspaces").

### `app/[locale]/(teacher)/teacher/workspaces/page.tsx` — **W8a (new)**
Workspaces (D-W38). `PageHeader`, then one card: with premium, "n of 100 active" with its hint and **New workspace** (a narrow `DialogShell` with one name field; disabled with its reason at the cap); without premium, the Assistants page's premium card (sparkle, premium badge, what it allows, "Contact KayEdu") plus an amber lock line "Read-only — renew premium to make changes" when the account has workspaces. Below it one card per workspace — name, Active (green) / Archived (neutral) badge, "n active classes" — a link at least 96px tall; one column on a phone, two from `md`, three from `xl`. An empty `EmptyState` otherwise. `04-design-system.md` §11.37.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/page.tsx` — **W8a (new)**
A workspace's Classes, under the workspace layout: `PageHeader` (the name, a back link to Workspaces, the Active/Archived badge and a "Read-only" amber badge when writes are off), an amber `role="status"` banner on lapsed premium and a neutral one when archived, then three even tab pills (Classes, Sessions, Settings; 44px, `aria-current`, no wrap at 375). A `PageSection` with **New class** (the branch class dialog's sections — catalogue picker, a teacher note, price with a "no cut" note, the period without terms, the late threshold, the weekly rows — minus teacher, rooms, cut, booking and terms) and one card per class (name, Active/Inactive badge, weekly slots line, period, price, upcoming count); one column until `xl`. `04-design-system.md` §11.37.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/classes/[classId]/page.tsx` — **W8a (new)**
One workspace class: a card with the name and status, **Edit class** / **Deactivate** (confirmed) or **Reactivate** (with the conflict notice) / **Delete class** (confirmed) — stacked full-width on a phone — and its facts as `DetailRow`s with the "no cut" note; a `PageSection` of weekly slots (44px rows with an icon-only Remove behind `ConfirmAction`, then an inline add-slot form: weekday, time range, the conflict notice); a `PageSection` of the class's sessions (the session cards below) with **Add a session**. `04-design-system.md` §11.37. **W8b:** a `PageSection` **Students** between the slots and the sessions — the ACTIVE roster as 44px rows (name, the Linked / Not linked badge, an icon-only **Remove** behind `ConfirmAction`) and an inline **Enrol** form (one `Select` of the workspace's own students, full width on a phone).

**BUG8 (notes 36, 37):** the **Registration link** card stands above **Students**, with **1 day** or **7 days**; the sessions card shows the next 3 and the last finished one, with the date filter; a student's name opens their page. `04-design-system.md` §11.37.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/sessions/page.tsx` — **W8a (new)**
The workspace's sessions from the teacher's window on, oldest first: stacked cards at every width (name and kind badge, date, time, price, "Moved from …" on a replacement, the status badge), each with **Reschedule** (a narrow `DialogShell`: date, time range, conflict notice), **Cancel session** and, for an extra or one-time session, **Delete** — only on a session that has not started and only while writes are on. **New session** is a narrow `DialogShell` (type, class or title + price, date, time range). `04-design-system.md` §11.37.

**BUG8 (note 36):** Next sessions (6) and Last sessions (3), with the date filter and a **Class** filter; the row cards are unchanged. `04-design-system.md` §11.37.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/sessions/[sessionId]/page.tsx` — **W8c (new)**
One workspace session (D-W40), under the workspace layout (which owns the `PageHeader`). A card with **Back to sessions**, the session's name as an h2, the kind and status badges, date and time range, and — on a live session while writes are on — **End session** (the branch dialog's wording; full width on a phone). The closed banner (lock icon) when closed. `DetailLayout`: the **Roster** card in the main column — one stacked card per enrolled student at every width: name, code, a text status badge (Present green, Late amber, Absent red; Not checked in and Not arrived neutral), **Check in** (44px, full width on a phone), the Attendance control for corrections, the Absent-on-a-paid-student `DialogShell` with its required reason, **Record payment** with the amount read-only ("Amount: …" and the no-cut note), and once paid the green "Paid … · Cash" panel with **Void** and **Refund** and their U2 help lines and required reasons. The side column: the **Receipt** (the branch `SessionReceipt` — collected, centre share 0, teacher share, counts, voided / refunded / unpaid lines, the change log) above or below **Details** (it leads once closed). No settlement verb. `04-design-system.md` §11.37. The Sessions list gained **Open session** on every row.

**BUG8 (note 36):** on a revision or one-time session the **Registration link** card stands above the roster, with 1 day or 7 days.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/students/page.tsx` — **W8b (new)**
A workspace's Students (D-W39), under the workspace layout (whose tab pills are now four — Classes, Students, Sessions, Settings — two per row below `sm`, one row from `sm`). A `PageSection` with **Add student** (a narrow `DialogShell`: first and last name, the phone in an LTR field with its "can't be changed later" hint, an optional grade `Select`) and, when the teacher has students in other workspaces, **Add from my other workspaces** (a narrow `DialogShell` with one `Select`, each option "name · phone · workspace"); both only while writes are on. One card per student — name, code, phone (LTR), grade, "In n classes" and a **Linked** (green) / **Not linked** (neutral) text badge; an unlinked card carries **Invite again** (while writes are on) and **Cancel invitation** (behind `ConfirmAction`, always). Never a pending-invitation state. One column until `xl`. An `EmptyState` otherwise. `04-design-system.md` §11.37.

**BUG8 (note 37):** one card of divided rows (56px at least): name, then code, phone, grade, system and "In n classes", the **Linked** / **Not linked** badge and an arrow. The whole row opens the student's page; no row has a button of its own any more.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/students/[studentId]/page.tsx` — **BUG8 (new)**
One student of a workspace (D-BUG8-5), under the workspace layout and built like a branch's student page. **Back to students**; a card with the avatar, the name as an h2, the code, and one facts line (grade, system, phone, Linked / Not linked), with **Edit** (one `DialogShell`: names, phone, grade, system, the parent) and a small **More** menu — **Parent code**, and **Revoke code** only while a share code handed over earlier still works. Then `DetailLayout`: **Sessions with me** (date, class, attendance badge) and **Exams and homework** (state, score, a **To mark** badge; a row opens the results) in the main column; **Classes with me**, **Payments** (amount, method, "Refunded", then **Workbooks and codes**) and **Parent** (names and phones as typed) at the side. Each long list opens the rest with **Show n more**. One column below `xl`. Every section has its own `EmptyState`. `04-design-system.md` §11.37.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/workbooks/page.tsx` — **Z8 (new)**
A workspace's Workbooks (D-Z08 item 2), under the workspace layout (whose tab pills are now six — Classes, Students, Sessions, Workbooks, Codes, Settings — two per row below `sm`, one wrapping row from `sm`). The branch list's `WorkbookListView` in its workspace mode: a `PageHeader` with an **h2** (`headingLevel={2}` — the layout owns the h1) and **New workbook** while writes are on; the class and status filters (no teacher filter); three stats (on hand, sales, **Yours**); stacked cards below `lg`, a ledger row from `lg` — title, class, price, on hand, sold (no teacher, cut or position column). `04-design-system.md` §11.37, §11.44.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/workbooks/[bookId]/page.tsx` — **Z8 (new)**
One workspace workbook (D-Z08 items 1–2): the branch page's `WorkbookDetailView` in its workspace mode, its header an h2 with **Back** to the tab. Edit, Receive copies (a new price, no cut), Return, Adjust, Sell (no method field — the hidden Cash), the sales with Receipt and Void, and **Settlement** reading **Settled** ("You earned …, all yours") with **Delete workbook** once nothing is on hand; no Pay the teacher. Read-only while lapsed or archived. `04-design-system.md` §11.37, §11.44.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/codes/page.tsx` — **Z8 (new)**
A workspace's Codes (D-Z08 item 2): the Workbooks tab's list for codes products (CODE kind), worded for codes. `04-design-system.md` §11.37, §11.54.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/codes/[bookId]/page.tsx` — **Z8 (new)**
One workspace codes product (D-Z08): the workbook page for codes — **Add codes** (paste or upload, a new price, no cut), **Codes in stock** (masked, Show, ticks to return or write off — the owner holds them all), sales with their codes in full, Void with "This code was already used". `04-design-system.md` §11.37, §11.54.

### `app/[locale]/(teacher)/teacher/workspaces/[id]/settings/page.tsx` — **W8a (new)**
Two `PageSection`s: **Name** (a card with one field and Save, disabled while read-only) and **Archive** / **Unarchive** (a card with what it does and the confirmed button; Unarchive disabled with its reason without premium or at the cap). `04-design-system.md` §11.37.

### `app/[locale]/(teacher)/teacher/students/page.tsx`
Consistent. No change.
**ADD7:** the button **My private students**.

### `app/[locale]/(teacher)/teacher/students/bring/page.tsx` — **ADD6 (new)**
Add many private students: opened from one class or session of the teacher's: **From my lists**, **From Excel** and **Registration link** as three cards. On hold or not allowed: one card that says why and what still works, and nothing to press but the way back. `04-design-system.md` §31.2.

### `app/[locale]/(teacher)/teacher/students/private/page.tsx` — **ADD7 (new)**
My private students: one search and two filters over cards that all read the same, with Contact, Edit, Delete and one Excel file. Empty, "No student matches", on hold, and a contact whose student or branch is gone each say what still works. `04-design-system.md` §31.6.

### `app/[locale]/(teacher)/teacher/classes/page.tsx`
Consistent. No change.

### `app/[locale]/(teacher)/teacher/approvals/page.tsx`
Decline/Approve buttons unequal. **R10a:** equal-width pair (shared pattern with the centre queue).

### `app/[locale]/(teacher)/teacher/earnings/page.tsx` — **W8d (new)**
Earnings (D-W29, D-W41). `PageHeader` "Earnings", then one filter card: the shared date filter (§11.7) with this page's presets — Last 7 / 30 / 90 days, This month — and its calendar range. Under it, in the `ResultsRegion`: an amber note when a period could not be read, a blue note when the teacher's history setting cut the period ("counts from <date>"), and the period in words. A `StatGrid` of three — **Collected** ("Branches and workspaces together, after refunds"), **Refunded** (its own figure, never netted silently) and **Paid sessions** — and a dense row of three — Present, Late, Absent (two up on a phone). **Branches** (`PageSection`): a totals card (your share, refunded, collected after refunds, **Paid out to you**, **Not yet paid out** — one `dl`, amounts end-aligned and tabular) with its one-line hint, then a card per branch (the same lines and a **By class** list of stacked rows: class name, "n paid sessions · present · late · absent", the net amount and any refund). **Workspaces**: a card per workspace with a neutral **Private** badge, collected only and the "never settled" line, and its classes. **By week**: one card, a row per Sunday-start week with "Your share" and any refund — the one small trend, a list not a chart. Two columns of source cards from `lg`; everything stacks at 375px, nothing scrolls sideways. An `EmptyState` when the teacher has no source. `04-design-system.md` §11.38.

**BUG8 (note 38):** under the filter, four large buttons — **All together · Classes and sessions at centers · Private classes · Workbooks and codes** — each with its total, refunds taken off; two across on a phone, four from `xl`; the chosen one has a brand outline and `aria-current`, and stays in the address (`?part=`). A part with nothing in it reads **None**. The page then shows that part only; **Private classes** ends with **By payment method**. The Collected tile and the By week share are inside All together. `04-design-system.md` §11.38.

### `app/[locale]/(teacher)/teacher/settlements/page.tsx`
`CardContent … pt-6` double padding. **R10a:** removed.

**Y12 (D-Y12):** one filter card (the shared date filter with the Earnings presets, the Branch filter under All branches), then a card per branch: "Settled … · Held by the branch …" and a row per closed session (class, date and time, a green **Settled** badge with the paid date or an amber **Held by the branch** badge, the amount). Read-only. docs/04 §11.43.

### `app/[locale]/(teacher)/teacher/workbooks/page.tsx` — **Y13 (new)**
The teacher's own workbooks, read-only: the Branch filter under All branches, a card per branch (its totals and position badge) and a card per workbook with a 2/4-up figure grid. docs/04 §11.44.

### `app/[locale]/(teacher)/teacher/codes/page.tsx` — **Z7 (new)**
The teacher's own codes products, read-only: Teacher → Workbooks' `TeacherProductsView` (its `PageHeader`, the Branch filter under All branches, a card per branch and per product) for codes only — "EGP x a code", In stock, Sold, Earned, Paid to you. Never a code. `04-design-system.md` §11.54. *(Added in CP-A.)*

### `app/[locale]/(teacher)/teacher/centers/page.tsx`
**ADD6:** the card **Bring my own students** (docs/04 §31.1).
`pt-6` on the empty-state card; each "teach here" card drew its own `charAt(0)` initial. **R10a:** both fixed (`teach-at-center-card.tsx`).

### `app/[locale]/(teacher)/teacher/sessions/[id]/page.tsx` — **R10b**
**ADD6:** the teacher's own number beside a student, and **Add many** where they may bring students.
Teacher session detail. Marked R10b but not among the four centre detail pages this pass covered — not touched.
**T7:** a "Booked — not arrived (n)" card appears under the roster when students booked this session online and have not arrived (name, code LTR, Booked badge, and for `reservation.manage.own` the same **Cancel booking** button as the centre page, pinned to the teacher's own classes); nothing else on the page changed.
**W2:** a **Class** row in the session's context card links to the new class page (only for the class's own teacher), and a **Homework** card under the description lists this session's assessments with **Add homework** (docs/04 §11.33).
**Z9 (D-Z09 item 2):** the card is **Exams and homework** — the session's exams and homework with their state, **Add homework** and **Add exam for this session** (the class's own teacher only) in a wrapping row, full width below `sm`; the note card is **Session note** (docs/04 §11.55). The workspace session page carries the same card.
**ADD7:** Contact beside a private student, on the roster, in Absent and in Tell your private students.

**BUG5:** **Add a student** in the header; a card with the price, the branch's part and the teacher's part for each student (`04-design-system.md` §25).
**ADD5:** a **Required to enter** card when the session asks for something online (docs/04 §30.3).

### `app/[locale]/(teacher)/teacher/requests/[id]/page.tsx` — **BUG5 (new)**
Redirect only: a notice about a request opens the list that shows it — Sessions → Requested, Classes → My requests, or Branches. Somebody else's request → 404.

### `app/[locale]/(teacher)/teacher/students/[id]/page.tsx` — **R10b**
**ADD6:** the card **Your contact details**.
Teacher view of a student. Marked R10b but not among the four centre detail pages this pass covered — not touched.
**BUG5:** a **Classes with you** card, each class with **Remove from class** behind a question, and **Enrolled** or **One session only** on each session.
**ADD7:** Contact, on the card Your contact details.

### `app/[locale]/(teacher)/teacher/assessments/page.tsx` — **W2 (new)**
Exams & homework: `PageHeader` with **New exam**, a filter row (Type, Class, and Branch under All branches — the soft `UrlFilterForm`), and the list as stacked link cards — title (`dir="auto"`), class, branch, window or deadline in its own timezone, question count, and neutral Type / Status badges with text (Published will be `info`). One column at 375px; 44px rows.

### `app/[locale]/(teacher)/teacher/assessments/new/page.tsx` — **W2 (new)**
"New exam" with no class: a list of the teacher's active classes (one link card each, the branch under All branches). With a class or a session: the builder in create mode — nothing is written until the first **Save draft**.
**ADD5:** the timing card ends with the switch **Required to enter the next session** and the session it is for (docs/04 §30.2).

### `app/[locale]/(teacher)/teacher/assessments/[id]/page.tsx` — **W2 (new); W3a**
**W3a:** a draft gains a **Publish** card under the builder. A published row opens read-only instead: details and questions in the main column; **Extend**, Preview, and while no student has started **Back to draft** and **Delete** in the side column, which stacks under the questions below `lg`. W2 entry: The builder (docs/04 §11.33): Details, Timing (shared `DatePicker` + `TimePicker`, the zone named), stacked question cards (text, LTR points, 2–5 option rows with a 44px radio and a 44px remove, up/down/delete as 44px icon buttons with labels), and an aside with Settings switches and the **Ready to publish** checklist (icon **and** text). A sticky save bar (total points, saved / unsaved text, Preview, **Save draft**); a Delete draft card with a confirmation. One column below `lg`, aside beside from `lg`.

### `app/[locale]/(teacher)/teacher/assessments/[id]/preview/page.tsx` — **W2 (new)**
The draft as a student sees it, from the student serializer: title, instructions, times, total points, a timer box showing the duration (not running), the one-sitting warning, then each question with 44px option tiles. No correct marks; Start is disabled. Max width 2xl, one column.

### `app/[locale]/(teacher)/teacher/assessments/[id]/results/page.tsx` — **W4 (new)**
One published assessment's results: `PageHeader` with the title, class and branch, three dense rows of stat cards, a filter row, the students as a table from `xl` and stacked cards below it, and one block per question. One column at 375px; 44px targets. `04-design-system.md` §11.35.

### `app/[locale]/(teacher)/teacher/assessments/[id]/results/[attemptId]/page.tsx` — **W4 (new)**
One student's attempt: `PageHeader` with their name, a card of facts, then one card per question with text badges, or the time left and no answers while in progress. §11.35.

### `app/[locale]/(teacher)/teacher/assessments/[id]/review/page.tsx` — **AA11 (new)**
Review for an assessment with essays (D-AA11-10): `PageHeader` (back to Results; a `warning` "n to grade" badge), then two cards — **Waiting for marks (n)**, oldest first, and **Marked (n)**, latest first — each a stacked row at every width (name, submitted, how it ended, marked, the score in the teacher's mode or **Not marked**, and **Mark** primary / **Open** outline, full width on a phone). Empty states "Nothing to mark" / "Nothing marked yet"; a `success` line after the last Finish grading. `04-design-system.md` §11.35.

### `app/[locale]/(student)/student/assessments/page.tsx` — **W3a (new)**
Exams & homework for a student: `PageHeader`, then one card per state (In progress, Open, Upcoming, Submitted, Missed, Closed), and under each the student's branches, each with stacked 44px link rows: title (`dir="auto"`), a semantic state badge, type and class, the times in the session's frozen timezone or the branch's, and the score when the teacher left it on. One-column at every width; never a table. docs/04 §11.34.
**ADD5:** "Required to enter Sunday's session" under the title of what is required of them (docs/04 §30.4).

### `app/[locale]/(student)/student/assessments/[id]/page.tsx` — **W3a (new)**
One assessment, the face chosen by the server: details and **Start** (a `DialogShell` confirmation); the taking screen (sticky header with the countdown and saved indicator, one question, 44px option tiles, a question grid with answered markers, sticky Previous / Next, a review screen and a confirmation with the unanswered count); or the result and, once allowed, the reveal, each option marked by icon and text. Max width 2xl; 375px and RTL correct. docs/04 §11.34.

### `app/[locale]/(student)/student/performance/page.tsx` — **AA12 (new)**
The student's Performance tab (D-AA12-12): `PageHeader`, then three cards — Last 10 sessions (full width), Last 5 exams and Last 5 homework (two columns from `xl`, stacked below) — each opening with the figure on a `surface-subtle` box and "Up/Down N points from M%" (green / red / neutral) or "Nothing before to compare with yet."; rows in the schedule's row shape, branches and private classes tagged. No money. `04-design-system.md` §11.65.

### `app/[locale]/(teacher)/teacher/classes/[id]/page.tsx` — **W2 (new)**
**ADD6:** the teacher's own number beside a student, **Add many**, and the registration link.
One class the teacher teaches: `PageHeader` (the class name, the branch under All branches, an Inactive badge), its **Exams and homework** card with **New exam**, and a Schedule card (weekly slots, the period). One column below `xl`.
**ADD7:** Contact beside a private student.

---

## Student experience (route group `(student)`)

### `app/[locale]/(student)/student/schedule/page.tsx`
Consistent. No change.
**T7:** booked single sessions join the upcoming list with a **Booked** (`info`) or **Requested** (`warning`) badge in place of "Upcoming"; the header description says so (docs/04 §11.25).

**DES:** upcoming sessions show eight, then "Show N more" (`CappedList`, docs/04 §14.9).
**W8b:** a linked workspace profile's sessions join both lists under the workspace's name and the teacher's, with a neutral **Private class** text badge; no room is shown for them (D-W39).

### `app/[locale]/(student)/student/calendar/page.tsx` — **U7 (new)**
The student's month calendar on the shared `SessionCalendar` (docs/04 §11.28) across every branch: Present green, Late amber, Absent red, Upcoming blue, Booked blue ring, Requested dashed amber, Cancelled grey struck through; a legend; the tapped day's sessions below, each with a text badge, its branch and room. No branch switcher anywhere in the student shell (U7).
**W8b:** a workspace session's day-list row carries the workspace's name, the teacher's name (`CalendarEntry.privateClass`) and a neutral **Private class** badge, and no room (D-W39). The parent calendar never sets it.

### `app/[locale]/(student)/student/classes/page.tsx` — **Y17 (new)**
My classes: `PageHeader` and a card grid (1 / 2 from `md` / 3 from `xl`) of the student's running classes — title link, branch or **Private class**, teacher, weekly schedule, next session, **Open class** and **Leave class** in the card footer. Empty → `EmptyState` with **Find a class** (docs/04 §11.48).

### `app/[locale]/(student)/student/classes/[centerId]/[classId]/page.tsx` — **Y17 (new)**
A class of the student's: `PageHeader` with **Leave class** as the action, the schedule and period card, the attendance counts as a dense three-up `StatGrid`, then three full-height cards from `lg` (stacked below) — upcoming sessions, exams and homework — whose rows are 44px links. Titles and times only (docs/04 §11.48).
**BUG5:** a session's row opens the session's own page.

### `app/[locale]/(student)/student/sessions/[centerId]/[sessionId]/page.tsx` — **BUG5 (new)**
One of the student's sessions: `PageHeader` with Back and the phase badge, then two columns from `lg` (stacked below) — When and where; Your attendance (status, how they came, the check-in time, the payment); Note for students. `DetailRow`s and badges only (docs/04 §25.4).

### `app/[locale]/(student)/student/discover/page.tsx`
Filter labels hand-built (in `discover-filters.tsx`). **R10a:** `FilterField`. The class card's subject-accent top border is the documented rotating subject palette (docs/04 §2), not a status colour.
**F4:** the grade filter is pre-selected from the student's account grade; its "All" option posts the explicit `all` when a grade is pre-selected.

**DES:** "Request to join" is the outlined brand button with a spinner. Still one long column on a phone — capping a browse surface is a product call — **OD-13** (docs/00 §2.2), not guessed.

**F5:** the card is the shared `ClassCard` (`components/explore/class-card.tsx`) that Explore also renders; its subject name links to the Discover class page. **Y15:** the whole card is that link; cards are one size (1 / 2 / 3 / 4 columns), the picture in a fixed 16:9 frame that zooms on hover; Classes · Branches tabs, a Branch filter, branch cards and a Discover branch page (`/student/discover/[centerId]`) — docs/04 §11.46.

### `app/[locale]/(student)/student/discover/[centerId]/[classId]/page.tsx` — **F5 (new)**
A Discover class on the shared `ClassDetail` (the Explore class page's body) under Discover's own rules — any accessible branch, blocks hide it — with the student's own status and the same `ReserveButton`. `PageHeader` with a back link to Discover.
**ADD7:** the confirmation says when the student's own number goes to the branch (docs/04 §31.5).

### `app/[locale]/(student)/student/discover/[centerId]/page.tsx` — **Y15 (new)**
The signed-in branch page: `PageHeader` (logo as `leading`, back to Discover), `BranchLocation` (address and Open in Maps, stacked on a phone), the branch's classes full width in the shared card grid, then the Teachers card. `04-design-system.md` §11.46.

### `app/[locale]/(student)/student/discover/[centerId]/revisions/[sessionId]/page.tsx` — **Y16 (new)**
The revision page under Discover's rules: the shared `RevisionDetail` (facts and **Book a seat**, stacked at 375px) with the student's own booking state. §11.47.

### `app/[locale]/(student)/student/discover/teachers/[teacherUserId]/page.tsx` — **Y16 (new)**
The teacher profile under Discover's rules (accessible branches only, blocks respected): the same layout as Explore's profile. §11.47.

### `app/[locale]/(student)/student/reservations/page.tsx`
`CardContent … pt-6` double padding. **R10a:** removed.

### `app/[locale]/(student)/student/onboarding/page.tsx`
**F4 (new).** Your studies (docs/04 §11.23): `PageHeader`, then one `max-w-xl` card per step — the grade picker and **Continue**, then (where a parent slot is free) the Invite a parent form with **Skip for now**, then the one-time code reveal and **Find classes**. Part of the student portal; the sidebar stays; nothing is gated behind it.

### `app/[locale]/(student)/student/profile/page.tsx`
Redirect only. No change.

---

## Assistant experience (route group `(assistant)`)

### `app/[locale]/(assistant)/assistant/[teacherId]/page.tsx` — **W7a (new)**
The assistant's landing page, inside its own `AppShell` (platform brand, no branch switcher, the role switcher with this teacher current; **W7b:** the nav is Home plus each granted working page): `PageHeader` "Assistant of <teacher>", one card **What you may do** (the preset and since-date, the full permission list with descriptions) and, from W7b, a card **Where you can work** listing the teacher's branches that allow assistants (44px rows) or a compact `EmptyState` "Not available at the teacher's branches". A teacher this account does not effectively assist reads as not-found. One column at every width. **W8d:** a third card **The teacher's workspaces** when the teacher owns any — each workspace where a workspace permission applies (44px rows with **Private** and **Archived**), or a compact `EmptyState` when none does. `04-design-system.md` §11.36.

### `app/[locale]/(assistant)/assistant/[teacherId]/assessments/page.tsx` — **W7b (new)**
The teacher's exams and homework for the assistant (`assessments.review`). `PageHeader` "Exams & homework" with "<teacher>'s exams and homework…" and **New exam** only with `assessments.manage`; then the teacher's list card unchanged — Type, Class and (several branches) Branch filters, the stacked link cards with type and status badges, "submitted / eligible" and **Results** on a published row. A Grader's list has no drafts. `04-design-system.md` §11.33, §11.36.

### `app/[locale]/(assistant)/assistant/[teacherId]/assessments/new/page.tsx` — **W7b (new)**
New exam or homework for the teacher (`assessments.manage`). Same three states as the teacher's page: choose a class (link rows, branch under several), the exam builder on a class, the homework builder on a session (back to the assistant's class page). The builder is the teacher's component with the assistant surface. `04-design-system.md` §11.33.

### `app/[locale]/(assistant)/assistant/[teacherId]/assessments/[id]/page.tsx` — **W7b (new)**
One assessment for the assistant (`assessments.manage`): the teacher's shared body — the builder with Publish and Delete for a draft; the read-only published view with Extend, Preview, Unpublish and Delete (no attempts) — under a `PageHeader` whose back link is the assistant's list and whose action is **Results** on a published row. A Grader is sent to the results. `04-design-system.md` §11.33.

### `app/[locale]/(assistant)/assistant/[teacherId]/assessments/[id]/preview/page.tsx` — **W7b (new)**
The student's view for the assistant (`assessments.manage`): the teacher's preview body (the student serializer only, a paused timer, a disabled Start), `max-w-2xl`, back to the assistant's assessment page. `04-design-system.md` §11.34.

### `app/[locale]/(assistant)/assistant/[teacherId]/assessments/[id]/results/page.tsx` — **W7b (new)**
Results for the assistant (`assessments.review` or `.manage`): the teacher's results body — summary stat grids, the filters, the student table from `xl` and stacked cards below, the per-question analysis — with the attempt links under the assistant's path. `04-design-system.md` §11.35.

### `app/[locale]/(assistant)/assistant/[teacherId]/assessments/[id]/results/[attemptId]/page.tsx` — **W7b (new)**
One student's attempt for the assistant: the teacher's attempt body (the facts grid, then each question with chosen and correct options as text badges; in progress, the time left and no answers), back to the assistant's results. `04-design-system.md` §11.35.

### `app/[locale]/(assistant)/assistant/[teacherId]/assessments/[id]/review/page.tsx` — **AA11 (new)**
Review for the assistant with the review grant: the teacher's Review body (Waiting for marks / Marked, stacked rows, **Mark** / **Open**), with the attempt links under the assistant's path. `04-design-system.md` §11.35.

### `app/[locale]/(assistant)/assistant/[teacherId]/classes/page.tsx` — **W7b (new)**
The teacher's classes, read-only (`classes.view`): `PageHeader` "Classes", one card of link rows (class name; branch under several; weekly slots with LTR times; the period; "n students"; an Inactive badge), each at least 44px. Stacked at every width. `04-design-system.md` §11.36.

### `app/[locale]/(assistant)/assistant/[teacherId]/classes/[id]/page.tsx` — **W7b (new)**
**ADD6:** the teacher's own number beside a student, with `students.phones`.
One of the teacher's classes, read-only: `PageHeader` with back to Classes and **New exam** when allowed; a **Sessions** card (date, LTR times, the status badge, **Add homework** on an open session when allowed) and, beside it from `xl` (below it under), **Weekly schedule** and **Students** (names only, 44px rows). `04-design-system.md` §11.36.
**ADD7:** Contact, and the cards Absent and Tell your private students, with `students.phones`.

### `app/[locale]/(assistant)/assistant/[teacherId]/requests/page.tsx` — **W7b (new)**
Requests for the teacher (`requests.manage`): the teacher's two forms (Request new session, Request a new class) in two cards side by side from `lg`, stacked below; then **The teacher's requests** — rows with the class or subject, a type badge, "via assistant" when one filed it, branch under several, day and LTR times, "Sent <date>", and the status badge (amber / green / red). No cancel control. `04-design-system.md` §11.36.

### `app/[locale]/(assistant)/assistant/[teacherId]/overview/page.tsx` — **W7b (new)**
The teacher's overview (`analytics.view`, Full): three `StatCard`s (sessions today, this week, earnings this month; one column on a phone) and a **By branch** card (branch avatar, name, one summary line). Read-only. `04-design-system.md` §11.36.

### `app/[locale]/(assistant)/assistant/[teacherId]/earnings/page.tsx` — **W8d (new)**
The teacher's Earnings for the assistant (`analytics.view`, Full): `PageHeader` "Earnings" with "<teacher>'s share…, read-only", then the teacher page's body unchanged in shape — the filter card, the notes (the window note reads "You can see back to <date> only"), the stat rows, Branches and Workspaces cards and By week — **without** the paid-out lines (no settlement figure ever reaches an assistant). A 404 without `analytics.view` anywhere. `04-design-system.md` §11.36, §11.38.

**BUG8 (note 38):** the same parts, without Workbooks and codes and without the money by payment method: an assistant never saw either.

### `app/[locale]/(assistant)/assistant/[teacherId]/workspaces/page.tsx` — **W8d (new)**
The teacher's workspaces where the assistant may work (`classes.view`, `checkin.workspace` or `payments.workspace`): `PageHeader` "Workspaces", a card per workspace (name, **Private**, **Archived** when read-only) with **Classes** (with `classes.view`) and **Sessions** link buttons, full width on a phone; one column on a phone, two from `md`. No create, rename, archive, students or settings. `04-design-system.md` §11.36.

### `app/[locale]/(assistant)/assistant/[teacherId]/workspaces/[id]/page.tsx` — **W8d (new)**
One workspace's classes, read-only (`classes.view`): `PageHeader` (workspace name, back to Workspaces, **Private**, a **Sessions** action), a card per class (name, Inactive badge, weekly slots, period · price, **Open class**); one column on a phone, two from `md`. No class form. `04-design-system.md` §11.36.

### `app/[locale]/(assistant)/assistant/[teacherId]/workspaces/[id]/classes/[classId]/page.tsx` — **W8d (new)**
One workspace class, read-only: `PageHeader` (class name, the workspace, back to its classes); a **Sessions** card with the W8a session cards (every row opens the assistant's session page; no reschedule, cancel or delete) and, beside it from `xl` (below it under), **Weekly schedule** and **Students** — names, plus the phone in an LTR run only with `students.phones` (44px rows). No enrol or remove. `04-design-system.md` §11.36.

**BUG8 (note 36):** the next 3 sessions and the last finished one, with the date filter.

### `app/[locale]/(assistant)/assistant/[teacherId]/workspaces/[id]/sessions/page.tsx` — **W8d (new)**
A workspace's sessions for the assistant: `PageHeader` (workspace name, back to Workspaces, **Private**, **Classes** with `classes.view`) and the W8a session cards from the assistant's floor, read-only, each opening its session page. `04-design-system.md` §11.36.

**BUG8 (note 36):** Next (6) and Last (3) sessions with the date and Class filters, inside the assistant's floor.

### `app/[locale]/(assistant)/assistant/[teacherId]/workspaces/[id]/sessions/[sessionId]/page.tsx` — **W8d (new)**
One workspace session for the assistant: `PageHeader` (session name, the workspace, kind, status and **Private** badges; **End session** as the action under `checkin.workspace` on a live session), an info line when archived or when the assistant may only read, then the W8c roster in the main column — **Check in**, the Attendance control and the Absent dialog with `checkin.workspace`; **Record payment** (the read-only amount), **Void** and **Refund** with `payments.workspace`; phones (LTR) only with `students.phones` — and **Details** beside it from `lg`. No receipt and no settlement verb. `04-design-system.md` §11.36, §11.37.

---

## Parent experience (route group `(parent)`)

### `app/[locale]/(parent)/parent/page.tsx`
**T7:** the selected child's booked and requested single sessions appear in Upcoming with the same Booked / Requested badges (read-only, through the same reads as the student schedule).
"No children linked" was a bare muted sentence in a padded card. **R10a:** `EmptyState`.
**F3:** zero linked children → a card with the info `EmptyState` "No child linked yet" whose action is a code field + **Continue** (it writes nothing — it carries the code to `/family/join` in the URL fragment) and the "where to get a code" line under it. Linked children at no branch yet → an info `EmptyState` naming them (**GO3B:** "No branch to show yet", the same for a child whose branches this parent cannot see). **GO3B:** "Missing a center?", one muted line under the selector here and on every parent page, and in Account → Family; always there. Otherwise as before, with a ghost **Link another child** (to Account → Family) as the header action and an info line naming any linked child who has not joined a branch.
**ADD7:** a parent who came through a teacher's number sees that teacher's sessions alone. The page looks the same.

### `app/[locale]/(parent)/parent/calendar/page.tsx` — **U7 (new)**
The selected child's month calendar, read-only, on the shared `SessionCalendar` — the same colours, legend and day list as the student's own. The child selector above it (`?child=`, kept while moving between months); no child at a branch → an info `EmptyState` with a link back to the parent portal.

### `app/[locale]/(parent)/parent/classes/page.tsx` — **Y17 (new)**
The selected child's classes: the student's My classes card grid, read-only (no Leave), with the child heading above it (the selector for two or more, `?child=`). No child at a branch → an info `EmptyState` with a link back to the parent portal.

### `app/[locale]/(parent)/parent/classes/[classId]/page.tsx` — **Y17 (new)**
One of the selected child's classes: the student's class page without Leave and without the exams and homework columns — the schedule and period, attendance counts and the upcoming sessions card in a two-column row from `lg`. Not the child's → 404.

### `app/[locale]/(parent)/parent/sessions/[sessionId]/page.tsx` — **BUG5 (new)**
The student's session page for one child, read only: the same component, with the child's name under the title. A record this parent may not see → 404.

---

**DES:** upcoming sessions capped at eight with "Show N more" (`CappedList`).

### `app/[locale]/(parent)/parent/assessments/page.tsx` — **AA12 (new)**
The child's Homework & exams, read-only (D-AA12-10, D-AA12-11): `PageHeader` with the child selector (each child once), then the published homework and exams of the child's classes at every branch and workspace — type, class, place ("Private class" for a workspace), window or deadline, the child's status badge (Not started / In progress / Submitted / Waiting for marks / Graded) and the score only where the child sees one. Rows stack on a phone; a session filter from the schedule's **Homework** link, with "Show all homework and exams". `04-design-system.md` §11.65.

### `app/[locale]/(parent)/parent/assessments/[id]/page.tsx` — **AA12 (new)**
One homework or exam for the parent: an info notice that it is read-only, the details, the result card ("Your child submitted it."), and — only when the child could see them — the score, the child's answers marked right or wrong, and an essay's mark and feedback. No button starts, answers or submits anything. §11.65.

### `app/[locale]/(parent)/parent/performance/page.tsx` — **AA12 (new)**
The parent's Performance tab for the selected child: the student's Performance view (Last 10 sessions, Last 5 exams, Last 5 homework, each against the window before), every place together and tagged. No money. §11.65.

## Platform admin (route group `(admin)`)

### `app/[locale]/(admin)/admin/centers/page.tsx`
Initial drawn with `charAt(0)` and a hard-coded `text-white` on an inline colour; "Open" a bare link; empty state was an info banner. **R10a:** `BrandAvatar`, outline `LinkButton`, `EmptyState`.
**F1:** the header gains an outline **Centers & branch limits** button (to `/admin/organizations`); the Create form opens with a **New center / Add to an existing center** segmented control — New adds the center name, English name and branch limit above the branch fields, Existing swaps them for a searchable center pick (usage on each row) and drops the owner email (docs/04 §11.21).
**Y22:** branch health — **All / Needs attention** pill links above the cards; each card gains the warning **Needs attention** block with its reasons, a two-column figures `dl` and **Setup: n of 5** with icon-and-word items. §11.53.

### `app/[locale]/(admin)/admin/centers/[id]/page.tsx`
`pt-6` double padding on three cards. **R10a:** removed. **Y5:** a **Settings** section before Delete — one card with the "Allow teacher assistants" `ToggleRow` and its own Save settings button (`branch-settings-form.tsx`), stacked at 375px, the button beside its message from `sm`.

### `app/[locale]/(admin)/admin/organizations/page.tsx` — **F1**
New, reached from the **Centers & branch limits** button in `/admin/centers`' header (no sidebar item). `PageHeader` with a back link; one card per organization (avatar, name, a "2 of 3 branches" badge — warning only when full — and an archived note); one column on a phone, two from `md`, three from `xl`.

### `app/[locale]/(admin)/admin/organizations/[id]/page.tsx` — **F1**
New. `PageHeader` (back to the list, the usage badge as meta), the **Branch limit** editor (a number field with the "lowering only stops new branches" hint, Save beside it from `sm`), and a card per branch — lifecycle badge, slug, staff/teacher/student counts, **Open** to its `/admin/centers/[id]` support view. **Y22:** **Internal notes** at the end (the add box, then the notes with author and time). §11.53.

### `app/[locale]/(admin)/admin/platform/page.tsx`
`pt-6`; a "brand" KPI border. **R10a:** both removed. **Y22:** the **Platform dashboard** — KayEdu's money (three cards and the monthly bars), Who is on KayEdu (four cards, the centers-by-state tiles, weekly sign-up bars), Activity (a table from `md`, stacked cards below), Most active branches and the adoption bars. §11.53. **FIX2:** **WhatsApp codes today**, with a bar, the counts by limit, 30 days, and **Stop all codes**.

### `app/[locale]/(admin)/admin/catalog/page.tsx`
Consistent. No change.

### `app/[locale]/(admin)/admin/teachers/page.tsx` — **W6 (new)**
Teachers (premium, D-W35): `PageHeader`, a **Find an account** card (one email field, LTR, and Find beside it from `sm`, stacked below), then either the neutral empty state "No account with that email" or one card for the match: name with a text status badge (Not premium / Premium until <date> green / Expired on <date>, plus an amber "Ends in n days"), the email row, an end-date `DatePicker` with Grant or Extend, and, while premium, **Revoke premium** behind the shared `ConfirmAction`. One column at every width; 44px targets. `04-design-system.md` §11.36.

### `app/[locale]/(admin)/admin/users/page.tsx` — **Y19 (new)**
Every account: the list pattern — one card with the type-ahead search (name, email or phone), the `ListFilters` row (Kind, Banned, Premium, Created from / to; a sheet below `md`), a count line, rows as stacked cards below `md` and a table row from `md`, `Pagination` at 50. `04-design-system.md` §11.50.

### `app/[locale]/(admin)/admin/users/[id]/page.tsx` — **Y19 (new)**
`PageHeader` (the name, Back to Users, kind / Banned / Must change password badges); a red block with the ban's reason while banned; then two thirds / one third from `lg`, stacked below: Account facts, What they belong to and Recent platform activity on the left, Account support and Ban on the right (full-width buttons below `sm`). §11.50. **Y22:** **Internal notes** in the left column after Recent platform activity. §11.53. **FIX2:** **Let them ask again** (outline, a confirmation) in Account support, while phone codes are on.

### `app/[locale]/(admin)/admin/workspaces/[id]/page.tsx` — **AA10 (new)**
KayEdu's read-only view of a teacher's workspace (D-AA10-10 … D-AA10-12): `PageHeader` (the workspace's name, "<teacher>'s workspace — KayEdu's read-only view", Back to the teacher), an info strip ("Read-only view, until <time>") with an outline **Exit view**, Money as four stat cards, then Classes, Sessions (last and next 30 days), Students (no phone), Exams and homework (no questions) and Workbooks and codes — two columns from `xl`, stacked below, each list stacking on a phone. Nothing on it writes. `04-design-system.md` §11.64.

### `app/[locale]/(admin)/admin/owners/page.tsx` — **Y19 (new)**
`PageHeader`, then one card per Owner (one column, two from `md`, three from `xl`): the name links to the account, the email, each organization with its branches and lifecycle badges. §11.50.

### `app/[locale]/(admin)/admin/watch/page.tsx` — **Y19 (new)**
`PageHeader` (the last 7 days), one card of rows (stacked below `md`): account, the self-service counts, Total, **Open** · **Ban**; a legend, then the Self-service limits `dl`. Empty: a green "No self-service activity in this period." §11.50.
**Z11:** the Self-service limits section reads the registry (`lib/limits.ts`) — the values in force, a muted "default N" beside a changed one — with **Change limits** (outline, full width below `sm`) to `/admin/limits`. §11.57.

### `app/[locale]/(admin)/admin/audit/page.tsx` — **Y20 (new)**
KayEdu's audit: the list pattern — `ListFilters` (Who, Branch, Action, From / To; a sheet below `md` — Z10: Who is any user who acted, plus Category and From time / To time, §11.56), a count line, rows as stacked cards below `md` and a row from `md`; a support row carries the **KayEdu support** `danger` badge and its session block; Details is a 44px disclosure with the before/after JSON scrolling inside its own box only. §11.51.

### `app/[locale]/(admin)/admin/centers/[id]/audit/page.tsx` — **Y20 (new)**
The same list for one branch (no Branch filter or column), with a back link to the branch's admin page. §11.51.

### `app/[locale]/(admin)/admin/billing/page.tsx` — **Y21 (new)**
`PageHeader` with **Give a subscription**; **Collected in <month>** (soft previous / this month / next) over a three-card `StatGrid`; **Prices** (D-SUB-1: every package as `PlanPrice`, See it on the website, Edit prices); search by name and `QueueTabs` by status with counts; then **Centers** and **Premium teachers**, each one card of rows (stacked cards below `md`, rows with a `ListHeader` from `md`): status badges in the fixed semantics, Record payment / Set plan / Suspend (overdue only) and Record premium payment, full width below `md`. §11.52.

### `app/[locale]/(admin)/admin/billing/new/page.tsx` — **SUB (new)**
Give a subscription (D-SUB-4): Who, Package and Was it paid as three cards, the summary with the one button beside them from `lg` (sticky) and under them below. The packages and the paid/not-paid choice are whole-card radios. §27.3.

### `app/[locale]/(admin)/admin/billing/payments/[id]/page.tsx` — **SUB (new)**
One payment (D-SUB-7, D-SUB-8): `PageHeader` with **Send on WhatsApp** (the primary), Share as a picture, Print and Void as `RowActions`; two columns from `lg`: what the payer gets, in their language with an Arabic / English switch, and beside it Proof and notes (KayEdu only) over On record. A voided one keeps only Print. §27.6.

### `app/[locale]/(print)/admin/billing/payments/[id]/receipt/page.tsx` — **SUB (new)**
The receipt on A6 paper, in the payer's language, always light: KayEdu's logo, the number, the lines, the amount in a frame, "not a tax invoice" and KayEdu's email. §27.6.

### `app/[locale]/(admin)/admin/billing/organizations/[id]/page.tsx` — **Y21 (new)**
`PageHeader` (Back to billing; Record payment, Set/Edit plan, Suspend when overdue — full width below `sm`); Standing and Plan cards side by side from `lg`; the branches with lifecycle badges; Payments — rows stacked below `md`, a voided one struck through with its badge, who and reason, Void on live ones. §11.52.

### `app/[locale]/(admin)/admin/announcements/page.tsx` — **Y22 (new)**
`PageHeader` with **New announcement**; one card per announcement (title in its own language, Published/Unpublished and audience badges, languages, Unpublish on a live one, the message, who published and unpublished); an info `EmptyState`. The New announcement dialog is wide (a sheet below `md`) with the Arabic and English fieldsets side by side from `md`. §11.53.

### `app/[locale]/(admin)/admin/limits/page.tsx` — **Z11 (new)**
`PageHeader`; one card per group (Sign-in and sign-up · Contact lookups · Account settings · One-time codes · Student self-service · Teacher requests · Premium teachers' workspaces · Exams and homework) with its description; rows stacked as cards below `md` (label, badges, what it counts; In force · Default · Allowed in three columns; Edit / Reset to default full width) and a `ListHeader` row from `md`. **Changed** is an `info` badge; **Security floor** a neutral badge with a shield. Edit is a narrow dialog (a sheet below `md`) with one numeric field, LTR, the range and default as its hint; Reset a narrow confirm. §11.57.

### `app/[locale]/(admin)/admin/billing/teachers/[id]/page.tsx` — **Y21 (new)**
`PageHeader` (Back to billing, the email; Record premium payment, Open in Users); a Standing card (premium badge, last day, paid through; a three-column `dl` from `sm`); Payments as on the organization page. §11.52.

---

## Other

### `app/[locale]/page.tsx`
Entry redirect. No UI. **DES:** signed out it is now the public landing — the public header (product mark + language toggle), the product name as `h1`, one plain line, Sign in / Create an account; a signed-in visitor is redirected home exactly as before (docs/04 §12). **F5:** the landing is gone — signed out, `/` redirects to Explore; signed in, unchanged.

---

## Public (route group `(public)`, F5)

Every page renders inside `PublicShell` (`components/explore/public-shell.tsx`: mark, Explore, language toggle, Sign in / Create account or Go to my dashboard; two rows below `sm`) and opens with `PageHeader`. Reads come only from `lib/db/public-catalog.ts` (`check:public`). **Z14:** the shell gains **What is KayEdu?** (header, every width) and a footer (the mark, one line, What is KayEdu? · Explore classes · Create an account); its header is two rows below `md` (was `sm`).

### `app/[locale]/(public)/explore/page.tsx` — **F5 (new)**
Branches / Classes as two `SoftLink` pills (the Audit tab pattern; `ViewTabs` since Y15). Branches: a card grid of `BrandAvatar` + name (and, Y15, the address — `BranchCard`), 12 per page. Y15: the class search has a Branch filter. Classes: the shared Discover filters (subject / grade / day) and `ClassCard`s, 20 per page. Both through `Pagination` + `ResultsRegion` (T4).

### `app/[locale]/(public)/explore/[slug]/page.tsx` — **F5 (new)**
`PageHeader` with the branch logo as `leading` and a back link to Explore; classes (two-up from `md`, 20 per page) beside a Teachers card (44px rows, average rating only) that drops below on a phone. **Y15:** the address and an Open in Maps button under the header; classes full width in the shared card grid, the Teachers card under them.

### `app/[locale]/(public)/explore/[slug]/classes/[classId]/page.tsx` — **F5 (new)**
`ClassDetail`: an "About this class" fact list (branch, teacher, grade, period, weekly schedule) and a "Join this class" card (price per session, a seat badge — Open / Few seats left / Full, never a number — and Enrol / Request to join). Stacks to one column below `lg`.

### `app/[locale]/(public)/explore/[slug]/teachers/[teacherUserId]/page.tsx` — **F5 (new)**
`PageHeader` with an initial avatar and the rating as a neutral badge in `meta` (omitted when none); the teacher's classes at this branch as `ClassCard`s.

### `app/[locale]/(public)/explore/teachers/[teacherUserId]/page.tsx` — **Y16 (new)**
The public teacher profile: `PageHeader` with the chosen photo as `leading` and the average as a neutral badge; an About card (bio, Teaches and Grades chips); one section per branch with its open classes and upcoming revisions in the shared card grid. `04-design-system.md` §11.47.

### `app/[locale]/(public)/explore/[slug]/revisions/[sessionId]/page.tsx` — **Y16 (new)**
`RevisionDetail`: `PageHeader` (name, branch, a `brand` Revision badge, back to Revisions); the facts card two-up from `sm` and the **Book a seat** card beside it from `lg`, stacked at 375px; a guest sees **Sign in to book**. §11.47.

### `app/[locale]/(landing)/kayedu/page.tsx` — **Z14 (new)**
What is KayEdu? — public, signed in or not, **static** (prerendered per locale; no data, no session — `check:public`). In `PublicShell` with `signedIn={null}` (the guest links) and `bleed`: a navy hero (eyebrow, the one `h1`, lead, **Create an account** + **Explore classes**, four anchor pills to the audience bands, the Reception mock-up with a check-in toast); one band per audience — centres (a payment mock-up with frozen shares, nine features 1 / 2 / 3 columns), teachers (a two-branch day and earnings; a Premium card), students (a class card), parents (a week in the four status colours) — each two columns from `lg`, the mock-up alternating sides; three pillars; How a centre starts (three numbered cards and a sign-up callout); an FAQ of eight native `<details>`; a navy closing band with a **Contact us** button (BUG6). Since BUG6 a **Plans** band (`#plans`, `PlanCards`) sits after the three pillars. Mock-ups are HTML/CSS from the tokens, one `role="img"` each, names as muted bars. Entrance motion: `reveal-rise` / `reveal-on-scroll`, none under reduced motion. Exempt from `PageHeader` (the hero carries the `h1`). docs/04 §11.59.

### `app/[locale]/(landing)/terms/page.tsx` — **GO1 (new)**
The Terms of Use: `LegalDocument` in the guest `PublicShell` — the draft notice, version, contents list (beside the text from `lg`, above it below), numbered sections, Print. Static. Exempt from `PageHeader` (it carries the `h1`). docs/04 §20.

### `app/[locale]/(landing)/privacy/page.tsx` — **GO1 (new)**
The Privacy Policy: the same layout and rules as `/terms`.

### `app/[locale]/(landing)/contact/page.tsx` — **BUG6 (new)**
Contact us: static, in the guest `PublicShell` with a `PageHeader`. Two cards (Your details, Send it) beside an aside with KayEdu's address as text, "KayEdu stores nothing from this form" and **See plans and prices** (`lg`: a 20rem column; below: under the form). The package comes from `?plan=`. No `<form>`: three ways to send — **Open my email app**, **Open in Gmail**, **Copy the message** — full width below `sm`. docs/04 §20.1.

### `app/[locale]/[...rest]/page.tsx` — **DES (new)**
The unknown-path catch-all: it calls `notFound()`, so an unknown URL renders the bilingual `app/[locale]/not-found.tsx` instead of Next's bare English default page. Renders nothing itself.

### `app/[locale]/(print)/sessions/[id]/print/page.tsx`
Print sheet — outside the shell by design. No change.

**DES:** the shared `PrintToolbar` (`components/shared/print-toolbar.tsx`); the roster prints as a sorted table (docs/04 §14.10).

### `app/[locale]/(print)/students/[id]/report/page.tsx` — **ADD4 (new)**
The report for the parent on A5 paper, always light, in Arabic or English: the dates and the language on one row, an optional comment, **Share as picture** and **Send on WhatsApp**, then the sheet itself. docs/04 §29.

### `app/[locale]/(print)/classes/[id]/report/page.tsx` — **ADD4 (new)**
The same sheet for each student of a class, one page each, at most 100 in one print; more are printed in parts. No comment. docs/04 §29.

### `app/[locale]/(print)/parent/performance/report/page.tsx` — **ADD4 (new)**
The parent's own copy of the sheet: the dates, the language, Share as picture and Print. No comment, no WhatsApp. docs/04 §29.

### `app/[locale]/(print)/teacher/workspaces/[id]/students/[studentId]/report/page.tsx` — **ADD4 (new)**
A private student's sheet, under their teacher's name. As the branch's. docs/04 §29.

### `app/[locale]/(print)/teacher/workspaces/[id]/classes/[classId]/report/page.tsx` — **ADD4 (new)**
A private class's sheets, one page each. As the branch's class print. docs/04 §29.

### `app/[locale]/(print)/schedule/print/page.tsx` — **BUG10 (new)**
Print sheet: the week for the wall, A4 landscape, rooms down and seven days across, with the shared `PrintToolbar`. No students, amounts, requests or cancelled sessions. docs/04 §26.5.

### `app/[locale]/(print)/students/[id]/card/page.tsx`
Print sheet. No change.

**DES:** the shared `PrintToolbar`, with a card-specific hint (card size, card paper, no margins).

### `app/[locale]/(print)/students/[id]/consent/page.tsx` — **GO1 (new)**
Print sheet: the guardian consent form for one student, in the language and direction of `?lang=`, with the shared `PrintToolbar`, the draft mark and lines to sign. docs/04 §20.

### `app/[locale]/(print)/students/[id]/paper/page.tsx`
**ADD6:** a private student's paper has the contact note in place of the phone and the parent.
Print sheet. No change.

**DES:** the shared `PrintToolbar`; labels stack over values (`DetailRow stacked`); the card prints at true size.

### `app/[locale]/(print)/teacher/sessions/[id]/print/page.tsx`
Print sheet. **AA7:** the one-page receipt, as the branch's (docs/04 §5 "Session receipt"), without workbook money.

### `app/[locale]/(print)/teacher/settlements/[sessionId]/slip/page.tsx` — **AA7 (new)**
The teacher's own payment slip: the branch's sheet (`SettlementSlipSheet`) under the shared `PrintToolbar`, read-only; back to their Settlements. `?print=1` opens the print window. Another teacher's session, or one not paid, is "not found". docs/04 §11.43.

### `app/[locale]/(print)/settlements/[sessionId]/slip/page.tsx` — **Y12 (new)**
The teacher payment slip: the shared `PrintToolbar`, then one A4 page — branch, teacher, session, date, time, attended, collected, discounts by who bore them, the branch share (`center.profit.view`), the teacher share paid in a bordered box, paid by, paid at, and two signature lines (**AA7:** the payer's stored signature on theirs). `settlement.manage`; a session no PAID settlement holds is "not found". docs/04 §11.43.

**DES:** its own toolbar is deleted for the shared `PrintToolbar`; the sheet sorts the roster itself, so this print is no longer unsorted.

### `app/[locale]/(print)/workbooks/[id]/sales/[saleId]/receipt/page.tsx` — **Y13 (new)**
A workbook sale's receipt: the shared `PrintToolbar`, then one A6 page — branch, workbook, copies, price per copy, method, buyer, recorded by, time, the boxed total; a voided sale prints marked Voided. `workbook.view`, windowed like the sale list. docs/04 §11.44.

### `app/[locale]/(print)/teacher/workspaces/[id]/workbooks/[bookId]/sales/[saleId]/receipt/page.tsx` — **Z8 (new)**
A workspace sale's receipt (D-Z08 item 2): the branch receipt's sheet — `PrintToolbar`, one A6 page with the workspace's name, the product, copies, price, method (Cash), buyer, recorded by, time, a codes sale's codes in full, the boxed total, Voided when voided, and "Powered by KayEdu" in the footer. The owner only (`getWorkspaceContext`). The print layout now also admits an account that owns a workspace. docs/04 §11.37.

### `app/[locale]/not-found.tsx` (not a `page.tsx`)
Carried its own copy of the locale switch. **R10a:** `LocaleToggle`.

---

## Y23 — the density sweep and the logo (D-Y23)

Every page was read against the Y4 density rules (docs/04 §15) and the brand placements (§16). The pages **touched**, and what changed; every other `page.tsx` in this file was swept and left as it is — the per-page disposition is in `docs/batch-Y-log.md`, Y23.

- **Every page inside an experience shell** — the sidebar brand row is KayEdu's logo where there is no branch (teacher with All branches, student, parent, assistant, admin) and the branch's own logo with "Powered by KayEdu" at the foot where there is one; the hub's app bar carries the logo (`components/shell/app-shell.tsx`, `hub-shell.tsx`).
- **Every `(auth)` and `(restricted)` page** — `AuthFrame` draws the logo (panel from `lg`, header below it); the page bodies are unchanged.
- **`app/[locale]/not-found.tsx`, `error.tsx`, `(print)/not-found.tsx`, `(print)/error.tsx`** — the logo on top (`PublicHeader`).
- **Every `(public)` page** — `PublicShell` draws the logo.
- **`(center)/settings/page.tsx`** (General) and the **Settings layout** — `dense` controls; the seven cards two across from 48rem of form width; fields paired by the card's width.
- **`(center)/sessions/[id]`, `students/[id]`, `teachers/[id]`**, and the two **workspace session** pages (teacher, assistant) — `DetailLayout` now splits at `xl`; below it the side cards sit under the main column, two up.
- **`(center)/workbooks/[id]`** — the details card is a third beside the stock movements from `xl`.
- **`(admin)/admin/centers/[id]`** — the six form sections are a `dense` two-across grid from `xl`.
- **`(admin)/admin/platform`** — (D-SUB-10) Ending soon is its first section, §27.5. Most active branches beside the Adoption trend from `xl`.
- **`(admin)/admin/announcements`** — two across from `xl`.
- **`(teacher)/teacher/workspaces/[id]/settings`** — a `dense` page, the two cards side by side from `xl`.
- **`(print)/settlements/[sessionId]/slip`, `(print)/workbooks/[id]/sales/[saleId]/receipt`, `(print)/sessions/[id]/print`, `(print)/teacher/sessions/[id]/print`** — "Powered by KayEdu" in the footer. **`(print)/students/[id]/card`** carries none (the ID card is the branch's).

## Z15 — pages that still did not fit or wasted space (D-Z15)

Checked with headless screenshots on staging (375 / 768 / 1280 / 1280 at 125 % zoom (a 1024 px viewport) / 1366 / 1440 / 1920, English and Arabic), unlike Y4 and Y23, which were read statically. The method and the page-by-page before / after are in `docs/batch-Z-log.md` (Z15); the rules are in `docs/04` §15 "The Z15 pass".

- **`(center)/classes/[id]`** — before: the side column was `sticky` with a viewport-height cap, so its cards were compressed and **clipped** (Key facts lost its Seats / Price rows, Sessions its period) and the roster, in the wide column, left the right third blank. After: no sticky column; Weekly schedule and the cover (picture beside its upload form) in the wide column, Key facts and Sessions in the narrow one, the roster **full width** under both as 1 / 2 / 3 cards by the card's own width. Every card whole at 1280, 1366, 1440, 1920, 125 % zoom and 375.
- **`(center)/sessions/[id]`** — before: one tall row per student in a two-thirds column, the receipt squeezed into the narrow one ("Clos/ed"), a 1,000 px blank column beside a long roster. After: the roster is a card grid in the layout's full-width `top` row (1 / 2 / 3 columns), with **Find on this roster**; the receipt takes the wide column, the Session facts and workbooks the narrow one.
- **Receipt and its printed sheet** — summary tiles auto-fit (no orphan tile on a row of its own), labels never break mid-word; the totals are on page one of the A4 sheet.
- **`(center)/settings` (General)** — before: a grid of rows, so each short card left a blank block under it (up to ~230 px). After: two CSS columns from 48 rem of form width.
- **`(center)/settings/permissions`** — before: the page scrolled ~1,300 px past the end of the matrix. Cause: the matrix's scroll box was not a containing block, so the screen-reader-only (`sr-only`, absolutely positioned) cells escaped its clip and stretched the document. After: the scroll box is `relative`; the page ends where the matrix does.
- **`(center)/settings/branding`** — the logo beside its upload form from 42 rem of card width.
- **`account`** — before: assistant roles, family and premium were half- or one-third-width cards stacked down the left. After: the small sections flow in 2 (`lg`) / 3 (`xl`) columns; the profile and security rows are unchanged.
- **`(teacher)/teacher/profile`** — the photo and public-profile cards side by side from `xl`; the public-profile card's extra top padding gone; the photo choice tiles fill by width.
- **`(teacher)/teacher/centers`** — a branch card's name wraps instead of being cut at 1024 px.
- **`(admin)/admin/users/[id]`** — before: the side column (support, ban) ended at 650 px beside a 1,550 px main column. After: Recent platform activity and Internal notes sit side by side under both columns, "What they belong to" is two columns from `xl`, the empty notes state is compact.
- **`(admin)/admin/centers/[id]`** — the six forms flow in two columns from `xl` (the short Lifecycle and Settings forms no longer leave blank blocks beside the taller Pause and Visibility ones).
- **Swept, no change needed:** `(center)/settings/{rooms, payment-methods, terms, catalog, card, staff}`, `(teacher)/teacher/dashboard`, `(admin)/admin/{platform, centers, users}` lists — no overflow and no blank block at any width.

## Z16 — the building blocks: motion, the UX laws and phones (D-Z16)

Shared components and tokens only (docs/04 §17); every page inherits them. Captured before and after with headless screenshots on staging (375 / 768 / 1280 / 1280 at 125 % (1024) / 1440 / 1920, English and Arabic; the page list and what changed are in `docs/batch-Z-log.md`, Z16).

- **Every page** — buttons press and spring back; dialogs and sheets come up from the bottom on a phone; popovers, selects, comboboxes open from their anchor; toasts arrive on an arc; spinners only after 300ms; cards 12px and card titles 14px on a phone; section headings 16px on a phone; one elevation scale. Nothing moves under reduced motion.
- **`(public)/explore/page.tsx`** and **`(student)/student/discover/page.tsx`** — the class and revision filters are one **Filters · n** button on a phone, opening a bottom sheet (four full-width selects had filled the first 375px screen); inline from `md` as before. The pages pass the filters their count and reset link.
- **The Explore / Discover / My classes card grids, KPI rows** — stagger in; class, revision and branch cards lift on hover.
- **`(center)/sessions/[id]`** — a roster card pulses once when its student is checked in.
- **`(landing)/kayedu`** — the entrance reveal is 300ms (was 480ms) and its delays are tokens.
- **Listed for Z17 (pages that bypass a shared component):** see `check:design`'s `Z17_MOTION_BYPASSES` and the log — own spinners, untokened transitions, and filter rows not yet on `ListFilters` (classes, sessions, settlements, expenses, analytics, workbooks, earnings, the teacher's settlements, assessments) and pages whose one main action should take `BottomActionBar`.

## Z17 — the page sweep: every page on the Z16 building blocks (D-Z17)

Every `page.tsx` read against docs/04 §17 and checked with headless screenshots on staging — the pages changed before and after at 375 / 1280 / 1920 in English and Arabic, the rest at 375 and 1440 (the method, the full page list and the before / after are in `docs/batch-Z-log.md`, Z17; the rules in docs/04 §17.7). Pages **touched**:

- **`(center)/reception`** — the newest Recent check-in pulses once when a check-in lands (`NewestPulseList`); the session check-in's "Looking…" line waits with `Spinner`. Nothing else on the desk moved.
- **`(center)/sessions`** — the four selects and Show moved behind **Filters · n** on a phone, the date in view at every width; **New session** in the phone's bottom bar; the KPI row two up on a phone; the list's column headings line up with their columns again (they read a constant from a client module and lost their widths).
- **`(center)/sessions/[id]`** — the roster four across from `2xl`.
- **`(center)/students`**, **`(center)/teachers`** — Register student / Add teacher in the phone's bottom bar.
- **`(center)/classes`** — the three filters behind **Filters · n** on a phone; Add class in the bottom bar (Holidays stays in the header); the holidays dialog's own spinner is `Spinner`.
- **`(center)/settlements`** — the teacher filter and Not settled only behind **Filters · n**; the date in view.
- **`(center)/workbooks`**, **`(center)/codes`**, **`(teacher)/teacher/workspaces/[id]/workbooks`**, **`…/codes`** (one view) — teacher / class / status behind **Filters · n**; New in the bottom bar.
- **`(center)/settings/card`** — the editor's transitions tokened (no visible change).
- **`(student)/student/discover/[centerId]/[classId]`** and **`(public)/explore/[slug]/classes/[classId]`** (one component) — the class's facts two-up on a phone, so **Join this class** and **Enroll** are in the first screen; three across from `xl`. Discover's upcoming sessions two across from `lg`, three from `2xl`, staggering in.
- **`(student)/student/schedule`** and **`(parent)/parent`** — Upcoming beside Past from `2xl`.
- **Every `(student)` page** — the rating pop-up's own spinner is `Spinner`.
- **`(teacher)/teacher/classes/[id]`**, **`(assistant)/assistant/[teacherId]/classes/[id]`** — a session row's actions take the rest of the row and wrap beside a fixed date column (the assistant's four verbs at 1440 had crushed the date into a column and pushed **Add exam** past the card's edge).
- **`(teacher)/teacher/sessions`** — Request a session in the bottom bar; the list staggers in.
- **`(teacher)/teacher/classes`** — the class rows' transition tokened; the list staggers in.
- **`(teacher)/teacher/assessments`**, **`(assistant)/assistant/[teacherId]/assessments`** — type / class / source behind **Filters · n**; New exam in the bottom bar.
- **`(teacher)/teacher/assessments/[id]/results`**, **`(assistant)/assistant/[teacherId]/assessments/[id]/results`** — the search stays at the top; status and sort behind **Filters · n**.
- **`(admin)/admin/catalog`** — the system tabs' transition tokened.
- **`(auth)/invite/[token]`** — the "Accepting…" line waits with `Spinner`.

**Swept, no change needed** (no bypassing markup, nothing wider than the screen, no blank block, the width used): every other page in this file — the dashboard, expenses, analytics and discounts, approvals, refunds, audit, the student / teacher / class / workbook / code detail pages, Promote, every Settings page, Account, Notifications; Discover, Explore and its branch, teacher and revision pages, My classes, the student's class page, calendar, exams, profile, requests, onboarding; the teacher's dashboard, calendar, students, branches, profile, workbooks, codes, approvals, assistants, settlements, earnings, workspaces; the rest of the assistant portal; the parent's classes and calendar; every admin page; the auth and restricted pages, the landing page and not-found. The print pages are print layouts (docs/04 §14.10) and were read, not captured.

## UI1 — every page, every screen size (D-UI1)

Every `page.tsx` opened from a production build at fifteen sizes, 360 to 3840, in English and Arabic; the rules are in docs/04 §19, and each page's result is in `docs/batch-UI-log.md`, "Every page". What changed, by page (the shared parts behind most of it — `content-shell`, `PageHeader`, `ListTable`, `RowActions`, `StatCard`, the dialogs — are in docs/04 §19):

- **`(center)/reception`** — All sessions is not on a phone (the menu has it), so the search starts higher; the student's own class comes first in the check-in list; the attending banner is solid. Four session cards across from 1920, five from 2400.
- **`(center)/sessions`**, **`students`**, **`teachers`**, **`classes`**, **`workbooks`**, **`codes`**, **`expenses`**, **`(admin)/admin/users`**, **`billing`**, **`audit`**, **`limits`** and every Settings list — a table list follows its own width: cards, two columns of cards, then the table. Names are never cut; Deactivate is a quiet button.
- **`(center)/sessions/[id]`** — the students' note sits under the receipt while the session is open; the roster is five or six across on a large monitor.
- **`(center)/classes/[id]`** — Remove and Block are quiet buttons beside the name.
- **`(center)/analytics/discounts`** — the short lists stand side by side from `xl`.
- **`(center)/workbooks/[id]`**, **`codes/[id]`** — the facts two across beside the stock movements; buttons two across on a phone.
- **`(center)/settings`** — the public listing second and Teacher requests across the full width, so the columns end together; **`settings/hours`** — a day can be copied only when it has times; **`settings/staff`** — branch grants two across.
- **`(student)/student/assessments/[id]`**, **`(parent)/parent/assessments/[id]`** — a comfortable reading width; the exam's countdown and bottom bar are small on a short screen.
- **`(parent)/parent`** — class names wrap and the status stays at the row's end.
- **`(teacher)/teacher/classes`**, **`sessions`** — the request forms ask for a branch first, say when they are checking the rooms, and keep Send in reach.
- **`(teacher)/teacher/earnings`** — with one branch, its figures are shown once, not twice.
- **`(teacher)/teacher/students`** — two across from a tablet; **`teacher/centers`**, **`teacher/assistants`**, **`teacher/assessments`** and every workspace page — a card's buttons two across on a phone.
- **`(assistant)/assistant/[teacherId]`** — two columns; **`requests`** — the teacher's requests under the short form.
- **`(admin)/admin/centers`**, **`organizations`**, **`owners`** — four cards across from 1920, five from 2400; **`users/[id]`** — each section in a card; **`workspaces/[id]`** — Open is a normal button.
- **`(public)/explore`** and its pages — an English address reads in the right order on an Arabic page.
- **`(admin)/admin/announcements`**, **`(admin)/admin/billing`**, **`(center)/workbooks/[id]`** (pass 3) — the buttons keep their own width from 640px, so the text beside them is not crushed.
- **`(teacher)/teacher/centers`** (pass 3) — a card's two request buttons stand side by side only when the card has room.
- **`(center)/settings/hours`** (pass 3) — a day's row follows its own width; **`settings/staff`** — the role has a fixed column, so emails keep their space.
