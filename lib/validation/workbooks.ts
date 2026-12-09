import { z } from "zod";

// Relative imports on purpose (the lib/validation/analytics.ts rule): this
// module stays resolvable outside Next so `check:workbooks` can run the real
// schemas.
import { localeSchema } from "./auth.ts";
import { toAsciiDigits } from "../digits.ts";
import {
  MAX_PIASTRES,
  MAX_PRICE_PIASTRES,
  MAX_WORKBOOK_QUANTITY,
  centerCutError,
  parseEgpToPiastres,
} from "../money.ts";
import { CODE_BATCH_TEXT_MAX, MAX_CODES_PER_BATCH } from "../workbook-codes.ts";

/**
 * Workbook schemas (Y13, D-Y13). Every workbook Server Action parses its
 * input through one of these before touching the database (docs/02 §7).
 * Messages are i18n keys under `Workbooks.errors`, never copy. The server
 * still re-checks everything in `lib/db/workbooks.ts` under the row lock.
 */

export const WORKBOOK_TITLE_MAX = 120;
export const WORKBOOK_NOTE_MAX = 200;
export const WORKBOOK_BUYER_NAME_MAX = 80;

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

const optionalRef = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "tooLong")
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null));

const checkbox = z
  .string()
  .optional()
  .transform((value) => value === "on" || value === "true");

const base = { locale: localeSchema };

/** A whole number of copies, 1 up to `MAX_WORKBOOK_QUANTITY` (Arabic-Indic digits folded). */
const quantityField = z
  .string()
  .trim()
  .min(1, "required")
  .transform((value) => Number(toAsciiDigits(value)))
  .refine((value) => Number.isInteger(value) && value >= 1 && value <= MAX_WORKBOOK_QUANTITY, "invalidQuantity");

/** A price per copy in EGP, 0.01 up to the session price cap. */
const priceField = z
  .string()
  .trim()
  .min(1, "required")
  .transform((value) => parseEgpToPiastres(value, MAX_PRICE_PIASTRES))
  .refine((value): value is number => value !== null && value >= 1, "invalidPrice");

/** Z7 (D-Z07 item 1) — what a product is: a workbook, or a codes product. */
export const WORKBOOK_KINDS = ["WORKBOOK", "CODE"] as const;
export type WorkbookKindValue = (typeof WORKBOOK_KINDS)[number];

/** Z6 (D-Z06 item 4) — who may buy a workbook. */
export const WORKBOOK_BUYER_RULES = ["ANYONE", "CLASS_WARN", "CLASS_ONLY"] as const;
export type WorkbookBuyerRuleValue = (typeof WORKBOOK_BUYER_RULES)[number];

const buyerRuleField = z
  .enum(WORKBOOK_BUYER_RULES, { error: "invalidBuyerRule" })
  .optional()
  .transform((value) => value ?? "ANYONE");

const configFields = {
  title: z.string().trim().min(1, "required").max(WORKBOOK_TITLE_MAX, "tooLong"),
  classGroupId: optionalRef,
  price: priceField,
  centerShareType: z.enum(["FIXED", "PERCENTAGE"], { error: "invalidShareType" }),
  shareValue: z.string().trim().min(1, "required"),
  buyerRule: buyerRuleField,
};

/** A rule other than Anyone needs the workbook's class on the form (sessions are checked on the server). */
function needsClass(value: { buyerRule: WorkbookBuyerRuleValue; classGroupId: string | null }, ctx: z.RefinementCtx): boolean {
  if (value.buyerRule !== "ANYONE" && !value.classGroupId) {
    ctx.addIssue({ code: "custom", path: ["buyerRule"], message: "buyerRuleNeedsClass" });
    return false;
  }
  return true;
}

/** Z6 (D-Z06 item 1) — the optional "Copies received now" (empty = none). */
const optionalQuantityField = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? Number(toAsciiDigits(value)) : null))
  .refine(
    (value) => value === null || (Number.isInteger(value) && value >= 1 && value <= MAX_WORKBOOK_QUANTITY),
    "invalidQuantity",
  );

/**
 * The branch's cut against the workbook's own price — the class rule
 * (lib/money.ts `centerCutError`): a whole percent 0–100, or a FIXED amount
 * per copy no greater than the price.
 */
