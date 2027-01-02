# 14. WhatsApp codes: how to turn them on

**For:** Kamal. **What it is for:** KayEdu sends a 6-digit code by WhatsApp to prove that a phone number belongs to the person who typed it, and to let people reset a forgotten password. The app is ready. It needs a WhatsApp sender, which only you can create at Meta.

Written on 25 December 2026 from Meta's documentation of that day; the order of the steps was corrected on 2 January 2027 (section 2, step 6). Meta moves its screens often: when a button is not where this page says, search for its name in Meta Business Suite.

| Today | After this page |
| --- | --- |
| Codes are off, or shown on the screen in **test mode** (section 7) | Codes arrive on the person's WhatsApp |

---

## 1. What you need first

- A **Meta Business account** (business.facebook.com) in the company's name, with you as an admin.
- A **phone number for KayEdu** that can receive one SMS or call. It must **not** be in use in the WhatsApp or WhatsApp Business app on a phone. If it is, delete that WhatsApp account first, or use a new SIM.
- A **payment card** on the business account. Meta does not deliver paid messages without one.
- **KayEdu's own domain, and the website on it with the company's facts**: the legal name, the address and a way to contact you, the same as on the papers. The business verification in step 6 looks at them.
- The company's papers (commercial register, tax card), for the same verification.

## 2. Create the sender (steps at Meta)

1. **The app.** Go to developers.facebook.com → My Apps → Create app. Choose the WhatsApp use case and connect it to the company's business account.
2. **The number.** In the app: WhatsApp → API Setup → Add phone number. Display name: **KayEdu**. Enter the number and type the code Meta sends to it.
3. **Write down two ids** from the API Setup page:
   - *Phone number ID* (a long number; it is not the phone number itself)
   - *WhatsApp Business Account ID* (needed only for the commands in section 3)
4. **A key that does not expire.** The key on the API Setup page dies after a day. Make a lasting one: Business settings → Users → System users → Add → role Admin. Give it the app and the WhatsApp account (full control). Then Generate token → choose the app → expiry **Never** → tick `business_management`, `whatsapp_business_management` and `whatsapp_business_messaging`. Copy it once and keep it in the password manager. Never send it by chat or email.
5. **The payment method.** WhatsApp Manager → Account tools → Payment settings (Billing Hub) → add the card.
6. **Verify the business. Without it there is no code at all.** Business settings → Security Centre → Start verification. An account that Meta has not verified **cannot make an authentication template**, and that is the only kind KayEdu sends. So the order is:
   1. the domain, and the website on it with the company's facts (section 1);
   2. the verification;
   3. the template (section 3).

   **Until then phone codes stay off**, and the site works by email: signing up, signing in and resetting a password. Leave the WhatsApp keys of section 4 empty.
   - After verification KayEdu may write to 2,000 different people a day (250 before it), and Meta raises the number by itself as you use it.

   > **Source:** the help pages of two WhatsApp providers, Vonage and 360dialog, read on 31 December 2026. Meta's own page does not say it. If Meta lets you make the template before the verification, nothing is lost: go on with section 3.

## 3. The message (template)

WhatsApp allows a code only through an approved **authentication** template. **Meta writes the text; we cannot change it.** We choose the name, the two languages, the warning line and the minutes.

| Setting | Value |
| --- | --- |
| Name | `kayedu_code` |
| Category | Authentication |
| Languages | English (`en`) and Arabic (`ar`), both under the same name |
| Code delivery | Copy code |
| Add security recommendation | On |
| Add expiration time for the code | On, **10** minutes |
| Message validity period | 10 minutes |

**After the verification** (section 2, step 6), create it in WhatsApp Manager → Message templates → Create template, once for each language. Wait until both say **Active**.

**English**, as it will look:

> **482913** is your verification code. For your security, do not share this code.
>
> This code expires in 10 minutes.
>
> [ Copy code ]

**Arabic**, as we expect it to look:

