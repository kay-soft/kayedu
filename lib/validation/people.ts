import { z } from "zod";

// Relative imports on purpose: this module and everything it pulls in stay
// resolvable outside the Next.js runtime, so `npm run check:people` can
// exercise the real schemas (same reasoning as ./settings.ts).
import { localeSchema } from "./auth.ts";
import type { GradeWarning } from "../grade-warning.ts";
import { normalizeEmail } from "../identity.ts";
import { MAX_PROMOTION_STUDENTS } from "../promotion.ts";
import { optionalPhone } from "./phone-schema.ts";
import { mutationIdField } from "./mutation-id.ts";
import { gradeDecisionField, samePersonFields } from "./staff-add.ts";
import { parentNameFields, personNameFields, refineParentName } from "./person-name.ts";

/**
 * Teacher & student schemas (M3, revised). Every Server Action parses its
 * input through one of these before touching the database (docs/02 §7).
 *
 * Messages are **i18n keys** under `People.errors`, never user-facing copy.
 */

/** A record id from a form — opaque to the UI; the scoped lookup decides. */
const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

const optionalRecordId = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));


/** Optional email, normalized so the same address always matches the same way. */
export const optionalEmail = z
  .string()
  .trim()
  .max(254, "tooLong")
  .optional()
  .transform((value) => normalizeEmail(value))
  .refine(
    (value) => value === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    "invalidEmail",
  );

/** An unchecked checkbox is absent from FormData, which means false. */
const checkbox = z
  .string()
  .optional()
  .transform((value) => value === "on" || value === "true");

const base = { locale: localeSchema };

/**
 * The person this form should be linked to instead of creating a new one.
 * Present only after the duplicate-match panel has been confirmed — a match is
 * always shown before it is acted on, never merged silently (spec §5).
 */
const linkUserId = optionalRecordId;

// ── Teachers ───────────────────────────────────────────────────────────────

/**
 * The name (Z12, D-Z12: English `firstName`/`lastName` + Arabic `…Ar`, both
 * required) seeds the global `User` only when creating a brand-new person and
 * is this centre's own local record after that (docs/01 §6). `email`/`phone`/`altPhone`
 * are this **center's own local contact record** for them — always editable
 * here, seeded onto the global `User` only at first creation.
 */
const teacherFields = {
  ...personNameFields,
  email: optionalEmail,
  phone: optionalPhone,
  altPhone: optionalPhone,
};

/**
 * A teacher needs at least one contact on file at this center: it is what a
 * duplicate match keys on, and it is how they eventually claim their
 * cross-center portal account (docs/00 §4.2). Students may legitimately have
 * neither — they are minors, and the parent's phone is the contact.
 */
function requireContact(
  value: { email: string | null; phone: string | null },
  ctx: z.RefinementCtx,
): void {
  if (!value.email && !value.phone) {
    ctx.addIssue({ code: "custom", path: ["phone"], message: "contactRequired" });
  }
}

export const teacherCreateSchema = z
  .object({
    ...base,
    ...teacherFields,
    linkUserId,
    // U1: "Trusted teacher" at creation — an explicit "true"/"false" from the
    // form's hidden input; absent (a hidden switch, a direct call) means the
    // column's own default, trusted. Only applied when a membership is created.
    isTrustedTeacher: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value !== "false"),
    // F1: the branch to add the teacher at; absent = the active branch. The
    // action re-resolves the actor's context there (never trusts the id).
    branchId: optionalRecordId,
    // BUG3 (note 16): this branch's own default subject for them.
    defaultSubjectId: optionalRecordId,
  })
  .superRefine(requireContact);

export const teacherUpdateSchema = z
  .object({
    ...base,
    ...teacherFields,
    membershipId: recordId,
    // Gates the teacher-portal "request a new class/session" forms (M10,
    // spec §4.2 items 2 & 4). Defaults checked in the UI — a fresh teacher
    // starts trusted, matching the pre-M10 behavior.
    isTrustedTeacher: checkbox,
    // BUG3 (note 16); not posted = left as it is.
    defaultSubjectId: optionalRecordId,
  })
  .superRefine(requireContact);

export const membershipActionSchema = z.object({
  ...base,
  membershipId: recordId,
});

export const membershipActiveSchema = z.object({
  ...base,
  membershipId: recordId,
  active: checkbox,
});

// ── Students ───────────────────────────────────────────────────────────────

