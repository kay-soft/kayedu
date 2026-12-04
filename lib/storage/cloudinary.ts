// Relative imports (Z2): the seed, `media:to-cloudinary` and `check:cloudinary`
// use this adapter outside Next.
import { v2 as cloudinary } from "cloudinary";

import { logBestEffort } from "../log.ts";
import type { StorageBucket } from "../storage-paths.ts";
import type { StorageProvider } from "./provider.ts";

/**
 * The Cloudinary adapter (Z2, D-Z02) — the only module that imports the
 * Cloudinary SDK or reads `CLOUDINARY_API_SECRET`. Server only.
 *
 * **Private, always.** Every object is uploaded with `type: "private"`: its
 * original is reachable only through a signed download URL. Never `upload`
 * (public) delivery, never an unsigned preset, never a browser upload — the
 * bytes arrive here from `lib/db/storage.ts`, already typed by their bytes and
 * size-capped.
 *
 * **Expiring delivery.** On this plan a signed delivery URL (`s--…--`) never
 * expires (expiry needs token auth, Advanced plan and up), so a browser gets a
 * `private_download_url` with `expires_at` — the Upload API's
 * `api.cloudinary.com/v1_1/<cloud>/<type>/download`, refused with 401 once
 * expired or altered (checked on the account, D-Z02). It is not CDN-cached,
 * and it carries the API **key** (public) and a signature — never the secret.
 * Student photos and ID cards get nothing else.
 *
 * **Where an object lives.** `public_id = kayedu/<env>/<bucket>/<key>` with
 * the key's extension dropped for images (Cloudinary keeps the format apart)
 * and kept for the SVG card, stored as `raw` (byte-identical — Cloudinary
 * expects a raw file's extension in its public id). `<env>` is `prod`,
 * `preview`, `staging` or `dev` (`cloudinaryRoot`), so the environments never
 * touch each other's files on one account. The Media Library folder
 * (`asset_folder`, dynamic folder mode) is the public id's directory.
 *
 * Only Upload API calls (upload, destroy, the download endpoint) — never the
 * rate-limited Admin API — so a busy page cannot exhaust a quota:
 * `lastModified` reads the download endpoint's `Last-Modified` with a HEAD.
 */

type Env = Record<string, string | undefined>;

const REQUIRED = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"] as const;

/** How long a server-side read's own download URL lives (it is used at once). */
const SERVER_READ_TTL_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 20_000;

/** True when all three variables are set (and not a `[placeholder]`). */
export function cloudinaryConfigured(env: Env = process.env): boolean {
  return REQUIRED.every((name) => {
    const value = env[name]?.trim();
    return Boolean(value) && !value!.startsWith("[");
  });
}

/**
 * The environment's folder: `kayedu/prod` for the production deployment
 * (Vercel's, or `KAYEDU_ENV=production` elsewhere), `kayedu/preview` for any
 * other Vercel deployment, `kayedu/staging` under `KAYEDU_ENV=staging` (the
 * gates, e2e, staging scripts), `kayedu/dev` otherwise.
 */
export function cloudinaryRoot(env: Env = process.env): string {
  if (env.VERCEL_ENV === "production" || env.KAYEDU_ENV === "production") return "kayedu/prod";
  if (env.VERCEL_ENV) return "kayedu/preview";
  if (env.KAYEDU_ENV === "staging") return "kayedu/staging";
  return "kayedu/dev";
}

type Location = { publicId: string; folder: string; resourceType: "image" | "raw"; format: string };

/** Where a stored key lives in Cloudinary. The key itself never changes (`{centerId}/…`). */
export function cloudinaryLocation(bucket: StorageBucket, key: string, env: Env = process.env): Location {
  const dot = key.lastIndexOf(".");
  const slash = key.lastIndexOf("/");
  const extension = dot > slash ? key.slice(dot + 1).toLowerCase() : "";
  const base = `${cloudinaryRoot(env)}/${bucket}`;
  const raw = extension === "svg";
  const publicId = raw || !extension ? `${base}/${key}` : `${base}/${key.slice(0, dot)}`;
  return {
    publicId,
    folder: publicId.slice(0, publicId.lastIndexOf("/")),
    resourceType: raw ? "raw" : "image",
    format: raw ? "" : extension,
  };
}

function client(): typeof cloudinary {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return cloudinary;
}

/** A signed, expiring download URL for one private object. Computed locally — no request. */
function downloadUrl(location: Location, ttlSeconds: number): string {
  return client().utils.private_download_url(location.publicId, location.format, {
    type: "private",
    resource_type: location.resourceType,
    expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
    attachment: false,
  });
}

function toBuffer(body: Uint8Array | Blob): Promise<Buffer> {
  return body instanceof Blob
    ? body.arrayBuffer().then((buffer) => Buffer.from(buffer))
    : Promise.resolve(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
}

/** A Cloudinary error's message only — never the request (which is signed). */
function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  if (error && typeof error === "object" && "error" in error) return errorMessage((error as { error: unknown }).error);
  return String(error);
}

export const cloudinaryStorage: StorageProvider = {
  configured() {
    return cloudinaryConfigured();
  },

  // The content type is not sent: Cloudinary types an image by its bytes (they
  // were sniffed already, `lib/db/storage.ts`) and serves a raw SVG as SVG.
  async upload(bucket, key, body) {
    const location = cloudinaryLocation(bucket, key);
    const bytes = await toBuffer(body);
    try {
      await new Promise<void>((resolve, reject) => {
        client()
          .uploader.upload_stream(
            {
              public_id: location.publicId,
              asset_folder: location.folder,
              type: "private",
              resource_type: location.resourceType,
              overwrite: true,
              invalidate: true,
            },
            (error) => (error ? reject(error) : resolve()),
          )
          .end(bytes);
      });
      return true;
    } catch (error) {
      logBestEffort("cloudinary upload")(errorMessage(error));
      return false;
    }
  },

  async signedUrl(bucket, key, ttlSeconds) {
    return downloadUrl(cloudinaryLocation(bucket, key), ttlSeconds);
  },

  async download(bucket, key) {
    const response = await fetch(downloadUrl(cloudinaryLocation(bucket, key), SERVER_READ_TTL_SECONDS), {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch(logBestEffort("cloudinary download"));
    if (!response?.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  },

  async remove(bucket, keys) {
    await Promise.all(
      keys.map(async (key) => {
        const location = cloudinaryLocation(bucket, key);
        // "not found" is a result, not an error: a missing object is already gone.
        await client().uploader.destroy(location.publicId, {
          type: "private",
          resource_type: location.resourceType,
          invalidate: true,
        });
      }),
    );
  },

  async lastModified(bucket, key) {
    const response = await fetch(downloadUrl(cloudinaryLocation(bucket, key), SERVER_READ_TTL_SECONDS), {
      method: "HEAD",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch(logBestEffort("cloudinary last-modified"));
    if (!response?.ok) return null;
    const stamp = response.headers.get("last-modified");
    const date = stamp ? new Date(stamp) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
  },
};
