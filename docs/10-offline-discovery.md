# 10. Offline desk: discovery and plan (OF0)

- Date: 24 Dec 2026
- Branch: dev
- Status: **not planned** (founder, 27 Dec 2026; `05-phase-2-backlog.md` entry 93). Kept as a study. The "one form, one record" table of section 5.7 stays: every sale and every new student uses it.
- When it was written: **discovery only.** Nothing in the app was changed, no package was installed, no migration was run and nothing was written to a database. Nothing here is decided until section 11 is answered.

## The short answer

**Yes, the reception desk can keep working without internet for a limited time**, and the money rules stay exactly as they are. The desk writes down *what happened* ("this student, this session, cash, EGP 100, 18:42"). When the internet returns, the server checks each line and records it through the same code as today. The browser never works out anyone's share.

What you would get:

1. **Works offline:** check-in (card or code), marking Present / Late / Absent for a student who has not paid, taking a payment with its discount, selling a workbook or code card.
2. **Does not work offline:** void, refund, changing the cut or hours, ending a session, paying a teacher, adding a new student, enrolling in a class, Settings. These need the server or a person's judgement.
3. **You control the time** from the admin console: 0 (off) to 60 minutes.
4. **The desk is downloaded once** per browser on each PC. It is still there after closing the browser and after restarting the PC. Today nothing is kept that way: every page comes from the server on every visit, and nothing opens offline.
5. **A "Reset every device's cache" button** in the admin console, which sends unsent work first and never deletes it.

What you should know before deciding:

- **It is the largest single piece since the money ledger.** Every screen today is built on the server, so an offline desk is a second, smaller desk that runs in the browser. The plan is six prompts (section 10).
- **If the internet is already down when you open in the morning, the desk opens but cannot record.** The time limit counts from the last contact with KayEdu, which was last night.
- **Two offline desks cannot see each other.** Both can take money from the same student. KayEdu will record one payment and show the other as "already paid", and someone gives the cash back.
- **A session that was ended while the desk was offline needs a new rule from you.** Today a closed session never accepts money, so that cash would have nowhere to go (decision 4).
- **One mistake existed online, without any offline work, and is fixed.** If the connection dropped at the wrong moment and staff pressed Retry, a workbook could be sold twice (section 5.7).

### Words used here

| Word | Meaning |
|---|---|
| Snapshot | The copy of today's desk data kept in the browser: names, codes, sessions, prices. It can be deleted at any time and downloaded again. |
| Outbox | The list of things done offline and not sent yet. It is never deleted automatically. |
| Entry | One line of the outbox: one check-in, one payment, one sale. |
| Sync | Sending the outbox to the server when the internet returns. |
| Window | How many minutes the desk may keep recording without contact with KayEdu. |

---

## 1. Scope: every action at the desk

"Writer" is the function that changes the database. "Audit" is the audit-log row it leaves. **None of these actions sends a notification to a student or parent except where the table says so.**

### 1.1 The actions that make sense offline

| Action | Server action → writer | Tables | Money | Audit | Offline |
|---|---|---|---|---|---|
| Find a student (code, QR, name) | `resolveReceptionInputAction`, `searchStudentsForReceptionAction` (`reception/actions.ts`) → `resolveStudentInput` (`lib/db/reception.ts`) | reads only | no | none | **Yes**, from the snapshot |
| Check in (first time) | `checkInAction` → `createAttendance` (`lib/db/attendance.ts:150`) | `SessionAttendee`; links a confirmed `SessionBooking` | no | none | **Yes**, checked again by the server |
| Check in again (was "Not arrived") | `checkInAction` → `recheckInAttendee` (`:447`) | `SessionAttendee`, `SessionAttendanceChange` | no | `attendance.correct` | **Yes**, checked again |
| Booked student arrives | the same check-in; the booking is linked by itself | as above | no | none | **Yes** |
| Present ↔ Late, or Absent for a student who has **not** paid | `setAttendanceAction` (`sessions/actions.ts:271`) → `changeAttendanceStatus` (`:276`) | `SessionAttendee`, `SessionAttendanceChange` | no | `attendance.correct` | **Yes**, checked again. Needs `attendance.correct`, which a receptionist does not have by default |
| Record a payment, with the session's discount | `checkInAction` or `recordPaymentAction` (`:654`) → `recordPayment` (`lib/db/payments.ts`) | `Payment` | **yes** | `payment.record`, `payment.discount` | **Yes**, checked again; shares worked out by the server at sync |
| A discount for this student only | the same, `payment.discount` permission | `Payment` | **yes** | the same | **Yes**, with a check on the amount (section 5.3) |
| Sell a workbook or code card | `sellWorkbookAction` (`workbooks/actions.ts:197`) → `sellWorkbook` (`lib/db/workbooks.ts`); at check-in `sellSessionWorkbooksOrThrow` | `WorkbookSale` and stock | **yes** | `workbook.sale` | **Yes**, checked again; stock may have run out |

### 1.2 The actions that stay online

