import { BrandAvatar } from "@/components/shared/brand-avatar";
import { BRAND_MARK } from "@/lib/brand-assets";
import type { ReportTone, ReportView } from "@/lib/parent-report";
import { cn } from "@/lib/utils";

/** Rule 8's fixed colours, always beside the word. */
const TONE: Record<ReportTone, string> = {
  good: "text-success-fg",
  warn: "text-warning-fg",
  bad: "text-danger-fg",
  info: "text-info-fg",
  plain: "text-text-primary",
  muted: "text-text-secondary",
};

const HEADING = "text-sm font-bold text-text-primary";
const EMPTY = "mt-1.5 text-xs text-text-secondary";
const NUMBER = "w-14 py-1.5 print:py-1 text-center tabular-nums print:w-12";

/**
 * **The report on paper (ADD4, D-ADD4-5)**: A5, always light, in the report's
 * own language, whatever language the page around it is in. It draws a finished
 * `ReportView` and knows nothing else, so the page of one student, the print of
 * a class and the parent's own page are the same sheet; the picture
 * (`report-picture.ts`) draws the same view.
 *
 * The centre's own colour is a thin line and the mark of a branch with no logo:
 * it is their paper, KayEdu is one small line at the foot.
 */
export function ReportSheet({ view, comment = "", className }: { view: ReportView; comment?: string; className?: string }) {
  const { sender, attendance, notebook } = view;
  const typed = comment.trim();
  return (
    <article
      data-report-sheet
      lang={view.lang}
      dir={view.dir}
      className={cn(
        "mx-auto flex w-full max-w-[148mm] flex-col gap-4 print:gap-3 rounded-xl border border-border bg-surface p-5 text-start text-text-primary shadow-card sm:p-8",
        "print:min-h-0 print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none print:[print-color-adjust:exact]",
        className,
      )}
    >
      <header className="flex flex-col gap-3 border-b-2 pb-3" style={{ borderColor: sender.themeColor }}>
        <div className="flex items-center gap-3">
          <BrandAvatar name={sender.name} logoUrl={sender.logo} themeColor={sender.themeColor} className="size-12 text-xl" />
          <p className="min-w-0 flex-1 text-base leading-snug font-bold break-words">{sender.name}</p>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <p className="text-xs font-medium text-text-secondary">{view.title}</p>
            <h2 className="text-xl leading-snug font-bold break-words">{view.student}</h2>
          </div>
          <div className="text-xs leading-relaxed text-text-secondary">
            <p>{view.code}</p>
            <p>{view.dates}</p>
          </div>
        </div>
      </header>

      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 className={HEADING}>{attendance.title}</h3>
          {attendance.headline ? <p className="text-xs text-text-secondary">{attendance.headline}</p> : null}
        </div>
        {attendance.empty ? (
          <p className={EMPTY}>{attendance.empty}</p>
        ) : (
          <table className="mt-1 w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-border text-text-secondary">
                <th scope="col" className="py-1.5 text-start font-medium">
                  {attendance.columns.name}
                </th>
                {[attendance.columns.present, attendance.columns.late, attendance.columns.absent].map((name) => (
                  <th key={name} scope="col" className={cn(NUMBER, "font-medium")}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {attendance.rows.map((row) => (
                <tr key={row.name} className="break-inside-avoid border-b border-border-subtle">
                  <th scope="row" className="py-1.5 print:py-1 pe-2 text-start leading-snug font-medium break-words">
                    {row.name}
                  </th>
                  <td className={cn(NUMBER, "font-semibold", TONE.good)}>{row.present}</td>
                  <td className={cn(NUMBER, "font-semibold", row.anyLate ? TONE.warn : TONE.muted)}>{row.late}</td>
                  <td className={cn(NUMBER, "font-semibold", row.anyAbsent ? TONE.bad : TONE.muted)}>{row.absent}</td>
                </tr>
              ))}
            </tbody>
            {attendance.total ? (
              <tfoot>
                <tr className="font-bold">
                  <th scope="row" className="py-1.5 text-start">
                    {attendance.total.name}
                  </th>
                  <td className={NUMBER}>{attendance.total.present}</td>
                  <td className={NUMBER}>{attendance.total.late}</td>
                  <td className={NUMBER}>{attendance.total.absent}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        )}
      </section>

      <section className="break-inside-avoid">
        <h3 className={HEADING}>{notebook.title}</h3>
        {notebook.empty ? (
          <p className={EMPTY}>{notebook.empty}</p>
        ) : (
          <dl className="mt-1.5 grid grid-cols-3 gap-2">
            {notebook.tiles.map((tile) => (
              <div key={tile.name} className="flex flex-col-reverse items-center rounded-lg border border-border px-2 py-1.5 text-center">
                <dt className="text-xs text-text-secondary">{tile.name}</dt>
                <dd className={cn("text-lg leading-tight font-bold tabular-nums", TONE[tile.tone])}>{tile.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {view.results.map((section) => (
        <section key={section.title}>
          <h3 className={HEADING}>{section.title}</h3>
          {section.empty ? <p className={EMPTY}>{section.empty}</p> : null}
          <ul>
            {section.rows.map((row, index) => (
              <li key={index} className="flex break-inside-avoid items-center justify-between gap-4 border-b border-border-subtle py-1.5 print:py-1 last:border-b-0">
                <div className="min-w-0">
                  <p className="text-xs leading-snug font-medium break-words">
                    <bdi>{row.title}</bdi>
                  </p>
                  <p className="text-[0.6875rem] leading-snug break-words text-text-secondary">{row.detail}</p>
                </div>
                <div className="shrink-0 text-end">
                  <p className={cn("leading-snug tabular-nums", TONE[row.tone], row.tone === "plain" ? "text-sm font-bold" : "text-xs font-medium")}>{row.result}</p>
                  {row.more ? <p className="text-[0.6875rem] leading-snug text-text-secondary tabular-nums">{row.more}</p> : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {typed ? (
        <section className="break-inside-avoid rounded-lg bg-surface-subtle px-3 py-2.5">
          <h3 className={HEADING}>{view.comment}</h3>
          <p dir="auto" className="mt-1 text-xs leading-relaxed break-words whitespace-pre-wrap">
            {typed}
          </p>
        </section>
      ) : null}

      <footer className="flex items-center gap-1.5 border-t border-border-subtle pt-2 text-[0.6875rem] text-text-secondary">
        {/* eslint-disable-next-line @next/next/no-img-element -- a static brand file */}
        <img src={BRAND_MARK.src} alt="" width={20} height={20} className="size-5" />
        {view.credit}
      </footer>
    </article>
  );
}
