# Batch BUGS — the team's bugs

- Started: 27 Dec 2026
- Branch: dev

The prompts are in `docs/BUGS-batch.md`. Each one appends its own section at the end of this log with the template below, and updates its row in "Summary". Decisions are recorded as D-BUG<n>-<k>, here in short and in full in `docs/00-master-product-spec.md` §5.1.

## Summary

| Prompt | Notes | What changed (one line) | Migration | Protected assertions changed | Status |
|---|---|---|---|---|---|
| BUG1 | 1, 6, 9 | Money that goes out keeps its payment method; Analytics, the receipt, the slip and the export show it | `20261229120000_bug1_payment_methods` | None | done |

## Needs your approval

None.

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
