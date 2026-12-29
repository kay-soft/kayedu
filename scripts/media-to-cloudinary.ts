/**
 * `npm run media:to-cloudinary` (Z2, D-Z02) — copies every stored image and
 * ID card from Supabase Storage to Cloudinary, at the same key, once.
 *
 *   npm run media:to-cloudinary                         dry run: counts only
 *   npm run media:to-cloudinary -- --apply              copy
 *   KAYEDU_ENV=staging npm run media:to-cloudinary …    staging (.env.staging)
 *   KAYEDU_ENV=production … npm run media:to-cloudinary -- --production [--apply]
 *
 * What it reads: every key in `Center.logoPath`, `ClassGroup.coverKey`
 * (bucket `logos`), `Membership.photoKey`, `StudentProfile.photoUrl` (bucket
 * `avatars`), `Membership.signatureKey` (bucket `signatures`, AA7), and each student's ID card (`id-cards`, `{centerId}/{id}.svg` —
 * a profile without a card is not "missing"). A key outside its row's centre
 * folder is refused, never copied.
 *
 * Per object: already in Cloudinary → skipped (so it is resumable and
 * idempotent); else downloaded from Supabase and uploaded through the
 * Cloudinary adapter (private, `kayedu/<env>/<bucket>/…`). It **never deletes**
 * anything in Supabase, and it prints counts only — never a key, a URL or a
 * secret. It refuses a production target without `--production`, and
 * `--production` without the production folder (`KAYEDU_ENV=production`).
 */
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

import { PrismaClient } from "@prisma/client";

import { cloudinaryConfigured, cloudinaryRoot, cloudinaryStorage } from "../lib/storage/cloudinary.ts";
import { supabaseStorage } from "../lib/storage/supabase.ts";
import {
  AVATARS_BUCKET,
  ID_CARDS_BUCKET,
  LOGOS_BUCKET,
  PAYMENT_PROOFS_BUCKET,
  SIGNATURES_BUCKET,
  isPathInCenter,
  isPaymentProofPath,
  sniffImageType,
  studentIdCardPath,
  type StorageBucket,
} from "../lib/storage-paths.ts";
import { projectRefOf } from "../prisma/seed-data/auth.ts";
import { productionTargetReason } from "../prisma/seed-data/production-refs.ts";

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const production = args.has("--production");
const CONCURRENCY = 6;

function stop(message: string): never {
  console.error(`media:to-cloudinary: ${message}`);
  process.exit(1);
}

const productionReason = productionTargetReason();
const root = cloudinaryRoot();
if (productionReason && !production) stop(`refusing a production target (${productionReason}) without --production.`);
if (root === "kayedu/prod" && !production) stop("refusing to write kayedu/prod without --production.");
if (production && root !== "kayedu/prod") {
  stop(`--production writes kayedu/prod, but this environment's folder is ${root}. Set KAYEDU_ENV=production with the production DATABASE_URL and Supabase keys.`);
}
if (production) {
  // The loader fills anything unset from .env — so a production run that forgot
  // the production DATABASE_URL would read dev's files into kayedu/prod.
  const known = [".env", ".env.staging"]
    .filter((file) => existsSync(file))
    .flatMap((file) => {
      const values = parseEnv(readFileSync(file, "utf8"));
      return [projectRefOf(values.DATABASE_URL), projectRefOf(values.NEXT_PUBLIC_SUPABASE_URL)];
    })
    .filter((ref): ref is string => Boolean(ref));
  for (const name of ["DATABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"] as const) {
    const ref = projectRefOf(process.env[name]);
    if (!ref || known.includes(ref)) stop(`--production needs the production ${name} set in the shell; this one is ${ref ? "the dev or staging project's" : "missing"}.`);
  }
}
if (!cloudinaryConfigured()) stop("Cloudinary is not configured (its three CLOUDINARY_* variables, docs/deploy-vercel.md §1).");
if (!supabaseStorage.configured()) stop("Supabase Storage is not configured (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) — nothing to copy from.");

type Item = { label: string; bucket: StorageBucket; key: string; card: boolean };
type Counts = { copied: number; alreadyThere: number; missing: number; failed: number; refused: number; noCard: number };
const zero = (): Counts => ({ copied: 0, alreadyThere: 0, missing: 0, failed: 0, refused: 0, noCard: 0 });
const counts: Record<string, Counts> = {};

const prisma = new PrismaClient();

