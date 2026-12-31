import type { TenantRole } from "@/lib/auth/permissions";
// Relative: the gate scripts import this file outside Next.
import { appOrigin } from "./app-origin.ts";
import { phoneWhatsAppNumber } from "./phone.ts";
import type { PlanKey } from "./plans.ts";

/**
 * Locale-less pathnames. Always navigate with the next-intl `Link`/`redirect`
 * from lib/i18n/navigation, which prefixes the active locale.
 *
 * Route groups don't add URL segments, so the four experiences are separated by
 * an explicit path prefix (the center ERP owns the root — see docs/02 §2).
 */
export const ROUTES = {
  login: "/login",
  register: "/register",
  /** A login with no app user yet: a pending claim or an unconfirmed email (SEC-2a). */
  accountPending: "/account-pending",
  /** Account settings (F2): every signed-in person, inside the shell they came from. */
  account: "/account",
  /** The notification inbox (W1): every signed-in person, inside the shell they came from. */
  notifications: "/notifications",
  /** Where Supabase's confirmation link lands (SEC-66). */
  authConfirm: "/auth/confirm",
  /** GO2 (D-GO2): "Forgot password?" — asks for a link by email or a code by WhatsApp. */
  forgotPassword: "/forgot-password",
  /** GO2: where the emailed reset link ends — a new password, once. */
  resetPassword: "/reset-password",
  /** GO2: "Confirm your phone" — after sign-up (it can be skipped) and from Account. `?next=`. */
  confirmPhone: "/confirm-phone",
  // GO3 (D-GO3-2): "is this you?" — the centres that wrote the account's phone on a record.
  phoneRecords: "/your-centers",
  /**
   * Y2 (D-Y02): where a session past its cut-off is sent — a route handler
   * that signs it out (scope "local"), clears its cookies and lands on
   * `/login?reason=<key>`.
   */
  sessionEnded: "/auth/session-ended",
  /**
   * Y19 (D-Y19): where every request of a banned account lands — the reason
   * and "Contact KayEdu", no data and no actions (`(restricted)` group).
   */
  accountSuspended: "/account-suspended",
  /** Y19 (D-Y19): the forced change after a temporary password, before anything else. */
  changePassword: "/change-password",
  /** GO1 (D-GO1-5): "please agree again", once, when a new final version of the legal pages is published. */
  acceptTerms: "/accept-terms",
  selectCenter: "/select-center",
  /**
   * F3: a parent accepts a code here. The code travels in the URL fragment
   * (`#XXXXXXXX`, `familyJoinUrl`) — read client-side and posted, never a
   * query parameter, so it never reaches a server or proxy log.
   */
  familyJoin: "/family/join",
  /**
   * W7a: an account redeems an assistant code here — guests too, who sign in
   * or sign up and come back. Like `familyJoin`, the code travels in the URL
   * fragment (`assistantJoinUrl`), never a query.
   */
  assistantJoin: "/assistant-join",
  /**
   * W10 (D-W43): any signed-in account redeems a workspace share code here —
   * guests sign in or sign up and come back. The code travels in the URL
   * fragment (`workspaceJoinUrl`), never a query.
   */
  workspaceJoin: "/workspace-join",
  // AA10 (T33): a workspace registration link — the token is the link itself.
  joinLink: (token: string) => `/join/${encodeURIComponent(token)}`,
  invite: (token: string) => `/invite/${token}`,
  /**
   * Z14 (D-Z14): "What is KayEdu?" — the one public page about the product, for
   * an ad or a shared link. Static, no data read (`(landing)` route group).
   */
  kayedu: "/kayedu",
  /** BUG6: its Plans section, and KayEdu's contact page — `contactAbout` opens it with a package chosen. */
  plans: "/kayedu#plans",
  /** Straight to one card of the Plans section. */
  plansOf: (audience: "center" | "premium") => `/kayedu#plans-${audience}`,
  contact: "/contact",
  contactAbout: (plan: PlanKey) => `/contact?plan=${plan}`,
  // GO1 (D-GO1-1): the Terms of Use and the Privacy Policy — public, static, printable.
  terms: "/terms",
  privacy: "/privacy",
  // F5: the public Explore pages — guests, no sign-in (`(public)` route group).
  explore: "/explore",
  exploreBranch: (slug: string) => `/explore/${encodeURIComponent(slug)}`,
  exploreClass: (slug: string, classId: string) =>
    `/explore/${encodeURIComponent(slug)}/classes/${encodeURIComponent(classId)}`,
  exploreTeacher: (slug: string, teacherUserId: string) =>
    `/explore/${encodeURIComponent(slug)}/teachers/${encodeURIComponent(teacherUserId)}`,
  // Y16 (D-Y16): a teacher's public profile, a listed branch's revision, and the Revisions tab.
  exploreTeacherProfile: (teacherUserId: string) => `/explore/teachers/${encodeURIComponent(teacherUserId)}`,
  exploreRevision: (slug: string, sessionId: string) =>
    `/explore/${encodeURIComponent(slug)}/revisions/${encodeURIComponent(sessionId)}`,
  exploreRevisions: "/explore?view=revisions",
  centerDashboard: "/dashboard",
  // People (M3). The print views live under the student they belong to.
  centerTeachers: "/teachers",
  centerTeacher: (id: string) => `/teachers/${id}`,
  centerStudents: "/students",
  // ADD3: whom to call today.
  centerFollowUp: "/follow-up",
  centerStudent: (id: string) => `/students/${id}`,
  // F4: the previewable, undoable bulk grade promotion (`student.promote`).
  centerStudentsPromote: "/students/promote",
  centerStudentCard: (id: string) => `/students/${id}/card`,
  centerStudentPaper: (id: string) => `/students/${id}/paper`,
  /** ADD4 (D-ADD4): the report for the parent — one student, and a page for each student of a class (print group). */
  centerStudentReport: (id: string) => `/students/${id}/report`,
  centerClassReport: (id: string) => `/classes/${id}/report`,
  // GO1 (D-GO1-8): the guardian consent form to sign, printed in either language.
  centerStudentConsent: (id: string, language: "ar" | "en") => `/students/${id}/consent?lang=${language}`,
  // Classes, schedules & enrollment (M4).
  centerClasses: "/classes",
  centerClass: (id: string) => `/classes/${id}`,
  // The daily loop: sessions, attendance & payments (M5).
  // BUG10 (D-BUG10): the branch's nine days, rooms and free times — and the week on paper.
  centerSchedule: "/schedule",
  centerSchedulePrint: "/schedule/print",
  centerSessions: "/sessions",
  centerSession: (id: string) => `/sessions/${id}`,
  centerSessionPrint: (id: string) => `/sessions/${id}/print`,
  centerReception: "/reception",
  /** ADD8 — Fast attendance; with `?session=<id>`, on that session. */
  centerFastAttendance: "/reception/fast",
  // Analytics & expenses (M6).
  centerAnalytics: "/analytics",
  // Z5 (D-Z05 item 2) — the Discounts page: who gave, who bore, by teacher and session.
  centerAnalyticsDiscounts: "/analytics/discounts",
  // BUG1B (D-BUG1B-8) — the corrections behind "Money by payment method".
  centerAnalyticsMethodCorrections: "/analytics/method-corrections",
  centerExpenses: "/expenses",
  centerApprovals: "/approvals",
  centerRefunds: "/refunds",
  centerSettlements: "/settlements",
  // Y12 (D-Y12) — one paid session's payment slip (the print group).
  centerSettlementSlip: (sessionId: string) => `/settlements/${sessionId}/slip`,
  // Y13 (D-Y13): workbooks — the list, one workbook, and a sale's receipt (print group).
  centerWorkbooks: "/workbooks",
  centerWorkbook: (id: string) => `/workbooks/${id}`,
  centerWorkbookReceipt: (id: string, saleId: string) => `/workbooks/${id}/sales/${saleId}/receipt`,
  // Z7 (D-Z07 item 5): codes products — the same ledger, their own list and page
  // (a sale's receipt is the workbook receipt route).
  centerCodes: "/codes",
  centerCode: (id: string) => `/codes/${id}`,
  // SEC-2b (D-06): the centre audit trail — voids, absent switches, refunds,
  // settlement transitions, price/cut changes, unpaid check-ins.
  centerAudit: "/audit",
  // Center configuration (M2). The settings shell lives at /settings and every
  // configuration screen is a child of it.
  centerSettings: "/settings",
  centerSettingsHours: "/settings/hours",
  centerSettingsRooms: "/settings/rooms",
  centerSettingsPaymentMethods: "/settings/payment-methods",
  centerSettingsTerms: "/settings/terms",
  centerSettingsCatalog: "/settings/catalog",
  /** BUG4: the branch's own requests to KayEdu, on the same page. */
  centerCatalogRequests: "/settings/catalog#requests",
  centerSettingsCard: "/settings/card",
  // F8: the branch logo.
  centerSettingsBranding: "/settings/branding",
  centerSettingsPermissions: "/settings/permissions",
  /** GO4 (OD-4): an Owner's copy of the branch's data. */
  centerSettingsExport: "/settings/export",
  // F1: the organization's branches and an Owner's Add branch.
  centerStaff: "/settings/staff",
  teacherDashboard: "/teacher/dashboard",
  // U7: the month calendar — teacher, student and parent (the selected child).
  teacherCalendar: "/teacher/calendar",
  teacherSessions: "/teacher/sessions",
  teacherSession: (id: string) => `/teacher/sessions/${id}`,
  teacherSessionPrint: (id: string) => `/teacher/sessions/${id}/print`,
  teacherStudents: "/teacher/students",
  teacherStudent: (id: string) => `/teacher/students/${id}`,
  /** ADD6: private students of their own, many at once or by a link, into one class or session of theirs. */
  // ADD7: their private students at every branch; `tell` puts the ready messages
  // for one cancelled or moved session on top.
  teacherPrivateStudents: ({ tell, q }: { tell?: string; q?: string } = {}) =>
    `/teacher/students/private${tell ? `?tell=${encodeURIComponent(tell)}` : q ? `?q=${encodeURIComponent(q)}` : ""}`,
  teacherBringStudents: (place: { kind: "class" | "session"; id: string }) => `/teacher/students/bring?${place.kind}=${encodeURIComponent(place.id)}`,
  teacherClasses: "/teacher/classes",
  // W2: one class the teacher teaches — its exams and homework.
  teacherClass: (id: string) => `/teacher/classes/${id}`,
  // W2 (D-W30): the teacher's exams and homework, the builder and its preview.
  teacherAssessments: "/teacher/assessments",
  teacherAssessmentNew: "/teacher/assessments/new",
  teacherAssessment: (id: string) => `/teacher/assessments/${id}`,
  teacherAssessmentPreview: (id: string) => `/teacher/assessments/${id}/preview`,
  teacherAssessmentResults: (id: string) => `/teacher/assessments/${id}/results`,
  teacherAssessmentAttempt: (id: string, attemptId: string) => `/teacher/assessments/${id}/results/${attemptId}`,
  // AA11 (D-AA11-5): the essay-marking queue of one published assessment.
  teacherAssessmentReview: (id: string) => `/teacher/assessments/${id}/review`,
  teacherApprovals: "/teacher/approvals",
  /** BUG5 (note 31): finds the tab that lists this request of theirs, and goes there. */
  teacherRequest: (id: string) => `/teacher/requests/${id}`,
  teacherCenters: "/teacher/centers",
  teacherSettlements: "/teacher/settlements",
  /** AA7 (T47) — the slip the branch printed, for the teacher's own settled session. */
  teacherSettlementSlip: (sessionId: string) => `/teacher/settlements/${sessionId}/slip`,
  // Y13 (D-Y13 item 6): the teacher's own workbooks per branch, read-only.
  teacherWorkbooks: "/teacher/workbooks",
  // Z7 (D-Z07): the teacher's own codes products per branch, read-only.
  teacherCodes: "/teacher/codes",
  // W8d (D-W29, D-W41): every branch and workspace, each class, over a period.
  teacherEarnings: "/teacher/earnings",
  // U9: the teacher's photo (per branch) and their classes' cover images.
  teacherProfile: "/teacher/profile",
  // W7a (D-W36): a premium teacher's assistants and invites.
  teacherAssistants: "/teacher/assistants",
  // W8a (D-W38): a premium teacher's PERSONAL workspaces — the list, and one
  // workspace's Classes (its home), a class, Sessions and Settings.
  teacherWorkspaces: "/teacher/workspaces",
  teacherWorkspace: (id: string) => `/teacher/workspaces/${id}`,
  teacherWorkspaceClass: (id: string, classId: string) => `/teacher/workspaces/${id}/classes/${classId}`,
  teacherWorkspaceSessions: (id: string) => `/teacher/workspaces/${id}/sessions`,
  teacherWorkspaceSession: (id: string, sessionId: string) => `/teacher/workspaces/${id}/sessions/${sessionId}`,
  teacherWorkspaceStudents: (id: string) => `/teacher/workspaces/${id}/students`,
  teacherWorkspaceStudent: (id: string, studentId: string) => `/teacher/workspaces/${id}/students/${studentId}`,
  teacherWorkspaceStudentReport: (id: string, studentId: string) => `/teacher/workspaces/${id}/students/${studentId}/report`,
  teacherWorkspaceClassReport: (id: string, classId: string) => `/teacher/workspaces/${id}/classes/${classId}/report`,
  teacherWorkspaceSettings: (id: string) => `/teacher/workspaces/${id}/settings`,
  // Z8 (D-Z08 item 2): the owner's own workbooks and codes products in a workspace, and a sale's receipt (print group).
  teacherWorkspaceWorkbooks: (id: string) => `/teacher/workspaces/${id}/workbooks`,
  teacherWorkspaceWorkbook: (id: string, bookId: string) => `/teacher/workspaces/${id}/workbooks/${bookId}`,
  teacherWorkspaceCodes: (id: string) => `/teacher/workspaces/${id}/codes`,
  teacherWorkspaceCode: (id: string, bookId: string) => `/teacher/workspaces/${id}/codes/${bookId}`,
  teacherWorkspaceWorkbookReceipt: (id: string, bookId: string, saleId: string) =>
    `/teacher/workspaces/${id}/workbooks/${bookId}/sales/${saleId}/receipt`,
  // W7a: the assistant experience, one per teacher the account assists.
  assistantHome: (teacherUserId: string) => `/assistant/${encodeURIComponent(teacherUserId)}`,
  // W7b (D-W37): the assistant's working pages, under the teacher they assist.
  assistantAssessments: (teacherUserId: string) => `/assistant/${encodeURIComponent(teacherUserId)}/assessments`,
  assistantClasses: (teacherUserId: string) => `/assistant/${encodeURIComponent(teacherUserId)}/classes`,
  assistantClass: (teacherUserId: string, id: string) => `/assistant/${encodeURIComponent(teacherUserId)}/classes/${id}`,
  assistantRequests: (teacherUserId: string) => `/assistant/${encodeURIComponent(teacherUserId)}/requests`,
  assistantOverview: (teacherUserId: string) => `/assistant/${encodeURIComponent(teacherUserId)}/overview`,
  // W8d (D-W41 items 9, 10): the teacher's Earnings (Full only) and workspaces.
  assistantEarnings: (teacherUserId: string) => `/assistant/${encodeURIComponent(teacherUserId)}/earnings`,
  assistantWorkspaces: (teacherUserId: string) => `/assistant/${encodeURIComponent(teacherUserId)}/workspaces`,
  assistantWorkspace: (teacherUserId: string, id: string) => `/assistant/${encodeURIComponent(teacherUserId)}/workspaces/${id}`,
  assistantWorkspaceClass: (teacherUserId: string, id: string, classId: string) =>
    `/assistant/${encodeURIComponent(teacherUserId)}/workspaces/${id}/classes/${classId}`,
  assistantWorkspaceSessions: (teacherUserId: string, id: string) => `/assistant/${encodeURIComponent(teacherUserId)}/workspaces/${id}/sessions`,
  assistantWorkspaceSession: (teacherUserId: string, id: string, sessionId: string) =>
    `/assistant/${encodeURIComponent(teacherUserId)}/workspaces/${id}/sessions/${sessionId}`,
  studentSchedule: "/student/schedule",
  studentCalendar: "/student/calendar",
  studentDiscover: "/student/discover",
  // Y15 (D-Y15): Discover's Branches tab and a branch's signed-in page.
  studentDiscoverBranches: "/student/discover?view=branches",
  studentDiscoverBranch: (centerId: string) => `/student/discover/${encodeURIComponent(centerId)}`,
  // Y16 (D-Y16): Discover's Revisions tab, a revision's signed-in page, a teacher's profile.
  studentDiscoverRevisions: "/student/discover?view=revisions",
  studentDiscoverRevision: (centerId: string, sessionId: string) =>
    `/student/discover/${encodeURIComponent(centerId)}/revisions/${encodeURIComponent(sessionId)}`,
  studentDiscoverTeacher: (teacherUserId: string) => `/student/discover/teachers/${encodeURIComponent(teacherUserId)}`,
  // F5: a Discover class, on the same class page component Explore uses.
  studentDiscoverClass: (centerId: string, classId: string) =>
    `/student/discover/${encodeURIComponent(centerId)}/${encodeURIComponent(classId)}`,
  studentReservations: "/student/reservations",
  // Y17 (D-Y17): My classes — every class the student is in, and each class's page.
  studentClasses: "/student/classes",
  studentClass: (centerId: string, classId: string) =>
    `/student/classes/${encodeURIComponent(centerId)}/${encodeURIComponent(classId)}`,
  // BUG5 (note 29): one of the student's own sessions, at a branch or a workspace.
  studentSession: (centerId: string, sessionId: string) =>
    `/student/sessions/${encodeURIComponent(centerId)}/${encodeURIComponent(sessionId)}`,
  studentAssessments: "/student/assessments",
  studentAssessment: (id: string) => `/student/assessments/${id}`,
  // AA12 (T51): the student's Performance tab.
  studentPerformance: "/student/performance",
  /** Not a page: the beacon a one-sitting exam sends when it closes (no locale prefix). */
  assessmentAttemptClose: (attemptId: string) => `/api/assessment-attempts/${attemptId}/close`,
  studentProfile: "/student/profile",
  // F4: "Your studies" — a new student's grade, then an optional parent invite.
  studentOnboarding: "/student/onboarding",
  parentHome: "/parent",
  parentCalendar: "/parent/calendar",
  // Y17 (D-Y17 item 4): the selected child's classes, read-only (`?child=` carries the child).
  parentClasses: "/parent/classes",
  parentClass: (classId: string) => `/parent/classes/${encodeURIComponent(classId)}`,
  // BUG5 (note 29): one of a child's sessions — `child` is the record it is read through.
  parentSession: (sessionId: string, child: string) =>
    `/parent/sessions/${encodeURIComponent(sessionId)}?child=${encodeURIComponent(child)}`,
  // AA12 (T50, T51): the selected child's homework and exams (read-only), one of them, and Performance.
  parentAssessments: "/parent/assessments",
  parentAssessment: (id: string) => `/parent/assessments/${encodeURIComponent(id)}`,
  parentPerformance: "/parent/performance",
  /** ADD4 (D-ADD4-8): the child's report at one place, `?child=` (print group). */
  parentReport: "/parent/performance/report",
  adminCenters: "/admin/centers",
  adminCenter: (id: string) => `/admin/centers/${id}`,
  // Y20 (D-Y20): everything audited at one branch, support rows marked.
  adminCenterAudit: (id: string) => `/admin/centers/${id}/audit`,
  // F1: reached from a button on /admin/centers, not from the sidebar.
  adminOrganizations: "/admin/organizations",
  adminOrganization: (id: string) => `/admin/organizations/${id}`,
  adminPlatform: "/admin/platform",
  adminCatalog: "/admin/catalog",
  adminCatalogRequests: "/admin/catalog?view=requests",
  // W6 (D-W35): premium for an account, found by its exact email.
  adminTeachers: "/admin/teachers",
  // Y19 (D-Y19): every account (paged, searched, filtered), one account's
  // page, every Owner with their organization, and the self-service watch.
  adminUsers: "/admin/users",
  adminUser: (id: string) => `/admin/users/${encodeURIComponent(id)}`,
  // AA10 (T37): KayEdu's read-only view of one teacher's workspace (a support session).
  adminWorkspace: (id: string) => `/admin/workspaces/${encodeURIComponent(id)}`,
  adminOwners: "/admin/owners",
  adminWatch: "/admin/watch",
  // Y20 (D-Y20): every platform.* row and every support-mode row.
  adminAudit: "/admin/audit",
  // Y21 (D-Y21): KayEdu's billing — every organization and premium teacher,
  // and one payer's plan and payment history.
  adminBilling: "/admin/billing",
  // D-SUB-4: give a center or a teacher a package. `center` / `teacher` is already chosen.
  adminBillingNew: "/admin/billing/new",
  adminBillingNewCenter: (id: string) => `/admin/billing/new?center=${encodeURIComponent(id)}`,
  adminBillingNewTeacher: (id: string) => `/admin/billing/new?teacher=${encodeURIComponent(id)}`,
  adminBillingPayment: (id: string) => `/admin/billing/payments/${encodeURIComponent(id)}`,
  adminBillingReceipt: (id: string) => `/admin/billing/payments/${encodeURIComponent(id)}/receipt`,
  adminBillingOrganization: (id: string) => `/admin/billing/organizations/${encodeURIComponent(id)}`,
  adminBillingTeacher: (id: string) => `/admin/billing/teachers/${encodeURIComponent(id)}`,
  // Y22 (D-Y22): KayEdu's announcements to the platform's people.
  adminAnnouncements: "/admin/announcements",
  // Z11 (D-Z11): every limit in lib/limits.ts — value, default, range, Edit, Reset.
  adminLimits: "/admin/limits",
} as const;

