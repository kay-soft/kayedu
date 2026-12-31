import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { LinkButton } from "@/components/shared/link-button";
import { ResultsRegion } from "@/components/shared/results-region";
import { ReportFrame } from "@/components/student-report/report-frame";
import { ReportSheet } from "@/components/student-report/report-sheet";
import { ReportStudio } from "@/components/student-report/report-studio";
import { prisma } from "@/lib/db/client";
import { classReports, recordReport, reportPlace, studentReport } from "@/lib/db/parent-report";
import type { RecordPart } from "@/lib/db/record-part";
import { formatNumber } from "@/lib/format";
import { reportFileName, reportPeriod, reportView, REPORT_CLASS_MAX, type ReportLocale } from "@/lib/parent-report";
import { loadReportWords, reportSender } from "@/lib/parent-report-words";
import { dateKey, todayInTimezone } from "@/lib/scheduling";
import { classDisplayName } from "@/lib/session-label";
import { reportQuerySchema } from "@/lib/validation/parent-report";

/**
 * The two report pages, whoever opens them (ADD4). **The page has resolved the
 * reader, the place and the right before it renders one of these**; here the
 * days are cut to what they may read, the one reader is asked, and the one view
 * is drawn. So a branch, a private class's teacher and a parent see the same.
 */
type Reader = {
  centerId: string;
  /** Nothing older is read (rule 9): the branch's window, a teacher's own; null for a parent, as in their portal. */
  floor: Date | null;
  zone: string;
  search: Record<string, string | string[] | undefined>;
  path: string;
  backHref: string;
};

async function readerOf({ search, zone, floor }: Reader) {
  const query = reportQuerySchema.parse(search);
  const now = new Date();
  const today = todayInTimezone(zone, now);
  const lang: ReportLocale = query.lang ?? ((await getLocale()) === "ar" ? "ar" : "en");
  return { query, now, today, lang, period: reportPeriod(query, today, floor) };
}

export async function StudentReportPage({
  studentProfileId,
  forStaff,
  onlyTeachers = null,
  keep,
  backLabel,
  ...reader
}: Reader & {
  studentProfileId: string;
  /** Who opened it at the branch or in the private class: the comment, WhatsApp and the audit row. Null for a parent. */
  forStaff: { actorUserId: string } | null;
  /** ADD7: a parent who may see only these teachers' classes and sessions of the record. */
  onlyTeachers?: RecordPart;
  keep?: Record<string, string>;
  backLabel: string;
}) {
  const { centerId, zone, path, backHref } = reader;
  const [{ query, now, today, lang, period }, t] = await Promise.all([readerOf(reader), getTranslations("StudentReport")]);
  const frame = { path, keep, query, period, today, lang, title: t("title"), hint: t("hint"), backHref, backLabel };
  if (!period.readable) return <ReportFrame {...frame}>{null}</ReportFrame>;

  const [data, place, { words, credit }] = await Promise.all([
    studentReport(prisma, { centerId, from: period.from, to: period.to, zone, now, part: onlyTeachers }, studentProfileId),
    reportPlace(prisma, centerId),
    loadReportWords(lang),
  ]);
  if (!data || !place) notFound();
  if (forStaff) await recordReport(prisma, { centerId, actorUserId: forStaff.actorUserId, of: { kind: "student", studentProfileId }, from: period.from, to: period.to, now });
  const view = reportView(data, { period, sender: await reportSender(place, lang, { inline: true }), lang, words, credit });

  return (
    <ReportFrame {...frame}>
      <ReportStudio
        view={view}
        fileName={reportFileName(data.studentCode, period)}
        comments={forStaff !== null}
        contact={forStaff ? { studentProfileId, name: view.student, from: dateKey(period.from), to: dateKey(period.to) } : null}
      />
    </ReportFrame>
  );
}

export async function ClassReportsPage({ classGroupId, actorUserId, ...reader }: Reader & { classGroupId: string; actorUserId: string }) {
  const { centerId, zone, path, backHref } = reader;
  const [{ query, now, today, lang, period }, t, locale] = await Promise.all([readerOf(reader), getTranslations("StudentReport"), getLocale()]);
  const frame = { path, query, period, today, lang, backHref, backLabel: t("backToClass") };
  if (!period.readable) return <ReportFrame {...frame} title={t("classTitle")} hint={t("hint")}>{null}</ReportFrame>;

  const [found, place, { words, credit }] = await Promise.all([
    classReports(prisma, { centerId, from: period.from, to: period.to, zone, now }, classGroupId, lang, query.part),
    reportPlace(prisma, centerId),
    loadReportWords(lang),
  ]);
  if (!found || !place) notFound();
  const { reports, total, parts, label } = found;
  if (reports.length > 0) await recordReport(prisma, { centerId, actorUserId, of: { kind: "class", classGroupId, students: reports.length }, from: period.from, to: period.to, now });
  const sender = await reportSender(place, lang, { inline: false });
  const part = Math.min(query.part, parts);
  const dates: Record<string, string> = { range: query.range, lang };
  for (const key of ["date", "from", "to"] as const) if (query[key]) dates[key] = query[key];
  const n = (value: number) => formatNumber(value, locale);

  return (
    <ReportFrame
      {...frame}
      title={classDisplayName(locale, label, t("classTitle"))}
      hint={total === 0 ? t("nobody") : t("classHint", { count: reports.length, countText: n(reports.length) })}
    >
      {parts > 1 ? (
        <nav aria-label={t("parts")} className="flex flex-col gap-2 print:hidden">
          <p className="text-xs text-text-secondary">{t("partsHint", { max: n(REPORT_CLASS_MAX) })}</p>
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: parts }, (_, index) => (
              <LinkButton
                key={index}
                href={`${path}?${new URLSearchParams({ ...dates, part: String(index + 1) })}`}
                variant={index + 1 === part ? "default" : "outline"}
                aria-current={index + 1 === part ? "page" : undefined}
                prefetch={false}
              >
                {t("part", { from: n(index * REPORT_CLASS_MAX + 1), to: n(Math.min(total, (index + 1) * REPORT_CLASS_MAX)) })}
              </LinkButton>
            ))}
          </div>
        </nav>
      ) : null}
      <ResultsRegion className="flex flex-col gap-5 print:block">
        {reports.map((data) => (
          // Each student starts on a sheet of their own.
          <ReportSheet key={data.studentCode} view={reportView(data, { period, sender, lang, words, credit })} className="break-after-page last:break-after-auto" />
        ))}
      </ResultsRegion>
    </ReportFrame>
  );
}
