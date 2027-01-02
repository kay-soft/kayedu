"use client";

import { UserX } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { removeTeacherRequestBlockAction } from "@/app/[locale]/(center)/settings/actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { EmptyState } from "@/components/shared/empty-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { IDLE_ACTION_STATE } from "@/lib/validation/form";
import { useGuardedActionState, useActionFeedback } from "@/lib/ui/action-feedback";

export type TeacherRequestBlockItem = { id: string; name: string; email: string | null; since: string };

/**
 * Settings → General → "Blocked from sending requests" (Y9, D-Y09): the
 * teachers this branch declined for good ("Block requests from this teacher"
 * on Decline), each with **Remove** — asked first, then the teacher may ask
 * again while the branch is open to requests. On a phone each row stacks.
 */
export function TeacherRequestBlocks({ blocks }: { blocks: TeacherRequestBlockItem[] }) {
  const t = useTranslations("Settings.general.requestBlocks");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {blocks.length === 0 ? (
          <EmptyState compact icon={<UserX />} title={t("empty")} />
        ) : (
          <ul className="flex flex-col gap-2">
            {blocks.map((block) => (
              <BlockRow key={block.id} block={block} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function BlockRow({ block }: { block: TeacherRequestBlockItem }) {
  const t = useTranslations("Settings.general.requestBlocks");
  const locale = useLocale();
  const tToast = useTranslations("Toasts");
  const tErrors = useTranslations("Settings.errors");
  const [state, action] = useGuardedActionState(removeTeacherRequestBlockAction, IDLE_ACTION_STATE);
  useActionFeedback(state, {
    success: () => tToast("teacherAllowedAgain"),
    error: (key) => (tErrors.has(key) ? tErrors(key) : tErrors("notFound")),
  });

  return (
    <li className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-text-primary">{block.name}</p>
        <p className="flex flex-wrap gap-x-3 text-xs text-text-muted">
          {block.email ? <span dir="ltr">{block.email}</span> : null}
          <span>{t("since", { date: block.since })}</span>
        </p>
      </div>
      <ConfirmAction
        label={t("remove")}
        variant="outline"
        triggerClassName="w-full sm:w-auto"
        title={t("removeTitle", { name: block.name })}
        description={t("removeBody")}
        confirmLabel={t("remove")}
        tone="default"
        action={action}
        fields={{ locale, id: block.id }}
      />
    </li>
  );
}