/**
 * Which portal an assessment screen is part of (W7b): the teacher's own, or an
 * assistant's for one teacher. Serializable, so a client component takes it
 * as a prop and builds its own links and posts with `assessmentRoutes`.
 */
export type AssessmentSurface = { kind: "teacher" } | { kind: "assistant"; teacherId: string };

export const TEACHER_SURFACE: AssessmentSurface = { kind: "teacher" };

/** The assessment pages of a surface — the teacher's `/teacher/assessments/…` or the assistant's mirror. */
export function assessmentRoutes(surface: AssessmentSurface) {
  if (surface.kind === "teacher") {
    return {
      list: ROUTES.teacherAssessments,
      newBase: ROUTES.teacherAssessmentNew,
      detail: ROUTES.teacherAssessment,
      preview: ROUTES.teacherAssessmentPreview,
      results: ROUTES.teacherAssessmentResults,
      attempt: ROUTES.teacherAssessmentAttempt,
      review: ROUTES.teacherAssessmentReview,
      klass: ROUTES.teacherClass,
      session: ROUTES.teacherSession as ((id: string) => string) | null,
    };
  }
  const base = ROUTES.assistantAssessments(surface.teacherId);
  return {
    list: base,
    newBase: `${base}/new`,
    detail: (id: string) => `${base}/${id}`,
    preview: (id: string) => `${base}/${id}/preview`,
    results: (id: string) => `${base}/${id}/results`,
    attempt: (id: string, attemptId: string) => `${base}/${id}/results/${attemptId}`,
    review: (id: string) => `${base}/${id}/review`,
    klass: (id: string) => ROUTES.assistantClass(surface.teacherId, id),
    // The assistant has no session page; a homework's back link goes to its class list.
    session: null,
  };
}

