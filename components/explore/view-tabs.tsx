import { SoftLink } from "@/components/shared/soft-link";
import { cn } from "@/lib/utils";

/**
 * The pill tabs over Explore and Discover (F5; Y15 put Discover on them too):
 * the audit page's `SoftLink` pills, 44px, `aria-current` on the open one.
 * The view lives in the URL (`?view=`), so Back undoes a switch.
 */
export function ViewTabs({
  label,
  tabs,
}: {
  label: string;
  tabs: { key: string; href: string; label: string; current: boolean }[];
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {tabs.map((tab) => (
        <SoftLink
          key={tab.key}
          href={tab.href}
          aria-current={tab.current ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-ui-fast focus-ring",
            tab.current
              ? "border-brand bg-brand text-brand-foreground"
              : "border-border bg-surface text-text-secondary hover:border-brand hover:text-text-primary",
          )}
        >
          {tab.label}
        </SoftLink>
      ))}
    </nav>
  );
}
