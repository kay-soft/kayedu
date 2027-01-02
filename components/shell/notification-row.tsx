import type { NotificationKind } from "@prisma/client";
import {
  BadgeAlert,
  BookPlus,
  CalendarClock,
  CalendarX2,
  ChartNoAxesColumn,
  CircleCheck,
  CircleX,
  ClipboardList,
  Clock,
  DoorOpen,
  FileQuestion,
  FileX2,
  GraduationCap,
  Crown,
  KeyRound,
  Link2,
  NotebookPen,
  Megaphone,
  MessageCircle,
  Phone,
  PhoneOff,
  ReceiptText,
  Sparkles,
  Unlink,
  UserMinus,
  UserPlus,
  UserRoundSearch,
  UserRoundX,
  Users,
  type LucideIcon,
} from "lucide-react";

import { openNotificationAction } from "@/app/[locale]/notifications/actions";
import type { PresentedNotification } from "@/lib/notifications/present";
import { cn } from "@/lib/utils";

/**
 * Each kind's icon tile (docs/04 §11.31). The tone follows the fixed semantic
 * colours — approved green, declined/cancelled red, moved blue (upcoming), an
 * assessment coming up blue, one needing action soon amber (pending), as is a
 * workspace invitation waiting for an answer (W8b) — and is
 * never the only signal: the sentence says what happened.
 */
