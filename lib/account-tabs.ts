import { ROUTES, accountPath, type AccountOrigin } from "./routes.ts";

/**
 * Account's tabs (BUG9, note 44, D-BUG9-6; docs/04 §11.20) — their order, which
 * section stands in which, and their addresses. Pure, so `check:account` runs the
 * rules directly.
 *
 * Which of them a person has is decided on the server, per request
 * (`accountTabsFor`, lib/db/account-tabs.ts): a tab holds only that person's own
 * settings, so it opens nothing by itself.
 */
export const ACCOUNT_TABS = ["profile", "security", "family", "study", "teacher", "assistants", "signature", "premium", "app"] as const;
export type AccountTab = (typeof ACCOUNT_TABS)[number];

/** The tabs every signed-in person has. */
export const EVERYONES_TABS: readonly AccountTab[] = ["profile", "security", "assistants", "premium", "app"];

/**
 * The two tabs that are an offer until the person has the thing (UP1, D-UP1-7):
 * "Join as an assistant" and "Join as premium", then "Assistant roles" and
 * "Premium". Only the name changes: the tab, its address and its anchor stay.
 */
export const OFFER_TABS = { assistants: "joinAssistants", premium: "joinPremium" } as const satisfies Partial<Record<AccountTab, string>>;
export type OfferTab = keyof typeof OFFER_TABS;

/** The message key of a tab's name for this person (`Account.tabs`). */
export function accountTabLabel(tab: AccountTab, offers: readonly OfferTab[]): AccountTab | (typeof OFFER_TABS)[OfferTab] {
  return (tab === "assistants" || tab === "premium") && offers.includes(tab) ? OFFER_TABS[tab] : tab;
}

/**
 * Every section of the page by its anchor, and the tab it stands in; with two,
 * the first one the person has. `/account#premium` is in notifications, messages
 * and bookmarks from before the tabs, so **an anchor is never renamed or dropped**:
 * a section that moves changes its tab here.
 */
export const ACCOUNT_SECTIONS = {
  "phone-records": ["profile"],
  security: ["security"],
  family: ["family"],
  "study-details": ["study"],
  // A student's beside their studies, a parent's beside their children.
  "private-classes": ["study", "family"],
  "my-subject": ["teacher"],
  "teacher-history": ["teacher"],
  "assistant-roles": ["assistants"],
  signature: ["signature"],
  premium: ["premium"],
  "home-screen": ["app"],
  legal: ["app"],
} as const satisfies Record<string, readonly AccountTab[]>;
export type AccountSection = keyof typeof ACCOUNT_SECTIONS;

export function isAccountTab(value: unknown): value is AccountTab {
  return ACCOUNT_TABS.some((tab) => tab === value);
}

/** The tab a section stands in for this person; null when the anchor is unknown or the tab is not theirs. */
export function tabOfSection(section: string, tabs: readonly AccountTab[]): AccountTab | null {
  if (!Object.hasOwn(ACCOUNT_SECTIONS, section)) return null;
  const candidates: readonly AccountTab[] = ACCOUNT_SECTIONS[section as AccountSection];
  return candidates.find((tab) => tabs.includes(tab)) ?? null;
}

/**
 * What `?tab=` opens: the tab itself when it is theirs. `null` is "not theirs, or
 * no such tab": the page then goes to Profile, address and all.
 */
export function openAccountTab(asked: string | string[] | undefined, tabs: readonly AccountTab[]): AccountTab | null {
  if (asked === undefined) return "profile";
  return isAccountTab(asked) && tabs.includes(asked) ? asked : null;
}

/** A tab's address, in the shell it is opened from (`?from=`), at a section when one is named. Profile is the plain address. */
export function accountTabPath(tab: AccountTab, { from, section }: { from?: AccountOrigin; section?: AccountSection } = {}): string {
  const base = from ? accountPath(from) : ROUTES.account;
  const query = tab === "profile" ? base : `${base}${from ? "&" : "?"}tab=${tab}`;
  return section ? `${query}#${section}` : query;
}
