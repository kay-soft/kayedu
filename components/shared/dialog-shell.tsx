"use client";

import { useTranslations } from "next-intl";
import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";

import { AnswerMessage, AnswerSlot } from "@/components/shared/answer-message";
import { DraftNote } from "@/components/shared/draft-note";
import { LocaleToggle } from "@/components/shared/locale-toggle";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FormDraft, useDraftDialog, useDraftForm, useOpenAgainAfterSwitch } from "@/lib/client/form-draft";
import { cn } from "@/lib/utils";

/**
 * The one dialog shell (R6, docs/04-design-system.md §11.15): every form and
 * confirmation dialog in the product. Desktop: a card whose width **fits its
 * content** (Y4, docs/04 §15 — `narrow` 32rem up to four fields, `default`
 * 42rem, `wide` 56rem only for the class and session forms) and whose
 * **body scrolls on its own** between a **fixed header and footer** — the
 * title and the actions never scroll away. Below `md`: a full-screen sheet
 * (docs/04 §6), the same three bands, the footer's buttons stacked full-width
 * at 44px. The footer is the same everywhere: a Cancel (outline) and one
 * primary action, identical size and style — callers pass labels, not
 * markup, so a dialog cannot drift from the others.
 *
 * Wraps the existing `Dialog` primitives; no new library. Pass `formProps` to
 * make header-body-footer one `<form>` (so the footer's submit button submits
 * it); leave it off for a dialog that is only a confirmation.
 */
export function DialogShell({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  size = "default",
  formProps,
  cancelLabel,
  submitLabel,
  submitPending,
  submitDisabled,
  submitVariant = "default",
  footerExtra,
  hideFooter,
  keepOnBackdrop,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The button that opens it — rendered through `DialogTrigger`. */
  trigger?: ReactElement;
  title: string;
  description?: string;
  /** `narrow` ≈ 32rem (up to four fields, confirmations), `default` ≈ 42rem, `wide` ≈ 56rem (class and session forms only), `full` ≈ 72rem and the height of the screen (Find a free time). */
  size?: DialogShellSize;
  formProps?: Omit<ComponentProps<"form">, "className" | "children">;
  cancelLabel: string;
  /** The primary action's label; omit for a dialog with no primary (read-only). */
  submitLabel?: string;
  submitPending?: boolean;
  submitDisabled?: boolean;
  submitVariant?: "default" | "destructive";
  /** Extra footer content on the start side (e.g. a hint beside the buttons). */
  footerExtra?: ReactNode;
  /**
   * Z3 — no footer band: the dialog's content carries its own actions (a
   * request form with its Send and Cancel). Never for a confirmation.
   */
  hideFooter?: boolean;
  /** BUG3 — a press on the backdrop does not close it, as for a form: what it shows is shown once. */
  keepOnBackdrop?: boolean;
  children: ReactNode;
}) {
  // AA3 (docs/04 §11.15): a form that keeps a draft carries the language toggle
  // in its header — the page's own sits behind the dialog — and, rebuilt after
  // a switch, says what it restored.
  const { draft, DraftTaken } = useDraftDialog();
  const t = useTranslations("Shared");
  // UP1: what the form was refused for stands right above its buttons, in sight
  // however long the body is (`AnswerMessage`).
  const [answerSlot, setAnswerSlot] = useState<HTMLElement | null>(null);
  // Hidden inputs (the record's id, the locale) are not a body: a confirmation
  // that carries only those draws no body band, nor one with only a refusal (UP1).
  const hasBody = Children.toArray(children).some(
    (child) =>
      !(
        isValidElement(child) &&
        (child.type === AnswerMessage || (child.type === "input" && (child.props as { type?: string }).type === "hidden"))
      ),
  );
  const bands = (
    <>
          {draft ? <LocaleToggle className="absolute end-14 top-0.5 z-10 sm:end-12" /> : null}
          <DialogHeader className={cn("shrink-0", draft && "pe-26")}>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          {/* No empty body band (docs/04 §14.1a): a confirmation whose title
              and description say it all draws no body. */}
          {hasBody ? (
            <DialogBody className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {draft?.restored ? <DraftNote className="mb-3" /> : null}
              {children}
            </DialogBody>
          ) : (
            children
          )}
          {hideFooter ? null : (
            <div ref={setAnswerSlot} className="flex shrink-0 flex-col gap-2 px-4 pb-3 empty:hidden" />
          )}
          {hideFooter ? null : (
          <DialogFooter className="shrink-0 flex-col-reverse bg-surface sm:items-center">
            {footerExtra ? <div className="min-w-0 sm:me-auto">{footerExtra}</div> : null}
            <Button
              type="button"
              variant="outline"
              // On a phone the way out is always the last button, under any extra action (UI1).
              className={cn(DIALOG_ACTION_CLASS, footerExtra && "max-sm:-order-1")}
              onClick={() => onOpenChange(false)}
            >
              {cancelLabel}
            </Button>
            {submitLabel ? (
              <Button
                type="submit"
                variant={submitVariant === "destructive" ? "danger-solid" : submitVariant}
                // A closing dialog cannot submit again: after a success it
                // animates out while the app navigates, and a second press in
                // that window had created a duplicate (DES, docs/04 §14.2).
                disabled={!open || submitPending || submitDisabled}
                aria-busy={submitPending || undefined}
                className={DIALOG_ACTION_CLASS}
              >
                {submitPending ? <Spinner /> : null}
                {submitLabel}
                {submitPending ? <span className="sr-only">{t("working")}</span> : null}
              </Button>
            ) : null}
          </DialogFooter>
          )}
    </>
  );

  return (
    // A form dialog is not dismissed by a stray press on the backdrop
    // (docs/04 §14.1a); Escape, Cancel and the close button still close it.
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal={Boolean(formProps) || keepOnBackdrop}>
      {trigger ? <DialogTrigger render={trigger} /> : null}
      <DialogContent
        className={cn(
          // The popup clips; the body is what scrolls (header/footer stay put).
          "overflow-hidden sm:max-h-[90vh]",
          size === "wide" && "sm:max-w-4xl",
          size === "default" && "sm:max-w-2xl",
          // UP2: a window to read in, as tall whatever is found in it.
          size === "full" && "sm:h-[90vh] sm:max-w-6xl",
          // A narrow dialog is a bottom sheet on a phone, not a full screen
          // holding two lines (docs/04 §14.1a).
          size === "narrow" && "top-auto max-h-[85vh] rounded-t-xl sm:max-w-lg",
        )}
      >
        <AnswerSlot value={answerSlot}>
        <DraftTaken>
          {formProps ? (
            <form {...formProps} data-draft-scope={draft ? "" : undefined} className={BANDS_CLASS}>
              {bands}
            </form>
          ) : (
            <div data-draft-scope={draft ? "" : undefined} className={BANDS_CLASS}>
              {bands}
            </div>
          )}
        </DraftTaken>
        </AnswerSlot>
      </DialogContent>
    </Dialog>
  );
}

