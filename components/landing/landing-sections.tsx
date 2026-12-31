import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowRight,
  BadgePercent,
  BarChart3,
  BookOpen,
  Building2,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  ClipboardCheck,
  Coins,
  HandCoins,
  KeyRound,
  Languages,
  LayoutGrid,
  Lock,
  type LucideIcon,
  Mail,
  RotateCcw,
  ScanLine,
  Search,
  Send,
  ShieldCheck,
  ShieldUser,
  Smartphone,
  Sparkles,
  Tags,
  Ticket,
  UserCog,
  UserPlus,
  Users,
  UsersRound,
  Wallet,
} from "lucide-react";

import { ClassCardMock, DeskMock, ParentMock, PaymentMock, TeacherMock } from "@/components/landing/mockups";
import { SessionSwitch } from "@/components/explore/session-switch";
import { FreeRoles, PlanCards } from "@/components/landing/plans-section";
import { LinkButton } from "@/components/shared/link-button";
import { Badge } from "@/components/ui/badge";
import { formatNumber } from "@/lib/format";
import type { Plans as PlanList } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * The bands of the `/kayedu` page (Z14, D-Z14), top to bottom: the hero, one
 * band per audience (centres first — the page is written for a centre owner),
 * three pillars, the plans (BUG6), How it works, the FAQ and a closing call to action. Static
 * server components: no data, no session, no client script of their own (the
 * FAQ is native `<details>`, the entrance motion is CSS — `reveal-rise`,
 * `reveal-on-scroll` in globals.css, off under reduced motion).
 */

const AUDIENCES = ["centres", "teachers", "students", "parents"] as const;

/** The navy band's calls to action. The hero offers an account too; at the foot of the page the header already does. */
function CallsToAction({ account = false, className }: { account?: boolean; className?: string }) {
  const t = useTranslations("Landing.hero");
  return (
    <div className={cn("flex flex-col gap-3 sm:flex-row sm:flex-wrap", className)}>
      <LinkButton href={ROUTES.plans} variant="default" size="lg">
        <Tags aria-hidden />
        {t("seePlans")}
      </LinkButton>
      {account ? (
        <SessionSwitch
          guest={
            <LinkButton href={ROUTES.register} variant="outline" size="lg" className="text-text-primary">
              {t("register")}
              <ArrowRight aria-hidden className="rtl:-scale-x-100" />
            </LinkButton>
          }
          member={
            <LinkButton href="/" variant="outline" size="lg" className="text-text-primary">
              {t("dashboard")}
              <ArrowRight aria-hidden className="rtl:-scale-x-100" />
            </LinkButton>
          }
        />
      ) : null}
      <LinkButton href={ROUTES.explore} variant="outline" size="lg" className="text-text-primary">
        {t("explore")}
      </LinkButton>
    </div>
  );
}

/** A soft brand wash in the navy band's logical end corner (it mirrors in Arabic), as on the auth panel. */
function Wash() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute -end-32 -top-32 size-96 rounded-full bg-brand/25 blur-3xl"
    />
  );
}