| Action | Server action | Why not offline |
|---|---|---|
| Absent for a student who **has paid** | `setAttendanceAction` | It voids the payment. It is a void. |
| Void a payment | `voidPaymentAction` (`:815`) | It corrects a record the desk may be seeing out of date, and needs a reason and a permission. |
| Refund | `refundPaymentAction` (`:865`) | Cash leaves the drawer and settlements may change. |
| Set a session-wide discount | `setSessionDiscountAction` (`:772`) | It changes what every other desk collects. |
| Overtime, hours, cut | `changeSessionHoursAction` (`:1201`) | It voids and re-records every payment of the session (D-AA6-3). It notifies students when the session has not started. |
| End session | `endSessionAction` (`:962`) | It is final and marks everyone else Absent. Done with old data, it would mark people Absent who arrived at another desk. |
| Cancel, reschedule or delete a session, change rooms | `:922`, `:1036`, `:1388`, `:1118` | Affects other rooms, teachers and students. Cancel and reschedule notify students. |
| Add a new student | `addNewAttendeeAction` (`:333`) | It must look for an existing person and take the next student code. Two offline desks would give the same code to two people. |
| Enrol in the class at check-in | `checkInAction` → `enrolAndCheckIn` (`lib/db/staff-add.ts`) | It takes a seat in the class. Offline, the desk offers **This session only**. |
| Change a student's grade, move them up | `runGradeStep` (`lib/staff-add-step.ts`) | It ends enrolments. Offline, only **Continue** is offered. |
| Add to a future session, cancel a booking | `addToFutureSessionAction` (`:560`), `cancelBookingAction` | Not urgent, and it needs seat counts. |
| Pay teacher, Settings | settlements, settings | A paid settlement is final. |

### 1.3 The answer you expected, tested

You expected check-in, attendance change, payment with discount, workbook sale and receipt printing to work offline. Four of the five hold. **The receipt does not hold as written**, because KayEdu has no receipt for one payment. It prints:

- the **session receipt**, only after a session is closed, built on the server, with shares for those allowed to see them;
- the **workbook sale receipt**, one per recorded sale.

Neither exists while offline: the session is not closed and the sale is not recorded. If you want paper in the student's hand, the honest version is a small **provisional slip**: student, session, amount, method, time, and the words "Not yet recorded in KayEdu". That is a new thing (decision 10).

One more limit: a **change of attendance** offline is only possible for a student who has not paid. For a paid student it would be a void.

### 1.4 Who can use the offline desk

It keeps the permissions the person had at the last contact: `reception.use`, `attendance.record`, `attendance.correct`, `payment.record`, `payment.discount`, `workbook.sell`. The server checks them **again** at sync, so a right removed during the outage is refused. There is no offline desk for "Whole Management" (several branches at once), and none for KayEdu staff in support mode.

---

## 2. What the desk needs in the browser

### 2.1 Measured on staging

Read-only queries, inside read-only transactions, 24 Dec 2026. Staging has 27 centers. **It holds sample data, not a real branch**, so treat the per-student figure as the useful one.

Largest branch: 113 active students, 99 active enrolments, 13 sessions today, 20 on its busiest day (43 people on the rosters), 8 payment methods, 12 workbooks and code cards. The second and third branches have 45 and 20 students.

| Part | Raw | Compressed (what is downloaded) |
|---|---|---|
| Students (names in both languages, code, grade, system) | 20.8 KB | 5.7 KB |
| Sessions of the busiest day | 7.6 KB | 1.4 KB |
| Rosters | 8.2 KB | 2.6 KB |
| Enrolled students per session | 2.0 KB | 0.6 KB |
| Payment methods | 0.5 KB | 0.3 KB |
| Workbooks and code cards | 2.3 KB | 0.7 KB |
| Teachers, grades and subjects, rooms | 3.9 KB | 1.9 KB |
| **Whole snapshot, without phones** | **45.4 KB** | **11.3 KB** |
| Student phones, if they were stored | 7.7 KB | 3.0 KB |

- A student costs about 184 bytes, or about 50 compressed. A branch of 5,000 students would be roughly 0.9 MB, or 250 KB compressed. That is a calculation, not a measurement.
- The part that changes during the day (sessions, rosters, stock) is 4.6 KB compressed. Refreshing it every minute for 12 hours is about 3.3 MB a day.
- The part that rarely changes (students, methods, subjects) is 7.4 KB, downloaded only when it changed.

### 2.2 What to store, and what never to store

| Stored | Why |
|---|---|
| Student name (English and Arabic), student code, grade and system | To confirm the right person and show the grade warning |
| Today's sessions: class, teacher, room, times, late limit, price, session discount | To choose the session and show the amount |
| Enrolled, booked, blocked for this session (yes or no), checked in, paid (yes or no) | To avoid mistakes the desk can already see |
| **Amount to collect**, worked out by the server | So the browser does no money arithmetic for the normal case |
| Payment methods, workbooks with price and stock | To record and sell |
| The signed-in staff member's id, name and permissions | To label entries and hide what they may not do |

| Never stored | Why |
|---|---|
| Student and parent **phones**, emails, addresses | Not needed to check someone in. **So searching by phone needs the internet.** |
| Parent names, notes, block reasons, birth dates | Not needed |
| Whether a student has a KayEdu account | Not needed |
| **The center's cut and the teacher's share** | The desk does not need them, and many staff may not see them (`center.profit.view`) |
| Past sessions and old payments | Not needed, and limited by the data window |
| Other branches | One branch per snapshot |

**The QR card needs nothing extra.** The scanner is a USB one that types like a keyboard, and the card holds the branch id and student code. `parseScannedStudentInput` (`lib/id-card.ts`) reads it without a server.

**Name search can be the same as online.** Batch AA14, in progress in the working tree and not committed when this was written, adds `lib/search.ts`: one search rule that already runs in the browser. The offline desk should use it, so AA14 should be finished first.

---

## 3. How it runs in the browser

### 3.1 What exists today

