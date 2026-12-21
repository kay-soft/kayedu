"use client";

import { useLocale, useTranslations } from "next-intl";

import { FormMessage } from "@/components/shared/form-message";
import { formatMoney } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { moneyRowHash } from "@/lib/ui/use-money-row-link";
import type { PaidStudent } from "@/lib/validation/sessions";

/**
 * Why a session cannot be moved yet (D-07), with who to see to first (AA6,
 * T17): each student who paid, and a **Void** and a **Refund** link to their
 * row. On the session's own page (no `sessionHref`) the link opens that row's
 * dialog; elsewhere it opens the session on it. The links only lead there —
 * the row and the server decide who may.
 */
export function PaidStudentsNotice({
  message,
  students,
  sessionHref,
  canVoid = true,
  canRefund = true,
  onFollow,
}: {
  /** The refusal, already translated. */
  message: string;
  students: PaidStudent[];
  /** The session's page, when this is shown anywhere else. */
  sessionHref?: string;
  canVoid?: boolean;
  canRefund?: boolean;
  /** Closes the dialog this sits in, before the row's own opens. */
  onFollow?: () => void;
}) {
  const t = useTranslations("Sessions.paidStudents");
  const locale = useLocale();

  const link = (student: PaidStudent, action: "void" | "refund") => {
    const props = {
      "aria-label": t(`${action}For`, { name: student.name }),
      onClick: onFollow,
      className:
        "inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-brand underline-offset-2 focus-ring hover:underline md:min-h-10",
      children: t(action),
    };
    const hash = moneyRowHash(action, student.studentProfileId);
    // A plain anchor on the same page: only the browser's own jump fires `hashchange`.
    return sessionHref ? <Link href={`${sessionHref}${hash}`} {...props} /> : <a href={hash} {...props} />;
  };

  return (
    <div className="flex flex-col gap-2">
      <FormMessage>{message}</FormMessage>
      {students.length > 0 ? (
        <ul
          aria-label={t("listLabel")}
          className="flex max-h-64 flex-col divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border"
        >
          {students.map((student) => (
            <li key={student.studentProfileId} className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-1">
              <span className="min-w-0 break-words text-sm text-text-primary">
                {student.name} · <span className="tabular-nums">{formatMoney(student.amount, locale)}</span>
              </span>
              <span className="flex items-center">
                {canVoid ? link(student, "void") : null}
                {canRefund ? link(student, "refund") : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
