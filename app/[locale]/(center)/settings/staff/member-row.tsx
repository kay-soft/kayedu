"use client";

import { useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { Role } from "@prisma/client";

import {
  changeMemberRoleAction,
  removeMemberAction,
  setMemberActiveAction,
} from "@/app/[locale]/(center)/settings/staff/member-actions";
import {
  removeMemberSignatureAction,
  saveMemberSignatureAction,
} from "@/app/[locale]/(center)/settings/staff/signature-actions";
import {
  SETTINGS_ACTION_BUTTON,
  SETTINGS_QUIET_DANGER,
  SettingsListRow,
  type SettingsActionsSize,
} from "@/components/settings/settings-list";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Ltr } from "@/components/shared/ltr";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SignatureControls } from "@/components/shared/signature-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { IDLE_ACTION_STATE } from "@/lib/validation/form";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { newestAnswer } from "@/lib/ui/answers";

// Centre staff only (R9) — a teacher never appears on this screen.
const ROLE_OPTIONS: Role[] = ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT"];

export type MemberRowData = {
  membershipId: string;
  name: string;
  email: string | null;
  role: Role;
  active: boolean;
  /** The signed-in user's own membership — nobody edits their own access. */
  isSelf: boolean;
  /**
   * Assigning/changing a role is OWNER-only (M12, `membership.role.assign`) —
   * a MANAGER sees the role as a read-only badge, never an editable select.
   */
  canChangeRole: boolean;
  /** False for a manager looking at an owner: activate/deactivate is disabled. */
  canToggleActive: boolean;
  /**
   * Y2 (D-Y02): a deactivated member an Owner may take off this list — OWNER
   * only (`membership.role.assign`), an Owner row only with
   * `center.ownership.manage`, never one's own. The action re-checks all of it.
   */
  canRemove: boolean;
  /**
   * AA7 (T29): their signature at this branch. `canEdit`: one's own, or an
   * Owner's hand on anyone's; everyone else reads only whether there is one.
   */
  /** `from` (AA14, A3): the branch keeping the one that prints here, when it is not this one. */
  signature: { has: boolean; url: string | null; canEdit: boolean; from: string | null };
};

