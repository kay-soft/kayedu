import { defineConfig } from "prisma/config";

import { loadEnv } from "./scripts/lib/env.ts";

/**
 * Prisma CLI configuration (Z1) — moved here from `package.json#prisma`, which
 * Prisma deprecates. Same schema path, same seed command.
 *
 * Once this file exists the CLI no longer loads `.env` itself ("Prisma config
 * detected, skipping environment variable loading"), so it calls the project's
 * one loader (`scripts/lib/env.ts`, S1): `.env` without overriding anything
 * already set — what Prisma did — and, under `KAYEDU_ENV=staging`,
 * `.env.staging` with the dev keys blanked and the dev-project clash check.
 * Idempotent, so `npm run db:deploy:staging` (with-env, then Prisma) loads the
 * same values twice. On Vercel there is no `.env`: the project's environment
 * is already in `process.env` and nothing is read.
 */
loadEnv();

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    seed: "node scripts/with-env.ts prisma/seed.ts",
  },
});
