# 16. Going live: one checklist, in order

- **For:** Kayyali and Kamal. Written on 25 December 2026 (GO4).
- **What it is for:** from today's test site to the first real center. Do the steps **in this order**: most of them need the one before.
- **How to use it:** tick a step only when its **Proof** is true. Write the date beside it.
- Each step says **who**. "Lawyer" means the lawyer answers and Kayyali does the work in the app.

> Today's site runs on the **dev database with demo people**. It never becomes the real one. The real one is a new, empty project (step 3).

**These can start now, because other people need time:** the lawyer (step 12), the Meta business verification (step 10), the domain (step 1).

---

## A. Before anything else

- [ ] **0. The pilot contract is signed.** Who: **Kamal**. Nothing goes live without it (`docs/00` §2, OD-3).
  - **Proof:** a signed paper. It says who owns the data, and what happens to it when a center leaves.
- [ ] **0b. The tested code is on `main`.** Who: **Kayyali**.
  - GO3 and GO3B go to `main` together, after GO-FINAL. **GO-FINAL is green since 27 Dec 2026**; the merge is still to do.
  - **Proof:** GO-FINAL is green in `docs/batch-GO-log.md`, and the release checks passed on staging (`docs/staging.md` §6).

## B. The base

- [ ] **1. Domain.** Who: **Kamal** buys it, **Kayyali** connects it.
  - Buy it in the company's name, with automatic renewal. Vercel → Settings → Domains → Add.
  - **Proof:** `https://<domain>/en/kayedu` opens with a padlock.
- [ ] **2. Paid plans.** Who: **Kamal** pays, **Kayyali** chooses.
  - Supabase: **Pro at least**. The free plan has no backups and pauses after a quiet week (`docs/15` §1).
  - Vercel: check that the plan allows commercial use. Cloudinary: check the limits, and where the files are kept.
  - **Proof:** each account shows its plan and belongs to the company, with two people able to sign in to it.
- [ ] **3. The production database.** Who: **Kayyali**.
  - A **new** Supabase project, in Frankfurt (`eu-central-1`). Keep the database password in the password manager. Never load the demo data into it.
  - Add its project ref to `PRODUCTION_PROJECT_REFS` (`prisma/seed-data/production-refs.ts`): the demo seed and the dev wipe then refuse it.
  - **Proof:** the project exists, and it is neither the dev one nor staging.
- [ ] **4. Email (Resend).** Who: **Kayyali**.
  - Resend → add the domain → copy its DNS records (SPF, DKIM) to the domain. Make a key that can only send.
  - Supabase, production project → Authentication → Emails → SMTP: put Resend's details in. Raise the hourly limit, which starts low.
  - Ask the lawyer to look at Resend first, and change its row in `docs/13` §5 and in the Privacy Policy from "not yet".
  - **Proof:** Resend says "Verified". A test email reaches a Gmail inbox, not spam.
- [ ] **5. Sign-in settings.** Who: **Kayyali**. The details are in `docs/deploy-vercel.md` §3.
  - Site URL and redirect addresses use the domain. **Confirm email: on.** Leaked-password protection: on. The password-reset email uses the link in §3.
  - **Proof:** all four are saved in the production project.
- [ ] **6. Tables.** Who: **Kayyali**.
  - From the commit that will go live, with `DATABASE_URL` and `DIRECT_URL` typed into the window for the **production** project: `npx prisma migrate deploy`, then `npm run check:rls`.
  - **Proof:** "All migrations have been successfully applied", then **PASS**. Supabase → Storage shows every bucket as Private.

## C. The site

- [ ] **7. Variables on Vercel, for Production.** Who: **Kayyali**. The full list is in `docs/deploy-vercel.md` §1.
  - The database and Supabase ones (step 3), `NEXT_PUBLIC_APP_URL=https://<domain>`, the three `CLOUDINARY_*`, `MEDIA_UPLOADS_ENABLED=true`, **`REQUIRE_EMAIL_CONFIRMATION=true`**.
  - Keep a copy of every value in the password manager.
  - **Proof:** each is there for Production, and the ones for Preview still point at the test database.
