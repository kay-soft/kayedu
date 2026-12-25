import type { ReactNode } from "react";

import { AuthFrame } from "@/components/shared/auth-frame";
import { LocaleToggle } from "@/components/shared/locale-toggle";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { AreaMessages } from "@/components/shell/area-messages";

/**
 * The two pages a restricted account reaches (Y19, D-Y19): "Your account is
 * suspended" and the forced password change. The signed-out frame, with the
 * language and light/dark toggles only — no bell (it reads the account's
 * notices), and neither toggle saves anything to the account (`persist={false}`).
 */
export default function RestrictedLayout({ children }: { children: ReactNode }) {
  return (
    <AreaMessages area="restricted">
      <AuthFrame
        headerEnd={
          <>
            <LocaleToggle persist={false} />
            <ThemeToggle persist={false} />
          </>
        }
      >
        {children}
      </AuthFrame>
    </AreaMessages>
  );
}
