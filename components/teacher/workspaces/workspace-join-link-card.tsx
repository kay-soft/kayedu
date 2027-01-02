"use client";

import { startTransition, useId, useState } from "react";
import { Check, Copy, Link2, MessageCircle, Share2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  createWorkspaceJoinLinkAction,
  revokeWorkspaceJoinLinkAction,
} from "@/app/[locale]/(teacher)/teacher/workspaces/join-link-actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { AnchorButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { notify } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import { joinLinkUrl, whatsAppShareUrl } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_WORKSPACE_JOIN_LINK_STATE, JOIN_LINK_DURATIONS, type WorkspaceJoinLinkActionState } from "@/lib/validation/workspace-join-links";

export type JoinLinkView = { id: string; createdAt: string; expiresAt: string };

type LinkAction = (state: WorkspaceJoinLinkActionState, formData: FormData) => Promise<WorkspaceJoinLinkActionState>;

/** "Share registration link" on a workspace class or session: `JoinLinkCard` with the workspace's own actions. */
export function WorkspaceJoinLinkCard({
  workspaceId,
  target,
  ...rest
}: {
  workspaceId: string;
  target: { classId: string } | { sessionId: string };
  links: JoinLinkView[];
  canShare: boolean;
  timeZone: string;
}) {
  return (
    <JoinLinkCard
      kind={"classId" in target ? "class" : "session"}
      place={{ workspaceId, ...target }}
      create={createWorkspaceJoinLinkAction}
      revoke={revokeWorkspaceJoinLinkAction}
      {...rest}
    />
  );
}

/**
 * "Share registration link" on a workspace class or session (AA10, T33,
 * D-AA10-5; docs/04 §11.63). **Share** makes a new link (it works for 1 day or
 * 7 days, BUG8 — never past the session's start or the class's end) and shows it **once**: Copy link, Share (the phone's own
 * share sheet, when it has one) and WhatsApp. Below, the links that still
 * work, each with **Revoke** (no premium needed — it only withdraws). The
 * server decides owner, premium, archive and "still open"; the token is
 * stored hashed and never comes back.
 *
 * ADD6: the same card for a teacher's class at a branch (`branchClass`), with
 * that link's own actions. `place` is what both post beside the link.
 */
export function JoinLinkCard({
  kind,
  place,
  create,
  revoke,
  links,
  canShare,
  timeZone,
}: {
  kind: "class" | "session" | "branchClass";
  place: Record<string, string>;
  create: LinkAction;
  revoke: LinkAction;
  links: JoinLinkView[];
  canShare: boolean;
  timeZone: string;
}) {
  const t = useTranslations("WorkspaceJoinLinks");
  const tErrors = useTranslations("WorkspaceJoinLinks.errors");
  const locale = useLocale() === "en" ? "en" : "ar";
  const [state, formAction, pending] = useGuardedActionState(create, IDLE_WORKSPACE_JOIN_LINK_STATE);
  const [copied, setCopied] = useState(false);
  const [origin] = useState(() => (typeof window === "undefined" ? "" : window.location.origin));
  const durationId = useId();
  const link = state.token ? joinLinkUrl(origin, locale, state.token) : null;
  const message = (key: string) => (tErrors.has(key) ? tErrors(key) : tErrors("generic"));

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify("error", t("copyFailed"));
    }
  }

  async function share() {
    if (!link) return;
    try {
      await navigator.share({ url: link, text: t(`shareText.${kind}`) });
    } catch (error) {
      // Closing the share sheet rejects with AbortError: nothing failed. Anything
      // else (sharing refused here) says so; Copy link is right beside it.
      if (!(error instanceof DOMException && error.name === "AbortError")) notify("error", t("shareFailed"));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-secondary">{t(`howItWorks.${kind}`)}</p>
      {link && state.expiresAt ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1 rounded-xl bg-surface-subtle p-3">
            <span className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
              <Link2 className="size-4" aria-hidden />
              {t("newLink")}
            </span>
            <Ltr className="font-mono text-sm break-all text-text-primary select-all">{link}</Ltr>
            <span className="text-xs text-text-secondary">
              {t("worksUntil", { date: formatDateTime(new Date(state.expiresAt), locale, timeZone) })}
            </span>
          </div>
          <FormMessage tone="warning">{t("onceWarning")}</FormMessage>
          <div className="grid gap-2 sm:flex sm:flex-wrap">
            <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={copy}>
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              <span aria-live="polite">{copied ? t("copied") : t("copy")}</span>
            </Button>
            {typeof navigator !== "undefined" && "share" in navigator ? (
              <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={share}>
                <Share2 className="size-4" aria-hidden />
                {t("share")}
              </Button>
            ) : null}
            <AnchorButton
              href={whatsAppShareUrl(`${t(`shareText.${kind}`)} ${link}`)}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto"
            >
              <MessageCircle className="size-4" aria-hidden />
              {t("whatsApp")}
            </AnchorButton>
          </div>
        </div>
      ) : null}

      {canShare ? (
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            const formData = new FormData(event.currentTarget);
            startTransition(() => formAction(formData));
          }}
        >
          <input type="hidden" name="locale" value={locale} />
          {Object.entries(place).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <Field id={durationId} label={t("duration")} className="sm:w-56">
            <Select
              id={durationId}
              name="duration"
              defaultValue="7d"
              options={JOIN_LINK_DURATIONS.map((value) => ({ value, label: t(`durations.${value}`) }))}
            />
          </Field>
          <Button type="submit" disabled={pending} className="h-11 w-full px-4 sm:w-auto">
            <Link2 className="size-4" aria-hidden />
            {t("create")}
          </Button>
        </form>
      ) : (
        <p className="text-xs text-text-muted">{t(`closed.${kind}`)}</p>
      )}
      {state.error ? <AnswerMessage answer={state}>{message(state.error)}</AnswerMessage> : null}

      {links.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-text-primary">{t("activeTitle")}</h3>
          <ul className="flex flex-col divide-y divide-border">
            {links.map((row) => (
              <li key={row.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-text-secondary">
                  {t("activeLine", {
                    made: formatDateTime(new Date(row.createdAt), locale, timeZone),
                    until: formatDateTime(new Date(row.expiresAt), locale, timeZone),
                  })}
                </span>
                <RevokeJoinLinkButton place={place} revoke={revoke} linkId={row.id} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function RevokeJoinLinkButton({ place, revoke, linkId }: { place: Record<string, string>; revoke: LinkAction; linkId: string }) {
  const t = useTranslations("WorkspaceJoinLinks");
  const tErrors = useTranslations("WorkspaceJoinLinks.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(revoke, IDLE_WORKSPACE_JOIN_LINK_STATE);
  useActionFeedback(state, { success: t("revoked"), error: (key) => (tErrors.has(key) ? tErrors(key) : tErrors("generic")) });
  return (
    <ConfirmAction
      label={t("revoke")}
      icon={<X className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-11 w-full px-4 sm:w-fit"
      title={t("revokeTitle")}
      description={t("revokeDescription")}
      confirmLabel={t("revokeConfirm")}
      action={formAction}
      fields={{ locale, linkId, ...place }}
    />
  );
}
