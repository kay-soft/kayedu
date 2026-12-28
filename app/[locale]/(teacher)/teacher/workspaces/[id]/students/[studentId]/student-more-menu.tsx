"use client";

import { useState } from "react";
import { ChevronDown, KeyRound, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { ParentCodeDialog } from "@/app/[locale]/(center)/students/[id]/parent-access";
import { revokeWorkspaceShareCodeAction } from "@/app/[locale]/(teacher)/teacher/workspaces/share-code-actions";
import type { ParentCodeCopy } from "@/components/family/parent-code-content";
import { DialogShell } from "@/components/shared/dialog-shell";
import { useWorkspaceStudentMessage } from "@/components/teacher/workspaces/workspace-student-controls";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger, popoverItemClass } from "@/components/ui/popover";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_WORKSPACE_SHARE_CODE_STATE } from "@/lib/validation/workspace-share-codes";

type Verb = "parentCode" | "revokeCode";

/**
 * "More" on a workspace student's page (BUG8, note 37): what a teacher needs
 * now and then, out of the way of the rest. **Parent code** is for a parent
 * whom KayEdu told to ask for one (GO3B); **Revoke code** is there only while a
 * share code handed over before BUG8 still works. The windows stand beside the
 * menu, not in it, so closing the menu does not take them away.
 */
export function StudentMoreMenu({
  workspaceId,
  studentProfileId,
  slip,
  shareCodeUntil,
}: {
  workspaceId: string;
  studentProfileId: string;
  /** What a parent code is printed with; null while the workspace takes no writes. */
  slip: ParentCodeCopy | null;
  /** The share code that still works, by when it stops; null with none. */
  shareCodeUntil: string | null;
}) {
  const t = useTranslations("WorkspaceStudents.more");
  const tCode = useTranslations("WorkspaceStudents.shareCode");
  const tShared = useTranslations("Shared");
  const message = useWorkspaceStudentMessage();
  const locale = useLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const [asked, setAsked] = useState<Verb | null>(null);
  const [state, formAction] = useGuardedActionState(revokeWorkspaceShareCodeAction, IDLE_WORKSPACE_SHARE_CODE_STATE);
  useActionFeedback(state, { success: tCode("revoked"), error: (key) => message(key) ?? null });
  const ask = (verb: Verb) => {
    setMenuOpen(false);
    setAsked(verb);
  };
  const close = (open: boolean) => {
    if (!open) setAsked(null);
  };
  if (!slip && !shareCodeUntil) return null;

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger
          render={
            <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-fit">
              {t("button")}
              <ChevronDown className="size-4" aria-hidden />
            </Button>
          }
        />
        <PopoverContent align="end" className="min-w-52">
          {slip ? (
            <button type="button" className={popoverItemClass} onClick={() => ask("parentCode")}>
              <KeyRound className="size-4 shrink-0 text-text-muted" aria-hidden />
              {t("parentCode")}
            </button>
          ) : null}
          {shareCodeUntil ? (
            <button type="button" className={popoverItemClass} onClick={() => ask("revokeCode")}>
              <X className="size-4 shrink-0 text-text-muted" aria-hidden />
              {tCode("revoke")}
            </button>
          ) : null}
        </PopoverContent>
      </Popover>
      {slip ? (
        <ParentCodeDialog
          open={asked === "parentCode"}
          onOpenChange={close}
          workspaceId={workspaceId}
          studentProfileId={studentProfileId}
          replacing={false}
          slip={slip}
        />
      ) : null}
      {shareCodeUntil ? (
        <DialogShell
          open={asked === "revokeCode"}
          onOpenChange={close}
          size="narrow"
          title={tCode("revokeTitle")}
          description={tCode("revokeDescription", { date: shareCodeUntil })}
          cancelLabel={tShared("keep")}
          submitLabel={tCode("revokeConfirm")}
          submitVariant="destructive"
          formProps={{ action: formAction, onSubmit: () => setAsked(null) }}
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="workspaceId" value={workspaceId} />
          <input type="hidden" name="studentProfileId" value={studentProfileId} />
        </DialogShell>
      ) : null}
    </>
  );
}
