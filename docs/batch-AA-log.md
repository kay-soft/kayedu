# Batch AA — testing round of 15 Dec 2026

- Date: 15 Dec 2026
- Branch: dev

The AA-batch implements the 57 items (T1–T57) from the testing round of 15 Dec 2026. Every prompt reads `docs/batch-AA-rules.md` first, appends its own section at the end of this log using the template below, and updates its row in "Summary" and its items' Status in "Items". Decisions are recorded as D-AA<n>-<k>, here (the register) and in `docs/00-master-product-spec.md` §5.1 "AA-batch".

## Summary

| Prompt | Items | What changed (one line) | Migration | Assertions changed | Status |
|---|---|---|---|---|---|
| AA1 | T2 T6 T9 T10 T12 T14 T15 T16 T23 T27 T38 T40 T41 | — | — | — | pending |
| AA2 | T30 T31 T34 T39 T44 T52 T54 T56 T57 | — | — | — | pending |
| AA3 | T19 T33(spelling) T45 | — | — | — | pending |
| AA4 | T11 T20 T35 T55 | — | — | — | pending |
| AA5 | T4 T13 T42 T53 | — | — | — | pending |
| AA6 | T17 T21 | — | — | — | pending |
| AA7 | T18 T22 T29 T47 | — | — | — | pending |
| AA8 | T24 T25 T26 T28 T48 | — | — | — | pending |
| AA9 | T1 T3 T5 T7 T8 T49 | — | — | — | pending |
| AA10 | T32 T33(links) T37 | — | — | — | pending |
| AA11 | T46 | — | — | — | pending |
| AA12 | T36 T43 T50 T51 | — | — | — | pending |
| AA-FINAL | — (gates and e2e) | — | — | — | pending |

## Items

The user's wording, copied word for word (nothing fixed).

