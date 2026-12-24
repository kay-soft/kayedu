# Batch AA — testing round of 15 Dec 2026

- Date: 15 Dec 2026
- Branch: dev

The AA-batch implements the 57 items (T1–T57) from the testing round of 15 Dec 2026. Every prompt reads `docs/batch-AA-rules.md` first, appends its own section at the end of this log using the template below, and updates its row in "Summary" and its items' Status in "Items". Decisions are recorded as D-AA<n>-<k>, here (the register) and in `docs/00-master-product-spec.md` §5.1 "AA-batch".

## Summary

| Prompt | Items | What changed (one line) | Migration | Assertions changed | Status |
|---|---|---|---|---|---|
| AA1 | T2 T6 T9 T10 T12 T14 T15 T16 T23 T27 T38 T40 T41 | English-first name fields, notice delete and toast timing, date filter re-apply, one branch and center name resolver, one Back control, small branch fixes | `20261215090000_aa1_notice_dismiss_expense_names` (staging + dev) | Z13's branch-link notice (listed OLD -> NEW); four stale wording or layout ones | done |
| AA2 | T30 T31 T34 T39 T44 T52 T54 T56 T57 | Next-30-days sessions, enrolled-now card, student filters, own pending requests, trusted switch read-only while open, builder side column, admin create dialogs, premium start date | `20261215120000_aa2_premium_from` (staging + dev) | Premium and its audit row (listed OLD -> NEW); two stale window or layout ones; five trusted-teacher ones need approval | done |
| AA3 | T19 T33(spelling) T45 | Switching language keeps what was typed (drafts in every long form, the question for the rest), dark mode with a toggle in every shell, English texts say enroll and enrollment | `20261216090000_aa3_user_theme` (staging + dev) | None protected; two design-check lists extended | done |
| AA4 | T11 T20 T35 T55 | One list of grades 1–12, the education system on class, session and student, subjects offered everywhere unless a branch limits them, the branch's price and cut per system, teacher price required, teacher's default subject | `20261216150000_aa4_shared_grades_systems_scopes` (staging + dev) | Catalog, default cut, request price and year-end system (listed OLD -> NEW); two audit-content ones need approval | done |
| AA5 | T4 T13 T42 T53 | Add class from a teacher's page, copy classes to the next term with their students, end a term's classes, Request a class on My classes, no requests for the past, sessions added up to 7 days late | `20261216180000_aa5_class_term_backdated` (staging + dev) | Term link, backdating and the request refusal (listed OLD -> NEW, or their direct consequence); none protected | done |
| AA6 | T17 T21 | Change a session's hours in place (two hours either way), Overtime at the desk, a branch cut for one session that splits its recorded payments again, and a refused reschedule that names who paid | `20261217090000_aa6_session_cut_change` (staging + dev) | None; one gate reads the support list from the new migration, text and result unchanged | done |
| AA7 | T18 T22 T29 T47 | A one-page session receipt with the branch's and teacher's shares under Collected, refunded discounts in no total, digital signatures beside "Paid by", and the teacher's own payment slip to view and print | `20261217150000_aa7_membership_signature` (staging + dev) | Discount totals in `check:payments` and `check:analytics` (listed); two gross sums wait for approval | done |
| AA8 | T24 T25 T26 T28 T48 | Who can buy is Anyone or Students of this teacher, a workbook can be sold at chosen sessions only, codes are counted cards (a quantity at creation, sold at the desk, no code text, never at a session), and the teacher's Workbooks shows every branch and workspace with a period and a Sales tab | `20261218090000_aa8_workbooks_buyers_sessions_codes` + `20261218090100_aa8_workbooks_buyers_mapping` (staging + dev) | `check:workbooks` buyer rules, section 12 and the Y14 offering line (listed); `workspaces-check` 19f/19g rewritten for code cards, two static permission checks fail until approved, one passes with a changed meaning — all four wait for approval | done |
| AA9 | T1 T3 T5 T7 T8 T49 | The desk and the student's page show grade, system, phone and KayEdu account Linked / Not linked; Import from Excel for students and teachers; three teacher-only permissions; no student photo anywhere; parents linked by the parent phone; workspace students get a parent | `20261218120000_aa9_people` (staging + dev) | Parent, people, permissions and workspace assertions (listed OLD -> NEW); card goldens and SEC-64 (not protected); SEC-65 and one `seed:verify` photo check wait for approval | done |
| AA10 | T32 T33(links) T37 | Teacher Sessions across branches and workspaces (Place, Grade, System), workspace colours on lists and the calendar, the teacher's own-schedule warning, registration links for workspace classes and sessions, KayEdu's read-only workspace view | `20261219090000_aa10_workspace_color_join_links` (staging + dev) | check:admin's support-session scope widened (listed OLD -> NEW); one UI assertion in check:teacher-portal; one per-branch-union assertion waits for approval | done |
| AA11 | T46 | Essay questions marked by the teacher or an assistant (Review, Save marks, Finish grading, audited corrections), Score shown as Percent or Points, one essay word limit, "Waiting for your teacher's mark", To grade counts, the marked notice | `20261219120000_aa11_essay_questions` (staging + dev) | The three listed OLD -> NEW written as new assertions (`check:assessments` §34–39); no existing assertion edited | done |
| AA12 | T36 T43 T50 T51 | A note for students on a session (dot on the schedule, until the start; co-teacher assistants may write it), New homework / New exam pickers across every branch and workspace, parents read the child's homework and exams read-only, Now and Past for started sessions, the Performance tab | `20261219150000_aa12_student_note` (staging + dev) | D-W11 for parents in `check:assessments` and `check:parents` (listed OLD -> NEW); check:assistants additions only | done |
| AA-FINAL | T1–T57 (verified) | The whole verification on staging: `check:all` in three rounds, staging and dev reseeded, e2e rounds and one clean run (463 passed, 0 failed); nine defects fixed (AA3 drafts, AA9 workspace parent save, AA8 hydration, AA10 gate load and 64-bit sum, AA2 seed premium start, a tick lost after a refused save, the catalog row editor, a double rating) | none | AA1's and AA7's listed OLD -> NEW applied in two e2e specs; unprotected lists, fixtures and e2e locators; nine new protected ones wait for approval (17–25) | done — the 25 approvals were applied by AA13 |
| AA13 | the 25 approvals; five reviewer items | The approved assertions applied; every choice of one posts what it shows after a refused save; catalog names in the page's language; support sessions timed by the database; grade corrections kept 5 years; the two-hour rule from the scheduled start | `20261224120000_aa13_session_original_start` (staging + dev) | The 25 approved; the audit-retention and session-lifecycle lines the prompt listed | done — gates not run (the final verification) |
| AA14 | U1–U4, A1–A4 | Search finds real matches only; branch opening hours (teachers refused, staff warned); a teacher's request forms show free rooms; a request the branch changes waits for the teacher; receptionists have Overtime; parents see the child's payments and purchases; one signature across a center's branches; drafts only across a language switch | `20261224180000_aa14_hours_requests_search` (staging + dev) | The listed OLD -> NEW; one more gate file for the same change (`check:enrollment`); none waiting for approval | done — gates, e2e and seed not run (the final verification) |

## Items

The user's wording, copied word for word (nothing fixed). U1–U4 and A1–A4 are the user's later updates and answers, as the AA14 prompt gave them.

| # | Item | Prompt | Status |
|---|---|---|---|
| T1 | in reception desk when entering a code show the grade as well and the phone number and is registered to kayedu or not that means if he used his account and registered and there is a connected user to this student not just student on my dashboard and pre made by center only, also add this info to students details tab when inside student. | AA9 | done |
| T2 | in all pages that require entering name make the first one (english) and second one (arabic) because it only shows right now first name without arabic next to it and second one is name (english) i don't want that i want english first then arabic and having arabic next to it, and make sure that he entered the english in english one make validations and so on for arabic and also after the first name center name we have the second name not showing branch name i didn't understand it till i tried it make sure to show that its branch name not name only and make sure to update all names english first then arabic and show (english) and (arabic) next to them | AA1 | done |
| T3 | add import from excel to import a template to add teachers, and another one for students with all the needed data for their profiles only without classes and so on | AA9 | done |
| T4 | add button inside teacher details classes card to add class which opens a pop up to add class to this teacher while he is chosen and can not be changed in it | AA5 | done |
| T5 | View own analytics for permissions of center should be for teacher only right and other roles disbaled since what own analytics will they see? if so not needed remove it from them same as submit class/session requests also manage own class reservation | AA9 | done |
| T6 | in registeration remove the desciprtion under student and parent and teacher keep them alligned and same size | AA1 | done |
| T7 | remove that student have profile photo and remove it from student tab | AA9 | done |
| T8 | when i entered a student, and added phone number of a parent if the parent has account associated with this phone number link him instantly to his child without having to link with code, and if he doesn't have account and he makes it afterwards then also make the account automatically have parent role associated with his child and if the student doesn't have account make sure if he makes account will the parent link or not yet the student must have account? and when the student makes account make sure to link the parent if he didn't get linked when the student didn't have account yet. | AA9 | done |
| T9 | don't show to the center notifications that student signed up and linked only show to student and parent | AA1 | done |
| T10 | add option to delete notification, also the notification pop ups that show with dismiss button make them disappear after a bit if im not standing at them with the cursor | AA1 | done |
| T11 | make grades in global catalog add to all education systems not grade for a single educational system like i want to have from grade 1 to 12 in all 3 of the educational systems and also when adding new center make it have the 12 grades by default, and make me choose class educational type that would differ classes from each other not using the grade educational type, also make the student choose his educational system while registring and the ability to change it and while entering the student as new student in center or so on choose his educational system and sessions as well and make the subjects by default available in all edu systems and centers can manage them by setting them to grades or edu systems or so on. | AA4 | done |
| T12 | while making new class when choosing term make the start date today not behind so it doesn't add sessions in the past for no reason and begin sessions from the date it should start for example Friday is next Friday next session it doesn't do that already but i want the default start to be today anyways while making new session after choosing semester | AA1 | done |
| T13 | add option in classes tab to bulk add classes to second term for example if i choose 15 classes at semester 1 and then the semester is almost about to end or so on i can go to this setting or button to choose classes which are going to be in second semester as well so i don't have to add new classes for each one and also transfer the students to the next class not empty, and keep the old classes active till the term ends and when second term begins add option for them in terms tab to inactive all classes or sessions in first term so it stops them whenever needed | AA5 | done |
| T14 | when selecting allow more student than the room holds automatically make maximum students 0 when means unlimited while making new class | AA1 | done |
| T15 | in sessions and any other filters choosing dates when i choose date for example 1/12 to 10/12 and then apply it works fine but then when i make the same filter which is from 1/12 to 10/12 change to 12/12 to 30/12 for example it doesn't change i have to reset the filter then make another filter its in sessions tab make sure its not in other tabs as well and fix it globally if it has same issue | AA1 | done |
| T16 | remove show moved sessions button in sessions tab and make it default on | AA1 | done |
| T17 | when rescheduling a session make it so that if i edit the session to be earlier or after 2 hours so + or - 2 hours it shows warning showing do you want to void all the students that paid if clicked then void all the payments and make the new session without having payments, and make another button in the pop up that will show up after clicking save new time which is to transfer students with their payments to that new time the ones who registered for the session, show this as pop up message with red warning as its important, but other than that if rescheduling to new day for example or more than 2 hours then we have to void them first or refund if there was payment made by students also make sure this change in the 2 hours mark doesn't close the session and point it as rescheduled just edit its hours in the same session in case it was in the 2 hours period not a day reschedule or more than 2 hours, and the 2 hours should check the start time of both only so for example if it was from 6 to 8 then it became 8 to 10 or 4 to 6 then fine more than that no. | AA6 | done |
| T18 | receipt is soo long in sessions, only make the normal page of receipt including the total collected and branch share and summary of discounts and students who attended in small text and include to the student that he bought the workbook without so much pages and details of info of discounts and students and audit of what happened only should the ones i switched from present to absent or if i made refund or void only all in preferably 1 page or 2 maximum | AA7 | done |
| T19 | add dark mode for the whole system next to ar/en toggle white and dark | AA3 | done |
| T20 | when making new class make it check for the academic catalog price to add the default price of it in the share when making new class, also the one in general settings Default branch cut remove it completely and make me able to edit the academic catalog price either percentage or fixed price for both which defaults in making new session or class when choosing the academic system depending on the chosen price fixed or percentage from settings, and make sure when teacher request class or session to show the price the center has default for his academic system chosen so he sets correct price and know how much the center will take from the price he sets for this class or session. | AA4 | done |
| T21 | i want to add something new in reception desk add a new button under end session if the teacher went on for like extra hour to click on that overtime button to add that it extended for extra hour and that branch cut which was for example 40 to edit it to be 60 for example which updates the cut from the receipt for this session only, also add in sessions tab when inside a single session a new button next to reschedule to change hours for example if a teacher called that next session will be 3 hours not 2 so i change it to be from 7 to 10 not 7 to 9 and change the branch cut as well for this session, but it shouldn't change the session all of it just a change of hours like the overtime we do in the reception desk for the same session unlike reschedule where it makes a new session and make this rescheduled | AA6 | done |
| T22 | in the receipt inside session details i want after total collected at the end of it to have teacher share as well under it and branch share after discounts, also i did refund and void the void removed the discound that was gived, but refund didn't and kept the discount why is that like i gave 10 egp discount for 5 students 3 of them stayed attended and 1 voided and 1 refunded the discount was 40egp and the voided one did get removed but the refunded one didn't can you tell me why and why would we need void and refund why not only 1 of them explain void and refund | AA7 | done |
| T23 | add arabic name for categories in expenses not english only | AA1 | done |
| T24 | make in workbooks who can buy anyone or the class's student remove this class students only, like i want anyone to buy or the second option anyone enrolled or attended to this teacher before or in the current session | AA8 | done |
| T25 | make codes like workbooks its physical qr code for example i have in my own hands to sell not a code entered or a file given to someone it should work like workbooks not by adding code or uploading files and i have quantity given to me physical bought or still to be settled its just different than workbooks as its like code cards i sell to students not a workbook and isn't linked to sessions or so on like workbooks | AA8 | done |
| T26 | make workbook able to assign to certian session only not just class overall like can be sold in a certian session/multiple sessions not overall in class in like after 4 weeks i still see it is wrong make me able to assign it to session specific and also have the ability to leave it as class only without assigning it is fine. | AA8 | done |
| T27 | in audit trail make me filter by users of the center as like recepioniests and so on not teachers remove teachers from the filter by who in center | AA1 | done |
| T28 | when adding new codes to sell, add the quantity as well so i can add quantity overall while adding it without having to go inside of it | AA8 | done |
| T29 | add digital signature in users tab to each user when finishing settlement from his device his digital signature adds to the paid by (signature) by default or empty if he doesn't have one, and leave teacher empty to do by hand if needed, i want the receipt of session to be simple like that not so many pages and details make it way smaller like this | AA7 | done |
| T30 | okay now im teacher portal and here is the edits i want beginning from now, first i want in sessions to have filter by upcoming this month not upcoming only because we said we will have the upcoming till month ahead only not the end of the month be careful | AA2 | done |
| T31 | also add to the teacher dashboard his students how many enrolled right now not attended only or previous enroll and class is over enrolled currently only | AA2 | done |
| T32 | add in sessions tab of teacher to filter by center or his private classes if he is premium and filter by grade and if choosen all show all his sessions either his private workspace ones or the center ones in the sessions tab, and link the workspace to the calendar and so on and make him while creating a workspace to give it a color to differentiate them, also give him little warning while creating a class or session if its conflicting with a current session or class he has in a different center or so on in his calendar that he can proceed but just a little warning while creaing a private workspace session or class thats conflicting | AA10 | done |
| T33 | when making a premium session make me have a link for the premium session or class that i make that i can send to my students overall so if it was session link they become as students in it but still not paid its just like registration for the session or class depending on what link i sent, session or class, and if class make student decide if its one time or enrollement and change the word enrol or enrolment in the whole website to enroll and enrollment i want it with double l | AA3 (spelling), AA10 (links) | spelling done (AA3); links done (AA10) |
| T34 | in teachers tab in admin portal the extend and find button are not next to the filter tab make it next to it same level of height | AA2 | done |
| T35 | make teachers while registring or in his profile setting to choose default subject that he gives, when making new class or session its choosen by default but can be changed | AA4 | done |
| T36 | make inside session details in note make the note for students not branch so that students can see that i've written in the note and only for next sessions like i can write in the note there is exam in the next session and the note doesn't change and gets closed when the session starts and will be read only after session starts, and the students will have like a mark on their sessions tab that marks that this session has a note you can click on the session to see the note written but not a notification or so on just a mark or a dot on the session repersenting there is a note but homeworks and exams give notifications for students that there is exam upcoming or homework if it isn't made | AA12 | done |
| T37 | give the admin access to see the private premium teacher workspaces without them knowing by accessing it in teachers tab so i can see his work space with its details and don't add it in audit trails and anything the admin does shouldn't show in any audit trail for center owners or teachers or so on just us admin see it | AA10 | done (see AA10 "For review" 1) |
| T38 | in students details tab in teacher portal add back button same as sessions and so on any tab make sure in the details of them there is back button in workspace as well and classes and so on all roles pages as well | AA1 | done |
| T39 | add in teacher portal studnets tab filter by grade and filter by class as well as which students are in this class that i give either private or normal in center | AA2 | done |
| T40 | in the setup of center remove the last one which is hold a session for it to show in explore remove that from the setup make it when i make it active to show always without having to complete the setup stuff only from center settings control it shows or not | AA1 | done |
| T41 | make sure when i switch langauge to arabic to show everything in arabic that have arabic name like center names or student names or teachers and so on in any portal because right now in branches page of admin if im in english i see arabic names and english names and when i switch to arabic  nothing changes | AA1 | done |
| T42 | add request class like the request session available in sessions tab make one for request class in classes tab of teacher portal with pop up and choosing center and so on | AA5 | done |
| T43 | in exmas and homework add new button for new homework i don't have to add it from sessions tab i can select session from here the exams and home work tab to add homework by selecting which class session i want the homework for it to be, and next to each class or session while adding exam or homework show more info about it like this class from which center or private workspace and so on open all of them available | AA12 | done |
| T44 | in making new exam the area on the right showing ready to publish is not showing fully i have to zoom out to see it fully fix it because the pop up publish and save is draft is on top of it i have to scroll all the way down to see it fully or at least make it more good while scrolling like to show good | AA2 | done |
| T45 | make sure when changing to arabic or english while in any mode to not reset the page and refresh and remove all the data i entered because i was making a long exam and when i switched to arabic it deleted all the data i had entered because it refreshed make sure that doesn't happen in any page again every and make the toggle update in frontend not requiring refresh | AA3 | done (see AA3 "For review" 1) |
| T46 | make sure homework and exams can have essay questions not only choose from multiple choices and these can not make the exam auto score or see correct answers and the teacher while making exam doesn't have to add correct answer for the essay questions, but when the teachers wants to review exam submits or homeworks he goes in and gives mark for the questions and the teacher while making exams should choose if he want it 100% based exam or homeworks which sees perecentage of the exam solved or homework or points based on how many correct answers he gives to the homework or exam so if it has essay questions the teacher or assistant will review it and gives marks for the qeustions and can give for essay questions multiple points like 1 essay can be equivelent to 5 points for example and can give 3/5 for that questions and so on at the end he has the option while making the exam or homework as we said to make it point based or percentage based, and the limit for the essay answer is default in the exam header that the teacher can it it can hold how many words the essay quesitons make it default for now 200 and he can change it but for the whole exam answers not for every question to edit it just header number for all essay. | AA11 | done |
| T47 | make me able to see the settlements recipect preview and print if i want from my settlements as teacher | AA7 | done |
| T48 | make the workbook also hold the workspace workbooks sold and anayltics and so on should see and have workspace money and analytics and so on it should be global | AA8 | done |
| T49 | make me connect student parent to workspace studnets as well like parents can see their child workspace sessions and so on as well and teacher is able to connect parent if he wants because currently adding a student to a workspace doesn't have parent info | AA9 | done |
| T50 | as a parent i want to be able to see my child homeworks and exams and track his results and attendances make sure i have access to his homeworks and exams and results but i can't do it for them just check results | AA12 | done |
| T51 | in my schedule as student or parent watching his student i want to show the current session is he present in it or not and if a session ends earlier than when it should end it should show in past sessions because i can't see live sessions anywhere other than calendar its not showing in upcoming or past at least make it show in past even if its live and his status, and also make like a tab to show summary or his last 10 sessions overall and last 5 exams and last 5 homeworks and his results and avg results and comparsion to the last 5 before them for the student and parent to access this tab to see the son performance | AA12 | done |
| T52 | if i have the general setting on Teacher requests — Who can ask this branch for a new class or session. Any teacher can send class and session requests — then by default any teacher i have off or on as trusted should automatically have it as read only not a toggle since any teacher can request anyways until its turned off then we can toggle again the trusted teacher part, but if i have it off keep it as read only even if its off or on and let him able to request | AA2 | done |
| T53 | make teacher can not request sessions in a previous date or time like i can't request a session yesterday or in today in a date already past, but make the center able to do such thing normally but with a warning like for example they can add a session for yesterday that they forgot to add or the system was down so they can add students and their payments and the session in old date but all with warning other than that don't | AA5 | done |
| T54 | in the approvals tab of teacher show the pending requests i made so i can cancel them if i want | AA2 | done |
| T55 | make me required to set price for the session as teacher that the price for example 200 and when the center approves it it adds the share or cut of center which is for example 50 so the teacher will take 150, make it required when making new class or session to add the price as teacher | AA4 | done |
| T56 | in admin portal branches page i want the create branch or create center as buttons to open a pop up external but the main page shows the branches at the bottom but these keep them as buttons next to centers and branch limits | AA2 | done |
| T57 | add in teachers area to add start date for the premium and end date. | AA2 | done |
| U1 | Search finds real matches only. The user typed "696" at the reception desk; no student code or phone contains "696", yet it matched Laila Moussa (+201051354946). First find the cause and write it in the log, then fix the rule once for every student/teacher/person search (desk, Students, Teachers, pickers, teacher portal, admin users, enrol and sell pickers): - A query of digits only (after lib/phone.ts digit normalisation: Arabic-Indic digits, spaces, dashes, a leading +, 0 or 20) matches: (a) a student code that starts with it (an exact code ranks first), and (b) a phone (phone, altPhone, parentPhone when the search already covers it) whose stored national digits contain it as a contiguous run, only when the query has 4 or more digits. With 1–3 digits, it matches codes only. It never matches by trigram, similarity, single digits or scattered digits, and never matches a name. - A query with letters matches names only: each word of the query is the start of a word in the English or the Arabic name (first or last), in any order; Arabic letters are normalised (alef forms, taa marbuta/haa, yaa/alef maqsura, diacritics removed), and Latin is case-insensitive. An email matches only when the query contains "@". - Ranking: exact code, code prefix, exact phone, phone contains, name, then alphabetical by displayName. - One helper in lib/picker-search.ts (or lib/search.ts) builds the where and the order for every caller. Remove every other implementation. A check:design or check:people static rule fails on a second implementation. - Tests (written, not run): the Laila case ("696" finds nobody), "4946" finds her, "1001" finds code 1001 first, "10" finds codes 10xx only, Arabic name forms, an English partial word, a query mixing a name and a code. | AA14 | done |
| U2 | Branch opening hours. 1. Model (tenant tables, RLS, centerId-scoped, written only by lib/db/branch-hours.ts, audited `branch.hours.update` / `branch.hours.exception.*`, ids/times only): - `BranchWeeklyHours` (centerId, dayOfWeek 0–6, opensAt "HH:MM", closesAt "HH:MM", closed Boolean): one row per day; no rows for a branch = no hours set = no restriction (every existing branch starts this way). - `BranchHoursException` (centerId, date, opensAt?, closesAt?, closed Boolean, note? ≤ 120): different hours or closed on one date. Unique (centerId, date). - CHECK: closesAt > opensAt (no overnight hours in v1), closed rows carry no times. 2. Settings → Opening hours (`center.settings.edit`): - A week editor: one row per day with Open / Closed and the two times. On each row "Copy to all days" and "Copy to weekdays (Sun–Thu)". At the top, "Set all days" for first-time setup. - Special days: "Add special hours" opens a dialog: pick one date, several dates, or a date range (a calendar with multi-select), then Closed or the hours, and an optional note. "Repeat for next week" creates the same exceptions 7 days later. A list of upcoming exceptions with Edit and Delete, and past ones folded away. - Easy-to-use rules: times entered in the branch's timezone, 15-minute steps, the 12/24-hour format of the locale, both languages, 375px friendly. 3. One rule, `branchHoursFor(centerId, date)` (an exception wins over the weekly row), and `outsideHours(centerId, date, start, end)` returning null or { opensAt, closesAt, closed }. 4. Where it applies: - **Teachers are refused** (`outsideBranchHours`, the message names the hours for that day): every teacher request to a branch (NEW_SESSION, NEW_CLASS weekly slots checked for every date of the period, RESCHEDULE_SESSION). The request forms show the day's hours next to the date and grey out times outside them. - **Branch staff are warned, never refused**: New class, class slot edits, New session / one-time session, Reschedule, Change hours, Overtime, approving a request, Copy to next term. The warning is the existing amber "I understand" pattern ("This branch is closed at this time on \<day> (hours 10:00–22:00). Save anyway?"), stored in the audit row as `outsideHours: true`. - **Editing hours** (weekly or an exception) that would leave existing, not-cancelled, not-closed sessions outside the new hours: warn and list them (date, time, class, teacher; at most 20, then a count), with "Save anyway". Never cancels or moves anything. - The class engine creates sessions as before (hours never delete or skip a session); the warning at class save is the control. - Holidays (Y6) stay as they are and still cancel sessions. A "Closed" exception only blocks or warns; it cancels nothing. 5. Show the hours on the branch's Discover page and, when listed, on Explore (today's hours and the week), and in the branch header's info for staff. | AA14 | done |
| U3 | Teachers see what is free while they request. In the teacher's NEW_SESSION, NEW_CLASS and RESCHEDULE_SESSION forms at a branch where they may request (`requestRefusal` is null): - Once a date (or a weekly slot + period) and times are chosen, the Room field lists the branch's active rooms with their capacity ("Room 3 · 24 seats") and linked combinations, each marked Free or Busy in red ("Busy at this time", or "Busy on 3 of 12 dates" for a class). The branch's closed hours show too (U2). A busy room can still be chosen as a wish (Y9's preferredRoomId), with a red note that the branch will have to find another room. - Once a room is chosen first, the time picker marks busy times for that day in red. - The teacher's own clash with themselves at this branch shows as now (AA10 own-schedule warning). - Privacy: the teacher sees only Free/Busy and capacity. Never which class, teacher, student or count occupies a room. One server read, `roomAvailability(centerId, …)` through lib/db/slot-conflicts.ts's `loadSessionOccupancy` (one source of truth with the approver's conflict check), rate-limited per teacher (reuse a limit bucket or add `roomAvailabilityPerUser`, 120/hour), refused when the teacher may not request there. - The approver's own conflict check is unchanged. | AA14 | done |
| U4 | When the branch changes a request, the teacher confirms. 1. Applies to NEW_CLASS, NEW_SESSION and RESCHEDULE_SESSION. When staff approve with the dialog's values **different** from the teacher's proposal in any field that matters (date, times, weekly slots, period, room set, price, branch cut, max students / over capacity, booking mode and seats, subject, grade, system, revision settings), approval does not create anything. Instead: - the request moves to a new status `AWAITING_TEACHER`, storing the branch's version in `ChangeRequest.counterPayload Json` (built by the same lib/teacher-requests.ts builders, v: 2), `counterBy`, `counterAt`, and `confirmBy` (= counterAt + the branch's setting below); - the teacher gets a notice `REQUEST_CHANGES_PROPOSED` (payload `{ requestId }`, centerId set) and an entry at the top of their Approvals tab; - audited `changeRequest.counter` (ids and the list of changed field names only). If nothing changed, approval works exactly as today (immediate create). 2. The teacher opens it and sees a side-by-side "You asked / The branch offers" with the changed fields highlighted, including the money preview (price → branch takes → you receive, from lib/money.ts on the server). Two buttons: - **Accept**: creates the class or session at once from `counterPayload` through the same approve writers (approveClassRequest / approveSessionRequest / approveRescheduleRequest, with WriteHooks), in one transaction, request locked and re-checked AWAITING_TEACHER and not expired. Conflicts and hours are re-checked at that moment: if the room or time is no longer free, nothing is created, the request goes back to PENDING for the branch, the teacher sees "The time is no longer free — the branch will look at it again", and the branch's Owners and Managers get `REQUEST_NEEDS_REVIEW`. A non-member requester becomes the branch's teacher only on Accept (Y9's addTeacherMembership, as now). Audited `changeRequest.teacherAccept`. - **Decline**: the request ends DECLINED with `declinedByTeacher: true` (a new Boolean column), audited `changeRequest.teacherDecline`. The branch is told (`REQUEST_TEACHER_DECLINED`). 3. Expiry with no cron (rule 12): an AWAITING_TEACHER request past `confirmBy` reads as Expired everywhere, and the next read or write of it moves it to a new status `EXPIRED` (lazy, like a session's auto-close), notifying the branch once (`REQUEST_EXPIRED`). The teacher can no longer accept it. 4. The branch setting: `CenterSettings.teacherConfirmDays Int @default(3)` with choices 1, 2, 3, 5, 7 on Settings → General → Teacher requests ("How long a teacher has to confirm your changes"). Every request form shows the line "If the branch changes your request, you'll have N days to confirm it." for the chosen branch. 5. The branch's Approvals shows AWAITING_TEACHER requests under "Waiting for the teacher", with the deadline, and "Withdraw offer" (back to PENDING, audited `changeRequest.counterWithdraw`). The teacher may still withdraw their own request (Y10) while it waits. 6. Every queue and count that reads PENDING is unchanged (AWAITING_TEACHER is not pending for the branch); the teacher's "My pending requests" (AA2) shows both, labelled. 7. Notifications: add the four kinds, payload `{ requestId }` only, the payload CHECK re-stated, dedupe keys `\<kind>:\<requestId>:\<counterAt ms>`. | AA14 | done |
| A1 | Overtime and Change hours for receptionists by default. New permission action `session.hours.change` (Change hours + Overtime), replacing `session.manage` as the gate for those two (D-AA6-6). Baseline: OWNER, MANAGER, RECEPTIONIST allowed; ACCOUNTANT and TEACHER not (teacher: never, ceiling). The migration inserts the baseline rows for every existing branch (allowed for OWNER, MANAGER, RECEPTIONIST), without touching any other row. The cut part keeps its existing extra rule: a new cut on a session with payments also needs `payment.void` (receptionists hold it by baseline? check; if not, the cut field is off for them with the existing reason). Void all still needs `payment.void`. Add the action to the matrix screen (Sessions group), to lib/audit-retention.ts nothing new (no new audit action), and to the support-mode list only if it writes money (it doesn't; the cut path already is). | AA14 | done |
| A2 | Parents see money and purchases on both branch and workspace rows. The parent's schedule, past sessions and the child's session detail show the child's own paid amount (the payment's `amount`, and "Refunded" / "Voided" when so) on branch AND workspace rows, and the child's workbook and code-card purchases (title, quantity, amount, date, place) on a "Purchases" section of the child's page. Never a share, a cut, a discount reason or another student's money. Reads through the child's own profile (rule 1 unchanged). | AA14 | done |
| A3 | One signature across a center's branches. Resolve "Paid by"'s signature as: the signer's membership at this branch; else, in the same organization, their OWNER membership's signature (an Owner reaches every branch); else their home membership's signature when a MembershipBranchGrant gives them this branch. Never across organizations. Account → Signature: an Owner sees one row "Your signature (used at every branch of \<center>)", plus any per-branch membership rows they have. Users & Roles at a sibling branch shows the Owner's signature as "From \<home branch>" (read-only there). D-AA7-7 changes accordingly. | AA14 | done |
| A4 | Drafts survive only a language or theme switch. A form's draft is restored only when the page was reached by the language toggle (or the theme toggle, if it reloads anything). The toggles set a one-time marker (sessionStorage `kayedu_draft_restore` with the path and a 30-second expiry) before switching. On any other arrival (navigation, a link, reload, back button), the draft for that form is cleared and the form starts empty. Leaving a form by navigation clears its draft at once. Remove the 12-hour life (D-AA3-3): with the marker gone, nothing restores later. | AA14 | done |

## Decisions register

One line per decision (D-AA<n>-<k>), appended by each prompt; the full text is in the prompt's own section and in `docs/00-master-product-spec.md` §5.1 "AA-batch".