export function MemberRow({
  member,
  branchName,
  actionsSize = "narrow",
  signaturesEnabled,
}: {
  member: MemberRowData;
  /** For Remove's confirmation: it names the person and the branch. */
  branchName: string;
  actionsSize?: SettingsActionsSize;
  /** `MEDIA_UPLOADS_ENABLED`. */
  signaturesEnabled: boolean;
}) {
  const t = useTranslations("Staff");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("Settings.errors");
  const tRoles = useTranslations("Roles");
  const locale = useLocale();

  const [roleState, roleAction] = useGuardedActionState(
    changeMemberRoleAction,
    IDLE_ACTION_STATE,
  );
  const [activeState, activeFormAction] = useGuardedActionState(
    setMemberActiveAction,
    IDLE_ACTION_STATE,
  );
  // Y2: Remove answers from its own callback, not a hook — a removed row
  // leaves the list in the same re-render that delivers the result, so a hook
  // inside it would unmount before it could say anything. The toast layer is
  // global, so the answer outlives the row (docs/04 §14.2).
  const [removePending, startRemove] = useTransition();
  const removeFormAction = (formData: FormData) => {
    startRemove(async () => {
      const result = await removeMemberAction(IDLE_ACTION_STATE, formData);
      if (result.error) notify("error", tErrors(result.error));
      else notify("success", tToast("memberRemoved"));
    });
  };
  const tToast = useTranslations("Toasts");
  useActionFeedback(roleState, { success: tToast("memberRoleChanged") });
  useActionFeedback(activeState, {
    success: () => tToast(member.active ? "memberActivated" : "memberDeactivated"),
  });

  const roleLocked = member.isSelf || !member.canChangeRole;
  const activeLocked = member.isSelf || !member.canToggleActive;
  const answer = newestAnswer(roleState, activeState);
  const error = answer.error;

  const roleCell = roleLocked ? (
    <Badge variant="neutral" className="self-start">
      {tRoles(member.role)}
    </Badge>
  ) : (
    <form action={roleAction} className="flex items-center gap-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="membershipId" value={member.membershipId} />
      <Select
        name="role"
        defaultValue={member.role}
        aria-label={t("columns.role")}
        className="min-w-0 flex-1"
      >
        {ROLE_OPTIONS.map((role) => (
          <option key={role} value={role}>
            {tRoles(role)}
          </option>
        ))}
      </Select>
      <Button type="submit" variant="outline" className="h-11 px-3">
        {tCommon("save")}
      </Button>
    </form>
  );

  return (
    <SettingsListRow
      actionsSize={actionsSize}
      cells={[
        {
          key: "name",
          label: t("columns.name"),
          content: (
            <>
              <span className="break-words text-sm font-medium text-text-primary" dir="auto">
                {member.name}
              </span>
              {/* The email under the name — two narrow columns had truncated both. */}
              <span className="sr-only">{t("columns.email")}</span>
              <span
                className="wrap-anywhere text-xs text-text-secondary"
              >
                {/* A long address breaks before its @, not mid-word (UI1). */}
                <Ltr>
                  {member.email ? (
                    <>
                      {member.email.split("@")[0]}
                      <wbr />@{member.email.split("@")[1]}
                    </>
                  ) : (
                    "—"
                  )}
                </Ltr>
              </span>
            </>
          ),
        },
        {
          // A fixed width: three equal columns plus Save had squeezed the role
          // to "M…" (docs/04 §14.8).
          key: "role",
          label: t("columns.role"),
          className: "tbl:w-56 tbl:shrink-0",
          content: roleCell,
        },
      ]}
      status={
        <Badge variant={member.active ? "success" : "neutral"}>
          {member.active ? tCommon("active") : tCommon("inactive")}
        </Badge>
      }
      actions={
        activeLocked ? (
          <span className="col-span-2 text-xs text-text-muted md:col-auto">
            {member.isSelf ? t("selfRow") : t("ownerRow")}
          </span>
        ) : member.active ? (
          <ConfirmAction
            label={tCommon("deactivate")}
            variant="outline"
            triggerClassName={SETTINGS_ACTION_BUTTON}
            title={t("deactivateConfirm.title", { name: member.name })}
            description={t("deactivateConfirm.body")}
            action={activeFormAction}
            fields={{ locale, membershipId: member.membershipId }}
          />
        ) : (
          <>
            <form action={activeFormAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="membershipId" value={member.membershipId} />
              <input type="hidden" name="active" value="true" />
              <Button type="submit" variant="outline" className={SETTINGS_ACTION_BUTTON}>
                {tCommon("activate")}
              </Button>
            </form>
            {/* Y2 (D-Y02): only a deactivated member, only an Owner. */}
            {member.canRemove ? (
              <ConfirmAction
                label={t("remove")}
                variant="ghost"
                triggerClassName={cn(SETTINGS_ACTION_BUTTON, SETTINGS_QUIET_DANGER)}
                title={t("removeConfirm.title", { name: member.name, branch: branchName })}
                description={t("removeConfirm.body", { name: member.name, branch: branchName })}
                action={removeFormAction}
                disabled={removePending}
                fields={{ locale, membershipId: member.membershipId }}
              />
            ) : null}
          </>
        )
      }
      // AA7: the signature sits on the row's own second line — a fifth column
      // does not fit beside the role's select at 1280px.
      notice={
        <div className="flex flex-col gap-2">
          {error ? <AnswerMessage answer={answer}>{tErrors(error)}</AnswerMessage> : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-xs text-text-secondary">
              {member.signature.has
                ? t("signature.onFile")
                : member.signature.from
                  ? t("signature.from", { branch: member.signature.from })
                  : t("signature.none")}
            </span>
            {member.signature.canEdit ? (
              <SignatureControls
                membershipId={member.membershipId}
                personName={member.isSelf ? null : member.name}
                hasSignature={member.signature.has}
                signatureUrl={member.signature.url}
                enabled={signaturesEnabled}
                saveAction={saveMemberSignatureAction}
                removeAction={removeMemberSignatureAction}
              />
            ) : null}
          </div>
        </div>
      }
    />
  );
}
