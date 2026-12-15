# Batch AA — standing rules (read before every AA prompt)

These prompts run unattended. Do not stop to ask for approval. Decide, write down what you decided (D-AA<n>-<k>), and carry on. Only the STOP conditions below end a prompt early.

## Never
- Never reset, wipe or drop a database. Never run `prisma migrate dev`, `prisma migrate reset`, `prisma db push`, `npm run db:migrate`, `db:wipe-dev`, `db:seed` or `seed:verify`.
- Never weaken the auth guard, the ban and session cut-off, the confirm-email guard, RLS, rate limits, tenant isolation (centerId on every tenant read and write), or the support-mode money refusal.
- Never commit, push or open a PR. Stage with `git add -A` at the end, and print the COMMIT message the prompt gives you (adjust it only if the work changed).
- Never log Cloudinary secrets or signed URLs. Never put a name, contact or free text in an audit row (D-20).
- Never UPDATE a payment's money fields. Corrections are void (with a reason and an audit row) plus a new payment (CLAUDE.md rule 2). Money is integer piastres. Every cut goes through lib/money.ts.

## Migrations: you apply them yourself, no approval needed
1. Edit prisma/schema.prisma.
2. Run a read-only diff: `npx prisma migrate diff --from-url "$DIRECT_URL" --to-schema-datamodel prisma/schema.prisma --script` (staging's DIRECT_URL, KAYEDU_ENV=staging). Never with a shadow database.
3. Hand-write the migration folder `prisma/migrations/<timestamp>_aa<n>_<slug>/migration.sql` from that diff. Then:
   - Every new table gets `ENABLE ROW LEVEL SECURITY`.
   - Every new trigger function gets `REVOKE ALL ... FROM PUBLIC, anon, authenticated`.
   - Delete every generated `DROP INDEX` of a hand-written partial index (the list is CLAUDE.md rule 7).
   - Be additive where you can. A column you stop using is marked DEPRECATED in the schema and docs, and is not dropped.
   - Before any CHECK or NOT NULL, check read-only that existing rows satisfy it.
4. Apply to staging: `npm run db:deploy:staging`.
5. Apply to dev: `npx prisma migrate deploy` with KAYEDU_ENV unset.
6. `npx prisma generate`.
7. If the migration changes data (a backfill or a re-point), print the counts of the changed rows, read-only, before and after, into the log.

## Seed
Update the seed files (prisma/seed*, scripts) so a future reseed produces data that fits the new model. Do not run them. In the log, say what changed and whether staging and dev need a reseed. The user reseeds.

## Checks for each prompt
- Run only `npx tsc --noEmit` and `npx eslint .`, and `npx prisma validate` when the schema changed. All must pass before you finish.
- **Do not run** any `check:*` gate, `check:all`, `gates:users` or `e2e` (AA-FINAL does that).
- **Do write** the tests for what you changed: update or add the `check:*` gate assertions and the e2e specs (e2e/*.spec.ts, @write tags on specs that write) that cover your changes, and update the ones your change makes stale. List them in the log under "Tests written (not run)".

## Protected assertions
Never edit an assertion about money, permissions, tenant isolation, reveal rules (correct answers and scores) or audit content, unless your prompt lists it under OLD -> NEW. If an unlisted one is made stale by your change, do not edit it and do not stop. Add it to "## Needs your approval" in docs/batch-AA-log.md (file, test, the old text, the new text you propose, and why), and carry on. Adding a new assertion is always allowed.

## STOP conditions (end the prompt, log "stopped", explain)
- Staging cannot be reached for a migration.
- A migration fails, or its read-only check finds rows that would break it, and the fix is not obvious and safe.
- Doing the prompt would break a "Never" rule above.

## Docs
Keep the docs in sync, in the same prompt (CLAUDE.md rule 3): 00-master-product-spec.md (a "### AA-batch" block in §5.1 with each D-AA decision, and any §2/§2.2 row the change reverses, saying "Re-decided at AA<n>"), 01-data-model.md, 02-architecture.md, 03-build-order.md (an "AA-batch" entry), 04-design-system.md, 05-phase-2-backlog.md (remove an item that is now built), CLAUDE.md (only where a rule changes).

## Log
Append your section to docs/batch-AA-log.md using the template. Then update your row in "## Summary" and your items' Status in "## Items". Write it so the reviewer can read it without the code: what a user now sees, every decision taken, the migration and its counts, the tests written, the assertions changed, and the manual checks (numbered, EN + AR, 375px + 1280px).

## Everything must work
- In both locales (AR is RTL; logical properties only; every string through next-intl).
- At 375px and 1280px (CLAUDE.md rule 4).
- In light mode, and from AA3 onward in dark mode too.
- Through `displayName(person, locale)` for every person name, and through the catalog resolver for every catalog name.

## Item → prompt map
AA1: T2 T6 T9 T10 T12 T14 T15 T16 T23 T27 T38 T40 T41
AA2: T30 T31 T34 T39 T44 T52 T54 T56 T57
AA3: T19 T33(spelling) T45
AA4: T11 T20 T35 T55
AA5: T4 T13 T42 T53
AA6: T17 T21
AA7: T18 T22 T29 T47
AA8: T24 T25 T26 T28 T48
AA9: T1 T3 T5 T7 T8 T49
AA10: T32 T33(links) T37
AA11: T46
AA12: T36 T43 T50 T51
