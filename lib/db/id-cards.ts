import type { CatalogGrade, StudentProfile, User } from "@prisma/client";

import type { TenantContext } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { objectAsDataUri } from "@/lib/db/storage";
import {
  renderIdCardSvg,
  resolveCardLayout,
  studentQrPayload,
} from "@/lib/id-card";
import { AVATARS_BUCKET, LOGOS_BUCKET } from "@/lib/storage-paths";
import { catalogLabelWithSelection, type CatalogNameOverride } from "@/lib/catalog";
import { logBestEffort } from "@/lib/log";
import { localDisplayName } from "@/lib/person-name";

export type CardStudent = StudentProfile & {
  user: User;
  grade: (CatalogGrade & { selections?: CatalogNameOverride[] }) | null;
};

/**
 * Builds one student's ID card (docs/04 §5, docs/02 §10).
 *
 * The preview, the print view and the file stored in Supabase Storage all call
 * this, so a center prints exactly what it previewed. Images are inlined here —
 * a stored card must not depend on a signed URL that expires.
 */
export async function studentCardSvg(
  ctx: TenantContext,
  student: CardStudent,
  options: { dir: "rtl" | "ltr"; codeLabel: string },
): Promise<string> {
  const centerId = ctx.center.id;

  // A card must still render when Storage is unreachable or unconfigured: the
  // logo falls back to the center's initial and the photo to the student's.
  // assertPathInCenter inside objectAsDataUri refuses a path that somehow
  // points at another center, rather than rendering it onto a card.
  const [logoDataUri, photoDataUri] = await Promise.all([
    // The logo is a private object in this centre's own folder (D-25) — no
    // server-side fetch of an arbitrary URL any more (SEC-53).
    ctx.center.logoPath
      ? objectAsDataUri(centerId, LOGOS_BUCKET, ctx.center.logoPath).catch(
          (error: unknown) => logBestEffort("ID card logo inline")(error) ?? null,
        )
      : null,
    student.photoUrl
      ? objectAsDataUri(centerId, AVATARS_BUCKET, student.photoUrl).catch(
          () => null,
        )
      : null,
  ]);

  return renderIdCardSvg({
    // AA1: like the student's name, the branch's is in the card's own language.
    centerName: branchName(ctx.center, options.dir === "rtl" ? "ar" : "en"),
    brandColor: ctx.center.themeColor,
    logoDataUri,
    photoDataUri,
    // Z12 (D-Z12): the name in the card's own language.
    studentName: localDisplayName(student, student.user, options.dir === "rtl" ? "ar" : "en"),
    gradeName: catalogLabelWithSelection(options.dir === "rtl" ? "ar" : "en", student.grade),
    studentCode: student.studentCode,
    qrPayload: studentQrPayload(centerId, student.studentCode),
    labels: { code: options.codeLabel },
    dir: options.dir,
    layout: resolveCardLayout(ctx.settings?.cardLayout ?? null),
  });
}
