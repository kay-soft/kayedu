"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import {
  resolveReceptionInputAction,
  resolveReceptionStudentAction,
  searchStudentsForReceptionAction,
  type ReceptionResolution,
} from "@/app/[locale]/(center)/reception/actions";
import { DeskPeopleList } from "@/app/[locale]/(center)/reception/desk-people";
import {
  CheckInConfirmPanel,
  type CheckInConfirmHandle,
} from "@/components/center/check-in-confirm-panel";
import { PlaceRefusal } from "@/components/center/place-refusal";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import type { PaymentDiscountSetup } from "@/components/center/payment-discount-control";
import { useWorkbookOutcomeText, type WorkbookOffer } from "@/components/center/workbook-purchase-rows";
import {
  TypeAheadSearch,
  type TypeAheadHandle,
} from "@/components/center/type-ahead-search";
import { GradeChangedNote } from "@/components/center/grade-warning-step";
import { FormMessage } from "@/components/shared/form-message";
import { Spinner } from "@/components/ui/spinner";
import type { DeskPeople } from "@/lib/db/reception";
import type { GradeChanged } from "@/lib/grade-warning";
import { useRouter } from "@/lib/i18n/navigation";
import { Ltr } from "@/components/shared/ltr";
import { RECEPTION_SEARCH_INPUT_ID } from "@/app/[locale]/(center)/reception/constants";
import { AddStudentDialog, type NewStudentOptions } from "@/app/[locale]/(center)/students/add-student-dialog";
import type { NewStudentStudy } from "@/lib/new-student-prefill";
import type { SessionActionState } from "@/lib/validation/sessions";

type ReadyResolution = Extract<ReceptionResolution, { kind: "ready" }>;

type Panel =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "ready"; ready: ReadyResolution }
  | { kind: "candidates"; students: { id: string; name: string; code: string }[] }
  /** `unknown`: what was typed when nobody was found — the new-student form starts with it (BUG3). */
  | { kind: "notice"; tone: "info" | "warning" | "error"; message: string; unknown?: string; notPlaced?: boolean }
  | {
      kind: "done";
      message: string;
      gradeChanged?: GradeChanged;
      sold?: string | null;
      outOfStock?: string[];
    };

/**
 * Session mode (R7): the selected session is fixed, so a scan or a typed
 * student goes straight to the shared **confirm panel**
 * (`components/center/check-in-confirm-panel.tsx` — photo, name, code, whether
 * they are enrolled, the session's price, a payment method) and one Enter or
 * tap records the check-in through the existing `checkInAction`. A scan alone
 * writes nothing: it only resolves who the card belongs to
 * (`resolveReceptionInputAction`), which is also where a duplicate, a blocked
 * student, a card from another branch and an unknown code are told apart.
 *
 * The input keeps the keyboard-wedge contract (`TypeAheadSearch`): the value
 * comes from the element itself, the debounce never swallows a scan, and the
 * input is emptied and refocused the instant a value is taken so the next card
 * can be scanned while the answer is still coming back. A newer scan always
 * replaces an older answer (`latest` token) and removes an open confirm panel
 * immediately — an Enter in the gap can never confirm the previous student.
 *
 * Once something is on the desk (a confirm panel, a candidate list, a notice) a
 * clear (X) control and Escape put it back to its default state; the session
 * is in this component's props, never the URL, so "keeping ?session=" is
 * simply not navigating.
 *
 * UP2 (D-UP2-1): under it, the people of the session (`DeskPeopleList`). A press
 * on a row is a pick like any other, so it opens this same confirm panel.
 */