/** The hidden fields an assistant's post carries besides the row's own ids (the route's teacher). */
export function surfaceFields(surface: AssessmentSurface): Record<string, string> {
  return surface.kind === "assistant" ? { teacherId: surface.teacherId } : {};
}

/**
 * Where a Supabase confirmation link should land (SEC-66) — sign-up's and
 * Account settings' email change (F2) alike. Undefined without
 * NEXT_PUBLIC_APP_URL: Supabase then falls back to its Site URL.
 */
export function authConfirmUrl(locale: "ar" | "en", next?: string): string | undefined {
  // Z1: the same parsed origin as everywhere else (lib/app-origin.ts).
  const origin = appOrigin();
  if (!origin) return undefined;
  const url = `${origin}/${locale}${ROUTES.authConfirm}`;
  // Y3: a sign-up from an invitation link comes back to it once confirmed.
  return next ? `${url}?next=${encodeURIComponent(next)}` : url;
}

/** GO2 (D-GO2): "Confirm your phone", then on to `next` (a same-origin path; the page checks it again). */
export function confirmPhonePath(next?: string): string {
  return next ? `${ROUTES.confirmPhone}?next=${encodeURIComponent(next)}` : ROUTES.confirmPhone;
}

/** GO3 (D-GO3-2): "Is this you?", then on to `next` (a same-origin path; the page checks it again). */
export function phoneRecordsPath(next?: string): string {
  return next ? `${ROUTES.phoneRecords}?next=${encodeURIComponent(next)}` : ROUTES.phoneRecords;
}