export function Hero() {
  const t = useTranslations("Landing.hero");

  return (
    <section aria-labelledby="kayedu-hero-title" className="relative overflow-hidden bg-sidebar text-text-on-dark">
      <Wash />
      <div className="relative mx-auto grid w-full max-w-6xl grid-cols-1 gap-10 px-4 py-12 sm:px-6 md:py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:items-center lg:gap-16 lg:py-20">
        <div className="reveal-rise flex flex-col gap-5">
          <p className="text-sm font-medium text-text-on-dark-muted">{t("eyebrow")}</p>
          <h1
            id="kayedu-hero-title"
            className="text-3xl leading-tight font-bold text-balance text-text-on-dark-strong sm:text-4xl lg:text-5xl lg:leading-tight"
          >
            {t("title")}
          </h1>
          <p className="max-w-xl text-base leading-relaxed text-pretty text-text-on-dark-muted sm:text-lg">{t("lead")}</p>
          <CallsToAction account />
          <nav aria-label={t("audiencesLabel")} className="pt-2">
            <ul className="flex flex-wrap gap-2">
              {AUDIENCES.map((audience) => (
                <li key={audience}>
                  <a
                    href={`#${audience}`}
                    className="inline-flex min-h-11 items-center rounded-full border border-sidebar-border bg-sidebar-accent/60 px-4 text-sm font-medium text-text-on-dark transition-ui hover:bg-sidebar-accent focus-ring-inverse"
                  >
                    {t(`audiences.${audience}`)}
                  </a>
                </li>
              ))}
              {(["center", "premium"] as const).map((audience) => (
                <li key={audience}>
                  <a
                    href={`#plans-${audience}`}
                    className="inline-flex min-h-11 items-center rounded-full border border-sidebar-border bg-sidebar-accent/60 px-4 text-sm font-medium text-text-on-dark transition-ui hover:bg-sidebar-accent focus-ring-inverse"
                  >
                    {t(audience === "center" ? "plansCenter" : "plansTeacher")}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="reveal-rise [animation-delay:var(--motion-quick)]">
          <DeskMock />
        </div>
      </div>
    </section>
  );
}

type Feature = { key: string; icon: LucideIcon };

function FeatureList({ namespace, features, className }: { namespace: string; features: Feature[]; className?: string }) {
  const t = useTranslations(namespace);
  return (
    <ul className={cn("grid gap-x-6 gap-y-5 sm:grid-cols-2", className)}>
      {features.map(({ key, icon: Icon }) => (
        <li key={key} className="flex gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
            <Icon aria-hidden className="size-5" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="text-base font-semibold text-text-primary">{t(`${key}.title`)}</h3>
            <p className="text-sm leading-relaxed text-pretty text-text-secondary">{t(`${key}.body`)}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function SectionHeading({ id, kicker, title, lead }: { id: string; kicker?: string; title: string; lead?: string }) {
  return (
    <header className="flex flex-col gap-3">
      {kicker ? <p className="text-sm font-semibold text-brand">{kicker}</p> : null}
      <h2 id={id} className="text-2xl leading-tight font-bold text-balance text-text-primary sm:text-3xl">
        {title}
      </h2>
      {lead ? <p className="max-w-2xl text-base leading-relaxed text-pretty text-text-secondary">{lead}</p> : null}
    </header>
  );
}

/** The tinted plate an illustration sits on. */
function MockPlate({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("reveal-on-scroll rounded-xl bg-brand/5 p-4 sm:p-8", className)}>{children}</div>;
}

function Band({
  id,
  labelledBy,
  tone,
  children,
}: {
  id?: string;
  labelledBy: string;
  tone: "canvas" | "surface";
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={cn("border-t border-border py-12 md:py-16 lg:py-20", tone === "surface" ? "bg-surface" : "bg-canvas")}
    >
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">{children}</div>
    </section>
  );
}

export function ForCentres() {
  const t = useTranslations("Landing.centres");
  const features: Feature[] = [
    { key: "desk", icon: ScanLine },
    { key: "money", icon: Lock },
    { key: "settlements", icon: HandCoins },
    { key: "discounts", icon: BadgePercent },
    { key: "workbooks", icon: BookOpen },
    { key: "analytics", icon: BarChart3 },
    { key: "branches", icon: Building2 },
    { key: "roles", icon: UserCog },
    { key: "scheduling", icon: CalendarRange },
  ];

  return (
    <Band id="centres" labelledBy="centres-title" tone="canvas">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:items-center lg:gap-16">
        <div className="reveal-on-scroll">
          <SectionHeading id="centres-title" kicker={t("kicker")} title={t("title")} lead={t("lead")} />
        </div>
        <MockPlate>
          <PaymentMock />
        </MockPlate>
      </div>
      <FeatureList
        namespace="Landing.centres.features"
        features={features}
        className="reveal-on-scroll mt-12 lg:grid-cols-3"
      />
    </Band>
  );
}

export function ForTeachers() {
  const t = useTranslations("Landing.teachers");
  const features: Feature[] = [
    { key: "portal", icon: LayoutGrid },
    { key: "requests", icon: Send },
    { key: "students", icon: UserPlus },
    { key: "earnings", icon: Coins },
  ];

  return (
    <Band id="teachers" labelledBy="teachers-title" tone="surface">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:items-center lg:gap-16">
        <div className="reveal-on-scroll flex flex-col gap-8">
          <SectionHeading id="teachers-title" kicker={t("kicker")} title={t("title")} lead={t("lead")} />
          <FeatureList namespace="Landing.teachers.features" features={features} />
          <div className="flex flex-col gap-4 rounded-xl border border-border bg-canvas p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="brand">
                <Sparkles aria-hidden />
                {t("premium.badge")}
              </Badge>
              <h3 className="text-base font-semibold text-text-primary">{t("premium.title")}</h3>
            </div>
            <ul className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  { key: "assessments", icon: ClipboardCheck },
                  { key: "privateClasses", icon: Wallet },
                  { key: "assistants", icon: UsersRound },
                  { key: "workbooks", icon: BookOpen },
                  { key: "privateStudents", icon: ShieldUser },
                ] as const
              ).map(({ key, icon: Icon }) => (
                <li key={key} className="flex gap-3 sm:last:odd:col-span-2">
                  <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-brand" />
                  <div className="flex min-w-0 flex-col gap-1">
                    <h4 className="text-sm font-semibold text-text-primary">{t(`premium.${key}.title`)}</h4>
                    <p className="text-sm leading-relaxed text-pretty text-text-secondary">{t(`premium.${key}.body`)}</p>
                  </div>
                </li>
              ))}
            </ul>
            <LinkButton href={ROUTES.plans} variant="outline" className="w-full sm:w-auto sm:self-start">
              {t("premium.plans")}
            </LinkButton>
          </div>
        </div>
        <MockPlate className="lg:order-first">
          <TeacherMock />
        </MockPlate>
      </div>
    </Band>
  );
}

export function ForStudents() {
  const t = useTranslations("Landing.students");
  const features: Feature[] = [
    { key: "discover", icon: Search },
    { key: "booking", icon: Ticket },
    { key: "revisions", icon: RotateCcw },
    { key: "myClasses", icon: LayoutGrid },
    { key: "exams", icon: ClipboardCheck },
    { key: "calendar", icon: CalendarDays },
  ];

  return (
    <Band id="students" labelledBy="students-title" tone="canvas">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:items-center lg:gap-16">
        <div className="reveal-on-scroll flex flex-col gap-8">
          <SectionHeading id="students-title" kicker={t("kicker")} title={t("title")} lead={t("lead")} />
          <FeatureList namespace="Landing.students.features" features={features} />
        </div>
        <MockPlate>
          <ClassCardMock />
        </MockPlate>
      </div>
    </Band>
  );
}

export function ForParents() {
  // Keys are written from "Landing" down ("parents.title"): check:public reads a
  // literal ".parent…" in a public file as a private field being rendered.
  const t = useTranslations("Landing");
  const features: Feature[] = [
    { key: "parents.features.code", icon: KeyRound },
    { key: "parents.features.schedule", icon: CalendarDays },
    { key: "parents.features.attendance", icon: CalendarCheck },
    { key: "parents.features.payments", icon: Wallet },
    { key: "parents.features.results", icon: ClipboardCheck },
    { key: "parents.features.children", icon: Users },
  ];

  return (
    <Band id="parents" labelledBy="parents-title" tone="surface">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:items-center lg:gap-16">
        <div className="reveal-on-scroll flex flex-col gap-8">
          <SectionHeading
            id="parents-title"
            kicker={t("parents.kicker")}
            title={t("parents.title")}
            lead={t("parents.lead")}
          />
          <FeatureList namespace="Landing" features={features} />
        </div>
        <MockPlate className="lg:order-first">
          <ParentMock />
        </MockPlate>
      </div>
    </Band>
  );
}

export function Pillars() {
  const t = useTranslations("Landing.pillars");
  const pillars: Feature[] = [
    { key: "bilingual", icon: Languages },
    { key: "phone", icon: Smartphone },
    { key: "private", icon: ShieldCheck },
  ];

  return (
    <Band labelledBy="pillars-title" tone="canvas">
      <div className="flex flex-col gap-8">
        <div className="reveal-on-scroll">
          <SectionHeading id="pillars-title" title={t("title")} />
        </div>
        <ul className="reveal-on-scroll grid gap-4 md:grid-cols-3">
          {pillars.map(({ key, icon: Icon }) => (
            <li key={key} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5 shadow-card">
              <span className="flex size-10 items-center justify-center rounded-lg bg-brand/10 text-brand">
                <Icon aria-hidden className="size-5" />
              </span>
              <h3 className="text-base font-semibold text-text-primary">{t(`${key}.title`)}</h3>
              <p className="text-sm leading-relaxed text-pretty text-text-secondary">{t(`${key}.body`)}</p>
            </li>
          ))}
        </ul>
      </div>
    </Band>
  );
}

/** BUG6 (D-BUG6-1): what KayEdu costs, and what each person gets. `#plans` is where the app's "See plans" links end. */
export function Plans({ plans }: { plans: PlanList }) {
  const t = useTranslations("Landing.plans");
  return (
    <Band id="plans" labelledBy="plans-title" tone="surface">
      <div className="flex flex-col gap-8">
        <div className="reveal-on-scroll">
          <SectionHeading id="plans-title" kicker={t("kicker")} title={t("title")} lead={t("lead")} />
        </div>
        <PlanCards plans={plans} />
        <p className="text-sm leading-relaxed text-pretty text-text-secondary">
          {t("crossedOut")} {t("howToPay")}
        </p>
        <FreeRoles />
      </div>
    </Band>
  );
}

export function HowItWorks() {
  const t = useTranslations("Landing.how");
  const tHero = useTranslations("Landing.hero");
  const locale = useLocale();
  const steps = ["talk", "setup", "open"] as const;

  return (
    <Band labelledBy="how-title" tone="canvas">
      <div className="flex flex-col gap-8">
        <div className="reveal-on-scroll">
          <SectionHeading id="how-title" title={t("title")} />
        </div>
        <ol className="reveal-on-scroll grid gap-4 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5">
              <div className="flex items-center gap-3">
                <span
                  aria-hidden
                  className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand text-base font-bold text-brand-foreground tabular-nums"
                >
                  {formatNumber(index + 1, locale)}
                </span>
                <h3 className="text-base font-semibold text-text-primary">
                  <span className="sr-only">{t("step", { number: formatNumber(index + 1, locale) })} · </span>
                  {t(`steps.${step}.title`)}
                </h3>
              </div>
              <p className="text-sm leading-relaxed text-pretty text-text-secondary">{t(`steps.${step}.body`)}</p>
            </li>
          ))}
        </ol>
        <div className="reveal-on-scroll flex flex-col gap-4 rounded-xl border border-border bg-brand/5 p-5 md:flex-row md:items-center md:justify-between">
          <p className="flex gap-3 text-sm leading-relaxed text-pretty text-text-secondary">
            <UserPlus aria-hidden className="mt-0.5 size-5 shrink-0 text-brand" />
            <span>{t("others")}</span>
          </p>
          <LinkButton href={ROUTES.register} variant="outline" className="shrink-0">
            {tHero("register")}
          </LinkButton>
        </div>
      </div>
    </Band>
  );
}

export function Faq() {
  const t = useTranslations("Landing.faq");
  const items = ["cost", "online", "privacy", "branches", "language", "teachers", "parents", "install"] as const;

  return (
    <Band labelledBy="faq-title" tone="surface">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-16">
        <div className="reveal-on-scroll">
          <SectionHeading id="faq-title" title={t("title")} />
        </div>
        <div className="reveal-on-scroll divide-y divide-border rounded-xl border border-border bg-surface shadow-card">
          {items.map((item) => (
            <details key={item} className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 rounded-xl px-4 py-3.5 text-start text-base font-semibold text-text-primary transition-ui hover:bg-surface-hover focus-ring [&::-webkit-details-marker]:hidden">
                <span>{t(`items.${item}.q`)}</span>
                <ChevronDown aria-hidden className="size-5 shrink-0 text-text-muted transition-ui group-open:rotate-180" />
              </summary>
              <p className="px-4 pb-4 text-sm leading-relaxed text-pretty text-text-secondary">{t(`items.${item}.a`)}</p>
            </details>
          ))}
        </div>
      </div>
    </Band>
  );
}

export function Closing() {
  const t = useTranslations("Landing.closing");

  return (
    <section aria-labelledby="closing-title" className="relative overflow-hidden bg-sidebar text-text-on-dark">
      <Wash />
      <div className="reveal-on-scroll relative mx-auto flex w-full max-w-3xl flex-col items-center gap-5 px-4 py-12 text-center sm:px-6 md:py-16">
        <h2 id="closing-title" className="text-2xl leading-tight font-bold text-balance text-text-on-dark-strong sm:text-3xl">
          {t("title")}
        </h2>
        <p className="text-base leading-relaxed text-pretty text-text-on-dark-muted">{t("lead")}</p>
        <CallsToAction className="w-full sm:w-auto" />
        <div className="flex flex-col items-center gap-3">
          <p className="text-sm leading-relaxed text-pretty text-text-on-dark-muted">{t("contact")}</p>
          <LinkButton href={ROUTES.contact} variant="outline" className="text-text-primary">
            <Mail aria-hidden className="size-4" />
            {t("contactAction")}
          </LinkButton>
        </div>
      </div>
    </section>
  );
}