function resolveCut(
  value: { centerShareType: "FIXED" | "PERCENTAGE"; shareValue: string; price: number },
  ctx: z.RefinementCtx,
): number | typeof z.NEVER {
  const raw = toAsciiDigits(value.shareValue);
  const parsed =
    value.centerShareType === "PERCENTAGE"
      ? /^\d{1,3}$/.test(raw)
        ? Number(raw)
        : null
      : parseEgpToPiastres(raw, MAX_PRICE_PIASTRES);
  const error = parsed === null ? "invalidAmount" : centerCutError(value.price, value.centerShareType, parsed);
  if (error || parsed === null) {
    ctx.addIssue({ code: "custom", path: ["shareValue"], message: error ?? "invalidAmount" });
    return z.NEVER;
  }
  return parsed;
}

export const workbookCreateSchema = z
  .object({
    ...base,
    ...configFields,
    teacherId: recordId,
    initialCopies: optionalQuantityField,
    /** Z7 — WORKBOOK when absent (a Y13/Z6 form posts none). */
    kind: z
      .enum(WORKBOOK_KINDS, { error: "required" })
      .optional()
      .transform((value) => value ?? "WORKBOOK"),
  })
  .transform((value, ctx) => {
    const centerShareValue = resolveCut(value, ctx);
    if (centerShareValue === z.NEVER) return z.NEVER;
    // Z7: a codes product's stock comes from Add codes, never "copies received now".
    if (value.kind === "CODE" && value.initialCopies !== null) {
      ctx.addIssue({ code: "custom", path: ["initialCopies"], message: "invalidQuantity" });
      return z.NEVER;
    }
    // A rule other than Anyone needs the class: a new workbook has no session yet.
    if (!needsClass(value, ctx)) return z.NEVER;
    return {
      locale: value.locale,
      teacherId: value.teacherId,
      title: value.title,
      classGroupId: value.classGroupId,
      price: value.price,
      centerShareType: value.centerShareType,
      centerShareValue,
      buyerRule: value.buyerRule,
      initialCopies: value.initialCopies,
      kind: value.kind,
    };
  });

export const workbookUpdateSchema = z
  .object({ ...base, ...configFields, id: recordId, active: checkbox })
  .transform((value, ctx) => {
    const centerShareValue = resolveCut(value, ctx);
    if (centerShareValue === z.NEVER) return z.NEVER;
    // The class may also come from attached sessions: the server decides
    // (`buyerRuleNeedsClass` when neither exists).
    return {
      locale: value.locale,
      id: value.id,
      title: value.title,
      classGroupId: value.classGroupId,
      price: value.price,
      centerShareType: value.centerShareType,
      centerShareValue,
      buyerRule: value.buyerRule,
      active: value.active,
    };
  });

/**
 * Stock in or out. Z6 (D-Z06 item 2): Receive copies also posts the price per
 * copy and the cut (pre-filled with the current ones) and the values it
 * showed (`shown*`); `restock` is the new price and cut only when they
 * differ from what the dialog showed, else null — so an untouched dialog
 * never writes a price back over one changed meanwhile.
 */
export const workbookStockSchema = z
  .object({
    ...base,
    workbookId: recordId,
    kind: z.enum(["RECEIVED", "RETURNED", "ADJUSTMENT"], { error: "required" }),
    quantity: quantityField,
    note: optionalText(WORKBOOK_NOTE_MAX),
    price: z.string().trim().optional(),
    centerShareType: z.enum(["FIXED", "PERCENTAGE"], { error: "invalidShareType" }).optional(),
    shareValue: z.string().trim().optional(),
    shownPrice: z.string().trim().optional(),
    shownShareType: z.string().trim().optional(),
    shownShareValue: z.string().trim().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "ADJUSTMENT" && !value.note) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "reasonRequired" });
    }
  })
  .transform((value, ctx) => {
    const out = { locale: value.locale, workbookId: value.workbookId, kind: value.kind, quantity: value.quantity, note: value.note };
    if (value.kind !== "RECEIVED" || value.price === undefined || value.centerShareType === undefined) {
      return { ...out, restock: null };
    }
    const price = parseEgpToPiastres(toAsciiDigits(value.price), MAX_PRICE_PIASTRES);
    if (price === null || price < 1) {
      ctx.addIssue({ code: "custom", path: ["price"], message: value.price ? "invalidPrice" : "required" });
      return z.NEVER;
    }
    const centerShareValue = resolveCut(
      { centerShareType: value.centerShareType, shareValue: value.shareValue ?? "", price },
      ctx,
    );
    if (centerShareValue === z.NEVER) return z.NEVER;
    const unchanged =
      String(price) === value.shownPrice &&
      value.centerShareType === value.shownShareType &&
      String(centerShareValue) === value.shownShareValue;
    return { ...out, restock: unchanged ? null : { price, centerShareType: value.centerShareType, centerShareValue } };
  });

