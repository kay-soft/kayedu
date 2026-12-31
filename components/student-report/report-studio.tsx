"use client";

import { useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { PictureButton } from "@/components/shared/picture-button";
import { Field } from "@/components/shared/field";
import { ResultsRegion } from "@/components/shared/results-region";
import { ContactButton } from "@/components/student-contact/contact-button";
import { drawReport } from "@/components/student-report/report-picture";
import { ReportSheet } from "@/components/student-report/report-sheet";
import { Textarea } from "@/components/ui/textarea";
import { formatNumber } from "@/lib/format";
import type { ReportView } from "@/lib/parent-report";
import { REPORT_COMMENT_MAX } from "@/lib/validation/parent-report";

/**
 * One student's report with what can be done with it (ADD4, D-ADD4-5, -7): an
 * optional comment, Share as picture, and — for whoever may contact the family —
 * Send on WhatsApp. Print is the toolbar's. **The comment lives here and nowhere
 * else**: it is drawn on the paper and in the picture, has no name and no form,
 * and is gone with the page. Changing the days or the language keeps it.
 */
export function ReportStudio({
  view,
  fileName,
  comments,
  contact,
}: {
  view: ReportView;
  fileName: string;
  /** False on the parent's own page. */
  comments: boolean;
  /** Null on the parent's own page: there is nobody to send it to. */
  contact: { studentProfileId: string; name: string; from: string; to: string } | null;
}) {
  const t = useTranslations("StudentReport");
  const [comment, setComment] = useState("");
  const locale = useLocale();
  const left = REPORT_COMMENT_MAX - comment.length;
  const shown = comment.trim();

  return (
    <>
      <div className="flex flex-col gap-4 print:hidden">
        {comments ? (
          <Field id="report-comment" label={t("comment")} optional hint={t("commentHint", { left, leftText: formatNumber(left, locale) })}>
            <Textarea
              id="report-comment"
              rows={3}
              dir="auto"
              maxLength={REPORT_COMMENT_MAX}
              value={comment}
              onChange={(event) => setComment(event.currentTarget.value)}
            />
          </Field>
        ) : null}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <PictureButton draw={(kit) => drawReport(view, shown, kit)} fileName={fileName} label={t("picture")} saved={t("pictureSaved")} failed={t("pictureFailed")} />
          {contact ? (
            <ContactButton
              studentProfileId={contact.studentProfileId}
              name={contact.name}
              place={{ kind: "report", from: contact.from, to: contact.to }}
              label={t("whatsApp")}
              className="w-full md:dense:h-11 sm:w-auto"
            />
          ) : null}
        </div>
        {contact ? <Hint>{t("whatsAppHint")}</Hint> : null}
      </div>
      <ResultsRegion>
        <ReportSheet view={view} comment={shown} />
      </ResultsRegion>
    </>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-xs text-text-secondary">
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      {children}
    </p>
  );
}
