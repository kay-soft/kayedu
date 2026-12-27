"use client";

import { useState } from "react";
import { Plus, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";

import { StudentForm } from "@/app/[locale]/(center)/students/student-form";
import { DialogLauncher } from "@/components/shared/dialog-shell";
import { Button } from "@/components/ui/button";
import type { GradeOption } from "@/components/center/student-fields";
import { useRouter } from "@/lib/i18n/navigation";
import { prefillFromQuery, type NewStudentStudy } from "@/lib/new-student-prefill";
import { ROUTES } from "@/lib/routes";

/** What every way in needs: this branch's grades and education systems on offer. */
export type NewStudentOptions = {
  grades: GradeOption[];
  /** AA4 — this branch's education systems. */
  systems: GradeOption[];
  noneLabel: string;
};

/**
 * The list-first pattern (docs/04 §5 "Dialog"): the students screen opens as
 * a dashboard, and "Register student" is a primary button that opens this
 * dialog rather than a form embedded in the page. R10b: it is the shared
 * `DialogShell` (docs/04 §11.15, §11.19) — a wide sectioned dialog, a
 * full-screen sheet on a phone — mounted fresh on every open.
 *
 * BUG3 (note 7): the desk and the class page open it too. It then starts with
 * what the search beside it holds — read from the field when the button is
 * pressed, so a name typed but not yet searched counts — and with the class's
 * or the session's grade and system.
 */
export function AddStudentDialog({
  grades,
  systems,
  noneLabel,
  variant = "default",
  query = "",
  searchInputId,
  study,
  classGroupId,
  toDesk = false,
  onCreated,
  draft = "new-student",
}: NewStudentOptions & {
  /** Outline where another control is the screen's primary (the reception desk, docs/04 §14.5). */
  variant?: "default" | "outline";
  /** The search that found nobody. */
  query?: string;
  /** The search field on this page: what it holds now wins over `query`. */
  searchInputId?: string;
  study?: NewStudentStudy;
  /** The class page: register and enrol. */
  classGroupId?: string;
  /** The desk: the student just registered is opened for check-in. */
  toDesk?: boolean;
  onCreated?: (studentProfileId: string) => void;
  /** Names the form on its page when there are two of them. */
  draft?: string;
}) {
  const t = useTranslations("Students");
  const router = useRouter();
  const [typed, setTyped] = useState(query);
  const created =
    onCreated ??
    (toDesk
      ? (studentProfileId: string) => router.push(`${ROUTES.centerReception}?studentId=${studentProfileId}&registered=1`, { scroll: false })
      : undefined);

  return (
    <DialogLauncher
      draft={draft}
      button={(openDialog) => (
        <Button
          variant={variant}
          className="h-11 px-4"
          onClick={() => {
            const field = searchInputId ? document.getElementById(searchInputId) : null;
            setTyped((field instanceof HTMLInputElement ? field.value.trim() : "") || query);
            openDialog();
          }}
        >
          {classGroupId ? <UserPlus className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          {classGroupId ? t("addToClass") : t("add")}
        </Button>
      )}
      render={(dialog) => (
        <StudentForm
          {...dialog}
          grades={grades}
          systems={systems}
          noneLabel={noneLabel}
          prefill={prefillFromQuery(typed)}
          study={study}
          classGroupId={classGroupId}
          onCreated={created}
        />
      )}
    />
  );
}