const KIND_ICON: Record<NotificationKind, { icon: LucideIcon; tone: string }> = {
  ENROLLMENT_APPROVED: { icon: CircleCheck, tone: "bg-success-bg text-success-fg" },
  BOOKING_APPROVED: { icon: CircleCheck, tone: "bg-success-bg text-success-fg" },
  ENROLLMENT_DECLINED: { icon: CircleX, tone: "bg-danger-bg text-danger-fg" },
  BOOKING_DECLINED: { icon: CircleX, tone: "bg-danger-bg text-danger-fg" },
  SESSION_CANCELLED: { icon: CalendarX2, tone: "bg-danger-bg text-danger-fg" },
  SESSION_RESCHEDULED: { icon: CalendarClock, tone: "bg-info-bg text-info-fg" },
  ASSESSMENT_PUBLISHED: { icon: FileQuestion, tone: "bg-info-bg text-info-fg" },
  ASSESSMENT_EXTENDED: { icon: CalendarClock, tone: "bg-info-bg text-info-fg" },
  ASSESSMENT_OPENS_SOON: { icon: Clock, tone: "bg-warning-bg text-warning-fg" },
  ASSESSMENT_DUE_SOON: { icon: Clock, tone: "bg-warning-bg text-warning-fg" },
  // AA11: the essays are marked and the result is there to read.
  ASSESSMENT_GRADED: { icon: CircleCheck, tone: "bg-success-bg text-success-fg" },
  // W8b: an invitation waits for the student's answer — pending, amber.
  WORKSPACE_INVITATION: { icon: UserPlus, tone: "bg-warning-bg text-warning-fg" },
  // Y2: a change to the reader's own access — information, blue.
  ACCESS_CHANGED: { icon: KeyRound, tone: "bg-info-bg text-info-fg" },
  // Y18: the school year ended and a choice is waiting — pending, amber.
  GRADE_YEAR_END: { icon: GraduationCap, tone: "bg-warning-bg text-warning-fg" },
  // Y21: billing — a payment coming due is pending (amber); one overdue, or a
  // premium that has ended, is red.
  BILLING_ORG_DUE_SOON: { icon: ReceiptText, tone: "bg-warning-bg text-warning-fg" },
  BILLING_ORG_OVERDUE: { icon: BadgeAlert, tone: "bg-danger-bg text-danger-fg" },
  BILLING_PREMIUM_DUE_SOON: { icon: Sparkles, tone: "bg-warning-bg text-warning-fg" },
  BILLING_PREMIUM_OVERDUE: { icon: BadgeAlert, tone: "bg-danger-bg text-danger-fg" },
  SUBSCRIPTION_DUE_SOON: { icon: ReceiptText, tone: "bg-warning-bg text-warning-fg" },
  SUBSCRIPTION_OVERDUE: { icon: BadgeAlert, tone: "bg-danger-bg text-danger-fg" },
  PREMIUM_ENDING_SOON: { icon: Sparkles, tone: "bg-warning-bg text-warning-fg" },
  PREMIUM_ENDED: { icon: Sparkles, tone: "bg-danger-bg text-danger-fg" },
  // Y22: a KayEdu announcement — information, blue.
  PLATFORM_ANNOUNCEMENT: { icon: Megaphone, tone: "bg-info-bg text-info-fg" },
  // GO2: the reader's own sign-in changed — amber: check it was you.
  PASSWORD_RESET: { icon: KeyRound, tone: "bg-warning-bg text-warning-fg" },
  // FIX2: the day's codes are running out — amber, for KayEdu's admins.
  PHONE_CODES_USED: { icon: MessageCircle, tone: "bg-warning-bg text-warning-fg" },
  PHONE_REMOVED: { icon: PhoneOff, tone: "bg-warning-bg text-warning-fg" },
  // GO3: a branch's record waits for "that's me" — pending, amber, like a
  // number a student sent for the branch to use; a record taken off — information.
  PHONE_RECORD_FOUND: { icon: UserRoundSearch, tone: "bg-warning-bg text-warning-fg" },
  STUDENT_NEW_NUMBER: { icon: Phone, tone: "bg-warning-bg text-warning-fg" },
  RECORD_UNLINKED: { icon: Unlink, tone: "bg-info-bg text-info-fg" },
  // Z13: an account linked to a branch's record — done, green.
  ACCOUNT_LINKED: { icon: Link2, tone: "bg-success-bg text-success-fg" },
  ACCOUNT_LINKED_BRANCH: { icon: Link2, tone: "bg-success-bg text-success-fg" },
  // AA9: a parent linked to a child by the parent phone — done, green.
  FAMILY_AUTO_LINKED: { icon: Users, tone: "bg-success-bg text-success-fg" },
  FAMILY_AUTO_LINKED_STUDENT: { icon: Users, tone: "bg-success-bg text-success-fg" },
  FAMILY_BRANCH_OPENED: { icon: Users, tone: "bg-success-bg text-success-fg" },
  FAMILY_BRANCH_OPENED_STUDENT: { icon: Users, tone: "bg-success-bg text-success-fg" },
  // AA10: someone joined the teacher's workspace through a registration link — done, green.
  WORKSPACE_JOINED: { icon: UserPlus, tone: "bg-success-bg text-success-fg" },
  // AA14: a request that waits for an answer (the teacher's, or the branch's
  // again) — pending, amber; one the teacher declined or let run out — red.
  REQUEST_CHANGES_PROPOSED: { icon: ClipboardList, tone: "bg-warning-bg text-warning-fg" },
  REQUEST_NEEDS_REVIEW: { icon: ClipboardList, tone: "bg-warning-bg text-warning-fg" },
  REQUEST_TEACHER_DECLINED: { icon: CircleX, tone: "bg-danger-bg text-danger-fg" },
  REQUEST_EXPIRED: { icon: Clock, tone: "bg-danger-bg text-danger-fg" },
  // BUG4: a request for a catalog entry — it waits for KayEdu, or for the
  // branch's changes: amber; added green, refused red.
  CATALOG_REQUEST_SENT: { icon: BookPlus, tone: "bg-warning-bg text-warning-fg" },
  CATALOG_REQUEST_CHANGES: { icon: BookPlus, tone: "bg-warning-bg text-warning-fg" },
  CATALOG_REQUEST_ADDED: { icon: CircleCheck, tone: "bg-success-bg text-success-fg" },
  CATALOG_REQUEST_REJECTED: { icon: CircleX, tone: "bg-danger-bg text-danger-fg" },
  // …and a center's new Owner — information, blue.
  OWNER_CHANGED: { icon: Crown, tone: "bg-info-bg text-info-fg" },
  // BUG5: the branch's answer to a teacher's request — accepted green, declined red.
  REQUEST_APPROVED: { icon: CircleCheck, tone: "bg-success-bg text-success-fg" },
  REQUEST_DECLINED: { icon: CircleX, tone: "bg-danger-bg text-danger-fg" },
  // …and what a teacher did in their own class or session: information, blue;
  // the student who was taken off a class — red, like a cancelled session.
  TEACHER_ADDED_TO_CLASS: { icon: UserPlus, tone: "bg-info-bg text-info-fg" },
  TEACHER_ADDED_TO_SESSION: { icon: UserPlus, tone: "bg-info-bg text-info-fg" },
  TEACHER_REGISTERED_STUDENT: { icon: UserPlus, tone: "bg-info-bg text-info-fg" },
  TEACHER_REMOVED_FROM_CLASS: { icon: UserMinus, tone: "bg-info-bg text-info-fg" },
  CLASS_REMOVED: { icon: UserMinus, tone: "bg-danger-bg text-danger-fg" },
  // ADD6: a teacher brought private students of their own, or one joined by their link — information, blue; for the teacher, green.
  TEACHER_BROUGHT_STUDENTS: { icon: UserPlus, tone: "bg-info-bg text-info-fg" },
  TEACHER_LINK_USED: { icon: Link2, tone: "bg-info-bg text-info-fg" },
  STUDENTS_LEFT_BRANCH: { icon: UserMinus, tone: "bg-warning-bg text-warning-fg" },
  STUDENT_JOINED_BY_LINK: { icon: UserPlus, tone: "bg-success-bg text-success-fg" },
  // ADD7: …and their own students have to be told, by the teacher — amber.
  OWN_STUDENTS_SESSION_CANCELLED: { icon: CalendarX2, tone: "bg-warning-bg text-warning-fg" },
  OWN_STUDENTS_SESSION_MOVED: { icon: CalendarClock, tone: "bg-warning-bg text-warning-fg" },
  // FIX1: the session's hours changed and the exam's did not — for the teacher to look at, amber.
  EXAM_TIMES_KEPT: { icon: CalendarClock, tone: "bg-warning-bg text-warning-fg" },
  // ADD2: a child's day, for their parent — absent and not handed in red, a
  // result green, a session as the student sees it; a teacher's own exam that
  // closed is information, blue.
  CHILD_ABSENT: { icon: UserRoundX, tone: "bg-danger-bg text-danger-fg" },
  CHILD_NOTEBOOK_NOT_DONE: { icon: NotebookPen, tone: "bg-danger-bg text-danger-fg" },
  CHILD_HOMEWORK_MISSED: { icon: FileX2, tone: "bg-danger-bg text-danger-fg" },
  CHILD_RESULT_OUT: { icon: CircleCheck, tone: "bg-success-bg text-success-fg" },
  CHILD_SESSION_CANCELLED: { icon: CalendarX2, tone: "bg-danger-bg text-danger-fg" },
  CHILD_SESSION_MOVED: { icon: CalendarClock, tone: "bg-info-bg text-info-fg" },
  ASSESSMENT_CLOSED: { icon: ChartNoAxesColumn, tone: "bg-info-bg text-info-fg" },
  // ADD5 (D-ADD5): a session that something was required for has closed.
  REQUIRED_ENTRY_CLOSED: { icon: DoorOpen, tone: "bg-info-bg text-info-fg" },
};

