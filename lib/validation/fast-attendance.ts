import { z } from "zod";

// Relative imports on purpose — `npm run check:fast-attendance` parses with
// these schemas outside the Next.js runtime (the lib/validation/sessions.ts rule).
import { FAST_NAMES_PER_FORM, fastNameProblem, tidyFastName } from "../fast-name.ts";
import { MAX_PRICE_PIASTRES, centerCutError, parseEgpToPiastres } from "../money.ts";
import type { PersonNameValues } from "../person-name.ts";
import { localeSchema } from "./auth.ts";
import { mutationIdField } from "./mutation-id.ts";
import { personNameFields } from "./person-name.ts";
import { confirmConflictsField, extraRoomIdsField } from "./room-set.ts";

/**
 * Fast attendance and Quick session (ADD8, D-ADD8), as their forms send them.
 * Messages are keys of `FastAttendance.errors` (names) and `Sessions.errors`
 * (Quick session, whose refusals are New session's own).
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");
const optionalRef = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));
const checkbox = z
  .string()
  .optional()
  .transform((value) => value === "on" || value === "true");

const fastName = z
  .string({ error: "nameTooShort" })
  .max(400, "nameTooLong")
  .transform(tidyFastName)
  .superRefine((name, ctx) => {
    const problem = fastNameProblem(name);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });

/** The names one form adds, posted as `name`, once for each. The number of the form is its `mutationId`. */
export const addFastNamesSchema = z.object({
  locale: localeSchema,
  sessionId: recordId,
  formId: mutationIdField,
  names: z.array(fastName).min(1, "nameTooShort").max(FAST_NAMES_PER_FORM, "tooManyNames"),
  /** None = Not paid, as at the desk (spec §5 "No debt"). */
  paymentMethodId: optionalRef,
  /** The session's discount as the desk saw it (Y11). */
  discountStamp: z.string().trim().max(40).optional(),
  /** They were asked "The same name again?" and said to add it. */
  sameNameOk: checkbox,
});

export function addFastNamesInput(formData: FormData) {
  return {
    locale: formData.get("locale"),
    sessionId: formData.get("sessionId"),
    formId: formData.get("mutationId"),
    names: formData.getAll("name"),
    paymentMethodId: formData.get("paymentMethodId") ?? undefined,
    discountStamp: formData.get("discountStamp") ?? undefined,
    sameNameOk: formData.get("sameNameOk") ?? undefined,
  };
}

export const renameFastNameSchema = z.object({
  locale: localeSchema,
  fastNameId: recordId,
  name: fastName,
  sameNameOk: checkbox,
});

export const removeFastNameSchema = z.object({
  locale: localeSchema,
  fastNameId: recordId,
  reason: z
    .string()
    .trim()
    .max(200, "tooLong")
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
});

export type FastNameActionState = {
  status?: "added" | "renamed" | "removed";
  /** A key of `FastAttendance.errors`, else of `Sessions.errors`. */
  error?: string;
  /** With `sameName`: the names to ask about. */
  sameNames?: string[];
  /** With `added`: how many names, and how many of them have paid. */
  added?: number;
  paid?: number;
};

export const IDLE_FAST_NAME_STATE: FastNameActionState = {};

// ── Quick session ───────────────────────────────────────────────────────────

/** What the length offers, in minutes; two hours to start with. */
export const QUICK_SESSION_LENGTHS = [30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240] as const;
export const DEFAULT_QUICK_SESSION_LENGTH = 120;

const quickBase = {
  locale: localeSchema,
  roomId: z.string().trim().min(1, "roomRequired").max(64, "notFound"),
  extraRoomIds: extraRoomIdsField,
  startTime: z
    .string()
    .trim()
    .refine((value) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(value), "invalidTime"),
  lengthMinutes: z
    .string()
    .trim()
    .transform(Number)
    .refine((value) => (QUICK_SESSION_LENGTHS as readonly number[]).includes(value), "invalidTimeRange"),
  title: z.string().trim().min(1, "titleRequired").max(80, "tooLong"),
  educationSystemId: optionalRef,
  gradeId: optionalRef,
  subjectId: optionalRef,
  price: z.string().trim().min(1, "priceRequired"),
  centerShareType: z.enum(["FIXED", "PERCENTAGE"], { error: "invalidShareType" }),
  shareValue: z.string().trim().min(1, "required"),
  confirmZeroPrice: checkbox,
  confirmConflicts: confirmConflictsField,
};

/**
 * A teacher of the branch, or a new one by name in both languages — the one
 * place a new teacher needs no phone (D-ADD8-8). The day is not in the form: it
 * is the branch's today. The price and the cut follow New session's own rules
 * (D-15, D-17, D-26).
 */
export const quickSessionSchema = z
  .discriminatedUnion("teacherMode", [
    z.object({ ...quickBase, teacherMode: z.literal("existing"), teacherId: z.string().trim().min(1, "teacherRequired").max(64, "notFound") }),
    z.object({ ...quickBase, teacherMode: z.literal("new"), ...personNameFields }),
  ])
  .transform((value, ctx) => {
    const price = parseEgpToPiastres(value.price, MAX_PRICE_PIASTRES);
    if (price === null) {
      ctx.addIssue({ code: "custom", path: ["price"], message: "invalidAmount" });
      return z.NEVER;
    }
    if (price === 0 && !value.confirmZeroPrice) {
      ctx.addIssue({ code: "custom", path: ["price"], message: "zeroPriceNeedsConfirmation" });
      return z.NEVER;
    }
    const share =
      value.centerShareType === "PERCENTAGE" ? Number(value.shareValue) : parseEgpToPiastres(value.shareValue, MAX_PRICE_PIASTRES);
    const cutError = share === null ? "invalidAmount" : centerCutError(price, value.centerShareType, share);
    if (cutError || share === null) {
      ctx.addIssue({ code: "custom", path: ["shareValue"], message: cutError ?? "invalidAmount" });
      return z.NEVER;
    }
    const teacher: { userId: string } | { name: PersonNameValues } =
      value.teacherMode === "existing"
        ? { userId: value.teacherId }
        : { name: { firstName: value.firstName, lastName: value.lastName, firstNameAr: value.firstNameAr, lastNameAr: value.lastNameAr } };
    return {
      locale: value.locale,
      confirmConflicts: value.confirmConflicts,
      session: {
        teacher,
        roomId: value.roomId,
        extraRoomIds: value.extraRoomIds,
        startTime: value.startTime,
        lengthMinutes: value.lengthMinutes,
        title: value.title,
        educationSystemId: value.educationSystemId,
        gradeId: value.gradeId,
        subjectId: value.subjectId,
        price,
        centerShareType: value.centerShareType,
        centerShareValue: share,
      },
    };
  });
