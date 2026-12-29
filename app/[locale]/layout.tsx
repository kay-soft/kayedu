import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { Cairo, Geist_Mono } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getMessages, getTimeZone, getTranslations, setRequestLocale } from "next-intl/server";
import { UiDirection } from "@/components/shell/ui-direction";
import { Toaster } from "@/components/ui/toast";
import { AccessNoticeToasts } from "@/components/shell/access-notice-toasts";
import { HomeScreenWatcher } from "@/components/shell/home-screen-watcher";
import { NavigationProgress } from "@/components/shared/navigation-progress";
import { RootMessages } from "@/components/shell/message-scope";
import { NavigationTrail } from "@/components/shell/navigation-trail";
import { ThemeScript } from "@/components/shell/theme-script";
import { UnsavedFormsWatcher } from "@/components/shell/unsaved-forms-watcher";
import { appOrigin } from "@/lib/app-origin";
import { noIndexDemo } from "@/lib/auth/auth-config";
import { CLIENT_MESSAGES } from "@/lib/i18n/client-messages";
import { pickMessages } from "@/lib/i18n/pick-messages";
import { routing } from "@/lib/i18n/routing";
import { OneTimeWindowHost } from "@/lib/ui/one-time-window";
import { manifestPath } from "@/lib/web-manifest";
import "../globals.css";

const cairo = Cairo({
  variable: "--font-sans",
  subsets: ["arabic", "latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * A page's own `title` reads "<title> · KayEdu" (the public Explore pages set
 * one each, F5). While the demo override is set, every page carries
 * `noindex, nofollow` (`noIndexDemo`, removed at M20).
 */
export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const known = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: known, namespace: "Shell" });
  // Z1 (D-Z01): through `appOrigin`, which never throws — a raw `new URL()` of
  // a scheme-less NEXT_PUBLIC_APP_URL failed every page's metadata on Vercel.
  const origin = appOrigin();
  return {
    // Y23 (D-Y23): the brand files are Next's file conventions in `app/`
    // (icon.png, apple-icon.png, favicon.ico, opengraph-image.png). The share
    // image's URL is absolute, so it needs the real origin where one is set.
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    title: { default: "KayEdu", template: "%s · KayEdu" },
    description: "KayEdu — multi-tenant education center management",
    openGraph: { siteName: "KayEdu", type: "website" },
    // BUG9 (note 43): "Add to home screen", under KayEdu's name in the page's language.
    manifest: manifestPath(known),
    appleWebApp: { capable: true, title: t("productName"), statusBarStyle: "default" },
    ...(noIndexDemo() ? { robots: { index: false, follow: false } } : {}),
  };
}

// The mobile browser's chrome takes the canvas colour (--bg-canvas), so the
// page and the bar above it read as one surface (DES).
export const viewport: Viewport = {
  // AA3 (D-AA3-12): light until someone picks; `applyTheme` repaints the bar for
  // a dark pick (the --bg-canvas of the light theme, which Next needs as a literal).
  themeColor: "#f5f6f8",
  colorScheme: "light",
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function RootLayout({
  children,
  params,
}: LayoutProps<"/[locale]">) {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  // Z14 (D-Z14): the locale comes from the URL, not a request header, so a
  // page that also sets it (the static `/kayedu`) can be prerendered. Every
  // other page still reads its session and renders per request.
  setRequestLocale(locale);

  // GO4 (D-GO4-7): only what every page's browser components say; each area's
  // layout adds its own (`AreaMessages`). Server pages read the whole file.
  const messages = pickMessages(await getMessages(), CLIENT_MESSAGES.root);
  const dir = locale === "ar" ? "rtl" : "ltr";

  return (
    <html
      lang={locale}
      dir={dir}
      className={`${cairo.variable} ${geistMono.variable} h-full antialiased`}
      // AA3: `ThemeScript` adds `dark` before React hydrates this element.
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col">
        <RootMessages locale={locale} timeZone={await getTimeZone()} messages={messages}>
          <UiDirection direction={dir}>
            <ThemeScript />
            {/* AA3 (docs/02 §8): drafts and the unsaved-changes question. */}
            <UnsavedFormsWatcher />
            {/* BUG9: keeps the browser's install window for Account → App. */}
            <HomeScreenWatcher />
            {children}
            {/* One toast layer for every experience (docs/04 §14.2). */}
            <Toaster />
            {/* BUG3: a code that is shown once, beside whatever page made it. */}
            <OneTimeWindowHost />
            {/* Y2 (D-Y02): "your access changed" — toasted on the next click. */}
            <AccessNoticeToasts />
            {/* UI1: a thin line while the next page is on its way. */}
            <NavigationProgress />
            {/* AA1 (D-AA1): where the person came from, for the one Back control. */}
            <Suspense fallback={null}>
              <NavigationTrail />
            </Suspense>
          </UiDirection>
        </RootMessages>
      </body>
    </html>
  );
}