No service worker, no app manifest, no browser database. Pages are built on the server for each visit (`(center)/layout.tsx` reads who is signed in). Every change is a "server action", which cannot run without the server. **So nothing at the desk works offline today**, and turning offline on is not a setting.

### 3.2 The pieces

1. **A service worker**: a small script the browser keeps for the site. When a page cannot be fetched, it answers from its own store.
2. **An offline desk page**: a new page with no personal data in it, built once at deployment in English and Arabic, outside the `(center)` folder. The public `/kayedu` page is already built this way. It fills itself from the snapshot.
3. **Two browser databases** (IndexedDB): the snapshot, which can be thrown away, and the outbox, which cannot. Keeping them apart means "clear the cache" can never touch unsent money.
4. **New server addresses** (`/api/desk/…`) for the heartbeat, the snapshot and sync. They cannot be server actions, because Next.js gives server actions new ids between builds [1]: an entry saved before a deployment would have no address after it.

When the connection drops, the desk moves to the offline page and keeps what was typed in the scan field. When it returns and the outbox is empty, the normal desk is back.

### 3.3 Which library

| Option | Fits Next.js 16? | Verdict |
|---|---|---|
| `next-pwa` | It is a webpack plugin. Next.js 16 builds with Turbopack by default [2]. | **No** |
| Serwist | Its Turbopack guide adds three packages and serves the worker from a route [3]. A separate guide says its other package needs `next build --webpack` [4]. The Next.js documentation names it as an option for full offline caching [5]. | Works; the fallback choice |
| **Hand-written worker** | No dependency. It keeps one page in two languages and the files that page uses. | **Recommended**: the job is small, and every line touching the desk is ours to read |

For the browser database, use `idb`, a thin wrapper over what the browser already has. Dexie adds a query language the desk does not need, since a whole snapshot fits in memory.

**What the worker keeps:** the offline page in both languages, its JavaScript and CSS, the fonts and the logo. **What it never keeps:** any signed-in page, any `/api` answer, anything of a teacher, student or parent.

Measured on the 24 Dec build, the reception page uses 1,307 KB of JavaScript (417 KB compressed), 120 KB of CSS (21 KB compressed) and 151.5 KB of fonts. The offline page should need less. Every page today also carries **all** the interface text: 356 KB in English and 506 KB in Arabic (100 and 123 KB compressed). The desk needs six of the 99 groups, about 22 to 27 KB compressed.

### 3.4 Is the site downloaded once? The plain answers

| Question | Today | With the offline desk |
|---|---|---|
| Is the site downloaded once, or every visit? | The code files are kept by the browser. **Every page is fetched from the server on every visit.** | The desk page is downloaded **once per browser on each PC**, and again only after an update. |
| Close the browser and open it again? | You need the internet. | The desk opens offline. Unsent entries are still there. |
| Restart the PC? | You need the internet. | The same. The window keeps counting: 12 minutes before the restart plus 5 minutes of restarting is 17 minutes used. |
| Another browser on the same PC? | – | It is a separate copy and must be opened online once. |
| Another PC? | – | The same: once online, per PC. |
| Private (incognito) window? | – | Everything is deleted when it closes, **including unsent entries**. The desk should refuse to go offline there where it can tell, and staff should be told not to use it. |
| Someone clears the browser's data? | You are signed out. | **Unsent entries are lost.** No website can prevent this. |
| First visit with no internet? | Nothing opens. | Nothing opens. The desk must be opened online once, by that person, at that branch. |
| Morning, internet already down? | Nothing opens. | The desk opens and can look up students, but cannot record: the window ended overnight. |

**Can the browser delete it by itself?** It may when the disk is nearly full, starting with the sites not used for longest. A site can ask for its data to be kept (`navigator.storage.persist()`). Chrome and Edge answer on their own, based on how much the site is used; Firefox asks the person [6]. Google describes automatic clearing in Chrome as rare [7]. Safari deletes the data after 7 days without a visit [6]. The offline desk should ask for permanent storage, and show in the desk's status when the browser said no.

### 3.5 Updates

- A new version is downloaded in the background and starts the next time the desk is opened, or when it is idle with an empty outbox. It never swaps the page while someone is working or while entries wait.
- Every entry carries the version it was written with. The server keeps accepting older versions, so **an update never blocks or loses the outbox**.

---

## 4. The offline window

### 4.1 The setting

`PlatformSetting.offlineWindowMinutes`, on a new "Offline desk" card in the admin console. Whole minutes, **0 to 60**; 0 turns the feature off. The change is audited (`platform.offline.update`). It is for the whole platform and not per branch; a per-branch value can be added later.

A desk that is online learns a new value within half a minute. A desk that is already offline keeps the old one until it reconnects, because nothing can reach it.

**The default:** the prompt proposed 15. Your own words were "couple of mins or half hour or so on", which 15 does not cover. I recommend **30** (decision 1).

### 4.2 Knowing that the internet is gone

The browser's own signal (`navigator.onLine`) is not enough: its documentation calls it unreliable [8], and it stays "online" when the Wi-Fi works but the line behind it is dead. So:

- while the desk is on screen, it asks KayEdu "are you there?" every 30 seconds (a heartbeat);
- any save that fails to reach the server triggers the same question at once;
- two failures in a row mean offline.

This also covers the server itself being unreachable. It happened to staging on 23 Dec, when most of a morning's connections failed.