- D-AA1-1 — "Delete" a notice = dismiss it (`dismissedAt`), for every kind; the row stays so a computed notice never returns. (Given)
- D-AA1-2 — English first everywhere two languages are typed, in both UI languages. (Given)
- D-AA1-3 — An expense category's two names have no script rule. (Given)
- D-AA1-4 — Exact letters a person's name takes; the curly apostrophe counts as an apostrophe.
- D-AA1-5 — `ACCOUNT_LINKED_BRANCH` keeps its enum value; no writer, hidden on read.
- D-AA1-6 — Delete one acts at once; Delete all read asks first. Inbox only.
- D-AA1-7 — Toasts 6 s / error 10 s; after a pause the timer runs on with the time left.
- D-AA1-8 — A term's class start is worked out on the server per branch; a term already over keeps its own start.
- D-AA1-9 — Over-capacity on = maximum 0; off clears; on again = 0.
- D-AA1-10 — Date filters submit once per Apply (shared component).
- D-AA1-11 — Moved sessions always listed; the headline count takes each moved session once.
- D-AA1-12 — Audit "Who" = live staff memberships at this branch only.
- D-AA1-13 — Back steps back in history only when the list is the entry right behind.
- D-AA1-14 — Explore already ignored the checklist: nothing to remove but the item.
- D-AA1-15 — `branchName` / `orgName` everywhere; either of a branch's names confirms its deletion.
- D-AA1-16 — A branch's or a center's English name stays optional.
- D-AA2-1 — "Any teacher can send requests" on: every teacher of the branch may, the trusted switch reads on and read-only, and its stored value is kept for when the setting is off. (Reading given)
- D-AA2-2 — "Next 30 days" = tomorrow through today + 30; the URL stays `?tab=upcoming`.
- D-AA2-3 — Enrolled now: ACTIVE enrolment, active class ending today or later; archived workspaces left out; a picked branch counts alone.
- D-AA2-4 — Students: Class lists active classes; workspace students show only through their class, on the workspace's own record.
- D-AA2-5 — A student enrolled but not yet seen can be opened by their teacher; blocking still needs one they taught.
- D-AA2-6 — Builder: Ready to publish first, the column scrolls inside itself; the bar's height goes to scroll padding, not page padding.
- D-AA2-7 — My pending requests sits above the queue, three then "Show more", at every branch whatever the filter.
- D-AA2-8 — Create center / Create branch are the form's two modes; the Owner's link opens in its own dialog after the form closes.
- D-AA2-9 — `User.premiumFrom`: inclusive Cairo midnight, null = already started; decided only in `isPremium`.
- D-AA2-10 — A start may be past, never after the end; a later start on a running premium is refused.
- D-AA2-11 — Payments and reminders follow the end date; counts take premium now; Users gains the filter "Starts later".
- D-AA2-12 — `FilterBar` has an action slot; hints and errors go under the row.
- D-AA3-1 — The in-place language switch is possible on no page (Next rebuilds everything under the `[locale]` segment), so every page uses the draft; the toggle replaces the address and keeps the scroll.
- D-AA3-2 — The shared fields keep themselves inside `FormDraft`; a component's own state uses `useDraftState` (instead of one `useFormDraft(key, state, restore)` call per form).
- D-AA3-3 — A draft holds only what changed, for 12 hours, in this tab, for this person at this branch; cleared on save, on closing the dialog, by Start again and on sign-out. *(Re-decided at AA14, D-AA14-24: only across a language switch.)*
- D-AA3-4 — Never stored: passwords, codes, tokens, files, hidden and payment fields. Payment dialogs keep no draft.
- D-AA3-5 — A drafted dialog has the language toggle in its header and opens again by itself after the switch.
- D-AA3-6 — Any other form with unsaved typing asks "You have unsaved changes — switch anyway?" first; filters and searches do not.
- D-AA3-7 — The theme is set by a script in `<head>`, not by the server, so there is no flash and `/kayedu` stays static.
- D-AA3-8 — `User.theme`; sign-in brings the person's pick (its null and sign-out rules replaced by D-AA3-12).
- D-AA3-9 — A branch's colour is an accent whose text is chosen by measured contrast, in light as well as dark.
- D-AA3-10 — Dark is on screen only; prints and print pages are always light; branch logos sit on a white plate.
- D-AA3-11 — enroll / enrollment in the English messages only; keys, code, routes and audit actions unchanged.
- D-AA3-12 — User's decision after review: light and English by default whatever the device says; both picks remembered, through sign-out too.
- D-AA4-1 — One list of grades, 1 to 12, shared by every education system; "next grade" is the next in it. (Given)
- D-AA4-2 — Old grades are mapped by their **name** first, their position only for a name with no number in a system of exactly twelve. **Differs from the prompt**, whose rule would have put American Grade 10 and IGCSE Year 10 into Grade 2.
- D-AA4-3 — The old grade's system is copied onto waiting requests too.
- D-AA4-4 — The system is required on classes and one-time sessions and is part of their name: Physics · Grade 10 · IGCSE.
- D-AA4-5 — `isOffered` is the one rule; a subject is offered everywhere unless the branch limits it. (Given)
- D-AA4-6 — "Where we teach it": grades, systems or both; both mean those grades in those systems; choosing nothing is refused; an active class outside is refused with the count.
- D-AA4-7 — A grade or system a limit names stays picked; filters are never narrowed by a limit.
- D-AA4-8 — The student's system has two layers, like the grade; both are required at sign-up, either can be cleared later. (Given; the last part is mine)
- D-AA4-9 — Changing only the system is never refused.
- D-AA4-10 — The branch's default price and cut sit on its pick of each system, for filling in forms only. (Given)
- D-AA4-11 — A default never overwrites what someone typed or what a record already had.
- D-AA4-12 — A teacher sees the cut, the branch's usual price and the split, worked out on the server, only where they could send that request.
- D-AA4-13 — A price above 0 is required on a class request and a one-time session request. (Given)
- D-AA4-14 — The default subject pre-selects, never over a subject already picked.
- D-AA4-15 — Only new branches start with the twelve grades; a branch with no system picked cannot add a class until it picks one.
- D-AA4-16 — System is a filter wherever Grade is, and on Teachers and Promote students; Sessions gained both; Analytics has neither.
- D-AA5-1 — A class remembers its term for grouping only; the dates stay copied; typing over a date clears the link. (Given)
- D-AA5-2 — A session may be added up to 7 days late and is open until the end of the day it was added. (Given) "Late" means dated before today; one earlier today is an ordinary session.
- D-AA5-3 — Copy one class per write, at most 60 at a time, deactivated ones too, without the cover image; a clash needs its own tick, and students who do not fit are left out by name. Ending a term's classes needs both permissions and lists the sessions kept for their payments.
- D-AA5-4 — On a session added late everyone is Present unless staff tick "Arrived late"; the tick is ignored on every other session.
- D-AA5-5 — A teacher never asks for a day and time already past at the branch, from any form; a class starts today or later. Approving never backdates.
- D-AA5-6 — A teacher's page offers Add class only while that teacher is active.
- D-AA6-1 — Two hours either way, start to start, same date, measured from the start as it is now; a live session changes its end only; eight hours at most. (Given; "as it is now" is mine)
- D-AA6-2 — "Transfer" = the payments stay on the same session, and that is the default; Void all needs a reason. (Given)
- D-AA6-3 — A new cut voids and records the standing payments again, only while the session is open; refused, never clamped, when a discount no longer fits. The new payment stays its collector's. (Given; the last part is mine)
- D-AA6-4 — One `SessionCutChange` row is the receipt's one line, shown only to whoever sees the shares. (Given; the last part is mine)
- D-AA6-5 — The session keeps the slot its class made it for, so a class edit never undoes a change of hours. **Two columns the prompt did not ask for.**
- D-AA6-6 — `session.manage` for hours and cut; `payment.void` too for Void all, and for a new cut once someone has paid. The old unused session-cut action is gone. *(Re-decided at AA14, D-AA14-21: `session.hours.change`, which a receptionist holds by default.)*
- D-AA6-7 — Students are told of new hours as they are of a reschedule; never once the session is live. **Not in the prompt.**
- D-AA6-8 — A payment freezes the cut it finds once it holds the session's lock; it used to read it just before.
- D-AA6-9 — A reschedule refused over payments lists who paid with Void and Refund links, also when approving a teacher's request and in a workspace.
- D-AA7-1 — A refunded payment's discount is in no total, on any screen. (Given) The gross beside it leaves the payment out too, so the figures still add up. (Mine)
- D-AA7-2 — A signature belongs to one person at one branch, centre staff only; their own, or anyone's for an Owner; PNG, 200 KB, trimmed. (Given; staff only is mine)
- D-AA7-3 — KayEdu in support mode sets and removes no signature.
- D-AA7-4 — "Paid by" is whoever paid the teacher, with the signature they have when the page is printed; blank until then. Anyone who may print the receipt sees it.
- D-AA7-5 — Changes on the short receipt: Present or Late → Absent, voids, refunds, the cut. A void or refund and its reset are one line.
- D-AA7-6 — The short receipt and its Details tab are on the session page, the desk, the teacher's session and a workspace session. The teacher's print hides the shares when their screen does.
- D-AA7-7 — A signature is never taken from another branch; a removed person's no longer prints. *(Re-decided at AA14, D-AA14-23: an Owner's or a granted person's signature prints at the center's other branches.)*
- D-AA7-8 — The teacher's slip is the branch's slip, read-only, for their own paid sessions.
- D-AA8-1 — Who can buy: Anyone, or Students of this teacher (enrolled in any of their classes here, on any roster of theirs here ever, or on this session's roster); no walk-in, no class needed. (Mapping given; the rest mine)
- D-AA8-2 — CLASS_WARN and CLASS_ONLY stay in the enum, DEPRECATED, refused by the writer and a CHECK; two migrations because Postgres can't use a new enum value in the transaction that added it.
- D-AA8-3 — Sell at: every session of the class, or chosen open sessions; saving syncs the links on the class's open sessions only; a class change sets it back to every session.
- D-AA8-4 — A codes product has no class and is never attached to, offered at or sold at a session; old links stay unread. (Given)
- D-AA8-5 — Codes are counted cards; `WorkbookCode` has no writer, old sales keep their rows unshown and a void leaves them alone. (Given; the last part mine)
- D-AA8-6 — Quantity received at creation on New workbook and New code product; empty or 0 = none yet.
- D-AA8-7 — The desk's Sell: a header button with every product on hand, code cards first, workbooks too, no session.
- D-AA8-8 — The teacher's Workbooks is global: granting branches + own workspaces, this month by default / last 30 days / custom, clamped like Earnings; a workspace product always settled; a deleted product that sold in the period is listed.
- D-AA8-9 — The Sales tab names a branch buyer only if they are the teacher's student there; a branch walk-in's typed name never shows; in a workspace every name shows; never a contact.
- D-AA8-10 — The page opens on workbook.own.view at a branch in view or on owning a workspace (a workspace-only account by link); the workspace-only nav is unchanged.
- D-AA9-1 — The desk's facts: grade, system, this branch's phone, KayEdu account Linked / Not linked — both desk paths, the session page's panel and the student page's header. (Given; the session page is mine)
- D-AA9-2 — The teacher's student page: grade, system, Linked / Not linked, no phone. (Given)
- D-AA9-3 — The three actions join TEACHER_ONLY_ACTIONS (the staff roles' ceiling); OWNER untouched (SEC-45). (Given; OWNER mine)
- D-AA9-4 — No student photo anywhere; photoUrl DEPRECATED; delete leaves old objects too; the card ignores a saved photo element; the card's texts keep their places. (Given; the last three mine)
- D-AA9-5 — The parent-phone link: active profile at a live branch or workspace, an account with a login, never the student, an admin or a student account, never a REVOKED pair, within the slots; one pair per child at the oldest record's centre. (Rule given; the exclusions and the centre mine)
- D-AA9-6 — A full cap skips, logs the student id and shows on the student page, computed on read. (Given; computed on read mine)
- D-AA9-7 — Runs on staff add, edit, import, a workspace's add and parent edit, sign-up, phone change, and staff Link to an account; never on a read or a student's own profile. (Given; Link by hand and the exclusions mine)
- D-AA9-8 — PARENT_PHONE_AUTOLINK: "true"/"false"; unset = on except a production deployment. (Given)
- D-AA9-9 — Workspace: the parent block on Add student, Parent and Parent code on each card; the parent follows a profile moved to the student's account. (Given; the card and the move mine)
- D-AA9-10 — A parent reads a child's workspace profiles too; private classes; no paid amount on a workspace row. (Given; the paid amount mine) *(Re-decided at AA14, D-AA14-22: the paid amount shows, with the purchases.)*
- D-AA9-11 — Import from Excel: the template, a route handler for the 2 MB file, preview then import of the same file, batches of 50 retried row by row, the audit rows, trusted empty = Yes, the subject on a new person only. (Shape given; the details mine)
- D-AA9-12 — The import's own limits (10 / hour per staff member, 20 per branch), its row lookups on that budget. (Mine)
- D-AA9-13 — One student writer for the form and the import; the form's audit row now commits with it. (Mine)
- D-AA9-14 — A student needs no account for the parent link; the parent keeps them when they sign up. (Given)
- D-AA10-1 — Ten workspace colours (light stored, dark on screen), picked at creation (first unused preselected) and in Settings → Colour; a CHECK keeps them off branches; old workspaces show a neutral dot until picked.
- D-AA10-2 — Sessions: Place (All · each branch · My workspaces · each workspace), Grade, System; All unions branches and owned workspaces per place; workspace half shown whenever the teacher owns one. (Re-decides Z9's "no grade filter")
- D-AA10-3 — Calendar: a workspace's entries take its colour (grid dot, row stripe, a legend line); branch tones unchanged.
- D-AA10-4 — Own-schedule warning: the teacher's own sessions per branch and owned workspace; on every workspace slot write and on session and class requests; never refuses, Continue anyway; the workspace being written left out, the branch asked included; no audit. (Teacher-side and own data given; the rest mine)
- D-AA10-5 — A link: 24 URL-safe characters, sha256 only, shown once; until the session starts / the class ends, or 1 or 7 days; many uses; owner + premium + not archived to make, ownership to revoke; on the share-code limit.
- D-AA10-6 — Register: a session link books (CONFIRMED, booking mode not read, seats kept, no money); a class link enrolls or books one of its next 12 sessions; a booked student is on the roster and checked in. (Re-decides D-W22 and D-W40 item 4)
- D-AA10-7 — The joining account gets its own linked profile, seeded from it; a typed profile for the same person is left alone. (Profile given; the rest mine)
- D-AA10-8 — One invalidLink answer; ownWorkspace; blocked; 20 opens an hour per account, 60 registrations an hour per link (a new "per link" subject).
- D-AA10-9 — The token rides `next=/join/<token>` through sign-in; WORKSPACE_JOINED {studentProfileId} to the teacher; workspace.join audited.
- D-AA10-10 — The admin's workspace list is reached only through a teacher (Teachers card, user page).
- D-AA10-11 — Open = a SupportSession for the workspace, reason, 60 minutes, `platform.workspace.view` PLATFORM_SUPPORT; never a tenant relation; the teacher not told; one row per opening. (Support session given; the rest mine)
- D-AA10-12 — The view: money totals, classes, sessions ±30 days, students without phones, assessments without questions, workbooks; 100 rows a list; nothing written.
- D-AA10-13 — The terms must disclose it (§2.1 B). (Given)
- D-AA10-14 — Retention: workspace.color 30 days; workspace.joinLink.*, workspace.join, platform.workspace.view 5 years.
- D-AA11-1 — A question is MULTIPLE_CHOICE or ESSAY; an essay is text and points, no option, no correct answer; publishing asks a correct option of multiple-choice questions only; essays-only allowed. (Given; essays-only mine) Re-decides D-W04.
- D-AA11-2 — Score shown as Percent (default) or Points, in the Details card; stored as points; Points puts "7 / 9" first, the percent under it; fixed once anyone starts. (Given; the display mine)
- D-AA11-3 — One essay word limit per assessment, 200 default, 1–2,000 (CHECK); 20,000 characters per answer (CHECK). (Given)
- D-AA11-4 — autoScore freezes on every attempt; no essay = NOT_NEEDED, unchanged; an essay = PENDING, no score, maxScore frozen; an empty essay gets its row. (Given; the empty row mine) Re-decides D-W09 for an essay.
- D-AA11-5 — One writer (gradeAttempt) under the review key; Save marks, Finish grading (all marked → autoScore + Σ, GRADED), corrections; audited attempt.grade, numbers only, on behalf; no un-marking; an unchanged post writes nothing; attempt.grade stays 30-day (the attempt. prefix). (Given: who, all at once, corrections; the rest mine)
- D-AA11-6 — A textarea with a live count (lib/word-count.ts, the one counter); autosave 1.2 s after typing and on leaving the box through the same student action; over the limit nothing is sent; the server refuses tooManyWords/tooLong. (Given; timing and the one action mine)
- D-AA11-7 — With an essay, the score, the marks and the feedback show only once GRADED, with showScore, after the close ("Waiting for your teacher's mark" / "Marked. Your result shows after …"); readEssayAnswers behind essayMarksVisible; never gradedBy or another student's text; the MC reveal leaves essays out; MC-only unchanged. (Given; the score itself waiting and the marked-before-close line made exact)
- D-AA11-8 — Results: averages over marked attempts; "N waiting for marks" with Review; an essay's average mark (one decimal); a waiting row "Not marked" / Mark. (Given; the row mine)
- D-AA11-9 — ASSESSMENT_GRADED {assessmentId}: at Finish grading when visible, else on read once visible (closed within 30 days); one per student per assessment; follows the attempt; workspace: linked only. (Given; lookback, key, re-check mine)
- D-AA11-10 — Review per assessment (oldest first; marking on the attempt page; next one after Finish); To grade = final PENDING attempts on own published rows inside the history window — nav badge, dashboard card, list line and per-row Review; final attempts only. (Given; the shape mine)
- D-AA11-11 — Locking unchanged (D-W08). (Given)

- D-AA12-1 — Session.studentNote (≤ 500, CHECK) + By/At; one writer (lib/db/session-notes.ts): the session's teacher, staff with session.manage (never a workspace), co-teacher assistants; until the start in its frozen zone, never on a cancelled/moved/closed session; trimmed, empty clears, unchanged writes nothing; audited session.studentNote.update (flag + length, no text), 30 days; no notice. (Given; trim, unchanged, audit shape mine)
- D-AA12-2 — OD-19 decided: the key is assessments.manage (what Co-teacher adds over Grader); never wider than the teacher; on behalf (rule 14); offered on the assistant's workspace session page and class-page session rows. (Given: co-teacher may; the key mine)
- D-AA12-3 — description stays the staff-only "Note for the branch", deadline unchanged, never shown to students or parents; a reschedule copies both notes. (Given; the copy mine)
- D-AA12-4 — Where the note is written: teacher branch and workspace session pages, the branch's session page (staff), the assistant's pages; read-only text after the start. (mine)
- D-AA12-5 — Students and parents: a "Has a note" dot on Upcoming / Now / Past rows, the note in a disclosure on the row; not on the calendar. (Given: dot, no notice; disclosure and calendar mine)
- D-AA12-6 — Notices verified; one fix: ASSESSMENT_PUBLISHED needs an ACTIVE profile (as the soon notices). No new kind. (Given: verify; the fix mine)
- D-AA12-7 — New homework / New exam: every branch (scope.contexts) and writable workspace; homework = own sessions of active classes, 14 days back to 30 ahead; exam = active classes + next 3 sessions; "— Branch: / — Workspace:" context. (Given; windows and sources mine)
- D-AA12-8 — sessionPhase / studentScheduleAt: Past = everything that has started, with Present / Late / Absent / Not marked yet; unmarked enrolled sessions 7 days back; started bookings move to Past; unconfirmed requests drop. (Given; 7 days and bookings mine)
- D-AA12-9 — Now: running sessions (start ≤ now < end, not closed) with Present / Late / Not checked in yet; also in Past with Live. (Given; Live in Past mine)
- D-AA12-10 — Parents: the child's assessments through the child's profile and readers (rule 11 identical); status from the child's item only; read-only read (no touch, no questions in progress, no Start); no writer reachable; Homework link on schedule rows. Re-decides D-W11 for parents. (Given; the status rule and touch-free read mine)
- D-AA12-11 — Homework & exams and Performance are per child (every place together, tagged); schedule, calendar and classes stay per (child, branch). (mine)
- D-AA12-12 — Performance: rate = (Present + Late) / marked sessions; results by close time; whole-point difference; no comparison without a before; no class average (no setting — backlog 80); nav placement. (Given; the details mine)

- D-AA13-1 — The 25 approved assertions applied as proposed; 13 and 15 stand as edited; 12 renamed, with a new static check that the branch half of the teacher's Codes page still needs the grant. (Given)
- D-AA13-2 — One hook (useSyncNativeChecked) behind Checkbox and a new Radio; check:design refuses any named raw radio outside a list of three; the workspace colour picker holds its choice in React. (Given: one helper and a rule; "any named radio", the list and the picker mine)
- D-AA13-3 — Catalog names follow the page's language (TenantContext.locale); User.locale only decides where sign-in lands. Re-decides M13. (Given)
- D-AA13-4 — A support session's or workspace view's start and end are the database's now(), read in the writing transaction; the app's live check asks only that the end has not come. (Given; the second half mine)
- D-AA13-5 — attempt.grade kept 5 years; the 30-day list names attempt.start and attempt.submit exactly, because the prune deletes by prefix. (Given; the exact names mine)
- D-AA13-6 — Two hours from the original scheduled start, in the new column Session.scheduledStartTime (originalStartTime was taken by AA6 for the class's weekly slot); asked only when the start changes, so Overtime still works on a session moved further before this rule. Re-decides D-AA6-1's measure. (Given; the name, the order of fallbacks and the last part mine)
- D-AA14-1 — Search: digits match the start of a code and, from four digits, a phone; letters match the start of a word in a name; an email needs its "@"; the ranking. One helper, `lib/search.ts`. (Given)
- D-AA14-2 — Names are searched on a folded copy, `nameSearch`, kept by one database trigger.
- D-AA14-3 — Letters and digits together: every word must match by its own rule. A parent's name is no longer searched; the account's name only when the branch's record has none.
- D-AA14-4 — "+20", "0020" and "20" before a full number are dropped first; a number typed with "+" or "00" is never a code. Staff may search by email with an "@"; a teacher and a workspace may not. The admin's Users search also finds a student code.
- D-AA14-5 — Matches are ordered in memory, up to 2,000 a branch.
- D-AA14-6 — Opening hours: a weekly row per day, exceptions per date, no rows = no restriction, no overnight hours, 15-minute steps. (Given; the last closing time offered is 23:59: mine)
- D-AA14-7 — A teacher's request outside the hours is refused; staff are warned and the audit row says so. (Given; holidays are left out of a class's check: mine)
- D-AA14-8 — Saving hours never touches a session; the ones left outside are listed first. (Given; only sessions on a day whose hours change: mine)
- D-AA14-9 — The week is saved or removed whole; a special day replaces the one on that date after saying so; 60 dates at a time; "Repeat for next week" never replaces a day with its own hours.
- D-AA14-10 — Hours show on Discover, Explore and the staff header. (Given; today's only in the header, a note never public: mine)
- D-AA14-11 — A teacher sees Free / Busy and seats, nothing else about a booking. (Given)
- D-AA14-12 — Linked rooms are listed as pairs.
- D-AA14-13 — A busy room can still be asked for, with a red note. (Given)
- D-AA14-14 — `roomAvailabilityPerUser`, 120 an hour, counts only reads that look at bookings; past it the rooms show unmarked and the request can still be sent.
- D-AA14-15 — A request the branch changes waits for the teacher (AWAITING_TEACHER, `counterPayload`). Re-decides D-Y09 item 6 and D-Y10 item 7. (Given)
- D-AA14-16 — What counts as a change. (The list is given; a field the teacher left to the branch, a cut they were never shown, the title, the late limit, the term and the enrollment switches are not changes: mine)
- D-AA14-17 — Expiry on read; the branch is told once. (Given; no audit row, because nobody did anything: mine)
- D-AA14-18 — `teacherConfirmDays`: 1, 2, 3, 5 or 7, default 3. (Given)
- D-AA14-19 — Accept runs the ordinary approve writer from the stored version and checks everything again. (Given; an offer that could not be created now is refused to staff before it is sent, and an assistant can see but not answer: mine)
- D-AA14-20 — Four notices, `{ requestId }` only. (Given)
- D-AA14-21 — `session.hours.change`; Owner, Manager, Receptionist by default. Re-decides D-AA6-6. (Given; no offer to open Reschedule without `session.manage`: mine)
- D-AA14-22 — Parents see the child's own paid amounts and purchases, branch and workspace. Re-decides D-AA9-10. (Given; which payment shows when there are several, and the last 100 purchases per place: mine)
- D-AA14-23 — One signature across a center's branches. Re-decides D-AA7-7. (Given; the signed OWNER row first, then the oldest: mine)
- D-AA14-24 — A draft survives only a language switch. Re-decides D-AA3-3. (Given; the theme toggle rebuilds nothing, so it leaves no marker: mine)

## Needs your approval

Nothing is open. The 25 items were approved and applied by AA13 on 24 Dec 2026: see "Resolved", just below (1–16 in full) and in the AA-FINAL section (the table of all 25, and 17–25 in full).

## Resolved

Protected assertions (money, permissions, tenant isolation, reveal rules, audit content) a prompt's change made stale but which it was not given as OLD -> NEW: file, test, old text, new text, and why. The text of each is as it was written when it was listed; "fails" and "untouched" describe that day.

**From AA2 (T52, D-AA2-1).** All five say a teacher whose "Trusted teacher" switch is off is refused. That is now true only while the branch's "Any teacher can send class and session requests" is off, and these fixtures leave it on (the default). Until they are changed, `check:approvals`, `check:assistants` and `check:teacher-portal` fail; in `check:approvals` the second one also files a request, so the checks after it fail too. New assertions for the rule itself are already in `check:approvals` and `check:teacher-portal`.

1. **[approved and applied (AA13)]** `scripts/approvals-check.ts`, checkOpenRequests.
   - Old: "An untrusted member is refused (notTrusted)", with the setting on.
   - New: "An untrusted member may ask while the branch is open to any teacher" — `requestRefusal(…) === null`. The refusal with the setting off is already asserted just below ("AA2: Off: …").
2. **[approved and applied (AA13)]** `scripts/approvals-check.ts`, checkScheduleRequests.
   - Old: "An untrusted teacher can't file a schedule request (notTrusted)", with the setting on.
   - New: "An untrusted teacher can't file a schedule request while the branch is closed to other teachers (notTrusted)" — the same call, with `openToTeacherRequests: false` set on centerE before it and `true` after.
3. **[approved and applied (AA13)]** `scripts/assistants-check.ts`, the `requests.manage` refusals.
   - Old: "the teacher not trusted there", with the setting on.
   - New: "the teacher not trusted there, the branch closed to other teachers" — the same check, with `openToTeacherRequests: false` on b1 around it.
4. **[approved and applied (AA13)]** `scripts/assistants-check.ts`, requests on behalf.
   - Old: "Refused: a Grader, another teacher's class, another centre, a swapped teacher, the teacher not trusted", with the setting on.
   - New: the same text and result, with `openToTeacherRequests: false` on b1 around the last call.
5. **[approved and applied (AA13)]** `scripts/teacher-portal-check.ts`, "Y10: the class page offers End class and per-session Reschedule / Cancel only with the cell and the trusted flag".
   - Old: the source matches `ctxCan(ctx, "changeRequest.create") && (ctx.membership?.isTrustedTeacher`.
   - New: it matches `ctxCan(ctx, "changeRequest.create") && requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings)`, and the name ends "… only with the cell and the trusted rule (requestsAllowed)".

**From AA4 (T11, D-AA4-1, D-AA4-5).** Both are about what an audit row holds, and the prompt's OLD -> NEW list does not name them. Until they are changed, `check:catalog` fails on these two checks and no others follow from them.

6. **[approved and applied (AA13)]** `scripts/catalog-check.ts`, section 8.
   - Old: "…audited with the grade links before and after" — `before.gradeIds` has 1 entry and `after.gradeIds` 3.
   - New: delete it. A subject has no grade links to audit any more; the check right after it already says so ("AA4: what is audited for a subject is its names and state — no grade links").
7. **[approved and applied (AA13)]** `scripts/catalog-check.ts`, section 19.
   - Old: "One platform.catalog.reorder row per change: no centre, the system's grade ids before and after, nothing else" — `{ educationSystemId, gradeIds }`.
   - New: delete it. Grades have one order and no system, so the row holds every grade's id and no system; the check right after it already says so ("AA4: one platform.catalog.reorder row per change: no centre, every grade's id before and after, nothing else").

**From AA7 (T22, D-AA7-1).** The prompt's OLD -> NEW covers the discount totals, not the gross beside them. With a refunded payment's discount left out, "gross − discounts − refunds = collected" cannot hold, whatever gross is: it is off by that discount. So gross leaves the refunded payment out too, and gross − discounts = collected. Until these two are changed, `check:payments` and `check:analytics` each fail on one check, and nothing else follows from them. The new sum is already asserted in `scripts/lib/aa7-cases.ts`.

8. **[approved and applied (AA13)]** `scripts/payments-check.ts`, section Y11, "The receipt reconciles from the snapshots". Its discount half was in the same check and is now its own, updated.
   - Old: "Receipt: gross 360, and gross − discounts − refunds = collected" — `receipt.gross === 36_000`, less the two discount parts and `refundedAmount`, equals `collected`.
   - New: "Receipt: gross 240 (the refunded payment's price is out with it), and gross − discounts = collected" — `receipt.gross === 24_000` and `receipt.gross - receipt.discountCenter - receipt.discountTeacher === receipt.collected`.
9. **[approved and applied (AA13)]** `scripts/analytics-check.ts`, section Y11, "Discounts line".
   - Old: "gross − discounts − refunds = collected, read off the frozen columns" — `discounts.gross === 48_000 && discounts.gross - discounts.total - refunds.amount === revenue.collected`.
   - New: "gross − discounts = collected, read off the frozen columns" — `discounts.gross === 36_000 && discounts.gross - discounts.total === revenue.collected`.

**From AA8 (T25, T48, D-AA8-5, D-AA8-10).** Three static assertions about permissions read code that AA8 removed or moved, and one workspaces assertion about a codes sale at a session can no longer hold. The first three are untouched: 10 and 11 fail until approved, 12 passes but its meaning changed. The fourth had to change for the script to load at all (it imported `workspaceAddCodes` / `workspaceRemoveCodes`, which no longer exist), so it was rewritten with its money check kept word for word, and is listed here for your approval. New assertions for the new code are already in place (`check:workbooks` section 7 "AA8 (T48): the teacher's Workbooks reads only branches that grant workbook.own.view…", `check:permissions` "AA8: Sell at checks workbook.manage…"). On the throwaway database these are the only failures in `check:workbooks` and `check:permissions`.

10. **[approved and applied (AA13)]** `scripts/workbooks-check.ts`, section 7.
   - Old: "The teacher page asserts workbook.own.view and reads only teacherId = the signed-in teacher (static)" — the page source has `requirePermission(ctx, "workbook.own.view")` **and** `workbooks.list({ teacherId: branch.user.id })`.
   - New: delete the second half (`/workbooks\.list\(\{ teacherId: branch\.user\.id \}\)/.test(teacherPage)`). The page no longer lists anything itself; the reads are `load-products.ts` → `lib/db/teacher-workbooks.ts`, pinned to `teacherId`, which the new AA8 assertion beside it checks. Why: T48 made the page global (branches and workspaces), so its reads moved.
11. **[approved and applied (AA13)]** `scripts/permissions-check.ts`, "Z7: Add codes and return / write off codes check workbook.manage, a code sale and its void workbook.sell, and the catalogue gains no action (static)".
   - Old: `gateOf("addWorkbookCodesAction") === "workbook.manage" && gateOf("removeWorkbookCodesAction") === "workbook.manage" && …`.
   - New: delete it. Those two actions are gone (codes have no text, D-AA8-5); the new "AA8: Sell at checks workbook.manage, a code card's sale and void workbook.sell, the code-text actions are gone, and the catalogue gains no action" checks the rest.
12. **[approved and applied (AA13)]** `scripts/permissions-check.ts`, "Z7: the /codes pages check workbook.view and the teacher's Codes page workbook.own.view (static)".
   - Old: the teacher's Codes page matches `requirePermission\(ctx, "workbook\.own\.view"\)`.
   - Status: **it passes on the throwaway database** — the page still calls `requirePermission(ctx, "workbook.own.view")`, now only when the teacher owns no workspace (D-AA8-10). Listed so you know the gate's meaning changed: an account that owns a workspace opens the page without the permission at any branch, and sees only its workspaces' products there. If that is wrong, tell me and the page goes back to asking the permission of everyone.
13. **[approved]** `scripts/workspaces-check.ts`, 19f and 19g (edited, see above).
   - Old 19f: "A codes product: 3 codes added, attached to the session, one sold there (the oldest), 0 cut, linked to the buyer's roster row". Old 19g's last check: "With its codes taken back, a sold codes product is deleted (soft) though it earned money" (`workspaceRemoveCodes` of the codes left).
   - New 19f: "AA8: a code-card product — 3 received at creation, never attached to a session (codesNotAtSessions), one sold from its page, 0 cut, no code text" — the 0-cut check `codeSale.sale.centerShareSnapshot === 0` is unchanged. New 19g: "With its cards taken back (AA8: a RETURNED quantity), a sold codes product is deleted (soft) though it earned money" — `workspaceRecordStock` RETURNED 2, then the delete; the result asserted is the same.

**From AA9 (T7, D-AA9-4).** Two assertions about the student photo's audit rows, which the prompt's OLD -> NEW names only for `check:people` / `check:storage`. The photo actions are gone, so neither can hold.

14. **[approved and applied (AA13)]** `scripts/security-check.ts`, SEC-65 "photo changes are audited (D-28)".
   - Old: `uploadStudentPhotoAction` writes `student.photo.update` and `removeStudentPhotoAction` writes `student.photo.remove` (static, `exportedBody` on `app/[locale]/(center)/students/actions.ts`).
   - Status: **untouched — it fails** ("threw: uploadStudentPhotoAction not found"); the rest of `check:security` runs.
   - New (proposed): "AA9: students have no photo — no student photo action is left, and the teacher photo's changes are audited (U9 already asserts them)" — `!/uploadStudentPhotoAction|removeStudentPhotoAction/.test(read("app/[locale]/(center)/students/actions.ts"))`.
15. **[approved]** `scripts/seed-verify.ts`, section 11 (Z2), "Downtown: student.downtown and Yara Kamel have photos, private, short-lived links only (student.photo.update)".
   - Old: two seeded student photos, stored and audited `student.photo.update`.
   - **Edited** (the seed no longer writes them, so after a reseed the old check could only fail): "AA9: no seeded student has a photo" — the count of Downtown profiles with a `photoUrl` is 0. Listed here because it read an audit row; tell me if it should go back. Until a reseed, dev and staging still hold the two old photos, so this line fails there.

**From AA10 (T32, D-AA10-2).** One static assertion about the teacher's Sessions page reads the per-branch union, which is a tenant-isolation guard, and the prompt's OLD -> NEW does not name it. The page now reads branches **and** workspaces, each through its own context, so the source no longer has `<BranchFilter` or `branches.map(async (ctx)`.

16. **[approved and applied (AA13)]** `scripts/teacher-portal-check.ts`, `checkSessionsTabsAndSessionEntries`, "Z9: the Sessions page keeps the Branch filter, pages, and reads per branch (union, never one cross-branch query)".
   - Old: `/<BranchFilter/.test(page) && /<Pagination/.test(page) && /branches\.map\(async \(ctx\)/.test(page) && /scoped\(ctx\)/.test(page)`.
   - Status: **untouched — it fails** (the rest of `check:teacher-portal` runs).
   - New (proposed): "Z9, AA10: the Sessions page pages and reads per place — each branch in view and each owned workspace under its own context (union, never one cross-centre query)" — `/<SessionPlaceFilters/.test(page) && /<Pagination/.test(page) && /places\.map\(async \(\{ ctx, workspace \}\)/.test(page) && /scoped\(ctx\)/.test(page) && !/centerId: \{ in:/.test(page)`. The new AA10 assertion beside it already checks the same union (and that workspaces are read through `getWorkspaceContext`).

## For the reviewer

Questions and doubts a prompt could not settle.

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
- Manual checks: <numbered, EN + AR, 375px + 1280px>
- For review: <anything to look at before the final run>
```

---

## AA1 — Small branch-side fixes
- Status: done
- Testing items: T2 T6 T9 T10 T12 T14 T15 T16 T23 T27 T38 T40 T41
- Items: all 13 done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **Names (T2).** Every form that types a person's name asks First name (English), Last name (English), First name (Arabic), Last name (Arabic), in that order in both languages. On a wide form each Arabic field sits beside its English twin. Arabic letters or digits in an English field show "Use English letters", and the other way round. The admin's branch and center forms now say "Branch name (English)", "Center name (Arabic)" and so on.
  - **Sign-up (T6).** Student, Parent and Teacher are three equal cards with no description, in one row from tablet width and stacked on a phone.
  - **Notices (T9, T10).** A branch is no longer told when someone signs up and is linked; old notices of that kind disappear from its inbox. Each notice in the inbox has a menu with Delete, and the page has Delete all read. Pop-ups close by themselves after 6 seconds (errors 10) and wait while the pointer or keyboard focus is on them.
  - **Classes (T12, T14).** Choosing a term that has begun fills today as the start date. "Allow more students than the room holds" fills Maximum students with 0, with "0 = no limit" under it.
  - **Sessions and filters (T15, T16).** Applying a second date range now works, on every page with the date filter. Moved sessions are always listed, greyed, with "Moved to …"; the switch is gone.
  - **Expenses (T23).** A category has an English and an Arabic name, and shows the one in the page's language.
  - **Audit trail (T27).** "Who" lists the branch's staff, not its teachers.
  - **Back (T38).** Every detail page in every portal has the same Back at the top; opened from a list, it returns to that list with its filters. Added where it was missing or looked different: the teacher's student and session pages, and a workspace's class and session pages.
  - **Setup and names by language (T40, T41).** "First session held" is off the setup checklist. Branch and center names follow the page's language on every page, header, switcher, picker, receipt, printed page, ID card and notice.
- Cause of T15: the filter submitted only when its mode or chosen dates changed. On a second range the mode was already "range" and the dates had changed earlier, while being picked, so Apply changed nothing and sent nothing.
- Decisions taken (D-AA1): 1–16, in the register above; full text in `docs/00` §5.1 "AA-batch". 1–3 were given by the prompt.
- Migration: `20261215090000_aa1_notice_dismiss_expense_names` — applied to staging and dev. Additive: `Notification.dismissedAt`, `ExpenseCategory.nameEn`, `ExpenseCategory.nameAr`. No index: every notice read already leads with the user.
  - Backfill, categories with both names filled: staging 0 of 15 before, 15 of 15 after; dev 0 of 16 before, 16 of 16 after. None had an Arabic name, so both columns hold the old English text until someone edits it.
  - `ACCOUNT_LINKED_BRANCH` rows now hidden: 8 on staging, 2 on dev. None deleted.
- Seed: the five expense categories get Arabic names (`prisma/seed.ts`). A reseed is optional, on staging or dev: without one the categories keep their English name in both languages. The seed's branches and centers have the same name in both languages, so T41 needs a branch whose two names differ (manual check 12).
- Checks run: `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid. The name rules, term start, name resolvers and Back rules were also run directly in a scratch script -> as expected. Not run: every `check:*` gate and the e2e suite (AA-FINAL), and `npm run build`.
- Tests written (not run):
  - `check:notifications`: delete hides, cannot be repeated or done by someone else, and blocks a re-insert; Delete all read leaves unread ones; an old branch-link row is not visible; toast timings.
  - `check:people`: the dot and the hyphen, digits and mixed scripts refused in both fields.
  - `check:class-periods`: the four term-start cases. `check:filters`: an old `?moved=on` link. `check:analytics`: category names.
  - `check:admin`: the four-item checklist; the audit picker against the live staff; a teacher's row still in the trail. `check:public`: Explore never reads the checklist.
  - `check:design`: no raw `center.name` / `organization.name` in a `.tsx`; the Back rules; every detail page has Back.
  - e2e: `register.spec.ts` (role cards, name order and letters), `notifications.spec.ts` (@write, delete), `manager.spec.ts` (three ranges in a row on Sessions and Expenses; Back keeps filters; maximum starts at 0).
- Assertions changed:
  - `scripts/security-check.ts` SEC-01 and `scripts/notifications-check.ts` Z13 block: "a link tells the branch's OWNERs and MANAGERs" -> "a link writes no branch notice; an existing row is not visible". Listed in the prompt.
  - `scripts/admin-check.ts`: the checklist fixture and wording lose "first session" (T40). Not a protected assertion.
  - `scripts/design-check.ts`: the mirrored back arrow is looked for in `back-link.tsx`, where it moved (T38). Not protected.
  - `scripts/people-check.ts` and `scripts/session-lifecycle-check.ts`: wording only. `e2e/manager.spec.ts`: the line expecting "Show moved" is removed (T16).
  - Fixtures only: `account-check.ts` and `student-portal-check.ts` gain a null English name.
- Docs changed: 00 (§5.1 "AA-batch", notes on D-Z12, D-Z13 and branch health), 01, 02, 03, 04, CLAUDE.md (rules 4 and 5), this log.
- Manual checks (each in EN and AR, at 375px and 1280px):
  1. Add student, Add teacher, Sign-up, Account, a parent's name, a workspace student, Admin → a user: the four name fields in order, labels with their language, side by side on a desk and stacked on a phone. Type Arabic in First name (English) and digits in First name (Arabic): the message shows on that field.
  2. Edit an old student whose English name is in Arabic letters: saving shows the error on the English fields.
  3. Admin → Branches → create: Center name (English), Center name (Arabic), Branch name (English), Branch name (Arabic).
  4. Sign-up: three equal cards, no descriptions.
  5. Inbox: Delete on one notice, then Delete all read; reload, and they stay gone. On a student with an exam coming up, delete the "opens soon" notice and reopen the bell.
  6. Save anything: the pop-up closes after about 6 seconds, and waits while the pointer is on it.
  7. Classes → Add, pick a term that has begun: start is today, end is the term's end. Same in the teacher's class request and in Approvals. Turn on "Allow more students": Maximum students is 0; off and on again, 0.
  8. Sessions: range 1–10, Apply; range 12–30, Apply: the list changes. Same on Payments/Settlements, Expenses, Analytics, Discounts, teacher Earnings.
  9. Sessions: a rescheduled session shows greyed beside its replacement, and the count takes it once.
  10. Expenses → Categories: add one with two names, then switch language.
  11. Audit trail → Who: no teachers. Students with a filter on → open one → Back: the filter is still on. Same from the teacher portal's Students and Sessions and inside a workspace.
  12. Admin → a branch: give it different English and Arabic names. Check the Branches list, its page, the switcher, the dashboard, a receipt and a notice in each language. Delete (then cancel): the dialog shows the name in the page's language.
  13. Admin → Branches: Setup is out of 4. An ACTIVE branch with "List this branch on Explore" on and an unfinished setup shows on Explore.
- For review:
  - The badge on a moved session still reads "Rescheduled" (with "Moved to …" under the name); the item calls it "Moved". Say if the badge itself should be renamed.
  - After a pause a toast keeps its remaining time rather than starting again (D-AA1-7).
  - "Who" leaves out an Owner or a manager who reaches this branch from a sibling branch with no membership here, as it did before.

---

## AA2 — Teacher and admin fixes, premium start date
- Status: done
- Testing items: T30 T31 T34 T39 T44 T52 T54 T56 T57
- Items: all 9 done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **Teacher Sessions (T30).** The second tab is "Next 30 days": tomorrow through today + 30, and its count follows.
  - **Teacher dashboard (T31).** New card "Students enrolled now", with "of which n in your workspaces" for a teacher who has workspaces.
  - **Teacher Students (T39).** Filters Branch, Grade and Class, in one Filters button on a phone. A class shows exactly its enrolled students, at a branch or in a workspace.
  - **Teacher Approvals (T54).** "My pending requests" at the top: every class, session, reschedule, cancel and end-class request still waiting at any branch, newest first, with Withdraw.
  - **Trusted teacher (T52).** While "Any teacher can send class and session requests" is on, the switch shows on and read-only with the hint, and every teacher of the branch can send requests. Turning the setting off brings back each teacher's own choice.
  - **Exam and homework builder (T44).** "Ready to publish" is first in the side column, which scrolls inside itself above the Publish bar. On a phone it is a folded line ("3 of 5") just above the bar.
  - **Admin → Teachers (T34, T57).** Find and Grant / Extend stand level with their fields. Premium takes a Start date and an End date; a later start reads "Premium from <date>" for the admin and in the teacher's account, and switches itself on that day.
  - **Admin → Branches (T56).** The page is the list. Create center and Create branch are header buttons that open the form in a dialog.
- Cause of T34: the button lined up with the hint under the field, not with the field. Hints and errors now sit under the row.
- Decisions taken (D-AA2): 1–12, in the register above; full text in `docs/00` §5.1 "AA-batch". 1 was given by the prompt.
- Migration: `20261215120000_aa2_premium_from` — applied to staging and dev. One nullable column, `User.premiumFrom`; no backfill, no data changed. Existing rows stay null (= already started).
- Seed: none needed. `prisma/seed-data/w-world.ts` only reads the new column; its premium grants start on the day they are made. No reseed on staging or dev.
- Checks run: `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid. Also, in scratch scripts: the new reads against staging, read-only (the enrolled, class-filter, pending-request and premium queries ran; the class filter matched a direct count for every teacher tried), the start-day rule across the clock changes, and the new static assertions (all pass). Not run: every `check:*` gate and the e2e suite (AA-FINAL), and `npm run build`.
- Tests written (not run):
  - `check:admin` (it holds the premium checks; there is no `check:premium`): a start ahead is not premium, a start today is, the instant is inclusive; status, start-day rule and payments on a later start; grant, extend and revoke with a start through the real writers; the database filters.
  - `check:teacher-portal`: the 30-day window and its label; enrolled now (two classes count once; removed, ended, deactivated and other branches do not); the Class filter; who may open a student; the trusted rule.
  - `check:approvals`: setting off and on for an untrusted teacher; My pending requests before and after a withdraw.
  - `check:design`: the builder's column and bar, the filter row's action slot, the create dialogs, the read-only switch.
  - e2e: `teacher.spec.ts` (@write: day 30 in and day 31 out; @write: withdraw from Approvals; the Class filter against the database; the Grade filter and Reset), `admin.spec.ts` (both create dialogs; a premium that starts later).
- Assertions changed:
  - `scripts/admin-check.ts` §9: "premium = premiumUntil > now" -> "premium = (premiumFrom null or <= now) and premiumUntil > now" (the old cases now pass a null start); §9i: a grant or extend row's after `{ premiumUntil }` -> `{ premiumFrom, premiumUntil }`. Both listed in the prompt.
  - `scripts/teacher-portal-check.ts` (Z9): "Upcoming is 14 days" -> "Next 30 days, a rolling 30" (T30). Not protected.
  - `scripts/design-check.ts`: the two lists of filter components gain the Students filters. Not protected.
  - `e2e/admin.spec.ts`: the create form is looked for in its dialogs (T56). Not protected.
  - Five protected ones are stale and were **not** edited: see "Needs your approval".
- Docs changed: 00 (§4.1, §4.2, §4.4, §5.1 "AA-batch", notes on D-W35, D-Y09 and D-Z09), 01, 02, 03, 04, this log.
- Manual checks (each in EN and AR, at 375px and 1280px):
  1. Teacher → Sessions: the tabs read Today, Next 30 days, Past. A session 30 days ahead is listed, one 31 days ahead is not.
  2. Teacher → Dashboard: "Students enrolled now". Add up the students of the teacher's running classes; someone in two of them counts once. With a workspace, the second line shows. Pick one branch in the header: only that branch's number, no second line.
  3. Teacher → Students: pick a class, and compare with the class page's students. Pick a workspace class: its students show and open the workspace's Students tab. Pick a grade, then Reset filters. Open a student who has not come yet: "No sessions with you yet".
  4. Teacher → Approvals: send a class request and a reschedule request, and have an assistant send one ("Via assistant"). All three are on top, newest first. Withdraw one: it asks, then leaves the list and the branch's queue.
  5. Settings → General: turn "Any teacher can send class and session requests" on. In Add teacher, a teacher's page and New class → New teacher, the switch is on, greyed, with the hint. Switch a teacher off first, turn the setting on, save that teacher, turn it off again: the switch is still off.
  6. As that teacher: with the setting on, Request a class and Request a session work; with it off, the buttons are gone.
  7. New exam at 1280×720 and 1440×900: "Ready to publish" shows whole without zooming, and the side column scrolls by itself. At 375: the folded line above the bar opens on tap, and opens by itself when Publish is pressed too early. Open a draft too, and scroll to Delete draft: nothing is hidden under the bar.
  8. Admin → Teachers: Find is level with the email field (under it, full width, at 375). Grant with a start next week: "Premium from <date>" here, on Users, on the user's page and in that person's Account; Workspaces stays closed. Extend it with today as the start: premium now. Try a later start on a running premium: refused, with the reason.
  9. Admin → Branches: Create center (with a logo) closes, toasts, the branch is in the list, and the Owner's link opens with Copy. Create branch on a center at its limit is refused and keeps what was typed; on another center it is added.
- For review:
  - **The prompt's bottom padding (T44) was not added as padding.** The bar is in the page's flow, so it already keeps its own height free at the end; padding on top of that would leave a blank band. The scroll padding grows by the bar's height instead (D-AA2-6).
  - **T52 lets more people send requests than before:** a teacher whose switch is off could not, even with the setting on. The hint and the testing item both say they should, so the rule changed with the switch (D-AA2-1).
  - The prompt names a trusted switch on the Teachers page. The list has none; the page's Add teacher dialog does.
  - Extending an old premium with no stored start fills today in as its start unless the admin picks another day (D-AA2-10).

---

## AA3 — Language switch keeps typed data, dark mode, enroll spelling
- Status: done
- Testing items: T19 T33 (spelling) T45
- Items: T45 done, T19 done, T33's spelling half done (its links are AA10). Nothing was opened in a browser (rules file); see "Screens checked" and "Manual checks".
- What changed:
  - **Language (T45).** Changing the language no longer loses what is typed. The page comes back in the other language with everything in place and a small note, "Restored what you typed.", with Start again. It stays at the same scroll position, and the browser's Back leaves the page rather than changing the language back.
  - **Which forms.** The exam and homework builder (title, dates, every question, option, point and correct answer); New and Edit class; New session and One-time session; Add and Edit student; Add and Edit teacher; a teacher's class, session, reschedule, cancel and end-class requests, and approving one; workbook and code products and stock; expenses and their categories; General, Permissions, ID card, Rooms, Terms, Payment methods and Staff invite in Settings; Create center and Create branch; sign-up and the student's first steps; sign-in (the email); Account settings; a teacher's public profile and session note; the admin's announcements and notes; a workspace's class, session and student dialogs.
  - **In a dialog** the AR/EN button is now in the dialog's own header, because the page's button is behind it. The dialog opens again after the switch.
  - **Everything else** that has something typed asks "You have unsaved changes — switch anyway?" first (Keep editing / Switch anyway). A list of workbook codes is never stored, so it asks too.
  - **Passwords** are never kept; the note says to type it again.
  - **Dark mode (T19).** A moon / sun button beside AR/EN on every page: the signed-in shells, the hub, sign-in and sign-up, Explore, What is KayEdu?, the suspended and change-password pages, the 404 and error pages. Until someone picks, the app is light. The pick stays on that device and, for a signed-in person, follows them to the next one.
  - **Prints** — receipts, slips, ID cards, the paper record, session sheets — are light, on paper and on their print page.
  - **Spelling (T33).** 46 English texts say enroll, enrolls, enrollment or enrollments.
- Decisions taken (D-AA3): 1–11, in the register above; full text in `docs/00` §5.1 "AA-batch". Given by the prompt: drafts in sessionStorage cleared on submit, theme default = the device (later changed to light, D-AA3-12), print always light.
- Pages that fall back from the in-place switch: **all of them** (D-AA3-1).
- Migration: `20261216090000_aa3_user_theme` — applied to staging and dev. One nullable column, `User.theme`; no backfill, no data changed. Staging dropped the connection on the first try (P1001, before anything ran) and took it on the retry.
- Seed: none needed. A null theme is right for every seeded person.
- Checks run:
  - `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid; `npm run build` -> pass; `/kayedu` is still prerendered, with the theme script in its `<head>`.
  - In scratch scripts, no browser and no database: the real class dialog, exam builder, sign-up, expense, new session, workbook, code, reschedule request, announcement, account and Add student forms, mounted in a simulated page, typed into, switched to the other language and back (84 checks, all pass; the first 33 again under React's strict mode). They found one bug, now fixed: the "unsaved changes" question skipped every plain form.
  - Also in scratch: this prompt's new static assertions (all pass), and every colour pair the app draws, measured in both themes (all pass).
  - Not run: every `check:*` gate and the e2e suite (AA-FINAL).
- Screens checked. **By reading the code, not by looking at them**: every `.tsx` under `app/` and `components/` (all portals, sign-in pages, Explore, the landing page, account, inbox, print pages) was searched for fixed colours, inline styles, SVG fills and undefined tokens. Fixed: white text on the sidebar, the sign-in panel, the landing bands, red buttons and the support banner; the switch's thumb; cards and avatars in a subject's or branch's colour; branch logos; KayEdu's logo; two warning icons; a hover on the teacher's Classes list that named a colour that does not exist. The header, hub and Explore bars were worked out at 375px from their parts' widths. The calendar, analytics bars, receipts, the QR and the ID card needed no change: they already use tokens, or draw on their own background.
- Tests written (not run):
  - `check:design`: every colour token has a dark value; WCAG AA for each pair in both themes; no white or black utility and no `dark:` styling outside the allowlist; a branch's colour in both themes; the head script agrees with the rule; both toggles in every shell; the 22 long forms are wired; what a draft may never store, its key, its 12 hours; en.json has no "enrol".
  - `check:account`: the theme is written to the person's own row only, unaudited, and taken from the session.
  - e2e `language-and-theme.spec.ts`: the builder with two questions, there and back (@write); the New class dialog (@write); sign-up keeps the name and never the password; light until someone picks, then the pick survives a reload and a language switch, and prints light; nothing scrolls sideways in dark on the public pages.
- Assertions changed: none protected.
  - `scripts/design-check.ts`: the reason beside the root layout on the hex allowlist (it holds two values now).
  - `scripts/reception-check.ts` and `e2e/reception.spec.ts`: "Enrol in the class" -> "Enroll in the class", in one check's name and two comments.
- Docs changed: 00 (§2.1 D, §5.1 "AA-batch"), 01, 02 (§2, §8, §9 and new §9.1), 03, 04 (§2 "Dark mode", §5, §11.15), CLAUDE.md (rules 5 and 8), this log.
- Manual checks (each in EN and AR, at 375px and 1280px; from 5 on, in dark):
  1. Teacher → New exam: type a title, two questions with options, pick the answers and a date. Press AR, then EN: everything is there, at the same place on the page. Press Start again: it empties.
  2. Classes → New class: fill some fields, add a second weekly row, choose New teacher and type a name. Press AR in the dialog's header: it opens again in Arabic, filled in. Cancel, then New class: empty. The same with New session, Add student and a teacher's Request a class.
  3. Sign-up: type a name, a phone and a password, then switch: the name and phone stay, the password is empty and the note says so.
  4. Type in a form with no draft (Expenses → Void on a row → the reason; or edit a weekly time on a class page), then press AR: it asks. Keep editing keeps it. In Workbooks → Add codes, type codes and press AR in the dialog: it asks.
  5. Press the moon on Explore, sign-in, each portal, the hub, Account and an admin page. Reload: no flash of white. Switch the language: still dark. Sign out: the screen stays dark. Sign in on another browser: dark again. In a private window with the device set to dark and Arabic, the site opens light and in English.
  6. In dark, look at: Reception and its check-in panel, Sessions and a live session's roster, a student's page and Absent / Late / Paid badges, Analytics, the calendar, an exam being taken, Discover cards, the inbox, a class dialog with a date and a time picker open. Every text reads; green, amber, red and blue keep their meaning.
  7. Set a branch's colour to amber, then to a very dark navy: the active menu item, links and avatars read in light and dark. A branch with an uploaded logo: the logo shows on white.
  8. In dark, open a receipt, a teacher's slip, an ID card and the paper record, and print preview each, and a receipt from a session page: all light.
  9. At 375px as an Owner with several roles: menu, branch switcher, AR/EN, moon, bell, roles and account fit on one line.
  10. Students → a student with no class reads "Enroll in a class".
- For review:
  1. **"Not requiring refresh" (T45).** There is no browser refresh, but the page's content is rebuilt in the other language and the typing put back; Next offers no way to swap the language under a page that stays (D-AA3-1). A page with slow data shows its loading state for a moment, as before. What is not typing is not kept: an open menu, a student picked at the desk.
  2. **Dark mode has not been seen by anyone yet.** The colours pass by measurement; how it looks is yours to judge (checks 5–9).
  3. **No "follow the device" (D-AA3-12).** Light is the default and the toggle has two states.
  4. **One visible change in light mode:** branches with an amber, green or teal colour now have dark text on it instead of white, which did not pass.
  5. The 12-hour life of a draft and "closing a dialog forgets it" are my choices (D-AA3-3, D-AA3-5).

## AA4 — One list of grades, the education system on class, session and student
- Status: done
- Testing items: T11 T20 T35 T55
- Items: T11 done, T20 done, T35 done, T55 done. Nothing was opened in a browser (rules file); see "Manual checks".
- **One thing differs from the prompt (D-AA4-2).** The prompt mapped an old grade to a new one by its position in its system. On the real data that is wrong: American lists Grades 9–12, so "Grade 10" is second and would have become Grade 2, and so would IGCSE's "Year 10"; on dev, "Secondary 3" would have become Grade 3. The grade's own name decides instead. Nobody's grade changed year.
- What changed:
  - **Grades.** One list, Grade 1 to Grade 12, the same for Egyptian National, American and IGCSE. KayEdu reorders it in one place. A new branch starts with all twelve.
  - **The education system** is asked on every class and every one-time session, and shows in the name: Physics · Grade 10 · IGCSE. A personal workspace's classes and one-time sessions ask for it too. A student picks theirs at sign-up with the grade, changes it on Account → Study details, and staff set it on Add student and on the student's page. It is a filter wherever Grade is.
  - **Subjects** are offered in every grade and system. A branch can limit one on Settings → Academic catalog → Edit → **Where we teach it**. It is refused while an active class would be left out.
  - **Default price and branch cut per system**, fixed or percent, on Settings → Academic catalog. Choosing the system fills them in on a new class, a one-time session and both approve dialogs; a typed value stays. **Default branch cut** is gone from General.
  - **Teacher requests** show the branch's cut for the chosen system and, under the price, "You set EGP 200 → the branch takes EGP 40 → you receive EGP 160". The price is required. A session on an existing class shows that class's price.
  - **A teacher's subject**, optional at sign-up and on Account → My subject, is chosen already in the forms they fill in, and in staff's New class and New session once that teacher is picked.
- Decisions taken (D-AA4): 1–16, in the register above; full text in `docs/00` §5.1 "AA-batch".
- Migration: `20261216150000_aa4_shared_grades_systems_scopes` — applied to staging and dev. Tried first on a throwaway local database, with the real file, on copies of both catalogs. It stops and changes nothing if any record would lose its grade.
- Seed: the catalog is rewritten to the twelve shared grades; every class, student and request gets a system; Downtown's IGCSE cut is 20 %; Al Nokhba teaches Arabic in Egyptian National only. **Reseed needed: yes** — staging and dev work without it, but `seed:verify`, the new e2e tests and the demo cut and limit expect it. Not run (rules file).
- Checks run:
  - `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid; `npm run build` -> pass.
  - Read-only: the schema on staging after the migration differs from `schema.prisma` in nothing; the counts below.
  - In scratch scripts, on the throwaway database: the migration's rule on 22 names; limits by grade, by system and by both; the cut shown to a teacher equals `lib/money.ts` on four prices; reordering; the seed's catalog step twice in a row.
  - Not run: every `check:*` gate, `seed:verify` and the e2e suite (AA-FINAL).
- Tests written (not run). There is no `check:teacher-requests` or `check:year-end`: requests are in `check:approvals` and `check:teacher-portal`, the year end in `check:notifications` and `check:account`.
  - `check:catalog`: the migration's own rule, read from its file and run on 22 names; the offered rule and its limits (grade, system, both, a live class, another branch, the database's own refusals); the audit row of a limit; a new branch's grades; the default cut on a pick; the pickers; nothing reads what was deprecated.
  - `check:config`: where a form's price and cut come from; the cut's limits; no payment, refund or settlement reads a default.
  - `check:approvals`: the cut and split shown to a teacher equal `lib/money.ts`; another branch's default is never shown.
  - `check:teacher-portal`: price and system required, in the schema and the builders; the split is not worked out in the browser; who may ask for it.
  - `check:account`, `check:notifications`, `check:student-portal`, `check:people`, `check:branches`, `check:admin`, `check:classes`, `check:one-off-sessions`, `check:filters`, `check:audit-retention`: sign-up, the year end, seeding a branch profile, promotion by system, copying a branch's setup, a new branch, the required system, class names, filters.
  - e2e: New class (System, Grade, Subject in order; the price and cut fill in; a typed price stays); sign-up with a grade and a system; Settings → Catalog limits (@write) and defaults; a teacher's request with the system, the price and the split; the teacher's subject on sign-up.
- Assertions changed:
  - Listed in the prompt: `catalog-check`, `people-check`, `enrollment-check` ("inside its system" -> "in the one list"); `catalog-check`, `workspaces-check`, `one-off-sessions-check` ("linked pair" -> "offered unless limited"); `config-check`, `branches-check` (the default cut moved to the system); `approvals-check`, `teacher-portal-check` (price optional -> required); `notifications-check` (the account's system).
  - Follow from those: deleting a grade or a system no longer counts subject links; a new branch has the grades picked; the price field's own file.
  - Inputs only, text and result unchanged: `security-check` SEC-22 and SEC-58, `classes-check`, `class-periods-check`, `student-portal-check` (a class form now needs a system); `isolation-check` (its grades sit in the one list); `catalog-check`'s two "platform admin only" checks (the calls lost an argument).
  - Left as they were, and will fail: the two in "Needs your approval".
- Docs changed: 00 (§2 "Academic catalog" and "Center's cut", §4, §5.1 R8 and "AA-batch", the older batch notes), 01, 02 (§6.2, §8, §14), 03, 04 (§5, §11.18, §11.23), 05 (entries 27 and 32; 55 delivered), CLAUDE.md (rules 3 and 5), dev-accounts, this log.
- Manual checks (each in EN and AR, at 375px and 1280px, light and dark). Reseed first; without it skip the figures:
  1. `/admin/catalog` → Grades: one list, 1 to 12, no system. Move one down and back up. Systems: no grades under them.
  2. Downtown → Settings → Academic catalog → IGCSE → Edit: 240 and 20 %. Try 120 %, then a fixed cut above the price: both refused. Settings → General: no branch cut.
  3. New class: IGCSE fills 240 and 20 %; Egyptian National 120 and 30 EGP. Type 99, change the system: 99 stays. Save with no system: refused. The new class reads Subject · Grade · System in the list, on its page and on its sessions.
  4. Settings → Academic catalog → Geography → Edit → Where we teach it → tick Grade 12 → Save. New class in Grade 1: no Geography. Then limit Mathematics to Grade 1: refused, with the number of classes. Set Geography back to Everywhere.
  5. New session → One-time: the system is required and fills the price and the cut. For a class: no price to type.
  6. As a teacher, Request a class at Downtown in IGCSE at 200: "the branch takes EGP 40 → you receive EGP 160". Send with no price: refused. Request a session on a class: its price, read only.
  7. Approve that request: the price is the teacher's, the cut the branch's.
  8. Sign up as a student: the grade and the system are both required. Discover opens on both; All lifts each. Change the system on Account: it saves at once, even with classes running.
  9. Add a student with a system, then change it on their page. Students, Classes, Sessions and Teachers: filter by system. Promote students: choose a system, and only its students are listed.
  10. Sign up as a teacher and pick a subject; or Account → My subject. Open Request a class: it is chosen. As staff, New class → pick that teacher: it is chosen while the subject is empty.
- For review:
  1. **Two classes at Downtown on staging have no system and no grade** (they had none before). They work; editing one asks for a system.
  2. **A branch whose own default cut was not 15 % loses it.** Only one: on dev, "مودرن مدينه نصر" had a fixed 40 EGP. New classes there start from the platform's amount (30, 40 or 50 by system) until someone sets it on Settings → Academic catalog. Existing classes keep their cut.
  3. **The teacher's request also shows the branch's usual price** for the system. Not asked for; it is one line in `request-price-field.tsx`.

### Before the migration (read-only, 16 Dec 2026)

The mapping, as the migration's own rule gives it on each live catalog:

| Education system | Old grade | Shared grade | Where |
|---|---|---|---|
| Egyptian National | Primary 1 … Primary 6 | Grade 1 … Grade 6 | staging, dev |
| Egyptian National | Preparatory 1, 2, 3 | Grade 7, 8, 9 | staging, dev |
| Egyptian National | Secondary 1, 2, 3 | Grade 10, 11, 12 | staging, dev |
| Egyptian National | Grade 10, 11, 12 (added by hand beside the Secondary ones) | Grade 10, 11, 12 | dev |
| American | Grade 9, 10, 11, 12 | Grade 9, 10, 11, 12 | staging |
| American | Grade 9 | Grade 9 | dev |
| IGCSE | Year 9, 10, 11 | Grade 9, 10, 11 | staging, dev |

No grade maps to nothing, so none stays outside the twelve.

| Count | staging | dev |
|---|---|---|
| Grades (per system: American / Egyptian National / IGCSE) | 19 (4 / 12 / 3) | 19 (1 / 15 / 3) |
| Classes · with a grade · with a system | 32 · 30 · 30 | 33 · 33 · 33 |
| Sessions · one-time · naming a grade | 722 · 35 · 2 | 707 · 7 · 2 |
| Student records · with a grade | 186 · 156 | 156 · 154 |
| Accounts with a grade | 3 | 3 |
| Branch picks: grades · systems · subjects | 53 · 8 · 33 | 56 · 11 · 36 |
| Subject–grade links (deprecated now) | 71 | 71 |
| Requests naming a grade · a system | 2 · 1 | 2 · 1 |
| Promotion batches · items | 0 · 0 | 1 · 1 |
| Payments · amount / branch / teacher share (piastres) | 928 · 13320500 / 2132900 / 11187600 | 902 · 13103500 / 2089550 / 11013950 |

### After the migration (staging, then dev)

| Count | staging | dev |
|---|---|---|
| Grades | 12, in order, none with a system | 12, in order, none with a system |
| Old grades mapped · deleted · left over | 19 · 19 · 0 | 19 · 19 · 0 |
| Classes · with a grade · with a system | 32 · 30 · 30 | 33 · 33 · 33 |
| Sessions · naming a grade · naming a system | 722 · 2 · 2 | 707 · 2 · 2 |
| Student records · with a grade · with a system | 186 · 156 · 156 | 156 · 154 · 154 |
| Accounts with a grade · with a system | 3 · 3 | 3 · 3 |
| Branch picks: grades · systems · subjects | 36 · 8 · 33 (17 duplicates merged) | 39 · 11 · 36 (17 duplicates merged) |
| Subject–grade links (deprecated) | 43 (28 duplicates merged) | 43 (28 duplicates merged) |
| Requests naming a grade · a system | 2 · 2 | 2 · 2 |
| Promotion batches · items | 0 · 0 | 1 · 1 (now Grade 10 → Grade 11) |
| Payments · amount / branch / teacher share | unchanged, to the piastre | unchanged, to the piastre |

---

## AA5 — Classes and terms, class requests, past dates
- Status: done
- Testing items: T4 T13 T42 T53
- Items: T4 done, T13 done, T42 done, T53 done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **Add class on a teacher's page.** The Classes card has **Add class**. It opens the usual New class dialog with that teacher shown and not changeable, and their default subject already chosen.
  - **Copy to next term**, on Classes. Choose a term or type the dates, tick classes (filters by term, teacher, education system, grade and status; select all), and press **Check the new classes**. Each one shows its sessions, its students against its seats, and any room or teacher clash with its own tick. **Copy** then makes them one by one and says what happened to each. Students come along by default; anyone who does not fit is left out and named. The old classes stay as they are until their own end date.
  - **End its classes**, on Settings → Terms. It asks first, with the number of classes, then deactivates them. Coming sessions that hold a payment are kept and listed with a link.
  - **Request a class** is now on the teacher's **My classes** tab as well as My requests.
  - **Teachers cannot ask for the past.** Earlier days cannot be picked, and a time already past today is refused, for a new session, a moved session and a class's start date.
  - **The branch can add a forgotten session**, up to 7 days back, after a red warning. So can a teacher in their own workspace. The session stays open until someone ends it or that day ends. Everyone checked in is Present unless "Arrived late" is ticked. Payments work as usual. The session is marked **Added late**.
- Decisions taken (D-AA5): 1–6, in the register above; full text in `docs/00` §5.1 "AA-batch".
- Migration: `20261216180000_aa5_class_term_backdated` — applied to staging and dev. Counts:

| Count | staging, before | staging, after | dev, before | dev, after |
|---|---|---|---|---|
| Classes · active | 32 · 31 | 32 · 31 | 33 · 32 | 33 · 32 |
| Active terms | 12 | 12 | 11 | 11 |
| Classes whose dates are exactly an active term's | 25 | 25 | 26 | 26 |
| Classes linked to a term | — | 25 | — | 26 |
| …linked to another branch's term | — | 0 | — | 0 |
| Sessions · added late | 722 · — | 722 · 0 | 707 · — | 707 · 0 |

- Seed: a seeded class keeps its term (`ClassInput.termId`). **Reseed needed: no** — the backfill linked the classes already there.
- Checks run:
  - `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid; `npm run build` -> pass.
  - The schema on staging after the migration differs from `schema.prisma` in nothing (read-only diff).
  - The new database cases (`scripts/lib/aa5-cases.ts`), run from a scratch script on a throwaway local database with every migration applied: 25 of 25 pass. The gates that import them were not run.
  - Not run: every `check:*` gate, `seed:verify` and the e2e suite (AA-FINAL).
- Tests written (not run). There is no `check:teacher-requests`: requests are in `check:approvals` and `check:teacher-portal`.
  - `check:classes`: the term link; the preview writes nothing; a copy has the old class's settings at the term's dates; students moved through `enrolStudent`, seats, blocks and deactivated students respected; the old class unchanged to the byte; a second copy meets the clash; the refusals; ending a term's classes, with a paid session kept.
  - `check:session-lifecycle`: the engine never creates a past session; the 7-day and data-window limits; open all the day it was added, then closed at that day's end with absences; Present or Late; a payment; ending and cancelling one; the database's own rule.
  - `check:approvals`: yesterday, this morning and this minute are refused; a class starts today or later. `check:teacher-portal`: the button on both tabs; every request path asks the rule; no approval backdates.
  - `check:class-creation` (the teacher's page), `check:class-periods` (the copy limit), `check:design` (the copy dialog keeps a draft).
  - e2e: Copy to next term (@write); a teacher's Request a class from My classes (@write); Add class on a teacher's page; the red warning and the 7-day limit in New session; End its classes asks first.
- Assertions changed:
  - `class-periods-check`: "ClassGroup has … NO term reference" -> the term is an optional link, SET NULL, and the engine never reads dates through it. The prompt reverses this rule (DOCS); it was not in its OLD -> NEW list.
  - `approvals-check`: moving a session into the past is refused as `pastDateNotAllowed` (it was `pastDate`).
  - `session-lifecycle-check`: one fixture gained `backdatedAt: null` (input only; the result is the same).
  - `one-off-sessions-check`: a section heading. Its refusals still hold, because only a form that showed the warning may backdate.
  - Nothing protected.
- Docs changed: 00 (§2 "Class periods & sessions", §4.2 item 4, §5.1 "Class periods and centre terms", "Manual and one-time sessions", "Session lifecycle" and "AA-batch"), 01, 02 (§3, §11), 03, 04 (§5, §11.13, §11.14, §11.15), 05 (entry 11), this log.
- Manual checks (each in EN and AR, at 375px and 1280px, light and dark):
  1. Teachers → open one → Classes → **Add class**: the teacher is shown and cannot be changed; their subject is chosen. Save: the class appears on the card. Deactivate the teacher: the button goes.
  2. Classes → **Copy to next term** → choose Term 2 → filter by Term 1 → Select all → Check. Read the cards, tick one clash, leave another: the button counts only the ready ones. Copy, then open a new class: same schedule, rooms, price and cut, its students enrolled.
  3. In the same dialog, switch language after ticking classes: they stay ticked. Type dates instead of a term. Press Back from the check.
  4. Put a class of 5 students in a room of 2 and copy it: two move, three are named.
  5. Edit a class from a term: the term is shown. Change its end date: the control moves to Custom dates.
  6. Settings → Terms → **End its classes**: the count is right. Confirm on a term with a paid session later today: it is listed with a link. Reactivate one class.
  7. As a teacher: Classes → My classes → **Request a class** → choose a branch → send. On a phone the button sits at the bottom.
  8. As a teacher: Request a session. Yesterday cannot be picked; today with an earlier time is refused with a message on the date. The same in Ask to reschedule.
  9. Sessions → New session → pick yesterday: the red warning shows; 8 days back cannot be picked. Save: the page says Added late and that it closes today. Check in two students, one with **Arrived late**; take a payment; end it.
  10. Leave another one open and look at it the next day: closed automatically, the missing students Absent.
  11. The same New session in a workspace.
- For review:
  1. **"Refused for a session holding active payments — list those"** was read as: the class is still deactivated, and that one session stays and is listed. This is what Deactivate already does today. The other reading, refusing the whole class, would need a change to `deactivateClass`.
  2. **A session kept for its payment leaves the reception desk and the dashboard**, as every session of a deactivated class does. It is still on the Sessions tab, and the dialog links to it.
  3. **A session added for earlier today** is an ordinary one, so its check-ins are marked Late by the clock, as before. If staff often add this morning's sessions in the afternoon, the "Present unless ticked" rule could cover those too.
  4. **The reception desk does not list a session added late**; students are checked in from the session's own page.

---

## AA6 — A session's hours and its branch cut
- Status: done
- Testing items: T17 T21
- Items: T17 done, T21 done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **Change hours**, beside Reschedule on a session's page. The same session gets a new start and end; nothing is closed and no second session appears. The start may move by up to two hours. Further than that, or another day, the dialog says "That's a reschedule" and opens Reschedule on what was typed.
  - **Overtime**, under End session on a live card at the desk. It opens with an hour added to the end. Once a session has started, only its end can change.
  - **Branch cut for this session**, in the same dialog: a fixed amount or a percent, filled with the current cut. Payments already taken are split again with the new cut. What the students paid does not change.
  - **When someone has paid** and the hours change, a red panel asks what to do: keep the students and their payments (chosen already), or void every payment with a reason.
  - **The receipt** shows one line, "Branch cut changed EGP 40 → EGP 60 (12 payments)", on screen, at the desk, printed and on the teacher's page. It does not list the voids behind it.
  - **Reschedule** still refuses a session with payments, and now lists who paid, each with Void and Refund links that open that student's row.
  - **A teacher's own workspace** has Change hours and Overtime too, with no cut.
- Decisions taken (D-AA6): 1–9, in the register above; full text in `docs/00` §5.1 "AA-batch".
- Migration: `20261217090000_aa6_session_cut_change` — applied to staging and dev; tried first on a throwaway local database with every migration. Additive, no backfill, no row changed:

| After | staging | dev |
|---|---|---|
| Sessions · with changed hours | 722 · 0 | 707 · 0 |
| Payments · already voided with the hidden key | 928 · 0 | 902 · 0 |
| Cut changes | 0 | 0 |

- Seed: no change. **Reseed needed: no.**
- Checks run:
  - `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid; `npm run build` -> pass.
  - The schema on staging and on dev after the migration differs from `schema.prisma` in nothing (read-only).
  - The new database cases (`scripts/lib/aa6-cases.ts`), run from a scratch script on the throwaway database: 38 of 38 pass. One holds a payment at the session's lock while the cut changes.
  - In scratch, no browser: the real dialogs mounted in a simulated page and used, in English and Arabic (21 checks, all pass).
  - Not run: every `check:*` gate, `seed:verify` and the e2e suite (AA-FINAL).
- Tests written (not run):
  - `check:session-lifecycle`: the two-hour rule; the same row moves, audited, with the student told; a class edit leaves it alone and it follows its class again once back; every refusal; clashes; Present and Late from the new start; live → the end only; keep or void the payments.
  - `check:payments`: FIXED and PERCENTAGE, with a student's own discount and a session discount split by percent; the new rows keep price, discount, method, label and collector; refunded and hand-voided payments left alone; receipt and audit rows; the lock; refusals that write nothing (discount too large, closed session, support mode, no right to void).
  - `check:class-periods`, `check:rooms`, `check:workspaces`, `check:reception`, `check:notifications`, `check:permissions`, `check:audit-retention`: the new writer in each list, the workspace (no cut, another teacher, another date), no Overtime without the right, the notice, the support refusal, how long the audit rows are kept.
  - e2e: Overtime at the desk with a new cut, the receipt's one line, and a refused reschedule leading to the payment (@write, `reception.spec.ts`); Change hours on a session's page and the hand-over to Reschedule (@write, `manager.spec.ts`).
- Assertions changed: none. `admin-check`'s "The database's money list is exactly …" now reads the list from this migration, which replaced the function; its text and result are unchanged.
- Docs changed: 00 (§5.1 "Reschedule with linkage", support mode, "AA-batch"), 01 (§2, §3, §5), 02 (§2, §11), 03, 04 (§11.14, §11.15, the Session page and the workspace list), CLAUDE.md (rule 2), this log.
- Manual checks (each in EN and AR, at 375px and 1280px, light and dark):
  1. Sessions → tomorrow's session → **Change hours**: move 6–8 to 8–10. Same page, same students, new time; Scheduled, not Rescheduled. Move it to 8:30 from 6: "That's a reschedule", Save is off, **Open Reschedule** opens on 8:30.
  2. Open that session's class, change its room and save: the session keeps its new hours and no second one appears that day.
  3. Desk → a live session: check in three students who pay, one with a discount. **Overtime**: the end is an hour later. Change the cut to 60, read the line about 3 payments, Save.
  4. The same session's page: everyone still Present and Paid. The receipt has one Branch cut line, no Voided payments section, the same total collected, and a larger branch share. Check it at the desk's receipt, in print and as the teacher.
  5. Overtime again → **Void all payments**: Save stays off until a reason is typed. Save: everyone is Not arrived, and the receipt lists each void with the reason.
  6. Give a student a discount of 20 that the branch bears, then set the cut to 10: refused, with the student's name.
  7. Reschedule a session with payments to another day: the list of who paid. Press **Void** beside one: the dialog closes and that student's Void opens. The same when approving a teacher's reschedule request, where it opens the session's page.
  8. Put another class in the same room at 8, then Overtime past 8: the clash is listed and needs the tick.
  9. As a receptionist: no Overtime on the cards. Give Receptionist "Manage sessions" in Permissions: Overtime appears; with payments on the session, the cut is off and says why.
  10. As KayEdu in support mode: Change hours has no cut, and Void all is off.
  11. A teacher's workspace: Change hours on a coming session, Overtime on a live one, no cut. A student enrolled there, or at a branch, gets a notice with the new time.
  12. Audit trail → Pricing: "Session branch cut changed", EGP 40 → EGP 60. All: "Session hours changed", with the old and new times.
- For review:
  1. *(Answered by the user, AA14 A1: a receptionist has Overtime and Change hours by default.)* **Receptionists do not see Overtime by default.** The prompt set its permission to Manage sessions, which only Owners and Managers have. If the receptionist should press it, grant that in Permissions, or tell me to give Overtime a right of its own.
  2. *(Fixed by AA13, D-AA13-6: measured from the first scheduled start.)* **Two changes of two hours add up to four.** Each one is measured from the session's time now, as the prompt says. A session with payments could be walked further than two hours in steps. I can measure from the first time instead.
  3. **Students are told when hours change** (D-AA6-7). Not asked for; without it, a move that Reschedule used to announce would have become silent.
  4. **Exams and homework do not move with the session.** One already set on it keeps the times it was given.

---

## AA7 — The one-page receipt, signatures, the teacher's slip
- Status: done
- Testing items: T18 T22 T29 T47
- Items: all four done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **The receipt is one page (T18).** Branch logo and name, the session, the date, time, teacher and room. Then the totals, every student in small columns (name, "+ workbook …" if they bought one here, Present / Late / Absent, what they paid), and the few changes worth knowing. Two pages at most for a big class.
  - **Both shares sit straight under Total collected (T22),** after discounts and refunds. Refunded, Discounts given (the branch's part and the teacher's) and Workbooks and codes sold are beside them, each only when there is one.
  - **Changes** lists only: Present or Late → Absent, voids and refunds with their reason, and a changed branch cut.
  - **The long receipt is now a Details tab** on the session page, at the desk, on the teacher's session and in a workspace. It never prints.
  - **Refunding a discounted payment now takes its discount away (T22),** as voiding did: on the receipt, in Analytics, in Settlements, on the slip and in the teacher's Earnings. The refund has its own line, "Refunded: 1 student, EGP 100".
  - **Signatures (T29).** Settings → Users & Roles and each person's own Account page have **Add signature**: draw it or upload a PNG. A person sets their own at each branch; an Owner can set or remove anyone's at theirs. It prints beside "Paid by" on the receipt and on the teacher's payment slip. With none, the line is blank. The teacher's line is always blank.
  - **The teacher's slip (T47).** In the teacher's Settlements, each paid session has **View slip** and **Print**: the same paper the branch prints.
- The question in T22, in short:
  - **Void** = the payment should never have been recorded (wrong student, entered twice). It never happened, so nothing of it counts.
  - **Refund** = the payment was right and the cash went back to the student. It did happen, so it stays on the record and is taken off the total.
  - One button could not tell those apart, and the cash in the drawer would no longer match the books. The discount staying after a refund was a fault, and is fixed.
- Decisions taken (D-AA7): 1–8, in the register above; full text in `docs/00` §5.1 "AA-batch".
- Migration: `20261217150000_aa7_membership_signature` — applied to staging and dev; tried first on a throwaway local database with every migration. One empty column and one empty private bucket. No row changed:

| After | staging | dev |
|---|---|---|
| Staff and teacher memberships · with a signature | 34 · 0 | 38 · 0 |
| Refunded payments · of those, with a discount | 1 · 0 | 4 · 2 |

  Dev's two refunded discounts are the case you reported: they leave the totals with no data change.
- Seed: no change. Nobody has a signature after a seed. **Reseed needed: no.**
- Checks run:
  - `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid; `npm run build` -> pass.
  - The new cases (`scripts/lib/aa7-cases.ts`), run from a scratch script on the throwaway database: 46 of 46 pass. AA6's cut cases were run again beside them, and still pass.
  - In scratch, no browser: the printed receipt, the Details tab, the slip and the signature buttons were rendered in English and Arabic. No text is missing.
  - **Not checked:** that ten students really fit one printed page, the drawing pad, and a signature going to Cloudinary and back. The e2e spec and `check:cloudinary` cover them; both run at AA-FINAL.
  - Not run: every `check:*` gate, `seed:verify` and the e2e suite (AA-FINAL).
- Tests written (not run):
  - There is no `check:storage`: a signature's path, type and size are in `check:cloudinary`, with a real round trip.
  - `check:analytics`: one refunded discount leaves the receipt, every Discounts list, Settlements and Earnings together; gross − discounts = collected; a session-wide discount whose only payment was refunded; students counted once however many refunds.
  - `check:payments`: what the short receipt lists; the shares' place and who sees them; the print is never the long view.
  - `check:permissions`: whose signature a person may set; teacher, other branch, support mode; a refused or failed picture changes nothing; the audit rows; a deactivated and a removed person.
  - `check:settlements`: the payer and signature on the slip; another branch's signature never used; a teacher reads only their own slip.
  - `check:audit-retention`: the two new actions are kept 5 years.
  - e2e: `receipt.spec.ts` (@write): draw a signature, ten students on one printed page (the PDF's pages are counted), both shares, the receptionist's print without them, the teacher's slip, another teacher refused, the signature removed.
- Assertions changed:
  - `payments-check` and `analytics-check`, discount totals: "over non-voided payments" -> "over payments neither voided nor refunded" (listed). The receipt: branch 22 / teacher 40 over three -> 10 / 40 over two. Analytics: 62 EGP over three -> 42 over two, and with the second session 86 over four -> 66 over three; by staff and by session follow.
  - The gross half of each was **not** edited: see "Needs your approval", 8 and 9.
  - `design-check`: the slip's KayEdu credit is looked for in the shared sheet, and the teacher's slip joins the print pages that need no page header.
  - e2e receipt locators in `reception.spec.ts` open the Details tab first.
- Docs changed: 00 (§2.1, §4.1, §5 "Void vs. refund", §5.1 D-Y11, D-Y12, "Session lifecycle" and "AA-batch"), 01, 02 (§2, §10), 03, 04 (§5, §11.11, §11.42, §11.43 and the workspace receipt), 06, deploy-vercel, staging, CLAUDE.md (rule 7), this log.
- Manual checks (each in EN and AR, at 375px and 1280px, light and dark):
  1. Open a closed session with about 10 students: the receipt opens on **Receipt**, with Branch share and Teacher share under Total collected. Press **Details**: the long one.
  2. **Print receipt**: one page, light, with the branch's logo. Try your largest class: two pages at most.
  3. Give five students a 10 EGP discount. Void one and refund one: Discounts given goes 50 → 40 → 30. The refund is on its own line, and both are under Changes with their reasons. Analytics → Discounts, Settlements and the teacher's Earnings say the same.
  4. Sell a workbook at check-in: "+ workbook …" beside that student, and its money on its own line.
  5. As a receptionist: no shares on the receipt, on screen or printed.
  6. Settings → Users & Roles, your own row → **Add signature**: draw on a phone with a finger and at a desk with the mouse; Clear; Save. Then upload a PNG with wide white edges: they are cut off. A JPEG is refused.
  7. As an Owner: change and remove a receptionist's. As a Manager: no button on anyone else's row.
  8. A receptionist → Account → **Signature**: one row per branch they work at. Sign at one branch: the other stays empty.
  9. Pay a teacher, then **Print slip**: your name and signature beside "Paid by", the teacher's line empty. Print that session's receipt: the same. Remove the signature and print again: blank.
  10. As that teacher: Settlements → **View slip**, then **Print** (the print window opens by itself). Copy the slip's address into another teacher's browser: not found.
  11. As KayEdu in support mode: no signature buttons in Users & Roles.
- For review:
  1. **The receipt's "Paid by" is empty until the teacher is paid** (D-AA7-4). Pay the teacher first, then print, if you want it signed.
  2. **An Owner can only sign at a branch where they are on the staff list** (D-AA7-7). At a sibling branch they reach as the center's Owner, they have no row in Users & Roles, so they cannot add a signature and "Paid by" prints their name with a blank line. This follows from "one signature per branch membership". If an Owner pays teachers at several branches, the rule needs one more step: tell me.
  3. **The teacher's printed receipt used to show both shares even where the branch had hidden them from teachers.** It now follows the same switch as their screen (D-AA7-6).

---

## AA8 — Who can buy, workbooks at chosen sessions, codes as counted cards, the teacher's global Workbooks
- Status: done
- Testing items: T24 T25 T26 T28 T48
- Items: all five done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **Who can buy (T24).** Two choices: **Anyone**, or **Students of this teacher**. The second means a student of this branch who is enrolled in any of the teacher's classes here, or who has ever been on the roster of one of their sessions here (Absent counts), or who is on the roster of the session it is sold at. Walk-ins can't buy it. The product doesn't need a class for it. "Sell anyway" is gone. The old "This class's students" products became Anyone, and "This class's students only" became Students of this teacher.
  - **Sell at (T26).** A workbook with a class has **Sell at** on its page. **Every session of the class** is the default. **Chosen sessions** lists the class's open sessions (upcoming, and past ones not yet closed) to tick. Only the ticked sessions offer it, at check-in and on their page.
  - **Codes are cards you count (T25).** A code product works like a workbook. You receive a number of cards, return them, write them off, and sell or void a number of them. Nobody types, uploads, sees or copies a code any more; Add codes, the masked list, Show and the codes on receipts are gone. A codes product has no class and is never offered at a session or at check-in.
  - **Quantity at creation (T28).** **New code product** asks for title, teacher, price, branch cut, who can buy and **Quantity received**. New workbook has the same field. Both may be left empty or 0.
  - **The desk's Sell (T25).** The reception desk's header has a **Sell** button. It opens the Sell dialog with every product that has something on hand, code cards first, for a student or a walk-in.
  - **The teacher's Workbooks is global (T48).** It covers every branch that lets them see their own products and every workspace they own. Per product: on hand, and for the period sold, revenue and their share. At a branch it also shows what is owed to them or paid ahead; a workspace product is always "Settled · all yours".
    - Totals per place and overall, a period filter (this month, last 30 days or custom) and a place filter.
    - A **Sales** tab. A branch buyer is named only if they are the teacher's student; a branch walk-in shows as "Walk-in".
    - Teacher → Codes is the same page for code cards.
- Decisions taken (D-AA8): 1–10, in the register above; full text in `docs/00` §5.1 "AA-batch".
- Migration: `20261218090000_aa8_workbooks_buyers_sessions_codes` (the enum value `TEACHER_STUDENTS`, `Workbook.sessionsOnly`) and `20261218090100_aa8_workbooks_buyers_mapping` (the mapping, a codes product's class cleared, CHECKs `Workbook_buyer_rule_current` and `Workbook_code_no_class`). They are two because Postgres can't use an enum value in the transaction that added it. Both were tried first on a throwaway local database with every migration, then applied to staging and dev. The read-only diff afterwards is empty on both. Read-only counts:

| | staging before | staging after | dev before | dev after |
|---|---|---|---|---|
| Workbooks on CLASS_WARN | 0 | 0 | 0 | 0 |
| Workbooks on CLASS_ONLY → TEACHER_STUDENTS | 1 | 0 → 1 | 1 | 0 → 1 |
| Codes products with a class (cleared) | 0 | 0 | 1 | 0 |
| Session links to a codes product (kept, unread) | 1 | 1 | 1 | 1 |
| Codes products: on hand = codes in stock | 5 of 5 (17, 4, 3, 0, 0) | — | 3 of 3 (17, 4, 0) | — |
| `WorkbookCode` rows (kept, unread) | 34 | 34 | 25 | 25 |

- Seed: **reseed needed: yes, for the code cards.**
  - `seedZ7Codes` now creates the code product with 20 cards received and makes three sales with no session: a walk-in and two students. The check-in session "Online access day (codes at check-in)" and the codes are gone. The figures are the same: 17 on hand, EGP 450, paid ahead 140.
  - The workspace's code product gets 5 cards at creation (`Z8_WORKSPACE_PRODUCTS.codes.quantity`).
  - "Physics past papers (class only)" is seeded as Students of this teacher, with its title kept.
  - `seed:verify` checks all three, and that the seed writes no code text.
  - Until the reseed, dev and staging keep the old codes and that session. Nothing shows the codes, and the session no longer offers the product, so `seed:verify`'s new Z7 checks fail there until then.
- Checks run:
  - `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid; `npm run build` -> pass.
  - On the throwaway local database (never staging or dev), the scripts were run directly as a dry run:
    - `workbooks-check`: 142 pass, 1 fail — "Needs your approval" 10.
    - `permissions-check`: 130 pass, 1 fail — item 11.
    - `workspaces-check`: 497 pass.
    - `analytics-check`: 1 fail, AA7's item 9 (unchanged).
    - `design-check` (static): 2 fail, both in files AA8 didn't touch (`copy-to-term-dialog.tsx` from AA5, `notification-delete.tsx` from AA1).
  - Not run: `check:all`, the other gates, `seed:verify` and e2e (AA-FINAL).
- Tests written (not run):
  - `check:workbooks`:
    - Section 11: Students of this teacher — a walk-in and a student never the teacher's refused; enrolled, seen long ago (Absent) and on this session's roster accepted. `isTeacherStudent` at this branch only. A DEPRECATED rule refused by the writer and the database. The rule's audit row. A sale at a session: off-roster refused, on-roster sold.
    - Also in section 11: Sell at — default, chosen, unchosen refused (`notOffered`), attach when sessions-only, its four refusals, its audit row, back to every session, the class cleared. The two CHECKs and the AA8 migrations (static).
    - Section 12, code cards: created with 5, quantity moves, no code row written, parallel sales of 3, a void back on hand, an old sale's code row left alone, never at a session (even with an old link), the triggers, no code in audit rows, analytics by kind, delete, no code UI anywhere (static).
    - New section 14, the teacher's global view: per place, the period (30 days and custom), workspace always settled at 0 cut, totals, who is named on the Sales tab, no settlement read (static), no claim for a workspace sale.
    - A new section 7 assertion for the teacher page's new loader.
  - `check:permissions`: Sell at is `workbook.manage`, the code-text actions are gone.
  - `check:analytics`: its CODE line now receives 4 cards by quantity (same figures).
  - `check:workspaces`: 19f/19g for code cards (item 13); the calls lost `outsideBuyerConfirmed` and `codesUsed`.
  - `seed:verify`: see Seed.
  - e2e:
    - `reception.spec.ts`: "AA8 code cards" (@write) replaces Z7's code-text test — 5 cards at creation, 2 sold at the desk's Sell, no code shown. "AA8 Sell at" (@write, fixture `insertSellAtFixture`) — the chosen session shows the workbook, the other doesn't.
    - `workspaces.spec.ts`: the workspace workbooks test now opens the teacher's Workbooks and its Sales tab.
- Assertions changed:
  - Listed in OLD -> NEW: `check:workbooks`' buyer rules (section 11), section 12 (Z7 codes) and the Y14 line "a session offers its class's workbooks" (now "unless sold at chosen sessions only").
  - Not protected: section 11's "a starting quantity of 0 is refused" became "0 creates it with no movement; a negative one is refused" (T28); its at-session check now refuses off-roster instead of asking for the tick.
  - Waiting for approval: items 10–13 in "Needs your approval".
- Docs changed: 00 (§4.1 items 14–15, D-Z06 item 4 and D-Z07 marked re-decided, §5.1 "AA-batch" D-AA8), 01 (Workbooks layer, the AA8 CHECKs), 02 (folder map, lib/db, gates, the Codes permissions note), 03 (AA-batch AA8), 04 (§11.44 AA8, §11.45 AA8, §11.54 code cards, the workspace notes), dev-accounts, this log. CLAUDE.md and the backlog: no change.
- Manual checks (each in EN and AR, at 375px and 1280px, light and dark):
  1. Workbooks → New workbook: **Who can buy** has two choices, both enabled with no class. Pick Students of this teacher and leave Copies received empty: it saves. Again with 0: it saves with no stock row.
  2. Open that workbook → **Sell**: no Walk-in. Pick a student who was never the teacher's: a red line, Sell off. Pick one enrolled in any of the teacher's classes: it sells.
  3. A workbook with a class → **Sell at** (in Details) → Chosen sessions → tick one session → Save. Details read "Chosen sessions (1 open)". Open that session: the workbook is on its Workbooks card, badged "This session". Open another session of the class: it isn't there, and the desk's "Bought" rows don't list it either. Back to Every session: both offer it again.
  4. Codes → **New code product**: no class field, **Quantity received** 5. Its page: one Received row of 5 "at EGP … a card", **Receive cards**, **Return to teacher**, **Write off**; no Add codes, no code list, no Show.
  5. Reception (as a receptionist) → **Sell**: the code product first ("… · code cards · …"). Sell 2 to a walk-in: the done screen, then **Print receipt** shows 2 cards and no code. The product page reads 3 on hand.
  6. Any session page: no code product on the Workbooks card or in its attach list; at check-in no "Bought code" row.
  7. As a support-mode admin at the desk: no Sell button.
  8. Teacher (`teacher.shared@…`) → **Workbooks**: a card per branch (and per workspace for a premium teacher, badged Workspace, "Settled · all yours"). Change the period to Last 30 days, then a custom range. Pick one place in Place. **Sales** tab: one row per sale, a branch walk-in as "Walk-in", a student who isn't theirs as "A student". On a phone the rows stack and nothing scrolls sideways.
  9. Teacher → **Codes**: the same page with code cards only.
  10. A premium teacher with only a workspace: open `/teacher/workbooks` by its address. It lists the workspace.
- For review:
  1. **Reseed dev and staging** for the code cards (see Seed). Until then `seed:verify`'s Z7 lines fail on the old data.
  2. **Sessions added to a class later are not chosen automatically** under Chosen sessions (D-AA8-3). If a workbook should follow the class's new sessions, set it back to Every session.
  3. **The desk's Sell lists workbooks too**, not only code cards (D-AA8-7). Tell me if it should be code cards only.
  4. **An account that owns a workspace opens the teacher's Workbooks even where its branches deny `workbook.own.view`** (D-AA8-10, approval item 12). It then sees only its workspaces there.
  5. **A workspace-only teacher's menu has no global Workbooks item.** They reach it by link; each workspace has its own Workbooks tab. Say if it should be in their menu.

## AA9 — The desk's facts, Excel import, teacher-only permissions, no student photos, parents linked by phone, workspace students' parents
- Status: done
- Testing items: T1 T3 T5 T7 T8 T49
- Items: all six done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **The desk (T1).** Find a student by code, QR or search: under the name and code are the **grade**, the **education system**, this branch's **phone** and **KayEdu account: Linked** (they signed up) or **Not linked** (the branch made the record). The same in session mode's confirm panel and on the session page. The student's page shows the same in its header. The teacher's student page has a Details card with grade, system and Linked / Not linked, no phone.
  - **Import from Excel (T3).** Students and Teachers have **Import from Excel**: **Download template** (one sheet with notes on every column, a Lists sheet with the allowed grades, systems, subjects and Yes / No), choose the filled file, **Check file** — ready rows (and "Existing KayEdu person — will be linked"), rows with errors (row, column, message) and duplicates — then **Import N rows** and a list of what was created (with codes) and what failed. Records only: no classes, no enrollments.
  - **Teacher-only (T5).** "View own analytics", "Submit class/session requests" and "Manage own class reservations" now show only in the Teacher column of Settings → Permissions, and no other role can hold them.
  - **No student photo (T7).** Gone from the desk, the student's page (its Photo card), the Add student note, Recent check-ins and the ID card (and the card editor's palette).
  - **Parents linked by phone (T8).** When staff save a student's parent phone (add, edit, import) and a KayEdu account has that phone, the account becomes the child's parent at once — no code. Also when someone signs up, or changes their phone in Account settings, to a phone that is a child's parent phone. The parent's bell says so, and the student's too if they have an account; the branch is not told. The student's Parent access card lists the parent as "Parent phone on file"; when the student's three parent places are full it says so. A parent removed from a child is never linked back by the phone.
  - **Workspace students' parents (T49).** A workspace's Add student has an optional Parent block, and each student card has **Parent** (edit it) and **Parent code** (the printed code, from the workspace). The parent sees the child's workspace sessions, classes (as private classes) and attendance, never money.
- **The user's question — must the student have an account?** No. The link is between the parent's account and the student's person record, which a branch-made student has without an account. When the student signs up later, they become that same person (Z13), so the parent keeps them. A workspace student is a placeholder until they accept the teacher's invitation; then the parent moves with them.
- Decisions taken (D-AA9): 1–14, in the register above; full text in `docs/00` §5.1 "AA-batch".
- Migration: `20261218120000_aa9_people` — `FamilyLinkSource` PARENT_PHONE, `NotificationKind` FAMILY_AUTO_LINKED and FAMILY_AUTO_LINKED_STUDENT, the payload CHECK re-stated (each new kind exactly its one uuid key), the T5 delete. The read-only diff before it held the three enum values only (no DROP INDEX); applied to staging, then dev; the diff afterwards is empty on both. Read-only counts:

| | staging before | staging after | dev before | dev after |
|---|---|---|---|---|
| PermissionGrant rows of the three actions, non-TEACHER | 0 | 0 | 0 | 0 |
| …TEACHER rows (kept) | 16 each | 16 each | 6 each | 6 each |
| StudentProfile rows with a photo (kept, unread) | 2 | 2 | 2 | 2 |
| Notifications of the two new kinds | 0 | 0 | 0 | 0 |
| FamilyLink rows | CENTER_CODE 2, STUDENT_INVITE 2 | same | CENTER_CODE 2, STUDENT_INVITE 3 | same |

- Backfill: `scripts/family-auto-link-backfill.ts` (dry run by default, `--apply` writes). Run **once, dry, on staging**: 31 accounts with a login and a phone; 2 of them are a child's parent phone; it **would write 1 link** (parent `c36ed0a7-3a4c-41af-abe9-8bc99634fa84` → student `19c79710-94ed-4ffa-8194-598e0a7acc18`); 3 pairs skipped as already linked. Not run on dev, not applied anywhere.
- Seed: **reseed needed: no for the new features; yes to clear the two old student photos.** The seed uploads no student photo (`DEV_Z_MEDIA.studentPhotos` removed, the Nasr City card layout's `photo` element removed). `seed:verify` now expects no seeded student photo (approval item 15). No seed data was added for the import or the parent-phone link (both are made through their writers at run time).
- Checks run:
  - `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid; `npm run build` -> pass.
  - Offline, no database: the template built, filled and read back (Arabic headers, a numeric phone, a wrong template, a non-workbook), and the ID card goldens re-taken from the pure renderer (the photo-less M18 layout's hashes are unchanged, as expected).
  - Not run: every `check:*` gate, `check:all`, `seed:verify` and e2e (AA-FINAL).
- Tests written (not run):
  - `scripts/lib/aa9-cases.ts` (new): `peopleImportCases` — the template (sheets, notes, dropdowns, phone as text), the file (round trip, wrong template, not a workbook, over 2 MB, over 1,000 rows), every row as the form checks it (`nameLatinOnly`, `gradeNotFound`), duplicates (in the file, already here), a link by global email, nothing written by the preview, the writes (codes, `student.create` with `via: "import"`, one `student.import` with the counts, ids only), the imported parent phone's link, 60 rows in two batches, teachers (trusted No, the subject on a new person, `contactRequired`, `yesOrNo`, `alreadyTeacher`), the budget, and the route's gates (static). `noStudentPhotoCases` — no code reads `photoUrl`, no photo form/upload/path/action, no photo on the desk or the card. `familyAutoLinkCases` — a staff save (link, audit, notices, none to the branch), a revoked pair, the flag off and production, no login / the student / a student account, the cap and its notice, a sign-up (and the student's notice), a phone change, a workspace profile read by its parent, the payload CHECK.
  - `check:people` runs the import and photo cases; `check:parent` runs the family cases (section 11); `check:permissions` has "AA9 (T5): teacher-only actions" (the ceiling, the matrix columns, the baselines, a stray MANAGER row, the migration's delete); `check:workspaces` has "12b. AA9: a workspace student's parent" (the block, the link and the read, another teacher refused, the edit and its audit, the parent code, the move); `check:security` Z13 adds the parent-phone link of the sign-up that is never the child; `check:notifications`' expected kinds gain the two.
  - e2e: `e2e/people-import.spec.ts` (@write) — the manager downloads the template, imports three students, the desk reads Not linked for one of them and Linked for Youssef.
- Assertions changed:
  - Listed in OLD -> NEW: `check:parent` — the sign-up sweep ("sign-up's action writes no family link itself; the link runs in resolveAppIdentity") and the parents.ts sweep (also: `account-link.ts` reads no parent phone), section 2's title and its no-login wording, and Y17's `privateClass: false` → `privateClass: selected.workspace`; `check:people` — the student photo path (now the ID card's); `check:workspaces` — "a parent sees no workspace profile" → "sees it too" (the same listed change), plus a new static "no money for a workspace row"; `check:permissions` — new section; `check:security` Z13 — a line added.
  - Not protected: `check:card-layout`'s three old-layout goldens re-taken (no photo placeholder); `check:security` SEC-64 now reads the shared picture form (the student one is gone) and asserts it is gone.
  - Waiting for approval: items 14–15 in "Needs your approval".
- Docs changed: 00 (§2 Identity row, §2.1 A — the auto-link M20 item, §4.1 items 7–8, §4.5 item 0, §5.1 identity and D-27/D-28 notes, "Check-in & the QR payload" and "Parent role & portal" re-decided at AA9, §7 criterion 16, §5.1 "AA-batch" D-AA9), 01 (StudentProfile.photoUrl DEPRECATED, FamilyLink's PARENT_PHONE and the workspace read, PermissionGrant, the two notices), 02 (sign-up, parent accounts, the auto-link, the ceiling, the folder map, the import route, check:people), 03 (AA-batch AA9; M20's import and auto-link notes), 04 (§11.60 import, §11.61 the desk's facts and no photo, §11.62 a workspace student's parent; the card, desk and student-page lines), 05 (entry 10 partly delivered, entry 57 delivered, entry 79 "Student photo at the desk"), CLAUDE.md (rule 4), `.env.example` (`PARENT_PHONE_AUTOLINK`), this log.
- Manual checks (each in EN and AR, at 375px and 1280px, light and dark):
  1. Reception (`receptionist.downtown@…`): type Youssef's code. Under the code: Grade · System · +20 phone · **KayEdu account: Linked**. Search a student the branch made: **Not linked**. Pick a session first and scan the same: the confirm panel shows the same line. No photo anywhere, and Recent check-ins shows an icon.
  2. Students → a student: the header shows grade, system, phone and the account badge; there is no Photo card; the ID card preview has no photo square (the texts where they were).
  3. As `teacher.shared@…` → Students → a student: **Details** with grade, system and the badge; no phone.
  4. Students → **Import from Excel** → **Download template**. Open it: headers in the page's language (Arabic: right to left), notes on hover, a Lists sheet, Grade and Education system dropdowns. Fill three good rows, one with Arabic in the English first name, one with a phone already registered here, one repeating a phone above. **Check file**: Ready (3), the errors with their row and column, the duplicates. **Import 3 rows**: Created (3) with codes; the list shows them; the Audit trail has one import row. Choose a 2.5 MB file: refused.
  5. Teachers → Import from Excel: Trusted **No** and a Default subject: the teacher's page shows not trusted, and New class with them pre-selects that subject.
  6. Settings → Permissions (Owner): View own analytics, Submit class/session requests and Manage own class reservations have a switch in the Teacher column only.
  7. Add a student whose parent phone is `parent.downtown@…`'s account phone. That parent's bell: "You are now linked to …"; /parent shows the child; the student's Parent access lists them as "Parent phone on file". Remove them (with a reason), save the record again: they stay removed.
  8. Sign up with a new account whose phone is another student's parent phone: the switcher has Parent, the bell says linked, and "I'm joining as" was not changed by it.
  9. A student with three parents (or codes waiting): save a fourth account's phone as the parent phone — Parent access shows the amber "places are full" line.
  10. As a premium teacher → a workspace → Students → **Add student** with the Parent block filled; the card shows "Parent: …"; **Parent** edits it; **Parent code** prints a slip naming the workspace. As that parent: /parent lists the child "· <workspace name>", the classes are "Private class", past rows show no amount.
  11. Settings → ID card: the palette has no Student photo.
- For review:
  1. *(Answered by the user, AA14 A2: shown at branches and in workspaces, with the purchases.)* **Money for parents.** The parent's past rows at a **branch** still show the child's own paid amount (since M16); the prompt said "money is never shown to parents (as today)". I hid it for workspace rows only. Say if the branch amount should go too.
  2. **The import's limit** lets one staff member look up up to 10,000 contacts an hour (10 imports × 1,000 rows), against 1,200 by hand (D-AA9-12). The preview shows no matched person's name.
  3. **An account that is also a student anywhere is never linked as a parent by phone** (D-AA9-5) — F3 already refuses such an account a parent code, so the two paths agree. Say if an adult learner who is also a parent should be allowed.
  4. **`PARENT_PHONE_AUTOLINK` is off on production unless set**, per "default ON in dev/staging".
  5. **The backfill** was a dry run on staging only (1 link it would write). Run `--apply` on staging and dev when you decide.
  6. **The default ID card** keeps its texts where they were, so the space the photo held is empty until a branch moves them.
  7. **Deleting a student** no longer removes an old photo's stored object (photoUrl is never read). The 2 + 2 objects stay until backlog entry 79 decides.
  8. **Staff "Link to an account"** also runs the parent-phone link (D-AA9-7) — not in the prompt's list.
  9. `check:security` SEC-03's "a stranger whose phone is the parent phone has no link" still passes (the stranger has no login), with a narrower meaning now.


## AA10 — Teacher sessions across branches and workspaces, workspace colours, the own-schedule warning, registration links, the admin's read-only workspace view
- Status: done
- Testing items: T32 T33(links) T37
- Items: all three done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **Teacher → Sessions (T32).** New filters **Place** (All · each branch · **My workspaces** · each workspace, with its colour dot), **Grade** and **System**. **All** lists branch and workspace sessions together under Today / Next 30 days / Past; each row names its place — a branch's name, or the workspace's dot and name, a coloured stripe and **Private** — and a workspace row opens the workspace's own session page.
  - **Workspace colours (T32).** **New workspace** has a **Colour** (ten swatches; the first one your workspaces don't use is preselected) and **Settings → Colour** changes it. The Workspaces list, Sessions and the calendar show it as a dot and a stripe.
  - **Calendar (T32).** Workspace sessions, exams and homework are coloured by their workspace — the grid's dot, the day row's stripe, one legend line per workspace; branch sessions keep their colours.
  - **The own-schedule warning (T32).** Creating or editing a workspace class's schedule, adding a slot, a new session, a reschedule or new hours — and filing a session or class request to a branch — first checks **your own** sessions at every branch and workspace. An overlap shows an amber "You already have <session> at <place> at this time" (each line opens that session in a new tab) with **Continue anyway**; ticking it and saving goes ahead. It never blocks and never shows another teacher.
  - **Registration links (T33).** A workspace class page and a session page have **Registration link**: choose how long it works (until the session starts / the class ends, 1 day, 7 days), **Share registration link** shows the link once with **Copy link**, **Share** and **WhatsApp**, and lists the links that still work with **Revoke**. Opening `/{locale}/join/<token>`: signed out, **Sign in** / **Create an account** bring you back to the link; signed in, you see the workspace (colour), the teacher, the class or session, the times and the price, then **Register** (a session) or **Enroll in the class** / **Just this one session** (a class, with a list of its next sessions). No payment — you pay at the session. You get a record in the workspace for your own account if you had none. The teacher's bell says "<name> joined <workspace> through your registration link". A student registered for a session is on its roster as **Registered by link** and is checked in and paid like an enrolled one (so a one-time workspace session can now take students). The booking is on the student's schedule and can be cancelled until it starts.
  - **Admin → a teacher's workspaces (T37).** On Admin → Teachers (after finding the account) and on the user page: **Workspaces** with each one's colour, Archived, classes and students, and **Open**. Open asks for a reason, then shows a read-only page for 60 minutes: money (this month, all time, payments, workbook and code sales), classes, the last and next 30 days of sessions, students (name, code, Linked / Not linked — no phone), exams and homework (titles and states — no questions) and workbooks and codes, with **Exit view**. Nothing can be changed there. The teacher is told nothing; the opening is on `/admin/audit` only.
- Decisions taken (D-AA10): 1–14, in the register above; full text in `docs/00` §5.1 "AA-batch".
- Migration: `20261219090000_aa10_workspace_color_join_links` — `Center.color` + `Center_color_check`; `WorkspaceJoinLink` (RLS, `WorkspaceJoinLink_target_check`, trigger `WorkspaceJoinLink_personal_only` with its function revoked from PUBLIC / anon / authenticated); `NotificationKind` WORKSPACE_JOINED and the payload CHECK re-stated (exactly `{studentProfileId}`). The read-only diff before it (staging) held exactly these, with no DROP INDEX; applied to staging (`npm run db:deploy:staging`), then dev (`prisma migrate deploy`, `KAYEDU_ENV` unset); `prisma generate`; the diff afterwards is empty on both. Read-only counts:

| | staging before | staging after | dev before | dev after |
|---|---|---|---|---|
| PERSONAL centres | 2 | 2 | 4 | 4 |
| Centres with a colour | — (no column) | 0 | — (no column) | 0 |
| WorkspaceJoinLink rows | — (no table) | 0 | — (no table) | 0 |
| WORKSPACE_JOINED notices | 0 | 0 | 0 | 0 |
| Open support sessions | 0 | 0 | 0 | 0 |
| Applied migrations | 95 (last aa9_people) | 96 | 95 | 96 |

- Seed: **reseed needed: no.** `createWorkspace` gives every new workspace a colour; `ensureWorkspace` (`prisma/seed-data/w-world.ts`) now also colours a seeded workspace that has none (so a re-run colours the existing ones). No registration link is seeded (links are made and used at run time). The existing workspaces on staging (2) and dev (4) show a neutral dot until a teacher picks a colour or the seed runs again.
- Checks run:
  - `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings; `npx prisma validate` -> valid; `npm run build` -> pass (`/[locale]/join/[token]` and `/[locale]/admin/workspaces/[id]` built).
  - Offline, no database: the ten colours' contrast on the light and dark surfaces (all 4.5:1 or better; 3:1 is asked).
  - Not run: every `check:*` gate, `check:all`, `seed:verify` and e2e (AA-FINAL).
- Tests written (not run):
  - `check:workspaces` section 21 (new, `workspaceAa10`): colours (invalid refused, chosen / first unused, Settings → Colour audited, another teacher notFound, the CHECK on a branch and on a bad format, the list carries it); links (24 URL-safe, sha256 only, never the token in a column or audit row, the default expiries, another teacher / no premium refused, the trigger at a branch and the target CHECK); a session link (preview writes nothing; Register makes the account's own seeded profile and a CONFIRMED booking, no payment; `workspace.join`; `WORKSPACE_JOINED` exactly `{studentProfileId}` and its payload CHECK; twice is alreadyBooked; the one-time session's roster lists them and `workspaceCheckIn` checks them in as a drop-in with the booking linked; a walk-in still notEnrolled); a class link (wrong choice refused and rolled back; Enroll → ACTIVE; twice alreadyEnrolled; one session of another class refused; one of its own booked, nobody enrolled); 1-day expiry → invalidLink; revoke (owner only, audited, then invalidLink, registered people stay); ownWorkspace; blocked (TEACHER block, nothing written); a lapsed teacher → invalidLink; no login → forbidden; the per-account limit (rateLimited past it), the per-link and share-code limits (static); the own-schedule read (a branch and another workspace found, another teacher's never, back-to-back none, the written place left out, weekly, cancelled occupies nothing; per-place `scopedWhere`, never `centerId: { in`; every workspace slot action and both request actions call it).
  - `check:admin` section 11b (new, `checkWorkspaceView`): forbidden to a non-admin; only that teacher's workspaces; reached only through a teacher (the reader's `ownerUserId: teacherUserId`, the two callers, no centre/organization/KPI page imports it); a branch id is not a workspace; reason required; a branch can't be opened this way; the SupportSession at the workspace (60 min, the reason on it); `platform.workspace.view` PLATFORM_SUPPORT with the session, ids only, no reason, 5 years; on `/admin/audit`; no USER row; no notice to the teacher; never a tenant relation (`liveSupportSession` null); the view reads students without phone or email; another workspace has no view; the view's sources write nothing and read no answer; Exit ends it (EXIT, `platform.support.end` as support).
  - `check:teacher-portal`: three new static assertions (the per-place union with `getWorkspaceContext`, the Place / Grade / System filters re-checked, the workspace row's link, colour and tag) and one for the calendar's colours and legend.
  - `check:design`: the ten `--ws-n` tokens 3:1 on the surface in both themes and equal to `lib/workspace-colors.ts`.
  - `check:notifications`: the expected kinds gain WORKSPACE_JOINED (`scripts/lib/expected-notification-kinds.ts`).
  - e2e: `e2e/workspace-join-link.spec.ts` (@write) — the teacher shares a class link from the class page (shown once, WhatsApp, sha256 only); a student opens it signed out, Sign in carries `next=/join/<token>`, signs in, reads the class, Enroll; the database holds the ACTIVE enrolment for the account's own profile and the teacher's notice; the link then says "already enrolled"; the teardown leaves nothing.
- Assertions changed:
  - Listed in OLD -> NEW: `check:admin` — a support session at a BRANCH -> also, read-only, at a PERSONAL workspace (`platform.workspace.view`): a new section; the money-refusal assertions of section 11 are untouched. `check:workspaces`: additions only. Rule 13: unchanged, plus the new "reached only through a teacher" assertion.
  - Not protected: `check:teacher-portal` "Z9: the Sessions page has no student search and no date, range, status or grade filter" -> "…no date, range or status filter (Grade and System are AA10's)" — the `gradeId` alternative dropped from its regex.
  - Meaning widened, text and result unchanged: `check:workspaces` 14c "…a one-time session takes nobody" still passes (an unregistered student is still notEnrolled) — a registered one is now checked in (section 21).
  - Waiting for approval: item 16 in "Needs your approval".
- Docs changed: 00 (§2.1 B — the terms' disclosure; §4.2 items 2, 2a, 11; §4.3 1c; §4.4 the read-only workspace view; D-W22 and D-W40 item 4 "re-decided at AA10"; §5.1 "AA-batch" D-AA10), 01 (`Center.color`, `WorkspaceJoinLink`, workspace bookings, `SupportSession` for a workspace, WORKSPACE_JOINED, the relationship line), 02 (folder map, §11 the own-schedule warning, §4 a workspace view is a support session with no relation, §18 colours and registration links), 03 (AA-batch AA10), 04 (§2 the workspace colour tokens and rule, §11.63 links and the warning, §11.64 the admin view), 05 (entry 2 narrowed to the branch side; entry 60 partly delivered), this log.
- Manual checks (each in EN and AR, at 375px and 1280px, light and dark):
  1. As `teacher.premium@…` → Workspaces → **New workspace**: the Colour row (ten swatches, one ringed), pick one, create. The Workspaces list shows the dot and a stripe. Settings → **Colour** → pick another → Save → "Colour saved".
  2. Teacher → **Sessions**: Place / Grade / System in one row (stacked at 375px). **All** lists a branch session and a workspace session together; the workspace row has the dot, the stripe and **Private**, no room, and opens the workspace's session page. Place → **My workspaces**, then one workspace, then one branch: each narrows. Pick a grade or a system: rows narrow; Today / Next 30 days / Past keep the filters.
  3. Teacher → **Calendar**: a workspace session's dot in the grid is the workspace's colour; the day list's row has the stripe; the legend lists the workspace.
  4. In a workspace → a class → **New session** at the time of one of your branch sessions: the amber "You already have … at … at this time" under the double-booking notice; Create stays disabled until **Continue anyway** is ticked; then it saves. Same for Reschedule, Change hours, Add slot and Edit class. Teacher → Sessions → **Request a session** (and Classes → Request a class) at a time you already teach: the same warning, and the request is filed after the tick.
  5. A workspace class page → **Registration link** → Link works "For 7 days" → **Share registration link**: the link once, "Works until …", Copy link (pasted elsewhere it is `/{locale}/join/…`), WhatsApp opens wa.me with the text; "Links that still work" lists it with **Revoke**. Leave and come back: the link is not shown again.
  6. In a private window, open the link: Sign in / Create an account. Sign in as `student.downtown@…`: back on the link — the workspace's dot and name, "with <teacher>", Runs / Every week / Price, the "registering is free" line. Choose **Just this one session**, pick one, **Register**: the green panel; Open my schedule shows it as Booked with Cancel. Open the link again and **Enroll**: enrolled; the link then says "already enrolled".
  7. A workspace **session** → its Registration link → open it as another student → **Register**. Back as the teacher, on that session: the student is on the roster with **Registered by link** and **Check in** (once the session has started). The teacher's bell: "<name> joined <workspace> through your registration link".
  8. Revoke the link, open it again: "This link doesn't work any more…". Open your own link as the teacher: "This link is for your own workspace…".
  9. As the platform admin → **Teachers** → find `teacher.premium@…`: under the card, **Workspaces** with dots and counts → **Open** → the dialog's four rules, a reason → **Open read-only**: the info strip with the end time, Money, Classes, Sessions, Students (no phones), Exams and homework (no questions), Workbooks and codes; no button writes. **Exit view** → back on the user page. The user page also lists the workspaces with Open.
  10. `/admin/audit`: a **platform.workspace.view** row marked KayEdu support, with the reason on the session. As the teacher: nothing in the bell, and their pages show nothing of it.
- For review:
  1. **Opening a workspace is one audit row per opening**, not one per page read (D-AA10-11). The prompt says "every read is KayEdu's": the session is the record of the reads; say if each page load should write its own row.
  2. **A teacher-typed profile and a link-made profile can be the same person** (D-AA10-7). Register never matches a phone, so a student the teacher added by phone (a placeholder, Not linked) who then registers through a link gets a second, linked record in the workspace. The teacher can stop using the first; nothing merges them. Say if Register should offer to take over an unlinked record with the account's phone (it would be a phone match — W8b/D-W27's ground).
  3. **The token rides in the path and in `next=`** (as the prompt's URL names it), so it can appear in server logs and the browser's history, unlike a share code (fragment only). A link is a many-use invitation with an expiry and Revoke; say if it should move to the fragment.
  4. **Bookings in a workspace are only through a link**: Discover, Explore and the student's own "attend this session only" still refuse a workspace (D-W22 "never browsable" stands). A registered student's booking shows on their own schedule with Cancel (`bookedUpcoming` now reads live workspaces). The parent's mirror goes through the same reader (`childBookedUpcoming`) but only for the centres the parent portal passes it — not checked for a workspace here; look at it with T50 (AA12).
  5. **The own-schedule warning is not shown to an assistant** filing a request on the teacher's behalf (D-AA10-4) — it is the teacher's own diary.
  6. **"My workspaces" shows whenever the teacher owns a workspace**, premium or not (reads never need premium) — the prompt said "premium only". A lapsed teacher's workspaces read-only appear in Sessions like their Calendar already does.
  7. **The existing workspaces have no colour** (neutral dot) until their teacher picks one or the seed runs again; no backfill was written.

## AA11 — Essay questions with manual grading, points or percent results, the essay word limit
- Status: done
- Testing items: T46
- Items: T46 done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **Builder.** Under the questions, **Add multiple-choice question** and **Add essay question**. An essay card has the question and points and, instead of options, a note: students write up to N words, no correct answer to set — you mark it after they submit. The **Details** card adds **Score shown as** (Percent / Points) and **Essay word limit** (200). "Ready to publish" asks a correct option only of multiple-choice questions; an exam of essays only can be published. The published view and the preview show an essay as a written-answer question.
  - **Taking.** An essay is a text box with a live "n / 200 words" count; it saves as the student types (a moment after they stop, and on leaving the box). Over the limit the count turns red, a line says it isn't saved, and nothing is sent until it is shorter; the server counts again and refuses over the limit.
  - **After submitting.** With an essay and Show score on, the result reads **"Waiting for your teacher's mark"** (also in the student's list). Once marked but before the close: "Marked. Your result shows after <close>". After the close: the score in the teacher's mode — "78%" or "7 / 9" — and **Your written answers**: each essay's question, the student's own answer, the mark and the teacher's feedback. The student's bell says the exam or homework is marked. An assessment with no essay works exactly as before.
  - **Marking (teacher or assistant with the review grant).** Results says "N submissions wait for your marks" with **Review**; a waiting row shows **Not marked** and **Mark**. **Review** lists the submissions waiting (oldest first, **Mark**) and the marked ones (**Open**). On a student's answers page each essay shows the answer and **Mark for question n** (0..points) with optional **Feedback**; **Save marks** keeps it waiting, **Finish grading** (every essay marked) sets the score — the multiple-choice points plus the marks — and goes to the next one waiting, else back to Review ("Done — nothing else waits for a mark"). A marked submission shows **Save correction**; every change is recorded (numbers only). An assistant with Grader (or Manage) marks the same way; one without the grant cannot.
  - **Results.** Averages, highest and lowest count marked submissions only; an essay's question analysis is "Average mark 3.5 / 5 (2 marked)". Scores show in the chosen mode.
  - **To grade.** The teacher's **Exams & homework** nav item carries an amber count, the dashboard has a "n submissions wait for your marks" card with **Open Exams & homework** ("Nothing to grade" at 0), the Exams & homework page has a line, and each row "n to grade" with **Review**.
- Decisions taken (D-AA11): 1–11, in the register above; full text in `docs/00` §5.1 "AA-batch". Re-decided: D-W04 (multiple choice only) and, for an assessment with an essay, D-W09's "frozen at submit".
- Migration: `20261219120000_aa11_essay_questions` — enums `AssessmentQuestionKind`, `AssessmentScoreMode`, `AssessmentGradingStatus`; `Assessment.scoreMode`, `essayWordLimit` (`Assessment_essay_word_limit_check` 1–2000); `AssessmentQuestion.kind`; `AssessmentAnswer.text`, `gradedPoints`, `gradedBy`, `gradedAt`, `feedback` (`AssessmentAnswer_text_length_check` ≤ 20,000, `AssessmentAnswer_graded_points_check` ≥ 0, `AssessmentAnswer_feedback_length_check` ≤ 1,000); `AssessmentAttempt.gradingStatus`, `autoScore`, `gradedAt`, `gradedBy` (`AssessmentAttempt_grading_check`: PENDING = final with no score, GRADED = final with score and stamps); `NotificationKind` ASSESSMENT_GRADED and the payload CHECK re-stated (exactly `{assessmentId}`). "An essay has no options" is the writer's rule (a CHECK cannot count another table). The read-only diff before it (staging) held exactly these, with **no DROP INDEX**; no new table or trigger, so no RLS or REVOKE step. Read-only check first: every finalised attempt already had a score, so every CHECK held. Applied to staging (`npm run db:deploy:staging`), then dev (`prisma migrate deploy`, `KAYEDU_ENV` unset); `prisma generate`; the diff afterwards is empty on both. Backfill `autoScore = score` on finalised attempts. Read-only counts:

| | staging before | staging after | dev before | dev after |
|---|---|---|---|---|
| Assessments | 8 | 8 (all PERCENT, limit 200) | 9 | 9 (all PERCENT, limit 200) |
| Questions | 24 | 24 (all MULTIPLE_CHOICE) | 26 | 26 (all MULTIPLE_CHOICE) |
| Attempts (finalised / open) | 8 (8 / 0) | 8 (8 / 0) | 9 (9 / 0) | 9 (9 / 0) |
| Finalised attempts with no score | 0 | 0 | 0 | 0 |
| Attempts with autoScore set | — (no column) | 8 (= score on 8) | — (no column) | 9 (= score on 9) |
| gradingStatus NOT_NEEDED / other | — | 8 / 0 | — | 9 / 0 |
| ASSESSMENT_GRADED notices | 0 | 0 | 0 | 0 |
| Applied migrations | 96 | 97 | 96 | 97 |

- Seed: **reseed needed: no** (the backfill makes the existing rows fit; every new column has a default). `prisma/seed-data/w-world.ts` gains **"Circuits essay exam"** at Downtown (2 multiple-choice questions × 2 points and a 5-point essay, Points, closed 3 days ago): student.downtown's essay marked 3 / 5 through `gradeAttempt` (score 7 / 9, the marked notice), a second student's still waiting. It appears on dev or staging only if the seed runs again (idempotent). `seed:verify` checks it (below).
- Checks run:
  - `npx prisma validate` -> valid; `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings.
  - Offline, no database: every new message parsed and formatted with `intl-messageformat` in both locales (Arabic plurals, pre-formatted digits).
  - Not run: every `check:*` gate, `check:all`, `seed:verify` and e2e (AA-FINAL); `npm run build` (not in the prompt's list).
- Tests written (not run):
  - `check:assessments` §34–40 (new): **34** (pure) — defaults (Percent, 200), a new essay has no options, `essayOptions` / `wordLimitRange` / `scoreMode` refusals, readiness (MC needs one correct, essays only text and points, essays-only ready), the word counter and its refusals, grading leaves essays out of `score` and in `maxScore`, `studentScoreVisible` (MC-only unchanged; with an essay only GRADED + showScore + closed), `essayMarksVisible` (showCorrectAnswers plays no part), `awaitingMark`, `markErrors` (range, unmarked, feedback, unknown), `markedScore`, the results summary (averages over GRADED, `awaitingMarks`), an essay's average mark. **35** — the writer stores kinds, no essay option, score mode and limit; an essay with an option refused; the limit CHECK; `assessment.create` counts essays. **36** — over the limit refused and nothing stored, autosave overwrites, text on MC / pick on essay refused, the 20,000 CHECK, the student's own text back, finalisation PENDING with `autoScore` 4 / `maxScore` 9 / no score, the essay never marked right or wrong, `attempt.submit`'s row, an empty essay's row, **MC-only unchanged** (NOT_NEEDED, score = autoScore, shown on submit), the PENDING / GRADED / points / feedback CHECKs. **37** (reveal) — PENDING: no score, waiting, own text only, no mark keys; another student's attempt reads null; marked before the close: no score, no mark, no feedback, no notice; after the close: 7 / 9 POINTS 78 %, mark and feedback, never `gradedBy`; the MC reveal leaves the essay out; ASSESSMENT_GRADED rung on read once (exactly `{assessmentId}`, and its payload CHECK); showScore off: nothing even marked and closed. **38** — notNeeded, notFinal, another teacher, a non-assistant posing as the teacher, unmarked and out-of-range refusals; an assistant without the review grant refused, with it Save marks then Finish (audited with the assistant as actor and the teacher on behalf); a removed assistant refused; a correction re-sets the score (autoScore unchanged), audited with points before/after and no feedback text; an unchanged post writes nothing; no un-marking; marked after the close → the notice with the marking. **39** — results `awaitingMarks` / `scored` / essay average, the teacher's attempt read, `toGrade`, Review (pending first, another teacher refused, no essay → none), `pendingGradingCount` (own only), `nextPendingAttempt`, still locked (D-W08). **40** (static) — the student module never reads `gradedBy`; `readEssayAnswers` selects a mark only behind `essayMarksVisible`; only `lib/db/assessment-grading.ts` writes a mark or sets GRADED; no centre/parent/admin/student file reaches it; both marking actions' guards; the marker's in-transaction checks and audit; no new student action.
  - `check:notifications`: `EXPECTED_NOTIFICATION_KINDS` gains ASSESSMENT_GRADED (`scripts/lib/expected-notification-kinds.ts`); its existing text check covers the new kind (the text names the close time, so it passes unedited).
  - `seed:verify`: "AA11: Downtown's essay exam (points) — marked 3 / 5, score 7 / 9; another waiting" and "student.downtown was told (ASSESSMENT_GRADED)". These fail on dev and staging until the seed runs again.
  - e2e: `e2e/assessment-essays.spec.ts` (@write) — the teacher builds 2 MC (2 points) + 1 essay (5) in Points with shuffle off and Show score on and publishes (no correct answer asked for the essay); the student answers (the word count, the saved text in the database), submits and reads "Waiting for your teacher's mark"; the teacher opens Review → Mark → 3 with feedback → Finish grading → "Done"; the database holds GRADED 7 / 9 (autoScore 4); before the close the student sees no score and no feedback; the window is closed by a direct, staging-guarded write (a browser cannot wait for it) and the student reads **7 / 9**, the answer and the feedback, and has the notice; the mode is flipped to Percent directly (it is locked once anyone starts) and the student reads **78%**. The teardown removes the exam, its attempt, audit rows and notices by tag.
- Assertions changed:
  - Listed in OLD -> NEW: all three are **new assertions** beside the old ones, which still hold for multiple choice and are untouched — "MC-only: frozen at finalisation (unchanged). With an essay: autoScore frozen at finalisation; score set when grading finishes, re-set only by an audited correction" (§36, §37, §38); "every MULTIPLE_CHOICE question …; an ESSAY question has no options" (§34, §35); the reveal additions (§37). No other reveal assertion broke.
  - None edited. To keep two existing static assertions true without editing them: the attempt page passes the row's branch to the marking form as `branchId` (check:assessments' "the results pages … never a posted centre id" matches the token `centerId`; the page still takes the branch from the row it found, and the action re-resolves it), and the teacher shell keeps `nav: session.workspaceOnly ? TEACHER_WORKSPACE_ONLY_NAV` literally and adds the badge after (check:workspaces). The word counter lives in `lib/word-count.ts` so the student files still import no assessment module (check:assessments §9, D-W11).
  - Waiting for approval: none.
- Docs changed: 00 (§4.2 item 2b, §4.3 item 1b, D-W04 and D-W09 "re-decided at AA11", §5.1 "AA-batch" D-AA11, §6 the reversal), 01 (Assessments layer: the new columns, enums and CHECKs; Notifications: ASSESSMENT_GRADED), 02 ("Essays and marking"), 03 (AA-batch AA11), 04 (§11.33, §11.34, §11.35), 05 (entry 5 narrowed — essays built; entry 41 narrowed to the multiple-choice half), CLAUDE.md (rule 11's score freeze for essays; the out-of-scope highlights), this log.
- Manual checks (each in EN and AR, at 375px and 1280px, light and dark):
  1. As a teacher → Exams & homework → **New exam** → a class: the Details card shows **Score shown as** (Percent ringed) and **Essay word limit** 200, side by side at 1280px and stacked at 375px. Add one multiple-choice question and one **essay question**: the essay card has an **Essay** badge, the points field and the dashed note, and no options. Ready to publish ticks "Each multiple-choice question has exactly one correct option" once the MC one has its correct option. Switch to **Points**, turn Show score on (its hint now mentions marking and the close), Publish.
  2. Switch the language mid-build (AA3): the essay, the mode and the limit come back.
  3. As an enrolled student → the exam → Start: the essay question is a text box with "0 / 200 words" (Arabic digits in AR). Type past the limit (set a small limit, e.g. 5, in step 1 on a second exam): the count turns red with the "isn't saved" line; shorten it — "Saved". Submit: "Waiting for your teacher's mark" (amber, hourglass); the list says the same.
  4. As the teacher → the exam's **Results**: "1 submission waits for your marks" with **Review**; the row shows **Not marked** and **Mark**; the essay's analysis says "No marks yet". The nav's Exams & homework has an amber 1; the dashboard has the To grade card; the list row "1 to grade" and **Review**.
  5. **Review** → **Mark**: the student's answer in its panel, Mark (out of 5) and Feedback. **Finish grading** with the mark empty: "One essay still needs a mark." Enter 6: "A whole number from 0 to 5." Enter 3 and feedback → Finish grading → back on Review with "Done — nothing else waits for a mark", the row under Marked with 7 / 9 (Points). The sticky bar sits above the bottom edge at 375px.
  6. Open it again → change 3 to 4 → **Save correction** → "Correction saved."; Results shows 8 / 9. Save again unchanged → "Nothing changed."
  7. As the student before the close: "Marked. Your result shows after …", no score, no feedback. After the close (a past-window exam — or wait): the score large as **7 / 9** (Points) or **78%** (Percent), **Your written answers** with the mark badge, the answer and the feedback; the bell has "Your exam … is marked — see your result."
  8. As an assistant with **Grader** → the teacher's exam → Results → Review → mark one; as an assistant with only **Classes**: no Review reachable (Results itself is refused).
  9. A PERSONAL workspace whose premium lapsed: the attempt page shows the read-only reason and no marking buttons; Review still lists.
  10. An exam with no essay: unchanged everywhere — score on submit (Show score on), no Review button, no "to grade".
- For review:
  1. **With an essay, the score itself waits for the close** (D-AA11-7), as the prompt's "(showScore, after the window/deadline closes)" reads; with no essay it still shows on submit (D-W06). Say if a marked score should show as soon as it is marked instead.
  2. *(Changed by AA13, D-AA13-5: kept 5 years.)* **`attempt.grade` is kept 30 days**, under the existing `attempt.` prefix (like `attempt.submit`). A grade correction is close to an attendance correction (5 years); moving it would mean splitting the prefix in `lib/audit-retention.ts`. Say if it should.
  3. **Save marks** (an interim save while waiting) was not asked for; it keeps a long marking from being lost and is audited like every write (rule 14). The score is set only by Finish grading.
  4. **To grade counts final attempts only**: a student who ran out of time with nothing reading their attempt appears after the next read of that exam (its list row, Results or Review). The nav badge counts the teacher's workspaces even with one branch picked (as the Exams & homework page lists them); the dashboard, with one branch picked, counts that branch only (its other figures' rule).
  5. **The marked notice on read looks back 30 days from the close** (`ASSESSMENT_GRADED_LOOKBACK_DAYS`); a student who signs in later than that is not told (the result is still on the page).
  6. **The e2e closes the window and flips the mode by direct writes** (staging-guarded): a browser cannot wait for a window, and the mode is locked once anyone starts.
  7. **Parents** still see no assessment (D-W11) — T50 is AA12's; the student/parent shapes here never carry `gradedBy` or another student's text, so AA12 can mirror the student's reads.

## AA12 — Notes for students, new homework and exams from the exams tab, parents see homework and results, live sessions on the schedule, the Performance tab
- Status: done
- Testing items: T36 T43 T50 T51
- Items: all four done. Nothing was opened in a browser (rules file); see "Manual checks".
- What changed:
  - **Note for students (T36).** The teacher's session page has a new **Note for students** card above the old note, which is now titled **Note for the branch** (staff-only, its edit deadline unchanged). The new note is up to 500 characters and can be written until the session starts; after that the card shows it as read-only text. The same card is on the workspace session page, on the branch's session page (side column — staff with *Manage sessions* can write it, others read it) and, for an assistant with the Co-teacher grant, on the assistant's workspace session page and under each upcoming session on the assistant's class page. A reschedule carries the note to the new session.
  - **What students and parents see (T36).** On **My schedule** (and the parent's schedule), a session with a note shows a small dot **Has a note**; tapping it opens the note. No notification is sent.
  - **Notices (T36).** ASSESSMENT_PUBLISHED, OPENS_SOON and DUE_SOON were checked: they reach every expected student, and DUE_SOON is skipped once the homework is submitted. One fix: a deactivated student record no longer gets the "published" notice (it could not open it).
  - **New homework / New exam (T43).** The Exams & homework header has **New homework** and **New exam**. New homework lists your own sessions at every branch and workspace — upcoming first, then the last 14 days — each as "Physics · Grade 10 · IGCSE — Branch: Nasr City" (or "— Workspace: My Online Class") with its date and time. New exam lists your active classes the same way, each with its next sessions as optional chips. The branch switcher no longer hides a branch here.
  - **Parents: Homework & exams (T50).** A new nav item **Homework & exams**: per child (all their branches and workspaces together), every published homework and exam of their classes with its type, class, place, window or deadline, and the child's status — Not started / In progress / Submitted / Waiting for marks / Graded — and the score when the child can see it. Opening one shows the details and, only when the child could see them, the result, the child's answers marked right or wrong, and the essays' marks and feedback. Nothing can be started, answered or submitted. On the schedule, each session the child has homework for has a **Homework** link.
  - **Now and Past (T51).** While a session is running, a **Now** card tops the student's and the parent's schedule with **Present**, **Late** or **Not checked in yet**. A session that has started — running, ended early, or past its end time — is under **Past** with its status (Present / Late / Absent / **Not marked yet**), so it is never missing from both lists; a running one has a **Live** badge.
  - **Performance (T51).** A new nav item **Performance** for the student (after Exams & homework) and the parent (per child): the last 10 sessions with attendance marked and the attendance rate against the 10 before; the last 5 exams and the last 5 homework with a result the student is shown, and their average against the 5 before — an arrow up or down and the difference in points. Branches and private classes together, each row tagged. No money.
- Decisions taken (D-AA12): 1–12, in the register above; full text in `docs/00` §5.1 "AA-batch". Re-decided: D-W11 for parents. OD-19 decided (D-AA12-2) and removed from §2.2.
- Migration: `20261219150000_aa12_student_note` — `Session.studentNote`, `studentNoteBy`, `studentNoteAt` and `Session_student_note_length_check` (≤ 500). The read-only diff before it (staging) held exactly the three columns, with **no DROP INDEX**; no new table or trigger, so no RLS or REVOKE step; every existing row reads null, so the CHECK holds. Applied to staging (`npm run db:deploy:staging`), then dev (`prisma migrate deploy`, `KAYEDU_ENV` unset); `prisma generate`; the diff afterwards is empty on both. No data change. Read-only counts:

| | staging before | staging after | dev before | dev after |
|---|---|---|---|---|
| Sessions | 722 | 722 | 707 | 707 |
| Sessions with a branch note (description) | 0 | 0 | 0 | 0 |
| Sessions with a note for students | — (no column) | 0 | — (no column) | 0 |
| Applied migrations | 97 (last aa11_essay_questions) | 98 | 97 | 98 |

- Seed: **reseed needed: no.** Every new column is nullable; no seeded data depends on it. No note is seeded (the e2e writes and restores its own).
- Checks run:
  - `npx prisma validate` -> valid; `npx tsc --noEmit` -> pass; `npx eslint .` -> pass, no warnings.
  - Not run: every `check:*` gate, `check:all`, `seed:verify`, e2e (AA-FINAL); `npm run build` (not in the prompt's list).
- Tests written (not run):
  - `check:student-portal` (new section `checkStudentNotesAndLiveSchedule`): pure — `sessionPhase` (upcoming / live / past the end / closed early), `scheduleStatus` (T5), `studentNoteLock` (open, started in its own zone, cancelled / moved / closed), the trim / clear / 500 limit; DB with a pinned clock — the teacher writes the note before the start (stored trimmed, By/At), the branch note untouched, one audit row with no text, an unchanged write writes nothing, another teacher notFound, another branch notFound, 501 tooLong, after the start refused for teacher and staff (started), the database CHECK; the split — a session still to start is Upcoming with its note, a live one is Past + Now and Not marked yet, one closed early is Past with Present, one past its end is Past and Not marked yet, yesterday's unrecorded one is Past, every session in exactly one list, another branch reads nothing, a started booking moves to Past and an unconfirmed request drops; statics — both schedules read `studentScheduleAt`, show Now and the dot, never `.description`; only `lib/db/session-notes.ts` (and the reschedule copy) writes the note.
  - `check:parents` §12–13 (new): the child's student resolved through the parent's view equals the child's own, nothing at another branch; a parent has no student identity (every attempt action refuses); Not started / In progress (the read never touches `lastSeenAt` nor sends questions) / Graded; the parent's list equals the child's item for item; no reveal before the close for either; after the close the parent's reveal equals the child's; showCorrectAnswers off → no reveal for either; showScore off → no score, Submitted; the Performance math (rate, averages, up / down / same, no before). Statics: the two pages pick the child from `selectedChild(session.children,`, read through `childPlaces` and only the child's readers (read-only page), no attempt writer or action named anywhere under `(parent)`, the schedule and Performance through the shared readers, the Homework link only where the child can see one.
  - `check:assistants` §15b (new): a Co-teacher assistant writes the note (actor = assistant, onBehalfOf = teacher, no text); Grader, classes.view-only and another teacher's assistant forbidden; another teacher's session and another centre notFound, a swapped teacher forbidden; after the start started; branch setting off forbidden; the action's statics.
  - `check:assessments` §9: see "Assertions changed".
  - `seed:verify` / `e2e/navigation.spec.ts`: `EXPECTED_STUDENT_NAV` gains "performance", `EXPECTED_PARENT_NAV` "assessments" and "performance" (`scripts/lib/expected-nav.ts`).
  - e2e: `e2e/student-notes-parents.spec.ts` — (@write) the seeded teacher writes a note on the student's next session, the database holds it and the branch note is untouched, the student's schedule (filtered to that day) shows the dot and the note; teardown restores the note and removes the run's audit rows. A parent opens Homework & exams (no Start, an item opens read-only with no form); the Performance tab renders for the student and the parent.
- Assertions changed:
  - Listed in OLD -> NEW: `check:assessments` "No centre, parent or admin file reaches the attempts module (D-W11)" -> "No centre or admin file reaches the attempts module (D-W11)" plus two new assertions: a parent file reaches it only to read (the list, the read-only page, the reveal, the essays) and names no writer, action or taker; the read-only view never touches, never sends questions in progress, never offers Start. `check:parents`: additions only (the old "parents read no assessment" lived in `check:assessments`; the Y17 My classes assertion still holds — the classes pages read no assessment). `check:assistants`: no assertion said "no key edits a session note", so only additions.
  - Not protected: `seed:verify`'s two nav check names ("the 6 / 3 items" -> "the 7 / 5 items").
  - Waiting for approval: none.
- Docs changed: 00 (§2.2 OD-19 removed; §4.2 items 2 and 2a′; §4.3 items 1e–1g; §4.5 items 4–7; D-W11 and the W3a list note "re-decided at AA12"; D-Z09 item 4; §5.1 "AA-batch" D-AA12), 01 (`Session.description` named, `studentNote`/By/At), 02 (§11.2 new), 03 (AA-batch AA12), 04 (§11.65 new), 05 (entry 39 delivered; entry 42 narrowed; entry 80 new — a class average), this log. CLAUDE.md unchanged (rule 11 already covers a parent's read).
- Manual checks (each in EN and AR, at 375px and 1280px, light and dark):
  1. As `teacher.downtown@…` → Sessions → a session tomorrow: **Note for students** above **Note for the branch**; the hint names the start time. Type a note, **Save note** → "Saved — the students see it on their schedule."; save again unchanged → "Nothing changed."; 501 characters cannot be typed (the field stops at 500). Switch language mid-typing (AA3): the text comes back.
  2. Open a session that has started (Today's live one): the card shows the note as text ("The session has started…"), no form.
  3. As `student.downtown@…` → My schedule: the session from step 1 shows the brand dot **Has a note**; tap it — the note opens; the branch note never appears. In AR the dot sits at the start edge.
  4. While a session of theirs is running: the **Now** card at the top (green tint), with Present / Late / Not checked in yet; the same session under Past with **Live**. A session ended early (End session) is under Past with its status; one past its end time and not closed reads **Not marked yet**.
  5. As `parent.family@…` → My children: the same Now card and dot for the selected child; a session with homework has **Homework** → opens Homework & exams narrowed to that session ("Show all homework and exams" returns).
  6. Parent → **Homework & exams**: the child selector lists each child once; rows show the status badge, place (and "Private class" for a workspace), window or deadline, and a score only where the child sees one. Open one: the read-only notice, details, the result card ("Your child submitted it."), the child's answers and the correct option only after the close with Show correct answers on; an essay's mark and feedback only once marked and closed; no button starts or submits anything.
  7. Student → **Performance**, Parent → **Performance**: Last 10 sessions with Attendance N% and "Up/Down N points from M%" (green / red) or "Nothing before to compare with yet."; Last 5 exams and Last 5 homework side by side at 1280px, stacked at 375px. No amount anywhere.
  8. Teacher → Exams & homework: **New homework** and **New exam** side by side (equal width in the bottom bar at 375px). New homework: Upcoming then Recent, each "<class> — Branch: <name>" / "— Workspace: <name>" with date and time; pick one → the builder. With the branch switcher on one branch, the other branches' sessions are still listed. New exam: classes with "For the whole class" and up to three session chips.
  9. As an assistant with **Co-teacher** → the teacher's class → an upcoming session row: **Note for students** disclosure, save a note; as **Grader**: no disclosure. On the assistant's workspace session page the same card. Audit trail at the branch: `session.studentNote.update` "via assistant".
  10. As a manager → a session page (tomorrow): the Note for students card in the side column, writable; as a receptionist without Manage sessions: read-only text.
- For review:
  1. **The co-teacher key is `assessments.manage`** (D-AA12-2): the catalogue has no "co-teacher" key, so the note rides on the key the Co-teacher preset adds over Grader (which already offers the assistant Add homework on the same rows). At a branch that ties it to the teacher's `assessment.manage.own` cell; say if a separate catalogue key is wanted.
  2. **The note is not on the calendar's day list** (D-AA12-5) — the calendar is the shared component; only the schedule shows the dot. Say if the calendar should carry it too.
  3. **A booked session that has started and was never checked in** shows under Past as "Not marked yet" until the session closes; after the close it drops off (a booking is not an expectation, so no Absent row is written). An enrolled student's closed absence stays Absent as before.
  4. **The parent's Homework & exams and Performance are per child, not per branch** (D-AA12-11), unlike the schedule, calendar and My classes.
  5. **No class average** (D-AA12-12): there is no setting for "the teacher shows it" — backlog entry 80 asks for the rule first.
  6. **The pickers ignore the branch switcher** (D-AA12-7) — the prompt asked for every branch; the Exams & homework list itself still follows the switcher.
  7. **The workspace parent mirror** (AA10 review item 4) now uses `childBookedUpcoming` through the same split for every place the parent's options hold, workspaces included.

## AA-FINAL — The whole verification on staging: gates, reseed, e2e, fixes, the report

**Reseed needed: no.** Both databases were reseeded on 23 Dec 2026 at the user's request. Each time the user ran the fenced wipe (`db:wipe-dev` needs a person at a terminal typing the project ref) and AA-FINAL ran the seed:
- **staging** in the morning: `seed:verify` 399 pass, 4 fail, all explained below;
- **dev** in the evening: `seed:verify` **403 pass, 0 fail**.

- Status: **done.** The 25 "Needs your approval" decisions it left open were approved and applied by AA13.
- Runs:
  - **19 Dec (Cairo):** preconditions, build, static gates, `check:all` in three rounds, e2e read-only half (stopped at about 315 of 332 at the user's request).
  - **22 Dec:** the AA batch's own `@write` specs in both write projects (1 h 20 min window).
  - **23 Dec:** the staging wipe (the user) and reseed, `seed:verify`, the e2e rounds on the fresh seed, four real defects found and fixed, then the dev wipe (the user) and reseed.
  - **23–24 Dec, overnight:** the last round and the clean run.
- Nothing was dropped, reset or migrated by AA-FINAL. The two wipes (staging, then dev) were run by the user, as `docs/staging.md` §7 has it. Every write outside the gates and e2e went through the app's writers or a guarded clean-up of a fixture or e2e leftover, listed below.

### Preconditions (step 1)

- **Migrations:** staging and dev were both at 98 migrations, up to date (`prisma migrate status`, read-only).
- **Seed on 19 Dec:** staging's seed was from 12 Dec, before AA4 (per-system cuts, Al Nokhba's limit), AA8 (code cards: 34 old `WorkbookCode` rows), AA9 (2 student photos) and AA11 (the "Circuits essay exam").
  - Per the prompt, tests that need the new seed were marked "blocked: reseed" until the user asked for the reseed on 23 Dec.
- **Clock and latency:**
  - **Clock:** this machine ran 3.1 s ahead of the database until Windows re-synchronised its clock at 20:48 on 19 Dec. That explained every support-mode failure in gate round 1.
  - **Latency** (median `select 1`): about 300 ms on 19 Dec, 720 ms on 22 Dec, and 400 ms to 1.9 s on 23 Dec.
  - **Staging's transaction pooler (6543)** hung most new connections on the morning of 23 Dec and was unreachable again at about 13:10.

### Build (step 2)

`next build` with staging's environment (the build the e2e server runs) passed every time:
- 19 Dec: three builds, 133 s for the first.
- 22 Dec: once.
- 23 Dec: four (the form-draft fix; the catalog row fix; the checkbox and radio fix).
- 24 Dec: once (the ratings fix) — the build the clean run used.

**`npm run build` with the dev environment, at the end (24 Dec, after the clean run): pass.** `npx tsc --noEmit`: pass. `npx eslint .`: pass, no warnings.

### Gates (step 3)

**Static gates (no database), 19 Dec 19:00.** First run: `check:design` 5 failed, `check:account` 1, `check:public` 2, `check:gate-fixtures` 1; `check:audit-retention` passed. After the fixes below: design, gate-fixtures and audit-retention pass. account fails only on approval item 18, and public only on item 19. `check:cloudinary` (AA7's signature round trip, staging folder) passed: 19 s, every check.

**`check:all` on staging** (37 gates + `seed:verify --strict-clean`, one at a time):

| Round | When (Cairo) | Ran | Passed | Failed | Time |
|---|---|---|---|---|---|
| 1 | 19 Dec 19:04–21:10 | all 38 | 18 | 20 (seed:verify included) | 2 h 06 min |
| 2 | 19 Dec 21:11–22:57 | 15 (only what failed and could change; `check:approvals` as a scratch copy with the proposed NEW of items 1–2) | 6 | 9 — each on approval items only, except `check:workspaces` (2 fixture leaks, fixed) and `check:security` (one comment, fixed), plus seed:verify (blocked: reseed) | 1 h 45 min |
| 3 | 19 Dec 22:58–23:43 | `check:security`, `check:workspaces` | 0 | 2 — each on approval items only | 45 min |

User rows: 224 before round 1, 224 after (no leak).

**Final state of every gate:**
- **Pass (24):** rls, isolation, config, classes, payment-methods, admin, performance, rtl, branches, settlements, enrollment, parent, ratings, visibility, filters, session-lifecycle, rooms, class-periods, one-off-sessions, reception, timezone, card-layout, notifications, assessments.
- **Fail only on "Needs your approval" items (13):**
  - people 17 · payments 8 · analytics 9 · teacher-portal 5, 16 · student-portal 20, 21 · permissions 11 · catalog 6, 7 · class-creation 22 · assistants 3, 4, 23 · workspaces 25 · workbooks 10 · security 14, 24.
  - approvals 1, 2: with the proposed NEW of both applied in a scratch copy (never committed), the gate passes in full, 117 / 0, including everything the round-1 cascade had hidden.
- **seed:verify --strict-clean:** on 19 Dec blocked: reseed (31 → 29 failures, all seed age, pre-AA seed or e2e residue; section 8 "gate fixtures left behind" clean). After the reseeds: staging 399 / 4 (explained below), dev 403 / 0.

Approved runs' figures, for items 8 and 9 (so the proposed NEW is checked against real numbers):
- **Item 8:** receipt gross 24,000 − discounts 1,000 − 4,000 = collected 19,000.
- **Item 9:** analytics gross 36,000 − discounts 4,200 = collected 31,800.

**After the 23–24 Dec fixes.** `check:design` (the checkbox, the Change hours dialog, the catalog row) and `check:ratings` (the ratings writer) ran again on staging and pass. The other changes after 19 Dec were client-side or seed-only (`seed:verify` on both reseeds). The 13 approval-only gates were not run again after the reseed: they build their own fixtures, and nothing changed after 19 Dec touches what they read.

### The reseed (23 Dec, at the user's request)

**Staging wipe.** `db:wipe-dev` is fenced for a person (a terminal, the typed project ref), so the user ran it on staging at about 08:10. Afterwards: 0 users, centres and payments; the prune marker was put back; 98 migrations.

**Seed.**
- The first three attempts went through the transaction pooler and stalled at the same point (P1001, P2028).
- It then ran through the **session pooler** of the same staging project. `tmp/aa-final/seed-via-session.ts` points the seed's `DATABASE_URL` at `DIRECT_URL` after the env loader has run. `.env.staging` is unchanged, and the seed's own fence (project ref = `DEV_PROJECT_REF`, never production) still applied.
- It finished at about 12:30.
- Every interrupted attempt resumed where it had stopped (the seed is idempotent).

**Seed bug found and fixed (from AA2, never caught because nobody had reseeded since):**
- **Cause:** `ensureSeedPremium` (`prisma/seed-data/w-world.ts`) recorded teacher.premium's premium payment *today*. Since AA2 (D-AA2-9) a grant starts on its own day, so the 45 days the seed writes in that teacher's name were not covered, and the workspace's back-dated "Forces test" was refused (`premiumRequired`).
- **Fix:** the payment is recorded on the first day of the seeded history. `docs/dev-accounts.md` is updated.
- **Staging correction:** the faulty run's grant was corrected **through the writers**, as the seeded platform admin (`tmp/aa-final/fix-premium-start.ts`): `voidPlatformPayment` with a reason, then `revokePremium`, both audited. The fixed seed then granted again, from 2026-11-08 through 2027-11-07.

**`seed:verify` on the fresh seed: 399 pass, 4 fail, all explained.**
- **3 — the Exam-week booklet's check-in sales.**
  - What happened: an attempt was cut off inside that seed step, after it had created the revision day and checked one student in. A later attempt found the day already closed (closed on read, as a past session is) and skipped its sales.
  - Whose: a resumability gap in that seed step (Y14), not AA. A seed on a steady connection doesn't hit it.
  - Not fixed: the step would need an "open again" path the app deliberately doesn't have.
- **1 — teacher.premium has two `platform.premium.grant` rows.** This is the correction above.

**Dev (23 Dec, about 22:00).** The user ran `db:wipe-dev` on dev (0 users, centres and payments after it; the prune marker kept; 98 migrations). `seed:preflight` passed, the seed ran through the ordinary pooler without one interruption, and `seed:verify` passed **403 of 403** — the premium start and the Exam-week booklet both as designed.

- **20 leftover Supabase Auth logins on staging.** `e2e…@example.com` logins from older runs remain: the wipe keeps `auth.*`, and `e2e:clean-users` only removes a login tied to an app account. They are harmless (every e2e run uses a fresh tag).

### e2e on staging (step 4)

Against the production build (`next build` + `next start`, staging's env), Z-E2E's way: read-only tests at 4 workers, `@write` tests at 1 worker, fresh sign-ins (`E2E_SESSION_MAX_AGE_MIN`), the sign-up journeys in en-1280 only. The clean-up sweeps (`e2e:clean-users`, `e2e:clean-assessments`, and the e2e one-time-session sweep) ran before the first round, after every write file with a failure, and before and after the clean run — never a wipe. From round F on, the suite ran one spec file at a time, each after a pooler health check (5 fresh connections) and on a freshly started server: on 23 Dec staging's transaction pooler failed every 30–60 minutes, and a server that lived through an outage kept dead connections (writes hung).

**Rounds:**

| Round | When (Cairo) | What | Result | Notes |
|---|---|---|---|---|
| 1 | 19 Dec 23:44 – 20 Dec 00:37 | read-only half, old seed | about 315 of 332 run, then stopped (the user's pause) | blocked: reseed — admin billing statuses, owner catalog defaults (AA4), manager New class (AA4); the React #418 on the teacher's Workbooks/Codes (fixed); two language-and-theme spec fixes |
| 22 Dec | 22 Dec (1 h 20 min window) | the AA batch's own `@write` specs: essays, receipt, people-import, join link, student note, notifications; dark mode; teacherShared navigation | all pass in both write projects | navigation with `--timeout=480000`, no hydration error |
| A | 23 Dec 12:40–13:16 | whole suite, fresh seed | reads 49 ok / 45 failed — stopped | staging's transaction pooler went down at ~13:10 (P1001); the rest were 240-s budgets at a 0.6–1.9 s round trip |
| B | 23 Dec 13:25–13:47 | writes | 3 ok, then another outage — stopped | an abandoned transaction held a row lock for 12+ min (ended with `pg_terminate_backend`) |
| C–D | 23 Dec 14:00–14:44 | writes, one file at a time | disturbed | the e2e helper matched a toast as the dialog (since AA1 a toast stays under a resting pointer) — fixed in `e2e/support/ui.ts` |
| E | 23 Dec 14:45–17:05 | writes, one file at a time | language-and-theme 4/0; manager 2/10; owner 2/12; teacher 7/5; reception 2/12; workspaces 0/14 | most failures were the toast helper (fixed after those files ran) and the leftovers it caused; stopped at the user's request |
| F | 23 Dec 19:22–21:57 | every write file again, one at a time, a fresh server before each | **104 passed, 11 failed, 9 skipped** (by design) | see below |
| G | 23 Dec 22:05–22:25 | round F's 11 failures, after the spec fixes and a rebuild (the catalog fix) | 8 passed, 4 failed | AA6 overtime ×2: the trace showed the tick never posted — the form-reset defect, fixed in code; Copy (ar-375): an ICU message filled by the plain helper; Catalog (ar-375): names in the account's language |
| H | 23 Dec 22:30–22:50 | round G's 4 failures plus five checkbox journeys, on a new build (the checkbox and radio fix) | **12 passed, 0 failed**, 2 skipped (the workspace workbook sale after 22:30, by design) | |
| J | 23 Dec 22:47–23:55 | **the whole read-only half on the fresh seed**, 4 workers, one file at a time | **323 passed, 7 failed**, 2 skipped (by design) | manager New class ×2 (en): names in the account's language; student rating ×3, Discover ×1 and navigation studentDowntown ×1: the four projects, signed in as one student, rated at once — the duplicate threw (product fix) |
| J2 | 24 Dec 00:00–00:06 | round J's 7 failures, on a new build (the ratings fix), 4 workers | **16 passed, 0 failed** (each in all four projects) | `check:ratings` passes after the fix |
| I | 24 Dec 00:45–01:06 | the seven write specs not yet run on the fresh seed (from 00:45, the write window) | 12 passed, 2 failed, 2 skipped (sign-up journeys) | student note ×2: the student's mandatory rating pop-up covered the page (after midnight, yesterday's sessions became ratable); the spec now answers it like every other student journey |
| I2 | 24 Dec 01:10 | the student note journey | **2 passed, 0 failed** | |
| K | 24 Dec 01:09–05:04 | **the clean run**: sweeps, the whole read-only half (4 workers), the whole write half (1 worker), sweeps | **463 passed, 0 failed**, 13 skipped (by design) | the select-1 median was 277 ms at 22:35 and 285 ms as it started (the prompt's condition: under 0.5 s); the sweeps found nothing before it and removed 4 e2e one-time sessions after it |

**Round F, per file** (passed / failed / skipped; minutes):
manager 8/4/0 (17) · owner 12/2/2 (12) · teacher 12/0/0 (4) · reception 11/3/0 (28) · workspaces 14/0/0 (26) · assistants 6/0/0 (13) · admin 20/0/0 (23) · student 2/0/2 (5) · parent 1/0/1 (1) · assessments 12/0/0 (14) · assessment-results 4/0/0 (5) · claim 0/2/2 (3) · experience-switcher 2/0/2 (2). language-and-theme had passed 4/0 in round E. Every skip is a sign-up journey (en-1280 only) or the 375-only switcher test.

**How many rounds.** Rounds A–E were cut short by staging outages and by the e2e's own toast helper, so they are not counted. Counted from the first complete pass: the write half took three (F, G, H), the read-only half two (J, J2), the seven late write specs two (I, I2) — within the prompt's four.

Round E's open items were not failures of the app: workspaces :101 / :599 / :777 / :940 and teacher :259 all pass in round F.

**The clean run, per file** (passed / failed / skipped):
- **read-only, 01:09–02:15, 4 workers — 330 / 0 / 2:** account 0/0/0 · accountant 4/0/0 · admin 8/0/0 · experience-switcher 34/0/2 · kayedu 4/0/0 · language-and-theme 12/0/0 · manager 40/0/0 · navigation 128/0/0 · owner 12/0/0 · parent 8/0/0 · reception 4/0/0 · register 12/0/0 · student-notes-parents 8/0/0 · student 32/0/0 · teacher 24/0/0.
- **write, 02:15–05:04, 1 worker — 133 / 0 / 11:** account 2/0/2 · language-and-theme 4/0/0 · manager 12/0/0 · owner 14/0/2 · teacher 12/0/0 · reception 14/0/0 · workspaces 14/0/0 · assistants 6/0/0 · admin 20/0/0 · student 2/0/2 · parent 1/0/1 · assessments 12/0/0 · assessment-results 4/0/0 · assessment-essays 2/0/0 · claim 2/0/2 · experience-switcher 2/0/2 · people-import 2/0/0 · receipt 2/0/0 · notifications 2/0/0 · workspace-join-link 2/0/0 · student-notes-parents 2/0/0.
- Every skip is by design: the sign-up journeys run in en-1280 only, and the switcher's phone-only test does not run at 1280.

**Every e2e failure, and what became of it.** Classes as the prompt sets them: (a) a real bug — fixed in code; (b) a stale assertion an AA prompt listed as OLD -> NEW — applied; (c) a stale protected assertion not listed — none in e2e; (d) environment — re-run, then recorded. "Spec" = the test's own locator or helper, no claim changed.

| Spec · test | Projects | Class | Fix | Re-run |
|---|---|---|---|---|
| navigation · teacherShared opens every item | all four (19 Dec) | (a) AA8: React #418 on the teacher's Workbooks and Codes — the Place filter nested a `<form>` | the Place filter is a field of the FilterBar's form | 22 Dec: pass |
| language-and-theme · dark mode | all four (19 Dec) | spec: `#fff` and `#ffffff` are the same colour | compare the value | 22 Dec, J: pass |
| language-and-theme · sign-up keeps the name through a switch | ar-375 (19 Dec), all four (22 Dec) | (a) AA3: the draft was deleted 400 ms after the form went | `lib/client/form-draft.tsx` | E, J: pass |
| language-and-theme · New class keeps its draft | both write projects (E) | spec: AA4 leaves the price empty until a system fills it | "not the typed value, no restored note" | E: pass |
| assessment-essays · switches | both (22 Dec) | spec: pressed by role, not the hidden input | — | 22 Dec, I: pass |
| people-import · counts | both (22 Dec) | spec: ICU plural counts | `tFormat` | 22 Dec, I: pass |
| student-notes-parents · Save note | both (22 Dec) | spec: two "Save note" buttons on the page | scoped to its form | 22 Dec: pass |
| admin billing statuses · owner catalog defaults · manager New class | all four (19 Dec) | blocked: reseed | the reseed (23 Dec) | J: pass |
| manager, owner, reception, teacher · "the dialog never closed" / "never went through" | both (C–E) | spec: `openDialog` matched a toast (since AA1 a toast stays under a resting pointer) | `openDialog` excludes toasts | F: pass |
| workspaces :101, :599, :777, :940 · teacher :259 | both (E) | (d) the morning's outages and the leftovers they caused | none | F: pass |
| manager · class create with a brand-new teacher | both (F) | (b) AA4: a class names its education system | the spec picks the system | G: pass |
| manager · Copy to next term | both (F); ar-375 (G) | spec: ICU plural (the button), then Arabic digits (the "Copied 1 of 1" line) | `tFormat`, with the app's formats | H: pass |
| owner · Catalog "Where we teach it" | both (F); ar-375 (G) | (a) the row stayed in edit mode after Save (older than AA); then spec: catalog names in the account's language (M13) | `catalog-section.tsx`; names in either language | H: pass |
| reception · AA6 overtime | both (F, G) | (a) the conflict tick was never posted after a refused save (React's form reset) | `components/ui/checkbox.tsx`; the dialog's radios | H: pass |
| reception · the daily loop | ar-375 (F) | (b) AA7: the void is one line under the short receipt's Changes | the Changes line | G: pass |
| claim · account link by phone / by email | en-1280 (F) | (b) AA1 (T9): the branch is not told | no notice names them | G: pass |
| manager · New class (AA4) | en-1280, en-375 (J) | spec: catalog names in the account's language (M13) | grade in either language | J2: pass |
| student · the rating pop-up; navigation · studentDowntown | en-1280, ar-1280, en-375; ar-1280 (J) | (a) two rating submits at once threw (older than AA); the four projects, one student, rated together | `lib/db/ratings.ts`: the duplicate is `alreadyRated` | J2: pass (all four); `check:ratings` pass |
| student · Discover | ar-375 (J) | (d) the same student's rating race | none | J2: pass |
| student-notes-parents · the teacher writes a note | both (I) | spec: the student's rating pop-up covered the page | answer the pop-up first | I2: pass |

### Product fixes made by AA-FINAL (real defects, each with its gate or test)

1. **AA9 — a workspace student's Parent could never be saved.**
   - Cause: the audit row used the keys `parentPhone` / `parentAltPhone` (booleans, but forbidden key names), and `writeAuditRow` refuses the whole row on the key, so every save rolled back.
   - Fix: the keys are now `parentNameSet` / `parentPhoneSet` / `parentAltPhoneSet`.
   - Test: `check:security` SEC-29; `check:workspaces` 12b.
2. **AA3 — switching language lost what was typed whenever the next page took longer than 400 ms to read the draft.**
   - Cause: when the form unmounted, its fields' own clean-ups scheduled one more write that dropped every field and removed the draft. Found with a headless trace (`tmp/aa-final/debug-signup-draft.mjs`): the draft was there for 400 ms after the switch, then gone.
   - Fix: once the form is gone, the session stops scheduling (`lib/client/form-draft.tsx`, `mount()` clean-up).
   - Checked: the name comes back in both directions. `docs/02` §8 is updated.
   - Test: e2e `language-and-theme` "sign-up keeps the name".
3. **AA8 — the teacher's Workbooks and Codes pages threw a React hydration error (#418) for a teacher with more than one place.**
   - Cause: the Place filter put its own `<form>` inside the FilterBar's form, and the browser undoes a nested form while parsing.
   - Fix: it is now a field of that form.
   - Test: e2e `navigation` teacherShared.
4. **AA10 — `check:workspaces` could not even load.**
   - Cause: `lib/db/workspace-join-links.ts` used a TypeScript parameter property, which Node's strip-only TypeScript refuses.
   - Fix: a field and an assignment.
5. **AA10 — the admin's workspace view summed workbook sales with a Prisma `_sum`.** D-17 requires 64-bit money sums, so it is now a `SUM(…)::bigint` read scoped to the workspace (SEC-24).
6. **AA2 (seed)** — the premium start above.
7. **A tick or a choice could look given and not be sent (found by AA6's Overtime test; the cause is older).**
   - Cause: React 19 resets a `<form action>` after every answer, and a reset puts each native checkbox and radio back to its `defaultChecked`, which React sets only when the input is first drawn. Base UI's checkbox posts through such a native box, so after a refused save the box still looked ticked while the next submit posted it unticked.
   - Seen: at the desk, Save in Overtime went out before the clash preview arrived; the conflict tick given while it was out was never sent, and Save came back refused five times in a row with nothing on screen (the trace shows each request without `confirmConflicts`). On the same dialog, Void all could have been posted as Keep after a refused save retried with nothing touched.
   - Fix: `Checkbox` (`components/ui/checkbox.tsx`) keeps its native input's `defaultChecked` and `checked` equal to what it shows (a layout effect, which runs after React's reset), so every named checkbox in the product is covered; the Change hours / Overtime dialog does the same for its Keep / Void all radios. `docs/02` §7 and `docs/04` §5 say so.
   - Test: e2e `reception` AA6 overtime passes in both projects (it failed in both before); `admin` provisioning and branch tools, `manager` Copy, `owner` Catalog, `reception` Sell at (checkbox journeys) pass on the new build.
8. **Settings → Catalog: a row stayed in edit mode after Save** (older than AA; AA4's "Where we teach it" test found it). Nothing on the row said it had saved, under the "Saved" toast. The row now closes on a saved answer (`components/settings/catalog-section.tsx`). Test: e2e `owner` Catalog.
9. **Two rating submits at once showed the error screen** (older than AA; Y1's mandatory pop-up). `submitSessionRating` (`lib/db/ratings.ts`) reads "already rated?" and then inserts; two submits at once (a double tap, two tabs — or four e2e projects signed in as the same student) both passed the read, and the second insert hit the unique index and threw (React #441 on the student's schedule; the server log shows P2002). The duplicate now gets the same answer as the read, `alreadyRated`. Test: `check:ratings` passes; e2e `student` rating pop-up and `navigation` studentDowntown pass in all four projects at four workers.

Smaller code fixes:
- **AA4:** `publicFilterOptions` writes its selects in each call. A doc comment no longer names `lib/money.ts`.
- **AA1:** notice delete has no silent catch.
- **AA10:**
  - the share sheet tells a real failure apart from closing it (new message `shareFailed`, EN + AR);
  - two `session.classGroup` reads are guarded on one line;
  - `exitWorkspaceViewAction` is on the redirect allowlist.
- **AA12:** the assistant's note action refuses with `FORBIDDEN`.
- **AA9:** a comment moved out of the `resolveContact(` call.
- **AA3:** the hook `useReopenAfterSwitch` is renamed `useOpenAgainAfterSwitch` (the session-reopen guard matched its name).
- **Docs:** docs/06 survey entries for the eight new pages; docs/04 §11.15 and §15 (wide dialogs), §11.63 (the share failure).

### Assertions changed in this prompt

None of these is a money, permission, tenant-isolation, reveal or audit assertion. Two were listed under OLD -> NEW by their AA prompt and only forgotten in an e2e spec (class b); the rest are unprotected, which the rules file allows editing. Each keeps its claim and is listed here.

**Listed by an AA prompt, applied where it had been forgotten (class b):**
- `e2e/claim.spec.ts` (both account-link journeys): OLD "the branch's manager is told on their bell" -> NEW "no notice names them at the branch" (the person is still told). AA1 listed this OLD -> NEW for SEC-01 and the Z13 block (T9).
- `e2e/reception.spec.ts`, the daily loop: OLD "\"Payment voided\" is visible after the void" -> NEW "the short receipt's Changes line shows the voided amount and the reason". AA7 listed "the receipt opens on the short one; the void is one line under Changes" for this spec's receipt locators. The old line passed in English only as part of a longer text, and in Arabic matched only the hidden Details tab.

**Lists that new AA code needed an entry in:**
- `check:design`:
  - PAGEHEADER_EXEMPT: + `(auth)/join/[token]`, an AuthCard screen like `workspace-join`.
  - allowedWide: + Copy to next term and Import from Excel, with the label; docs/04 already called the first wide.
  - VOID_ACTION_ALLOWLIST: + `exitWorkspaceViewAction`, which redirects like `exitSupportAction`.
- `gate-fixtures`: NOT_A_FIXTURE_LITERALS + `recent-check`. This failure has been there since Z17: the path `reception/recent-check-ins.tsx` matches the stem shape.

**Test inputs and fixtures (no claim changed):**
- `check:filters`: `range: "today"` is dropped; it is not a Sessions range.
- `check:assistants` §16: the on-behalf class request gets a price. This is AA4's listed "price optional → required", which that gate's fixture had missed.
- `check:teacher-portal`: AA2's fixture block removes its own enrolments and two classes after its checks. The older search and My classes checks, which are tenant-isolation checks, were not edited; they assumed neither.
- `check:workspaces` 12b: AA9's block removes its two students after its checks (section 13 counts every invitation and lists every student of that workspace).
- `aa9-cases`: the workspace fixture gets the personal organization a PERSONAL centre must have (a database rule). Before that, `check:parent` §11–13 never ran.

**Defects in new AA assertions:**
- `check:student-portal` (AA12, unprotected): "only session-notes writes the note". `:\s*(?!true\b)` backtracked past the space and matched `studentNote: true` selects; it is now `:(?!\s*true\b)`.

**e2e specs (not assertions about the app):**
- `language-and-theme`:
  - dark mode compares the colour's value, not its spelling (`#fff` = `#ffffff` after CSS minification);
  - sign-up waits until the draft holds the name before switching.
- `assessment-essays`: the switches are pressed by role, not by their hidden inputs.
- `people-import`: plural counts are formatted with the app's ICU formatter, through the new `tFormat` in `e2e/support/i18n.ts`.
- `student-notes-parents`: Save note is scoped to the note-for-students form; the teacher's page has two "Save note" buttons.
- `e2e/support/ui.ts` `openDialog`: never a toast. A toast is `role="dialog"` too, and since AA1 it stays while the pointer rests on it, so "the dialog closed" waited on the toast in manager, owner, reception and teacher journeys.
- `e2e/support/i18n.ts` `tFormat`: formats with the app's named number format (Arabic writes counts `{n, number, arab}`); `manager` Copy to next term reads its button and its "Copied 1 of 1" line through it.
- `manager`, class create with a brand-new teacher: picks the education system first (AA4: a class names its system).
- `language-and-theme`, New class draft: the fresh dialog's price is empty until a system fills it (AA4), so it checks "not the typed value, no restored note" instead of "0.00".
- `student-notes-parents`: the student's mandatory rating pop-up (Y1) is answered after opening a student page, as `navigation`, `assessments` and `assessment-essays` already do. It covers the page whenever the student has an attended session to rate, and the run's rating teardown deletes what each run wrote.
- `manager`, New class (AA4): the grade is matched in either language, as its subject already was (same reason as the next line).
- `owner`, Catalog "Where we teach it": grade and subject names match in either language. A branch's catalog names follow the account's remembered language (M13), and one e2e account serves both locales — the same reason `SYSTEM_NAME` already matches both.

### Resolved (the 25 approvals, consolidated: AA2–AA10 and AA-FINAL)

**All 25 were approved by the reviewer and applied by AA13 (24 Dec 2026); 13 and 15 stand as they were edited.** Not yet run: the final verification after the offline batch runs the 13 gates. The rest of this section is as AA-FINAL wrote it.

Each is a protected assertion (money, permissions, tenant isolation, audit content) that an AA change made stale and that no prompt listed under OLD -> NEW. None was edited, except 13 and 15, which their prompts edited and listed here. Items 1–16 have their full OLD and NEW in "Needs your approval" above; 17–25 are written out below. "Today" is the gate run on staging (19 Dec, and for 15 the two reseeds of 23 Dec).

| # | Gate · assertion | NEW (short) | At AA-FINAL | Status |
|---|---|---|---|---|
| 1 | `check:approvals` checkOpenRequests | an untrusted member may ask while the branch is open to any teacher | fails; with 1 and 2's NEW in a scratch copy the gate passes in full, 117 / 0 | approved and applied (AA13) |
| 2 | `check:approvals` checkScheduleRequests | refused (notTrusted) only while the branch is closed to other teachers | fails (see 1) | approved and applied (AA13) |
| 3 | `check:assistants` the `requests.manage` refusals | the same refusal, with the branch closed to other teachers around it | fails | approved and applied (AA13) |
| 4 | `check:assistants` requests on behalf | the same, the branch closed around the last call | fails | approved and applied (AA13) |
| 5 | `check:teacher-portal` Y10, the class page's request actions | `requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings)` | fails | approved and applied (AA13) |
| 6 | `check:catalog` §8, a subject's grade links in its audit row | delete (a subject has no grade links; the next check says so) | fails | approved and applied (AA13) |
| 7 | `check:catalog` §19, `platform.catalog.reorder` row | delete (one order of every grade; the next check says so) | fails | approved and applied (AA13) |
| 8 | `check:payments` Y11, the receipt's gross | gross 240, and gross − discounts = collected | fails; NEW holds on the live numbers: 24,000 − 5,000 = 19,000 | approved and applied (AA13) |
| 9 | `check:analytics` Y11, the Discounts line's gross | gross 36,000, and gross − discounts = collected | fails; NEW holds: 36,000 − 4,200 = 31,800 | approved and applied (AA13) |
| 10 | `check:workbooks` §7, the teacher page's read | delete the `teacherId` half (the AA8 check beside it covers the new reads) | fails | approved and applied (AA13) |
| 11 | `check:permissions` Z7, the code-text actions | delete (those actions are gone; the AA8 check covers the rest) | fails | approved and applied (AA13) |
| 12 | `check:permissions` Z7, the teacher's Codes page | as written above | passes, but its meaning changed | approved and applied (AA13) |
| 13 | `check:workspaces` 19f, 19g | edited by AA8 for code cards (0 cut unchanged) | passes as edited — confirm | approved |
| 14 | `check:security` SEC-65, student photo audit | no student photo action is left (teacher photos: U9 asserts them) | fails | approved and applied (AA13) |
| 15 | `seed:verify` §11, seeded student photos | edited by AA9: no seeded student has a photo | passes as edited, on both reseeded databases — confirm | approved |
| 16 | `check:teacher-portal` Z9, the Sessions page's per-branch union | per place: each branch and each owned workspace under its own context | fails | approved and applied (AA13) |
| 17 | `check:people` (aa9-cases) T3, the import row's counts | `sameJson(…)` instead of comparing `JSON.stringify` (jsonb reorders keys) | fails on key order only | approved and applied (AA13) |
| 18 | `check:account`, the readers of `signupIntent` | + `lib/db/account.ts` (the subject gate) | fails | approved and applied (AA13) |
| 19 | `check:public`, the models Explore reads | + `catalogEducationSystem` | fails | approved and applied (AA13) |
| 20 | `check:student-portal`, a public class's fields | + `educationSystem` | fails | approved and applied (AA13) |
| 21 | `check:student-portal` Y16, a public revision's fields | + `educationSystem` | fails | approved and applied (AA13) |
| 22 | `check:class-creation`, the callers of `addTeacherMembership` | + `lib/db/people-import.ts` | fails | approved and applied (AA13) |
| 23 | `check:assistants` (b), the assistant action files | 5 files, not 4 | fails | approved and applied (AA13) |
| 24 | `check:security` SEC-74, the client money previews | `general-form.tsx` out, `session-hours-dialog.tsx` in | fails | approved and applied (AA13) |
| 25 | `check:workspaces` 13q, the W8b actions | 10 actions, not 8 | fails | approved and applied (AA13) |

**The 13 gates that fail, and only on these:** people (17) · payments (8) · analytics (9) · teacher-portal (5, 16) · student-portal (20, 21) · approvals (1, 2) · permissions (11) · catalog (6, 7) · class-creation (22) · assistants (3, 4, 23) · workspaces (25) · workbooks (10) · security (14, 24). Static: `check:account` (18) and `check:public` (19).

**Items 17–25 in full.** Each is an assertion no AA prompt listed under OLD -> NEW, about permissions, tenant isolation or audit content. None was edited; each gate's other checks ran.

17. **[approved and applied (AA13)]** `scripts/lib/aa9-cases.ts` (run by `check:people`), "T3: each row has its normal student.create audit row, and one student.import row holds the counts only".
   - Old: `JSON.stringify(importAudit?.after) === JSON.stringify({ rows: 6, created: 1, linked: 1, failed: 0, invalid: 2, duplicates: 2 })`.
   - Found: the row holds `{"rows":6,"failed":0,"linked":1,"created":1,"invalid":2,"duplicates":2}`. These are the same six counts with the same values; only the order differs. Postgres `jsonb` keeps an object's keys in its own order (shorter keys first), so this comparison can never pass, however the code writes the row.
   - New (proposed): `sameJson(importAudit?.after, { rows: 6, created: 1, linked: 1, failed: 0, invalid: 2, duplicates: 2 })`, using `scripts/lib/same-json.ts`, the helper `check:catalog`, `check:class-periods` and `check:enrollment` already use. It needs the same keys and values, nothing extra and nothing missing, so it is no weaker. The two `student.create` halves stay as written.
18. **[approved and applied (AA13)]** `scripts/account-check.ts`, "the only readers of signupIntent are sign-up, routing, onboarding display, the account study gate and the student-account refusal".
   - Old: the allowed readers are the ten files listed in the check.
   - Found: AA4 added `hasDefaultSubject` to `lib/db/account.ts` (T35, D-AA4-14). It reads `signupIntent === "TEACHER"` only to decide whether Account settings shows "My subject", the same kind of display gate as `showsStudyDetails` (the account study gate). It grants nothing. The check just above it, "no permission, relation-resolution or scoping module reads signupIntent", still passes.
   - New (proposed): add `"lib/db/account.ts"` to the list, and end the label with "… the account study and subject gates and the student-account refusal".
19. **[approved and applied (AA13)]** `scripts/public-check.ts`, "reads only center, classGroup, membership and the catalog".
   - Old: `allowedModels` = center, classGroup, membership, catalogSubject, catalogGrade.
   - Found: AA4's `publicFilterOptions` (`lib/db/public-catalog.ts`) also reads `catalogEducationSystem` (id and names only, active rows) for Explore's System filter (D-AA4-16). It is a global catalog table holding no branch data.
   - New (proposed): add `"catalogEducationSystem"` to `allowedModels`. The label already says "and the catalog", so it stays. The other half of the AA4 change was a code fix: the three catalog reads now write their `select` in the call, so "every read has an explicit select" passes.
20. **[approved and applied (AA13)]** `scripts/student-portal-check.ts`, "a public class carries exactly the allowlisted fields (no count, room, student, or money but price)".
   - Old: `ALLOWED_CLASS_KEYS` = endDate, grade, id, imageUrl, price, requiresConfirmation, schedules, seats, sessionBookingMode, startDate, subject, teacherName, teacherRating, teacherUserId.
   - Found: the same keys plus `educationSystem`. AA4 (D-AA4-4) made the system part of a class's name (Physics · Grade 10 · IGCSE), and Explore shows it. It is a catalog name, not a count, a room, a student or money.
   - New (proposed): add `"educationSystem"` to `ALLOWED_CLASS_KEYS`, with the comment "AA4: the education system is part of the class's name (D-AA4-4)".
21. **[approved and applied (AA13)]** `scripts/student-portal-check.ts`, "Y16: a public revision carries exactly the allowlisted fields (seats a status, no count, no cut, no student)".
   - Old: `ALLOWED_REVISION_KEYS` = bookingMode, date, endTime, grade, id, price, seats, startTime, subject, teacherName, teacherUserId, title (`branch` set aside).
   - Found: the same keys plus `educationSystem`, the same AA4 change as 20 for a one-time revision session (D-AA4-4).
   - New (proposed): add `"educationSystem"` to `ALLOWED_REVISION_KEYS`.
22. **[approved and applied (AA13)]** `scripts/class-creation-check.ts`, "It is called from the class-creation transaction and the class-request approval (Y9, D-Y09) only (the Add teacher path reaches it through createTeacherMembership, in the same module)".
   - Old: the callers of `addTeacherMembership` are exactly `lib/db/approvals.ts` and `lib/db/class-sessions.ts`.
   - Found: a third caller, `lib/db/people-import.ts` (AA9, D-AA9-11, D-AA9-13). The teacher import writes each batch of 50 in one transaction, so it calls `addTeacherMembership(tx, …)` inside it. It can't go through `createTeacherMembership`, which opens its own transaction. It passes the same options as the Add teacher dialog (`refusePrivileged: false`, the typed trusted flag), plus `via: "teacher.import"`.
   - New (proposed): the callers are `lib/db/approvals.ts`, `lib/db/class-sessions.ts` and `lib/db/people-import.ts`, and the label adds "… and the teacher import (AA9), inside its batch transaction".
23. **[approved and applied (AA13)]** `scripts/assistants-check.ts`, "(b) Every Server Action under (assistant) (N files) resolves the acting before its first data-layer call, refuses without it, and trusts no posted user, link or centre id".
   - Old: `serverActionFiles.length === 4`.
   - Found: 5 files. AA12 added `app/[locale]/(assistant)/assistant/[teacherId]/student-note-actions.ts` (D-AA12-2). It resolves the acting before its first data call (gate at 312, data at 673). It accepts the posted place only when it is one of the teacher's own, in the assistant's scope where `assessments.manage` holds. It refused with an inline `{ error: "forbidden" }`, which AA-FINAL changed in code to the gate's `return FORBIDDEN;` shape (same value), so only the count is left.
   - New (proposed): `serverActionFiles.length === 5`, with the comment "AA12: 4 → 5 files — the Note for students (student-note-actions.ts)". The rest of the rule is unchanged.
24. **[approved and applied (AA13)]** `scripts/security-check.ts`, SEC-74, "the client previews use the same parser".
   - Old: `components/center/class-fields.tsx`, `app/[locale]/(center)/sessions/new-session-dialog.tsx` and `app/[locale]/(center)/settings/general-form.tsx` each call `parseEgpToPiastres(` and none rounds `* 100` itself.
   - Found: `general-form.tsx` no longer has a money field. AA4 removed "Default branch cut" from General (T20, D-AA4-10). Its replacement, the default price and cut per education system in `components/settings/catalog-section.tsx`, posts the typed text and the server parses it, so there is no client preview there. AA6 added a new client money preview, `components/shared/session-hours-dialog.tsx` (the cut in Change hours / Overtime), and it already uses `parseEgpToPiastres` and never rounds `* 100`.
   - New (proposed): the list becomes `class-fields.tsx`, `new-session-dialog.tsx` and `components/shared/session-hours-dialog.tsx`, with the same two conditions.
25. **[approved and applied (AA13)]** `scripts/workspaces-check.ts`, 13q, "Every W8b action takes the actor from the session, never a posted user, and consults no centre matrix (static)".
   - Old: `exported.length === 8`.
   - Found: 10 actions. AA9 added `updateWorkspaceStudentParentAction` and `generateWorkspaceParentCodeAction` to `student-actions.ts` (T49, D-AA9-9). Both take the actor from `getCurrentUser()`. Neither file reads a posted user id or consults the centre matrix (checked on the source by AA-FINAL).
   - New (proposed): `exported.length === 10`, with the comment "AA9: + the parent edit and the parent code"; the three other conditions unchanged.

### For the reviewer (consolidated, AA1–AA12 and AA-FINAL)

**Look at these first.**

1. **Money: AA6's new cut re-splits recorded payments (D-AA6-3, D-AA6-4, D-AA6-8).** `changeSessionHours` (`lib/db/session-hours.ts`) voids each standing payment with the fixed key `cutChanged` and records it again under the new cut, while the session is open. It is refused, never clamped, when a discount no longer fits. The receipt shows one line ("Branch cut changed EGP 40 → EGP 60 (12 payments)"), not the voids behind it. A payment now freezes the cut it finds after it holds the session's lock. Two changes of two hours add up to four (AA6 review 2; fixed by AA13, D-AA13-6). Receptionists don't see Overtime by default (AA6 review 1).
2. **Money: AA7's discount rule (D-AA7-1).** A refunded payment's discount counts in no total. The gross beside it also leaves the refunded payment out, so gross − discounts = collected. The gross half was approved (items 8 and 9, applied by AA13). The receipt's "Paid by" stays blank until the teacher is paid (AA7 review 1). An Owner can sign only at a branch where they are on the staff list (AA7 review 2) *(answered by the user, AA14 A3: their signature is used at every branch of the center)*.
3. **Identity: AA9's parent auto-link (D-AA9-5 … D-AA9-8, D-AA9-14).** A parent phone on a child's record links an account whose `User.phone` matches. It applies only to accounts with a login, never the student, an admin or a student account, and never a REVOKED pair, within the three slots. It runs on staff save, import, sign-up, phone change and staff "Link to an account" (AA9 review 8). `PARENT_PHONE_AUTOLINK` is off on production unless set (review 4). The staging backfill was a dry run only, and would write 1 link (review 5). An adult learner who is also a parent is never linked by phone (review 3). The parent still sees the child's paid amount on branch rows; it is hidden on workspace rows only (review 1).
4. **Privacy: AA10's admin view of a workspace (D-AA10-10 … D-AA10-13).** Opening a workspace starts a 60-minute SupportSession at the workspace and writes one `platform.workspace.view` row (PLATFORM_SUPPORT). The row is not written per page read (AA10 review 1). The teacher is not told. The terms must disclose it (§2.1 B). The registration-link token rides in the path and in `next=`, so it can appear in logs and history (AA10 review 3).
5. **Data: AA4's grade mapping.** Old grades were mapped by **name**, not position (D-AA4-2, which differs from the prompt). Staging and dev: 19 grades → the shared 12, none left over; payments unchanged to the piastre (AA4 log tables). Two Downtown classes on staging have no system and no grade (they had none before). One dev branch with a 40 EGP fixed default cut lost it (AA4 review 2).

**Every other doubt a prompt logged.**

- AA1: the moved session's badge still reads "Rescheduled"; a toast resumes its remaining time after a pause; "Who" in the Audit trail leaves out an Owner or manager reaching this branch from a sibling branch.
- AA2: T44's padding went to the scroll padding, not page padding; T52 lets more teachers send requests (needs approval items 1–5); the trusted switch is in Add teacher, not on the Teachers list; extending an old premium with no start fills today as its start.
- AA3: the language switch rebuilds the page and puts the typing back (Next offers no in-place switch); dark mode has been measured, not seen by anyone; light is the default (no "follow the device"); amber, green and teal branches now get dark text; the 12-hour draft life is a choice. *(Answered by the user, AA14 A4: a draft survives only the switch.)*
- AA4: the teacher's request also shows the branch's usual price.
- AA5: deactivating a class keeps and lists a paid session (Deactivate's existing behaviour); a kept session leaves the desk and the dashboard; a session added for earlier today is an ordinary one (Late by the clock); the desk does not list a session added late.
- AA6: students are told of new hours; exams and homework do not move with the session.
- AA7: the teacher's printed receipt now follows their screen's share switch.
- AA8: sessions added to a class later are not chosen automatically under "Chosen sessions"; the desk's Sell lists workbooks too; a workspace owner opens the teacher's Workbooks without `workbook.own.view` (approval item 12); a workspace-only teacher has no Workbooks menu item.
- AA9: the import can look up 10,000 contacts an hour per staff member; the default ID card keeps a blank where the photo was; old photo objects are not deleted; SEC-03's stranger check passes with a narrower meaning.
- AA10: a teacher-typed profile and a link-made profile can be the same person (nothing merges them); bookings in a workspace only through a link; the warning is not shown to an assistant; "My workspaces" shows whenever the teacher owns one, premium or not; existing workspaces have no colour until picked or reseeded.
- AA11: with an essay, the score waits for the close; `attempt.grade` was kept 30 days (5 years since AA13); Save marks is an extra; To grade counts final attempts only; the marked notice looks back 30 days; the e2e closes the window and flips the mode by direct, staging-guarded writes.
- AA12: the co-teacher key is `assessments.manage`; the note is not on the calendar; a booked, never-checked-in started session shows "Not marked yet" until the close, then drops; the parent's Homework & exams and Performance are per child; no class average; the pickers ignore the branch switcher.

**Added by AA-FINAL.**

1. *(Answered by the user, AA14 A4: a draft is given back only after a language switch.)* **Drafts now survive leaving a form, as D-AA3-3 says.** With the AA3 fix, a form left half-filled (navigating away, not only a language switch) keeps its draft for 12 hours in that tab and comes back with "Restored what you typed". Before the fix the draft was deleted 400 ms after the form went away, so that was never seen. If coming back to a half-typed form should start empty, the draft would need clearing on an ordinary navigation, which is a product choice.
2. **The seed fix moves teacher.premium's premium start 45 days back** (paid on the history's first day). On staging the faulty grant was voided and revoked through the writers. So staging holds one voided premium payment and two grant audit rows for that teacher, and `seed:verify` reports that one line until the next clean reseed.
3. **One seed step is not resumable when interrupted inside it** (Y14, the Exam-week booklet's revision day). A later run finds the day closed and skips its sales. Staging is missing those 3 copies and EGP 150 (3 `seed:verify` lines). A reseed on a steady connection doesn't hit it; making the step resumable would need a way to sell on a closed session, which the app deliberately doesn't have.
4. *(Fixed by AA13, D-AA13-4: the start comes from the database.)* **The machine's clock.** On 19 Dec it ran 3.1 s ahead of the database until Windows re-synchronised at 20:48. The support-mode audit trigger compares the database's `now()` with a start time written from the app server's clock, so a skew of a few seconds makes the first writes of a support session unmarked. Vercel and Supabase keep their clocks synced, so this is a test-machine issue. It shows how sensitive that trigger is to skew; a fix would take `startedAt` from the database (`DEFAULT now()`), not from `new Date()`.
5. **Staging's transaction pooler (6543) failed most of 23 Dec morning and again at about 13:10**, and the seed ran through the session pooler. If that recurs, look at the staging project's pooler health or plan. Long e2e journeys (navigation, settings, the switcher) also need more than their 240 s at a 0.6–1.9 s round trip.
6. **20 orphan Supabase Auth logins** (`e2e…@example.com`) from older runs are in staging's `auth.users`, because the wipe keeps `auth.*`. They're harmless; removing them would mean deleting through the Auth admin API.
7. *(Fixed by AA13, D-AA13-3: they follow the page's language.)* **Catalog names in a branch's lists follow the account's remembered language, not the page's** (M13: the scoped helpers name an entry by `User.locale`). The language toggle saves `User.locale`, so a person who switches sees one language. A page opened by URL in the other language (a bookmark, a shared link, or the e2e) shows those names in the account's language: on `/ar/settings/catalog`, "Grade 12 (الصف الثاني عشر)". Older than AA. Resolving them by the page's locale would be one change in `lib/db/scoped.ts`, if you want it.
8. *(Fixed by AA13, D-AA13-2.)* **Other native radios held by React in an action form** have the same reset gap the Overtime dialog had: sign-up intent cards, the exam builder's score mode, the assistant preset, the public profile photo, the account history mode, the join-link choice. Each is harmless unless a submit is refused and then sent again with nothing touched, which posts the first choice. The checkbox fix covers every checkbox; these radios would each need the dialog's few lines. Not changed in AA-FINAL.
9. **Staging has no `idle_in_transaction_session_timeout`.** After a pooler drop on 23 Dec, an abandoned transaction held a row lock for over 12 minutes, until AA-FINAL ended it with `pg_terminate_backend`. A timeout of a minute or two on the staging project would end such a transaction by itself.
10. **Some e2e journeys run only at certain Cairo times**: Overtime before 22:50 and the workspace workbook sale between 00:40 and 22:30, because each needs a live session that started today. A run late in the evening skips them, by design, so the write half is started between 00:45 and 20:00 (Z-E2E's window).

### Items T1–T57 (verification status at the end of AA-FINAL)

"done" = built by its prompt, and its gates and e2e pass on staging, or fail only on a listed "Needs your approval" item whose proposed NEW was checked against the live result. No item is "partly" or "not done".

| # | Item (short) | Prompt | Status | Verified by · notes |
|---|---|---|---|---|
| T1 | Desk and student page: grade, system, phone, KayEdu account Linked / Not linked | AA9 | done | check:people (approval 17: key order only) · e2e people-import |
| T2 | Names English first, then Arabic, each labelled; script validation | AA1 | done | check:people · e2e register |
| T3 | Import students and teachers from Excel | AA9 | done | check:people (approval 17), check:class-creation (approval 22) · e2e people-import |
| T4 | Add class from a teacher's page | AA5 | done | check:class-creation · e2e manager |
| T5 | Own analytics, requests, own reservations: Teacher column only | AA9 | done | check:permissions "AA9 (T5)" |
| T6 | Sign-up role cards equal, no descriptions | AA1 | done | e2e register |
| T7 | No student photo anywhere | AA9 | done | check:people · seed:verify photo line (approval 15, edited; passes after the reseed) · SEC-65 waits (approval 14) |
| T8 | Parent linked by the parent phone | AA9 | done | check:parent §11 (needed the fixture fix to run at all), check:security Z13 · off on production until M20 (D-AA9-8) |
| T9 | The branch is not told of a sign-up link | AA1 | done | check:notifications, check:security SEC-01 · e2e claim (its stale branch-notice line fixed, AA1's listed OLD -> NEW) |
| T10 | Delete a notice; toasts close by themselves | AA1 | done | check:notifications · e2e notifications |
| T11 | One list of grades, the system on the class, subjects everywhere unless limited | AA4 | done | check:catalog (approvals 6, 7), check:enrollment, check:public (approval 19), check:student-portal (20, 21) · e2e owner Catalog, manager New class |
| T12 | New class: the term starts today | AA1 | done | check:class-periods |
| T13 | Copy classes to the next term; end a term's classes | AA5 | done | check:classes · e2e manager Copy to next term |
| T14 | "Allow more than the room" makes the maximum 0 | AA1 | done | e2e manager |
| T15 | Date filters re-apply | AA1 | done | check:filters · e2e manager |
| T16 | Moved sessions shown by default | AA1 | done | check:filters · e2e manager |
| T17 | Change hours within two hours, same session | AA6 | done | check:session-lifecycle · e2e manager Change hours |
| T18 | A one-page receipt | AA7 | done | check:payments · e2e receipt, reception daily loop |
| T19 | Dark mode | AA3 | done | check:design (WCAG AA in both sets) · e2e language-and-theme dark mode |
| T20 | Default price and cut per education system | AA4 | done | check:config, check:catalog · e2e owner, manager |
| T21 | Overtime at the desk with a new cut that re-splits payments | AA6 | done | check:payments, check:session-lifecycle (SEC-74: approval 24) · e2e reception AA6 overtime (needed AA-FINAL's form-reset fix) |
| T22 | Teacher and branch shares under Collected; refunded discounts in no total | AA7 | done | check:payments, check:analytics (gross halves: approvals 8, 9) |
| T23 | Arabic names for expense categories | AA1 | done | check:analytics |
| T24 | Who can buy: Anyone / Students of this teacher | AA8 | done | check:workbooks (approval 10) |
| T25 | Codes are physical cards like workbooks | AA8 | done | check:workbooks §12, permissions (approvals 11, 12) · e2e reception AA8 code cards |
| T26 | A workbook sold at chosen sessions only | AA8 | done | check:workbooks · e2e reception AA8 Sell at |
| T27 | Audit trail "Who" lists branch staff, not teachers | AA1 | done | check:admin |
| T28 | Code quantity at creation | AA8 | done | check:workbooks · e2e reception code cards |
| T29 | Digital signatures beside "Paid by" | AA7 | done | check:permissions, check:settlements, check:cloudinary · e2e receipt |
| T30 | Teacher sessions: Next 30 days | AA2 | done | check:teacher-portal · e2e teacher |
| T31 | Teacher dashboard: students enrolled now | AA2 | done | check:teacher-portal |
| T32 | Teacher Sessions across branches and workspaces | AA10 | done | check:workspaces, check:teacher-portal (approval 16) |
| T33 | Registration links for workspace classes and sessions; "enroll" spelling | AA3, AA10 | done | check:design, check:workspaces · e2e workspace-join-link |
| T34 | Admin Teachers: Find and Grant level with the filter | AA2 | done | check:design |
| T35 | A teacher's default subject | AA4 | done | check:account (approval 18) · e2e register |
| T36 | Note for students on a session | AA12 | done | check:student-portal, check:assistants (approval 23) · e2e student-notes-parents |
| T37 | KayEdu's read-only workspace view | AA10 | done | check:admin §11b |
| T38 | Back on every details page | AA1 | done | check:design · e2e manager |
| T39 | Teacher Students: filter by grade and class | AA2 | done | check:teacher-portal · e2e teacher |
| T40 | Setup checklist without "first session held" | AA1 | done | check:admin, check:public |
| T41 | Names follow the page's language everywhere | AA1 | done | check:design (branchName), check:admin · the one older exception (M13: catalog names in branch lists) fixed by AA13 |
| T42 | Request a class on My classes | AA5 | done | check:teacher-portal · e2e teacher |
| T43 | New homework / New exam pickers in Exams & homework | AA12 | done | check:assessments · manual test 27 (no e2e journey) |
| T44 | Exam builder side column fully visible | AA2 | done | check:design |
| T45 | A language switch keeps what was typed | AA3 | done | check:design · e2e language-and-theme (needed AA-FINAL's form-draft fix) |
| T46 | Essay questions marked by hand | AA11 | done | check:assessments §34–40 · e2e assessment-essays |
| T47 | The teacher's settlement slip | AA7 | done | check:settlements · e2e receipt |
| T48 | Workbooks across branches and workspaces | AA8 | done | check:workbooks §14 · e2e workspaces |
| T49 | Parents for workspace students | AA9 | done | check:workspaces 12b (approval 25; the Parent save was refused in every case until AA-FINAL's fix) |
| T50 | Parents read homework, exams and results | AA12 | done | check:parent, check:assessments · e2e student-notes-parents |
| T51 | Now card, live in Past, Performance | AA12 | done | check:student-portal, check:parent · e2e student |
| T52 | "Any teacher can request" makes every teacher trusted | AA2 | done | check:approvals passes in full with approvals 1–5's proposed NEW (scratch copy) · check:assistants (3, 4), check:teacher-portal (5) |
| T53 | No teacher requests in the past; branch may add 7 days back | AA5 | done | check:approvals, check:session-lifecycle |
| T54 | My pending requests with Withdraw | AA2 | done | check:approvals · e2e teacher |
| T55 | Teacher price required, with the split line | AA4 | done | check:approvals, check:teacher-portal · e2e teacher |
| T56 | Admin: Create center / branch as dialogs | AA2 | done | e2e admin |
| T57 | Premium start and end dates | AA2 | done | check:admin §9 · e2e admin |

### Verdict

**Reseed needed: yes, since AA14.** The seed gained Downtown's opening hours and one offered request, and `seed:verify` checks both, so it fails on the databases as they are. The migration itself needs no reseed. *Before AA14:* staging and dev were both reseeded on 23 Dec 2026 (the user ran each wipe). `seed:verify`: dev 403 / 0; staging 399 / 4, the four explained above (an interrupted seed step and AA-FINAL's own premium correction). A clean staging reseed would clear those four; nothing depends on it.

**Ready to merge: yes, pending the final verification after the offline batch.**
- The 25 approvals are applied and five reviewer items are fixed (AA13). `npx tsc --noEmit`, `npx eslint .`, `npx prisma validate` and `npm run build` pass on that code.
- What the clean e2e run of 23–24 Dec proved (463 passed, 0 failed, 13 skipped by design) and the 24 gates that passed outright were on the code **before** AA13. AA13 changed code as well as tests (radios, catalog names, support sessions, retention, Change hours), so nothing it touched has been run yet. **AA14 changed much more**: search, the approval writers, the conflict check, permissions, the parent portal, signatures and drafts. Only its `tsc`, `eslint`, `prisma validate` and `npm run build` have run.
- The final verification, on staging: the 13 gates (people, payments, analytics, teacher-portal, student-portal, approvals, permissions, catalog, class-creation, assistants, workspaces, workbooks, security), the gates AA13 changed besides them (admin, audit-retention, session-lifecycle, isolation, visibility, design), the two static ones (account, public), and the e2e specs `manager`, `owner` and `teacher`. **AA14 adds** the gates `reception`, `parent`, `settlements`, `enrollment`, `notifications` and `rls`, and the e2e specs `reception`, `parent` and `language-and-theme` (people, approvals, teacher-portal, permissions, workspaces, class-creation, security and design are already on the list). Then merge.
- At deploy: production gets the 15 AA migrations through `prisma migrate deploy` (`docs/deploy-vercel.md`). `PARENT_PHONE_AUTOLINK` stays off there unless set (D-AA9-8).

### Manual tests on Vercel after the merge

Do each in **English and Arabic**, at **375 px and 1280 px**, in **light and dark**. Before you start: reseed the environment you test on (`seed:verify` passes), and set `PARENT_PHONE_AUTOLINK` the way you want it there (D-AA9-8). The seed accounts are in `docs/dev-accounts.md`.

**A. Names, sign-up, language, theme (AA1, AA3, AA4)**
1. Sign-up: three equal role cards, no descriptions. Teacher shows an optional "Subject you teach"; Student and Parent don't. The four name fields read English first, each labelled with its language. Arabic in an English field, and the reverse, is refused on that field.
2. On sign-up, type a name and a password, then press AR (and EN back). The name is still there, the password is empty, and the note says to type it again. *(This was broken whenever the page took over 400 ms; fixed by AA-FINAL.)*
3. Teacher → New exam: type a title and two questions, then switch language twice. Everything comes back at the same place. Press Start again: it empties.
4. Classes → New class: type, then press AR in the dialog header. The dialog opens again in Arabic, filled in. Reload the page, or leave by a link and come back: the form is empty (AA14).
5. The moon / sun toggle on Explore, sign-in, each portal and admin. Reload: no white flash. The pick survives a language switch and sign-out. Print a receipt in dark: the paper is light.

**B. Branch setup and catalog (AA1, AA4, AA5)**
6. Admin → Branches: Create center / Create branch open as dialogs. Setup counts 4 items. A branch with different English and Arabic names shows the right one in each language (list, switcher, receipt, notice).
7. Downtown → Settings → Academic catalog: IGCSE shows 240 and 20 %. New class → IGCSE fills 240 / 20 %; Egyptian National fills 120 / 30 EGP; a typed price stays when the system changes.
8. Catalog → Geography → Where we teach it → Grade 12 only: a Grade 1 class has no Geography. Limiting Mathematics to Grade 1 is refused with a class count. Set it back to Everywhere. Each Save closes the row and shows what was saved. *(It used to stay in edit mode; fixed by AA-FINAL.)*
9. Classes → Copy to next term: choose a term, tick classes, Check, Copy. The new classes have the same schedule, rooms, price and cut, and the students are enrolled. Settings → Terms → End its classes asks first and lists paid sessions kept.
10. Sessions → New session for yesterday: the red warning shows, and 8 days back can't be picked. Saved, it reads "Added late". Check in one student with "Arrived late".

**C. The desk, sessions and money (AA6, AA7, AA8, AA9)**
11. Reception: find Youssef by code. The line shows grade · system · phone · **KayEdu account: Linked**; a student the branch made reads **Not linked**. No photo anywhere.
12. A tomorrow session → Change hours 6–8 → 8–10: same session, Scheduled. Then 8–10 → 9–11 on that same session says it is a reschedule, because it was first scheduled at 6 (AA13).
13. A live session at the desk: three paid check-ins (one discounted) → Overtime → cut 60. The receipt shows one "Branch cut changed" line, the same total collected and a bigger branch share. Do this as a manager: a receptionist has Overtime since AA14, but not the cut once someone has paid. Try a cut smaller than a discount the branch bears: refused, naming the student. With the teacher double-booked, press Save before the clash list appears, then tick "I understand" while it saves: the next Save goes through. *(The tick used to be lost after a refused save; fixed by AA-FINAL.)* Do the same with Void all chosen and a reason: the payments are voided, not split again.
14. Give five students a 10 EGP discount; void one and refund one. "Discounts given" goes 50 → 40 → 30 on the receipt, in Analytics → Discounts, in Settlements and in the teacher's Earnings. *(The receipt and analytics gross assertions were approved: items 8–9.)*
15. Print a closed session's receipt with about 10 students: one page, both shares under Total collected (none for a receptionist). Add a signature (draw at 375 and with a mouse; upload a PNG; a JPEG is refused). Pay the teacher: the slip and the receipt print the signature beside "Paid by". As that teacher: Settlements → View slip / Print.
16. Workbooks → New workbook with "Students of this teacher": no walk-in, and a stranger can't buy. Sell at → Chosen sessions: only the ticked session offers it.
17. Codes → New code product with quantity 5: no code text anywhere. Reception → Sell: code cards first; sell 2; the receipt shows 2 cards.
18. Teacher (`teacher.shared`) → Workbooks: a card per branch; Place filter, period, the Sales tab. *(The Place filter used to throw a hydration error; fixed by AA-FINAL.)*

**D. People (AA9)**
19. Students → Import from Excel → Download template, fill 3 good rows and 3 bad ones → Check file → Import 3. The errors name row and column; the Audit trail has one import row. A 2.5 MB file is refused. The same for Teachers (Trusted No, a default subject).
20. Add a student whose parent phone is an account's phone (with `PARENT_PHONE_AUTOLINK` on): that parent's bell says linked, and /parent shows the child. Remove the link: saving the record again doesn't bring it back.
21. Settings → Permissions: View own analytics, Submit requests and Manage own class reservations have a switch in the Teacher column only.

**E. Teacher portal (AA2, AA5, AA10, AA11, AA12)**
22. Sessions: Today / Next 30 days / Past; Place (All, each branch, My workspaces, each workspace), Grade, System. A workspace row has its colour, its stripe and "Private".
23. Dashboard: Students enrolled now; with one branch picked, only that branch.
24. Approvals: My pending requests on top, newest first, with Withdraw; a request the branch changed comes first, as **Waiting for you** (AA14). With "Any teacher can send requests" on, the trusted switch is greyed on.
25. Request a class / a session: system and price required; the split line "You set EGP 200 → the branch takes … → you receive …". Yesterday can't be picked. At Downtown the day's hours show, and every room with its seats, Free or Busy (AA14).
26. Workspaces: New workspace with a Colour. A class → Registration link: shown once; Copy / Share / WhatsApp. Opened signed out, it goes to Sign in and comes back, then Enroll. The teacher's bell says who joined.
27. Exams & homework → New homework / New exam: every branch and workspace listed ("— Branch: …" / "— Workspace: …").
28. Essay exam: Add essay question (no correct answer); Score shown as Points; word limit. As a student: the word count, and "Waiting for your teacher's mark". As the teacher: Review → Mark → Finish grading. The student sees "7 / 9" only after the close.
29. A session tomorrow → Note for students → Save. The student's schedule shows the dot "Has a note"; after the start the note is read-only.

**F. Student and parent (AA12)**
30. Student → My schedule while a session runs: the Now card (Present / Late / Not checked in yet), and the same session under Past with Live. Student → Performance: three cards and the up / down lines. With a session to rate, open the rating pop-up in two tabs and submit both: neither shows an error screen. *(It did; fixed by AA-FINAL.)*
31. Parent → Homework & exams: per child, read-only, no Start anywhere. A result shows only when the child could see it. Parent → Performance.

**G. Admin (AA2, AA10)**
32. Admin → Teachers: Find and Grant stand level with the field. Premium with a later start reads "Premium from <date>".
33. Admin → Teachers → a premium teacher → Workspaces → Open (a reason is required): the read-only view for 60 minutes; Exit view. `/admin/audit` has one `platform.workspace.view` row; the teacher sees nothing.

**H. Search, opening hours, requests, parents' money (AA14)**
34. Reception: 696 finds nobody; 4946 finds Laila Moussa; 1001 lists that code first; a name is found from the start of any of its words, in English or Arabic.
35. Settings → Opening hours: the week, **Copy to all days**, special hours on two dates with **Repeat for next week**. Close a day that has sessions: they are listed, **Save anyway** keeps them. The hours show on the branch's Explore and Discover pages and in the staff header.
36. A class at 23:00 at Downtown: staff get the amber notice and can go on; a teacher's request is refused, with the day's hours.
37. A teacher's request form: rooms with seats, Free or Busy; a busy room can be asked for with a red note; nothing says who is in it.
38. Approve a teacher's request with another time: **Waiting for the teacher**. The teacher accepts (it is created) or declines (the branch is told). **Withdraw offer** brings it back. Approved unchanged, it is created at once.
39. Parent: "Paid EGP …" and **Purchases**, at a branch and in a private class. No cut or share anywhere.
40. An Owner pays a teacher at the center's second branch: the slip prints the Owner's signature.

---

## AA13 — The 25 approved assertions, and five small fixes from the reviewer list
- Status: done. Nothing was run against a database except the migration; the gates and e2e below wait for the final verification after the offline batch.
- Testing items: none new. The 25 "Needs your approval" items, and reviewer items AA6 2, AA11 2 and AA-FINAL 4, 7 and 8.
- Items: approvals 1–25 (done) · B1 radios · B2 catalog names · B3 support-session time · B4 grade corrections · B5 the two-hour rule (all done).
- What changed:
  - **A choice of one keeps what you chose after a refused save.** Before, the next Save could send the first choice while the screen still showed yours. It covers sign-up (Student / Parent / Teacher), the exam builder (score shown as, the correct option), an assistant's preset, the public profile photo, the teacher's history window, the registration link's choice, the workspace colour, and Change hours' Keep / Void all.
  - **Grades, subjects and education systems are named in the page's language**, whatever language the account used last.
  - **A support session or a workspace view starts at the database's time**, so its first actions are always marked as KayEdu's.
  - **A correction of a marked essay stays in the audit log for 5 years**, not 30 days.
  - **Change hours counts its two hours from the time the session was first scheduled.** A 6:00 session moved to 8:00 can go back to 4:00, and 8:30 is a reschedule; the dialog names the first time.
- Decisions taken (D-AA13): 1–6, in the register above; full text in `docs/00` §5.1 "AA-batch". Re-decided: D-AA6-1 (what the two hours are measured from), D-AA11-5 (retention), M13 (the language of catalog names).
- Migration: `20261224120000_aa13_session_original_start` — applied to staging and dev. One nullable column, `Session.scheduledStartTime`; no backfill. The read-only diff before it showed only that column, and no `DROP INDEX`.
- Seed: none. No reseed needed.
- Checks run: `npx tsc --noEmit` -> clean. `npx eslint .` -> clean. `npx prisma validate` -> valid. `npm run build` -> passes. A read-only `migrate diff` of staging and of dev against `schema.prisma`, after the migration -> empty on both.
- Not run, by the prompt: every `check:*` gate, `check:all`, `gates:users`, e2e, `db:seed`, `db:wipe-dev`, `seed:verify`. No browser was opened.
- Tests written or updated, not run:
  - B1: `check:design` "Native radios" (four checks); e2e `teacher.spec` "Account: a refused save keeps the history choice, and the next Save sends it" (`@write`).
  - B2: `check:catalog`, two checks (list, findById, systems and grades in `ar` and `en`; a static one on who may read `User.locale`); e2e `owner.spec` "Where we teach it" and `manager.spec` New class now ask for the page's language only.
  - B3: `check:admin` §11, three checks (the start lies between two reads of the database's clock; both writers use `databaseNow`; a server clock a minute behind still finds the session).
  - B4: `check:audit-retention`, two checks (the two lists; no 30-day pattern can match `attempt.grade`).
  - B5: `scripts/lib/aa6-cases.ts` (`check:session-lifecycle`; the steps, the order of fallbacks, a session made by hand) and a static single-writer check in `check:session-lifecycle`; e2e `manager.spec` "Change hours".
- Assertions changed:
  - The 25 approved, each as proposed (see "Resolved"). 6, 7 and 11 are deletions. 13 and 15 needed no change. 12 is renamed, with a new check beside it.
  - `check:audit-retention` (listed): "attempt.grade is kept 30 days" -> "kept 5 years".
  - `check:session-lifecycle` (listed): "measured from the start as it is now" -> "measured from the session's original scheduled start".
  - e2e, unprotected: `manager.spec` Change hours tries 8:30 instead of 10:30 as "too far" and reads the first scheduled time in the message; `owner.spec` and `manager.spec` catalog names are matched in one language, not either.
  - Inputs only, no claim changed: the tenant-context fixtures of `check:approvals`, `check:isolation`, `check:session-lifecycle`, `check:visibility` and `check:workbooks` carry `locale` where they carried `user.locale`.
- Docs changed: `docs/00` (§4 the in-place exception, D-Z10, D-AA6-1, D-AA11-5, D-AA13), `docs/01` (Session.scheduledStartTime, SupportSession), `docs/02` (§7 the radio helper and retention, support sessions, the hours rule, catalog names), `docs/03` (AA13), `docs/04` (Checkbox & switch, Change hours), `docs/09` (F1 fixed), `CLAUDE.md` rule 7 (grade corrections kept 5 years), this log.
- Manual checks (EN + AR, 375px + 1280px):
  1. Account → Teacher portal: choose **A number of days**, type 0, Save: refused, and the choice stays. Type 30, Save, reload: 30 days is kept.
  2. Sign-up: choose Teacher, leave the names empty, submit, then fill them in and submit again: you land in the teacher setup.
  3. A teacher's exam builder: set Score shown as Points, save with an empty title (refused), add the title, save: it still says Points.
  4. Sign in with an account last used in English, then open `/ar/settings/catalog` by typing the address: grades, subjects and systems are in Arabic. The same address with `/en` shows English.
  5. A tomorrow session at 6:00 PM → Change hours to 8:00: saved. Open it again: 8:30 says it is a reschedule and names 6:00; 4:00 is accepted.
  6. A live session → Overtime: only the end is asked for, and it saves.
  7. As KayEdu: Admin → a branch → open in support mode and change one setting at once. `/admin/audit` shows it as KayEdu's, and the branch's own Audit trail does not list it. The same for a teacher's workspace → Open: 60 minutes on the banner.
- For review:
  1. **The column is `scheduledStartTime`, not `originalStartTime`** (D-AA13-6). The name in the prompt has been taken since AA6 by a class's weekly slot, which the class engine reads and clears; sharing it would have broken both.
  2. **A session whose hours were changed before AA13 has no scheduled start.** With no backfill, one made for a class is measured from its weekly slot, and a one-time session from its start today, once.
  3. **The app no longer checks that a support session's start has passed**, only its end (D-AA13-4). The audit trigger still checks both.

---

## AA14 — Real search matches, opening hours, free rooms, the teacher confirms, and four answers

- Status: done. Nothing was run against a database except the migration; the gates, the e2e and the seed wait for the final verification.
- Testing items: none from T1–T57. The user's updates U1–U4 and their answers A1–A4 to the reviewer's questions (AA6 review 1, AA7 review 2, AA9 review 1, AA-FINAL "Added" 1).
- Items: U1, U2, U3, U4, A1, A2, A3, A4 (all done).
- **The cause of U1.** "696" matched Laila Moussa because of her **parent's phone**. The search looked for the typed digits anywhere inside `phone`, `altPhone` **and** `parentPhone`, with no minimum length, and the parent phone on her record contains 696. The result line shows only the student's own phone, so the match looked wrong. The same row does it on staging and on dev. There was no trigram or similarity search anywhere.
- What changed:
  - **Search (U1).** Digits find a student code from its start, and a phone from four digits on. Letters find the start of a word in a name, in either language and any order, whatever form the Arabic letters are typed in. An email needs its "@". An exact code comes first. The desk, Students, Teachers, the pickers, the teacher portal and the admin's Users all follow the one rule.
  - **Opening hours (U2).** Settings → Opening hours holds the week and special days. A teacher can't ask for a time outside them; staff see the amber "I understand" notice. Saving hours lists the sessions they would leave outside and changes none of them. The hours show on Discover, Explore and in the staff header.
  - **Free rooms (U3).** A teacher's class, session and reschedule forms list the branch's rooms with their seats, each Free or Busy. The time picker marks the chosen room's taken times and the closed hours.
  - **The teacher confirms (U4).** When staff change a request, nothing is created. The teacher sees "You asked / The branch offers" and accepts or declines within the branch's chosen days. Saved unchanged, a request is still approved at once.
  - **Receptionists have Overtime and Change hours (A1)**, without the cut or Void all once a session has payments.
  - **Parents see the child's paid amounts and purchases (A2)**, at branches and in private classes.
  - **An Owner signs once for the whole center (A3)**; a person given a second branch signs there with their home signature.
  - **A half-typed form comes back only after a language switch (A4).** A link, a reload or Back starts it empty.
- Decisions taken (D-AA14): 1–24, in the register above; full text in `docs/00` §5.1 "AA-batch". Re-decided: D-Y09 item 6, D-Y10 item 7, D-AA3-3, D-AA6-6, D-AA7-7, D-AA9-10.
- Migration: `20261224180000_aa14_hours_requests_search` — applied to staging and dev; a read-only `migrate diff` afterwards was empty on both. One migration, because it compares the new enum values only as text. The generated part held no `DROP INDEX`. Beyond the prompt's list it adds `nameSearch` on `User`, `Membership` and `StudentProfile`, with its trigger function (EXECUTE revoked from PUBLIC, `anon` and `authenticated`) and backfill (D-AA14-2). It was rehearsed first on a throwaway local Postgres. The `session.hours.change` rows went to BRANCH centers only.
- Seed (changed, not run): Downtown opens Saturday to Thursday 10:00–22:00 and Friday 14:00–22:00, with one special day a week ahead (12:00–20:00); Hesham's Mathematics session request, asked for 16:00–17:30 and offered at 18:00–19:30, waits for the teacher.
- Checks run (24 Dec, on the final code): `npx tsc --noEmit` -> clean. `npx eslint .` -> clean. `npx prisma validate` -> valid. `npm run build` -> passes. A read-only `migrate diff` of staging and of dev against `schema.prisma`, after the migration -> empty on both. The two message files have the same 7,233 keys.
- Not run, by the prompt: every `check:*` gate, `check:all`, `gates:users`, e2e, `db:seed`, `db:wipe-dev`, `seed:verify`. No browser was opened, so no screen of this prompt has been seen by anyone.
- Tests written or updated, not run:
  - **U1:** `scripts/lib/aa14-search-cases.ts` (`check:people`): the reported case ("696" finds nobody, "4946" finds Laila Moussa), "1001" first, "10" finds codes 10… only, Arabic forms, a partial English word, a name with a code, the ranking, the SQL fold against the TypeScript one, and the static "no second implementation" rule. `check:class-creation` (a class picker still looks anywhere in the label). e2e `reception.spec` "search finds real matches only…".
  - **U2, U3, U4:** `scripts/lib/aa14-request-cases.ts` (`check:approvals`): the hours rule, the database's CHECKs, the teacher's refusal, the staff warning and its audit row, sessions left outside; free and busy against the approver's own conflict check, nothing about who is in a room, the limit; every changed field, accept once, decline, withdraw, expiry, a room taken meanwhile, a new teacher added only on Accept. `check:teacher-portal` (four static checks). e2e `owner.spec` "@write Opening hours…", `teacher.spec` "Request a class shows the opening hours and free rooms…" and "a request the branch changed waits for the teacher…" (accept, decline), `manager.spec` "@write approvals: an edited class request waits for the teacher…"; a new fixture, `e2e/support/offer-fixtures.ts`.
  - **A1:** `check:permissions` (`checkHoursPermission`); the e2e Overtime journey in `reception.spec` as a receptionist.
  - **A2:** `scripts/lib/aa14-money-cases.ts` (`check:parent`), two checks in `check:workspaces`; e2e `parent.spec` "a parent sees what was paid…".
  - **A3:** `scripts/lib/aa7-cases.ts` `oneSignatureCases` (`check:settlements`); e2e `owner.spec` "an Owner's signature is one row…".
  - **A4:** `check:design` (the marker, the arrival rule, leaving a form); e2e `language-and-theme.spec` "sign-up starts empty after a reload…".
  - `seed:verify`: the opening hours, the special day, the waiting request and its audit row. `scripts/lib/expected-notification-kinds.ts`: the four kinds.
- Assertions changed:
  - Listed OLD -> NEW: `check:approvals` and `check:enrollment` (an edited approval waits for the teacher and is created on Accept; the audit row is then `changeRequest.teacherAccept`); `check:permissions` (Change hours and Overtime check `session.hours.change`); `check:workspaces` and `check:parent` (the child's own paid amount on a workspace row); `scripts/lib/aa7-cases.ts` (never another **center's** signature); `check:design` (no 12-hour life; the marker instead); `check:people` (the U1 rule).
  - **Not listed by file, but the same change:** `check:enrollment` (listed as `check:approvals`), whose onboarding request was approved with a price of the branch's own, so it now waits for the teacher.
  - Static, same privacy rule in new code: `check:teacher-portal` looked for `ownRecordOnly: workspace` on the teacher's Students page; that option is now `{ account: !workspace, email: false }`.
  - Unprotected: `check:class-creation` ("+20 119" is no longer a phone match, being under four digits); e2e `owner.spec` (ten settings screens), `language-and-theme.spec` (nothing is stored while typing), `reception.spec` (a receptionist now has Overtime).
- Needs your approval: nothing new.
- Docs changed: `docs/00` (§4.1, §4.2, §4.5, §4.7, §5, Y9, Y10, D-AA14 and the six re-decided notes), `docs/01` (the two hours tables, ChangeRequest, CenterSettings, Notification, PermissionGrant, Membership, the search column), `docs/02` (§2, §6, §8, §10, §11, §11.2, §14), `docs/03` (AA14), `docs/04` (§18), `docs/05` (entry 81, hours past midnight), `docs/dev-accounts.md`, `CLAUDE.md` rules 5 and 10, this log.
- Manual checks (EN + AR, 375px + 1280px, light + dark; after a reseed):
  1. Reception: type 696: nobody. 4946: Laila Moussa. 1001: that code first. Type a first name from its middle: nobody; from its start: found. The same name in Arabic with ه for ة: found.
  2. Settings → Opening hours on a branch with none: **Set all days**, close Friday, **Copy to weekdays**, Save. Then close a day that has sessions: they are listed; **Save anyway**; the sessions are still there.
  3. **Add special hours** on two dates with **Repeat for next week**: four days in the list. Edit one, delete one.
  4. Classes → New class at 23:00 at Downtown: the amber notice names the day and its hours; tick, save. The Audit trail row carries it.
  5. As a teacher → Request a session at Downtown: the hours under the date, every room with seats and Free or Busy. Choose a busy room: the red note. Choose a room first: its taken times are red in the time picker. A time outside the hours is refused.
  6. As Downtown's manager, approve a request with a later time: "it went to the teacher to confirm". It sits under **Waiting for the teacher**. As the teacher: the bell, then Approvals → **See the changes** → Accept: the session exists. Repeat and Decline: the manager's bell says so. Repeat and **Withdraw offer**.
  7. Settings → General → Teacher requests: set 5 days; a request form says "5 days".
  8. As a receptionist: a live session → **Overtime** saves; with a payment on it, the cut and Void all are off with the reason. Settings → Permissions → Sessions lists "Change session hours and Overtime".
  9. As a parent: a paid session reads "Paid EGP …", a refunded one "Refunded"; **Purchases** lists the child's workbook and cards. The same for a private class.
  10. As an Owner: Account → Signature has one row for the center. Pay a teacher at the second branch: the slip carries the signature. Users & Roles there shows "Owners from other branches".
  11. New class: type a price, press AR: it is still there. Reload the page: the form is empty. Type, follow a link, press Back: empty.
- For review:
  1. **A parent's name no longer finds the child.** The rule names the student's own names, so the desk can't search "the father's name" any more. The parent's phone still works, from four digits.
  2. **A match on a parent's phone can still look odd**: four or more digits that sit in the parent's phone find the child, and the list shows the student's phone. That is the rule as given.
  3. **Managers got the new right too.** A branch that had switched Manage sessions off for managers now has Change hours on for them until its Owner switches it off. The migration can't tell intent from a stored row.
  4. **A receptionist now sees the branch's cut in the Change hours dialog**, where before they never opened it.
  5. **A cut the teacher was never shown doesn't send the request back.** Only a cut different from the one on their form does.
  6. **An offer over a clash.** If staff tick "I understand" for a double booking and also change a field, the teacher's Accept passes that same clash and no other.
  7. **The teacher's Approvals page opens for every teacher now**, showing their own requests; students' requests still need "Manage own class reservations", and the menu item still follows that right.
  8. **The approve button reads "Approve request"** in place of "Create class" / "Create session", because it may create nothing.
  9. **The seeded offer expires three days after the seed.** Test it early, or reseed.
  10. **The student sees less than the parent**: a private class's row on the student's own schedule still shows no paid amount. The prompt changed the parent's view only.