export const workbookSaleSchema = z
  .object({
    ...base,
    workbookId: recordId,
    quantity: quantityField,
    paymentMethodId: z.string().trim().min(1, "methodRequired").max(64, "invalidMethod"),
    buyerKind: z.enum(["student", "walkIn"], { error: "required" }),
    studentProfileId: optionalRef,
    buyerName: optionalText(WORKBOOK_BUYER_NAME_MAX),
    /** Y14 — the session the sale is made at ("Sell workbook" on a session page), if any. */
    sessionId: optionalRef,
    /** The unit price the form showed, in piastres (a stale form is refused). */
    expectedUnitPrice: z
      .string()
      .trim()
      .regex(/^\d{1,10}$/, "priceChanged")
      .transform((value) => Number(value)),
    /** Z6 — "Sell anyway" for a buyer outside the class (a CLASS_WARN workbook). */
    outsideBuyerConfirmed: checkbox,
  })
  .superRefine((value, ctx) => {
    if (value.buyerKind === "student" && !value.studentProfileId) {
      ctx.addIssue({ code: "custom", path: ["studentProfileId"], message: "studentRequired" });
    }
  });

/** Z6 (D-Z06 item 6) — delete a settled workbook with nothing on hand (`workbook.manage`). */
export const workbookDeleteSchema = z.object({ ...base, workbookId: recordId });

export const workbookSaleVoidSchema = z.object({
  ...base,
  saleId: recordId,
  reason: z.string().trim().min(1, "required").max(WORKBOOK_NOTE_MAX, "tooLong"),
  /** Z7 (D-Z07 item 3) — "This code was already used": write the codes off instead of returning them. */
  codesUsed: checkbox,
});

// ── Z7 (D-Z07): codes ────────────────────────────────────────────────────────

/**
 * "Add codes": the pasted text (or the uploaded file's, read into the same
 * field by the dialog), plus Receive copies' price and cut fields. The
 * batch itself is parsed by `parseCodeBatch` (lib/workbook-codes.ts) in the
 * action, so its refusals carry line numbers; this only bounds the text.
 */
export const workbookCodesAddSchema = z
  .object({
    ...base,
    workbookId: recordId,
    codes: z.string().min(1, "codesRequired").max(CODE_BATCH_TEXT_MAX, "tooManyCodes"),
    note: optionalText(WORKBOOK_NOTE_MAX),
    price: z.string().trim().optional(),
    centerShareType: z.enum(["FIXED", "PERCENTAGE"], { error: "invalidShareType" }).optional(),
    shareValue: z.string().trim().optional(),
    shownPrice: z.string().trim().optional(),
    shownShareType: z.string().trim().optional(),
    shownShareValue: z.string().trim().optional(),
  })
  .transform((value, ctx) => {
    const out = { locale: value.locale, workbookId: value.workbookId, codes: value.codes, note: value.note };
    if (value.price === undefined || value.centerShareType === undefined) return { ...out, restock: null };
    const price = parseEgpToPiastres(toAsciiDigits(value.price), MAX_PRICE_PIASTRES);
    if (price === null || price < 1) {
      ctx.addIssue({ code: "custom", path: ["price"], message: value.price ? "invalidPrice" : "required" });
      return z.NEVER;
    }
    const centerShareValue = resolveCut(
      { centerShareType: value.centerShareType, shareValue: value.shareValue ?? "", price },
      ctx,
    );
    if (centerShareValue === z.NEVER) return z.NEVER;
    const unchanged =
      String(price) === value.shownPrice &&
      value.centerShareType === value.shownShareType &&
      String(centerShareValue) === value.shownShareValue;
    return { ...out, restock: unchanged ? null : { price, centerShareType: value.centerShareType, centerShareValue } };
  });