**This touches a standing rule.** The project has "no timer, no polling" (CLAUDE.md rule 12, written for assessments and notifications). The exam page already has a heartbeat, so there is a precedent, but the exception must be recorded (decision 13). One open desk makes 120 small requests an hour, about 43,000 a month at 12 hours a day.

### 4.3 The signed pass

Each successful heartbeat returns a small **signed pass**: this person, this branch, issued at this time, valid for so many minutes. Every offline entry carries it. At sync the server checks its own signature and that the entry's time falls inside the pass.

This matters because the time limit must be real on the server, not only a button that turns grey. It needs one new secret in the environment (`OFFLINE_PASS_SECRET`) and no library. KayEdu signs nothing itself today.

It does not stop a dishonest person who also changes the PC's clock. It limits how far they can go, and each entry keeps both times: when it was done, and when it arrived.

### 4.4 What staff see

| State | Banner | What works |
|---|---|---|
| Online | none | Everything, as today |
| Offline, time left | Amber: "No internet. You can keep working for 24 minutes. 6 not sent yet." | Section 1.1 |
| Last 5 minutes | Amber, stronger: "4 minutes left." | Section 1.1 |
| Time over | Red: "The offline time is over. 9 entries are saved and will be sent when the internet returns." | Looking up students. No new entries. |
| Back online | Blue: "Sending 9 entries…" | The normal desk when done |
| Something refused | Red badge, "Needs attention (1)" | Everything, and the list to resolve |

**At the end of the window nothing is deleted.** The desk stops accepting new entries and keeps trying to send the old ones.

The window starts from the last contact and is renewed when the desk is back online **and** the outbox has been sent. A connection that returns for two seconds therefore does not give another 30 minutes with unsent money.

### 4.5 The sign-in session does not limit the window

KayEdu uses Supabase to sign people in. The short-lived part lasts one hour by default, and the renewal part does not expire by itself [9]. The server renews it on the next request, so a desk that was offline for 60 minutes is still signed in. **The window does not need to be shortened for it.**

- The renewal part can be used once, with a 10-second allowance [9]. After reconnecting, the desk sends **one** request first and only then the rest.
- If the person was removed, banned or must change their password in the meantime, the server says so. The outbox stays, and the desk says "Sign in again to send 9 entries".
- While offline nobody can sign in. The offline desk works only for the person who was last signed in on that browser.

### 4.6 Signing out or closing with unsent work

| Case | Proposal |
|---|---|
| Sign out, online, with unsent entries | Send first, then sign out. If one is refused, it is already on the server under Needs attention, so sign-out goes on. |
| Sign out, offline, with unsent entries | **Blocked**, with the reason and the count (decision 5) |
| Close the tab or the browser | The browser's "Leave site?" question. Nothing is lost if they leave. |
| Signed out by force (removed, banned, expired) | The outbox stays on the PC until that person, or the branch's Owner or Manager, sends it |

---

## 5. Sync and money

### 5.1 What an entry holds

One entry per action. The check-in panel's single button can therefore write three: the check-in, the payment and a workbook sale, all saved together. Each holds:

- a **unique number made by the browser** (UUID);
- the branch, the staff member, the device and the signed pass;
- the kind of action and the version of its format;
- the time on the PC, corrected by the difference measured at the last contact;
- the session and the **student** (never the roster line, which may not exist yet);
- for money: the method, copies, the discount as entered, the **amount shown to the staff member**, and the stamp of the session's discount.

It never holds a share, a cut or a split.

### 5.2 Sending

In order, oldest first, one address per kind: `/api/desk/v1/check-in`, `/attendance`, `/payment`, `/sale`. For each entry the server:

1. finds who is signed in, and that person's own link to **the entry's branch**. It never uses the branch that happens to be selected in the browser;
2. checks the pass and the permission;
3. in **one database transaction**, writes the entry's number in a new table `OfflineMutation` and calls the same writer as today;
4. stores the result in the same row and answers.

**Sending twice is safe.** The number is unique, so a second copy finds the first one's stored result and changes nothing. This is what makes "the internet dropped during the sync" harmless.

If a check-in is refused, its payment is not attempted. It goes to Needs attention with it.

`OfflineMutation` holds: the number (primary key), branch, staff member, device, kind, a fingerprint of the content, the time done, the time received, state (recorded, refused, resolved, discarded), the reason key, the ids of what was created, flags, and who resolved it. It has a `centerId` like every tenant table. It must be scoped, have row security on, and answer "conflict" with no detail if the same number arrives with other content or from another branch.

**The table exists since OF-FIX1 (24 Dec 2026)**, for workbook sales from the online desk: number, branch, staff member, kind (`SALE`), fingerprint, result (the ids of the sales) and time received. OF3 adds the device, the time done, the state, the reason, the flags and who resolved it, and more kinds. Two things to know when extending it. Today a refusal stores nothing, so the form can be corrected and sent again; a refused offline entry must be stored. And nothing deletes old rows yet.

### 5.3 The money rule

**Shares are worked out and frozen when the entry reaches the server, by `lib/money.ts`, using the class's price and cut at that moment.** The payment row is created then, so "frozen at the instant of recording" (rule 2) stays literally true.

Could the prices from the moment the cash was taken be used instead?

| | Price and cut **at sync** (recommended) | Price and cut **at the time of the cash** |
|---|---|---|
| Fits today's code | Yes, `recordPayment` unchanged | No. It would need a history of prices and cuts that KayEdu does not keep, and a second way to record money |
| A cut changed on the session meanwhile | Matches KayEdu: a cut change already re-splits every standing payment of the session (D-AA6-3), so all payments of one session end with one cut | One session with two cuts, or two mechanisms fighting |
| Student paid the old price | Must be caught, see below | Handled |

