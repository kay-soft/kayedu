import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  BookOpen,
  Building2,
  CalendarDays,
  CheckCircle2,
  KeyRound,
  Lock,
  ScanLine,
  UserRound,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { discountedSplit } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * The `/kayedu` page's illustrations (Z14, D-Z14): small pieces of the real
 * screens redrawn in HTML and CSS from the design tokens — never a screenshot,
 * never a real person's data. A name is a muted bar; every figure goes through
 * `lib/format.ts` (and the payment's shares through `lib/money.ts`), so the
 * digits follow the page's language. Each is one image to assistive tech
 * (`role="img"` and a sentence saying what it shows): the words beside it
 * already carry everything it illustrates. Nothing in them is a control.
 */
function MockFrame({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div
      role="img"
      aria-label={label}
      className={cn(
        "relative overflow-hidden rounded-xl border border-border bg-surface text-start text-text-primary shadow-popover",
        className,
      )}
    >
      {children}
    </div>
  );
}

function MockHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
      <span className="truncate text-sm font-semibold">{title}</span>
      {children}
    </div>
  );
}

/** A name, drawn as a muted bar: the illustrations show no one. */
function NameBar({ className }: { className?: string }) {
  return <span aria-hidden className={cn("block h-2 rounded-full bg-border", className)} />;
}

/** A control's look without being one. */
function FakeButton({ tone, children }: { tone: "solid" | "outline"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-medium whitespace-nowrap",
        tone === "solid" ? "bg-brand text-brand-foreground" : "border border-border-control bg-surface text-text-primary",
      )}
    >
      {children}
    </span>
  );
}

type Subject = "physics" | "chemistry" | "math" | "biology";

