import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FileText } from "lucide-react";

import { PublicShell } from "@/components/explore/public-shell";
import { PrintPageButton } from "@/components/landing/print-page-button";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { formatDate, formatNumber } from "@/lib/format";
import { COMPANY_FACTS, LEGAL } from "@/lib/legal";
import { ROUTES } from "@/lib/routes";

/**
 * The Terms of Use and the Privacy Policy (GO1, D-GO1-1; docs/04 §20). One
 * layout for both: the title, "Draft, under legal review" while `LEGAL.status`
 * is `draft`, the version, a contents list (beside the text from `lg`), then
 * short numbered sections. Static — it reads no data and no session. On paper
 * the header, the footer, the contents list and the buttons are left out.
 *
 * The text lives in `LegalPages.<document>.sections` of the message files:
 * `blocks` holds paragraphs (a string) and bullet lists (an array of strings),
 * with `**…**` for the few words that must stand out. The company's facts come
 * from `lib/legal.ts`, and an empty one shows "To be completed".
 */
export type LegalDocumentKind = "terms" | "privacy";

type Block = string | string[];
type Section = { title: string; blocks: Block[] };

export async function legalMetadata(kind: LegalDocumentKind, locale: string): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: "LegalPages" });
  const route = ROUTES[kind];
  return {
    title: t(`${kind}.title`),
    description: t(`${kind}.description`),
    alternates: { languages: { en: `/en${route}`, ar: `/ar${route}` } },
  };
}

/** `**…**` → strong. The only markup the texts use. */
function emphasised(text: string): ReactNode {
  const parts = text.split("**");
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <strong key={index} className="font-semibold text-text-primary">
        {part}
      </strong>
    ) : (
      part
    ),
  );
}

export async function LegalDocument({ kind, locale }: { kind: LegalDocumentKind; locale: string }) {
  setRequestLocale(locale);
  const t = await getTranslations("LegalPages");
  const sections = Object.entries(t.raw(`${kind}.sections`) as Record<string, Section>);
  const other: LegalDocumentKind = kind === "terms" ? "privacy" : "terms";

  return (
    <PublicShell signedIn={null}>
      <article className="flex flex-col gap-6">
        <header className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-bold text-balance text-text-primary">{t(`${kind}.title`)}</h1>
            <p className="max-w-prose text-sm text-text-secondary">{t(`${kind}.description`)}</p>
          </div>
          {LEGAL.status === "draft" ? (
            <FormMessage tone="warning" className="max-w-prose">
              <strong className="font-semibold">{t("draftTitle")}.</strong> {t("draftBody")}
            </FormMessage>
          ) : null}
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-text-secondary">
            <div className="flex gap-2">
              <dt>{t("version")}</dt>
              <dd className="font-medium text-text-primary" dir="ltr">
                {LEGAL.version}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt>{t("effective")}</dt>
              <dd className="font-medium text-text-primary">
                {LEGAL.effectiveDate ? formatDate(new Date(`${LEGAL.effectiveDate}T00:00:00Z`), locale) : t("toBeCompleted")}
              </dd>
            </div>
          </dl>
          <div className="flex flex-col gap-2 sm:flex-row print:hidden">
            <PrintPageButton label={t("print")} />
            <LinkButton href={ROUTES[other]} variant="outline" className="w-full sm:w-fit">
              <FileText className="size-4" aria-hidden />
              {t(`${kind}.other`)}
            </LinkButton>
          </div>
        </header>

        <div className="grid items-start gap-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-10 print:block">
          <nav
            aria-labelledby="legal-contents"
            className="rounded-xl border border-border bg-surface p-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto print:hidden"
          >
            <h2 id="legal-contents" className="text-sm font-semibold text-text-primary">
              {t("contents")}
            </h2>
            <ol className="mt-2 grid list-inside list-decimal gap-x-4 text-sm text-text-secondary sm:grid-cols-2 lg:grid-cols-1">
              {sections.map(([id, section]) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="inline-flex min-h-11 items-center rounded-lg text-brand hover:underline focus-ring md:min-h-9"
                  >
                    {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="flex max-w-prose min-w-0 flex-col gap-8 print:max-w-none">
            {sections.map(([id, section], index) => (
              <section key={id} id={id} className="flex scroll-mt-4 flex-col gap-3">
                <h2 className="text-lg font-semibold text-text-primary">
                  {formatNumber(index + 1, locale)}. {section.title}
                </h2>
                {section.blocks.map((block, position) =>
                  Array.isArray(block) ? (
                    <ul key={position} className="flex list-outside list-disc flex-col gap-2 ps-5 text-sm leading-relaxed text-text-secondary">
                      {block.map((item) => (
                        <li key={item}>{emphasised(item)}</li>
                      ))}
                    </ul>
                  ) : (
                    <p key={position} className="text-sm leading-relaxed text-text-secondary">
                      {emphasised(block)}
                    </p>
                  ),
                )}
                {id === "company" ? <CompanyFacts missing={t("toBeCompleted")} label={(fact) => t(`facts.${fact}`)} /> : null}
              </section>
            ))}
          </div>
        </div>
      </article>
    </PublicShell>
  );
}

function CompanyFacts({ missing, label }: { missing: string; label: (fact: (typeof COMPANY_FACTS)[number]) => string }) {
  return (
    <dl className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4 text-sm">
      {COMPANY_FACTS.map((fact) => (
        <div key={fact} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
          <dt className="text-text-secondary sm:w-48 sm:shrink-0">{label(fact)}</dt>
          <dd className="min-w-0 font-medium break-words text-text-primary">{LEGAL.company[fact] ?? missing}</dd>
        </div>
      ))}
    </dl>
  );
}
