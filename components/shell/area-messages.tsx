import type { ReactNode } from "react";
import { getMessages } from "next-intl/server";

import { MessageScope } from "@/components/shell/message-scope";
import { CLIENT_MESSAGES, type MessageArea } from "@/lib/i18n/client-messages";
import { pickMessages } from "@/lib/i18n/pick-messages";

/**
 * Sends an area's message groups to its browser components, on top of what the
 * layouts above already sent (GO4, D-GO4-7). Every area's layout wraps
 * everything it renders in this one.
 */
export async function AreaMessages({ area, children }: { area: MessageArea; children: ReactNode }) {
  const names = CLIENT_MESSAGES[area];
  if (names.length === 0) return children;
  return <MessageScope messages={pickMessages(await getMessages(), names)}>{children}</MessageScope>;
}
