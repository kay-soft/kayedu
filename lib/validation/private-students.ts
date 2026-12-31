import { z } from "zod";

// Relative imports on purpose — the gates parse the real schemas outside Next.
import { localeSchema } from "./auth.ts";
import { JOIN_LINK_DURATIONS } from "./workspace-join-links.ts";

/**
 * ADD6 — what a teacher sends about their own private students at a branch, and
 * what staff send to let them. No schema carries a teacher's id from a teacher's
 * form: who acts is always the signed-in account.
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");
const base = { locale: localeSchema, centerId: recordId };

/** **Bring my own students**: the request to one branch, with a note. */
export const askToBringSchema = z.object({
  ...base,
  note: z
    .string()
    .trim()
    .max(300, "tooLong")
    .optional()
    .transform((value) => (value ? value : null)),
});

/** The teacher gives it up at one branch. */
export const giveUpBringSchema = z.object(base);

/** Staff's switch on the teacher's page. The branch is the active one. */
export const staffBringSchema = z.object({ locale: localeSchema, membershipId: recordId, on: z.enum(["true", "false"]).transform((value) => value === "true") });

/** `error` is a key under `BringStudents.errors`. */
export type BringStudentsState = { status?: "asked" | "stopped" | "switchedOn" | "switchedOff"; error?: string; fieldErrors?: Record<string, string> };
export const IDLE_BRING_STATE: BringStudentsState = {};

/** At most this many ticked on "From my lists" in one act (the writer holds the same). */
const MANY_MAX = 500;

/** **From my lists**: the ticked students, by the teacher's own keys, into one class or session. */
export const bringFromListsSchema = z.object({
  ...base,
  placeKind: z.enum(["class", "session"]),
  placeId: recordId,
  keys: z.array(z.string().max(48)).min(1, "chooseOne").max(MANY_MAX, "tooMany"),
  /** Said yes to "some are in another grade". */
  decision: z
    .unknown()
    .optional()
    .transform((value) => value === "continue"),
});

export type BringManyState = {
  error?: string;
  /** Asked once for everybody: how many are in another grade or education system than the class. */
  otherStudy?: number;
  /** What happened: how many are in, and who is not, by the name the teacher ticked. */
  done?: { added: number; failed: { name: string; error: string; date?: string }[] };
};
export const IDLE_BRING_MANY_STATE: BringManyState = {};

/** A student joins a class by its link. `studyOk`: they saw that the class is of another grade or system. */
export const joinClassSchema = z.object({
  locale: localeSchema,
  token: z.string().trim().min(1).max(64),
  studyOk: z
    .unknown()
    .optional()
    .transform((value) => value === "true"),
});
export type JoinClassState = { error?: string; study?: string[]; status?: "joined"; href?: string };
export const IDLE_JOIN_CLASS_STATE: JoinClassState = {};

/** A registration link to one of their classes at the branch. */
export const classJoinLinkCreateSchema = z.object({ ...base, classId: recordId, duration: z.enum(JOIN_LINK_DURATIONS, { message: "duration" }) });
export const classJoinLinkRevokeSchema = z.object({ ...base, classId: recordId, linkId: recordId });
