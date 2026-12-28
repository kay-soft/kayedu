// Relative imports only: `npm run check:security` and `check:admin` run this
// rule outside Next.
import { LEGAL, mustAcceptTerms, type LegalFacts } from "../legal.ts";
import { ROUTES } from "../routes.ts";

/**
 * **What an account may reach right now (Y19, D-Y19).** Two platform-admin
 * states take over every request of an account:
 * - **suspended** — a ban (`User.bannedAt`): every request lands on "Your
 *   account is suspended" with the reason and "Contact KayEdu"; no data, no
 *   actions, until a platform admin unbans it;
 * - **mustChangePassword** — a temporary password was set: every request
 *   lands on the forced change screen until a new password is chosen.
 *
 * A ban wins over a forced change (a banned person changes nothing). The one
 * rule, read by `getAppIdentity` (`lib/auth/session.ts` — every page, Server
 * Action and route handler) and by the proxy (`lib/supabase/proxy.ts` — page
 * requests, public pages included). Only the two pages below, Sign out and
 * the forced change's own action read an account without it.
 */
export type AccountRestriction = "suspended" | "mustChangePassword";

export type AccountStatusFields = { bannedAt: Date | null; mustChangePassword: boolean };

export function accountRestriction(user: AccountStatusFields | null | undefined): AccountRestriction | null {
  if (!user) return null;
  if (user.bannedAt) return "suspended";
  if (user.mustChangePassword) return "mustChangePassword";
  return null;
}

/** The one page a restricted account may open (locale-less). */
export function restrictedPath(restriction: AccountRestriction): string {
  return restriction === "suspended" ? ROUTES.accountSuspended : ROUTES.changePassword;
}

/**
 * Paths a restricted account still passes through without being redirected
 * (locale-less): its own page, the sign-in page it is sent to after signing
 * out, and the auth route handlers (the cut-off's sign-out, email confirm).
 */
export function isRestrictionExempt(path: string, restriction: AccountRestriction): boolean {
  const own = restrictedPath(restriction);
  return (
    path === own ||
    path === ROUTES.login ||
    path.startsWith(`${ROUTES.sessionEnded}`) ||
    path.startsWith(`${ROUTES.authConfirm}`)
  );
}

/** Pages a person who has not agreed yet still opens: the question itself, the two texts, how to write to KayEdu, and the way out. */
const TERMS_EXEMPT: readonly string[] = [ROUTES.acceptTerms, ROUTES.terms, ROUTES.privacy, ROUTES.contact, ROUTES.login];

/**
 * GO1 (D-GO1-5): where a **page visit** goes when a new final version of the
 * Terms and the Privacy Policy waits for this person's answer, or null. It is a
 * question, not a restriction: only the proxy asks it, on a page they open —
 * never on a Server Action, so a form already open still saves, and nothing in
 * `getAppIdentity` depends on it. Never while the text is a draft.
 */
export function termsQuestionPath(
  user: { termsVersion: string | null } | null | undefined,
  path: string,
  legal: Pick<LegalFacts, "status" | "version"> = LEGAL,
): string | null {
  if (!mustAcceptTerms(user, legal)) return null;
  if (TERMS_EXEMPT.includes(path) || path.startsWith("/auth/")) return null;
  return ROUTES.acceptTerms;
}
