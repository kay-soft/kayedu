"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { registerThroughLinkAction } from "@/app/[locale]/(auth)/join-link-actions";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { SubmitButton } from "@/components/shared/submit-button";
import { Radio } from "@/components/ui/radio";
import { Select } from "@/components/ui/select";
import { ROUTES } from "@/lib/routes";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";
import { IDLE_JOIN_LINK_STATE } from "@/lib/validation/workspace-join-links";

export type JoinLinkSessionOption = { id: string; label: string; booked: boolean };

/**
 * Register through a workspace's registration link (AA10, T33; docs/04
 * §11.63). A session link has one button; a class link asks first: **Enroll
 * in the class** (every session from now on) or **Just this one session**
 * (one of its next sessions, picked from a list). The server re-checks
 * everything on Register; nothing is written before it. No payment here — the
 * student pays at the session.
 */
export function JoinLinkForm({
  token,
  kind,
  alreadyEnrolled,
  alreadyBooked,
  sessions,
}: {
  token: string;
  kind: "session" | "class";
  alreadyEnrolled: boolean;
  alreadyBooked: boolean;
  sessions: JoinLinkSessionOption[];
}) {
  const t = useTranslations("JoinLink");
  const tErrors = useTranslations("JoinLink.errors");
  const locale = useLocale();
  const [state, action] = useGuardedActionState(registerThroughLinkAction, IDLE_JOIN_LINK_STATE);
  const [choice, setChoice] = useState<"enroll" | "oneSession">("enroll");
  const open = sessions.filter((session) => !session.booked);
  // The outcome is said in place (a success panel, or the message above the button) — no toast as well.

  if (state.status) {
    return (
      <div role="status" className="flex flex-col gap-3 rounded-xl border border-success/30 bg-success-bg p-4">
        <p className="flex items-start gap-2 text-sm font-medium text-success-fg">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t(`done.${state.status}`)}</span>
        </p>
        <LinkButton href={ROUTES.studentSchedule} className="w-full sm:w-fit">
          {t("openSchedule")}
        </LinkButton>
      </div>
    );
  }

  if (alreadyEnrolled) return <FormMessage tone="info">{t("alreadyEnrolled")}</FormMessage>;
  if (kind === "session" && alreadyBooked) return <FormMessage tone="info">{t("alreadyBooked")}</FormMessage>;

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="token" value={token} />
      {kind === "session" ? (
        <input type="hidden" name="choice" value="session" />
      ) : (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-medium text-text-primary">{t("choiceLegend")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(["enroll", "oneSession"] as const).map((option) => {
              const unavailable = option === "oneSession" && open.length === 0;
              return (
                <label
                  key={option}
                  className={cn(
                    "flex min-h-11 items-start gap-2 rounded-lg border bg-surface p-3 transition-ui focus-within:ring-2 focus-within:ring-ring",
                    choice === option ? "border-brand" : "border-border",
                    unavailable ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-surface-hover",
                  )}
                >
                  <Radio
                    name="choice"
                    value={option}
                    checked={choice === option}
                    onChange={() => setChoice(option)}
                    disabled={unavailable}
                    className="mt-0.5 size-4 shrink-0 accent-brand"
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-medium text-text-primary">{t(`choices.${option}`)}</span>
                    <span className="text-xs text-text-secondary">
                      {unavailable ? t("choices.noSessions") : t(`choices.${option}Hint`)}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {choice === "oneSession" && open.length > 0 ? (
            <Field id="join-session" label={t("sessionLabel")}>
              <Select id="join-session" name="sessionId" defaultValue={open[0].id}>
                {open.map((session) => (
                  <option key={session.id} value={session.id}>
                    {session.label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </fieldset>
      )}
      {state.error ? <FormMessage>{tErrors.has(state.error) ? tErrors(state.error) : tErrors("failed")}</FormMessage> : null}
      <SubmitButton className="h-11 w-full" pendingLabel={t("registering")}>
        {kind === "class" && choice === "enroll" ? t("enroll") : t("registerButton")}
      </SubmitButton>
    </form>
  );
}