async function collect(): Promise<Item[]> {
  const items: Item[] = [];
  const add = (label: string, bucket: StorageBucket, centerId: string, key: string | null, card = false) => {
    counts[label] ??= zero();
    if (!key) return;
    if (!isPathInCenter(centerId, key)) {
      counts[label].refused++;
      return;
    }
    items.push({ label, bucket, key, card });
  };

  for (const row of await prisma.center.findMany({ where: { logoPath: { not: null } }, select: { id: true, logoPath: true } })) {
    add("branch logos", LOGOS_BUCKET, row.id, row.logoPath);
  }
  for (const row of await prisma.classGroup.findMany({ where: { coverKey: { not: null } }, select: { centerId: true, coverKey: true } })) {
    add("class covers", LOGOS_BUCKET, row.centerId, row.coverKey);
  }
  for (const row of await prisma.membership.findMany({ where: { photoKey: { not: null } }, select: { centerId: true, photoKey: true } })) {
    add("teacher photos", AVATARS_BUCKET, row.centerId, row.photoKey);
  }
  for (const row of await prisma.membership.findMany({ where: { signatureKey: { not: null } }, select: { centerId: true, signatureKey: true } })) {
    add("signatures", SIGNATURES_BUCKET, row.centerId, row.signatureKey);
  }
  for (const row of await prisma.studentProfile.findMany({ select: { id: true, centerId: true, photoUrl: true } })) {
    add("student photos", AVATARS_BUCKET, row.centerId, row.photoUrl);
    add("ID cards", ID_CARDS_BUCKET, row.centerId, studentIdCardPath(row.centerId, row.id), true);
  }
  // KayEdu's own, in no branch's folder (D-SUB-8).
  for (const row of await prisma.platformPaymentProof.findMany({ where: { imageKey: { not: null } }, select: { paymentId: true, imageKey: true } })) {
    counts["payment proofs"] ??= zero();
    if (isPaymentProofPath(row.paymentId, row.imageKey!)) items.push({ label: "payment proofs", bucket: PAYMENT_PROOFS_BUCKET, key: row.imageKey!, card: false });
    else counts["payment proofs"].refused++;
  }
  return items;
}

function contentTypeOf(item: Item, bytes: Uint8Array): string | null {
  if (item.card) return "image/svg+xml";
  return sniffImageType(bytes);
}

async function handle(item: Item): Promise<void> {
  const tally = counts[item.label];
  try {
    if (await cloudinaryStorage.lastModified(item.bucket, item.key)) {
      tally.alreadyThere++;
      return;
    }
    if (!apply) {
      const exists = await supabaseStorage.lastModified(item.bucket, item.key);
      if (exists) tally.copied++;
      else if (item.card) tally.noCard++;
      else tally.missing++;
      return;
    }
    const bytes = await supabaseStorage.download(item.bucket, item.key);
    if (!bytes) {
      if (item.card) tally.noCard++;
      else tally.missing++;
      return;
    }
    const type = contentTypeOf(item, bytes);
    if (!type) {
      tally.failed++;
      return;
    }
    if (await cloudinaryStorage.upload(item.bucket, item.key, bytes, type)) tally.copied++;
    else tally.failed++;
  } catch (error) {
    tally.failed++;
    console.error(`  failed (${item.label}): ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`);
  }
}

async function main(): Promise<void> {
  console.log(`media:to-cloudinary — ${apply ? "APPLY (copies)" : "dry run (no writes; pass --apply to copy)"}`);
  console.log(`  database project: ${projectRefOf(process.env.DATABASE_URL) ?? "local"}; Supabase project: ${projectRefOf(process.env.NEXT_PUBLIC_SUPABASE_URL) ?? "?"}`);
  console.log(`  Cloudinary folder: ${root}/ — private; Supabase is never written or deleted from`);

  const items = await collect();
  console.log(`  ${items.length} candidate object(s) (ID cards: one per student profile, most have none)\n`);

  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await handle(item);
        done++;
        if (done % 100 === 0) console.log(`  … ${done}/${items.length}`);
      }
    }),
  );

  const verb = apply ? "copied" : "to copy";
  const total = zero();
  for (const [label, tally] of Object.entries(counts)) {
    console.log(
      `  ${label.padEnd(15)} ${verb}: ${tally.copied}, already there: ${tally.alreadyThere}, missing in Supabase: ${tally.missing}, failed: ${tally.failed}` +
        (tally.refused ? `, refused (key outside its centre): ${tally.refused}` : "") +
        (label === "ID cards" ? `, no card: ${tally.noCard}` : ""),
    );
    for (const field of Object.keys(total) as (keyof Counts)[]) total[field] += tally[field];
  }
  console.log(
    `\n  total           ${verb}: ${total.copied}, already there: ${total.alreadyThere}, missing in Supabase: ${total.missing}, failed: ${total.failed}` +
      (total.refused ? `, refused: ${total.refused}` : ""),
  );
  if (total.failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
