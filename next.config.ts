import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

/**
 * Security response headers (SEC-2a — SEC-28, SEC-68; docs/02-architecture.md
 * §13). Sent on every route.
 *
 * The Content-Security-Policy ships **Report-Only** first: Next's inline
 * bootstrap scripts and next-intl need a nonce-based policy before it can be
 * enforced without breaking the app. Enforcing it is backlog entry
 * "Enforce the Content-Security-Policy" (docs/05-phase-2-backlog.md). The
 * framing, sniffing, referrer and device-permission headers are enforced now.
 */
const supabaseOrigin = (() => {
  try {
    return process.env.NEXT_PUBLIC_SUPABASE_URL
      ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin
      : "";
  } catch {
    return "";
  }
})();

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
  // Z2: a private image is delivered by Cloudinary's signed download endpoint
  // (api.cloudinary.com), never res.cloudinary.com — only the host in use.
  `img-src 'self' data: blob: ${supabaseOrigin} https://api.cloudinary.com`.replace(/\s+/g, " ").trim(),
  `connect-src 'self' ${supabaseOrigin}`.trim(),
  // GO2: Cloudflare Turnstile's script and frame — used only with its keys set.
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "frame-src 'self' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
].join("; ");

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
  { key: "Content-Security-Policy-Report-Only", value: contentSecurityPolicy },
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