/** The form field of each code ticked on the codes-in-stock list. */
export const CODE_ID_FIELD = "codeId";

/**
 * Codes in stock taken out: returned to the teacher, or written off with a
 * reason. The ticked code ids (`codeId`, repeated) — read with
 * `formData.getAll` by the action and passed here as `codeIds`.
 */
export const workbookCodesRemoveSchema = z
  .object({
    ...base,
    workbookId: recordId,
    kind: z.enum(["RETURNED", "ADJUSTMENT"], { error: "required" }),
    codeIds: z
      .array(z.string().trim().min(1, "notFound").max(64, "notFound"))
      .min(1, "codesRequired")
      .max(MAX_CODES_PER_BATCH, "tooManyCodes"),
    note: optionalText(WORKBOOK_NOTE_MAX),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "ADJUSTMENT" && !value.note) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "reasonRequired" });
    }
  });

export const workbookTeacherPaySchema = z.object({
  ...base,
  workbookId: recordId,
  kind: z.enum(["ADVANCE", "PAYOUT"], { error: "required" }),
  amount: z
    .string()
    .trim()
    .min(1, "required")
    .transform((value) => parseEgpToPiastres(value, MAX_PIASTRES))
    .refine((value): value is number => value !== null && value >= 1, "invalidAmount"),
  note: optionalText(WORKBOOK_NOTE_MAX),
});

/** The list's filters: teacher, class and active (`all` shows inactive ones too). */
export const workbookFilterSchema = z.object({
  teacher: optionalRef,
  class: optionalRef,
  status: z
    .enum(["active", "inactive", "all"])
    .optional()
    .transform((value) => value ?? "active"),
});

// ── Y14 (D-Y14): workbooks bought at a session ───────────────────────────────

/** At most this many different workbooks ticked in one check-in. */
export const MAX_SESSION_WORKBOOKS = 10;

/** One "Bought <title>" row the desk ticked: the copies and the price it showed. */
export type WorkbookPurchase = {
  workbookId: string;
  quantity: number;
  /** Piastres per copy as the panel showed it — a moved price is refused (`priceChanged`). */
  expectedUnitPrice: number;
  /** Z6 — the row's "Sell anyway" tick for a buyer outside the class (CLASS_WARN). */
  outsideConfirmed?: boolean;
};

/**
 * The form fields of the "Bought <title>" rows (the confirm panel and the
 * roster's Record payment): a checkbox `buyWorkbook` per ticked workbook
 * (its value is the id), and per id its copies and the price the row showed.
 */
export const BUY_WORKBOOK_FIELD = "buyWorkbook";
export const workbookQuantityField = (workbookId: string) => `buyWorkbookQty.${workbookId}`;
export const workbookPriceField = (workbookId: string) => `buyWorkbookPrice.${workbookId}`;
/** Z6 — the row's "Sell anyway" tick (present = ticked). */
export const workbookAnywayField = (workbookId: string) => `buyWorkbookAnyway.${workbookId}`;

const purchaseSchema = z.object({
  workbookId: recordId,
  quantity: quantityField,
  expectedUnitPrice: z
    .string()
    .trim()
    .regex(/^\d{1,10}$/, "priceChanged")
    .transform((value) => Number(value)),
});

export type WorkbookPurchaseRefusal = "invalidQuantity" | "priceChanged" | "tooManyWorkbooks" | "notFound";

/**
 * The ticked workbooks of a check-in or payment form. Nothing ticked is an
 * empty list (a check-in without a workbook, exactly as before Y14). The
 * server re-checks every one under the workbook's lock
 * (lib/db/session-workbooks.ts).
 */
export function workbookPurchasesFrom(
  formData: FormData,
): { ok: true; purchases: WorkbookPurchase[] } | { ok: false; error: WorkbookPurchaseRefusal; workbookId?: string } {
  const ids = [...new Set(formData.getAll(BUY_WORKBOOK_FIELD).map((value) => String(value).trim()))].filter(Boolean);
  if (ids.length > MAX_SESSION_WORKBOOKS) return { ok: false, error: "tooManyWorkbooks" };
  const purchases: WorkbookPurchase[] = [];
  for (const id of ids) {
    const parsed = purchaseSchema.safeParse({
      workbookId: id,
      quantity: String(formData.get(workbookQuantityField(id)) ?? "1"),
      expectedUnitPrice: String(formData.get(workbookPriceField(id)) ?? ""),
    });
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message;
      const error: WorkbookPurchaseRefusal =
        message === "priceChanged" ? "priceChanged" : message === "notFound" ? "notFound" : "invalidQuantity";
      return { ok: false, error, workbookId: id };
    }
    purchases.push({ ...parsed.data, outsideConfirmed: formData.get(workbookAnywayField(id)) === "on" });
  }
  return { ok: true, purchases };
}

