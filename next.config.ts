import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { contentSecurityPolicy } from "./lib/csp.ts";

/**
 * Security response headers (SEC-2a — SEC-28, SEC-68; docs/02-architecture.md
 * §13). Sent on every route. The Content-Security-Policy is **enforced** since
 * GO4 (D-GO4-2): this one is the static pages'; `proxy.ts` sends every other
 * page its own, with a nonce (lib/csp.ts).
 */
const securityHeaders: { key: string; value: string }[] = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "Content-Security-Policy", value: contentSecurityPolicy(null) },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The dev-tools badge sits over a phone-width bottom sheet's first row and takes the
  // click; the e2e suite runs its dev server with KAYEDU_E2E=1 (playwright.config.ts,
  // docs/staging.md §6). A normal `npm run dev` keeps it.
  ...(process.env.KAYEDU_E2E === "1" ? { devIndicators: false as const } : {}),
  experimental: {
    // Z1: Next's default ("security") makes `next dev` and `next build` stop on
    // an advisory notice under an agent, so every other start failed in the
    // Y-batch. Advisories are tracked with `npm audit` and upgraded on purpose
    // (docs/deploy-vercel.md §6) instead.
    agentUpgrade: false,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

const withNextIntl = createNextIntlPlugin("./lib/i18n/request.ts");

export default withNextIntl(nextConfig);