/**
 * The join link a code is shared with (F3): `<origin>/<locale>/family/join#CODE`.
 * The fragment never leaves the browser; the page reads it and posts it.
 */
export function familyJoinUrl(origin: string, locale: "ar" | "en", code: string): string {
  return `${origin.replace(/\/+$/, "")}/${locale}${ROUTES.familyJoin}#${code}`;
}

/** The link an assistant code is shared with (W7a): `<origin>/<locale>/assistant-join#CODE`. */
export function assistantJoinUrl(origin: string, locale: "ar" | "en", code: string): string {
  return `${origin.replace(/\/+$/, "")}/${locale}${ROUTES.assistantJoin}#${code}`;
}

/** The link a workspace share code is shared with (W10): `<origin>/<locale>/workspace-join#CODE`. */
export function workspaceJoinUrl(origin: string, locale: "ar" | "en", code: string): string {
  return `${origin.replace(/\/+$/, "")}/${locale}${ROUTES.workspaceJoin}#${code}`;
}

/**
 * The WhatsApp share for a join link (W10, D-W43 item 2): `wa.me` with the
 * text only — never a phone number, so WhatsApp asks whom to send it to.
 */
/** AA10 (T33): a workspace registration link, absolute — `/{locale}/join/<token>` on this origin. */
export function joinLinkUrl(origin: string, locale: "ar" | "en", token: string): string {
  return `${origin.replace(/\/+$/, "")}/${locale}${ROUTES.joinLink(token)}`;
}

