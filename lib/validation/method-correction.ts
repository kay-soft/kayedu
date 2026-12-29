import { z } from "zod";

// Relative imports on purpose — the gates read these schemas outside Next.
import type { MethodCorrectionResult } from "../db/method-corrections.ts";
import { METHOD_REASON_MAX, MONEY_ROW_KINDS } from "../method-correction.ts";
import { localeSchema } from "./auth.ts";
import { mutationIdField } from "./mutation-id.ts";
import { paidWithField } from "./paid-with.ts";

/**
 * "Change payment method" as its form sends it (BUG1B, D-BUG1B). Shape only: the
 * row, who may correct it, the branch's own active methods and the exact total
 * are decided in the write (lib/db/method-corrections.ts). Messages are keys of
 * `MethodCorrection.errors`.
 */
const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

export const methodCorrectionSchema = z.object({
  locale: localeSchema,
  kind: z.enum(MONEY_ROW_KINDS, { error: "notFound" }),
  id: recordId,
  /** How many corrections the row had when the person opened it. */
  seen: z.coerce.number({ error: "formOutdated" }).int("formOutdated").min(0, "formOutdated"),
  mutationId: mutationIdField,
  paidWith: paidWithField,
  reason: z.string({ error: "reasonRequired" }).trim().min(1, "reasonRequired").max(METHOD_REASON_MAX, "tooLong"),
});

/** The same, in a private workspace: only a student's money exists there. */
export const workspaceMethodCorrectionSchema = methodCorrectionSchema.extend({
  kind: z.enum(["payment", "workbookSale", "refund"], { error: "notFound" }),
  workspaceId: recordId,
});

export type MethodCorrectionActionState = {
  status?: "corrected";
  /** A key of `MethodCorrection.errors`, for the form or for one field. */
  error?: string;
  fieldErrors?: { reason?: string; paidWith?: string };
  /** `changedMeanwhile`: how the row is paid now, in the names frozen on it. */
  now?: { methodLabelSnapshot: string; amount: number }[];
};

export const IDLE_METHOD_CORRECTION: MethodCorrectionActionState = {};

const PAID_WITH_ERRORS: readonly string[] = ["methodRequired", "invalidMethod", "invalidParts", "partsMismatch", "sameMethod"];

/** A refused form, or the write's answer, as the dialog shows it. */
export function methodCorrectionState(
  answer: z.ZodError | MethodCorrectionResult | { ok: false; error: string },
): MethodCorrectionActionState {
  if (answer instanceof z.ZodError) {
    const { reason, paidWith, ...others } = z.flattenError(answer).fieldErrors as Record<string, string[] | undefined>;
    const other = Object.values(others)[0]?.[0];
    return other ? { error: other } : { fieldErrors: { reason: reason?.[0], paidWith: paidWith?.[0] } };
  }
  if (answer.ok) return { status: "corrected" };
  if (answer.error === "reasonRequired") return { fieldErrors: { reason: "reasonRequired" } };
  if (PAID_WITH_ERRORS.includes(answer.error)) return { fieldErrors: { paidWith: answer.error } };
  return {
    error: answer.error,
    ...("now" in answer && answer.now
      ? { now: answer.now.map(({ methodLabelSnapshot, amount }) => ({ methodLabelSnapshot, amount })) }
      : {}),
  };
}
