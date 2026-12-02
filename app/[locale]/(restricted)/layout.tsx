import type { ReactNode } from "react";

import { AuthFrame } from "@/components/shared/auth-frame";
import { LocaleToggle } from "@/components/shared/locale-toggle";

/**
 * The two pages a restricted account reaches (Y19, D-Y19): "Your account is
 * suspended" and the forced password change. The signed-out frame, with the
 * language toggle only — no bell (it reads the account's notices) and the
 * toggle saves nothing to the account (`persist={false}`).
 */
export default function RestrictedLayout({ children }: { children: ReactNode }) {
  return <AuthFrame headerEnd={<LocaleToggle persist={false} />}>{children}</AuthFrame>;
}
