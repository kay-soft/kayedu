import type { Prisma, SessionKind } from "@prisma/client";

/**
 * What kind of session it is, and what the two optional kinds share (BUG7,
 * D-BUG7-1). A session is Regular, a Revision **or** an Exam, only one.
 *
 * A revision and an exam session follow **the same rules**: optional, anyone
 * may book one, with its own seats, booking mode, price and branch cut; nobody
 * enrols through it and nobody is marked Absent when it closes. So the
 * question every rule asks is `isOptionalSession`, never one of the two by
 * name. Only what a person is told (a badge, a calendar colour), and what may
 * be attached to it (an online exam, lib/db/assessment-audience.ts), asks which.
 */
export const SESSION_KINDS = ["REGULAR", "REVISION", "EXAM"] as const satisfies readonly SessionKind[];
export const OPTIONAL_SESSION_KINDS = ["REVISION", "EXAM"] as const satisfies readonly SessionKind[];

export type OptionalSessionKind = (typeof OPTIONAL_SESSION_KINDS)[number];

/** A revision or an exam. */
export function isOptionalSession<T extends { kind?: string | null }>(session: T): boolean {
  return session.kind === "REVISION" || session.kind === "EXAM";
}

/** The same question as a `where`. */
export const OPTIONAL_SESSION = { kind: { in: [...OPTIONAL_SESSION_KINDS] } } satisfies Prisma.SessionWhereInput;