/**
 * A refused workbook part → the `Sessions.errors` key the check-in panel and
 * the roster show. A refusal that is about the session itself reads as the
 * session's own error.
 */
export function sessionSaleErrorKey(error: string): string {
  switch (error) {
    case "sessionCancelled":
    case "sessionRescheduled":
    case "sessionClosed":
    case "sessionNotToday":
    case "invalidMethod":
      return error;
    case "sessionNotFound":
    case "studentNotFound":
      return "notFound";
    case "priceChanged":
      return "workbook.priceChanged";
    case "invalidQuantity":
      return "workbook.invalidQuantity";
    case "amountTooLarge":
      return "workbook.amountTooLarge";
    case "tooManyWorkbooks":
      return "workbook.tooMany";
    case "notEnoughStock":
      return "workbook.outOfStock";
    case "notForThisBuyer":
      return "workbook.notForThisBuyer";
    case "notClassStudent":
      return "workbook.notClassStudent";
    default:
      // notFound, inactive, notOffered: the panel's list is stale.
      return "workbook.unavailable";
  }
}

/** Attach a workbook to one session, or detach it (`workbook.manage`). */
export const sessionWorkbookLinkSchema = z.object({
  ...base,
  sessionId: recordId,
  workbookId: recordId,
  intent: z.enum(["attach", "detach"], { error: "required" }),
});

/**
 * What every workbook action answers (docs/02 §7). `error` and the values in
 * `fieldErrors` are i18n keys. `saleId` lets the sell dialog offer the
 * receipt; `onHand` / `owed` fill a refusal's numbers.
 */
export type WorkbookActionState = {
  error?: string;
  errorValues?: Record<string, number | string>;
  fieldErrors?: Record<string, string>;
  status?: "created" | "saved" | "recorded" | "sold" | "voided" | "paid" | "attached" | "detached" | "deleted";
  saleId?: string;
  workbookId?: string;
  /** Z7 — the codes a sale just handed out, for the seller's done screen (never stored client-side). */
  codes?: string[];
  /** Z7 — how many codes a batch added or took out (the toast). */
  codeCount?: number;
};

export const IDLE_WORKBOOK_STATE: WorkbookActionState = {};

// ── Z8 (D-Z08): a premium teacher's own products in a PERSONAL workspace ─────

/**
 * The workspace forms (D-Z08 items 1–3). They post **no teacher, no cut and
 * no payment method**: the teacher is the workspace's owner, the cut is the
 * forced PERCENTAGE 0 and the method the hidden Cash, each set on the server
 * (`lib/db/workspace-workbooks.ts`). Each carries the workspace id, which the
 * server re-resolves for the actor; nothing here is the boundary.
 */
const workspaceRef = { workspaceId: recordId };

const workspaceConfigFields = {
  title: configFields.title,
  classGroupId: optionalRef,
  price: priceField,
  buyerRule: buyerRuleField,
};

export const workspaceWorkbookCreateSchema = z
  .object({
    ...base,
    ...workspaceRef,
    ...workspaceConfigFields,
    initialCopies: optionalQuantityField,
    kind: z
      .enum(WORKBOOK_KINDS, { error: "required" })
      .optional()
      .transform((value) => value ?? "WORKBOOK"),
  })
  .transform((value, ctx) => {
    if (value.kind === "CODE" && value.initialCopies !== null) {
      ctx.addIssue({ code: "custom", path: ["initialCopies"], message: "invalidQuantity" });
      return z.NEVER;
    }
    if (!needsClass(value, ctx)) return z.NEVER;
    return {
      locale: value.locale,
      workspaceId: value.workspaceId,
      title: value.title,
      classGroupId: value.classGroupId,
      price: value.price,
      buyerRule: value.buyerRule,
      initialCopies: value.initialCopies,
      kind: value.kind,
    };
  });

