// Relative imports (Z2): the seed and the storage scripts load this outside Next.
import { cloudinaryConfigured, cloudinaryRoot, cloudinaryStorage } from "./cloudinary.ts";
import type { StorageProvider } from "./provider.ts";
import { supabaseStorage } from "./supabase.ts";

/**
 * The one storage entry point (SYS, docs/02 §10). Callers use the
 * tenant-scoped API in `lib/db/storage.ts`, which reaches the provider only
 * through `storage()`. Nothing else imports an adapter.
 *
 * Z2 (D-Z02): Cloudinary when `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`
 * and `CLOUDINARY_API_SECRET` are all set; otherwise Supabase Storage,
 * unchanged — the fallback, with its private buckets kept as they are.
 * Read per call (env is fixed for a process), so a script and the app agree.
 */
export function storage(): StorageProvider {
  return cloudinaryConfigured() ? cloudinaryStorage : supabaseStorage;
}

/** True when file storage can be used at all — screens degrade instead of crashing. */
export function storageConfigured(): boolean {
  return storage().configured();
}

/** One start-up line naming the provider and, for Cloudinary, this environment's folder. Never a secret. */
export function storageDescription(): string {
  if (cloudinaryConfigured()) return `cloudinary (private, folder ${cloudinaryRoot()})`;
  return supabaseStorage.configured() ? "supabase storage (private buckets)" : "none configured — photos, logos and cards are off";
}

export type { StorageProvider } from "./provider.ts";
