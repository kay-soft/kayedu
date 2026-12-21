"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { requestTermsAction } from "@/app/[locale]/(teacher)/teacher/request-terms-action";
import { Field } from "@/components/shared/field";
import { Input } from "@/components/ui/input";
import { useDraftState } from "@/lib/client/form-draft";
import type { RequestTerms } from "@/lib/db/request-terms";
import { formatMoney, formatPercent } from "@/lib/format";

type Answer = { key: string; terms: RequestTerms | null };

/**
 * The price a teacher asks for on a new class or a one-time session (AA4, T55:
 * required), with the branch's cut for the chosen education system under it and
 * the split as they type (T20). Every figure comes from the server
 * (`requestTermsAction`, which splits through the one money module); this only
 * formats it. The answer is shown only while it is about the branch, system and
 * price on screen.
 */
export function RequestPriceField({
  idPrefix,
  label,
  centerId,
  educationSystemId,
  systemName,
  teacherId,
  error,
}: {
  idPrefix: string;
  label: string;
  centerId: string;
  educationSystemId: string;
  systemName: string | null;
  /** Set on an assistant's page: the teacher the request is filed for. */
  teacherId?: string;
  error?: string;
}) {
  const t = useTranslations("TeacherRequests.terms");
  const locale = useLocale();
  const [price, setPrice] = useDraftState(`${idPrefix}.proposedPrice`, "");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const request = useRef(0);
  const ready = centerId !== "" && educationSystemId !== "";
  const key = ready ? JSON.stringify({ centerId, educationSystemId, price: price.trim(), teacherId }) : null;

  useEffect(() => {
    if (!key) return;
    const id = ++request.current;
    const timer = setTimeout(() => {
      requestTermsAction(JSON.parse(key) as Parameters<typeof requestTermsAction>[0])
        .then((terms) => {
          if (id === request.current) setAnswer({ key, terms });
        })
        .catch(() => {
          // Advisory only: no preview is never a block.
          if (id === request.current) setAnswer({ key, terms: null });
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [key]);

  const money = (piastres: number) => formatMoney(piastres, locale);
  // While the next answer is on its way the cut line stays (same branch and
  // system); the split belongs to one exact price.
  const same = answer !== null && key !== null;
  const asked = same ? (JSON.parse(answer.key) as { centerId: string; educationSystemId: string }) : null;
  const answered = asked?.centerId === centerId && asked.educationSystemId === educationSystemId;
  const terms = answered ? answer!.terms : null;
  const current = terms !== null && answer!.key === key;
  const cut = terms?.cut ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Field id={`${idPrefix}-proposedPrice`} label={label} error={error}>
        <Input
          id={`${idPrefix}-proposedPrice`}
          name="proposedPrice"
          type="number"
          dir="ltr"
          inputMode="decimal"
          min={0.01}
          step="0.01"
          required
          value={price}
          onChange={(event) => setPrice(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${idPrefix}-terms`}
        />
      </Field>
      <div id={`${idPrefix}-terms`} aria-live="polite" className="flex flex-col gap-1 rounded-lg bg-surface-subtle p-3 text-sm text-text-secondary">
        {!ready ? (
          <p>{t("chooseFirst")}</p>
        ) : !answered ? (
          <p>{t("loading")}</p>
        ) : terms === null ? (
          // No answer to show: true of every request, the branch sets the cut.
          <p className="text-text-primary">{t("cutUnset")}</p>
        ) : (
          <>
            <p className="text-text-primary">
              {cut
                ? t(cut.type === "FIXED" ? "cutFixed" : "cutPercent", {
                    system: systemName ?? "",
                    cut: cut.type === "FIXED" ? money(cut.value) : formatPercent(cut.value, locale),
                  })
                : t("cutUnset")}
            </p>
            {terms.usualPrice !== null ? <p>{t("usualPrice", { price: money(terms.usualPrice) })}</p> : null}
            {current && terms.split ? (
              <p className="font-medium tabular-nums text-text-primary">
                {t("split", {
                  price: money(terms.split.price),
                  branch: money(terms.split.branchTakes),
                  teacher: money(terms.split.teacherReceives),
                })}
              </p>
            ) : null}
            {current && terms.cutAbovePrice ? <p className="text-warning-fg">{t("belowCut")}</p> : null}
          </>
        )}
        <p className="text-xs text-text-muted">{t("note")}</p>
      </div>
    </div>
  );
}
