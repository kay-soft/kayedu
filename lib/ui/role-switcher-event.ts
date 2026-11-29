/**
 * Y3 (D-Y03): Account settings' "Change" next to "Default view" opens the role
 * switcher in the header. A window event, so the page needs no handle on the
 * shell: the switcher listens and opens itself from its own trigger. A
 * constant in a plain module (no `"use client"`), read by both sides.
 */
export const OPEN_ROLE_SWITCHER_EVENT = "kayedu:open-role-switcher";
