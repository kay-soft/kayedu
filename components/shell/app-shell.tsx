"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname } from "@/lib/i18n/navigation";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { KayEduLogo, PoweredByKayEdu } from "@/components/shared/kayedu-logo";
import { LocaleToggle } from "@/components/shared/locale-toggle";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { FullscreenToggle } from "@/components/shell/fullscreen-toggle";
import {
  BranchSwitcher,
  type BranchOption,
  type RollupOption,
} from "@/components/shell/branch-switcher";
import { ExperienceSwitcher } from "@/components/shell/experience-switcher";
import type { ExperienceSwitcherData } from "@/components/shell/experience-switcher-data";
import { NavItem } from "@/components/shell/nav-item";
import { NotificationBell } from "@/components/shell/notification-bell";
import { RollupNavItem } from "@/components/shell/rollup-nav-item";
import type { ShellNavItem } from "@/components/shell/nav";
import { SignOutButton } from "@/components/shell/sign-out-button";
import { UserMenu } from "@/components/shell/user-menu";
import { brandStyle } from "@/lib/brand-color";
import { DraftOwner } from "@/lib/client/form-draft";
import { activeNavHref } from "@/lib/nav-active";
import type { AccountOrigin } from "@/lib/routes";
import { hasFullscreenButton } from "@/lib/ui/fullscreen";
import { SIDEBAR_COLLAPSED_COOKIE } from "@/lib/ui/sidebar-cookie";
import { cn } from "@/lib/utils";

export type ShellBrand = {
  name: string;
  logoUrl: string | null;
  themeColor: string;
  /**
   * Y23 (D-Y23): the shell has no branch of its own, so its brand row is
   * KayEdu's logo (`KayEduLogo`). Set by `PLATFORM_BRAND` only; a branch's
   * brand leaves it off and keeps the branch's own logo, with "Powered by
   * KayEdu" at the foot of the sidebar.
   */
  platform?: boolean;
  /** AA14 (U2): a line under a branch's name — its opening hours today. Staff shell only; absent when none are set. */
  note?: string;
};

export type ShellUser = {
  /** AA3: whose form drafts this shell's pages keep (`DraftOwner`) — never shown. */
  id: string;
  name: string;
  email: string | null;
  initials: string;
  roleKey: string;
};

/**
 * What the header's branch switcher needs to render (docs/04 §11.1). Absent
 * for the experiences that have no branch scope of their own — a parent, a
 * platform admin — and for anyone with a single branch, where §11.1 says the
 * control is hidden entirely rather than disabled.
 */
export type ShellScope = {
  activeId: string | null;
  branches: BranchOption[];
  rollups: RollupOption[];
  /**
   * U7: the teacher portal's switcher — "All branches" (`activeId` null, the
   * default) above each branch, written to the teacher portal's own cookie.
   * Absent: the staff switcher (`kayedu_center`).
   */
  mode?: "center" | "teacher";
};

export type AppShellProps = {
  /**
   * Which experience this shell is — the user menu's Account settings link returns
   * into it (F2). The assistant shell (W7a) passes the hub hint: its frame needs
   * the route's teacher, so Account settings and the inbox open in the hub shell.
   */
  experience: AccountOrigin;
  nav: ShellNavItem[];
  brand: ShellBrand;
  user: ShellUser;
  /** Omitted for an experience with nothing to switch between. */
  scope?: ShellScope;
  /** W5 (D-W34): the role switcher's list. Omitted for a person with one experience. */
  experiences?: ExperienceSwitcherData;
  /** Nav hrefs shown disabled with a reason — "Whole Management" only. */
  disabledHrefs?: string[];
  /** Read server-side from the cookie, so the first paint is already correct. */
  defaultCollapsed: boolean;
  /** W1: the bell's count — server-rendered on every navigation, never polled. */
  unreadNotifications: number;
  /**
   * Y20 (D-Y20): a strip across the top of the app bar — support mode's red
   * banner. Part of the sticky header, so it never scrolls away.
   */
  banner?: ReactNode;
  children: ReactNode;
};

