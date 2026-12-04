# Z-batch log — deployment fixes

The Z-batch fixes what the first Vercel deployment found (Dec 2026). It follows `docs/batch-Y-log.md`, which is closed, and uses the same template. Each prompt appends its own section at the end and updates the table. Decisions are recorded under the prompt's own ID (D-Z01 for Z1, …) in `docs/00-master-product-spec.md` §5.1 "Z-batch"; delivery notes are in `docs/03-build-order.md` "Z-batch".

## Prompts

| ID | Title | Status | Migration |
|---|---|---|---|
| Z1 | Every page failed on Vercel; the Next.js advisory; production errors in the log | done (`check:security` on staging not completed cleanly — network; to re-run once) | — |

## Log template (append one section per prompt)

```
## <ID> — <title>
- Status: done | stopped (why)
- Testing items: <numbers from the list>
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

## Z1 — Every page failed on Vercel; the Next.js advisory; production errors in the log
- Status: done
- Testing items: the Vercel report — every page, signed out too (`/en/login`), showed "This screen didn't load"; `next dev` was fine. The Vercel log was **not** pasted into the prompt (its placeholder was left in), so the cause was found by reproducing a production build.
- What changed:
  - **Every page renders on a production build again, whatever `NEXT_PUBLIC_APP_URL` holds.** Root cause: the root layout built `metadataBase` with `new URL(NEXT_PUBLIC_APP_URL)`; a value without `https://` (`kayedu-demo.vercel.app`) threw `TypeError: Invalid URL` while Next resolved every page's metadata, so the page's form rendered and its error boundary replaced it (reproduced on 16.4.1: `data-dgst` in every page, `⨯ TypeError: Invalid URL … code: 'ERR_INVALID_URL'` in the log). `lib/app-origin.ts` is now the only reader of the variable; it never throws, reads a bare host as `https://` + host, and the start-up log says what it repaired.
  - **A production failure is findable in the log:** `[kayedu] request error route=… type=… digest=…` for every server-side error (`onRequestError`), and `[kayedu] error boundary=(group) digest=…` for the boundary a person saw. Same digest in both; never a path, message or person.
  - **Next.js 16.4.6** (was 16.4.1, seven advisories fixed in 16.4.5); `next dev` and `next build` no longer stop on Next's upgrade notice.
  - **The proxy fails safe as a whole:** a failure of the session refresh logs and lets the request through; the page's `getAppIdentity` still enforces the ban, the forced change and the cut-off.
  - **`npm run build` is a static check** and the first step of every release.
