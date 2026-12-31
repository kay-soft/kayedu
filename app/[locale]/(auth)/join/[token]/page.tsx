import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { AuthCard } from "@/components/shared/auth-card";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { WorkspaceDot } from "@/components/shared/workspace-dot";
import { BranchClassJoin } from "@/app/[locale]/(auth)/join/[token]/branch-class-join";
import { JoinLinkForm, type JoinLinkSessionOption } from "@/components/workspaces/join-link-form";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { isBranchJoinToken } from "@/lib/db/private-join-links";
import { previewJoinLink } from "@/lib/db/workspace-join-links";
import { formatDate, formatMoney, formatTimeRange } from "@/lib/format";
import { displayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("JoinLink");
  return { title: t("title") };
}

/**
 * `/[locale]/join/<token>` (AA10, T33, D-AA10-6 … D-AA10-9; docs/04 §11.63) —
 * a premium teacher's registration link to one workspace class or session.
 *
 * - **Signed out:** Sign in / Create an account, both returning here
 *   (`next=/join/<token>`), so the link survives the round trip.
 * - **Signed in:** the preview — the workspace (its colour), its teacher, the
 *   class or session, its times and price — read by `previewJoinLink`, which
 *   writes nothing (the open counts against the account's limit). A session
 *   link offers **Register**; a class link **Enroll in the class** or **Just
 *   this one session** (one of its next sessions). Nothing is written before
 *   Register (`registerThroughLinkAction`).
 *
 * No money is taken here: the student pays at the session, as today.
 *
 * ADD6: a link to a teacher's class **at a branch** opens at the same address
 * and shows its own page (`BranchClassJoin`).
 */
export default async function JoinLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = await getLocale();
  const user = await getCurrentUser();
  const t = await getTranslations("JoinLink");
  const tErrors = await getTranslations("JoinLink.errors");
  const tDays = await getTranslations("Classes");
  const next = `?next=${encodeURIComponent(ROUTES.joinLink(token))}`;

  if (!user) {
    return (
      <AuthCard title={t("title")} description={t("signedOutDescription")}>
        <div className="flex flex-col gap-3">
          <LinkButton href={`${ROUTES.login}${next}`} className="w-full">
            {t("signIn")}
          </LinkButton>
          <LinkButton href={`${ROUTES.register}${next}`} variant="outline" className="w-full">
            {t("register")}
          </LinkButton>
          <p className="text-xs text-text-muted">{t("signedOutHint")}</p>
        </div>
      </AuthCard>
    );
  }

  if (await isBranchJoinToken(prisma, token)) return <BranchClassJoin user={user} token={token} />;

  const preview = await previewJoinLink(prisma, { userId: user.id, token, locale });
  if (!preview.ok) {
    return (
      <AuthCard title={t("title")}>
        <div className="flex flex-col gap-4">
          <FormMessage>{tErrors(preview.error)}</FormMessage>
          <LinkButton href={ROUTES.selectCenter} variant="ghost" className="w-full text-text-secondary">
            {t("backToHub")}
          </LinkButton>
        </div>
      </AuthCard>
    );
  }

  const name = sessionDisplayName(locale, {
    title: preview.labels.title,
    subject: preview.labels.subject,
    grade: preview.labels.grade,
    educationSystem: preview.labels.educationSystem,
    classGroup: null,
  });
  const dayNames = tDays.raw("dayNames") as string[];
  const facts: { label: string; value: string }[] = [];
  let sessions: JoinLinkSessionOption[] = [];
  if (preview.kind === "session") {
    facts.push(
      { label: t("fields.date"), value: formatDate(preview.session.date, locale) },
      { label: t("fields.time"), value: formatTimeRange(preview.session.startTime, preview.session.endTime, locale) },
    );
  } else {
    facts.push({
      label: t("fields.period"),
      value: t("period", { start: formatDate(preview.classGroup.startDate, locale), end: formatDate(preview.classGroup.endDate, locale) }),
    });
    if (preview.classGroup.slots.length > 0) {
      facts.push({
        label: t("fields.weekly"),
        value: preview.classGroup.slots
          .map((slot) => `${dayNames[slot.dayOfWeek] ?? ""} ${formatTimeRange(slot.startTime, slot.endTime, locale)}`)
          .join(" · "),
      });
    }
    sessions = preview.sessions.map((session) => ({
      id: session.id,
      label: `${formatDate(session.date, locale)} · ${formatTimeRange(session.startTime, session.endTime, locale)}`,
      booked: session.booked,
    }));
  }
  facts.push({ label: t("fields.price"), value: t("priceValue", { price: formatMoney(preview.price, locale) }) });

  return (
    <AuthCard title={preview.kind === "session" ? t("sessionTitle") : t("classTitle")} description={t("description")}>
      <div className="flex flex-col gap-5">
        <p className="text-sm text-text-secondary">{t("signedInAs", { name: displayName(user, locale) })}</p>
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle p-4">
          <p className="break-words text-base font-semibold text-text-primary">{name}</p>
          <p className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
            <WorkspaceDot color={preview.workspaceColor} />
            <span className="font-medium text-text-primary">{preview.workspaceName}</span>
            {preview.teacherName ? <span>· {t("withTeacher", { teacher: preview.teacherName })}</span> : null}
          </p>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {facts.map((fact) => (
              <div key={fact.label} className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-xs font-medium text-text-secondary">{fact.label}</dt>
                <dd className="min-w-0 break-words text-sm text-text-primary">{fact.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-text-muted">{t("payAtSession")}</p>
        </div>
        <JoinLinkForm
          token={token}
          kind={preview.kind}
          alreadyEnrolled={preview.alreadyEnrolled}
          alreadyBooked={preview.kind === "session" ? preview.alreadyBooked : false}
          sessions={sessions}
        />
        <LinkButton href={ROUTES.selectCenter} variant="ghost" className="w-full text-text-secondary">
          {t("backToHub")}
        </LinkButton>
      </div>
    </AuthCard>
  );
}
