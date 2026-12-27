import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { PrintToolbar } from "@/components/shared/print-toolbar";
import { Ltr } from "@/components/shared/ltr";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { appOrigin } from "@/lib/app-origin";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { scoped } from "@/lib/db/scoped";
import { LEGAL } from "@/lib/legal";
import { localDisplayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { sessionLabelParts } from "@/lib/session-label";

/**
 * The guardian consent form to sign (GO1, D-GO1-8) — one A4 page in the
 * language staff picked (`?lang=`), because the parent who signs it may not
 * read the language staff work in. The student's own record at this branch, no
 * phone number, and "Draft, under legal review" while `LEGAL.status` is draft.
 */
export default async function GuardianConsentPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <div className="mx-auto w-full max-w-2xl p-4 sm:p-8"><PickBranchScreen ctx={ctx} /></div>;
  await requirePermission(ctx, "student.manage");

  const { id } = await params;
  const student = await scoped(ctx).students.findDetailById(id);
  if (!student) notFound();

  const locale = await getLocale();
  const { lang } = await searchParams;
  const language = lang === "ar" || lang === "en" ? lang : locale === "ar" ? "ar" : "en";
  const tStudents = await getTranslations("Students");
  const t = await getTranslations({ locale: language, namespace: "LegalPages.consentForm" });
  const what = t.raw("what") as string[];
  const address = `${appOrigin() ?? ""}/${language}${ROUTES.privacy}`;

  const facts: [string, string | null, boolean?][] = [
    [t("student"), localDisplayName(student, student.user, language)],
    [t("code"), student.studentCode, true],
    [t("grade"), sessionLabelParts(language, student).gradeName ?? null],
    [t("branch"), branchName(ctx.center, language)],
  ];

  return (
    <>
      <style>{`@page { size: A4; margin: 14mm; }`}</style>

      <PrintToolbar
        backHref={ROUTES.centerStudent(student.id)}
        backLabel={tStudents("print.back")}
        title={tStudents("consent.printTitle")}
        hint={tStudents("print.hint")}
        printLabel={tStudents("print.print")}
      />

      <article
        lang={language}
        dir={language === "ar" ? "rtl" : "ltr"}
        className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 text-sm leading-relaxed sm:p-8 print:max-w-none print:p-0"
      >
        <header className="flex flex-col gap-1 border-b border-border pb-4">
          {LEGAL.status === "draft" ? (
            <p className="w-fit rounded-md border border-border-strong px-2 py-0.5 text-xs font-semibold text-text-primary">
              {t("draft")}
            </p>
          ) : null}
          <h2 className="text-xl font-bold text-text-primary">{t("title")}</h2>
          <p className="text-text-secondary">{t("intro")}</p>
        </header>

        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 print:grid-cols-2">
          {facts.map(([label, value, ltr]) => (
            <div key={label} className="flex gap-2">
              <dt className="shrink-0 text-text-secondary">{label}:</dt>
              <dd className="min-w-0 font-medium break-words text-text-primary">{ltr && value ? <Ltr>{value}</Ltr> : (value ?? "—")}</dd>
            </div>
          ))}
        </dl>

        <section className="flex flex-col gap-2">
          <h3 className="font-semibold text-text-primary">{t("whatTitle")}</h3>
          <ul className="flex list-outside list-disc flex-col gap-1.5 ps-5 text-text-primary">
            {what.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="font-semibold text-text-primary">{t("rightsTitle")}</h3>
          <p className="text-text-primary">
            {t.rich("rights", { address: () => <Ltr>{address}</Ltr> })}
          </p>
        </section>

        <p className="rounded-xl border border-border p-4 font-medium text-text-primary">{t("statement")}</p>

        <div className="grid gap-x-8 gap-y-6 break-inside-avoid sm:grid-cols-2 print:grid-cols-2">
          {(["name", "relation", "signature", "date", "receivedBy"] as const).map((line) => (
            <div key={line} className="flex flex-col gap-8">
              <p className="text-text-secondary">{t(line)}</p>
              <span aria-hidden className="border-b border-border-strong" />
            </div>
          ))}
        </div>
      </article>
    </>
  );
}