- [ ] **8. Demo switches removed.** Who: **Kayyali**. Delete from Production:
  - `ALLOW_AUTO_CONFIRM_DEMO`, `ALLOW_UNVERIFIED_EMAIL_CHANGE`, `PHONE_CODE_ON_SCREEN`, `PHONE_CODE_CONSOLE`, and any `SEED_*`, `DEV_PROJECT_REF` or `ALLOW_DEV_WIPE`.
  - Then deploy.
  - **Proof:** the site opens. The Vercel log has no line starting with `!!! KayEdu`. The page source of `/en/explore` has no `noindex`. Signing in as `admin@example.com` fails.
- [ ] **9. Turnstile, the robot check.** Who: **Kayyali**.
  - Cloudflare → Turnstile → Add widget → the domain, mode **Managed**. Put `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` on Vercel and deploy. Leave Supabase's own CAPTCHA setting **off**.
  - You can try it on the Vercel address before there is a domain: `docs/14` §9. On this day, add the real domain to the same widget.
  - **Proof:** sign-in shows the Cloudflare box and works, in both languages, on a phone too.
- [ ] **10. WhatsApp codes.** Who: **Kamal** at Meta, then **Kayyali** on Vercel. Every step is in `docs/14-whatsapp-setup.md`.
  - **Step 9 first.** With the WhatsApp keys and without the two Turnstile keys, KayEdu refuses to start.
  - After the two keys are in: set `SIGNUP_PHONE_AUTOLINK=true` and `PARENT_PHONE_AUTOLINK=true`, and deploy. **Never these two without the keys.**
  - **Proof:** a code arrives on a real phone, in English and in Arabic, and `/admin/platform` counts it. **Stop all codes** there was tried once, and turned off again. The day's limit on `/admin/limits` is the one you want to pay for (1,000 a day is about $3.60).
- [ ] **11. Sentry, the error reports.** Who: **Kayyali**.
  - Make the account with its data in the **European Union**: this is asked once and cannot be changed later. New project → Next.js. Copy its **DSN** to `NEXT_PUBLIC_SENTRY_DSN` on Vercel, for Production, and deploy. Skip Sentry's own setup wizard: the code is already there.
  - In Sentry → Settings → Security & Privacy: turn on "Prevent Storing of IP Addresses". Add an alert that emails you when a new problem appears.
  - Change its row in `docs/13` §5 and in the Privacy Policy from "not switched on".
  - **Proof:** the Vercel log says `[kayedu] error monitoring: on`. On the site, open the browser's console, type `setTimeout(() => { throw new Error("test") })`, and an "Error" appears in Sentry within a minute, **without** your name, email or the word "test".

## D. Permission to hold real people's data

- [ ] **12. Final legal pages.** Who: **the lawyer** answers `docs/13-legal-review.md`; **Kamal** gives the company's five facts; **Kayyali** publishes (`docs/13` §8).
  - Questions **2** (licences) and **4** (data outside Egypt) decide whether a real center may start at all.
  - **Proof:** `/en/terms` and `/ar/privacy` no longer say "Draft", nothing says "To be completed", and the lawyer agreed in writing.

## E. The first people

- [ ] **13. The first KayEdu admin.** Who: **Kayyali**. There is no button for this, on purpose.
  - Sign up on the real site with your work email (choose Teacher; it changes nothing for an admin), and confirm the email.
  - Supabase, **production** project → SQL Editor:
    ```sql
    UPDATE "User" SET "isPlatformAdmin" = true
    WHERE "email" = '<your email, in small letters>'
    RETURNING "email", "isPlatformAdmin";
    ```
  - It must return **exactly one** row. Sign out and in again. Use a long password of its own. Do the same for one more person, so that nobody is locked out.
  - **Proof:** `/admin/centers` opens for you. It does not open for a normal account.
