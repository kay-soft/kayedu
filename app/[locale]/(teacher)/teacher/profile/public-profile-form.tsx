"use client";

import { startTransition, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";

import { saveTeacherPublicProfileAction } from "@/app/[locale]/(teacher)/teacher/profile/actions";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PersonAvatar } from "@/components/shared/person-avatar";
import { SubmitButton } from "@/components/shared/submit-button";
import { Checkbox } from "@/components/ui/checkbox";
import { Radio } from "@/components/ui/radio";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { IDLE_ACTION_STATE } from "@/lib/validation/form";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft, useDraftSaved, useDraftState } from "@/lib/client/form-draft";

export type PublicPhotoOption = { membershipId: string; centerName: string; photoUrl: string };

const MAX_BIO = 300;

/**
 * The teacher's public profile settings (Y16, D-Y16; docs/04 §11.47): shown or
 * hidden, a short bio (up to 300 characters, with a live count) and which
 * branch photo the profile shows — "Most recent" (the default) or one of
 * theirs, as radio cards with the photo. The profile itself is read-only for
 * everyone else; only the teacher writes it. The form keeps what was typed on
 * a refusal.
 */
function PublicProfileFormFields({
  name,
  visible,
  bio,
  photoMembershipId,
  photos,
  profileHref,
}: {
  /** The account's own name — what the profile shows. */
  name: string;
  visible: boolean;
  bio: string | null;
  photoMembershipId: string | null;
  photos: PublicPhotoOption[];
  profileHref: string;
}) {
  const t = useTranslations("TeacherProfile.public");
  const tErrors = useTranslations("TeacherProfile.public.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(saveTeacherPublicProfileAction, IDLE_ACTION_STATE);
  useDraftSaved(state.status ? state : null);
  const [text, setText] = useDraftState("bio", bio ?? "");
  const [photo, setPhoto] = useDraftState("photo", photoMembershipId && photos.some((row) => row.membershipId === photoMembershipId) ? photoMembershipId : "");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  }

  const error = (field: string) => (state.fieldErrors?.[field] ? tErrors(state.fieldErrors[field]) : undefined);
  const options = [{ membershipId: "", centerName: t("photoLatest"), photoUrl: null as string | null }, ...photos];

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4 @3xl:grid-cols-2 @3xl:items-start @3xl:gap-x-6">
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      {state.status === "saved" || state.error ? (
        <div className="col-span-full flex flex-col gap-2">
          {state.status === "saved" ? <FormMessage tone="success">{t("saved")}</FormMessage> : null}
          {state.error ? <FormMessage>{tErrors(state.error)}</FormMessage> : null}
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col gap-4">
        <label
          htmlFor="public-profile-visible"
          className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-surface-hover"
        >
          <Checkbox id="public-profile-visible" name="visible" defaultChecked={visible} className="mt-0.5" />
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-medium text-text-primary">{t("visible")}</span>
            <span className="text-xs text-text-muted">{t("visibleHint")}</span>
          </span>
        </label>

        <Field
          id="public-profile-bio"
          label={t("bio")}
          hint={t("bioCount", { count: text.length, max: MAX_BIO })}
          optional
          error={error("bio")}
        >
          <Textarea
            id="public-profile-bio"
            name="bio"
            dir="auto"
            rows={4}
            maxLength={MAX_BIO}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={t("bioPlaceholder")}
            aria-invalid={state.fieldErrors?.bio ? true : undefined}
          />
        </Field>
      </div>

      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-text-primary">{t("photo")}</legend>
        <p className="text-xs text-text-muted">{photos.length > 0 ? t("photoHint") : t("photoNone")}</p>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-2">
          {options.map((option) => {
            const id = `public-profile-photo-${option.membershipId || "latest"}`;
            const checked = photo === option.membershipId;
            return (
              <label
                key={id}
                htmlFor={id}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border p-2 transition-ui focus-within:ring-2 focus-within:ring-ring",
                  checked ? "border-brand bg-brand/10" : "border-border hover:bg-surface-hover",
                )}
              >
                <Radio
                  id={id}
                  name="photoMembershipId"
                  value={option.membershipId}
                  checked={checked}
                  onChange={() => setPhoto(option.membershipId)}
                  className="sr-only"
                />
                <PersonAvatar name={name} photoUrl={option.photoUrl} size="md" />
                <span className="min-w-0 break-words text-sm text-text-primary">{option.centerName}</span>
              </label>
            );
          })}
        </div>
        {error("photoMembershipId") ? <p className="text-xs text-danger-fg">{error("photoMembershipId")}</p> : null}
      </fieldset>

      <div className="col-span-full flex flex-col gap-2 sm:flex-row sm:items-center">
        <SubmitButton className="w-full sm:w-auto">{t("save")}</SubmitButton>
        <LinkButton href={profileHref} variant="ghost" className="w-full sm:w-auto">
          {t("view")}
        </LinkButton>
      </div>
    </form>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function PublicProfileForm(props: Parameters<typeof PublicProfileFormFields>[0]) {
  return (
    <FormDraft form="public-profile">
      <PublicProfileFormFields {...props} />
    </FormDraft>
  );
}