/** D-BUG2-9: requests closed for now — information, blue, not a refusal. */
const CLOSED_ICON = { icon: Clock, tone: "bg-info-bg text-info-fg" };

/**
 * One notice — in the bell's panel and on the inbox page alike (W1). The whole
 * row is one 44px+ button: it posts to `openNotificationAction`, which marks
 * the notice read and follows the kind's own deep link (works without
 * JavaScript). Unread reads bold **and** carries a brand dot plus a
 * screen-reader "Unread" — never colour alone.
 */
export function NotificationRow({
  item,
  locale,
  unreadLabel,
  fullDetail = false,
}: {
  item: PresentedNotification;
  locale: string;
  unreadLabel: string;
  /** Y22: the inbox shows an announcement's whole body; the bell's panel clamps it to three lines. */
  fullDetail?: boolean;
}) {
  const { icon: Icon, tone } = item.closed ? CLOSED_ICON : KIND_ICON[item.kind];
  return (
    <form action={openNotificationAction}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={item.id} />
      <button
        type="submit"
        data-notification-row
        className={cn(
          "flex min-h-11 w-full items-start gap-3 rounded-lg px-2.5 py-2.5 text-start text-sm",
          "transition-ui-fast focus-ring hover:bg-surface-hover active:bg-surface-active",
        )}
      >
        <span aria-hidden className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", tone)}>
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block break-words text-pretty",
              item.unread ? "font-semibold text-text-primary" : "text-text-secondary",
            )}
          >
            {item.unread ? <span className="sr-only">{`${unreadLabel}: `}</span> : null}
            {item.text}
          </span>
          {item.detail ? (
            <span
              lang={item.detail.lang}
              dir={item.detail.lang === "ar" ? "rtl" : "ltr"}
              className={cn(
                "mt-1 block break-words text-start text-text-secondary",
                fullDetail ? "whitespace-pre-line" : "line-clamp-3",
              )}
            >
              {item.detail.text}
            </span>
          ) : null}
          <time dateTime={item.createdAt} className="mt-0.5 block text-xs text-text-muted">
            {item.time}
          </time>
        </span>
        {item.unread ? <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" /> : null}
      </button>
    </form>
  );
}