- [ ] **14. The first branch.** Who: **Kayyali** creates it, **Kamal** sits with the owner.
  - `/admin/catalog`: the 12 grades are there. **Add the education systems and the subjects**, or a class cannot be made.
  - `/admin/limits` and `/admin/platform`: read them once.
  - `/admin/centers` → **Create center**: names in both languages, the owner's email, the branch limit. Send the owner their link (it works for 7 days).
  - The owner, on their own phone: accept the link → Settings: opening hours, rooms, payment methods, terms, academic catalog, student card, permissions → invite the staff. A long list of students or teachers goes in with **Import from Excel**.
  - **Proof:** the owner and one receptionist are signed in, on their own devices, and see only their branch.

## F. Prove it, then open

- [ ] **15. Backup and restore, tested.** Who: **Kayyali**. `docs/15-backup-and-restore.md` §3 to §5.
  - Do it now, while there is little data. Then put "our own copy" in the calendar, every week.
  - **Proof:** `backup:compare` ends with "The copy holds the same … figures as the source", you signed in on the copy, and the first row of `docs/15` §7 is filled in.
- [ ] **16. Smoke test on the real site.** Who: **Kayyali and Kamal**, one on a laptop and one on a phone, one in each language. Use a class called "TEST".
  1. The owner makes a class and today's session. A receptionist registers a student and prints the card.
  2. Scan the card at the desk, take a payment, print the receipt. The amount and each side's share are right.
  3. Void one payment and refund another. Analytics shows both correctly.
  4. The student signs up with the phone on that record, presses **That's me**, and sees the class. A parent links with a code from the branch, and sees **that branch only**.
  5. The teacher signs in, writes a homework, the student answers, and the mark arrives.
  6. **Forgot password?** works by WhatsApp and by email.
  7. The owner downloads Settings → **Data export**. The totals sheet matches Analytics.
  8. Page headers: `Content-Security-Policy` is there, **without** "Report-Only" (`docs/deploy-vercel.md` §6).
  9. Sentry has no new problem at the end.
  10. End the class "TEST". Payments cannot be deleted, so void them with the reason "test".
  - **Proof:** all ten are done, and what went wrong is written down and fixed.
- [ ] **17. Open.** Who: **Kamal** decides.
  - Someone from KayEdu is at the branch on the first day. Look at Sentry and `/admin/watch` every day for two weeks.
  - Keep a paper list at the desk for the day the internet is down.

---

## If something goes wrong on the day

| What | Do this |
| --- | --- |
| A new version is broken | Vercel → Deployments → the previous one → **Instant Rollback**. The database stays as it is: our migrations only add things, so the older code still works |
| Codes are being wasted | `/admin/platform` → **Stop all codes**, then look at which limit refused most |
| Data was lost or damaged | `docs/15-backup-and-restore.md` §2. Don't restore in a hurry: note the time, and stop people from writing first |
| Codes or emails do not arrive | `docs/14` §5 has the error list. `/admin/platform` says whether the day's codes are used up, or paused. Staff can always set a temporary password from `/admin/users` |
| "This screen didn't load" everywhere | `docs/deploy-vercel.md` §7 |
| Someone saw data that is not theirs | Pause the branch, write down who, what and when, and call the lawyer (`docs/13`, question 13) |

## What this batch already finished

Built and tested on a local database. Nothing here needs more code.

| Ready | Waits for |
| --- | --- |
| Terms, Privacy and a guardian's consent (GO1) | Step 12 |
| Phone codes, password reset, the robot check (GO2) | Steps 9 and 10 |
| "Is this you?" and "Is this your child?" (GO3, GO3B) | Step 10 |
| Error reports, without personal data (GO4) | Step 11 |
| Strict page headers, now **enforced** (GO4) | Nothing |
| The owner's data export (GO4) | Nothing |
| Backup guide and the compare command (GO4) | Step 15 |
