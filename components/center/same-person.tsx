"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { UserCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Ltr } from "@/components/shared/ltr";
import { Button } from "@/components/ui/button";
import type { SamePerson } from "@/lib/validation/people";

/** What the form asks: the number as it was typed, and the students here it is written for. */
export type SamePersonAsked = { phone: string; people: SamePerson[] };

/** One line for each student: "Sara Ali, code 1023". */
export function SamePersonLine({ people }: { people: readonly SamePerson[] }) {
  const t = useTranslations("PrivateStudent.same");
  if (people.length > 1) return t("askMany", { count: people.length });
  return t.rich("ask", { name: people[0].name, code: people[0].code, ltr: (chunks) => <Ltr>{chunks}</Ltr> });
}

/**
 * ADD7 (D-ADD7-14, docs/04 §31): **"Is it the same person?"** A new student's form was
 * sent with a number that a student here already has through a teacher. *Yes* keeps the
 * one record and puts the typed number on it; *No* registers a new student as today. The
 * answers are submit buttons of the form itself, so everything typed goes with them, and
 * an answer counts only for the number it was asked about.
 *
 * Returns the panel (null while there is nothing to ask) and the hidden fields that carry
 * an answer along with the questions that may follow (the grade, a match).
 */
export function useSamePerson(state: { samePerson?: SamePersonAsked; error?: string }, pending: boolean): { panel: ReactNode; fields: ReactNode } {
  const t = useTranslations("PrivateStudent.same");
  const [answer, setAnswer] = useState<{ value: string; phone: string } | null>(null);
  const asked = state.samePerson ?? null;
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!asked) return;
    panelRef.current?.scrollIntoView({ block: "nearest" });
    panelRef.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [asked]);

  if (!asked) {
    // The student it named was changed meanwhile: the next send asks again.
    const kept = state.error === "samePersonGone" ? null : answer;
    return {
      panel: null,
      fields: kept ? (
        <>
          <input type="hidden" name="samePerson" value={kept.value} />
          <input type="hidden" name="samePersonPhone" value={kept.phone} />
        </>
      ) : null,
    };
  }
  const choose = (value: string) => ({ type: "submit", name: "samePerson", value, onClick: () => setAnswer({ value, phone: asked.phone }), disabled: pending }) as const;
  return {
    fields: <input type="hidden" name="samePersonPhone" value={asked.phone} />,
    panel: (
      <div ref={panelRef} role="alertdialog" aria-labelledby="same-person-ask" className="flex flex-col gap-3 rounded-xl border border-info/30 bg-info-bg/60 p-4">
        <div className="flex items-start gap-3">
          <UserCheck className="mt-0.5 size-5 shrink-0 text-info-fg" aria-hidden />
          <div className="flex min-w-0 flex-col gap-1">
            <p id="same-person-ask" className="text-sm font-semibold break-words text-text-primary">
              <SamePersonLine people={asked.people} />
            </p>
            <p className="text-sm text-text-secondary">{t("hint")}</p>
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 border-t border-info/20 pt-3 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button {...choose("no")} variant="outline" className="h-11 w-full px-4 sm:w-auto">
            {t("no")}
          </Button>
          {asked.people.map((person) => (
            <Button key={person.studentProfileId} {...choose(person.studentProfileId)} className="h-auto min-h-11 w-full px-4 whitespace-normal sm:w-auto">
              {asked.people.length > 1 ? t("yesNamed", { name: person.name, code: person.code }) : t("yes")}
            </Button>
          ))}
        </div>
      </div>
    ),
  };
}
