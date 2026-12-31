"use client";

import { useState, type FormEvent } from "react";
import { Download } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { PasswordField } from "@/components/shared/password-field";
import { SubmitButton } from "@/components/shared/submit-button";
import { Card, CardContent } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { downloadExcel } from "@/lib/client/download-file";

const LEFT_OUT = ["accounts", "exams", "pictures", "codes", "privateStudents", "others"] as const;
type Outcome = { tone: "error" | "success"; text: string };

/**
 * GO4 (OD-4): which period, the password, Download. The file is kept only when
 * all of it arrived — a copy that stopped half-way is never saved.
 */
export function DataExportForm({ todayIso }: { todayIso: string }) {
  const t = useTranslations("DataExport");
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const [wrongPassword, setWrongPassword] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const wrongOrder = Boolean(from && to && from > to);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = String(new FormData(form).get("password") ?? "");
    setWrongPassword(false);
    setOutcome(null);
    if (wrongOrder) return;
    if (!password) {
      setOutcome({ tone: "error", text: t("errors.passwordMissing") });
      return;
    }
    setPending(true);
    const error = await downloadExcel("/api/center-export", { password, locale, from, to }, "kayedu-data.xlsx");
    setPending(false);
    if (error === "wrongPassword") return setWrongPassword(true);
    if (error) return setOutcome({ tone: "error", text: t.has(`errors.${error}`) ? t(`errors.${error}`) : t("errors.failed") });
    form.reset();
    setOutcome({ tone: "success", text: t("done") });
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent>
          <form onSubmit={submit} noValidate className="flex max-w-xl flex-col gap-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="export-from" label={t("from")} optional>
                <DatePicker id="export-from" name="from" todayIso={todayIso} clearable onValueChange={setFrom} />
              </Field>
              <Field id="export-to" label={t("to")} optional error={wrongOrder ? t("errors.badRange") : undefined}>
                <DatePicker id="export-to" name="to" todayIso={todayIso} clearable onValueChange={setTo} aria-invalid={wrongOrder} />
              </Field>
            </div>
            <p className="text-sm text-text-secondary">{t("periodHint")}</p>
            <Field id="export-password" label={t("password")} hint={t("passwordHint")} error={wrongPassword ? t("errors.wrongPassword") : undefined}>
              <PasswordField id="export-password" name="password" autoComplete="current-password" required aria-invalid={wrongPassword} />
            </Field>
            {outcome ? <FormMessage tone={outcome.tone}>{outcome.text}</FormMessage> : null}
            <SubmitButton pending={pending} pendingLabel={t("preparing")} className="w-full sm:w-fit">
              <Download className="size-4" aria-hidden />
              {t("download")}
            </SubmitButton>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-3 text-sm text-text-secondary">
          <h3 className="font-medium text-text-primary">{t("aboutTitle")}</h3>
          <p>{t("inside")}</p>
          <p>{t("leftOut")}</p>
          <ul className="list-disc space-y-1 ps-5">
            {LEFT_OUT.map((key) => (
              <li key={key}>{t(`leftOutItems.${key}`)}</li>
            ))}
          </ul>
          <p>{t("careful")}</p>
        </CardContent>
      </Card>
    </div>
  );
}
