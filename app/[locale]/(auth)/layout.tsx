import type { ReactNode } from "react";

import { AuthFrame } from "@/components/shared/auth-frame";
import { LocaleToggle } from "@/components/shared/locale-toggle";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { AreaMessages } from "@/components/shell/area-messages";
import { HubBell } from "@/components/shell/hub-bell";

/** The signed-out shell (docs/04-design-system.md §5 "Auth layout") — `AuthFrame`. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <AreaMessages area="auth">
      <AuthFrame
        headerEnd={
          <>
            <LocaleToggle />
            <ThemeToggle />
            {/* W1: the hub's bell — rendered only for a signed-in person. */}
            <HubBell />
          </>
        }
      >
        {children}
      </AuthFrame>
    </AreaMessages>
  );
}
