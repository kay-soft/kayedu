"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { StudentForm } from "@/app/[locale]/(center)/students/student-form";
import { DialogLauncher } from "@/components/shared/dialog-shell";
import { Button } from "@/components/ui/button";
import type { GradeOption } from "@/components/center/student-fields";

/**
 * The list-first pattern (docs/04 §5 "Dialog"): the students screen opens as
 * a dashboard, and "Register student" is a primary button that opens this
 * dialog rather than a form embedded in the page. R10b: it is the shared
 * `DialogShell` (docs/04 §11.15, §11.19) — a wide sectioned dialog, a
 * full-screen sheet on a phone — mounted fresh on every open.
 */
export function AddStudentDialog({
  grades,
  systems,
  noneLabel,
  variant = "default",
}: {
  grades: GradeOption[];
  /** AA4 — this branch's education systems. */
  systems: GradeOption[];
  noneLabel: string;
  /** Outline where another control is the screen's primary (the reception desk, docs/04 §14.5). */
  variant?: "default" | "outline";
}) {
  const t = useTranslations("Students");

  return (
    <DialogLauncher
      draft="new-student"
      button={(openDialog) => (
        <Button variant={variant} className="h-11 px-4" onClick={openDialog}>
          <Plus className="size-4" aria-hidden />
          {t("add")}
        </Button>
      )}
      render={(dialog) => (
        <StudentForm {...dialog} grades={grades} systems={systems} noneLabel={noneLabel} />
      )}
    />
  );
}
