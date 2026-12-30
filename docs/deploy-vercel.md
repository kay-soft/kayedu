# KayEdu — Deploying to Vercel (DEPLOY-1)

> A checklist for connecting the repo to Vercel. Nothing here has been run for you: no deploy, no migration, no wipe. Sources: `02-architecture.md` §16 (env inventory), `08-system-audit.md` §5, `03-build-order.md` M20.

## ⚠ Read this first

- **The dev database holds seeded demo data** (~23 `@example.com` accounts sharing one password — `docs/dev-accounts.md`). Pointing a deployment at it puts those logins on the public internet.
- **Sign-up is open** (`/register`). Anyone who finds the URL can create an account. Rate limits exist (Postgres-backed, SEC-67), and phone codes have their own gate and a daily total (FIX2). The CAPTCHA (Cloudflare Turnstile, GO2) is **off until you set its two keys** (§1).
- Supabase *Confirm email* is **off** on dev. A **production** Vercel deployment refuses to start in that state unless you set the demo override (below). A **preview** deployment does not run the guard at all.
- Staging for the database gates and the e2e suite (a separate project from this deployment's, though it may be the same one) is set up in `docs/staging.md` (S1): `.env.staging`, `KAYEDU_ENV=staging`, `npm run db:deploy:staging`.
- **Z1 (4 Dec 2026): every page showed "This screen didn't load" on Vercel, signed out too, while `next dev` was fine.** The Vercel log was not captured; the failure was reproduced with a local production build: the root layout turned `NEXT_PUBLIC_APP_URL` into `metadataBase` with a bare `new URL(…)`, and a value without `https://` threw `TypeError: Invalid URL` while resolving every page's metadata — the page's form rendered, then the boundary replaced it (log: `⨯ TypeError: Invalid URL … code: 'ERR_INVALID_URL', input: '<the value>'`). Nothing else that differs in production reproduced it (the start-up guard fails with a plain 500 before any page; the proxy's Prisma reads are supported and fail open). Fixed in code (`lib/app-origin.ts` never throws); set the variable with its scheme anyway (§1). The failure taught the release order in §6 — **`npm run build` first** — and the log lines in §7.
- So a demo deploy is: a throw-away/staging Supabase project, seeded, shared only with people you trust. **The ordered list to the first real center is `docs/16-go-live.md`; backups are `docs/15-backup-and-restore.md`.** **Never** point a deployment at the shared dev project for real users, and never at a database holding real data without finishing M20.

## 1. Environment variables

Set them in Vercel → Project → Settings → Environment Variables, per environment (Production / Preview). `NEXT_PUBLIC_*` values are inlined into the browser bundle **at build time** — change one and you must redeploy.

| Variable | Required | Exposure | Where to find it |
|---|---|---|---|
| `DATABASE_URL` | **Yes** | server | Supabase → Connect → ORMs → Prisma → **Transaction pooler** (port 6543). Append `?pgbouncer=true&connection_limit=10&pool_timeout=20`. Username is `postgres.[ref]`; use the `pooler.supabase.com` host, not `db.[ref].supabase.co` (IPv6-only). |
| `DIRECT_URL` | Yes for migrations (set it anyway — `prisma validate`/`generate` read the schema's `directUrl`) | server | Same screen → **Session pooler** (port 5432). |
| `NEXT_PUBLIC_SUPABASE_URL` | **Yes** | public | Supabase → Project Settings → API → Project URL. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **Yes** | public | Same page → `anon` / publishable key. (The Data API is closed to it — SEC-10.) |
| `MEDIA_UPLOADS_ENABLED` | **`true`** since Z2 (default off) | server only | `true` lets the three image controls store a file through `lib/storage` — **Cloudinary** when the three `CLOUDINARY_*` variables are set, else Supabase Storage: the branch logo (Settings → Branding), a teacher's photo (their portal's Profile page, or the branch's teacher page) and a class cover (the branch's class page, or the class's teacher). While off, each control says "Coming soon" and nothing is stored. A student's photo is not behind it (it needs storage only). Set it on Production and Preview, and on dev and staging. `MEDIA_AVATARS_DISPLAY` no longer exists (U9): remove it from Vercel if you set it. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | **Yes** for images (Z2); without them the app falls back to Supabase Storage | **server only** — never `NEXT_PUBLIC_` | Cloudinary console → Settings → API Keys (the cloud name is on the dashboard). One account serves every environment: the deployment writes under `kayedu/prod/…` (Production) or `kayedu/preview/…` (Preview), dev under `kayedu/dev/…`, staging under `kayedu/staging/…`. The secret is read only by `lib/storage/cloudinary.ts` (`check:security` SYS-STORAGE). The start-up log names the provider: `[kayedu] file storage: cloudinary (private, folder kayedu/prod)`. |
| `EMAIL_ENABLED` | No (default off) | server only | W1 (D-W12): `true` would let notices go out by email, but **there is no sender until M20**, so nothing is sent either way and no screen promises an email. Leave it unset. In-app notices (the bell and `/notifications`) need nothing. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes for photos, ID cards, logos, session uploads | **server only** | Same page → `service_role` key. Never prefix with `NEXT_PUBLIC_`. Without it, Storage features degrade. |
| `NEXT_PUBLIC_APP_URL` | **Yes** in production | public | The deployment's real origin **with `https://`**, e.g. `https://kayedu.example` or `https://<project>.vercel.app` — no trailing slash, no path. Used for the email-confirmation redirect, the share image's absolute URL (`metadataBase`) and the exam-close route's origin check. A value without the scheme (`kayedu.vercel.app`) once failed **every page** (Z1, below); it no longer can — it is read as `https://` + host and the start-up log says `[kayedu] NEXT_PUBLIC_APP_URL has no scheme — read as …; set it to that` — but set it correctly. Set it for **Production and Preview** separately (a preview's origin is its own). |
| `REQUIRE_EMAIL_CONFIRMATION` | **`true` in production** | server | A literal `true`. Needs Supabase *Confirm email* on **and** working SMTP. |
| `ALLOW_AUTO_CONFIRM_DEMO` | No — **demo only** | server | `yes` only for a demo deployment with *Confirm email* off. See §4. Ignored if `REQUIRE_EMAIL_CONFIRMATION=true`. |
| `ALLOW_UNVERIFIED_EMAIL_CHANGE` | No — **demo only** | server | `yes` lets Account settings change a person's email without a confirmation link, until SMTP exists. Off → the email field is read-only. See §4. Ignored if `REQUIRE_EMAIL_CONFIRMATION=true` — and production **refuses to start** with both set. |
| `SIGNUP_PHONE_AUTOLINK`, `PARENT_PHONE_AUTOLINK` | **Leave unset** until the WhatsApp keys are in | server | `true` / `false` — the first: whether an account is asked "Is this you?" about each record a branch wrote its phone on (GO3, D-GO3-2; only **That's me** links). The second: whether a phone links a parent to their child, at the branches that wrote it as the parent phone only (AA9; GO3B), and whether a parent is asked "Is this your child?" about a record that holds it as the student's phone (GO3B, D-GO3B-10). Unset = **off** on production, on elsewhere. While phone codes are on only a **confirmed** phone counts, so both may be `true` on a real deployment once the WhatsApp keys below are set. With the first off, a confirmed email still links, and staff can link by hand. |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Before a real centre (GO2) | **server only** | Turn on the WhatsApp codes: confirming a phone, signing in with it, resetting a password by code. With one or none set, the feature is off and no screen mentions it. **With both set, the server refuses to start without the two `TURNSTILE_*` keys below (FIX2)**, so set those first. Step by step: `docs/14-whatsapp-setup.md`. |
| `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_GRAPH_VERSION` | No | server | Only if the template is not called `kayedu_code`, or a developer changes Meta's version (`v27.0`). |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Before a real centre (GO2) | server (the secret never leaves it) | Cloudflare dashboard → Turnstile → Add widget → the deployment's domain, mode Managed. Both set = a check that a person, not a script, sends sign-in, sign-up, password reset and every request for a phone code (FIX2). **Required beside the WhatsApp keys.** A `*.vercel.app` address can be used to try it before the domain (`docs/14-whatsapp-setup.md` §9). Don't also turn on Supabase's own CAPTCHA setting: it would refuse every sign-in, because our server has already used the token. |
| `PHONE_CODE_ON_SCREEN` | **Demo only, temporary** (GO2) | server | `yes` = test mode: the code is shown on the page and nothing is sent, so anyone can confirm any number. Works on a deployment only while `ALLOW_AUTO_CONFIRM_DEMO=yes` is set. **The server refuses to start** with it when that override is gone, beside a WhatsApp key, or with `REQUIRE_EMAIL_CONFIRMATION=true`. Delete it, and the confirmations made with it, before a real centre (`docs/14-whatsapp-setup.md` §7). |
| `NEXT_PUBLIC_SENTRY_DSN` | Before a real centre (GO4) | public | Sentry → the project → Settings → Client Keys → DSN. Unset = no error reports, and nothing else changes. Set it for Production only. It is built into the pages: change it, then redeploy. The start-up log says `[kayedu] error monitoring: on`. What is sent: `02-architecture.md` §13. |
| `KAYEDU_ENV` | Only off-Vercel | server | `production` marks a non-Vercel production host. Vercel sets `VERCEL_ENV` itself — don't set either by hand on Vercel. The value `staging` (S1) is for your **machine and CI**, not a deployment: it points the scripts and e2e at `.env.staging` and lets the write-guard allow them (`docs/staging.md`). It is not "production" to the start-up guard. |

`NODE_ENV` and `NEXT_RUNTIME` are set by Next/Vercel.

### MUST NOT be set on Vercel

| Variable | Why |
|---|---|
| `ALLOW_DEV_WIPE` | Arms `db:wipe-dev`, which deletes data. Per-command, local only. |
| `SEED_PASSWORD`, `SEED_ADMIN_PASSWORD`, `SEED_EMAIL_DOMAIN` | Seed credentials. The seed is run from a developer machine, never by the deployment. |
| `DEV_PROJECT_REF` | The seed/wipe fence for the dev project. Meaningless — and a smell — on a deployment. |
| `KAYEDU_QUERY_LOG`, `KAYEDU_DB_STATS` | Dev diagnostics; log every SQL statement. |
| `PHONE_CODE_CONSOLE` | Prints phone codes in a terminal, for a developer's machine. The server refuses to start with it on any deployment. |
| `E2E_*`, `GATE_*`, `QUERY_COUNT_PORT` | Local test tooling. |
| Any secret under a `NEXT_PUBLIC_` name | It would ship to every browser. |

## 2. Build, database, region

- **Framework preset:** Next.js. Install: default (`npm install`) — `postinstall` runs `prisma generate`, so the client is regenerated even when Vercel restores a cached `node_modules`. Build: `next build` (the `build` script). No custom output directory. Next.js is on **16.4.6** since Z1 (16.4.1 had seven advisories, fixed in 16.4.5); `next.config.ts` sets `experimental.agentUpgrade: false` so a build never stops on Next's upgrade notice — check `npm audit --omit=dev` before a release instead.
- **Install scripts and npm versions (Z1).** Vercel's build log prints `npm warn install-scripts 6 packages have install scripts not yet covered by allowScripts: …`. That wording is **npm 11.21**'s, which **runs** those scripts and only notes them; npm 12 says `… had install scripts blocked …` and does block them. Checked both ways on a clean install: even with npm 12 blocking all six, the deployment has the Prisma query engine, because our own `postinstall` (`prisma generate`) is the project's script, not a dependency's, and the Prisma CLI downloads the engines it needs. So this was **not** Z1's cause. Made explicit anyway:
  - `package.json` **`allowScripts`** approves exactly `@prisma/client`, `@prisma/engines` and `prisma` (pinned to 6.19.3 — after a Prisma upgrade run `npx npm@12 approve-scripts @prisma/client @prisma/engines prisma`, or edit the three pins). The other three (`unrs-resolver` — ESLint's resolver; `@parcel/watcher`, `@swc/core` — build-from-source fallbacks) are not needed by `next build` and stay unapproved: npm 11 still runs them with a notice, npm 12 skips them.
  - **Node is pinned to 24** (`"engines": { "node": "24.x" }`, `.nvmrc`), the major we test with locally (24.11.1). Vercel honours only the major: its Node 24 image brings its own npm minor (11.21 in the log), so the npm minor can still move under us — the next item is why that matters.
  - **The lockfile is valid for every npm in play.** HEAD's lockfile was accepted by npm 11.6.2's `npm ci` but **refused by npm 11.21's and 12's** (`Missing: @emnapi/runtime@1.11.3 from lock file`); Vercel's default `npm install` tolerates that, an `npm ci` would not. Synced with `npx npm@11.21.3 install --package-lock-only --ignore-scripts` (re-run it after any `npm install` with an older local npm — 11.6.2 drops those entries again, as it did when Z2 added `cloudinary`) — only optional wasm-fallback entries added, no installed version changed. If you ever switch the Install Command to `npm ci`, re-check with `npx npm@<vercel's npm> ci --dry-run`.
  - **GO1 (25 Dec 2026): updates without a major upgrade.** Re-synced the same way with npm 11.21.3; its `npm ci --dry-run` accepts the lockfile. `package.json` `overrides` now forces `uuid` 11.1.1 **under `exceljs` only**. Left, 5 high: `prisma`, `@prisma/config` and `effect` (the command line; fixed in Prisma 8, a major upgrade), and `unzipper` with `exceljs`. **Do not force `unzipper` 0.12.5**: it requires `@aws-sdk/client-s3`, which is not installed, and `next build` fails on the Excel import route.
  - `npm warn Unknown env config "cache-dir"` is Vercel's own npm setting; harmless.
- **The Prisma engine on Vercel.** `prisma/schema.prisma`'s generator lists `binaryTargets = ["native", "rhel-openssl-3.0.x"]`: Vercel's functions run on Amazon Linux 2023 (OpenSSL 3); on its build image `native` is the same file, so nothing doubles there, and the deployment carries its engine whatever machine ran `prisma generate`. Checked in a production build: `libquery_engine-rhel-openssl-3.0.x.so.node` is traced into the proxy's function and every route that imports Prisma.
- **Prisma's config is `prisma.config.ts`** (Z1; `package.json#prisma` is deprecated): the schema path and the seed command (`node scripts/with-env.ts prisma/seed.ts`), unchanged. With a config file Prisma no longer reads `.env` itself, so the config calls the project's one loader (`scripts/lib/env.ts`): `.env` without overriding anything set, or `.env.staging` under `KAYEDU_ENV=staging`. On Vercel there is no `.env` and nothing is read. `npx prisma migrate deploy` from your machine works as before.
- **The Terms and the Privacy Policy** are drafts until a lawyer approves them. To publish the final text, follow `docs/13-legal-review.md` §8; it is a code change and a deploy, not a variable. Everybody with an account is then asked once to agree.
- **Runtimes:** every page, route handler and the proxy (`proxy.ts`) run on the **Node.js** runtime; nothing uses Edge. The proxy is deployed as its own Node function with the Prisma query engine traced into it, so its per-request reads (Y2 access notices, Y19 account status) work on Vercel; each fails open, and a failure of the whole refresh logs and lets the request through (Z1). The proxy's reads count toward `connection_limit` like any other function's.
- **Region:** `vercel.json` pins functions to **`fra1`** (Frankfurt), next to the Supabase project. Keep the Supabase project in the same region (`eu-central-1` in the pooler hostname), or each query pays a cross-region round trip (~112 ms from Cairo, a few ms same-region — `02` §14).
- **Pooled vs direct.** The app at runtime uses `DATABASE_URL` (transaction pooler, `pgbouncer=true`). `DIRECT_URL` (session pooler, 5432) is only for migrations. Each function instance holds up to `connection_limit` (10) connections: keep `connection_limit × concurrent instances` under the pooler's limit (Supabase → Database → Connection Pooling).
- **Migrations are never run by the Vercel build.** Apply them as a deliberate release step from your machine, against the target project, **before** the first deploy and after any schema change:
  ```
  npx prisma migrate deploy
  ```
  (`DIRECT_URL` in your local env pointing at the target.) Never `migrate reset`, `db push --force-reset` or a shadow-database diff against a real URL (CLAUDE.md rule 7). After the first `migrate deploy` on a new project, run `npm run check:rls` against it before any data goes in.
- **First-time data:** a new project is empty. Loading the demo seed is a separate, deliberate local step (`npm run db:seed` with the project's own `DEV_PROJECT_REF`); it is not part of the deployment.
- **Staging project:** migrations go in with `npm run db:deploy:staging` (reads `.env.staging`); the whole sequence — migrate, seed, verify, `check:all`, e2e, reset — is `docs/staging.md`.

## 3. Supabase Auth settings

Supabase → Authentication → URL Configuration:

- **Site URL:** the deployment's origin (same as `NEXT_PUBLIC_APP_URL`).
- **Redirect URLs (allow-list):** `https://<origin>/**` — at minimum `https://<origin>/en/auth/confirm` and `https://<origin>/ar/auth/confirm` (the confirmation link lands on `/{locale}/auth/confirm`). Add `http://localhost:3000/**` only on a dev project. For Vercel previews add the specific preview origin; a wildcard preview pattern widens the allow-list, so prefer not to.
- **Confirm email** (Authentication → Sign In / Providers → Email): **on** for any real use. It needs a real SMTP sender — Supabase's built-in mailer is rate-limited and not for production (M20). With it off, use the demo override (§4) and treat every sign-up as unverified.
- **"Forgot password?" by email (GO2)** appears once `REQUIRE_EMAIL_CONFIRMATION=true`. Its link lands on `/{locale}/auth/confirm` like the confirmation one, so the redirect list above covers it. With Supabase's own email template the link works **only in the browser that asked for it**: on another device the person sees "Ask for a new link". To make it work everywhere, change Authentication → Emails → **Reset password** so its link is `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=recovery`. The app accepts both.
- Also at M20: the Turnstile keys (§1), leaked-password protection, delete the legacy dev auth users.

## 4. The confirm-email guard and the demo override

What the guard does (`instrumentation.ts` → `lib/auth/production-guard.ts`, `lib/auth/auth-config.ts`):

- "Production" means **`VERCEL_ENV === "production"` or `KAYEDU_ENV === "production"`** — *not* `NODE_ENV` (a preview build also has `NODE_ENV=production`). Preview and Development deployments are unguarded.
- On a production **server start** (Node runtime) it requires `REQUIRE_EMAIL_CONFIRMATION="true"` **and** a reachable Supabase `/auth/v1/settings` reporting `mailer_autoconfirm: false`. Otherwise it throws `AuthMisconfiguredError` and the instance does not serve. Separately, sign-in resolution (`resolveAppIdentity`) throws in production when `REQUIRE_EMAIL_CONFIRMATION` is not `true`.
- So: **a production deploy with Confirm email OFF refuses to serve** unless the override is set.

The override: `ALLOW_AUTO_CONFIRM_DEMO=yes` (exact value) on a production deployment lifts both checks, and logs a loud `!!! KayEdu: ALLOW_AUTO_CONFIRM_DEMO=yes … !!!` warning at start. It is off by default, ignored when `REQUIRE_EMAIL_CONFIRMATION=true`, and `check:security` asserts the guard still refuses without it. Since Z13 (D-Z13) a sign-up links itself to an unlinked staff-created person by email — and by phone only with `SIGNUP_PHONE_AUTOLINK=true` (UI2) — so with emails unverified a typed email is enough to take the record of a person who is at one branch only, or whose own email it is; staff can Unlink it from the person's page. **Remove it before a real centre** (M20).

### The email-change override (F2)

`ALLOW_UNVERIFIED_EMAIL_CHANGE=yes` (exact value) lets a signed-in person change their own email on **Account settings** (`/{locale}/account`) without a confirmation link: after their current password is checked (rate-limited per account and per IP), the Supabase admin API sets the new address **already confirmed** (so it needs `SUPABASE_SERVICE_ROLE_KEY`). Without it the email field is read-only ("coming soon"). It logs a loud `!!! KayEdu: ALLOW_UNVERIFIED_EMAIL_CHANGE=yes … !!!` warning at every server start, does nothing when `REQUIRE_EMAIL_CONFIRMATION=true` (then Supabase's own email-change flow mails a link to the new address, which lands on `/{locale}/auth/confirm`), and a **production deployment refuses to start** when both are set. It adds no hole the demo posture does not already have: with *Confirm email* off, anyone can already sign up with an address they do not control. **Remove it before a real centre** (M20).

## 5. Storage

### Cloudinary (Z2 — the store when its three variables are set)

Every branch logo, teacher photo, class cover, student photo and generated ID card is stored **private** (`type: "private"`) in Cloudinary under `kayedu/<env>/<bucket>/<centerId>/…` and reaches a browser only through a **10-minute signed download URL** (`https://api.cloudinary.com/v1_1/<cloud>/image/download?…&expires_at=…&signature=…`), which the three signing routes (`/api/logos`, `/api/teacher-photos`, `/api/class-images`) redirect to and the student photo `<img>`s use. On this plan a signed delivery URL would never expire (expiry needs token auth, Advanced plan), so nothing uses one. Docs: `02-architecture.md` §10, D-Z02.

After setting the variables (step 3 of §6) and before the first deploy that uses them:
1. **`npm run check:cloudinary`** from your machine with the deployment's three values (it needs no database): every line PASS — private upload, a 10-minute link, the unsigned URL refused, an altered or expired link refused, the same bytes back, the test objects deleted. Run it per environment (`KAYEDU_ENV=staging npm run check:cloudinary` for staging).
2. **Copy the existing files** — `npm run media:to-cloudinary` (dry run: counts only), then the same with `-- --apply`. Per environment; the exact commands are below. It never deletes from Supabase and skips what is already copied, so it is safe to repeat.
3. In the Cloudinary **Media Library**: everything sits under `kayedu/<env>/…` (`avatars`, `id-cards`, `logos`, `signatures`), each asset's type is **private** (an ID card is a *raw* file), and nothing of ours is `upload` (public) type. Nothing appears directly under the root.
4. In the app (DevTools → Network on a student page, a teacher's photo, a class card, a branch logo): an image request is either our route (`/api/logos/…` → 302) or `api.cloudinary.com/…/download?…&expires_at=…` — never `res.cloudinary.com/…/upload/…`. Opening an image link after 10 minutes gives 401.
5. Print a student's ID card: it still shows the student's photo and the branch logo (they are inlined into the card).

**Copying the existing files (once per environment, you run it):**
```
# dev (.env)
npm run media:to-cloudinary
npm run media:to-cloudinary -- --apply
# staging (.env.staging)
KAYEDU_ENV=staging npm run media:to-cloudinary
KAYEDU_ENV=staging npm run media:to-cloudinary -- --apply
# production: the production DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL and
# SUPABASE_SERVICE_ROLE_KEY and the three CLOUDINARY_* values set in the shell
KAYEDU_ENV=production npm run media:to-cloudinary -- --production
KAYEDU_ENV=production npm run media:to-cloudinary -- --production --apply
```
It refuses a production target without `--production`, and `--production` when the database or Supabase project is your dev or staging one.

### Supabase Storage (the fallback adapter, kept)

Buckets: `avatars`, `id-cards`, `logos`, `session-uploads`, `signatures`. The `20261017090100_sec2a_data_api_lockdown` migration (and `20261217150000_aa7_membership_signature`, for `signatures`) creates them **private** with size and MIME caps (it only warns if the migration role lacks privilege on `storage.buckets` — then create them by hand).

After `migrate deploy`, in Supabase → Storage check:
- All five buckets exist and show **Private** (no "Public" badge).
- No policy exists on `storage.objects` (zero policies = deny for everyone but the service role).
- `npm run check:rls` prints the bucket check clean.
- While the Supabase adapter is the one in use (no Cloudinary variables), a photo/logo URL is a short-lived **signed** URL (`…/object/sign/<bucket>/…?token=…`), never `/object/public/…`. Nothing is deleted from these buckets when Cloudinary takes over; they stay as the fallback and as the source of `media:to-cloudinary`.

## 6. Release order

Every deploy, in this order. Steps 1–3 are on your machine; nothing in the Vercel build runs a migration or a check.

1. **`npm run build` passes locally** (a static check since Z1, CLAUDE.md rule 1), and so does **`npm run check:messages`** (GO4: no page misses a text). It catches what `next dev` hides: a build-time env read, a server/client boundary, a module that only fails bundled. To try the production behaviour too: `VERCEL_ENV=production ALLOW_AUTO_CONFIRM_DEMO=yes npx next start` (the override only if the target runs the demo posture) and open `/en/login`, `/ar/login`, `/en/explore` and one signed-in page — read-only.
2. **Migrate the target database:** `npx prisma migrate deploy` with `DIRECT_URL` pointing at it (staging: `npm run db:deploy:staging`), then `npm run check:rls` against it. Never `migrate reset`, `db push` or a shadow-database diff (§2). **Images (Z2):** `npm run check:cloudinary` with the target's Cloudinary values, then `npm run media:to-cloudinary` (dry run, then `--apply`) for that environment (§5).
3. **Check the deployment's environment** (Vercel → Settings → Environment Variables, the right environment): `DATABASE_URL` and `DIRECT_URL` point at the database you just migrated; `NEXT_PUBLIC_SUPABASE_URL`/`_ANON_KEY` are that project's; `NEXT_PUBLIC_APP_URL` starts with `https://`; the three `CLOUDINARY_*` values and `MEDIA_UPLOADS_ENABLED=true` (Z2); the auth posture is either `REQUIRE_EMAIL_CONFIRMATION=true` (Confirm email on) or, for a demo only, `ALLOW_AUTO_CONFIRM_DEMO=yes`; nothing from "MUST NOT be set". A `NEXT_PUBLIC_*` change needs a new build (step 4).
4. **Deploy** (push, or Redeploy in Vercel). Watch the build log for errors and the first request's log for `AuthMisconfiguredError`, a `[kayedu]` warning, and `[kayedu] file storage: cloudinary (private, folder kayedu/prod)` (or `kayedu/preview`).
5. **The smoke list** below.

### Post-deploy smoke list

Do this by hand on the deployed URL, in a private window. Passwords are the seed's (`SEED_PASSWORD`; the admin has `SEED_ADMIN_PASSWORD`). Logins are in `docs/dev-accounts.md`.

1. **Log in as each role** and confirm it lands on its home with its own sidebar and no error page: `admin@…` (platform admin), `owner.center60@…`, `manager.downtown@…`, `receptionist.downtown@…`, `accountant.downtown@…`, `teacher.downtown@…`, `student.downtown@…`, `parent.family@…`. Try Arabic (RTL) and a phone-width window for at least one.
2. **Sign-up:** register a new account from `/register` — since Z12/Z13 it asks for a **mobile number** and the name **in English and in Arabic**; use a phone the seed does not hold (`01000001301` / `01000001302` link to Salma / Sherif — try that only on a seeded demo, `docs/dev-accounts.md` "Sign up and be linked by phone"). With Confirm email on, a confirmation email arrives and its link opens `/<locale>/auth/confirm`, then signs in. With the demo override, it signs in directly. Delete/ignore the test account afterwards.
3. **Images (Z2):** as an owner/manager/receptionist open a student → upload a small JPEG/PNG (< 1 MB); it must display and survive a reload, and its request must be `api.cloudinary.com/…/download?…&expires_at=…`. Upload a branch logo (Settings → Branding), a teacher's photo and a class cover: each shows on its page and on Explore/Discover cards. Generate and print a student's ID card: the photo and the logo are on it. In the Cloudinary Media Library the four new files are under `kayedu/prod/…`, private.
4. **Print a receipt:** as a receptionist/owner open a closed session with a payment → print/receipt view → browser print preview renders cleanly (no app chrome).
5. **Response headers** (browser DevTools → Network → any page → Headers, or `curl -I https://<origin>/en/login`): `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Content-Security-Policy` (since GO4 it blocks; its `script-src` has a `nonce-…` that changes on each load); **no** `Content-Security-Policy-Report-Only`, **no** `X-Powered-By`. The browser's console shows no "Refused to …" line.
6. **Start-up log:** Vercel → Logs shows no `AuthMisconfiguredError`; with either override (`ALLOW_AUTO_CONFIRM_DEMO`, `ALLOW_UNVERIFIED_EMAIL_CHANGE`) you see its loud warning (and know to remove it).
7. **Tenant sanity:** `manager.downtown` cannot see Nokhba's data; `teacher.shared` sees both branches' sessions only.
8. **Account settings:** as any role, open the user menu → Account settings; change the name and save; change the password with the wrong current password (refused), then the right one. With `ALLOW_UNVERIFIED_EMAIL_CHANGE=yes`, change the email to a fresh address and sign in with it; without it, the email field is read-only.

## 7. When a production page fails

*With Sentry on (GO4), the same failure is there too: search for the digest.*

The page says "This screen didn't load" and shows nothing else (by design: an error string can name another tenant's data). The log says the rest:

1. Vercel → the deployment → **Logs**, filter on `[kayedu]`. Two lines matter (Z1, D-Z01):
   - `[kayedu] request error route=/[locale]/… type=render method=GET digest=1234567890 error=TypeError code=…` — from `instrumentation.ts`'s `onRequestError`, one per server-side failure: the route **pattern**, what kind of work failed (`render`, `route`, `action`, `proxy`), the digest and the error's class.
   - `[kayedu] error boundary=(auth) digest=1234567890 error=Error` — from the boundary the person actually saw (`ErrorState` reports it). `digest=none (client-side error)` means it failed in the browser, not on the server.
2. The **same digest** joins them. Next's own `⨯ <Error> …` line with the stack is right above the `request error` line.
3. Neither line carries the path, the message or who was signed in. The page source carries the digest too (`data-dgst="…"`) if you only have a screenshot and a browser.
4. Common causes so far: a malformed env value (Z1); the start-up guard (`AuthMisconfiguredError` — every request fails with a plain 500 before any page renders, §4); a database the deployment's `DATABASE_URL` points at but nobody migrated (`P2021`/`P2022` — the table or column does not exist: run step 2 of §6).