/**
 * Exported so the student portal's own profile-completion form (M18, spec
 * §4.3 item 4) uses the exact same field set a receptionist's add-student
 * form does — "the same fields... filled in by the student themselves" is
 * one shared schema, not a second one that could quietly drift from it.
 */
export const studentFields = {
  ...personNameFields,
  email: optionalEmail,
  phone: optionalPhone,
  altPhone: optionalPhone,
  gradeId: optionalRecordId,
  // AA4 (D-AA4-8): this branch's record of the student's education system.
  educationSystemId: optionalRecordId,
  // Z12: optional as a whole; all four once any is typed (`refineParentName`).
  ...parentNameFields,
  parentPhone: optionalPhone,
  parentAltPhone: optionalPhone,
};

export const studentCreateSchema = z
  .object({
    ...base,
    ...studentFields,
    linkUserId,
    // BUG3 (note 7): opened from a class page — register and enrol together,
    // with the same question about grade and system as every staff add.
    classGroupId: optionalRecordId,
    gradeDecision: gradeDecisionField,
    ...samePersonFields,
    /** D-BUG3-13 — the form's own number: sent again it adds the same student, never a second one. */
    mutationId: mutationIdField,
  })
  .superRefine(refineParentName);

export const studentUpdateSchema = z
  .object({
    ...base,
    ...studentFields,
    studentProfileId: recordId,
    // GO3 (D-GO3-5): whose the new phone is, asked only on a record that belongs
    // to an account. Absent = not asked yet; the server then asks and saves nothing.
    phoneChange: z.enum(["sameStudent", "wrongPerson"]).optional(),
    // ADD7 (D-ADD7-13): this form showed no contact (a teacher's private student), so it
    // says nothing about one: a contact the branch got meanwhile stays as it is.
    contactHidden: checkbox,
  })
  .superRefine(refineParentName);

/**
 * ADD7 (D-ADD7-13): the branch's own contact for a teacher's private student, typed by
 * staff. At least one way to reach the student or a parent, and who gave it, confirmed.
 */
export const giveContactSchema = z
  .object({
    ...base,
    studentProfileId: recordId,
    email: optionalEmail,
    phone: optionalPhone,
    altPhone: optionalPhone,
    ...parentNameFields,
    parentPhone: optionalPhone,
    parentAltPhone: optionalPhone,
    given: checkbox,
  })
  .superRefine((value, ctx) => {
    refineParentName(value, ctx);
    if (!value.phone && !value.email && !value.parentPhone && !value.parentAltPhone) {
      ctx.addIssue({ code: "custom", path: ["phone"], message: "numberRequired" });
    }
    if (!value.given) ctx.addIssue({ code: "custom", path: ["given"], message: "givenRequired" });
  });

/** GO3 (D-GO3-9): the number a student sent — Use it / Ignore. */
export const newNumberSchema = z.object({
  ...base,
  studentProfileId: recordId,
  newNumberId: recordId,
  use: z.enum(["true", "false"]).transform((value) => value === "true"),
});

export const studentActionSchema = z.object({
  ...base,
  studentProfileId: recordId,
});

export const studentActiveSchema = z.object({
  ...base,
  studentProfileId: recordId,
  active: checkbox,
});

// ── Grade promotion (end of term, Manager) ─────────────────────────────────

/** Bulk: everyone currently in one grade moves to the next. */
export const gradePromotionSchema = z
  .object({
    ...base,
    fromGradeId: recordId,
    toGradeId: recordId,
  })
  .refine((value) => value.fromGradeId !== value.toGradeId, {
    path: ["toGradeId"],
    message: "samePromotionGrade",
  });

/**
 * F4 — the confirm of a previewed promotion: the grades plus exactly the
 * students left ticked. (`gradePromotionSchema` above is the From/To pair the
 * preview step reads and is unchanged.)
 */
export const gradePromotionConfirmSchema = z
  .object({
    ...base,
    fromGradeId: recordId,
    toGradeId: recordId,
    studentIds: z
      .array(recordId)
      .min(1, "noStudentsToPromote")
      .max(MAX_PROMOTION_STUDENTS, "tooManyStudents"),
  })
  .refine((value) => value.fromGradeId !== value.toGradeId, {
    path: ["toGradeId"],
    message: "samePromotionGrade",
  });

/** F4 — undo the latest promotion batch. */
export const gradePromotionUndoSchema = z.object({
  ...base,
  batchId: recordId,
});