export type DialogShellSize = "narrow" | "default" | "wide" | "full";

/** Header, body and footer stack in one flex column; only the body scrolls. */
const BANDS_CLASS = "flex min-h-0 flex-1 flex-col";

/** Both footer buttons: 44px (40px from `md`, Y4), full-width on a phone, content-width from `sm`. */
export const DIALOG_ACTION_CLASS = "h-11 md:h-10 w-full px-5 sm:w-auto sm:min-w-28";

/**
 * A titled card inside a dialog body (R6 — "Basics", "Teacher", "Room(s)",
 * "Class period", "Weekly schedule", "Pricing & centre cut"). Lay sections in
 * `DialogSections`: one column until the body is 48rem wide, two after, a
 * section that needs the full width takes `wide`.
 *
 * **Y4 (docs/04 §15):** a section card groups **three or more** related fields
 * — a lone field never gets its own card (it sits in the body, or joins the
 * section it belongs with). A section is itself a container, so the
 * `FieldGrid` inside it pairs fields by the section's width, not the screen's.
 */
export function FormSection({
  title,
  description,
  icon,
  wide,
  headerAction,
  children,
  className,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  /** Spans both columns from `lg`. */
  wide?: boolean;
  headerAction?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "@container flex min-w-0 flex-col gap-3 rounded-xl border border-border p-3",
        wide && "@3xl:col-span-2",
        className,
      )}
    >
      <header className="flex flex-col gap-2 @sm:flex-row @sm:items-center @sm:justify-between">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
            {icon ? <span className="text-text-muted [&_svg]:size-4">{icon}</span> : null}
            {title}
          </h3>
          {description ? <p className="mt-0.5 text-xs text-text-muted">{description}</p> : null}
        </div>
        {headerAction}
      </header>
      {children}
    </section>
  );
}

/** 12px between sections; two columns once the dialog body is 48rem wide (`wide` dialogs). */
export function DialogSections({ children }: { children: ReactNode }) {
  return <div className="grid items-start gap-3 @3xl:grid-cols-2">{children}</div>;
}

/**
 * Opens a dialog that **starts fresh every time** (R6): `button` draws the
 * opener, `render` draws the dialog. Each open mounts a new instance (a new
 * `key`), so a form never shows the last submit's errors or half-typed fields,
 * while closing leaves the same instance mounted just long enough for the
 * exit transition. Used by every class and session dialog. It opens one frame
 * after it mounts, so the entrance animates (Z16).
 *
 * **`draft`** (AA3, docs/02 §8) names a form someone types in, unique on its
 * page and the same in both languages. Switching language then rebuilds the
 * dialog, open, with what was typed. Closing it still starts fresh next time.
 */
export function DialogLauncher({
  button,
  render,
  draft,
}: {
  button: (openDialog: () => void) => ReactNode;
  render: (dialog: { open: boolean; onOpenChange: (open: boolean) => void }) => ReactNode;
  draft?: string;
}) {
  const [open, setOpen] = useState(false);
  const [generation, setGeneration] = useState(0);
  const openDialog = useCallback(() => {
    setGeneration((current) => current + 1);
    // Z16 (docs/04 §17.2): the new instance mounts closed and opens on the
    // next frame, so it enters like every other dialog (Base UI animates an
    // open that happens while mounted; one mounted already open appeared
    // without its entrance).
    setOpen(false);
    requestAnimationFrame(() => setOpen(true));
  }, []);
  useOpenAgainAfterSwitch(draft, openDialog);
  const dialog = { open, onOpenChange: setOpen };
  return (
    <>
      {button(openDialog)}
      {generation > 0 ? (
        <Fragment key={generation}>
          {draft ? (
            <FormDraft form={draft} dialog>
              <DraftedDialog dialog={dialog} render={render} />
            </FormDraft>
          ) : (
            render(dialog)
          )}
        </Fragment>
      ) : null}
    </>
  );
}

/** Closing a drafted dialog — Cancel, Escape, the close button, a save — forgets what was typed. */
function DraftedDialog({
  dialog,
  render,
}: {
  dialog: { open: boolean; onOpenChange: (open: boolean) => void };
  render: (dialog: { open: boolean; onOpenChange: (open: boolean) => void }) => ReactNode;
}) {
  const session = useDraftForm()?.session;
  const { open, onOpenChange } = dialog;
  const change = useCallback(
    (next: boolean) => {
      if (!next) session?.discard();
      onOpenChange(next);
    },
    [session, onOpenChange],
  );
  return render({ open, onOpenChange: change });
}
