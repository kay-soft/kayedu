import { getTranslations } from "next-intl/server";

import type { ReceiptPayer, SessionReceiptView } from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { SessionReceiptShort } from "@/app/[locale]/(center)/sessions/[id]/session-receipt-short";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { PoweredByKayEdu } from "@/components/shared/kayedu-logo";
import { SignatureLine } from "@/components/shared/signature-line";
import { branchName } from "@/lib/branch-name";
import { formatDate, formatDateTime, formatTimeRange } from "@/lib/format";
import { centerLogoSrc } from "@/lib/storage-paths";

/**
 * The printed session receipt (AA7, T18 + T29; docs/04 §5 "Session receipt"):
 * one A4 page, two at most for a big class. The branch's logo and name, what
 * the session was, `SessionReceiptShort` — the very receipt the session page
 * opens on — then who paid the teacher, with their signature when they have
 * one here, and an empty line for the teacher's pen.
 *
 * One layout for both print routes: the branch's (`/sessions/[id]/print`) and
 * the teacher's own (`/teacher/sessions/[id]/print`). The long view is never
 * printed; it is the session page's Details tab.
 */
export async function SessionPrintSheet({
  center,
  className,
  session,
  teacherName,
  roomNames,
  receipt,
  payer,
  showProfit,
  locale,
  timeZone,
  teacherView = false,
}: {
  center: { id: string; name: string; nameEn: string | null; logoPath: string | null; themeColor: string };
  /** The session's own name: class · grade · system, or a one-time session's title. */
  className: string;
  session: { date: Date; startTime: string; endTime: string };
  teacherName: string;
  roomNames: string | null;
  receipt: SessionReceiptView;
  /** Null until the teacher has been paid: both the name and the line stay blank. */
  payer: ReceiptPayer | null;
  showProfit: boolean;
  locale: string;
  timeZone: string;
  teacherView?: boolean;
}) {
  const t = await getTranslations("SessionPrint");
  const branch = branchName(center, locale);
  const facts = [
    formatDate(session.date, locale),
    formatTimeRange(session.startTime, session.endTime, locale),
    t("teacherFact", { name: teacherName }),
    roomNames ? t("roomFact", { room: roomNames }) : null,
  ].filter(Boolean);

  return (
    <div
      data-session-print
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 sm:p-8 print:max-w-none print:gap-3 print:p-0"
    >
      <header className="flex flex-col gap-2 border-b border-border pb-3 print:pb-2">
        <div className="flex items-center gap-3">
          <BrandAvatar name={branch} logoUrl={centerLogoSrc(center)} themeColor={center.themeColor} size="lg" />
          <p className="min-w-0 flex-1 text-base font-semibold break-words text-text-primary">{branch}</p>
          <p className="shrink-0 text-xs text-text-secondary">{t("receiptTitle")}</p>
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-bold break-words text-text-primary">{className}</h2>
          <p className="text-sm break-words text-text-secondary">{facts.join(" · ")}</p>
        </div>
      </header>

      <SessionReceiptShort
        receipt={receipt}
        showProfit={showProfit}
        locale={locale}
        timeZone={timeZone}
        teacherView={teacherView}
      />

      <section data-print-signatures className="mt-2 grid grid-cols-2 gap-8 break-inside-avoid">
        <SignatureLine label={t("paidBy")} name={payer?.name} signatureUrl={payer?.signatureUrl} />
        {/* Always blank: the teacher signs by hand. */}
        <SignatureLine label={t("teacherSignature")} />
      </section>

      {/* Y23 (D-Y23): the small credit in the footer of every printed sheet
          that carries a receipt (the centre's and the teacher's). */}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2 text-xs text-text-secondary">
        <span>{t("printedAt", { time: formatDateTime(new Date(), locale, timeZone) })}</span>
        <PoweredByKayEdu />
      </footer>
    </div>
  );
}