/** Per-student: move one student to a grade (or clear it). */
export const studentGradeSchema = z.object({
  ...base,
  studentProfileId: recordId,
  gradeId: optionalRecordId,
});

// ── Blocking (teacher block-list) ──────────────────────────────────────────

export const blockCreateSchema = z.object({
  ...base,
  /** The teacher's **User** id — `StudentBlock.refId` for scope TEACHER. */
  teacherUserId: recordId,
  studentProfileId: recordId,
  reason: z
    .string()
    .trim()
    .max(200, "tooLong")
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
});

export const blockRemoveSchema = z.object({ ...base, blockId: recordId });

// ── List pagination (students & teachers dashboards) ───────────────────────

export const DEFAULT_PAGE_SIZE = 25;

/**
 * A page number from the URL — never trusted raw. Clamped rather than
 * rejected, since a stale/bookmarked `?page=` is a UX papercut, not an error.
 */
export function parsePageParam(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

// ── Action state ───────────────────────────────────────────────────────────

/**
 * A person who already exists, surfaced to the UI before anything is linked.
 * "This person already exists — linking to their existing profile", never a
 * silent merge (spec §5).
 */
export type MatchCandidate = {
  userId: string;
  /**
   * Null when the person is known only outside this centre's organisation
   * (SEC-11 / D-08 (b)) — the panel then says "an account with this contact
   * exists" without naming anyone.
   */
  name: string | null;
  /**
   * The contact value(s) as typed into *this* form — echoed back so staff can
   * sanity-check the match, not pulled from another center's local record
   * (which this center has no business displaying verbatim).
   */
  email: string | null;
  phone: string | null;
  /** Which contact field matched — shown so staff can sanity-check it. */
  matchedOn: ("email" | "phone")[];
  /** Set when this person is already connected to this center. */
  existingHere: "student" | "teacher" | "staff" | null;
  /** The StudentProfile id when `existingHere === "student"` — links to them. */
  existingProfileId?: string;
  /**
   * May staff attach a new record to this person (SEC-2a, D-01/D-02 —
   * `lib/db/identity.ts`'s `isLinkableMatch`)? False for a match that is only
   * reported because they already hold this relationship here.
   */
  linkable: boolean;
};

/** ADD7 (D-ADD7-14): a student here whom a teacher typed this number for. Their name and code, and never whose number it is. */
export type SamePerson = { studentProfileId: string; name: string; code: string };

/**
 * What the people actions return. `error` and the values in `fieldErrors` are
 * i18n keys under `People.errors`, not copy.
 */
export type PeopleActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  status?: "created" | "saved" | "deleted" | "matchFound" | "generated" | "askWhose" | "samePerson";
  /** ADD7 (with `samePerson`): the number as it was typed, and the students here it is written for. */
  samePerson?: { phone: string; people: SamePerson[] };
  /** ADD7 (with `created`): nobody new, the number went on the record of the student they already are. */
  sameStudent?: SamePerson;
  /** BUG3: the student just registered — the desk opens them for check-in. */
  studentProfileId?: string;
  /** D-BUG3-13 — with `error`: the student IS registered, only the class refused them. */
  registeredOnly?: { studentProfileId: string };
  /** BUG3: the class's grade or education system differs from the student's (`gradeMismatch`). */
  gradeWarning?: GradeWarning;
  /** BUG3: the full day of a refused enrolment (`sessionFull`), formatted for the reader. */
  errorDate?: string;
  /** GO3 (D-GO3-5): minutes until this student's phone may change again (`tooManyPhoneChanges`). */
  minutes?: number;
  match?: MatchCandidate;
  /** A short-lived signed URL for a freshly generated ID card. */
  downloadUrl?: string;
  /** F1: set when the row landed at a branch other than the active one — the confirmation names it. */
  branchName?: string;
  /** F4: a promotion's students moved (or, for an undo, put back) … */
  count?: number;
  /** … and those left exactly as they were (changed since the preview / since the batch). */
  skipped?: number;
};

export const IDLE_PEOPLE_STATE: PeopleActionState = {};

/**
 * The receptionist phone-lookup's result (M18, spec §5.1) — reuses
 * `MatchCandidate` (the same minimum-fields shape the add-forms' own
 * duplicate-match panel already renders) rather than a new, richer shape a
 * raw "phone → record" endpoint would return.
 */
export type PhoneLookupResult =
  | { status: "found"; match: MatchCandidate }
  | { status: "notFound" }
  | { status: "rateLimited" };