**Two safeguards make it safe:**

1. **The amount must match.** The entry carries the amount the staff member saw and collected. If the server's amount differs by even one piastre, it records nothing and asks a person. `recordPayment` does not check this today (it checks only the session discount's stamp), so this is new code.
2. **A changed cut is flagged.** The snapshot carries a meaningless stamp of the cut, not the cut. If it changed, the payment is recorded under the current cut and marked "recorded offline, the cut changed meanwhile". Only people who may see shares see it. The student paid the same amount, so nobody at the desk has anything to do.

A cut edited on the **class** (not the session) affects only later payments. An offline payment taken before that edit but sent after it gets the new cut. The flag is how you find out. With a window of at most 60 minutes this should be rare.

**The student's own discount.** Today the browser asks the server for the preview. Offline, the desk may work out **the amount to collect only** ("20% off EGP 100 is EGP 80"), and the server compares it. The part each side bears is entered but never shown as amounts offline.

### 5.4 Which time counts

- **Present or Late** uses the time the student arrived. Arrived 18:10, sent 18:40, session at 18:00 with 15 minutes allowed: Present.
- **A workbook sale** is dated when it was sold, so a sale at 23:58 stays on its day.
- **A payment's `recordedAt`** stays the server's time, because that is when the ledger recorded it. The desk's time is kept on the entry and shown beside it. Reports count session money by the **session's date**, so a late sync never moves money to another day.

### 5.5 Every refusal, and what about the cash

Refused entries go to **Needs attention**. They are stored on the server, so a Manager sees them from any device, with the total of cash not yet settled. That total is a to-do list. It is never revenue and never a student's balance.

| The server finds | Result | What the person does |
|---|---|---|
| The same entry again | Earlier result returned | Nothing |
| Already checked in at another desk | Counted as done; the first time stands | Nothing |
| Checked in, grade does not match, and the desk did not know | Recorded and flagged | Nothing |
| **Already paid** | Refused | "Already paid, cash, 18:05, by another desk." If cash was taken twice, give it back and press **Cash returned** |
| **The amount is different now** (price or session discount changed) | Refused | **Record at the new amount** after collecting or returning the difference, or **Cash returned** |
| Payment method switched off | Refused | Choose another method, send again |
| Discount larger than one side's share | Refused | A Manager changes the discount, or cash returned |
| One-time session with no cut set | Refused | A Manager sets the cut, send again |
| Not enough stock | That sale refused; **the lesson's payment stands** | Add stock and send again, or cash returned |
| Workbook price changed or no longer sold | That sale refused | As for a changed amount |
| Student blocked or deactivated meanwhile | Refused | Cash returned |
| **Session cancelled or rescheduled** | Refused, check-in and payment | Cash returned |
| **Session ended** | See 5.6 | See 5.6 |
| Permission removed, or person removed | Refused | An Owner or Manager decides |
| Done after the window ended, or sent more than 72 hours later | Refused | An Owner or Manager decides |

Every choice is written down: who, when, which. "Record at the new amount" creates a **new** entry that points to the old one. Nothing is edited. If someone throws an entry away, only an **Owner** can, and it is audited (`offline.discard`). That keeps the rule already written for M21.

Today, "already paid" at check-in is silently ignored, because online the desk sees it first. Offline it must be shown.

### 5.6 The session that closed meanwhile

Two ways this happens: an Owner presses End session from a phone while the desk is offline, or the day ends at midnight before the desk reconnects.

**Today's rule (R2): a closed session is final.** No attendance, no payment, no reopening. Applied as it is, a student who came and paid at 19:10 stays Absent for good, and their cash can never be recorded.

**Proposal, a narrow exception.** An entry is accepted into a closed session only when all of these hold:

1. it was done **before** the session closed, inside a valid pass;
2. it arrives within 72 hours;
3. **the teacher has not been paid for that session.** A paid settlement is final, and a second one for the same session is refused, so the teacher's part of a late payment could never be paid out;
4. it is a check-in, a payment or a sale. Never an edit of something already there, except turning the automatic "Absent" of that student into Present or Late.

It is audited on its own (`session.lateEntry`), and the session receipt says "2 entries added after closing (offline desk)". If the teacher was already paid, the entry goes to Needs attention and the cash is returned or handled by the Owner outside KayEdu.

**This changes a settled rule, so it is yours to decide (decision 4).** An existing switch, `historicalBackfill`, looks similar but is only for the seed and the checks. It must not be reused.

### 5.7 A double sale after Retry (fixed at OF-FIX1)

Found while reading `checkInAction`. When a save fails to reach the server, the desk offers **Retry**, which sends the same form again. If the first one *did* arrive and only the answer was lost:

- attendance is safe: one row per student per session;
- the payment is safe: one active payment per roster row;
- **a ticked workbook is sold a second time.** The sale also runs when the payment answers "already paid", and nothing marks the two requests as the same one. The same is true of **Sell** at the desk.

**Confirmed, then fixed, on 24 Dec 2026 (OF-FIX1).** A `check:workbooks` case sent the same check-in twice and got two sales, then four times at once and got four; the Sell dialog did the same. The payment was recorded once each time. Now each opened form carries a number made in the browser, stored with the sale in `OfflineMutation` (section 5.2), and the same number again answers with the first sale. This covers check-in, enrol and check in, the roster's Record payment, Sell at the desk, on a workbook and on a session, and a workspace's Sell and Record payment.