/** Hero: Reception on a session day, and the toast a check-in answers with. */
export function DeskMock() {
  const t = useTranslations("Landing");
  const locale = useLocale();
  const rows: { subject: Subject; start: string; end: string; live: boolean }[] = [
    { subject: "physics", start: "16:00", end: "17:30", live: true },
    { subject: "chemistry", start: "18:00", end: "19:30", live: false },
    { subject: "math", start: "20:00", end: "21:30", live: false },
  ];

  return (
    <div className="relative pb-12">
      <MockFrame label={t("desk.label")}>
        <MockHeader title={t("desk.title")}>
          <Badge variant="success" pulse>
            {t("status.live")}
          </Badge>
        </MockHeader>
        <div className="flex flex-col gap-3 p-4">
          <div className="flex h-11 items-center gap-2 rounded-lg border border-border-control bg-surface px-3 text-sm text-text-placeholder">
            <ScanLine aria-hidden className="size-4 shrink-0 text-text-muted" />
            <span className="truncate">{t("desk.scan")}</span>
          </div>
          <ul className="flex flex-col divide-y divide-border-subtle rounded-lg border border-border">
            {rows.map((row) => (
              <li key={row.subject} className="flex items-center gap-3 px-3 py-2.5">
                <span className="w-24 shrink-0 text-xs whitespace-nowrap text-text-secondary tabular-nums sm:w-28">
                  {formatTimeRange(row.start, row.end, locale)}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{t(`subjects.${row.subject}`)}</span>
                  <span className="truncate text-xs text-text-muted">{t("grade")}</span>
                </span>
                <Badge variant={row.live ? "success" : "info"} dot={!row.live} pulse={row.live}>
                  {t(row.live ? "status.live" : "status.upcoming")}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      </MockFrame>

      <div
        aria-hidden
        style={{ animationDelay: "320ms" }}
        className="reveal-rise absolute inset-x-4 bottom-0 flex items-center gap-3 rounded-xl border border-border bg-surface p-3 text-start text-text-primary shadow-popover sm:inset-x-auto sm:end-6 sm:w-72"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success-bg">
          <CheckCircle2 className="size-5 text-success-fg" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-semibold">{t("desk.checkedIn")}</span>
          <span className="truncate text-xs text-text-secondary tabular-nums">
            {t("desk.paidAmount", { amount: formatMoney(18000, locale) })}
          </span>
        </span>
      </div>
    </div>
  );
}

/**
 * Centres: one payment with its frozen shares. The figures are an example —
 * a 200 EGP session, a 20% cut, 20 EGP off borne by the branch — split by the
 * one discount step (`discountedSplit`), never by hand (CLAUDE.md rule 3).
 */
export function PaymentMock() {
  const t = useTranslations("Landing");
  const locale = useLocale();
  const price = 20000;
  const result = discountedSplit(price, "PERCENTAGE", 20, { kind: "FIXED", value: 2000, bearer: "BRANCH" });
  if (!result.ok) return null;
  const { split } = result;

  const row = (label: string, piastres: number, strong?: boolean) => (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={cn("text-sm", strong ? "font-semibold text-text-primary" : "text-text-secondary")}>{label}</dt>
      <dd className={cn("text-sm whitespace-nowrap tabular-nums", strong && "font-semibold")}>
        {formatMoney(piastres, locale, { fixed: true })}
      </dd>
    </div>
  );

  return (
    <MockFrame label={t("centres.mock.label")}>
      <MockHeader title={t("centres.mock.title")}>
        <Badge variant="success" dot>
          {t("status.paid")}
        </Badge>
      </MockHeader>
      <dl className="flex flex-col gap-2 p-4">
        {row(t("centres.mock.price"), price)}
        {row(t("centres.mock.discount"), -split.discount)}
        {row(t("centres.mock.paid"), split.amount, true)}
      </dl>
      <dl className="mx-4 flex flex-col gap-2 rounded-lg bg-surface-subtle p-3">
        {row(t("centres.mock.branchShare"), split.centerShare)}
        {row(t("centres.mock.teacherShare"), split.teacherShare)}
        <div className="pt-1">
          <Badge>
            <Lock aria-hidden />
            {t("centres.mock.frozen")}
          </Badge>
        </div>
      </dl>
      <div className="mt-4 flex items-center justify-between gap-3 border-t border-border px-4 py-3">
        <span className="flex min-w-0 items-center gap-2 text-sm text-text-secondary">
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-success-fg" />
          <span className="truncate">{t("centres.mock.settle")}</span>
        </span>
        <Badge variant="success">{t("status.paid")}</Badge>
      </div>
    </MockFrame>
  );
}

/** Teachers: one day at two branches, and the month's earnings. */
export function TeacherMock() {
  const t = useTranslations("Landing");
  const locale = useLocale();
  const rows: { subject: Subject; branch: "branchA" | "branchB"; start: string; end: string; live: boolean }[] = [
    { subject: "physics", branch: "branchA", start: "14:00", end: "15:30", live: true },
    { subject: "physics", branch: "branchB", start: "18:00", end: "19:30", live: false },
  ];
  // Decorative: the shape of a month, not anyone's numbers.
  const bars = [40, 65, 50, 80, 60, 90, 70, 100];

  return (
    <MockFrame label={t("teachers.mock.label")}>
      <MockHeader title={t("teachers.mock.title")} />
      <ul className="flex flex-col divide-y divide-border-subtle">
        {rows.map((row) => (
          <li key={row.branch} className="flex items-center gap-3 px-4 py-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
              <Building2 aria-hidden className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{t(`teachers.mock.${row.branch}`)}</span>
              <span className="truncate text-xs text-text-muted tabular-nums">
                {t(`subjects.${row.subject}`)} · {formatTimeRange(row.start, row.end, locale)}
              </span>
            </span>
            <Badge variant={row.live ? "success" : "info"} dot={!row.live} pulse={row.live}>
              {t(row.live ? "status.live" : "status.upcoming")}
            </Badge>
          </li>
        ))}
      </ul>
      <div className="flex items-end justify-between gap-4 border-t border-border bg-surface-subtle px-4 py-4">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium text-text-muted">{t("teachers.mock.earned")}</span>
          <span className="text-2xl font-bold whitespace-nowrap tabular-nums">{formatMoney(1284000, locale)}</span>
          <span className="text-xs text-text-secondary">
            {t("teachers.mock.sessions", { count: formatNumber(24, locale) })}
          </span>
        </div>
        <div aria-hidden className="flex h-14 items-end gap-1">
          {bars.map((height, index) => (
            <span
              key={index}
              style={{ height: `${height}%` }}
              className={cn("w-2 rounded-sm", index === bars.length - 1 ? "bg-brand" : "bg-brand/25")}
            />
          ))}
        </div>
      </div>
    </MockFrame>
  );
}

/** Students: a class card as Discover shows it. */
export function ClassCardMock() {
  const t = useTranslations("Landing");
  const locale = useLocale();

  return (
    <MockFrame label={t("students.mock.label")} className="mx-auto w-full max-w-sm">
      <div className="flex aspect-video items-center justify-center bg-brand/10">
        <BookOpen aria-hidden className="size-12 text-brand/50" />
      </div>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-base font-semibold">{t("subjects.physics")}</span>
            <span className="truncate text-sm text-text-muted">{t("grade")}</span>
          </span>
          <Badge variant="warning" dot>
            {t("students.mock.seats")}
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand text-brand-foreground">
            <UserRound aria-hidden className="size-3.5" />
          </span>
          <NameBar className="w-28" />
        </div>
        <div className="flex items-center gap-2 text-sm text-text-secondary">
          <CalendarDays aria-hidden className="size-4 shrink-0 text-text-muted" />
          <span className="truncate tabular-nums">
            {t("students.mock.days")} · {formatTimeRange("16:00", "17:30", locale)}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-lg font-bold whitespace-nowrap tabular-nums">{formatMoney(15000, locale)}</span>
          <span className="text-sm text-text-muted">{t("students.mock.perSession")}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <FakeButton tone="solid">{t("students.mock.enrol")}</FakeButton>
          <FakeButton tone="outline">{t("students.mock.book")}</FakeButton>
        </div>
      </div>
    </MockFrame>
  );
}

/** Parents: a child's week, in the four status colours of docs/04 §2. */
export function ParentMock() {
  const t = useTranslations("Landing");
  const rows: {
    day: "sat" | "sun" | "mon" | "wed";
    subject: Subject;
    status: "present" | "late" | "absent" | "upcoming";
    variant: "success" | "warning" | "danger" | "info";
  }[] = [
    { day: "sat", subject: "physics", status: "present", variant: "success" },
    { day: "sun", subject: "math", status: "late", variant: "warning" },
    { day: "mon", subject: "chemistry", status: "absent", variant: "danger" },
    { day: "wed", subject: "biology", status: "upcoming", variant: "info" },
  ];

  return (
    <MockFrame label={t("parents.mock.label")}>
      <MockHeader title={t("parents.mock.title")}>
        <Badge>
          <KeyRound aria-hidden />
          {t("parents.mock.linked")}
        </Badge>
      </MockHeader>
      <div className="flex items-center gap-2 px-4 pt-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
          <UserRound aria-hidden className="size-4" />
        </span>
        <NameBar className="w-24" />
      </div>
      <ul className="flex flex-col gap-2 p-4">
        {rows.map((row) => (
          <li key={row.day} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
            <span className="w-16 shrink-0 text-xs font-medium text-text-secondary">{t(`parents.mock.${row.day}`)}</span>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{t(`subjects.${row.subject}`)}</span>
            <Badge variant={row.variant} dot>
              {t(`status.${row.status}`)}
            </Badge>
          </li>
        ))}
      </ul>
    </MockFrame>
  );
}
