"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import { Building2, Copy, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_ADMIN_ACTION_STATE } from "@/app/[locale]/(admin)/admin/centers/action-state";
import { createCenterAction } from "@/app/[locale]/(admin)/admin/centers/actions";
import { CopyLinkField } from "@/components/shared/copy-link-field";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FieldError, FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

import { BRANCH_COPY_KEYS, MAX_BRANCH_LIMIT, type BranchCopyKey } from "@/lib/branch-setup";
import { formatNumber } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useDraftState } from "@/lib/client/form-draft";

const DEFAULT_THEME = "#2563EB";

/** An existing organization the admin may add a branch to (F1). */
export type OrganizationOption = {
  id: string;
  /** In the page's language (`orgName`). */
  label: string;
  usedBranches: number;
  maxBranches: number;
  /** Its non-deleted branches — what "Copy setup from" offers (U5). */
  branches: { id: string; name: string }[];
};

type Mode = "new" | "existing";

/**
 * "Copy setup from <branch>" (U5 — moved here from the Owner's retired
 * Settings → Branches, same ticks, same never-copied list): the source is one
 * of the picked organization's branches (default: its first), or "Don't copy".
 * Everything is ticked by default; the server re-checks the source.
 */
function CopySetupSection({
  organization,
  error,
}: {
  organization: OrganizationOption | null;
  error?: string;
}) {
  const t = useTranslations("AdminCenters.create.copySetup");
  const tErrors = useTranslations("AdminCenters.errors");
  const branches = organization?.branches ?? [];
  const [source, setSource] = useState<string>(branches[0]?.id ?? "");
  const [copy, setCopy] = useState<Set<BranchCopyKey>>(() => new Set(BRANCH_COPY_KEYS));

  function toggle(key: BranchCopyKey, on: boolean) {
    setCopy((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  return (
    <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <legend className="flex items-center gap-2 px-1 text-sm font-semibold text-text-primary">
        <Copy className="size-4 text-text-muted" aria-hidden />
        {t("title")}
      </legend>
      <p className="text-xs text-text-muted">{t("description")}</p>
      {[...copy].map((key) => (source ? <input key={key} type="hidden" name={`copy_${key}`} value="on" /> : null))}

      <div className="flex flex-col gap-1.5 sm:max-w-md">
        <Label htmlFor="create-copy-from">{t("from")}</Label>
        <Select
          id="create-copy-from"
          name="copyFromCenterId"
          value={source}
          onValueChange={setSource}
          disabled={!organization}
          options={[
            { value: "", label: t("none") },
            ...branches.map((branch) => ({ value: branch.id, label: branch.name })),
          ]}
          aria-invalid={error ? true : undefined}
        />
        {error ? <FieldError>{tErrors(error)}</FieldError> : null}
      </div>

      {source ? (
        <ul className="grid gap-1 sm:grid-cols-2">
          {BRANCH_COPY_KEYS.map((key) => (
            <li key={key}>
              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-surface-hover">
                <Checkbox
                  className="mt-0.5"
                  checked={copy.has(key)}
                  onCheckedChange={(next) => toggle(key, Boolean(next))}
                />
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium text-text-primary">{t(`keys.${key}.label`)}</span>
                  <span className="text-xs text-text-muted">{t(`keys.${key}.hint`)}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="rounded-lg bg-surface-subtle p-3 text-xs text-text-secondary">{t("neverCopied")}</p>
    </fieldset>
  );
}

function InviteLink({ token }: { token: string }) {
  const t = useTranslations("AdminCenters");
  const locale = useLocale();
  const path = `/${locale}${ROUTES.invite(token)}`;
  // Only ever rendered after the action resolves, i.e. on the client.
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const href = `${origin}${path}`;
  return (
    <div className="flex flex-col gap-2">
      <CopyLinkField
        id="owner-invite-link"
        href={href}
        label={t("create.inviteLinkLabel")}
        hint={t("create.inviteLinkHint")}
        copyLabel={t("create.copy")}
        copiedLabel={t("create.copied")}
        failedLabel={t("create.copyFailed")}
      />
    </div>
  );
}

/** What a finished "Create center" leaves to do: the Owner's link, shown once. */
type Created = { token: string; logoError: string | null };

/**
 * **Create center** and **Create branch** (AA2, T56): two header buttons, each
 * opening the create form in a dialog (a full-screen sheet on a phone). Saving
 * closes the dialog, toasts, and the list behind it refreshes.
 *
 * A new center also answers with its founding Owner's **invitation link**,
 * which nothing else on the console shows again — so a second, small dialog
 * opens with it, rather than losing it with the form.
 */
export function CreateCenterButtons({ organizations }: { organizations: OrganizationOption[] }) {
  const t = useTranslations("AdminCenters");
  const tErrors = useTranslations("AdminCenters.errors");
  const tShared = useTranslations("Shared");
  const [created, setCreated] = useState<Created | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);

  const launcher = (mode: Mode) => (
    <DialogLauncher
      draft={mode === "new" ? "new-center" : "new-branch"}
      button={(openDialog) => (
        <Button
          type="button"
          variant={mode === "new" ? "default" : "outline"}
          className="h-11 px-4"
          // With no center yet, a branch has nothing to join.
          disabled={mode === "existing" && organizations.length === 0}
          onClick={openDialog}
        >
          {mode === "new" ? <Building2 className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          {mode === "new" ? t("create.centerButton") : t("create.branchButton")}
        </Button>
      )}
      render={(dialog) => (
        <CreateCenterDialog
          {...dialog}
          mode={mode}
          organizations={organizations}
          onCreated={(result) => {
            setCreated(result);
            setInviteOpen(true);
          }}
        />
      )}
    />
  );

  return (
    <>
      {launcher("new")}
      {launcher("existing")}
      <DialogShell
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        size="narrow"
        title={t("create.inviteTitle")}
        description={t("create.created")}
        cancelLabel={tShared("close")}
      >
        {created ? (
          <div className="flex flex-col gap-4">
            {created.logoError ? (
              <FormMessage tone="warning">{t("create.logoNotSaved", { reason: tErrors(created.logoError) })}</FormMessage>
            ) : null}
            <InviteLink token={created.token} />
          </div>
        ) : null}
      </DialogShell>
    </>
  );
}

/**
 * Provisions a branch (F1, OD-12 (a)) in one of two ways through
 * `createCenterAction`, one per button: **Create center** (`new`) — the branch
 * founds its own organization (a name of its own, or the branch's; a branch
 * limit) and its founding Owner is invited, the link shared manually exactly
 * like `/settings/staff`'s (email delivery stays out of Phase 1, docs/02 §3);
 * or **Create branch** (`existing`) — a searchable pick of the organization,
 * refused at its limit until it is raised, inviting nobody because that
 * organization's Owner already resolves every branch under it.
 *
 * The form submits through `startTransition` so a refused submit keeps what
 * was typed (a `<form action>` is reset by React 19).
 */
function CreateCenterDialog({
  open,
  onOpenChange,
  mode,
  organizations,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: Mode;
  organizations: OrganizationOption[];
  onCreated: (result: Created) => void;
}) {
  const t = useTranslations("AdminCenters");
  const tErrors = useTranslations("AdminCenters.errors");
  const locale = useLocale();
  const tCommon = useTranslations("Settings.common");
  const [organizationId, setOrganizationId] = useDraftState("organizationId", "");
  const pickedOrganization = organizations.find((organization) => organization.id === organizationId) ?? null;
  const [state, formAction, pending] = useGuardedActionState(
    createCenterAction,
    IDLE_ADMIN_ACTION_STATE,
  );
  const done = state.status === "created" || state.status === "branchAdded";
  // The branch exists even when its logo could not be stored; that is said where it is seen after the close.
  const logoError = done ? (state.fieldErrors?.logo ?? null) : null;

  useActionFeedback(state, {
    success: (status) => {
      if (status === "created") return t("create.centerCreated");
      if (status !== "branchAdded") return null;
      return logoError ? t("create.logoNotSaved", { reason: tErrors(logoError) }) : t("create.branchAdded");
    },
  });

  useEffect(() => {
    if (!done) return;
    onOpenChange(false);
    if (state.invitationToken) onCreated({ token: state.invitationToken, logoError });
    // Once per answer: the callbacks are new on every render of the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  }

  const organizationOptions = organizations.map((organization) => {
    const full = organization.usedBranches >= organization.maxBranches;
    const usage = t("create.organizationUsage", {
      used: formatNumber(organization.usedBranches, locale),
      max: formatNumber(organization.maxBranches, locale),
    });
    return {
      value: organization.id,
      label: organization.label,
      description: full ? t("create.organizationFull", { usage }) : usage,
    };
  });

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={mode === "new" ? t("create.centerTitle") : t("create.title")}
      description={mode === "new" ? t("create.modeNewHint") : t("create.modeExistingHint")}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={mode === "new" ? t("create.submitCenter") : t("create.submit")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="organizationMode" value={mode} />

      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}

        {mode === "new" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="create-organization-name-en">{t("create.fields.organizationNameEn")}</Label>
              <Input id="create-organization-name-en" name="organizationNameEn" dir="ltr" lang="en" maxLength={120} />
              {state.fieldErrors?.organizationNameEn ? (
                <FieldError>{tErrors(state.fieldErrors.organizationNameEn)}</FieldError>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="create-organization-name">{t("create.fields.organizationName")}</Label>
              <Input
                id="create-organization-name"
                name="organizationName"
                dir="rtl"
                lang="ar"
                maxLength={120}
                aria-describedby="create-organization-name-hint"
                aria-invalid={state.fieldErrors?.organizationName ? true : undefined}
              />
              <p id="create-organization-name-hint" className="text-xs text-text-muted">
                {t("create.fields.organizationNameHint")}
              </p>
              {state.fieldErrors?.organizationName ? (
                <FieldError>{tErrors(state.fieldErrors.organizationName)}</FieldError>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="create-organization-limit">{t("create.fields.maxBranches")}</Label>
              <Input
                id="create-organization-limit"
                name="maxBranches"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_BRANCH_LIMIT}
                defaultValue={1}
                dir="ltr"
                aria-describedby="create-organization-limit-hint"
                aria-invalid={state.fieldErrors?.maxBranches ? true : undefined}
              />
              <p id="create-organization-limit-hint" className="text-xs text-text-muted">
                {t("create.fields.maxBranchesHint")}
              </p>
              {state.fieldErrors?.maxBranches ? (
                <FieldError>{tErrors(state.fieldErrors.maxBranches)}</FieldError>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 sm:max-w-md">
            <Label htmlFor="create-organization-existing">{t("create.fields.organization")}</Label>
            <Combobox
              id="create-organization-existing"
              name="organizationId"
              value={organizationId}
              onValueChange={setOrganizationId}
              options={organizationOptions}
              placeholder={t("create.organizationPicker.placeholder")}
              emptyLabel={t("create.organizationPicker.empty")}
              clearLabel={t("create.organizationPicker.clear")}
              openLabel={t("create.organizationPicker.open")}
              required
              aria-invalid={state.fieldErrors?.organizationId ? true : undefined}
            />
            <p className="text-xs text-text-muted">{t("create.fields.organizationHint")}</p>
            {state.fieldErrors?.organizationId ? (
              <FieldError>{tErrors(state.fieldErrors.organizationId)}</FieldError>
            ) : null}
          </div>
        )}

        {mode === "existing" ? (
          // Remounted per organization, so the source defaults to that organization's first branch.
          <CopySetupSection
            key={organizationId || "none"}
            organization={pickedOrganization}
            error={state.fieldErrors?.copyFromCenterId}
          />
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="create-center-name-en">{t("create.fields.nameEn")}</Label>
            <Input id="create-center-name-en" name="nameEn" dir="ltr" lang="en" maxLength={120} aria-describedby="create-center-name-en-hint" />
            <p id="create-center-name-en-hint" className="text-xs text-text-muted">{t("create.fields.nameEnHint")}</p>
            {state.fieldErrors?.nameEn ? (
              <FieldError>{tErrors(state.fieldErrors.nameEn)}</FieldError>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="create-center-name">{t("create.fields.name")}</Label>
            <Input
              id="create-center-name"
              name="name"
              dir="rtl"
              lang="ar"
              maxLength={120}
              required
              aria-invalid={state.fieldErrors?.name ? true : undefined}
            />
            {state.fieldErrors?.name ? (
              <FieldError>{tErrors(state.fieldErrors.name)}</FieldError>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="create-center-slug">{t("create.fields.slug")}</Label>
            <Input
              id="create-center-slug"
              name="slug"
              dir="ltr"
              required
              aria-invalid={state.fieldErrors?.slug ? true : undefined}
            />
            <p className="text-xs text-text-muted">{t("create.fields.slugHint")}</p>
            {state.fieldErrors?.slug ? (
              <FieldError>{tErrors(state.fieldErrors.slug)}</FieldError>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="create-center-theme">{t("create.fields.themeColor")}</Label>
            <input
              id="create-center-theme"
              name="themeColor"
              type="color"
              defaultValue={DEFAULT_THEME}
              className="h-11 w-full cursor-pointer rounded-lg border border-border bg-background p-1"
            />
            {state.fieldErrors?.themeColor ? (
              <FieldError>{tErrors(state.fieldErrors.themeColor)}</FieldError>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="create-center-logo">{t("create.fields.logo")}</Label>
            <Input
              id="create-center-logo"
              name="logo"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="h-11"
            />
            <p className="text-xs text-text-muted">{t("create.fields.logoHint")}</p>
            {state.fieldErrors?.logo ? (
              <FieldError>{tErrors(state.fieldErrors.logo)}</FieldError>
            ) : null}
          </div>

          {mode === "new" ? (
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="create-center-owner-email">
                {t("create.fields.ownerEmail")}
              </Label>
              <Input
                id="create-center-owner-email"
                name="ownerEmail"
                type="email"
                spellCheck={false}
                autoCapitalize="none"
                inputMode="email"
                dir="ltr"
                required
                aria-invalid={state.fieldErrors?.ownerEmail ? true : undefined}
              />
              <p className="text-xs text-text-muted">{t("create.fields.ownerEmailHint")}</p>
              {state.fieldErrors?.ownerEmail ? (
                <FieldError>{tErrors(state.fieldErrors.ownerEmail)}</FieldError>
              ) : null}
            </div>
          ) : null}
        </div>

      </div>
    </DialogShell>
  );
}
