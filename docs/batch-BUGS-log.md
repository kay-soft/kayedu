# Batch BUGS — the team's bugs

- Started: 27 Dec 2026
- Branch: dev

The prompts are in `docs/BUGS-batch.md`. Each one appends its own section at the end of this log with the template below, and updates its row in "Summary". Decisions are recorded as D-BUG<n>-<k>, here in short and in full in `docs/00-master-product-spec.md` §5.1.

## Summary

| Prompt | Notes | What changed (one line) | Migration | Protected assertions changed | Status |
|---|---|---|---|---|---|
| BUG1 | 1, 6, 9 | Money that goes out keeps its payment method; Analytics, the receipt, the slip and the export show it | `20261229120000_bug1_payment_methods` | None | done |
| BUG1B | Backlog 90 | A wrong payment method is corrected on any recorded money, with its history; nothing else on it moves | `20261230120000_bug1b_method_corrections` | None | done |
| BUG2 | 2, 3, 4, 10 | Busy rooms are red and say when they are free; a changed joining option answers the waiting requests; warnings go when their cause is changed; no cap on bookings | None | The booking cap (allowed, OLD → NEW 1), and which declines start the 7-day wait (allowed by the founder's answer) | done |

## Needs your approval

1. **BUG1B, a test's name that is no longer fully true.** It still passes and was not edited.
   - File and test: `scripts/workspaces-check.ts`, "The hidden method is listed nowhere: no workspace screen or action reads or offers payment methods (static)".
   - Why: in a teacher's private workspace, a refund from before BUG1 says "Not recorded". It can now be given its method, so the dialog there offers Cash, the workspace's one method. Recording a payment, a sale or a refund still offers none.
   - Proposed name: "The hidden method is offered nowhere when money is recorded in a workspace; only Change payment method lists it (static)". The check itself stays as it is.

## Log template (append one section per prompt)

```
## <ID> — <title>
- Status: done | stopped (why)
- Notes: <a table: note, done / partly / not done, the cause in one line, what to look at>
- What changed: <3-8 bullets, in terms a user would see>
- Decisions taken (D-<ID>): <numbered — every choice the prompt left to the agent>
- Migration: <folder name> — applied to staging and dev | none
- Seed: <what was added or changed> | none
- Student pages: <questions to the database, before and after> | none changed
- Checks run: <command -> result>. Not run: <list and why>
- Tests written: <run, and "written, not run">
- Assertions changed: <file: old -> new, and why> | none
- Docs changed: <list>
- Manual checks: <numbered, EN + AR, light + dark, 375px + 1366px>
- For review: <anything to look at>
```

---

## BUG1 — Where the money is, by payment method

- Status: done.
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 1. Where is my money, by payment method | Done | Only money that came in (payments, workbook sales) kept its method. A teacher's pay, a refund, an expense and a workbook payout had no place for one, so "what is left" could not be worked out | Analytics → Money by payment method; Pay teacher; the slip; a session's receipt |
| 6. The same booklet three times on a receipt | Done | The receipt wrote one name for each sale, and three copies bought one by one are three sales | A session's receipt, on screen and printed |
| 9. Price arrows move by 0.01 | Done | The fields had `step="0.01"`, written so that 250.50 is accepted; the browser also uses it for the arrows | Any price field: New class, New session, Add expense, the branch's cut |

- What changed:
  - **Pay teacher, Pay all and Mark paid ask how the teacher was paid.** One method for all of it (Cash to start), or a split. With two methods, typing one amount fills the other. Parts that do not make the exact amount are refused, on the screen and again on the server.
  - **The slip shows it**, the branch's and the teacher's own: "Cash 10,000 + InstaPay 20,000".
  - **Refund, Add expense and Pay teacher on a workbook ask for one method**, on Cash to start. Their lists show it.
  - **Analytics has "Money by payment method"**, for whoever sees profit today: each method's money in, money out and what is left, with a total that equals the figures above it. It follows the period, the teacher and Whole Management.
  - **A session's receipt shows each student's method** beside what they paid, on screen and on paper.
  - **"Physics booklet (3)"** instead of the name three times. The same booklet at another price is its own line, with the price.
  - **Price arrows move by 1 EGP** and stop at 0. 250.50 can still be typed.
  - **The owner's export** shows the method of every settlement, expense and refund, and has two new sheets: what teachers were paid for workbooks, and money by method.
  - What was recorded before today says **"Not recorded"**. No existing row was changed.
- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: a settlement has parts, also when it is one method; the others have one method. Empty means "Not recorded".
  - 2: exact to the piastre; no method twice, no part of 0, ten at most.
  - 3: Pay all fills the sessions oldest first and uses the methods up in the order typed. No rounding.
  - 4: the forms start on Cash. The server never chooses. Mark paid on an older settlement asks too. A teacher's workspace refunds in Cash, its only method.
  - 5: a receipt line is one buyer, one product, one price. Voided sales and people who are not students are never joined. The session's student list keeps a line per sale, because each has its own Void.
  - 6: each kind of money counts on the day it already has on Analytics.
  - 7: a line is the name as it was at the time. After a rename there are two lines.
  - 8: the same form sent twice pays once; with another method it is refused.
  - 9: a paid settlement's parts are final. The audit rows did not change.
  - 10: the export's two new sheets. Its "Settlements paid" total keeps its old rule.
  - 11: one component for every money field.
- Migration: `20261229120000_bug1_payment_methods`, applied to **staging, then dev**. One new table (row-level security on), and two empty columns on three tables. No row was changed, so there are no counts to give. Afterwards both databases equal the schema. The code now on Vercel does not know the new columns and keeps working: its `check:settlements` and `check:analytics` passed on the new structure. What the team records there until the next merge will read "Not recorded".
- Seed (updated, not run): workbook payouts, expenses and the last three weeks of settlements have methods, some of them split. Older ones have none, to show "Not recorded".
- Student pages: none changed. Analytics asks one more question per branch.
- Checks run:
  - `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: pass.
  - On a throwaway local database, the gates of the prompt: `check:payments` 137, `check:settlements` 116, `check:analytics` 88, `check:payment-methods` 45, `check:workbooks` 181, `check:workspaces` 550, `check:permissions` 149, `check:security` 96, `check:export` 89: none failed.
  - Also, because this touches them: `check:rls`, `check:isolation` 64, `check:session-lifecycle` 183, `check:branches` 68, `check:visibility` 68, `check:admin` 409, `check:approvals` 205, `check:phone-match` 139, `check:class-periods` 152, `check:assistants` 196, `check:teacher-portal` 85, `check:account` 149, `check:public`, `check:timezone` 84, `check:audit-retention`, `check:gate-fixtures`: none failed.
  - **The new tests catch what they are for:** eight rules were broken on purpose, one at a time (the sum not checked, the wrong order in Pay all, voided money counted, and so on). A test failed each time.
- Not run: `check:all`, e2e, the seed, and no gate on staging or dev (the rules of the batch). Nothing was looked at in a browser: that is the list below.
- Tests written:
  - Run: `scripts/lib/bug1-cases.ts`, used by five gates, with every case the prompt asks for: the export's method totals equal Analytics; parts a piastre off are refused; Pay all divides to the piastre; the method totals equal the page's; an old row reads "Not recorded"; the same form sent twice pays once. Three new lines in `check:design` for the arrows.
  - **Written, not run:** `e2e/manager.spec.ts` (a new expense says Cash), `e2e/accountant.spec.ts` (the new section is there), `e2e/receipt.spec.ts` (ten students, ten methods; the slip of an old payout says "Not recorded"). No existing spec became wrong: every form starts on Cash.
- Assertions changed, old → new:
  - `check:export`: "every sheet is there" 11 → 13 sheets. The prompt asks for the new ones. Not a protected one.
  - `check:security` SEC-50: the sample expense now has a method, so that the wrong **date** is still what refuses it. The assertion is the same.
- Docs changed: `docs/00` (§4, §5.1), `01`, `02` (§2, §4, §13), `03`, `04` (§5, §11.43, §14.4), `05` (89 and 90 new), `CLAUDE.md` (rules 2 and 10), this log (new). The Privacy page and `docs/13` did not change: nothing new is kept about a person.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. As an owner, open Settlements → **Pay teacher** on a session. Expected: "Paid with" on Cash. Press **Split over several methods**, type an amount for one. Expected: the other fills itself, and the line says "Adds up to …".
  2. Change one amount by 0.01 and confirm. Expected: refused, and the dialog keeps what you typed. Correct it and confirm. Expected: Settled.
  3. **Print slip**. Expected: both methods with their amounts. Open the same slip as the teacher. Expected: the same.
  4. **Not settled only → Pay all** for a teacher with several sessions, with a split. Expected: all are settled, and the slips' parts add up to what you typed.
  5. In a live session, refund a student who paid by InstaPay. Expected: "Given back with" starts on Cash. On Refunds the row says how it was given back.
  6. Add an expense by InstaPay, and pay a teacher from a workbook's page. Expected: both rows show the method.
  7. Open **Analytics** for that day. Expected: "Money by payment method", below the money cards and the workbooks. Add up the Left column by hand. Expected: the Total. Sessions less refunds is the Collected card.
  8. Choose last month. Expected: a last line "Not recorded", with the teacher pay, refunds and expenses from before today.
  9. As a manager without the profit permission, open Analytics. Expected: no such section.
  10. Sell a student the same booklet three times in one session, and once more after changing its price. Open the receipt and print it. Expected: "(3)" once, and one line with the other price. Beside each amount, the method.
  11. In New session and Add expense, press the arrows of the price. Expected: 1 EGP a press, never below 0. Type 250.50 and save. Expected: accepted.
  12. Settings → **Data export**, last week. Expected: the "Money by method" sheet equals Analytics for the same week.
- For review:
  1. **The day.** Teacher pay counts on the **session's** day, not the day you handed it over, because every figure on Analytics works that way and the totals must be equal. If you pay Thursday's teacher on Saturday, it shows on Thursday. A second view by the day money moved is backlog 89.
  2. **A wrong method on a paid teacher cannot be corrected**, because a paid settlement is final. Backlog 90 has the correction, if you want it. A wrong expense can be voided and added again.
  3. **Renaming a method makes two lines** on Analytics for a period that has both names.
  4. For whoever runs the gates locally: the throwaway database must be on UTC, like Supabase (`ALTER SYSTEM SET timezone='UTC'`). On Cairo time, two cases of `check:payments` and one of `check:export` fail, with the old code too.

---

## BUG1B — Correct a wrong payment method

- Status: done. BUG1 was already committed (`f230ad8`) when this started, and the tree was clean.
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| Backlog 90: a wrong method on recorded money could not be corrected | Done, for all six kinds of money | BUG1 froze the method with the amount, and a closed session and a paid settlement refused every change | **Change payment method** on a session's student list, Refunds, Expenses, Settlements and a workbook's page; the line under "Money by payment method" on Analytics |

- What changed:
  - **Change payment method** on every recorded amount: a student's payment, a workbook or codes sale, a teacher's pay (one method or a split), a refund, an expense, a workbook payout. Also after the session is closed and the teacher is paid. Not on a voided one.
  - **Only the method moves.** The amount is shown and cannot be typed. A teacher's new split must make the same total, to the piastre.
  - **"Not recorded" can be given its method** the same way. Nothing is chosen for you.
  - **A short reason is required**, and every change stays on the record: "Corrected: Cash → InstaPay", who, when and why.
  - **Receipts and slips**, the teacher's own too, print the method it has now and "(Corrected)".
  - **Analytics** says under "Money by payment method" how many methods were corrected in that money, and opens the list. No total changes.
  - **The Audit trail** shows each correction with both methods. **The owner's export** has a sheet with all of them.
  - **A new permission, "Correct a payment method"**, on for Owner, Manager, Accountant and Receptionist at every branch, old and new. An Owner can switch it off for the others.
- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: the record itself always says the method it has now, so every screen, print, sum and export reads one answer. What it said before is in its corrections. The database writes the old method into a correction by itself.
  - 2: the database refuses a method changed without a correction, any recorded amount changed, any change to a paid settlement, and a correction edited or deleted.
  - 3: the same form sent twice corrects once. If someone else was faster, yours is refused and shows the method it has now.
  - 4: the new permission is never enough alone. By default a receptionist corrects payments and sales, an accountant only expenses, an Owner and a manager all six. A record outside your data window is not found.
  - 5: the reason is up to 200 characters, on the correction only. The audit row has ids and amounts, and is kept 5 years.
  - 6: staff see the history on the record. A branch's teacher, a student or a parent does not.
  - 7: when a new branch cut records a payment again (AA6), its corrections go with it. Without this it would have gone back to the wrong method.
  - 8: Analytics counts the corrections of the money it shows, on that money's own day, without voided money.
  - 9: one new sheet in the export.
  - 10: a refunded payment is corrected on Refunds, where both methods are side by side. An old settlement for a whole period is corrected under Older settlements.
- Migration: `20261230120000_bug1b_method_corrections`, applied to **staging, then dev**. Two new tables (row-level security on), no new column on an older table. **No money row changed:** the counts and a fingerprint of every payment, sale, refund, expense, payout, settlement and claim are the same before and after, on both. The only rows it added are the new permission's:

| | Permission rows before | After | Added |
|---|---|---|---|
| Staging | 2,200 | 2,300 | 100 (25 branches × 4 roles) |
| Dev | 528 | 552 | 24 (6 branches × 4 roles) |

  Afterwards both databases equal the schema.
- **The code now on Vercel keeps working with it.** The code of `main` was run with its own database client against the new structure, 11 gates: payments, settlements, analytics, payment methods, workbooks, permissions, session lifecycle, assistants, export, admin and workspaces. None failed.
- Seed: none needed. A new branch gets the permission from the code's own list.
- Student pages: none changed. Analytics asks one more question per branch; a session, Refunds, Expenses, Settlements and a workbook's page ask one to three more each.
- Checks run:
  - `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: pass.
  - On a throwaway local database, the gates of the prompt: `check:payments` 150, `check:settlements` 128, `check:analytics` 100, `check:payment-methods` 52, `check:workbooks` 186, `check:workspaces` 555, `check:permissions` 162, `check:security` 96, `check:isolation` 68, `check:session-lifecycle` 190, `check:assistants` 196, `check:export` 96, `check:audit-retention` 26: none failed.
  - Also, because this touches them: `check:admin` 410, `check:rls`, `check:branches` 68, `check:visibility` 68, `check:approvals` 205, `check:timezone` 84, `check:teacher-portal` 85, `check:assessments` 563: none failed.
  - **The new tests catch what they are for:** eight rules were broken on purpose, one at a time (two people at once, the data window, a voided row, the history lost on a new cut, the reason in the audit row, and so on). A gate failed each time.
- Not run: `check:all`, e2e, the seed, and no gate on staging or dev (the rules of the batch). Nothing was looked at in a browser: that is the list below.
- Tests written:
  - Run: `scripts/lib/bug1b-cases.ts`, used by ten gates, with every case the prompt asks for: each kind of money before and after closing; a split pay changed to one method and back; parts a piastre off; every amount identical before and after; Analytics and the export agree and their totals do not move; a voided row; another branch's row and another branch's method; a receptionist with the permission off, by page and by direct call; support mode; two at once; the same form twice.
  - Written, not run: none. No e2e spec became wrong: the button is new, and the receipt keeps its shape.
- Assertions changed, old → new:
  - `check:export`: "every sheet is there" 13 → 14 sheets. The prompt asks for the new one. Not a protected one.
  - `check:admin`: the list of money refused in support mode is read from this migration, where the database function was last replaced, not from AA6's. The assertion is the same.
- Docs changed: `docs/00` (§3, §4, §5, §5.1, §7), `01`, `02` (§2, §4, §6, §11, §13), `03`, `04` (§5, §11.43, §11.66 new, §14.4), `05` (90 closed; 89 stays), `06`, `13` (one line of the table), `CLAUDE.md` (rules 2 and 7), this log. The Privacy page did not change: it already says that payments are kept, how one was paid is part of it, and nobody new sees it.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. As a receptionist, open a **closed** session where someone paid in cash → the student's ⋮ menu → **Change payment method**. Expected: "Recorded now: Cash", no method chosen, the amount not editable. Choose InstaPay, write a reason, confirm. Expected: InstaPay on the row, and under it "Corrected: Cash → InstaPay", with your name, the time and the reason.
  2. Print that session's receipt. Expected: "InstaPay (Corrected)", the same totals.
  3. As an owner, **Settlements** → a Settled session → **Change payment method** → split it over two methods, one amount 0.01 off. Expected: refused, and nothing you typed is lost. Correct it. Expected: saved, still Settled. Open the slip, then the same slip as the teacher. Expected: both parts and "(Corrected)".
  4. Change that split back to one method. Expected: two lines of history, the older first.
  5. On **Expenses**, an old expense that says "Not recorded": give it its method. Expected: "Corrected: Not recorded → …".
  6. On **Refunds**, change the method of a refund, then of the payment it returned. Expected: each has its own history.
  7. On a workbook's page, change a sale's method and a teacher payment's. Expected: the same. A voided sale has no button.
  8. Open **Analytics** for those days, before and after one correction. Expected: every total is the same, and only two lines of "Money by payment method" moved. Under it, the number of corrections. Open the list. Expected: the same number.
  9. Open the same payment in two windows, change it in one, then in the other. Expected: the second is refused and shows the new method.
  10. As the Owner, Settings → **Permissions**: switch "Correct a payment method" off for Receptionist. Expected: the button is gone for them, and the history stays.
  11. As an accountant, open Expenses. Expected: the button is there. On a workbook's page they have none.
  12. Settings → **Data export**. Expected: the sheet "Corrected payment methods", and "Money by method" equal to Analytics.
- For review:
  1. **Which corrections Analytics counts.** The line counts the corrections of the money in the table, on that money's day. If you change a December payment in January, it is on December's page. By the day it was made, it is on the Audit trail. Tell me if you want the line by that day instead.
  2. **A branch created on Vercel before the merge** does not get the new permission, because the old code does not know it. Its Owner can switch it on under Settings → Permissions. No branch that existed today is affected.
  3. **A workbook sale can still be voided after its session is closed**, from the workbook's page. It was like this before, and I did not change it. The session's page does not offer it.
  4. **A receptionist can read the reason** a manager wrote for a correction, if they can open that record.

## BUG2 — Sessions, rooms and joining

- Status: done. BUG1B was already committed (`d98aa58`) when this started, and the tree was clean. BUG2 is committed (`fc1bb7f`); the founder's answer on the 7-day wait came after it and is a second change, marked "(after)" below.
- Notes:

| Note | Result | Cause | What to look at |
|---|---|---|---|
| 2. Busy rooms in red | Done, on the staff and the teacher side | Only the teacher's room list said which rooms are busy. Staff were told after choosing a room, and nobody was told when it is free again | The room field in New session, Reschedule, Edit rooms, New class, Edit class, and a teacher's Request a class, Request a session and Reschedule |
| 3. Changing the joining options clears the waiting requests | Done, for a class and for a revision | The options were only read when a student asked. Nothing looked at the requests already waiting | **Edit class** → Joining; **Online booking** on a revision's page |
| 4. A warning that stays after the problem is fixed | Done, in every form that warns | A form kept showing the last answer until the next Send, whatever was changed in between. A slow check could also replace a newer one | Any form with a clash, hours, seats or grade warning |
| 10. Remove the two booking caps | Done | Not a bug | Edit class → Joining; New session → a revision |
| (after) Switching an option off starts no 7-day wait | Done, for a class, a single session and a revision | The option declined each request with the same function as a person, and that function always starts the wait | A student's notifications and My requests, after an option is switched off |
| (after) Two answers to one request at the same moment | Fixed | An answer checked that the request was waiting, and then wrote without looking again, so the second one could replace the first: a wait started on a request that was only closed, or a declined student enrolled | Nothing to see; the tests force it |

- What changed:
  - **Every busy room is red before you choose one**, and again when the date, a time or the length changes. The session itself does not count, and rooms used together do.
  - **A red room says when it is free:** "Free from 3:00 PM", today with "in 2 h", or "Not free for the rest of the day". **Use this time** puts that time in the form and keeps the length.
  - **Changing how students join answers the waiting requests**, after one confirmation: "This will approve 5 requests to join the class." Needs approval → Instant approves, the oldest first. Off declines. What cannot be approved stays waiting, and you see how many and why. Each student gets a notice.
  - **(after) A request declined because an option was switched off starts no wait.** The student can ask again as soon as it is on. Their notice says that new requests are closed for now, and My requests says "Requests closed", not "Declined". When a person declines a request, the 7 days are as before, and switching an option off and on does not shorten them.
  - **A warning goes as soon as you change what it was about**, and the form checks again. An answer that comes late is ignored.
  - **"Max single-session seats per session" and "Most bookings online" are gone.** Only the seats of the room or the session count.
- Decisions taken (the full text is in `docs/00` §5.1):
  - 1: "free from" looks from the session's own start on, inside opening hours, never in the past. An earlier free time is not suggested.
  - 2: staff and teachers read one answer, and a teacher still never sees who has the room. **The clash setting "Deny" is not there any more** (removed at Z3), so no room is disabled: a red one is saved with today's confirmation.
  - 3: the requests are answered together with the change, or not at all. If a student asks between the question and your answer, you are asked again with the new number.
  - 4: to answer requests this way you also need the right to approve them. Without it, the change is refused and says how many are waiting.
  - 5: a revision's online booking could not be changed after it was made. Now it can, until it starts, so that note 3 has something to act on.
  - 6: "Accept new students" off declines only requests to join the class. A request for a session that has started is not counted. An inactive class approves nobody.
  - 7: the forms of a private workspace and a teacher's requests now also check while you type. Before, they warned only after Send. An assistant is not shown the teacher's own clashes while typing, as before.
  - 8: the two caps are marked DEPRECATED in the database. The old numbers stay there and nothing reads them.
  - 9 (after, the founder's): only a decline by a person starts the 7-day wait. Single sessions and revisions never had a wait, so for them only the notice and the badge changed. Mine: the badge on My requests, because the notice opens that page and it said "Declined" in red; and the platform admin's Watch page no longer counts a booking closed this way as rejected.
- Migration: none. Nothing was run on staging or dev.
- Seed: the seed files no longer write the two caps. Not run.
- Student pages: no query added. A student's request reads the class's option once more, only when it is about to wait.
- Checks run:
  - `tsc`, `eslint` (0 errors), `prisma validate`, `npm run build`, `check:design`, `check:rtl`, `check:messages`: pass.
  - On a throwaway local database, the gates of the prompt: `check:rooms` 124, `check:one-off-sessions` 117, `check:enrollment` 109, `check:approvals` 215, `check:class-periods` 152, `check:session-lifecycle` 190, `check:student-portal` 249, `check:teacher-portal` 86, `check:notifications` 310: none failed.
  - Also, because this touches them: `check:workspaces` 555, `check:people` 255, `check:class-creation` 198, `check:assistants` 196, `check:permissions` 162, `check:reception` 129, `check:security` 96, `check:export` 96, `check:timezone` 84, `check:isolation` 68, `check:visibility` 68, `check:classes` 63, `check:audit-retention` 26, `check:gate-fixtures` 14, `check:performance` 6: none failed.
  - **(after)** `check:enrollment` 118, `check:approvals` 218, `check:one-off-sessions` 120, `check:student-portal` 250, `check:notifications` 314, and `check:admin` 410 because of the Watch page; also `check:session-lifecycle` 190, `check:assistants` 196, `check:teacher-portal` 86 and `check:isolation` 68: none failed. The static checks and the build passed again. Eleven more rules were broken on purpose, one at a time, and a test failed each time.
  - **The new tests catch what they are for:** twelve rules were broken on purpose, one at a time (the length of the gap, closing time, the session counting as its own clash, the numbers confirmed, the approval right, the oldest first, the locks, a warning that stays, and so on). A gate failed each time.
- Not run: `check:all`, e2e, the seed, and no gate on staging or dev (the rules of the batch). Nothing was looked at in a browser: that is the list below.
- Tests written:
  - Run: `scripts/lib/bug2-cases.ts`, used by `check:rooms`, `check:one-off-sessions`, `check:enrollment` and `check:approvals`, with every case the prompt asks for: the example of note 2; rooms used together; a room free only after closing time; approve-all stops at the last seat; two staff change the option at the same moment. Also a student asking at that same moment, and each form that warns.
  - Run (after): the three cases asked for, for a class, a single session and a revision: off then on again the next minute; a personal decline followed by off and on (the wait is the same to the second); two staff at the same moment, both switching it off, and one switching it off while the other declines or approves. Also a student withdrawing at the moment a person declines, and the notice's words in both languages. In `check:enrollment`, `check:approvals`, `check:one-off-sessions`, `check:notifications` and `check:student-portal`.
  - Written, not run: `e2e/teacher.spec.ts` and `e2e/manager.spec.ts` read the new words of a busy room and no longer look for the cap.
- Assertions changed, old → new:
  - **OLD → NEW 1**, in `check:student-portal` and `check:one-off-sessions`: "a booking is refused when the booking cap is reached" → "only the seats limit it".
  - **(after) Allowed by the founder's answer**, in `check:enrollment`: "every declined request starts the 7-day wait" → "only one that a person declined". The older tests of a person's decline did not change.
  - Not protected, the same meaning: `check:teacher-portal` (the room list is read through the shared live check), `check:design` ("every form reports its answer" also follows an answer a shared hook hands back), and the list of what a teacher may read about a room, which now has the free time. It still has no name and no id of a booking.
- Docs changed: `docs/00` (§5.1), `01`, `02` (§2, §11), `03`, `04` (§11.14, §11.15, §11.25, §18.3, §18.7 and §18.8 new), `dev-accounts.md`, `CLAUDE.md` (rule 10 and the conventions), this log. The Privacy page did not change: nothing new is kept, and nobody sees more.
- Manual checks (English and Arabic, light and dark, 375 and 1366 wide):
  1. In one room make two sessions on the same day, 1:00 to 1:30 and 2:00 to 3:00. Then **New session**, that day, 1:00 to 3:00. Expected: the room is red in the list before you choose it, with "Free from 3:00 PM". Choose it and press **Use this time**. Expected: 3:00 to 5:00, and nothing red.
  2. The same with today's date and a later time. Expected: "in … h … min", and it counts down while you watch.
  3. Ask for a time so late that nothing fits before closing. Expected: "Not free for the rest of the day".
  4. Open **Reschedule** and **Edit rooms** on one of those sessions. Expected: its own room is not red because of itself.
  5. New class with two weekly rows, one of them on a busy time. Expected: the room says on how many dates it is busy, and one line for that day only.
  6. As a teacher, **Request a session** at a busy time. Expected: the same red and the same free time, and no name anywhere.
  7. As a teacher, choose a time when you already have a session, press Send, then change the time. Expected: "You already have something at this time" is gone at once.
  8. The same with an hours warning and a seats warning in **New session** and **Edit class**. Expected: each goes when you change the time, or the room.
  9. A class that needs approval, with three waiting requests and two seats left: **Edit class** → Enrolment → Instant → Save. Expected: one question with "This will approve 3 requests". **Go back** keeps the form as it was. Save. Expected: "2 waiting requests approved", "1 request could not be approved… the class is full", and it is still in Approvals.
  10. The same class: switch **Accept new students** off. Expected: it asks, then declines the last one. The question says nothing about 7 days. Look at that student's notifications, in English and Arabic. Expected: "New requests to join … are closed for now…", with a blue clock. On **My requests**: "Requests closed".
  11. A revision with a waiting booking: **Online booking** in the header of its page → Off. Expected: the same question, and the booking is closed. After the revision starts, the button is gone.
  12. Switch **Accept new students** on again and, as that student, ask for the class. Expected: accepted as a new request, at once. Decline it in Approvals and ask again. Expected: refused with a date 7 days later. Switch the option off and on. Expected: the same date.
  13. As someone who may edit classes but not approve requests, try number 9. Expected: refused, with the number that is waiting, and nothing saved.
  14. Edit class, and New session → a revision. Expected: no field for the most single-session seats or the most bookings.
- For review:
  1. **The 7-day wait: answered** (decision 9). A request that the first version of BUG2 declined this way, on a developer's computer, keeps the wait it was given; that version was never on Vercel.
  2. **Closing wins over Instant.** If someone turns "Accept new students" off and chooses Instant in one save, the waiting requests are declined, not approved.
  3. **"Free from" for a class** is a time that is free on every date of that weekly row. With one busy date in the middle of a term, the time it suggests can be later than on most weeks.
  4. **A branch still on the old code on Vercel** keeps reading the two caps until the merge. The numbers were not touched.
