// Relative imports (Z2): the seed uploads its placeholder images through this module.
import { storage } from "../storage/index.ts";
import {
  AVATARS_BUCKET,
  ID_CARDS_BUCKET,
  LOGOS_BUCKET,
  MAX_COVER_BYTES,
  MAX_LOGO_BYTES,
  MAX_PHOTO_BYTES,
  MAX_PROOF_BYTES,
  MAX_SIGNATURE_BYTES,
  MAX_SIGNATURE_EDGE,
  PAYMENT_PROOFS_BUCKET,
  SIGNATURES_BUCKET,
  assertPathInCenter,
  centerLogoPath,
  classCoverPath,
  isPaymentProofPath,
  membershipSignaturePath,
  paymentProofPath,
  photoExtensionFor,
  pngSize,
  sniffImageType,
  studentIdCardPath,
  teacherPhotoPath,
  type StorageBucket,
} from "../storage-paths.ts";

/**
 * Tenant-scoped file access (docs/02-architecture.md §10).
 *
 * SYS: the provider is behind `lib/storage` (`storage()` — Cloudinary when it
 * is configured, else Supabase Storage, Z2); this module never names a provider. It is the policy
 * layer every caller uses: keys built here, re-checked against the centre,
 * uploads typed by their bytes — then handed to the provider.
 *
 * The rule mirrors `lib/db/scoped.ts`: nothing reaches Storage without a
 * resolved `centerId`. Paths are built by `centerObjectPath()` and any path
 * read back from the database is re-checked with `assertPathInCenter()` before
 * it is signed, downloaded or deleted — a stored path pointing at another
 * center is refused, not served.
 */

/** How long a card/photo link stays valid. Long enough to print, not to share. */
const SIGNED_URL_TTL_SECONDS = 60 * 10;

type UploadRefusal = "photoType" | "photoTooLarge" | "storage";

/**
 * Reads an uploaded image and decides its type from its **bytes** (SEC-54):
 * PNG/JPEG/WebP only, whatever `File.type` claims, under `maxBytes`. The
 * stored object's content type is the sniffed one.
 */
