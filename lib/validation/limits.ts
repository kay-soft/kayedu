import { z } from "zod";

// Relative imports on purpose — `check:admin` parses through the real schema
// outside the Next.js runtime (the lib/validation/admin.ts reasoning).
import { localeSchema } from "./auth.ts";
import { toAsciiDigits } from "../digits.ts";

/**
 * The /admin/limits inputs (Z11, D-Z11). Messages are keys under
 * `AdminLimits.errors`. The shape only: whether the key exists and the value
 * is inside that limit's range is the writer's to answer
 * (`lib/db/platform-limits.ts` — `unknownLimit`, `outOfRange`), so the range
 * lives in one place, the registry. Arabic-Indic digits are folded first.
 */

const key = z.string().trim().min(1, "unknownLimit").max(64, "unknownLimit");

export const editLimitSchema = z.object({
  locale: localeSchema,
  key,
  value: z
    .string({ error: "required" })
    .transform((raw) => toAsciiDigits(raw).trim())
    .pipe(z.string().min(1, "required").regex(/^\d{1,7}$/, "outOfRange"))
    .transform(Number),
});

export const resetLimitSchema = z.object({ locale: localeSchema, key });