- Decisions taken (D-Z01): (1)–(7) in `docs/00` §5.1 "Z-batch". The choices the prompt left open: **16.4.6, not 16.5.0** (the newest patch on the installed line closes the advisory; 16.5.0 is a two-day-old minor with changed defaults — (5)); a bare host is **repaired, not refused** (fail safe — (1)); the proxy's reads **stay in the proxy** (supported on the Node runtime, already fail open — (3)); the boundary report is a **Server Action with closed inputs**, not a route handler, and needs no session (a signed-out page can fail — (4)).
- Migration: none. None needed: the cause was not a schema gap. (Before a deployment that uses its own database, `npx prisma migrate deploy` against it, as always — `docs/deploy-vercel.md` §6.)
- Seed: none
- Checks run: `npx tsc --noEmit` -> pass; `npx eslint .` -> pass; `npm run build` -> pass on 16.4.6 (on 16.4.1 it stopped once on the advisory notice, then passed on retry); `npm run check:public` -> pass (new `appOrigin` block); `npm run check:design` -> pass (new boundary-name block); `npm run check:account` -> pass; `npm audit --omit=dev` -> `next` no longer listed (Prisma's `effect` advisory remains, out of scope). **Production builds under `VERCEL_ENV=production` + `ALLOW_AUTO_CONFIRM_DEMO=yes` on the dev `.env`, read-only GETs:** (a) 16.4.1 with `.env`'s own `NEXT_PUBLIC_APP_URL` — no failure (it is a valid URL); (b) 16.4.1 with `NEXT_PUBLIC_APP_URL=kayedu-demo.vercel.app` — every page failed (reproduced); (c) 16.4.6 + fix, same bad value — every page clean, the start-up warning printed; (d) 16.4.6 + fix, an unreachable `DATABASE_URL` — `/en/explore` logged `[kayedu] request error route=/[locale]/explore type=render method=GET digest=3065054324 error=PrismaClientInitializationError`; (e) 16.4.6 + fix, normal env — signed out `/en/login`, `/ar/login`, `/en/explore`, `/ar/explore`, `/en/register`; signed in `owner.center60` (`/select-center`, the hub), `manager.downtown` (`/dashboard`, `/students`), `teacher.downtown` (`/teacher/dashboard`), `student.downtown` (`/student/schedule`), `parent.family` (`/parent`), `admin` (`/admin/centers`), each in `en` and `ar` — 200, no error digest. One pass hit `P1017 Server has closed the connection` from the dev pooler (Cairo → Frankfurt, as in Y24) on two requests; the re-run was clean. Without `ALLOW_AUTO_CONFIRM_DEMO`/`REQUIRE_EMAIL_CONFIRMATION` the start-up guard refuses (plain 500, "Failed to prepare server") — by design, unchanged. `next dev` on 16.4.6 starts without the notice. **`check:security` on staging:** see "For review". Not run: `check:all`, e2e (not asked; no spec reads the changed code).
- Assertions changed: none moved. Added: `check:public` — `appOrigin` cases, `appOriginProblem`, "NEXT_PUBLIC_APP_URL is read only through lib/app-origin.ts (and the start-up guard's unset warning)", "the root layout's metadataBase comes from appOrigin()"; `check:design` — "every error.tsx passes its own boundary name, and ERROR_BOUNDARIES lists exactly them", "ErrorState reports the boundary, digest and error class once per error".
- Docs changed: `docs/deploy-vercel.md` (the Z1 note, §1 `NEXT_PUBLIC_APP_URL` needs `https://`, §2 the Next version and runtimes, §6 the release order, §7 when a production page fails); `docs/02-architecture.md` (§3 where the proxy runs and how it fails, §13 production builds and failures, §16 `NEXT_PUBLIC_APP_URL`); `docs/00-master-product-spec.md` §5.1 "Z-batch" (D-Z01); `docs/03-build-order.md` "Z-batch" (Z1); `docs/04-design-system.md` (Error state reports itself); `CLAUDE.md` rule 1 (`npm run build`); this log (new — the Y log is closed).
- Manual checks:
  1. **On Vercel, set `NEXT_PUBLIC_APP_URL` to the deployment's origin with `https://`** (Production, and Preview with its own origin) and redeploy. Open `/en/login`, `/ar/login` and `/en/explore` signed out (375px and 1280px): the sign-in form and Explore render, no "This screen didn't load".
  2. Vercel → Logs after the first request: no `[kayedu] NEXT_PUBLIC_APP_URL …` warning (if there is one, it says what to set), no `AuthMisconfiguredError`; with the demo override, its loud warning.
  3. Sign in as each role (`docs/deploy-vercel.md` §6, smoke list item 1) in EN and AR: each lands on its home with no error page.
  4. To see the logging work: open a page that fails (e.g. a preview deployment pointed at an unreachable database), then filter the logs on `[kayedu]` — a `request error` line and an `error boundary` line with the same digest.
  5. `npm run dev` starts without stopping on an upgrade notice.
- For review:
  - **The Vercel log was not available.** The reproduced cause matches every symptom (every page, signed out too, the boundary rather than a 500, dev unaffected) and nothing else that differs in production reproduced it. If the Vercel log for a failing request shows a different error, look it up by its digest (§7 of `docs/deploy-vercel.md`) — the new lines make that one search.
  - **`check:security` on staging** (the proxy changed): the first attempt could not reach the staging pooler; the second ran 58 checks green with SEC-02 and SEC-03 failing on "Can't reach database server" before the tool's 10-minute limit stopped it; the third overlapped the tail of the second (the tool's timeout did not stop its Node process at once) and finished **70 pass, 11 fail — every failure a fixture error, none an assertion**: ten `Foreign key constraint violated on … _centerId_fkey` (the overlapping run's pre-clean deleted the gate's fixture centre) and one `Can't reach database server`. The 11 are SEC-02, F2, Y19, SEC-03, SEC-04, SEC-09, SEC-16, Y3, SEC-11, SEC-47, SEC-63; Y19 holds the proxy's two static assertions, which therefore did not evaluate (`lib/supabase/proxy.ts`, which they read, is unchanged). **Re-run `KAYEDU_ENV=staging npm run check:security` once, alone, on a stable connection.** The next run's pre-clean removes any fixture a stopped run left (`scripts/lib/gate-db.ts`).
  - The share image (`app/opengraph-image.png`) is not emitted on `/[locale]` pages, and `next build` warns that `metadataBase` is unset while resolving it — pre-existing since Y23, cosmetic, unchanged here (the brand placeholders are Y-batch open item 6).
  - From the Y-batch "Still open": item 3 (the proxy's per-request reads on Vercel) — they are supported there and fail safe (D-Z01 (2)–(3)); their cost stays to watch. The Next.js advisory is closed.