**What it does not cover:** if the answer is lost and staff close the form instead of pressing Retry, the next form is a new one and sells again. Look at the workbook's sales first. The three other forms with the same weakness (Pay teacher on a workbook, workbook stock, Add expense) were fixed in UI1.

---

## 6. "Reset every device's cache"

A number on the platform settings, `clientCacheVersion`, and a button in the admin console with a confirmation. Pressing it raises the number and is audited (`platform.cache.reset`).

Each device compares the number at every heartbeat and page load. When it differs, the device:

1. **sends the outbox first.** If something cannot be sent, it waits and tries again;
2. deletes the kept page files and the snapshot;
3. reloads and downloads everything fresh.

**It never deletes the outbox.** The outbox is a separate database and the reset code has no access to it.

| | A normal deployment | The reset button |
|---|---|---|
| When | Every release | When something looks stuck or wrong |
| Who starts it | Automatic | A KayEdu admin |
| What changes | Changed files only, at the next opening of the desk | Everything, at once |
| Snapshot | Kept, refreshed as usual | Deleted and downloaded again |
| Unsent entries | Kept | Sent, or kept |
| Signed out? | No | No |

- **How fast:** a desk that is open and online, about half a minute. A closed one, at its next opening. An offline one, when it reconnects.
- **Teachers, students and parents** have nothing stored, so there is nothing to delete for them. Their open pages reload at the next click.
- It is not a security tool: it does not sign anyone out and cannot reach a stolen PC that stays offline.

---

## 7. Security and privacy

