/**
 * Media switch (F8, U9). Server-only env, read at request time.
 *
 * `MEDIA_UPLOADS_ENABLED` (default off) gates every image upload — the branch
 * logo, a teacher's photo and a class cover. Off, the controls say "Coming
 * soon" and the actions refuse (`mediaNotConnected`): nothing is stored, nothing
 * is audited. On, files go through `lib/storage` — to Cloudinary when its three
 * variables are set (Z2), otherwise Supabase Storage. Since Z2 it should be on
 * for dev, staging and the Vercel deployment (docs/deploy-vercel.md §1).
 *
 * `MEDIA_AVATARS_DISPLAY` is gone (U9): personal profile photos were removed.
 */

export function mediaUploadsEnabled(): boolean {
  return process.env.MEDIA_UPLOADS_ENABLED?.trim().toLowerCase() === "true";
}
