// Relative import on purpose: the gate scripts (`npm run check:one-off-sessions`)
// exercise this module directly, outside the Next.js runtime — the same
// reasoning as lib/catalog.ts and lib/money.ts. No Prisma import: this is the
// naming rule, not a query.
import {
  CATALOG_OVERRIDE_SELECT,
  catalogLabelWithSelection,
  type CatalogWithSelection,
} from "./catalog.ts";

/**
 * **The single owner of "what is this session called"** (R5). Since R5 a
 * session may belong to no class — a one-time session — so nothing may read
 * `session.classGroup.subject` directly any more: a class session takes its
 * class's subject and grade, a one-time session its own `title` (plus its own
 * optional subject and grade). Every list, receipt, print route, portal and
 * history row resolves its label through here, and a session with neither a
 * class nor a title renders "—" rather than throwing or printing "undefined".
 *
 * Catalog labels are live joins (docs/01 "Academic catalog layer"): pass the
 * `subject`/`grade` relations with the centre-scoped `selections` lookup
 * (`sessionLabelSelect(centerId)` below) and the centre's own display name
 * wins; pass them without it and the canonical name is used — what the
 * conflict list (`lib/db/slot-conflicts.ts`) deliberately does.
 */

type CatalogRef = CatalogWithSelection | null | undefined;

/**
 * AA4 (T11, D-AA4-4): the same subject and grade in two education systems are
 * two different classes, so the system is part of the name. `educationSystem`
 * is required here on purpose — a read that forgets to fetch it does not
 * compile, instead of quietly showing two classes under one name.
 */
export type ClassLabelSource = { subject?: CatalogRef; grade?: CatalogRef; educationSystem: CatalogRef };

export type SessionLabelSource = {
  title?: string | null;
  subject?: CatalogRef;
  grade?: CatalogRef;
  educationSystem?: CatalogRef;
  classGroup?: ClassLabelSource | null;
};

/**
 * What kind of session this is — decides the badge a list shows. Y16 (D-Y16):
 * a REVISION (on a class or one-time) reads "revision" before anything else;
 * BUG7: an EXAM session reads "exam" the same way.
 */
export type SessionKind = "class" | "extra" | "oneOff" | "revision" | "exam";

export function sessionKind(session: {
  classGroupId?: string | null;
  classGroup?: unknown;
  isManual?: boolean | null;
  /** The `Session.kind` column (REGULAR / REVISION / EXAM), when selected. */
  kind?: string | null;
}): SessionKind {
  if (session.kind === "REVISION") return "revision";
  if (session.kind === "EXAM") return "exam";
  const hasClass =
    session.classGroupId !== undefined ? session.classGroupId !== null : Boolean(session.classGroup);
  if (!hasClass) return "oneOff";
  return session.isManual ? "extra" : "class";
}

/** The badge of a **revision or an exam** only (BUG7) — for a list that marks nothing else. */
export function optionalKind(session: { kind?: string | null }): "revision" | "exam" | undefined {
  return session.kind === "REVISION" ? "revision" : session.kind === "EXAM" ? "exam" : undefined;
}

/** Subject · grade · system — the one order, for a class and for a proposal that is not one yet. */
function catalogParts(locale: string, source: SessionLabelSource | ClassLabelSource): (string | null)[] {
  return [source.subject, source.grade, source.educationSystem].map((entry) => catalogLabelWithSelection(locale, entry));
}

/** "Physics · Grade 10 · IGCSE" for a class session; "Revision day · Physics · IGCSE" for a one-time one. */
export function sessionDisplayName(locale: string, session: SessionLabelSource): string {
  const parts = session.classGroup
    ? catalogParts(locale, session.classGroup)
    : [session.title?.trim() || null, ...catalogParts(locale, session)];
  return parts.filter(Boolean).join(" · ") || "—";
}

/** A class's own name, or `untitled` for one with no catalog entry at all (AA4 — every class list and heading). */
export function classDisplayName(locale: string, classGroup: ClassLabelSource, untitled = "—"): string {
  return catalogParts(locale, classGroup).filter(Boolean).join(" · ") || untitled;
}

/**
 * The same name split in two, for cards that show a subject line and a grade
 * line (the student's and parent's schedule/history): a class session's
 * subject, and its grade with the system ("Grade 10 · IGCSE"); a one-time
 * session's title (plus its own subject) and its own grade and system.
 */
export function sessionLabelParts(
  locale: string,
  session: SessionLabelSource,
): { subjectName: string | null; gradeName: string | null } {
  const gradeLine = (source: SessionLabelSource | ClassLabelSource) =>
    [source.grade, source.educationSystem]
      .map((entry) => catalogLabelWithSelection(locale, entry))
      .filter(Boolean)
      .join(" · ") || null;
  if (session.classGroup) {
    return {
      subjectName: catalogLabelWithSelection(locale, session.classGroup.subject),
      gradeName: gradeLine(session.classGroup),
    };
  }
  return {
    subjectName:
      [session.title?.trim() || null, catalogLabelWithSelection(locale, session.subject)]
        .filter(Boolean)
        .join(" · ") || null,
    gradeName: gradeLine(session),
  };
}

/**
 * What an exam or homework is about (BUG7, D-BUG7-4): its class — or, for the
 * online exam of a **one-time** exam session, which has none, that session.
 * Named with `sessionDisplayName`.
 */
export function assessmentPlaceLabel(row: {
  classGroup: ClassLabelSource | null;
  examSession?: SessionLabelSource | null;
}): SessionLabelSource {
  return row.classGroup ? { classGroup: row.classGroup } : (row.examSession ?? {});
}

/** The subject/grade catalog ids a session is about — its class's, or its own (one-time). */
export function sessionCatalogIds(session: {
  subjectId?: string | null;
  gradeId?: string | null;
  classGroup?: { subjectId?: string | null; gradeId?: string | null } | null;
}): { subjectId: string | null; gradeId: string | null } {
  if (session.classGroup) {
    return {
      subjectId: session.classGroup.subjectId ?? null,
      gradeId: session.classGroup.gradeId ?? null,
    };
  }
  return { subjectId: session.subjectId ?? null, gradeId: session.gradeId ?? null };
}

/**
 * The Prisma `select` fragment every reader adds to label a session: the
 * session's own title/subject/grade/system and its class's, each
 * catalog entry with this centre's display-name override. A plain object
 * (no Prisma import), spread into a `select`.
 */
export function sessionLabelSelect(centerId: string) {
  const catalog = {
    select: {
      nameAr: true,
      nameEn: true,
      selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
    },
  } as const;
  return {
    title: true,
    isManual: true,
    classGroupId: true,
    subject: catalog,
    grade: catalog,
    educationSystem: catalog,
    classGroup: { select: { subject: catalog, grade: catalog, educationSystem: catalog } },
  } as const;
}