> **482913** هو رمز التحقق الخاص بك. للحفاظ على أمانك، لا تشارك هذا الرمز.
>
> تنتهي صلاحية هذا الرمز خلال 10 دقائق.
>
> [ نسخ الرمز ]

**Compare the Arabic with what Meta shows you when you create it.** Meta's documentation gives the English text only, so the Arabic above is ours. If a word is different, send it to the developer: test mode shows the same words, and one check (`check:phone-verification`) compares the app with this page.

The template has **one variable**, the code. KayEdu fills it twice: in the text and in the button.

<details>
<summary>The same, by command (for a developer)</summary>

```
POST https://graph.facebook.com/v27.0/<WHATSAPP_BUSINESS_ACCOUNT_ID>/message_templates
Authorization: Bearer <token>

{ "name": "kayedu_code", "language": "ar", "category": "authentication",
  "message_send_ttl_seconds": 600,
  "components": [
    { "type": "body", "add_security_recommendation": true },
    { "type": "footer", "code_expiration_minutes": 10 },
    { "type": "buttons", "buttons": [{ "type": "otp", "otp_type": "copy_code" }] } ] }
```

Send it once with `"ar"` and once with `"en"`. Meta's exact words in a language, before creating anything:
`GET /v27.0/<WHATSAPP_BUSINESS_ACCOUNT_ID>/message_template_previews?category=AUTHENTICATION&language=ar&add_security_recommendation=true&code_expiration_minutes=10&button_types=OTP`
</details>

## 4. Turn it on in KayEdu

**First the robot check.** KayEdu refuses to start with the WhatsApp keys and without the two Turnstile keys. Without that check, a program could ask for thousands of codes. It is free. Do section 9 first, and see it work, before you put the keys below.

In Vercel → the project → Settings → Environment Variables → Production:

| Name | Value |
| --- | --- |
| `WHATSAPP_ACCESS_TOKEN` | the lasting key from step 4 (mark it **Sensitive**) |
| `WHATSAPP_PHONE_NUMBER_ID` | the Phone number ID from step 3 |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | from section 9 |
| `PHONE_CODE_ON_SCREEN` | **delete it.** KayEdu refuses to start with test mode and WhatsApp keys together |

Then deploy again. Two more switches are now safe, because only a proved phone counts. Set both to `true`:
- `SIGNUP_PHONE_AUTOLINK`: a student or teacher who confirms their phone is asked "Is this you?" for each center that wrote it on a record.
- `PARENT_PHONE_AUTOLINK`: a parent who confirms their phone is linked to their child, at the centers that wrote it as the parent phone. Where a center wrote it as the **student's** phone, the parent is asked "Is this your child?".

Only if you chose another template name: `WHATSAPP_TEMPLATE_NAME`. Only if a developer asks: `WHATSAPP_GRAPH_VERSION` (now `v27.0`).

**To turn it off again**, delete the two keys and deploy. The app works as it did before: people sign in by email, and phones are not checked.

## 5. How to test

Before a real sender, use test mode (section 7). With the real keys:

1. Sign up with a new email and **your own** number. Choose Send code. The message arrives on WhatsApp within seconds.
2. Type a wrong code once, then the right one. Account → Profile shows **Confirmed**.
3. Sign out. Sign in with the phone and the password.
4. Choose **Forgot password?**, type the phone, and use the code with a new password.
5. Switch the page to Arabic and do step 1 with another number: the message is in Arabic.
6. `/admin/platform` → **WhatsApp codes today** shows how many were used, for what, and how many were refused. It never shows a number.
7. Ask for a second code at once. The page says how long to wait, and the button works when the time is over.
8. On `/admin/platform`, press **Stop all codes** and ask for a code: "Codes are paused. Please try again later". Signing in still works. Turn it on again.

If no message arrives, the page says "The code could not be sent". The server log then has a line `whatsapp code not sent: http=… code=…`:

