/**
 * `npm run check:cloudinary` (Z2, D-Z02) — one real round trip through the
 * app's own storage seam against the Cloudinary account of this environment
 * (`kayedu/dev`, or `kayedu/staging` under `KAYEDU_ENV=staging`). No database.
 *
 * Writes a PNG (bucket `avatars`) and an SVG card (bucket `id-cards`) under a
 * `_roundtrip/` key, checks every privacy rule a student's photo relies on,
 * then deletes both. AA7: the same for a signature (bucket `signatures`), and
 * what a signature may be — its path, PNG only, 200 KB. Prints PASS/FAIL lines and never a URL, a signature or a
 * secret. Exit 1 on any failure.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { storage } from "../lib/storage/index.ts";
import { cloudinaryConfigured, cloudinaryLocation, cloudinaryRoot } from "../lib/storage/cloudinary.ts";
import { AVATARS_BUCKET, ID_CARDS_BUCKET, SIGNATURES_BUCKET } from "../lib/storage-paths.ts";
import { signatureFilePureCases } from "./lib/aa7-cases.ts";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const TTL = 60 * 10;
let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
  if (!passed) failures++;
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const status = (url: string, method = "GET") => fetch(url, { method }).then((response) => response.status, () => 0);

if (!cloudinaryConfigured()) {
  console.error("Cloudinary is not configured (its three CLOUDINARY_* variables, docs/deploy-vercel.md §1) — nothing to check.");
  process.exit(1);
}

const version = Date.now().toString(36);
const pngKey = `_roundtrip/check.${version}.png`;
const svgKey = `_roundtrip/card.${version}.svg`;
const png = new Uint8Array(readFileSync(join(ROOT, "prisma/seed-data/media/student-yara.png")));
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#123456"/></svg>`;
const signatureKey = `_roundtrip/signature.${version}.png`;
const provider = storage();

console.log(`Cloudinary round trip in ${cloudinaryRoot()}/ (PNG ${png.byteLength} bytes, SVG ${svg.length} bytes)`);
try {
  check("the app's storage() is the Cloudinary adapter", provider.configured() && cloudinaryConfigured());
  check("upload a PNG as a private image", await provider.upload(AVATARS_BUCKET, pngKey, png, "image/png"));

  const signed = await provider.signedUrl(AVATARS_BUCKET, pngKey, TTL);
  const url = signed ? new URL(signed) : null;
  check("the signed URL is the Upload API's download endpoint", url?.host === "api.cloudinary.com" && /\/image\/download$/.test(url.pathname));
  const expiresAt = Number(url?.searchParams.get("expires_at") ?? 0);
  const left = expiresAt - Math.floor(Date.now() / 1000);
  check("it expires in 10 minutes", left > TTL - 30 && left <= TTL, `${left}s left`);
  check(
    "it names a private object and carries a signature, never the secret",
    url?.searchParams.get("type") === "private" && Boolean(url.searchParams.get("signature")) && !url.searchParams.has("api_secret"),
  );

  const fetched = signed ? await fetch(signed) : null;
  const bytes = fetched?.ok ? new Uint8Array(await fetched.arrayBuffer()) : null;
  check("fetching it gives 200 and the same bytes", fetched?.status === 200 && Buffer.from(bytes ?? []).equals(Buffer.from(png)), `status ${fetched?.status}`);

  const { publicId } = cloudinaryLocation(AVATARS_BUCKET, pngKey);
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  const privateDelivery = await status(`https://res.cloudinary.com/${cloud}/image/private/${publicId}.png`);
  const publicDelivery = await status(`https://res.cloudinary.com/${cloud}/image/upload/${publicId}.png`);
  check("the plain unsigned URL is refused (private delivery)", privateDelivery === 401 || privateDelivery === 404, `status ${privateDelivery}`);
  check("there is no public copy (upload delivery)", publicDelivery === 401 || publicDelivery === 404, `status ${publicDelivery}`);
  if (signed) {
    const tampered = await status(signed.replace(/signature=[^&]+/, "signature=0"));
    const extended = await status(signed.replace(/expires_at=\d+/, `expires_at=${expiresAt + 3600}`));
    check("an altered signature is refused", tampered === 401, `status ${tampered}`);
    check("a moved expiry is refused", extended === 401, `status ${extended}`);
  }

  const short = await provider.signedUrl(AVATARS_BUCKET, pngKey, 3);
  const before = short ? await status(short) : 0;
  await sleep(6000);
  const after = short ? await status(short) : 0;
  check("a 3-second URL works at once and is refused after it expires", before === 200 && after === 401, `${before} then ${after}`);

  const downloaded = await provider.download(AVATARS_BUCKET, pngKey);
  check("download() returns the original bytes", Buffer.from(downloaded ?? []).equals(Buffer.from(png)));
  const stamp = await provider.lastModified(AVATARS_BUCKET, pngKey);
  check("lastModified() is the upload time", stamp !== null && Math.abs(stamp.getTime() - Date.now()) < 5 * 60_000, stamp?.toISOString() ?? "null");

  // AA7 — a signature: private, and only through the expiring link.
  check("upload a signature as a private image", await provider.upload(SIGNATURES_BUCKET, signatureKey, png, "image/png"));
  const signatureLink = await provider.signedUrl(SIGNATURES_BUCKET, signatureKey, TTL);
  const signaturePublicId = cloudinaryLocation(SIGNATURES_BUCKET, signatureKey).publicId;
  check("its signed link works, its plain URL does not", (signatureLink ? await status(signatureLink) : 0) === 200 && [401, 404].includes(await status(`https://res.cloudinary.com/${cloud}/image/private/${signaturePublicId}.png`)));

  check("upload the SVG card (raw)", await provider.upload(ID_CARDS_BUCKET, svgKey, new Blob([svg], { type: "image/svg+xml" }), "image/svg+xml"));
  const card = await provider.download(ID_CARDS_BUCKET, svgKey);
  check("the card comes back byte-identical", Buffer.from(card ?? []).toString("utf8") === svg);
} finally {
  await provider.remove(AVATARS_BUCKET, [pngKey]).catch(() => undefined);
  await provider.remove(ID_CARDS_BUCKET, [svgKey]).catch(() => undefined);
  await provider.remove(SIGNATURES_BUCKET, [signatureKey]).catch(() => undefined);
}
check("the signature test object is deleted", (await provider.lastModified(SIGNATURES_BUCKET, signatureKey)) === null);
check("both test objects are deleted", (await provider.lastModified(AVATARS_BUCKET, pngKey)) === null && (await provider.lastModified(ID_CARDS_BUCKET, svgKey)) === null);

console.log("\nAA7 — what a signature may be");
await signatureFilePureCases(check);

if (failures > 0) {
  console.error(`\n${failures} Cloudinary check(s) failed.`);
  process.exit(1);
}
console.log("\nAll Cloudinary checks passed.");
