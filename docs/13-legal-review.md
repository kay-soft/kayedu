# KayEdu: what the lawyer needs to know

- **Date:** 25 December 2026. **Status:** open. No lawyer has read any of this yet.
- **Who this is for:** the lawyer, and the founders who will brief them.
- **What it is:** what KayEdu keeps, who sees it, which companies hold it, and the questions we need answered. It describes the app as it works today.
- **What it is not:** legal advice, or a claim that KayEdu follows any law. The texts at `/terms` and `/privacy` are **drafts written by the KayEdu team**. Both pages say "Draft, under legal review".

## 1. What KayEdu is

Education centers in Egypt use KayEdu to run their branches: classes, attendance, payments, exams and what each teacher is owed. Students, parents and teachers have their own accounts. A teacher can also run a **private workspace**, with their own students and no center.

- Most students are under 18, and some are under 15.
- **KayEdu records payments. It never takes, moves or holds money.** Families pay the branch or the teacher directly.
- Each branch keeps its own record of a person. One branch cannot see another's.

## 2. What is kept

Everything below is in the database (Supabase) unless the last column says otherwise.

| Whose | What | Who types it | Kept elsewhere too |
|---|---|---|---|
| Everyone with an account | Name in English and Arabic, email, mobile number, language, light or dark, the view they open first | The person; a branch, for a person it registers | |
| Everyone with an account | Password, stored so that nobody can read it; sign-in times | The person | Supabase's sign-in service |
| Everyone with an account | Whether the mobile number was confirmed with a code, a number waiting to be confirmed, and the last **day** the account was used | The app | |
| Everyone with an account | A code sent by WhatsApp: stored so that nobody can read it, deleted once used, or about a day after it stops working | The app | WhatsApp (Meta), when it is switched on |
| Everyone with an account | "Not me" to a center's record: which record, the number, when, and whether it was undone. Whether a parent said "I also study at a center". A parent's "Not mine" to a student's record, kept the same way | The account's owner | |
| Student, at one branch | A new mobile number the student sent, until the branch uses or ignores it | The student | |
| A number KayEdu took off an account | The number, the reason and when | KayEdu staff | |
| Everyone with an account | The version of the Terms and Privacy Policy they agreed to, and when | The app | |
| Everyone with an account | Notices inside the app. They hold numbers that point to a record, never a person's name or a typed text; the words are put together when the person reads them. A deleted one is hidden, and none is removed on a date yet | The app | |
| Student | Grade, education system, answer to "Are you under 15?" (yes or no; no birth date) | The student. When they gave no grade or system and a center's record becomes theirs, that center's are copied to the account; they can change them, and what they chose is never replaced | |
| Student, at each branch | Student code, name, mobile numbers, email, parent's or guardian's name and numbers, grade, education system | The branch, or the student. If the branch allows it, also a teacher there: name, mobile number, grade and education system only | The student card, at Cloudinary |
| Student a teacher brought to a center (since December 2026) | The teacher's own copy: both names, mobile numbers, email, the parent's or guardian's name and numbers. **The center's record has the name, grade and education system only.** The copy stays with the teacher when the center deletes the student and when the teacher leaves the branch, until the teacher deletes it. Also, for the branch's record: when the student stopped being private | The teacher, or taken from the student's account when they join by the teacher's link | |
| Student, at each branch | Whether a guardian's consent is needed; if received: how, when, and who recorded or confirmed it | The branch, the student's answer, or a linked parent | The signed paper stays at the branch |
| Student | Classes, sessions, attendance, bookings, requests, and blocks with their reason | The branch, the teacher, the student | |
| Student | Payments and how they were paid, any correction of that, discounts, refunds, workbooks and code cards bought, with the reasons staff typed | The branch | |
| Student | Exam and homework answers, marks, the teacher's comments, how long an exam took. Also for a student who is not in the teacher's class and took an online exam at one exam session | The student, the teacher, an assistant | |
| Student | That somebody printed or opened the report for their parent: who, which student or class, and which dates. **Not** the report, and not the comment written on it. For 30 days | The branch's owner, KayEdu | |
| Student | Homework done in a notebook: what the teacher asked for, and one answer for the student (done, partly, not done), with who ticked it and when | The teacher, an assistant, or the branch's staff | |
| Student | A teacher can make an online homework or an exam required to enter the class's next session. When it was not done and the student came: whether they were let in anyway or not let in, whether it was about homework or an exam, who decided and when. If they were not let in, the absence says so | The person at the door | |
| Student, at each branch | When the branch called or wrote to the student or a parent: the day, what came of it (will come, no answer, stopped, other), a note of up to 300 characters, and who wrote it. Not the message itself, and not whether it was sent | The branch's staff | |
| Student | Ratings from 1 to 5. Only a teacher's average is ever shown | The student | |
| Somebody a branch wrote down by name only, for one session (since December 2026) | The name as the desk typed it, that they came, what they paid and how; if a payment was cancelled or returned, or the name was corrected or removed: who, when, and the reason if one was written. **No phone, code, account or parent.** The app refuses a phone number or an email in that field, and does not connect the name to a student or to the same name at another session | The branch's staff | |
| Parent | The children they are linked to, how each link was made, when it ended and why. For each branch: whether they can see its record of the child, since when, through a code, the parent phone (which number) or "My child", and whether the branch removed them and why. If a teacher's number let them in: which teacher, and since when; then they see that teacher's classes and sessions only | The app, the branch, the parent | |
| Parent | Which of four notices about their children they want, and since when. The notices: absent, homework not done, a result is out (never the score), a session cancelled or moved | The parent, the app | |
| Teacher | Subjects, the subject a branch chooses first for them, classes, requests, share of each payment, what was paid, public profile | The teacher, the branch | Photo, at Cloudinary |
| Teacher's assistant | Which teacher, and what they are allowed to do | The teacher | |
| Branch staff | Role, permissions, and a log of important actions | The branch | Signature picture, at Cloudinary |
| Center and branch | Name, address, phone, logo, opening hours, prices, expenses, what they pay to KayEdu | The branch, KayEdu | Logo and class pictures, at Cloudinary |
| Owner of a center, teacher with Premium | Each payment to KayEdu: amount, day, period and method. What KayEdu keeps to remember it by: a transfer number, a picture of the transfer (it can show a name, a phone or an account number), a note | KayEdu staff. The payer gets the receipt, without the number, the picture or the note | The picture of the transfer, at Cloudinary |
| Any account | KayEdu's own private notes, a suspension and its reason | KayEdu staff | |
| Branch staff | What a branch writes to KayEdu to ask for a missing subject, grade or education system, KayEdu's answers, and which person wrote each line. The branch reads "KayEdu" and KayEdu reads the branch's name, not a person's | The branch, KayEdu staff | |
| Owner of a center | When KayEdu changes who owns a center: the new owner's email, the owner before and what was chosen for them, the reason, who started it, and when it was accepted or cancelled | KayEdu staff | |
| Center and branch | Why KayEdu suspended or reactivated a branch, who did it and when | KayEdu staff | |
| Every visitor | Network (IP) address, used to stop repeated wrong attempts. Our counters are cleared after about a day | The app | The hosting companies' own logs |
| Whoever asks for a code, with or without an account | How many codes were asked for: for the mobile number (with when the next one is allowed, and whether it is stopped), the account, the browser and the network. The number's count is deleted a week after its last code, the others after about a day. KayEdu also keeps totals for each day, with no number or person in them | The app | |
| Whoever asks for a code | A cookie with a random, signed number, only to count that browser's codes. It says nothing about the person, no other part of the app reads it, and it goes two days after the last code | The app | |