| Code | It means | Do this |
| --- | --- | --- |
| 190 | The key expired or was removed | Make a new one (step 4) |
| 132001 | The template is missing or not approved in that language | Check section 3 |
| 131042 | A payment problem | Check the card (step 5) |
| 131026 | The person has no WhatsApp, or an old version | Ask for another number |
| 131030 | Meta's test number only writes to numbers on its list | Use the real number, or add yours to the list |
| 130429, 131056 | Too many messages at once | Wait a few minutes |

## 6. What it costs

**$0.0036 for each code that is delivered** to an Egyptian number: about $3.60 for 1,000 codes. The message that is not delivered is free. The price is on Meta's rate card in US dollars, in force since 1 October 2026, and the card for 1 January 2027 has the same price for Egypt. From the 300,001st code in a month it goes down a little.

> **Source:** Meta, [Pricing on the WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), "Rate cards and volume tiers", file "USD list rates", row Egypt, column Authentication. Read on 25 December 2026. Check it again before you sign anything: Meta changes prices at the start of a quarter.

**Register the business in Egypt.** Codes sent to Egypt by a business based in another country can fall under a second price, $0.065, which is 18 times higher. Meta applies it above 750,000 messages a month.

**The bill has a ceiling.** KayEdu sends at most **1,000 codes a day** in total, so at most about **$3.60 a day**, or $108 in a month of 30 days. You can raise it to 10,000 a day (about $36). The last 100 of the day are kept for people who forgot their password.

The price is one number in the code, `lib/phone-code/cost.ts`, and this section is its source. When Meta changes it, change both. What `/admin/platform` shows is an estimate: Meta's own bill is the one that counts.

### Who can ask for how many

Every request passes one gate, which counts in the database. A refresh, another tab or a cleared browser changes nothing. All the numbers are on `/admin/limits`.

| Who | At most |
| --- | --- |
| One phone number | 5 a day. After the 1st code it waits 1 minute, after the 2nd 5 minutes, after the 3rd 30 minutes, after the 4th 2 hours |
| A number where 3 codes in a row were never typed correctly | Stopped for 24 hours |
| One account | 8 a day |
| One browser | 10 a day |
| One network (a whole center shares one) | 60 an hour and 200 a day |
| All of KayEdu | 1,000 a day; the last 100 only for a forgotten password |

- **The day** is a day of 24 hours that starts at 00:00 UTC: 2 in the morning in Cairo in winter, 3 in summer. The page says when the count starts again.
- **KayEdu's admins are told** in the app at 50 %, 80 % and 100 % of the day, once each.
- **Something looks wrong?** `/admin/platform` → **Stop all codes**. Nothing is sent until you turn it on again. People still sign in, and may skip confirming their phone.
- **A real person is stuck?** `/admin/users` → their account → **Let them ask again**.
- **Anybody can stop a number for a day** by asking for 3 codes to it. This is the price of protecting that person from many messages. They still sign in with their password, can reset it by email, and you can let them ask again.

### The cheaper way: the person writes first

Some apps show a button "Confirm by WhatsApp". It opens WhatsApp with a ready message such as "KayEdu 7F3K9Q", and the person presses send. That message proves the number, because it comes from it.

| | We send a code (built) | The person sends a message |
| --- | --- | --- |
| Price for 1,000 people | about $3.60 | $0. Messages from people are free. If we answer, the first 1,000 answers a month are free, then $0.0036 each |
| For the person | Type 6 digits, or press Copy code | Press two buttons, then come back to the browser |
| A phone other than the one with the browser | Works | Works only by scanning a QR code or typing our number |
| Template approval | Needed | Not needed |
| Reset a password | Works | Works, but it is easier to trick someone into sending a message than into reading out a code |
| To build | Done | A public address that receives messages from Meta and checks their signature; a one-time word for each request; a page that waits for the message; tests |

**Recommendation: keep the code.** The saving is less than $4 for every 1,000 people, and the second way needs a door that is open to the internet all the time. Look at it again above 50,000 codes a month.

## 7. Test mode, and how to remove it

