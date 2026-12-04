"use client";

import { buttonVariants } from "@/components/ui/button";
import { OPEN_ROLE_SWITCHER_EVENT } from "@/lib/ui/role-switcher-event";
import { cn } from "@/lib/utils";

/**
 * Y3 (D-Y03): Account settings' "Change" beside "Default view" — opens the
 * role switcher in the header, where the default is set and removed. Styled
 * as a link; it is a button because it opens a dialog on this page.
 */
export function OpenRoleSwitcherButton({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_ROLE_SWITCHER_EVENT))}
      className={cn(buttonVariants({ variant: "link" }), "h-11 px-0 md:h-8", className)}
    >
      {children}
    </button>
  );
}