export const workspaceWorkbookUpdateSchema = z.object({
  ...base,
  ...workspaceRef,
  ...workspaceConfigFields,
  id: recordId,
  active: checkbox,
});

/** A new price per copy (or per code) when it differs from the one the dialog showed, else null. */
function workspaceRestockPrice(
  value: { price?: string; shownPrice?: string },
  ctx: z.RefinementCtx,
): { price: number } | null | typeof z.NEVER {
  if (value.price === undefined) return null;
  const price = parseEgpToPiastres(toAsciiDigits(value.price), MAX_PRICE_PIASTRES);
  if (price === null || price < 1) {
    ctx.addIssue({ code: "custom", path: ["price"], message: value.price ? "invalidPrice" : "required" });
    return z.NEVER;
  }
  return String(price) === value.shownPrice ? null : { price };
}

export const workspaceWorkbookStockSchema = z
  .object({
    ...base,
    ...workspaceRef,
    workbookId: recordId,
    kind: z.enum(["RECEIVED", "RETURNED", "ADJUSTMENT"], { error: "required" }),
    quantity: quantityField,
    note: optionalText(WORKBOOK_NOTE_MAX),
    price: z.string().trim().optional(),
    shownPrice: z.string().trim().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "ADJUSTMENT" && !value.note) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "reasonRequired" });
    }
  })
  .transform((value, ctx) => {
    const restock = value.kind === "RECEIVED" ? workspaceRestockPrice(value, ctx) : null;
    if (restock === z.NEVER) return z.NEVER;
    return {
      locale: value.locale,
      workspaceId: value.workspaceId,
      workbookId: value.workbookId,
      kind: value.kind,
      quantity: value.quantity,
      note: value.note,
      restock,
    };
  });

export const workspaceWorkbookCodesAddSchema = z
  .object({
    ...base,
    ...workspaceRef,
    workbookId: recordId,
    codes: z.string().min(1, "codesRequired").max(CODE_BATCH_TEXT_MAX, "tooManyCodes"),
    note: optionalText(WORKBOOK_NOTE_MAX),
    price: z.string().trim().optional(),
    shownPrice: z.string().trim().optional(),
  })
  .transform((value, ctx) => {
    const restock = workspaceRestockPrice(value, ctx);
    if (restock === z.NEVER) return z.NEVER;
    return {
      locale: value.locale,
      workspaceId: value.workspaceId,
      workbookId: value.workbookId,
      codes: value.codes,
      note: value.note,
      restock,
    };
  });

export const workspaceWorkbookCodesRemoveSchema = z
  .object({
    ...base,
    ...workspaceRef,
    workbookId: recordId,
    kind: z.enum(["RETURNED", "ADJUSTMENT"], { error: "required" }),
    codeIds: z
      .array(z.string().trim().min(1, "notFound").max(64, "notFound"))
      .min(1, "codesRequired")
      .max(MAX_CODES_PER_BATCH, "tooManyCodes"),
    note: optionalText(WORKBOOK_NOTE_MAX),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "ADJUSTMENT" && !value.note) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "reasonRequired" });
    }
  });

/** A sale in a workspace: no method (the hidden Cash, resolved on the server). */
export const workspaceWorkbookSaleSchema = z
  .object({
    ...base,
    ...workspaceRef,
    workbookId: recordId,
    quantity: quantityField,
    buyerKind: z.enum(["student", "walkIn"], { error: "required" }),
    studentProfileId: optionalRef,
    buyerName: optionalText(WORKBOOK_BUYER_NAME_MAX),
    sessionId: optionalRef,
    expectedUnitPrice: z
      .string()
      .trim()
      .regex(/^\d{1,10}$/, "priceChanged")
      .transform((value) => Number(value)),
    outsideBuyerConfirmed: checkbox,
  })
  .superRefine((value, ctx) => {
    if (value.buyerKind === "student" && !value.studentProfileId) {
      ctx.addIssue({ code: "custom", path: ["studentProfileId"], message: "studentRequired" });
    }
  });

export const workspaceWorkbookSaleVoidSchema = workbookSaleVoidSchema.extend(workspaceRef);

export const workspaceWorkbookDeleteSchema = workbookDeleteSchema.extend(workspaceRef);

export const workspaceSessionWorkbookLinkSchema = sessionWorkbookLinkSchema.extend(workspaceRef);