`PHONE_CODE_ON_SCREEN=yes` turns codes on **without sending anything**. After "Send code", a box marked "Test mode: no message was sent" shows the message and its code, with a **Use this code** button. Everything else is real: the 10 minutes, the 5 tries and the limits.

**Anyone can confirm any number in test mode.** So:

- On Vercel it works only while `ALLOW_AUTO_CONFIRM_DEMO=yes` is there. Without it, KayEdu refuses to start.
- It refuses to start beside a WhatsApp key, or with `REQUIRE_EMAIL_CONFIRMATION=true`.
- "Forgot password?" never works by phone in test mode on Vercel. If it did, anyone could type your number and take your account.

**Before the first real center:** delete `PHONE_CODE_ON_SCREEN` from Vercel (and from `.env` and `.env.staging`) and deploy. A phone confirmed in test mode was **not really proved**, but the database remembers it as confirmed. Before the WhatsApp keys go in, start from a clean database, or have a developer clear those confirmations:

```sql
UPDATE "User" SET "phoneConfirmedAt" = NULL WHERE "phoneConfirmedAt" IS NOT NULL;
```

Everyone then confirms again with a real code. Nobody loses their account, their password or their number.

**To delete test mode from the code** (for a developer):

1. Delete `lib/phone-code/screen.ts` and `components/auth/test-code-box.tsx`.
2. `lib/phone-code/index.ts`: remove `screenSender`, the `"screen"` case, and `onScreen` from `PhoneCodeSent`.
3. `lib/auth/phone-verification.ts`: remove `"screen"`, `codeOnScreenRequested`, the `PHONE_CODE_ON_SCREEN` rules and the start-up warning.
4. Remove `onScreen` where the type checker complains: `lib/db/phone-codes.ts`, `lib/auth/password-reset.ts`, `lib/validation/phone-code.ts`, the two actions (`phone-actions.ts`, `reset-actions.ts`) and the two forms (`confirm-phone-form.tsx`, `forgot-password-form.tsx`).
5. `messages/en.json` and `messages/ar.json`: remove `PhoneCode.testMode`, `testModeFor`, `useCode` and `message`.
6. `scripts/phone-verification-check.ts`: remove the test-mode checks. Remove `PHONE_CODE_ON_SCREEN` from the env example files, `docs/02` §16 and this page.

## 8. What Meta gets

The phone number, the code and the language, for each message. Nothing else: no name, no center, no child. This is written in the Privacy Policy and in `docs/13-legal-review.md`.

## 9. The robot check (Turnstile), and how to try it today

Cloudflare's Turnstile is a small box that tells people from programs. It is free, and it **does not need our own domain**: the Vercel address is enough to try it now, before Meta is ready.

1. Make a free account on dash.cloudflare.com. Choose **Turnstile** → **Add widget**.
2. Name: KayEdu. Hostname: the site's address without `https://`, for example `<project>.vercel.app`. Type the **whole** address, never `vercel.app` alone: that would accept everybody's site there. Mode: **Managed**.
3. Copy the two keys. In Vercel → Settings → Environment Variables: `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (mark the second one **Sensitive**). Deploy again.
4. Try these on the site, on a computer and on a phone, in Arabic and in English. The box must appear and each one must work: sign in, sign up, **Forgot password?**, and with test mode on (section 7) **Send code** and **Send a new code**.
5. If the box says that the address is not allowed, the hostname in step 2 is different from the one in your browser. A preview deployment has another address, so it needs its own line (up to 10 on the free plan).

**When we buy the domain**, add it to the same widget and keep the keys.

**If Cloudflare is down:** signing in still works, under its limits. Signing up, resetting a password and asking for a code tell the person to try again, and no code is sent.

> **Source:** Cloudflare, [Hostname management](https://developers.cloudflare.com/turnstile/additional-configuration/hostname-management/), read on 30 December 2026: any address may be typed, and it need not be on Cloudflare. We have not tried it on a `vercel.app` address ourselves.