export async function readRasterImage(
  file: File,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array; type: string; extension: string } | { ok: false; error: UploadRefusal }> {
  if (file.size > maxBytes) return { ok: false, error: "photoTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > maxBytes) return { ok: false, error: "photoTooLarge" };
  const type = sniffImageType(bytes);
  const extension = type ? photoExtensionFor(type) : null;
  if (!type || !extension) return { ok: false, error: "photoType" };
  return { ok: true, bytes, type, extension };
}

/**
 * A centre's logo (D-25 (b)) — into the private `logos` bucket under the
 * centre's own folder, raster only by its bytes, size-capped. Served only
 * through `/api/logos/[centerId]` as a short-lived signed URL.
 */
export async function uploadCenterLogo(
  centerId: string,
  file: File,
): Promise<{ ok: true; path: string } | { ok: false; error: UploadRefusal }> {
  const image = await readRasterImage(file, MAX_LOGO_BYTES);
  if (!image.ok) return image;
  const path = centerLogoPath(centerId, image.extension, Date.now().toString(36));
  const stored = await storage().upload(LOGOS_BUCKET, path, image.bytes, image.type);
  return stored ? { ok: true, path } : { ok: false, error: "storage" };
}

/**
 * A teacher's photo at one branch (U9) — into the private `avatars` bucket
 * under the branch's own folder, raster only by its bytes, about 1 MB. The
 * stem is the Membership id; the version busts cached copies of a replaced one.
 */
export async function uploadTeacherPhoto(
  centerId: string,
  membershipId: string,
  file: File,
): Promise<{ ok: true; path: string } | { ok: false; error: UploadRefusal }> {
  const image = await readRasterImage(file, MAX_PHOTO_BYTES);
  if (!image.ok) return image;
  return storeTeacherPhoto(centerId, membershipId, image);
}

/** Writes one already-checked image under a branch's folder — also the "all my branches" copy. */
export async function storeTeacherPhoto(
  centerId: string,
  membershipId: string,
  image: { bytes: Uint8Array; type: string; extension: string },
): Promise<{ ok: true; path: string } | { ok: false; error: UploadRefusal }> {
  const path = teacherPhotoPath(centerId, membershipId, image.extension, Date.now().toString(36));
  const stored = await storage().upload(AVATARS_BUCKET, path, image.bytes, image.type);
  return stored ? { ok: true, path } : { ok: false, error: "storage" };
}

/** A class cover (U9) — into the private `logos` bucket under the branch's folder, 512 KB. */
export async function uploadClassCover(
  centerId: string,
  classGroupId: string,
  file: File,
): Promise<{ ok: true; path: string } | { ok: false; error: UploadRefusal }> {
  const image = await readRasterImage(file, MAX_COVER_BYTES);
  if (!image.ok) return image;
  const path = classCoverPath(centerId, classGroupId, image.extension, Date.now().toString(36));
  const stored = await storage().upload(LOGOS_BUCKET, path, image.bytes, image.type);
  return stored ? { ok: true, path } : { ok: false, error: "storage" };
}

/** Reads a signature (AA7): a PNG by its bytes, at most 200 KB and 2000 pixels a side. */
export async function readSignatureImage(
  file: File,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; error: "signatureType" | "signatureTooLarge" }> {
  if (file.size > MAX_SIGNATURE_BYTES) return { ok: false, error: "signatureTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_SIGNATURE_BYTES) return { ok: false, error: "signatureTooLarge" };
  const size = pngSize(bytes);
  if (!size || size.width === 0 || size.height === 0) return { ok: false, error: "signatureType" };
  if (Math.max(size.width, size.height) > MAX_SIGNATURE_EDGE) return { ok: false, error: "signatureTooLarge" };
  return { ok: true, bytes };
}

/** Writes a checked signature under the branch's folder in the private `signatures` bucket. */
export async function storeMembershipSignature(
  centerId: string,
  membershipId: string,
  bytes: Uint8Array,
): Promise<string | null> {
  const path = membershipSignaturePath(centerId, membershipId, Date.now().toString(36));
  return (await storage().upload(SIGNATURES_BUCKET, path, bytes, "image/png")) ? path : null;
}

// ── KayEdu's own: the picture of a transfer (D-SUB-8) ──────────────────────
// No branch's file, so no centerId: the caller is a platform admin (checked by
// lib/db/payment-proofs.ts) and the key must be under the payment's own folder.

/** Reads a transfer's picture before anything is recorded: PNG, JPEG or WebP by its bytes. */
export function readPaymentProof(file: File) {
  return readRasterImage(file, MAX_PROOF_BYTES);
}

export async function storePaymentProof(paymentId: string, image: { bytes: Uint8Array; type: string; extension: string }): Promise<string | null> {
  const path = paymentProofPath(paymentId, image.extension, Date.now().toString(36));
  return (await storage().upload(PAYMENT_PROOFS_BUCKET, path, image.bytes, image.type)) ? path : null;
}

export async function paymentProofUrl(paymentId: string, path: string): Promise<string | null> {
  return isPaymentProofPath(paymentId, path) ? storage().signedUrl(PAYMENT_PROOFS_BUCKET, path, SIGNED_URL_TTL_SECONDS) : null;
}

export async function removePaymentProofObject(paymentId: string, path: string): Promise<void> {
  if (isPaymentProofPath(paymentId, path)) await storage().remove(PAYMENT_PROOFS_BUCKET, [path]);
}

/** Writes the generated card. Deterministic path — regenerating replaces it. */
export async function uploadIdCard(
  centerId: string,
  studentProfileId: string,
  svg: string,
): Promise<{ ok: true; path: string } | { ok: false; error: "storage" }> {
  const path = studentIdCardPath(centerId, studentProfileId);
  const stored = await storage().upload(
    ID_CARDS_BUCKET,
    path,
    new Blob([svg], { type: "image/svg+xml" }),
    "image/svg+xml",
  );
  return stored ? { ok: true, path } : { ok: false, error: "storage" };
}

export async function signedUrlFor(
  centerId: string,
  bucket: StorageBucket,
  path: string,
): Promise<string | null> {
  assertPathInCenter(centerId, path);
  return storage().signedUrl(bucket, path, SIGNED_URL_TTL_SECONDS);
}

/**
 * Inlines an object as a data URI. The generated card must be self-contained —
 * a stored SVG that referenced a signed URL would stop rendering when the
 * signature expired.
 */
export async function objectAsDataUri(
  centerId: string,
  bucket: StorageBucket,
  path: string,
): Promise<string | null> {
  assertPathInCenter(centerId, path);
  const bytes = await storage().download(bucket, path);
  if (!bytes) return null;

  // Only a raster image is ever inlined into a card, whatever was stored:
  // the type comes from the bytes (SEC-54), not the object's metadata.
  const mime = sniffImageType(bytes);
  if (!mime) return null;
  return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
}

export async function removeStoredObject(
  centerId: string,
  bucket: StorageBucket,
  path: string,
): Promise<void> {
  assertPathInCenter(centerId, path);
  await storage().remove(bucket, [path]);
}

/** The same for many at once (ADD7: students deleted together), some at a time. */
export async function removeStoredObjects(centerId: string, bucket: StorageBucket, paths: readonly string[]): Promise<void> {
  for (const path of paths) assertPathInCenter(centerId, path);
  for (let from = 0; from < paths.length; from += 50) await storage().remove(bucket, paths.slice(from, from + 50));
}

/** When a student's card was last generated, or null if there isn't one. */
export async function idCardGeneratedAt(
  centerId: string,
  studentProfileId: string,
): Promise<Date | null> {
  return storage().lastModified(ID_CARDS_BUCKET, studentIdCardPath(centerId, studentProfileId));
}