export function SessionCheckIn({
  sessionId,
  priceLabel,
  paymentMethods,
  discount,
  workbooks,
  newStudent,
  people,
}: {
  sessionId: string;
  /** The session's price, formatted on the server from `Session.priceSnapshot`. */
  priceLabel: string | null;
  paymentMethods: PaymentMethodOption[];
  /** Y11 — the session's discount line in the confirm panel. */
  discount?: PaymentDiscountSetup;
  /** Y14 — the workbooks the session offers ("Bought" rows; absent without workbook.sell). */
  workbooks?: WorkbookOffer[];
  /** BUG3 — register someone the scan or search did not find; absent without `student.manage`. */
  newStudent?: NewStudentOptions & { study: NewStudentStudy };
  /** UP2: who the session is for. */
  people: DeskPeople;
}) {
  const t = useTranslations("Reception");
  const tErrors = useTranslations("Sessions.errors");
  const tAttendance = useTranslations("Sessions.attendance");
  const tEntry = useTranslations("RequiredEntry");
  const locale = useLocale();
  const workbookText = useWorkbookOutcomeText();

  const router = useRouter();
  const [filter, setFilter] = useState("");
  const answerRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<TypeAheadHandle>(null);
  const panelRef = useRef<CheckInConfirmHandle>(null);
  const latest = useRef(0);
  const [panel, setPanel] = useState<Panel>({ kind: "idle" });
  /** D-BUG3-13 — the student registered from here, on the way to their check-in. */
  const [registeredId, setRegisteredId] = useState<string | null>(null);

  // The brief confirmation fades on its own; the next scan replaces it anyway.
  useEffect(() => {
    if (panel.kind !== "done") return;
    // Y8: the "ask them to update their account grade" note stays long enough to read aloud.
    // Y14: so does a workbook that wasn't sold (out of stock).
    const long = panel.gradeChanged || (panel.outOfStock?.length ?? 0) > 0;
    const timer = setTimeout(() => setPanel({ kind: "idle" }), long ? 12000 : 5000);
    return () => clearTimeout(timer);
  }, [panel]);

  /** Back to the default desk: drop whatever is showing and any answer still in flight. */
  const clearDesk = useCallback(() => {
    latest.current += 1;
    setPanel({ kind: "idle" });
  }, []);

  // The confirm panel owns its own Escape; a candidate list or a notice has no
  // focus of its own to carry one, so Escape clears those from here.
  useEffect(() => {
    if (panel.kind !== "candidates" && panel.kind !== "notice") return;
    function onKeyDown(event: KeyboardEvent) {
      // Never one that belongs to an open dialog (the new-student form).
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"]')) clearDesk();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [panel.kind, clearDesk]);

  const cancelConfirm = useCallback(() => {
    setPanel({ kind: "idle" });
    controlRef.current?.focus();
  }, []);

  function saved(result: SessionActionState, name: string) {
    setFilter("");
    if (result.status === "notLetIn") {
      setPanel({ kind: "notice", tone: "warning", message: tEntry("notLetInDone", { name }) });
      controlRef.current?.clear();
      return;
    }
    const status = tAttendance(result.attendanceStatus ?? "PRESENT");
    setPanel({
      kind: "done",
      message: result.alreadyCheckedIn
        ? t("sessionMode.alreadyCheckedInShort", { name })
        : result.added === "enrolledCheckedIn"
          ? t("joinChoice.doneEnrolledCheckedIn", { name, status })
          : t("sessionMode.checkedInAs", { name, status }),
      gradeChanged: result.gradeChanged,
      ...workbookText(result),
    });
    controlRef.current?.clear();
  }

  function apply(resolution: ReceptionResolution, typed?: string, registered = false) {
    const notPlaced = registered ? { notPlaced: true } : {};
    switch (resolution.kind) {
      case "ready":
        setPanel({ kind: "ready", ready: resolution });
        return;
      case "candidates":
        setPanel({ kind: "candidates", students: resolution.students });
        return;
      case "already":
        setPanel({
          kind: "notice",
          tone: "info",
          message: t("sessionMode.alreadyCheckedIn", {
            name: resolution.name,
            time: resolution.time,
          }),
        });
        // Somebody else at the desk checked them in: the list still shows them as waiting.
        router.refresh();
        return;
      case "blocked":
        setPanel({
          kind: "notice",
          tone: "error",
          message: t("sessionMode.blocked", { name: resolution.name }),
          ...notPlaced,
        });
        return;
      case "inactive":
        setPanel({
          kind: "notice",
          tone: "warning",
          message: t("sessionMode.inactive", { name: resolution.name }),
        });
        return;
      case "notFound":
        setPanel({ kind: "notice", tone: "warning", message: t("scan.notFound"), unknown: typed });
        return;
      case "otherBranch":
        setPanel({ kind: "notice", tone: "error", message: t("scan.otherBranch") });
        return;
      case "unreadable":
        setPanel({ kind: "notice", tone: "warning", message: t("scan.unreadable") });
        return;
      case "sessionInvalid":
        setPanel({ kind: "notice", tone: "error", message: t("sessionMode.sessionUnavailable"), ...notPlaced });
        return;
      case "forbidden":
        setPanel({ kind: "notice", tone: "error", message: tErrors("forbidden") });
        return;
      case "empty":
        setPanel({ kind: "idle" });
        return;
    }
  }

  function resolveWith(run: () => Promise<ReceptionResolution>, typed?: string, registered = false) {
    const token = ++latest.current;
    // Whatever was open belongs to the previous scan — drop it now.
    setPanel({ kind: "busy" });
    // Free the input at once: the next card can be scanned while this answer is in flight.
    controlRef.current?.clear();
    run()
      .then((resolution) => {
        if (token === latest.current) apply(resolution, typed, registered);
      })
      .catch(() => {
        if (token === latest.current) {
          setPanel({ kind: "notice", tone: "error", message: t("sessionMode.failed") });
        }
      });
  }

  /** A row of the class list. On a touch screen the answer comes into view and no keyboard opens over it. */
  function pickFromList(studentProfileId: string) {
    resolveWith(() => resolveReceptionStudentAction(sessionId, studentProfileId, locale));
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    answerRef.current?.scrollIntoView({ block: "center" });
  }

  function onSubmitValue(value: string) {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      // An empty Enter is the confirm key — only when a student is waiting.
      if (panel.kind === "ready") panelRef.current?.submit();
      return;
    }
    resolveWith(() => resolveReceptionInputAction(sessionId, trimmed, locale), trimmed);
  }

  return (
    <div className="flex flex-col gap-4">
      <TypeAheadSearch
        inputId={RECEPTION_SEARCH_INPUT_ID}
        autoFocus
        controlRef={controlRef}
        label={t("searchLabel")}
        placeholder={t("sessionMode.placeholder")}
        submitLabel={t("searchSubmit")}
        size="lg"
        hideLabel
        hint={t("sessionMode.ready")}
        search={searchStudentsForReceptionAction}
        onSubmitValue={onSubmitValue}
        onSelect={(result) =>
          resolveWith(() => resolveReceptionStudentAction(sessionId, result.id, locale))
        }
        onClear={
          panel.kind === "ready" || panel.kind === "candidates" || panel.kind === "notice" || panel.kind === "busy"
            ? clearDesk
            : undefined
        }
      />

      <div ref={answerRef} aria-live="polite" className="flex scroll-mt-40 flex-col gap-3">
        {panel.kind === "busy" ? (
          <p className="flex items-center gap-2 text-sm text-text-muted">
            <Spinner />
            {t("sessionMode.looking")}
          </p>
        ) : null}

        {panel.kind === "notice" && panel.notPlaced ? (
          <PlaceRefusal answer={panel} registered place="session">
            {panel.message}
          </PlaceRefusal>
        ) : panel.kind === "notice" ? (
          <FormMessage tone={panel.tone === "error" ? "error" : panel.tone}>
            {panel.message}
          </FormMessage>
        ) : null}

        {panel.kind === "done" ? (
          <FormMessage tone="success">
            {panel.message}
            {panel.sold ? <span className="block">{panel.sold}</span> : null}
          </FormMessage>
        ) : null}
        {panel.kind === "done"
          ? panel.outOfStock?.map((line) => (
              <FormMessage key={line} tone="warning">
                {line}
              </FormMessage>
            ))
          : null}
        {panel.kind === "done" && panel.gradeChanged ? <GradeChangedNote changed={panel.gradeChanged} /> : null}

        {panel.kind === "candidates" ? (
          <div className="flex flex-col gap-2">
            <p className="text-xs font-medium text-text-secondary">{t("sessionMode.pickOne")}</p>
            <ul className="flex flex-col gap-2">
              {panel.students.map((student) => (
                <li key={student.id}>
                  <button
                    type="button"
                    onClick={() =>
                      resolveWith(() => resolveReceptionStudentAction(sessionId, student.id, locale))
                    }
                    className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-border p-3 text-start transition-ui focus-ring hover:border-border-strong hover:bg-surface-hover active:bg-surface-active"
                  >
                    <span className="min-w-0 truncate text-sm font-medium text-text-primary">
                      {student.name}
                    </span>
                    <span className="shrink-0 text-xs text-text-secondary">
                      <Ltr>{student.code}</Ltr>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      {/* Registered, then straight to their confirm panel for this session. */}
      {panel.kind === "notice" && panel.unknown !== undefined && newStudent ? (
        <div>
          <AddStudentDialog
            {...newStudent}
            variant="outline"
            query={panel.unknown}
            draft="new-student-from-scan"
            onCreated={(studentProfileId) => {
              setRegisteredId(studentProfileId);
              resolveWith(() => resolveReceptionStudentAction(sessionId, studentProfileId, locale), undefined, true);
            }}
          />
        </div>
      ) : null}

      {panel.kind === "ready" ? (
        <CheckInConfirmPanel
          // A different student is a different panel (fresh method selection, no stale error).
          key={panel.ready.student.id}
          controlRef={panelRef}
          sessionId={sessionId}
          student={panel.ready.student}
          enrolled={panel.ready.enrolled}
          booked={panel.ready.booked}
          joinChoice={panel.ready.joinChoice}
          priceLabel={priceLabel}
          paymentMethods={paymentMethods}
          discount={discount}
          workbooks={workbooks}
          justRegistered={panel.ready.student.id === registeredId}
          onSaved={(result) => saved(result, panel.ready.student.name)}
          onCancel={cancelConfirm}
        />
      ) : null}

      <DeskPeopleList
        sessionId={sessionId}
        list={people}
        filter={filter}
        onFilter={setFilter}
        onPick={pickFromList}
        onSubmitFilter={(value) => {
          setFilter("");
          onSubmitValue(value);
        }}
      />
    </div>
  );
}