/** A WhatsApp message to one number, or, with none, one that asks whom to send it to (D-SUB-9). Opened by a person; the app sends nothing. */
export function whatsAppMessageUrl(phone: string | null, text: string): string {
  const number = phoneWhatsAppNumber(phone);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : whatsAppShareUrl(text);
}

export function whatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** The signed-in experiences, each with its own shell (docs/02 §2). */
export const SHELL_EXPERIENCES = ["center", "teacher", "student", "parent", "admin"] as const;
export type ShellExperience = (typeof SHELL_EXPERIENCES)[number];

/**
 * U1: Account settings opened from the branch hub (`/select-center`), where no
 * branch is active — rendered in a neutral hub shell (header + user menu, no
 * branch sidebar), whose back link returns to the hub. Not a `ShellExperience`:
 * it has no nav, no branch scope and no tenant context.
 */
export const ACCOUNT_HUB_HINT = "hub";
export type AccountOrigin = ShellExperience | typeof ACCOUNT_HUB_HINT;

/**
 * Account settings, asked for from inside `experience` (F2) — the page renders
 * that experience's shell. Only a hint: the page re-checks it server-side.
 */
export function accountPath(experience: AccountOrigin): string {
  return `${ROUTES.account}?from=${experience}`;
}

/** The notification inbox, asked for from inside `experience` (W1) — the same `?from=` hint as Account settings. */
export function notificationsPath(experience: AccountOrigin): string {
  return `${ROUTES.notifications}?from=${experience}`;
}

export function homePathForRole(role: TenantRole): string {
  switch (role) {
    case "OWNER":
    case "MANAGER":
    case "RECEPTIONIST":
    case "ACCOUNTANT":
      return ROUTES.centerDashboard;
    case "TEACHER":
      return ROUTES.teacherDashboard;
    case "STUDENT":
      return ROUTES.studentSchedule;
    case "PARENT":
      return ROUTES.parentHome;
    case "PLATFORM_ADMIN":
      return ROUTES.adminCenters;
  }
}

/**
 * Guards against open redirects on `?next=` (SEC-43): a same-origin,
 * root-relative path only. Refuses a protocol-relative `//host`, any
 * backslash (browsers treat `/\host` as `//host`), control characters and
 * anything that resolves to another origin, and caps the length.
 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || value.length > 512) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (value.includes("\\") || [...value].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) {
    return null;
  }
  try {
    const base = "https://kayedu.invalid";
    const resolved = new URL(value, base);
    if (resolved.origin !== base) return null;
  } catch {
    return null;
  }
  return value;
}