const COLLAPSED_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Consecutive items that share a `group` — each run gets one heading. */
function groupNav(nav: ShellNavItem[]) {
  const runs: { group: string | undefined; items: ShellNavItem[] }[] = [];
  for (const item of nav) {
    const last = runs[runs.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else runs.push({ group: item.group, items: [item] });
  }
  return runs;
}

function SidebarContent({
  nav,
  brand,
  user,
  collapsed,
  onNavigate,
  onClose,
  closeRef,
  disabledHrefs,
}: {
  nav: ShellNavItem[];
  brand: ShellBrand;
  user: ShellUser;
  /** Omitted entirely on the mobile drawer — a full-screen sheet has no rail. */
  collapsed?: boolean;
  onNavigate?: () => void;
  /** Drawer only: draws the close button on the brand row. */
  onClose?: () => void;
  /** Drawer only: the close button, focused when the drawer opens. */
  closeRef?: Ref<HTMLButtonElement>;
  /** Under "Whole Management": the operational pages shown disabled (docs/04 §11.1). */
  disabledHrefs?: string[];
}) {
  const pathname = usePathname();
  const tNav = useTranslations("Nav");
  const tGroups = useTranslations("NavGroups");
  const tRoles = useTranslations("Roles");
  const tShell = useTranslations("Shell");
  // Y1 (D-Y01): one active item — the longest matching href — so a root item
  // (`/parent`) is not lit on its sibling's route (`/parent/calendar`).
  const activeHref = activeNavHref(
    pathname,
    nav.map((item) => item.href),
  );

  return (
    <>
      <div
        className={cn(
          "flex min-h-17 items-center gap-3 border-b border-sidebar-border px-4 py-4",
          collapsed && "justify-center px-2",
          brand.platform && "py-3", // BUG9: the wide logo sets the row's height
        )}
      >
        {brand.platform ? (
          // Y23: no branch here — KayEdu's own logo, as wide as the sidebar (BUG9;
          // the icon on the rail). In the drawer the close button takes its share.
          collapsed ? (
            <KayEduLogo variant="mark" tone="dark" size="md" className="[--logo-h:3rem]" />
          ) : (
            <span className="flex min-w-0 flex-1 items-center">
              <KayEduLogo variant="horizontal" tone="dark" size="md" className="[--logo-h:6.25rem] [--logo-max:100%]" />
            </span>
          )
        ) : (
          <>
            {/* Logo when the centre has one, otherwise its real initial —
                `lib/initials.ts` explains why `name.charAt(0)` was wrong. */}
            <BrandAvatar
              name={brand.name}
              logoUrl={brand.logoUrl}
              themeColor={brand.themeColor}
              size="md"
              className="rounded-lg"
            />
            {collapsed ? null : (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-text-on-dark-strong">
                  {brand.name}
                </span>
                {brand.note ? <span className="block text-xs text-sidebar-foreground">{brand.note}</span> : null}
              </span>
            )}
          </>
        )}
        {onClose ? (
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={tShell("closeMenu")}
            className="-me-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-sidebar-foreground transition-ui focus-ring-inverse hover:bg-sidebar-accent active:bg-sidebar-accent/70"
          >
            <X className="size-5" aria-hidden />
          </button>
        ) : null}
      </div>

      <nav
        aria-label={tShell("primaryNav")}
        className="scrollbar-sidebar flex-1 overflow-y-auto overscroll-contain p-3"
      >
        <ul className="flex flex-col gap-1">
          {groupNav(nav).map((run, runIndex) => (
            <Fragment key={run.group ?? `ungrouped-${runIndex}`}>
              {/* A heading names a group of links; on the icon rail there is no
                  room for words, so a hairline marks the same boundary. */}
              {runIndex > 0 ? (
                run.group && !collapsed ? (
                  <li
                    role="presentation"
                    className="px-3 pt-4 pb-1 text-xs font-medium text-text-on-dark-muted"
                  >
                    {tGroups(run.group)}
                  </li>
                ) : (
                  <li
                    role="separator"
                    className="mx-3 my-2 border-t border-sidebar-border"
                  />
                )
              ) : null}
              {run.items.map((item) => (
                <li key={item.href}>
                  {disabledHrefs?.includes(item.href) ? (
                    <RollupNavItem
                      item={item}
                      label={tNav(item.labelKey)}
                      reason={tShell("rollupDisabledReason")}
                      collapsed={collapsed}
                    />
                  ) : (
                    <NavItem
                      item={item}
                      active={item.href === activeHref}
                      label={tNav(item.labelKey)}
                      collapsed={collapsed}
                      onNavigate={onNavigate}
                    />
                  )}
                </li>
              ))}
            </Fragment>
          ))}
        </ul>
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <div
          className={cn(
            "flex items-center gap-3 px-1 py-2",
            collapsed && "justify-center px-0",
          )}
        >
          <span
            aria-hidden
            title={collapsed ? user.name : undefined}
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-xs font-semibold text-sidebar-accent-foreground"
          >
            {user.initials}
          </span>
          {collapsed ? null : (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-text-on-dark-strong">
                {user.name}
              </span>
              <span className="block truncate text-xs text-text-on-dark-muted">
                {tRoles(user.roleKey)}
              </span>
            </span>
          )}
        </div>

        <SignOutButton collapsed={collapsed} />

        {/* Y23 (D-Y23): a branch's own sidebar keeps its logo; KayEdu is the
            small credit at the foot (the mark alone on the icon rail). */}
        {brand.platform ? null : (
          <div className={cn("mt-2 flex px-1", collapsed && "justify-center px-0")}>
            {collapsed ? (
              <span title={tShell("poweredBy")}>
                <KayEduLogo variant="mark" tone="dark" size="sm" className="[--logo-h:2rem]" />
              </span>
            ) : (
              <PoweredByKayEdu tone="dark" />
            )}
          </div>
        )}
      </div>
    </>
  );
}

export function AppShell({
  experience,
  nav,
  brand,
  user,
  scope,
  experiences,
  disabledHrefs,
  defaultCollapsed,
  unreadNotifications,
  banner,
  children,
}: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const tShell = useTranslations("Shell");
  const menuRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (!drawerOpen) {
      // Closing hands focus back to the button that opened the drawer — only
      // after it was actually open, never on the first render (docs/04 §14.3).
      if (wasOpen.current) menuRef.current?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    // The page behind is inert while the drawer is open, so the drawer must
    // close if the window grows into the desktop layout (docs/04 §14.3).
    const desktop = window.matchMedia("(min-width: 64rem)");
    const onDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    desktop.addEventListener("change", onDesktop);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      desktop.removeEventListener("change", onDesktop);
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    // A UI preference, not a security concern — written directly so the next
    // server render (a fresh tab, a reload) starts already collapsed, with
    // no expand-then-snap-shut flash (docs/02-architecture.md §14).
    document.cookie = `${SIDEBAR_COLLAPSED_COOKIE}=${next ? "1" : "0"}; path=/; max-age=${COLLAPSED_COOKIE_MAX_AGE}`;
  }

  return (
    // AA3 (docs/02 §9): the branch's colour, with what reads on it, in both themes.
    <div data-brand style={brandStyle(brand.themeColor)} className="min-h-dvh bg-canvas text-text-primary">
      {/* The first focusable thing on every page (docs/04 §14.3). */}
      <a
        href="#main"
        inert={drawerOpen}
        className="sr-only z-[60] rounded-lg bg-surface px-4 py-3 text-sm font-medium text-text-primary shadow-popover focus-ring focus:not-sr-only focus:fixed focus:start-3 focus:top-3"
      >
        {tShell("skipToContent")}
      </a>
      {/* Desktop sidebar — 240px, or a 72px icon rail when collapsed
          (docs/04 §5). */}
      <aside
        className={cn(
          "fixed inset-y-0 start-0 z-30 hidden flex-col bg-sidebar transition-[width] duration-(--motion-slow) ease-(--ease-out) lg:flex",
          collapsed ? "w-18" : "w-60",
        )}
      >
        <SidebarContent
          nav={nav}
          brand={brand}
          user={user}
          collapsed={collapsed}
          disabledHrefs={disabledHrefs}
        />
      </aside>

      {/* Below lg the sidebar becomes a drawer (docs/04 §6) — always
          expanded, since a full-screen sheet has no need for a rail. */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-sidebar/50 backdrop-blur-[1px] transition-opacity duration-(--motion-slow) ease-(--ease-out) lg:hidden",
          // Z16 (docs/04 §17.2): in over --motion-slow ease-out, out faster ease-in.
          drawerOpen ? "opacity-100" : "pointer-events-none opacity-0 duration-(--motion-base) ease-(--ease-in)",
        )}
        onClick={() => setDrawerOpen(false)}
        aria-hidden
      />
      <aside
        id="app-drawer"
        aria-label={tShell("primaryNav")}
        // `inert` while closed: off-screen links must not stay in the tab
        // order of every phone page (it had only been aria-hidden).
        inert={!drawerOpen}
        // A modal while open: everything behind it is inert (docs/04 §14.3).
        role={drawerOpen ? "dialog" : undefined}
        aria-modal={drawerOpen || undefined}
        className={cn(
          "fixed inset-y-0 start-0 z-50 flex w-72 max-w-[85vw] flex-col bg-sidebar lg:hidden",
          "transition-[translate] duration-(--motion-slow) ease-(--ease-out)",
          drawerOpen
            ? "translate-x-0 shadow-dialog"
            : "-translate-x-full rtl:translate-x-full duration-(--motion-base) ease-(--ease-in)",
        )}
      >
        <SidebarContent
          nav={nav}
          brand={brand}
          user={user}
          onNavigate={() => setDrawerOpen(false)}
          onClose={() => setDrawerOpen(false)}
          closeRef={closeRef}
          disabledHrefs={disabledHrefs}
        />
      </aside>

      <div
        // Tab must not walk out of an open drawer into the page under it.
        inert={drawerOpen}
        className={cn(
          "flex min-h-dvh flex-col transition-[padding] duration-(--motion-slow) ease-(--ease-out)",
          collapsed ? "lg:ps-18" : "lg:ps-60",
        )}
      >
        {/* The app bar (docs/04 §5): branch context on the start edge, account
            and language on the end edge, one baseline, real controls. */}
        <header className="sticky top-0 z-20 short:static border-b border-border bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
          {banner}
          {/* The start cluster (sidebar toggle, branch switcher) sits at the
              start edge of the main column, directly beside the sidebar, on
              the standard gutter. The end cluster still ends at the content's
              edge (`content-edge-end`), so past 1536px it does not run off to
              the screen's edge while the content stays centred. */}
          <div className="flex h-16 items-center gap-1 px-3 sm:gap-2 sm:px-6">
            <button
              ref={menuRef}
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={tShell("openMenu")}
              aria-controls="app-drawer"
              aria-expanded={drawerOpen}
              className="flex size-11 shrink-0 items-center justify-center rounded-lg text-text-secondary transition-ui focus-ring hover:bg-surface-hover active:bg-surface-active lg:hidden"
            >
              <Menu className="size-5" aria-hidden />
            </button>
            {/* From lg the same start-edge spot collapses the rail (docs/04
                §14.3). It used to sit beside Sign out, where one slip signed a
                receptionist out; on the brand row it cut the branch name. */}
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? tShell("expandSidebar") : tShell("collapseSidebar")}
              title={collapsed ? tShell("expandSidebar") : tShell("collapseSidebar")}
              aria-pressed={collapsed}
              className="hidden size-11 shrink-0 items-center justify-center rounded-lg text-text-secondary transition-ui focus-ring hover:bg-surface-hover active:bg-surface-active lg:flex"
            >
              {/* The panel flips edge with the reading direction (docs/04 §7):
                  collapsing always closes toward the start. */}
              {collapsed ? (
                <PanelLeftOpen className="size-5 rtl:-scale-x-100" aria-hidden />
              ) : (
                <PanelLeftClose className="size-5 rtl:-scale-x-100" aria-hidden />
              )}
            </button>

            {scope ? (
              <BranchSwitcher
                activeName={brand.name}
                activeLogoUrl={brand.logoUrl}
                activeThemeColor={brand.themeColor}
                activeId={scope.activeId}
                branches={scope.branches}
                rollups={scope.rollups}
                mode={scope.mode}
              />
            ) : null}

            {/* Below lg the sidebar's own branding is behind the drawer, so
                the bar carries the name (KayEdu's logo where there is no
                branch) — unless the switcher already does. */}
            {/* Z3 (D-Z03 item 2): the full name — it wraps to a second line and
                shrinks one step on a phone before anything is cut; an ellipsis
                (and the tooltip) only below 375px. */}
            <span
              className={cn(
                "flex min-w-0 flex-1 items-center text-sm font-semibold",
                scope && (scope.branches.length > 1 || scope.rollups.length > 0)
                  ? "hidden"
                  : "lg:hidden",
              )}
            >
              {brand.platform ? (
                // BUG9: it fills the bar. 46px wide, so it fits a phone beside five controls too.
                <KayEduLogo size="md" className="[--logo-h:3.5rem] max-sm:[--logo-max:6.5rem]" />
              ) : (
                <span
                  title={brand.name}
                  className="block min-w-0 text-xs leading-tight [overflow-wrap:anywhere] max-[374px]:truncate sm:text-sm"
                >
                  {brand.name}
                </span>
              )}
            </span>

            {/* AA3: five 44px targets on a phone (220px) — they touch there, and
                a 36px face in each keeps them apart to the eye. */}
            <div className="content-edge-end ms-auto flex items-center sm:gap-2">
              <LocaleToggle />
              <ThemeToggle />
              {hasFullscreenButton(user.roleKey) ? <FullscreenToggle /> : null}
              <NotificationBell unread={unreadNotifications} from={experience} />
              {/* Keyed by what is current: a switch closes the sheet, even when
                  the destination keeps this same layout (one branch to another). */}
              {experiences ? <ExperienceSwitcher key={experiences.current?.key ?? "none"} data={experiences} /> : null}
              <UserMenu user={user} experience={experience} />
            </div>
          </div>
        </header>

        <main id="main" tabIndex={-1} className="flex-1 p-4 outline-none sm:p-6">
          <div className="content-shell">
            <DraftOwner id={`${user.id}:${scope?.activeId ?? ""}`}>{children}</DraftOwner>
          </div>
        </main>
      </div>
    </div>
  );
}
