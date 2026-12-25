import type { ReactNode } from "react";

import { StudentFactsLine } from "@/components/center/student-facts-line";
import { Ltr } from "@/components/shared/ltr";
import type { StudentFacts } from "@/lib/student-facts";

/**
 * Who is being checked in (docs/04 §14.5) — the same identity block on the
 * desk's two paths and the session page. The name is the heading; the code is
 * an isolated LTR run. AA9 (T1, T7): the student photo is gone; under the code
 * are the grade, the education system, this branch's phone for them and
 * whether a KayEdu account is behind the record (`facts`).
 */
export function StudentConfirmHeader({
  name,
  code,
  codeLabel,
  facts,
  badge,
}: {
  name: string;
  code: string;
  /** Already translated ("Code"). */
  codeLabel: string;
  /** AA9: grade, system, phone, Linked / Not linked — null where the screen has none. */
  facts?: StudentFacts | null;
  badge?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="break-words text-lg font-semibold text-text-primary" dir="auto">
        {name}
      </p>
      <p className="text-sm text-text-secondary">
        {codeLabel}{" "}
        <span className="font-medium tabular-nums text-text-primary">
          <Ltr>{code}</Ltr>
        </span>
      </p>
      {facts ? <StudentFactsLine facts={facts} /> : null}
      {badge}
    </div>
  );
}