**Not kept:** birth dates, national ID numbers, health information, bank or card numbers, student photos, advertising or tracking cookies.

**Free text:** staff can type anything into a note or a reason. The app cannot stop someone from typing sensitive information there.

## 3. Who can see it

| Who | What they see |
|---|---|
| Branch staff | Their own branch only, as far as their permissions allow. The owner sets the permissions. Who did their notebook homework: only staff with "Check homework". Who should be called, and the notes about calls: only staff with "Follow up with students". When a record has no parent number and a parent with an account follows the child there, staff read that this parent uses KayEdu, never their number. A student's exam results: in one place only, the report made for the parent, and only what the parent can already see in the app. When a teacher made a homework or an exam required to enter a session: its title, and that a student of that session did not do it, when they check that student in. Never an answer, a time or a result. **Of a teacher's private student:** whose student it is, the name, code, grade, attendance and payments, and no number, email or parent's name. If an account is linked, only that it is. A parent who came through the teacher's number is counted, not named. **The branch has a contact only when it gets one itself (ADD7):** staff type what the student or a parent gave them and confirm that, staff register the student with that number and say it is the same person, or the student asks for another teacher's class there. People written down by name only: whoever can open the session sees the name and whether they paid; the owner's downloaded file has them too |
| Teacher | Students in their own classes: name, code, grade, attendance, answers, marks, and whether they did their notebook homework. For what they made required to enter a session: who did not do it, who has no account, who was let in anyway and who was not. **Not** a student's phone number inside a branch, except one they have themselves: typed for their own private student, or given by a student who joined their class by their link. They can call or write to those students from KayEdu, download the list, and keep it after leaving the branch. **They are not told when the branch gets a number of its own.** If the branch allows it (on by default, the owner can switch it off): any student of that branch whose **whole** code or **whole** phone number the teacher types, name, code, grade and education system only. Adding a student who already has another class at that branch at that time says that there is one, not which, unless it is the teacher's own (FIX1). In a private workspace, everything about their own students there: the contacts they typed, attendance, payments, exams and marks. They see **Linked** once somebody said a record is theirs, and never whether a number has an account. In their own sessions, also the names of people the branch wrote down by name only, without the payment beside a name |
| Teacher's assistant | Only what the teacher allows. The contact details of the teacher's private students, and the button to call or write to them, only with "Students' phones". Never the list or the file. In the teacher's classes, also the names of people written down by name only |
| Parent the student invited | Their child's schedule, attendance with the check-in time, the teacher's note for students, payments, purchases, homework, whether the child did their notebook homework, and visible results, at every place the child studies. Never another child's. The app also tells them, inside the app only, when the child was absent, came and was not let in, did not do a homework, has a result to see, or a session was cancelled or moved. They can switch each one off |
| Parent linked by a branch (its printed code, the parent phone on its record, or their own "My child") | The same, **at that branch only**, the notices too. If the branch removes the parent, its notices disappear from their list. The app never tells them that the child has a record somewhere else, and never tells one branch about another |
| Student | Their own record, with their own notebook homework (never another student's, and not who ticked it), with the time they were checked in to a session and what they paid for it |
| The account that confirmed a mobile number | For each record a center wrote that number on, and that no account has: the center's name and the name on the record. Nothing else until they press "That's me", or, for a parent, "My child" |
| Anyone, without an account | Branches and classes that chose to be listed, teachers' names, photos, short profiles and average rating. A teacher's profile shows while they teach at a listed branch, even with no open class; they can hide it. A branch that chose not to be listed shows the same only to its own students, signed in. Nothing about a student |
| **KayEdu staff** | See section 4 |

## 4. What KayEdu's own staff can do

The draft Privacy Policy says all of this. Please check that saying it is enough.

- **Open a branch** ("support mode") for up to 60 minutes. They see what the owner sees and can change things, but **not money**, and not a guardian's consent. They must type a reason. What they change is recorded in KayEdu's own log. **The branch does not see that log.**
- **Look at a branch from KayEdu's own pages**, without opening it: its numbers, its settings, and the log of what its staff did. Each visit is recorded in KayEdu's own log. **The branch is not told** (since December 2026; before that, its own log showed the visit), and the Excel file its owner downloads does not mention it.
- **Suspend a branch, or change who owns a center.** They must type a reason. The center does not see the reason. The owners are told who the new owner is.
- **Open a teacher's private workspace**, to give support or check abuse. Read only, with a reason. **The teacher is not told.**
- **Look at an account:** its details and private notes. They can suspend it, sign it out, or set a temporary password. **They cannot see a password.**
- **Release a phone number** that now belongs to someone else. They must type a reason. The account is told, and keeps everything except the number.

## 5. The companies that hold or carry the data

| Company | What for | Where | Used today |
|---|---|---|---|
| Supabase | Database and sign-in; files, if Cloudinary is not connected | Frankfurt, Germany | Yes |
| Vercel | Runs the website | Frankfurt, Germany; pages are delivered from servers in other countries too | Yes |
| Cloudinary | Photos, logos, signatures, class pictures, student cards, pictures of transfers to KayEdu. Private files, opened by links that stop working after 10 minutes | Outside Egypt. The exact place still has to be confirmed in our account | Yes |
| Resend | Sending emails | To be confirmed | Not yet |
| Google (Gmail) | KayEdu's own mailbox, kayyalisoft@gmail.com. It holds the emails people send us and our answers: names, phone numbers, center names, and whatever they write | Not known to us. Outside Egypt | Yes |
| Meta (WhatsApp), KayEdu's own chats | A receipt or a reminder that KayEdu's admin sends by hand to a center's owner or a teacher with Premium: their mobile number and the message. The app only opens it | To be confirmed | Yes, when KayEdu writes |
| Meta (WhatsApp) | Sending codes to phones. It gets the mobile number, the code and the language; no name, no branch | To be confirmed | Built, not switched on |
| Cloudflare (Turnstile) | Telling people from robots at sign-in, sign-up, password reset and when someone asks for a code. The person's browser talks to Cloudflare directly | Worldwide | Built, not switched on |
| Sentry | Telling us about errors: the kind of error, the page (without any id) and the place in our code. No name, number, email, form or message. The person's browser talks to Sentry directly, so Sentry sees its network address; we tell it not to keep it | We will choose the European Union when we make the account | Built, not switched on |

**The contact form is not a company's, and keeps nothing.** On "Contact us", a person fills in a name, a phone number, a center's name and a note. KayEdu's website does not receive them: the page writes an email, and the person sends it from their own mailbox, or not. Only an email that is sent reaches us.

**"Share on WhatsApp" is not in this table.** For a parent code, the app opens the WhatsApp of the person who pressed it, with a message ready: the student's name, the branch if a branch made the code, the link and the code. KayEdu sends nothing; the person chooses who receives it. Branch staff, and a teacher in their own private workspace, have this button too since December 2026, not only the student.

**"Contact" is not in this table either.** Branch staff, and a teacher in their own private workspace, press it to write to a parent or a student. The app opens the WhatsApp of the person who pressed it, with the number and a ready text: the student's first name, the class, a date, and that they were absent, came and were not let in, did not do a homework, that a session changed, or that the child's report for some dates is there. Never money or a mark. KayEdu sends nothing and does not keep the text; WhatsApp (Meta) gets it when the person sends it.

**"Share as a picture", on the report for the parent, is not in it either.** Branch staff, a teacher in their own private workspace, or the parent makes a picture of one page about the child: name, code, attendance, homework, and the marks the parent can already see in the app. It is made on their own device. They choose where it goes, for example a WhatsApp chat, and KayEdu keeps no copy and does not know where it went.

**So the personal data of Egyptian minors is stored outside Egypt.** We have not checked the data agreement of any of these companies with a lawyer. Any new company gets added to this table and to the Privacy Policy before it is switched on.

## 6. Questions for the lawyer

Please answer for a normal branch **and** for a teacher's private workspace, where there is no center.

| # | Subject | Question | What the app does today | What waits for the answer |
|---|---|---|---|---|
| 1 | Legal roles | For a student's record, who decides and who only processes: KayEdu, the branch, or both? And for the account, the exams and the private workspaces? | The draft says the branch decides about its own records and KayEdu about the account | The "Who decides what" text; the contract with each center |
| 1b | A teacher's private students at a center | A teacher brings their own students to a center and does not give it their numbers. **Who is responsible for these students' data, and for a guardian's consent: the teacher or the center?** Must the center know how to reach the guardian of a child who sits in its rooms, for an emergency? Must the family be told that the center has the name and the teacher has the number? | The center has name, grade, attendance and payments. The teacher has the contact. The consent stays "not recorded", and the center cannot call the family until it gets a number itself. When it does, **the teacher is not told** (they are told beforehand that this can happen). The student who joins by a link, or asks for another teacher's class, is told who gets what; a family whose teacher typed them in is not | This feature at **any real center**; the consent form |
| 2 | Licences and permits | Do KayEdu, the center or the teacher need a licence, permit or registration to keep this data? One for children's data, or for sending messages? From whom, and how long does it take? | Nothing has been requested | **Any real center** |
| 3 | Data protection officer | Must KayEdu appoint and register one? Must each center? Can one person serve several? | "To be completed" on both pages | The contact on both pages |
| 4 | Data outside Egypt | Is storing it in Germany allowed? With what permit, contract or consent? Does the answer change for children? | It is stored in Germany | **Any real center**; possibly where we host |
| 5 | Under 15 | What consent is needed, from whom, in what form? Is a signed paper enough? Is a tap by a linked parent enough, when their identity was not checked (section 7)? | The student says yes or no; the branch records the consent. **Nothing is blocked while it is missing** | Whether an account must wait for the consent |
| 6 | From 15 to 17 | Is the student's own agreement enough, or is a guardian needed too? For which uses? | Nobody is asked, unless the branch says a consent is needed | The sign-up question; the consent form |
| 7 | Students registered by a branch | A branch can register a student who never opened the app. What must the family be told, and when? | The branch can print the consent form | A notice at registration |
| 7b | People written down by name only | A branch can type the name of somebody who comes to one session and gives nothing else, often a child, and take their payment. **May it, with no notice to the family and no guardian's consent?** What must be told to them, and by whom? Their name cannot be found by a phone or an email: how does a family ask what is kept, or ask for it to be deleted? | Nobody is told. The name stays with the session and its payment, with no limit. Only staff can find it, by opening that session. It is on the Privacy Policy | A notice at the desk; this feature at **any real center** |
| 8 | Consent taken back | What must happen to the data? Can a parent do it in the app? | The branch can remove a recorded consent. The parent has to ask the branch | A button for the parent |
| 9 | Parents | On what basis may a parent see their child's marks, attendance and payments? Does that end at 18? May an older student refuse? May a branch hand a parent who has no account a page with the child's marks? | A linked parent sees them: everywhere if the student invited them, at one branch if that branch linked them. The student cannot remove the parent. A student has at most 2 parents; one who had 3 keeps them | The parent portal |
| 10 | How long | How long may, or must, each kind of record be kept: students who left, attendance, payments, exams, files, logs? | We plan a weekly copy of the whole database, encrypted, kept for three months (`15-backup-and-restore.md`). It has not started. Logs: 30 days for routine actions, 5 years for money, permissions, security, consent and corrections. The rest has no limit | Automatic deletion; the 5 years; the "How long" text |
| 10b | Emails to KayEdu | How long may we keep an email someone sent to buy a plan or ask a question? May a Gmail mailbox be used for it? | Kept in the mailbox with no limit | The "How long" text; a mailbox on our own domain |
| 11 | Erasure | When a family asks for deletion, what must go and what may stay, such as money records? How fast? | No erase button. A record with history (attendance, a booking, a payment, a workbook, homework or an exam) cannot be deleted | An erase or anonymize tool |
| 12 | Copies | In what form, and how fast, must a person or a center get a copy of their data? | **The owner** of a center can download each branch's records as an Excel file, after typing their password. It is written in the branch's log. Another branch's records, exam answers, pictures, and whether someone has an account are not in it. **A person** (student, parent, teacher) has no such button | A copy for one person |
| 13 | Breach notice | Who must be told, by whom, how fast, and saying what? What must our contract with a center say? | The draft says we tell the branches concerned | A written breach plan |
| 14 | KayEdu's access | May KayEdu staff open a branch or a private workspace as in section 4? Must the branch or the teacher be told, before or after? | They are not told, also when KayEdu only looks at a branch's page from its own console. The draft policy says so openly | Support mode; a notice to the teacher or the branch |
| 15 | Agreeing at sign-up | Is one box for both texts enough? May someone under 18 accept the Terms at all? Must people who already have an account agree? | One box, never ticked for the person. A new final version asks everybody once | The sign-up form |
| 16 | The Terms | Please write the liability section, and confirm the law, the courts, and which language counts | Marked as drafts on the page | `/terms` |
| 17 | Marketing | Are the public teacher profiles, photos and average ratings allowed as they are? | The teacher adds the photo and profile. The rating is an average | The public pages |

## 7. Risks we already know about

- **The parent's identity is not proven.** A parent links with a code from the child or the branch, by the phone number on the child's record as the parent's, or by saying "My child" about a record that holds their number as the student's. A child could give a code to someone who is not their parent, and that person could confirm the consent. Signed paper, handed over in person, is the stronger way. Staff see who confirmed, and can remove it.
- **The under 15 answer is the student's own word.** Staff can correct it for their branch.
- **A teacher can check a number at a branch.** Someone who teaches there and types a full phone number learns whether it belongs to a student of that branch, and that student's name, code, grade and education system. It is limited to 60 tries an hour, answers nothing about other branches, and the owner can switch it off. Is that acceptable for children's data, or should only a code work?
- **A new student registered by a teacher has no consent yet.** The branch is told at once, and the record says that consent is not recorded, as for any student a branch registers.
- **A person written down by name only has no record of their own.** The app cannot say in how many sessions somebody was, nobody asks whether they are under 15, and no guardian's consent is asked for or recorded. The branch chooses when to use it; a center could use it for students who come every week, and then nothing KayEdu shows a parent would exist for them.
- **A private teacher can type any number.** Whoever proves that number is then asked "Is this you?", or "Is this your child?", with the workspace's name, the teacher's name and the name on the record. Nothing is linked until they answer, and the teacher is not told whether the number has an account, nor of a "no".
- **Accounts older than this feature were never asked.** They show as "Not known yet" until the branch says.
- **A private workspace has no consent record.** The policy says the teacher asks for it on their own (`05-phase-2-backlog.md`, entry 84).
- **A phone number can pass to a stranger.** For an account unused for more than 60 days, the code sent to the phone is not enough to change its password: a link sent to its email is needed too. We don't know when a number changes hands inside those 60 days.
- **A wrong or shared number shows a name.** If a center writes a wrong number on a student's record, the owner of that number sees the center's name and the student's name, and could press "That's me" or "My child". The center can take it back: it changes the number and chooses "Wrong person", which closes that record for them. Brothers and sisters who share a phone see each other's names the same way.
- **The family does not see the branch's notes about its calls.** The Privacy Policy says that they exist, what they hold and who reads them. If a parent asks for everything kept about their child, must the branch hand these notes over too?
- **The 5 years for logs is our own guess,** not a legal answer.
- **An owner's downloaded file is outside KayEdu.** It holds every student's and parent's contacts, and nothing protects it once it is on a laptop. The page says so, and each download is logged.
- **A teacher could say they are the student.** A teacher who brings a private student types the student's number. One who typed a phone of their own instead could make a student account with it and answer "That's me" before the student does. They would see only their own classes and sessions of that student, which they see already. The branch reads "Linked" and can unlink it; KayEdu can see which account it is.
- **A backup remembers what was deleted.** If we ever restore one, what a family asked us to delete comes back, and must be deleted again. The backup guide says so.

## 8. When the text is approved

1. Fill in the company's facts in `lib/legal.ts`: registered name, commercial registration, address, contact email, data protection contact. **Only the contact email is filled in today,** and the pages show "To be completed".
2. Put the approved text in both languages in the message files, and set the date it starts.
3. Add the new version, and change `draft` to `final`. A check refuses a final text with a missing fact.
4. From then on, each person with an account is asked once to agree, on the next page they open.
5. Update this page with each answer, who gave it and when.
