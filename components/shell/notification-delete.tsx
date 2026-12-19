"use client";

import { useState, useTransition } from "react";
import { MoreVertical, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  dismissNotificationAction,
  dismissReadNotificationsAction,
} from "@/app/[locale]/notifications/actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Popover, PopoverContent, PopoverTrigger, popoverItemClass } from "@/components/ui/popover";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { IDLE_NOTIFICATION_STATE, type NotificationActionState } from "@/lib/validation/notifications";

/**
 * Runs a delete and answers with a toast. The control that asked is gone from
 * the list by the time the answer arrives (its row, or the header button when
 * nothing read is left), so the toast is raised from the call itself, never
 * from an effect of a component that has unmounted.
 */
function useNoticeDelete(
  action: (state: NotificationActionState, formData: FormData) => Promise<NotificationActionState>,
  success: string,
) {
  const t = useTranslations("Notifications");
  const [pending, start] = useTransition();
  const run = (formData: FormData) =>
    start(async () => {
      let deleted = false;
      try {
        deleted = Boolean((await action(IDLE_NOTIFICATION_STATE, formData))?.status);
      } catch {
        deleted = false; // a dropped request is reported like a refusal, below
      }
      if (deleted) notify("success", success);
      else notify("error", t("deleteFailed"));
    });
  return [run, pending] as const;
}

/**
 * Deleting notices from the inbox (AA1, D-AA1; docs/04 §11.31). The row's menu
 * deletes that one at once; "Delete all read" asks first, since it clears a
 * list. Both post to the person's own notices only; the row leaves the list
 * and never comes back, a computed-on-read one included.
 */
export function NotificationRowMenu({ id, locale }: { id: string; locale: string }) {
  const t = useTranslations("Notifications");
  const [open, setOpen] = useState(false);
  const [remove, pending] = useNoticeDelete(dismissNotificationAction, t("deleted"));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t("rowActions")}
        data-notification-menu
        className="mt-1 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-text-secondary transition-ui focus-ring hover:bg-surface-hover hover:text-text-primary aria-expanded:bg-surface-hover"
      >
        <MoreVertical className="size-4" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="min-w-44">
        <form action={remove} onSubmit={() => setOpen(false)}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="id" value={id} />
          <button type="submit" disabled={pending} className={cn(popoverItemClass, "text-danger-fg disabled:opacity-60")}>
            <Trash2 className="size-4 shrink-0" aria-hidden />
            {t("delete")}
          </button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** "Delete all read" beside "Mark all as read" — shown only while something is read. */
export function DeleteReadNotifications({ locale }: { locale: string }) {
  const t = useTranslations("Notifications");
  const [remove, pending] = useNoticeDelete(dismissReadNotificationsAction, t("deletedRead"));

  return (
    <ConfirmAction
      label={t("deleteRead")}
      variant="outline"
      triggerClassName="h-11 w-full px-4 sm:w-auto md:dense:h-10"
      title={t("deleteReadConfirm.title")}
      description={t("deleteReadConfirm.body")}
      action={remove}
      disabled={pending}
      fields={{ locale }}
    />
  );
}