| # | Item | Prompt | Status |
|---|---|---|---|
| T1 | in reception desk when entering a code show the grade as well and the phone number and is registered to kayedu or not that means if he used his account and registered and there is a connected user to this student not just student on my dashboard and pre made by center only, also add this info to students details tab when inside student. | AA9 | pending |
| T2 | in all pages that require entering name make the first one (english) and second one (arabic) because it only shows right now first name without arabic next to it and second one is name (english) i don't want that i want english first then arabic and having arabic next to it, and make sure that he entered the english in english one make validations and so on for arabic and also after the first name center name we have the second name not showing branch name i didn't understand it till i tried it make sure to show that its branch name not name only and make sure to update all names english first then arabic and show (english) and (arabic) next to them | AA1 | pending |
| T3 | add import from excel to import a template to add teachers, and another one for students with all the needed data for their profiles only without classes and so on | AA9 | pending |
| T4 | add button inside teacher details classes card to add class which opens a pop up to add class to this teacher while he is chosen and can not be changed in it | AA5 | pending |
| T5 | View own analytics for permissions of center should be for teacher only right and other roles disbaled since what own analytics will they see? if so not needed remove it from them same as submit class/session requests also manage own class reservation | AA9 | pending |
| T6 | in registeration remove the desciprtion under student and parent and teacher keep them alligned and same size | AA1 | pending |
| T7 | remove that student have profile photo and remove it from student tab | AA9 | pending |
| T8 | when i entered a student, and added phone number of a parent if the parent has account associated with this phone number link him instantly to his child without having to link with code, and if he doesn't have account and he makes it afterwards then also make the account automatically have parent role associated with his child and if the student doesn't have account make sure if he makes account will the parent link or not yet the student must have account? and when the student makes account make sure to link the parent if he didn't get linked when the student didn't have account yet. | AA9 | pending |
| T9 | don't show to the center notifications that student signed up and linked only show to student and parent | AA1 | pending |
| T10 | add option to delete notification, also the notification pop ups that show with dismiss button make them disappear after a bit if im not standing at them with the cursor | AA1 | pending |
| T11 | make grades in global catalog add to all education systems not grade for a single educational system like i want to have from grade 1 to 12 in all 3 of the educational systems and also when adding new center make it have the 12 grades by default, and make me choose class educational type that would differ classes from each other not using the grade educational type, also make the student choose his educational system while registring and the ability to change it and while entering the student as new student in center or so on choose his educational system and sessions as well and make the subjects by default available in all edu systems and centers can manage them by setting them to grades or edu systems or so on. | AA4 | pending |
| T12 | while making new class when choosing term make the start date today not behind so it doesn't add sessions in the past for no reason and begin sessions from the date it should start for example Friday is next Friday next session it doesn't do that already but i want the default start to be today anyways while making new session after choosing semester | AA1 | pending |
| T13 | add option in classes tab to bulk add classes to second term for example if i choose 15 classes at semester 1 and then the semester is almost about to end or so on i can go to this setting or button to choose classes which are going to be in second semester as well so i don't have to add new classes for each one and also transfer the students to the next class not empty, and keep the old classes active till the term ends and when second term begins add option for them in terms tab to inactive all classes or sessions in first term so it stops them whenever needed | AA5 | pending |
| T14 | when selecting allow more student than the room holds automatically make maximum students 0 when means unlimited while making new class | AA1 | pending |
| T15 | in sessions and any other filters choosing dates when i choose date for example 1/12 to 10/12 and then apply it works fine but then when i make the same filter which is from 1/12 to 10/12 change to 12/12 to 30/12 for example it doesn't change i have to reset the filter then make another filter its in sessions tab make sure its not in other tabs as well and fix it globally if it has same issue | AA1 | pending |
| T16 | remove show moved sessions button in sessions tab and make it default on | AA1 | pending |
| T17 | when rescheduling a session make it so that if i edit the session to be earlier or after 2 hours so + or - 2 hours it shows warning showing do you want to void all the students that paid if clicked then void all the payments and make the new session without having payments, and make another button in the pop up that will show up after clicking save new time which is to transfer students with their payments to that new time the ones who registered for the session, show this as pop up message with red warning as its important, but other than that if rescheduling to new day for example or more than 2 hours then we have to void them first or refund if there was payment made by students also make sure this change in the 2 hours mark doesn't close the session and point it as rescheduled just edit its hours in the same session in case it was in the 2 hours period not a day reschedule or more than 2 hours, and the 2 hours should check the start time of both only so for example if it was from 6 to 8 then it became 8 to 10 or 4 to 6 then fine more than that no. | AA6 | pending |
| T18 | receipt is soo long in sessions, only make the normal page of receipt including the total collected and branch share and summary of discounts and students who attended in small text and include to the student that he bought the workbook without so much pages and details of info of discounts and students and audit of what happened only should the ones i switched from present to absent or if i made refund or void only all in preferably 1 page or 2 maximum | AA7 | pending |
| T19 | add dark mode for the whole system next to ar/en toggle white and dark | AA3 | pending |
| T20 | when making new class make it check for the academic catalog price to add the default price of it in the share when making new class, also the one in general settings Default branch cut remove it completely and make me able to edit the academic catalog price either percentage or fixed price for both which defaults in making new session or class when choosing the academic system depending on the chosen price fixed or percentage from settings, and make sure when teacher request class or session to show the price the center has default for his academic system chosen so he sets correct price and know how much the center will take from the price he sets for this class or session. | AA4 | pending |
| T21 | i want to add something new in reception desk add a new button under end session if the teacher went on for like extra hour to click on that overtime button to add that it extended for extra hour and that branch cut which was for example 40 to edit it to be 60 for example which updates the cut from the receipt for this session only, also add in sessions tab when inside a single session a new button next to reschedule to change hours for example if a teacher called that next session will be 3 hours not 2 so i change it to be from 7 to 10 not 7 to 9 and change the branch cut as well for this session, but it shouldn't change the session all of it just a change of hours like the overtime we do in the reception desk for the same session unlike reschedule where it makes a new session and make this rescheduled | AA6 | pending |
| T22 | in the receipt inside session details i want after total collected at the end of it to have teacher share as well under it and branch share after discounts, also i did refund and void the void removed the discound that was gived, but refund didn't and kept the discount why is that like i gave 10 egp discount for 5 students 3 of them stayed attended and 1 voided and 1 refunded the discount was 40egp and the voided one did get removed but the refunded one didn't can you tell me why and why would we need void and refund why not only 1 of them explain void and refund | AA7 | pending |
| T23 | add arabic name for categories in expenses not english only | AA1 | pending |
| T24 | make in workbooks who can buy anyone or the class's student remove this class students only, like i want anyone to buy or the second option anyone enrolled or attended to this teacher before or in the current session | AA8 | pending |
| T25 | make codes like workbooks its physical qr code for example i have in my own hands to sell not a code entered or a file given to someone it should work like workbooks not by adding code or uploading files and i have quantity given to me physical bought or still to be settled its just different than workbooks as its like code cards i sell to students not a workbook and isn't linked to sessions or so on like workbooks | AA8 | pending |
| T26 | make workbook able to assign to certian session only not just class overall like can be sold in a certian session/multiple sessions not overall in class in like after 4 weeks i still see it is wrong make me able to assign it to session specific and also have the ability to leave it as class only without assigning it is fine. | AA8 | pending |
| T27 | in audit trail make me filter by users of the center as like recepioniests and so on not teachers remove teachers from the filter by who in center | AA1 | pending |
| T28 | when adding new codes to sell, add the quantity as well so i can add quantity overall while adding it without having to go inside of it | AA8 | pending |
| T29 | add digital signature in users tab to each user when finishing settlement from his device his digital signature adds to the paid by (signature) by default or empty if he doesn't have one, and leave teacher empty to do by hand if needed, i want the receipt of session to be simple like that not so many pages and details make it way smaller like this | AA7 | pending |
| T30 | okay now im teacher portal and here is the edits i want beginning from now, first i want in sessions to have filter by upcoming this month not upcoming only because we said we will have the upcoming till month ahead only not the end of the month be careful | AA2 | pending |
| T31 | also add to the teacher dashboard his students how many enrolled right now not attended only or previous enroll and class is over enrolled currently only | AA2 | pending |
| T32 | add in sessions tab of teacher to filter by center or his private classes if he is premium and filter by grade and if choosen all show all his sessions either his private workspace ones or the center ones in the sessions tab, and link the workspace to the calendar and so on and make him while creating a workspace to give it a color to differentiate them, also give him little warning while creating a class or session if its conflicting with a current session or class he has in a different center or so on in his calendar that he can proceed but just a little warning while creaing a private workspace session or class thats conflicting | AA10 | pending |
| T33 | when making a premium session make me have a link for the premium session or class that i make that i can send to my students overall so if it was session link they become as students in it but still not paid its just like registration for the session or class depending on what link i sent, session or class, and if class make student decide if its one time or enrollement and change the word enrol or enrolment in the whole website to enroll and enrollment i want it with double l | AA3 (spelling), AA10 (links) | pending |
| T34 | in teachers tab in admin portal the extend and find button are not next to the filter tab make it next to it same level of height | AA2 | pending |
| T35 | make teachers while registring or in his profile setting to choose default subject that he gives, when making new class or session its choosen by default but can be changed | AA4 | pending |
| T36 | make inside session details in note make the note for students not branch so that students can see that i've written in the note and only for next sessions like i can write in the note there is exam in the next session and the note doesn't change and gets closed when the session starts and will be read only after session starts, and the students will have like a mark on their sessions tab that marks that this session has a note you can click on the session to see the note written but not a notification or so on just a mark or a dot on the session repersenting there is a note but homeworks and exams give notifications for students that there is exam upcoming or homework if it isn't made | AA12 | pending |
| T37 | give the admin access to see the private premium teacher workspaces without them knowing by accessing it in teachers tab so i can see his work space with its details and don't add it in audit trails and anything the admin does shouldn't show in any audit trail for center owners or teachers or so on just us admin see it | AA10 | pending |
| T38 | in students details tab in teacher portal add back button same as sessions and so on any tab make sure in the details of them there is back button in workspace as well and classes and so on all roles pages as well | AA1 | pending |
| T39 | add in teacher portal studnets tab filter by grade and filter by class as well as which students are in this class that i give either private or normal in center | AA2 | pending |
| T40 | in the setup of center remove the last one which is hold a session for it to show in explore remove that from the setup make it when i make it active to show always without having to complete the setup stuff only from center settings control it shows or not | AA1 | pending |
| T41 | make sure when i switch langauge to arabic to show everything in arabic that have arabic name like center names or student names or teachers and so on in any portal because right now in branches page of admin if im in english i see arabic names and english names and when i switch to arabic  nothing changes | AA1 | pending |
| T42 | add request class like the request session available in sessions tab make one for request class in classes tab of teacher portal with pop up and choosing center and so on | AA5 | pending |
| T43 | in exmas and homework add new button for new homework i don't have to add it from sessions tab i can select session from here the exams and home work tab to add homework by selecting which class session i want the homework for it to be, and next to each class or session while adding exam or homework show more info about it like this class from which center or private workspace and so on open all of them available | AA12 | pending |
| T44 | in making new exam the area on the right showing ready to publish is not showing fully i have to zoom out to see it fully fix it because the pop up publish and save is draft is on top of it i have to scroll all the way down to see it fully or at least make it more good while scrolling like to show good | AA2 | pending |
| T45 | make sure when changing to arabic or english while in any mode to not reset the page and refresh and remove all the data i entered because i was making a long exam and when i switched to arabic it deleted all the data i had entered because it refreshed make sure that doesn't happen in any page again every and make the toggle update in frontend not requiring refresh | AA3 | pending |
| T46 | make sure homework and exams can have essay questions not only choose from multiple choices and these can not make the exam auto score or see correct answers and the teacher while making exam doesn't have to add correct answer for the essay questions, but when the teachers wants to review exam submits or homeworks he goes in and gives mark for the questions and the teacher while making exams should choose if he want it 100% based exam or homeworks which sees perecentage of the exam solved or homework or points based on how many correct answers he gives to the homework or exam so if it has essay questions the teacher or assistant will review it and gives marks for the qeustions and can give for essay questions multiple points like 1 essay can be equivelent to 5 points for example and can give 3/5 for that questions and so on at the end he has the option while making the exam or homework as we said to make it point based or percentage based, and the limit for the essay answer is default in the exam header that the teacher can it it can hold how many words the essay quesitons make it default for now 200 and he can change it but for the whole exam answers not for every question to edit it just header number for all essay. | AA11 | pending |
| T47 | make me able to see the settlements recipect preview and print if i want from my settlements as teacher | AA7 | pending |
| T48 | make the workbook also hold the workspace workbooks sold and anayltics and so on should see and have workspace money and analytics and so on it should be global | AA8 | pending |
| T49 | make me connect student parent to workspace studnets as well like parents can see their child workspace sessions and so on as well and teacher is able to connect parent if he wants because currently adding a student to a workspace doesn't have parent info | AA9 | pending |
| T50 | as a parent i want to be able to see my child homeworks and exams and track his results and attendances make sure i have access to his homeworks and exams and results but i can't do it for them just check results | AA12 | pending |
| T51 | in my schedule as student or parent watching his student i want to show the current session is he present in it or not and if a session ends earlier than when it should end it should show in past sessions because i can't see live sessions anywhere other than calendar its not showing in upcoming or past at least make it show in past even if its live and his status, and also make like a tab to show summary or his last 10 sessions overall and last 5 exams and last 5 homeworks and his results and avg results and comparsion to the last 5 before them for the student and parent to access this tab to see the son performance | AA12 | pending |
| T52 | if i have the general setting on Teacher requests — Who can ask this branch for a new class or session. Any teacher can send class and session requests — then by default any teacher i have off or on as trusted should automatically have it as read only not a toggle since any teacher can request anyways until its turned off then we can toggle again the trusted teacher part, but if i have it off keep it as read only even if its off or on and let him able to request | AA2 | pending |
| T53 | make teacher can not request sessions in a previous date or time like i can't request a session yesterday or in today in a date already past, but make the center able to do such thing normally but with a warning like for example they can add a session for yesterday that they forgot to add or the system was down so they can add students and their payments and the session in old date but all with warning other than that don't | AA5 | pending |
| T54 | in the approvals tab of teacher show the pending requests i made so i can cancel them if i want | AA2 | pending |
| T55 | make me required to set price for the session as teacher that the price for example 200 and when the center approves it it adds the share or cut of center which is for example 50 so the teacher will take 150, make it required when making new class or session to add the price as teacher | AA4 | pending |
| T56 | in admin portal branches page i want the create branch or create center as buttons to open a pop up external but the main page shows the branches at the bottom but these keep them as buttons next to centers and branch limits | AA2 | pending |
| T57 | add in teachers area to add start date for the premium and end date. | AA2 | pending |

## Decisions register

One line per decision (D-AA<n>-<k>), appended by each prompt; the full text is in the prompt's own section and in `docs/00-master-product-spec.md` §5.1 "AA-batch".

## Needs your approval

Protected assertions (money, permissions, tenant isolation, reveal rules, audit content) a prompt's change made stale but which it was not given as OLD -> NEW: file, test, old text, proposed new text, and why.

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