**What changes:** today a student's name leaves the server only for a page on screen. With this, the names and codes of a whole branch, mostly minors, sit on the desk's disk. OD-2 (legal review of minors' data) is still open, and this must be added to it.

| Topic | Finding and proposal |
|---|---|
| **How little** | Section 2.2: names, codes, grades. No phones, parents or notes. This is the strongest protection available. |
| **Encryption** | See below |
| **Sign-out** | The snapshot is deleted. Nobody signs out with unsent entries (4.6). |
| **Another person signs in on the same browser** | The first person's snapshot is deleted. Their unsent entries stay, and the newcomer sees only a count. The branch's Owner or Manager may send them. The record then shows both people: who did it and who sent it. |
| **Not used for a while** | The snapshot is deleted after 7 days without use, at the next opening. A PC never opened again keeps it, which is why disk encryption matters. |
| **Another branch on the same PC** | Everything is stored per person **and** branch. Switching branch deletes the old snapshot. The server checks every entry against the person's own link to that branch. |
| **Support mode** | No offline desk in support mode. If an admin's old entries arrive during a support session, the server refuses the money as it does today, twice: in the code and in the database trigger `AuditLog_support_mode`. The new actions must be added to both lists. |
| **Forged requests** | The new addresses must use the existing same-site check (`lib/same-origin.ts`), because Next.js protects only server actions by itself. |
| **A rule to amend** | "Never store a payment in the browser" (D-AA3, `lib/client/draft-store.ts`). The outbox does exactly that. It needs a recorded exception for the outbox only (decision 13). |

**Encryption, honestly.** Three options:

1. **A key kept only in memory.** Truly protects the disk, but the key disappears when the browser closes. The desk would be empty after a restart, which is the opposite of what you asked for.
2. **A key kept beside the data.** Survives a restart. It stops someone reading the files casually, but not someone who can open the browser as that Windows user.
3. **No encryption by KayEdu.** Store little, delete early, and use the PC's own protection: a Windows password and BitLocker or device encryption.

I recommend **3**, written into the onboarding steps of each center. Option 2 can be added later without changing the design. A PIN to open the offline desk is another possible later step.

---

## 8. Speed

### 8.1 Measured

From a PC in Cairo to the staging database in Frankfurt, 24 Dec. Run one after another in a single transaction, so slower than real use:

| | Time |
|---|---|
| One round trip to the database | 114 ms |
| Reading a scanned card | 461 ms |
| Checking the session | 351 ms |
| The student's state in that session | 347 ms |
| **The three together, one scan** | **about 1.16 s**, 10 round trips |
| Loading the desk's sessions | 2.3 s |

In production the server sits beside the database in Frankfurt, so those round trips cost a few milliseconds, and the desk pays for one trip from Egypt per action. **Production itself was not measured.** Earlier figures from this project: `/reception` about 3.7 s in development from Cairo (docs/08 §4.6.2), and check-in with payment about 2.7 s on a slow link of 275 ms (docs/02 §14).

### 8.2 What to expect

| | Online today | Offline desk |
|---|---|---|
| Scan to student on screen | One trip plus server work. In plain mode the scan reloads the **whole page** | Read from the PC, no trip. Expected well under 100 ms (an estimate) |
| Confirm check-in and payment | One trip plus server work | Saved on the PC. Expected well under 100 ms (an estimate) |
| Opening the desk | Built on the server each time | From the PC |

**Two gains for the online desk, with less risk than offline itself:**

- **Send only the text each page needs.** Every page carries about 100 KB (English) or 123 KB (Arabic) of compressed text; the desk needs about a quarter.
- **Later: use the snapshot online too.** Show the student at once from the PC, and let the server confirm. Money would still wait for the server whenever there is internet. This is an option after the offline desk has proved itself, and is not in the plan.

---

## 9. Testing

**Automatic, new gate `check:offline`** (staging or local database only, like the others):

- the same entry sent twice, and twice at the same moment: one check-in, one payment, one sale;
- the same number with other content, or from another branch: refused, with nothing revealed;
- every refusal of section 5.5, each leaving no half-written row;
- an amount one piastre off: refused;
- a cut changed meanwhile: recorded, flagged, `branch share + teacher share = amount`;
- Present or Late from the arrival time, and a sale dated before midnight;
- a closed session: accepted before closing, refused after it, refused once the teacher is paid;
- a pass that is expired, changed, or belongs to another person or branch: refused;
- support mode: money refused;
- a static check that no file of the offline desk imports `splitShare`, `discountedSplit` or `workbookSaleSplit`.

M21 asks for "no client bundle imports `lib/money.ts`". **That is already untrue:** nine browser files import it to read or show amounts, and two preview a cut with `splitShare` (`components/center/class-fields.tsx:190`, `new-session-dialog.tsx:321`). The check above replaces it.

**In a browser (Playwright):** `context.setOffline(true)` cuts the network. Service workers are supported only in Chromium-based browsers there [10], and need a real build (`next build`, `next start`), so this is a separate test project. The existing projects should block service workers, so that they keep testing what they test today. Cases: go offline and check in; close and reopen the tab; window ends; reconnect; reset the cache with unsent entries; both languages, 375 and 1280 px.

**By hand, because no test replaces it:**

1. Pull the network cable with the Wi-Fi still on. The banner appears within about a minute.
2. Restart the PC in the middle. The desk opens and the entries are there.
3. Two PCs offline, the same student paid on both. After reconnecting: one payment, one Needs attention.
4. End the session from a phone while the desk is offline.
5. One real evening at a branch, with the USB scanner.

**Kept green:** `check:payments`, `check:reception`, `check:session-lifecycle`, `check:settlements`, `check:workbooks`, `check:isolation`, `check:performance`.

---

## 10. The plan

Six prompts, in this order. **Nothing that records money offline ships before the outbox, the lock and the sign-out guard are in.** Everything stays behind `offlineWindowMinutes = 0` until you turn it on.

### OF1 — The kept page, the heartbeat and the two admin controls
- **Goal:** the desk page opens without internet and says so. Admin can set the window and reset every device. Nothing is recorded yet.
- **Files:** the worker (`public/sw.js`), an offline page under `app/[locale]/`, `app/api/desk/heartbeat`, `lib/offline/` (pass, window rule), an "Offline desk" page in admin, `next.config.ts` headers, `lib/audit-retention.ts`, `docs/deploy-vercel.md` (the secret).
- **Migration:** two columns on `PlatformSetting`.
- **Tests:** pass signing, window range, reset; the page contains no personal data.
- **Risk: medium.** A bad worker can keep serving an old page. It needs an off switch from day one: a window of 0 removes it.

### OF2 — The snapshot, read only
- **Goal:** offline, staff scan or search a student and see today's sessions, who is enrolled, who paid. Still no recording.
- **Files:** `app/api/desk/snapshot`, `lib/db/desk-snapshot.ts`, `lib/offline/snapshot-store.ts`, the offline desk screen, deletion on sign-out, on another user and after 7 days.
- **Migration:** none expected. **Package:** `idb`.
- **Tests:** the exact list of fields (a phone or a cut in it fails the gate), branch isolation, the size.
- **Needs:** AA14's `lib/search.ts`.
- **Risk: medium**, privacy.

### OF3 — Check-in and attendance offline
- **Goal:** the first real offline work, without money. The outbox, sending, the countdown, the lock, the sign-out guard.
- **Files:** the check-in logic moved out of `reception/actions.ts` into `lib/db/check-in.ts`, so that the online desk and sync use the **same** function; `app/api/desk/v1/check-in` and `/attendance`; `lib/db/offline-mutations.ts`; `lib/offline/outbox.ts`.
- **Migration:** the columns and kinds `OfflineMutation` still lacks (section 5.2; the table exists since OF-FIX1), and how long its rows are kept.
- **Tests:** double sending, order, refusals, arrival time.
- **Risk: high.** It moves the code every branch uses all day. That move should be its own first step with no change in behaviour.

### OF4 — Payments, discounts and sales offline
- **Goal:** money, by the rule of section 5.3. Workbook sales on the online desk have the unique numbers already (OF-FIX1, section 5.7).
- **Files:** `app/api/desk/v1/payment` and `/sale`, the amount check in `lib/db/payments.ts`, the cut flag, the Needs attention list on the desk.
- **Migration:** small, or none if OF3's table has every column.
- **Tests:** the whole money part of section 9.
- **Risk: highest.**

### OF5 — Needs attention for managers, and closed sessions
- **Goal:** Owners and Managers see and resolve refused entries from any device; the exception for closed sessions; the note on the receipt; the Owner's audited discard; sending a colleague's entries.
- **Files:** a page under `(center)`, `lib/db/session-lifecycle.ts`, `lib/db/attendance.ts`, `lib/db/payments.ts`, the session receipt, support mode's two lists.
- **Migration:** possibly one permission and the trigger's list.
- **Tests:** closing, settlement already paid, midnight.
- **Risk: high.** It changes a settled rule.

### OF6 — Hardening and the pilot
- **Goal:** the Playwright offline project, the finished `check:offline`, slow and flapping connections, storage refused by the browser, both languages and widths, dark mode, staff instructions, the full run on staging.
- **Migration:** none.
- **Risk: low to medium.**

**What to turn on first:** nothing before OF4 is on staging. **OF3 without OF4 is not useful at a branch**, since most check-ins come with a payment. Do not turn it on for real money before OF5: until then a refused payment is visible only on the PC that took it. Then one branch, one week, 15 minutes, before the default for everyone. That needs a list of allowed branches, which OF1 can carry as a small addition.

**If you want to stop early,** OF1 and OF2 are a sensible end: the desk opens and finds students offline, staff write payments on paper, and no money rule changes.

---

## 11. Decisions for you

| # | Question | Options | Recommendation |
|---|---|---|---|
| 0 | **Start now, or wait for the pilot?** OD-7 says to measure Center 60's real drops first. | (a) Start now. (b) Measure first. (c) OF1 and OF2 now, money after the pilot. | **(c)**, unless you already know the drops are frequent; then (a). |
| 1 | **Default window** (0 to 60) | 15 / 30 / 60 minutes | **30**, maximum 60. The prompt proposed 15, which does not cover the half hour you described. |
| 2 | **What works offline** | (a) Section 1.1. (b) Without workbook sales. (c) Check-in only. | **(a)** |
| 3 | **Which price and cut freeze a payment taken offline** | (a) At sync; refused if the amount differs, flagged if the cut changed. (b) At the time of the cash. | **(a)** |
| 4 | **A session that closed meanwhile** (changes R2) | (a) The narrow exception of 5.6. (b) Always refuse, cash returned. (c) An Owner approves each. | **(a)** |
| 5 | **Signing out offline with unsent entries** | (a) Blocked. (b) Warned, then allowed. | **(a)** |
| 6 | **How long names stay on an unused PC** | 1 / 7 / 30 days. Unsent entries: never deleted automatically. | **7 days** |
| 7 | **Encryption** | (a) Little data, early deletion, the PC's own encryption. (b) Add a key stored beside the data. (c) Key in memory, lost at restart. | **(a)** |
| 8 | **Supported desk browsers** | (a) Chrome and Edge on a computer. (b) Also Firefox and Safari. | **(a)**. The others keep today's online desk. |
| 9 | **Teacher, student and parent portals offline** | Yes / no | **No.** Exams need the server's clock, and correct answers must never be stored (rule 11). |
| 10 | **A provisional slip for a payment taken offline** | (a) None. (b) A small "Not yet recorded" slip. | **(a)** for now. Add (b) if parents ask. |
| 11 | **A discount for one student, offline** | (a) Allowed, for those with the permission. (b) Only the session's own discount. | **(a)** |
| 12 | **Who may throw away an unsent or refused entry** | (a) Owner only, audited. (b) Owner and Manager. | **(a)**, as M21 already says. |
| 13 | **Two standing rules need a written exception** | Payment intent kept in the browser (D-AA3); a heartbeat on the desk (rule 12). | **Approve both**, for the desk only. Without them this cannot be built. |

**Answer 0, 1, 3, 4 and 13 before OF1 starts.** The others can wait for the prompt that needs them.

---

## 12. Alternatives

| | What it covers | What it does not | Verdict |
|---|---|---|---|
| **A router with a 4G or 5G SIM as backup** | The line going down. The desk stays fully online, including refunds, new students and every other PC at the branch. No code. | KayEdu itself unreachable; a place with a weak mobile signal; a monthly cost per branch (not priced here). | **Do it anyway**, at any branch where the internet drops. It may remove most of the need. |
| **A small server in each center** | Everything, for as long as needed | A machine per branch to buy, update, back up and repair; two copies of the money to reconcile | **Rejected**: cost and operations |
| **Paper during the outage** | Free | Typed in later. Today it must be typed before the session closes, and arrival times are lost | What happens now |
| **The offline desk** | The line **and** the server being unreachable, up to 60 minutes | A power cut (it needs a laptop or a UPS, which also keeps the router on); longer outages; a morning that starts offline | This plan |

The router and the offline desk do not compete. The router handles most outages completely, and the offline desk handles the rest. **If you do only one thing this month, make it the router at the pilot branch**, and note how often it switches over. That is also the evidence OD-7 asks for.

---

## Not checked

- **Production speed** (section 8). Only development and staging were measured.
- **A real branch's size.** Staging holds sample data.
- **The double workbook sale** (5.7) was found by reading. It has since been reproduced and fixed (OF-FIX1).
- **Background Sync**, the browser feature that sends data after a tab is closed, is not available everywhere [11]. The design does not use it: entries are sent when the desk is open.
- **Mobile backup prices** in Egypt.

## Sources

1. Next.js, "Failed to find Server Action": https://nextjs.org/docs/messages/failed-to-find-server-action
2. Next.js, Turbopack migration: https://nextjs.org/docs/app/guides/migrating/turbopack
3. Serwist, Turbopack guide: https://serwist.pages.dev/docs/next/turbo
4. LogRocket, Next.js 16 PWA with offline support: https://blog.logrocket.com/nextjs-16-pwa-offline-support/
5. Next.js, Progressive Web Apps: https://nextjs.org/docs/app/guides/progressive-web-apps
6. MDN, storage quotas and eviction: https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
7. web.dev, persistent storage: https://web.dev/articles/persistent-storage
8. MDN, `Navigator.onLine`: https://developer.mozilla.org/en-US/docs/Web/API/Navigator/onLine
9. Supabase, user sessions: https://supabase.com/docs/guides/auth/sessions
10. Playwright, service workers: https://playwright.dev/docs/service-workers
11. MDN, Background Synchronization API: https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API
