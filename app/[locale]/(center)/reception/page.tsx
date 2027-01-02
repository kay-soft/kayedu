import { CalendarPlus, SearchX, Zap } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { AddStudentDialog } from "@/app/[locale]/(center)/students/add-student-dialog";
import { CheckInForm } from "@/app/[locale]/(center)/reception/checkin-form";
import { RECEPTION_SEARCH_INPUT_ID } from "@/app/[locale]/(center)/reception/constants";
import { ReceiptDialog } from "@/app/[locale]/(center)/reception/receipt-dialog";
import { ReceptionSearch } from "@/app/[locale]/(center)/reception/reception-search";
import {
  RecentCheckIns,
  type RecentCheckInRow,
} from "@/app/[locale]/(center)/reception/recent-check-ins";
import { SessionBanner } from "@/app/[locale]/(center)/reception/session-banner";
import { SessionCards } from "@/app/[locale]/(center)/reception/session-cards";
import { SessionCheckIn } from "@/app/[locale]/(center)/reception/session-check-in";
import { loadSessionReceiptView } from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { SessionReceipt } from "@/app/[locale]/(center)/sessions/[id]/session-receipt";
import { SessionReceiptShort } from "@/app/[locale]/(center)/sessions/[id]/session-receipt-short";
import { BranchWorkbookScope } from "@/app/[locale]/(center)/workbooks/branch-workbook-scope";
import { DeskSellButton } from "@/components/workbooks/workbook-dialogs";
import { EmptyState } from "@/components/shared/empty-state";
import { Ltr } from "@/components/shared/ltr";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { ReceiptTabs } from "@/components/shared/receipt-tabs";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { moneyReadOnly } from "@/lib/auth/support";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import {
  loadDeskPeople,
  loadReceptionSessions,
  openSessionsForStudent,
  recentCheckIns,
  validateReceptionSession,
  toReceptionStudents,
} from "@/lib/db/reception";
import { scoped } from "@/lib/db/scoped";
import { offeredWorkbooksBySession, workbookOffers } from "@/lib/db/session-workbooks";
import { workbookFigures } from "@/lib/db/workbooks";
import { buyerRuleValue } from "@/lib/validation/workbooks";
import { formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { centerIdsMatch, parseScannedStudentInput } from "@/lib/id-card";
import { Link, redirect } from "@/lib/i18n/navigation";
import { newStudentOptions, type NewStudentStudy } from "@/lib/new-student-prefill";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { localDisplayName } from "@/lib/person-name";
import type { StudentFacts } from "@/lib/student-facts";

/**
 * Reception Desk (spec §4.1 item 8, reworked in R7): **Find a student** is a
 * full-width block at the top — search by code/name/phone or scan an ID-card
 * QR — and **Today's sessions** sit below it as cards, never beside it.
 *
 * Two modes, one input:
 * - *Plain*: the search box is a GET form (the scan is its own submit, parsed
 *   by `lib/id-card.ts`'s `parseScannedStudentInput`); a found student gets
 *   the check-in form, offering only today's sessions that are still open,
 *   each labelled "name · teacher · time".
 * - *Session mode* (`?session=<id>`): staff pick one of today's sessions
 *   first and every scan or typed student goes to a confirm panel for that
 *   session. Under the search are the people of that session (UP2), and a press
 *   on one opens the same panel. The id in the URL is untrusted — it is re-validated here on every
 *   request (`validateReceptionSession`) and an invalid one leaves session
 *   mode with a notice.
 *
 * Finding a session outside today is the "add-session shortcut" — a link to
 * the full Sessions dashboard. (R4: a class's sessions exist for its whole
 * period; changing them is a Manager/Owner class edit, not something Reception
 * runs.) Ending a session reuses R2's `EndSessionButton` →
 * `endSessionAction`, and the receipt is R2's `SessionReceipt`. AA6 (T21): a
 * live card also has **Overtime** (`session.hours.change`) — its end moved on the
 * same session, and its branch cut for today. AA8 (T25): **Sell**
 * (`workbook.sell`) sells a code card or a workbook to a student or a
 * walk-in, with no session — the Sell dialog with every product on hand.
 */
export default async function ReceptionPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    studentId?: string;
    /** D-BUG3-13 — the desk's own form has just registered this student. */
    registered?: string;
    session?: string;
    receipt?: string;
    notice?: string;
  }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "reception.use");

  const { q, studentId, registered, session: sessionParam, receipt: receiptParam, notice } = await searchParams;
  const query = (q ?? "").trim();

  const db = scoped(ctx);
  const centerId = ctx.center.id;
  const locale = await getLocale();
  const t = await getTranslations("Reception");
  const tCommon = await getTranslations("Settings.common");

  const now = new Date();
  const timeZone = ctx.settings?.timezone ?? DEFAULT_TIMEZONE;
  const permissions = {
    checkIn: ctxCan(ctx, "attendance.record"),
    end: ctxCan(ctx, "session.close"),
    // AA6 (T21) — Overtime; its cut and "Void all" are money, so not in support mode.
    hours: ctxCan(ctx, "session.hours.change")
      ? { cut: !moneyReadOnly(ctx), voidPayments: ctxCan(ctx, "payment.void") && !moneyReadOnly(ctx) }
      : null,
  };

  // AA8 (T25, D-AA8-7) — the desk's Sell: every product that can be sold now.
  const canSellProducts = ctxCan(ctx, "workbook.sell") && !moneyReadOnly(ctx);
  const [cards, grades, systems, paymentMethods, products] = await Promise.all([
    loadReceptionSessions(prisma, { centerId, locale, timeZone, now, permissions }),
    db.grades.list(),
    db.educationSystems.list(),
    // R1: the centre's own active methods — a deactivated one never reaches
    // the picker (the action re-checks "this centre, active" regardless).
    db.paymentMethods.listActive(),
    canSellProducts ? db.workbooks.list({ active: true }) : Promise.resolve([]),
  ]);
  const productFigures = await workbookFigures(prisma, centerId, products.map((book) => book.id));
  const sellChoices = products
    .map((book) => ({
      id: book.id,
      title: book.title,
      unitPrice: book.price,
      onHand: productFigures.get(book.id)?.onHand ?? 0,
      buyerRule: buyerRuleValue(book.buyerRule),
      kind: book.kind,
    }))
    .filter((choice) => choice.onHand > 0)
    // Code cards first: the desk is where they are sold (T25).
    .sort((a, b) => Number(b.kind === "CODE") - Number(a.kind === "CODE"));

  // Session mode: the id in the URL is untrusted input, re-validated on every
  // request — same centre, today in the centre's timezone, not cancelled,
  // rescheduled or closed, and the signed-in role may check students in.
  let attending: (typeof cards)[number] | null = null;
  // BUG3 — a student registered for this session starts with its grade and system.
  let attendingStudy: NewStudentStudy | undefined;
  let attendingSession: Parameters<typeof loadDeskPeople>[1]["session"] | null = null;
  if (sessionParam) {
    const check = await validateReceptionSession(prisma, {
      centerId,
      sessionId: sessionParam,
      timeZone,
      now,
    });
    attending = check.ok ? (cards.find((card) => card.id === sessionParam && card.canAttend) ?? null) : null;
    if (check.ok) {
      attendingSession = check.session;
      attendingStudy = { gradeId: check.session.gradeId, educationSystemId: check.session.educationSystemId };
    }
    if (!attending) {
      // Silently out of session mode, with a notice (and the receipt, if one was asked for).
      redirect({
        href: `${ROUTES.centerReception}?notice=sessionUnavailable${
          receiptParam ? `&receipt=${encodeURIComponent(receiptParam)}` : ""
        }`,
        locale,
      });
    }
  }
  const attendingId = attending?.id ?? null;
  // Y11 (D-Y11) — a payment's discount line: the session's own discount
  // pre-filled, and (`payment.discount`) this student's own. A free session has none.
  const canDiscount = ctxCan(ctx, "payment.discount");
  const discountSetup = (card: (typeof cards)[number]) =>
    card.price > 0
      ? { sessionId: card.id, sessionDiscount: card.discount, stamp: card.discountStamp, canDiscount }
      : undefined;

  // ── Plain mode: resolve what was scanned or typed ──────────────────────────
  let selectedStudent:
    | { id: string; name: string; code: string; facts: StudentFacts }
    | null = null;
  let scanProblem: "otherBranch" | "unreadable" | "notFound" | "inactive" | null = null;
  let results: { studentProfileId: string; name: string; studentCode: string }[] = [];

  const parsed = !attending && query.length > 0 ? parseScannedStudentInput(query) : null;
  if (!attending) {
    type FoundStudent = NonNullable<Awaited<ReturnType<typeof db.students.findByCode>>>;
    let found: FoundStudent | null = null;

    const runSearch = async (text: string) =>
      (
        await db.students.search({
          query: text,
          where: { active: true },
          take: 8,
        })
      ).map((profile) => ({
        studentProfileId: profile.id,
        name: localDisplayName(profile, profile.user, locale),
        studentCode: profile.studentCode,
      }));

    if (parsed?.kind === "payload") {
      // A card issued by another centre is refused on its centre id alone.
      if (centerIdsMatch(parsed.centerId, centerId)) {
        found = await db.students.findByCode(parsed.studentCode);
        if (!found) scanProblem = "notFound";
      } else {
        scanProblem = "otherBranch";
      }
    } else if (parsed?.kind === "code") {
      found = await db.students.findByCode(parsed.studentCode);
      if (!found) results = await runSearch(query);
    } else if (parsed?.kind === "unreadable") {
      scanProblem = "unreadable";
    } else if (parsed?.kind === "text") {
      results = await runSearch(parsed.text);
    }

    if (found && !found.active) {
      scanProblem = "inactive";
      found = null;
    }

    const picked = found ?? (studentId && !scanProblem ? await db.students.findDetailById(studentId) : null);
    if (picked) [selectedStudent] = await toReceptionStudents(prisma, centerId, [picked], locale);
  }

  const studentSessions = selectedStudent
    ? await openSessionsForStudent(prisma, {
        centerId,
        studentProfileId: selectedStudent.id,
        cards,
      })
    : null;

  // Y14 (D-Y14) — the "Bought <title>" rows: the workbooks each session on
  // offer here sells, for a role holding workbook.sell and payment.record.
  const canSellWorkbooks = ctxCan(ctx, "workbook.sell") && ctxCan(ctx, "payment.record");
  const offeredBySession = canSellWorkbooks
    ? await offeredWorkbooksBySession(prisma, centerId, [
        ...(attending ? [attending.id] : []),
        ...(studentSessions?.options.map((card) => card.id) ?? []),
      ])
    : new Map();

  // Session mode: the last few check-ins on the selected session.
  // UP2: and everybody the session is for.
  const [recent, people] =
    attending && attendingSession
      ? await Promise.all([
          recentCheckIns(prisma, { centerId, sessionId: attending.id, locale }),
          loadDeskPeople(prisma, { centerId, session: attendingSession, timeZone, locale }),
        ])
      : [[], null];
  const recentRows: RecentCheckInRow[] = await Promise.all(
    recent.map(async (row) => ({
      id: row.id,
      studentName: row.studentName,
      studentCode: row.studentCode,
      status: row.status,
      recordedAt: row.recordedAt,
      discount: row.discount,
    })),
  );

  // A closed session's receipt in the shared dialog — only for a card on
  // today's list that is closed (the URL is untrusted here too).
  const receiptCard = receiptParam
    ? cards.find((card) => card.id === receiptParam && card.canViewReceipt)
    : undefined;
  const receiptSession = receiptCard ? await db.sessions.findById(receiptCard.id) : null;
  const receiptView =
    receiptCard && receiptSession ? await loadSessionReceiptView(centerId, receiptSession, timeZone) : null;

  const newStudent = ctxCan(ctx, "student.manage")
    ? newStudentOptions(grades, systems, { inactive: tCommon("inactive"), none: tCommon("none") })
    : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        compactOnPhone
        action={
          // The desk's primary is the search, so Register student is outline here.
          <div className="flex flex-wrap items-center gap-2">
            {newStudent ? (
              <AddStudentDialog
                {...newStudent}
                variant="outline"
                // BUG3 (note 7): what the search holds; then on to their check-in.
                query={selectedStudent ? "" : query}
                searchInputId={selectedStudent ? undefined : RECEPTION_SEARCH_INPUT_ID}
                study={attendingStudy}
                toDesk={!attending}
              />
            ) : null}
            {/* ADD8 — names only, on the session being attended or one picked there. */}
            {ctxCan(ctx, "attendance.record") && ctxCan(ctx, "payment.record") ? (
              <LinkButton
                href={attendingId ? `${ROUTES.centerFastAttendance}?session=${encodeURIComponent(attendingId)}` : ROUTES.centerFastAttendance}
              >
                <Zap className="size-4" aria-hidden />
                {t("fastAttendance")}
              </LinkButton>
            ) : null}
            {canSellProducts ? (
              <BranchWorkbookScope>
                <DeskSellButton
                  choices={sellChoices}
                  methods={paymentMethods.map((method) => ({ value: method.id, label: method.name }))}
                />
              </BranchWorkbookScope>
            ) : null}
            {/* UI1: on a phone the menu has Sessions; the row stays one line, so the search starts higher. */}
            <LinkButton href={ROUTES.centerSessions} className="max-sm:hidden">
              <CalendarPlus className="size-4" aria-hidden />
              {t("addSessionShortcut")}
            </LinkButton>
          </div>
        }
      />

      {notice === "sessionUnavailable" ? (
        <FormMessage tone="info">{t("sessionMode.sessionUnavailable")}</FormMessage>
      ) : null}

      {attending ? (
        <SessionBanner
          label={attending.label}
          detail={[
            attending.teacherName,
            formatTimeRange(attending.startTime, attending.endTime, locale),
            attending.rooms.join(" + "),
          ]
            .filter(Boolean)
            .join(" · ")}
          live={attending.displayStatus === "LIVE"}
          checkedIn={formatNumber(attending.checkedIn, locale)}
        />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("searchTitle")}</CardTitle>
          <CardDescription>
            {attending ? t("sessionMode.searchDescription") : t("searchDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {attending && people ? (
            // From xl the confirm area and the running list sit side by side,
            // so a wide monitor does not put the status 1,400px from the name.
            <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
              <SessionCheckIn
                // Another session is another desk: nothing typed or open comes along.
                key={attending.id}
                sessionId={attending.id}
                people={people}
                priceLabel={attending.price > 0 ? formatMoney(attending.price, locale) : null}
                paymentMethods={paymentMethods.map(({ id, name }) => ({ id, name }))}
                discount={discountSetup(attending)}
                newStudent={newStudent && attendingStudy ? { ...newStudent, study: attendingStudy } : undefined}
                workbooks={canSellWorkbooks ? workbookOffers(offeredBySession.get(attending.id)) : undefined}
              />
              <RecentCheckIns
                sessionId={attending.id}
                rows={recentRows}
                total={attending.checkedIn}
                locale={locale}
                timeZone={timeZone}
                className="xl:border-t-0 xl:border-s xl:ps-4 xl:pt-0"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <ReceptionSearch
                // A scanned payload (a long UUID) is shown as the student's code, not as raw text.
                value={selectedStudent && parsed?.kind === "payload" ? selectedStudent.code : query}
                hasSelection={selectedStudent !== null}
              />

              {scanProblem ? (
                <FormMessage tone={scanProblem === "otherBranch" ? "error" : "warning"}>
                  {t(`scan.${scanProblem}`)}
                </FormMessage>
              ) : null}

              {query.length > 0 && !selectedStudent && !scanProblem ? (
                results.length === 0 ? (
                  <EmptyState compact icon={<SearchX />} tone="warning" title={t("noMatches")} description={t("noMatchesHint")}
                    action={newStudent ? <AddStudentDialog {...newStudent} variant="outline" query={query} toDesk draft="new-student-from-search" /> : null}
                  />
                ) : (
                  <ul className="grid gap-2 xl:grid-cols-2">
                    {results.map((result) => (
                      <li key={result.studentProfileId}>
                        <Link
                          href={`${ROUTES.centerReception}?studentId=${result.studentProfileId}`}
                          scroll={false}
                          className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border p-3 transition-ui focus-ring hover:border-border-strong hover:bg-surface-hover active:bg-surface-active"
                        >
                          <span className="break-words text-sm font-medium text-text-primary">
                            {result.name}
                          </span>
                          <span className="shrink-0 text-xs text-text-secondary">
                            <Ltr>{result.studentCode}</Ltr>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}

              {selectedStudent && studentSessions ? (
                <div className="rounded-xl border border-brand/30 bg-brand/5 p-4">
                  <CheckInForm
                    // Another student is another form: a fresh answer, choices and number (MutationIdField).
                    key={selectedStudent.id}
                    studentProfileId={selectedStudent.id}
                    studentName={selectedStudent.name}
                    studentCode={selectedStudent.code}
                    studentFacts={selectedStudent.facts}
                    sessions={studentSessions.options.map((card) => ({
                      sessionId: card.id,
                      label: card.label,
                      teacherName: card.teacherName,
                      startTime: card.startTime,
                      enrolled: studentSessions.enrolledIds.includes(card.id),
                      // Y16: a revision, or an exam (BUG7), offers no "Enrol in the class".
                      hasClass: card.kind !== "oneOff" && !card.optional,
                      discount: discountSetup(card),
                      workbooks: canSellWorkbooks ? workbookOffers(offeredBySession.get(card.id)) : undefined,
                    }))}
                    canEnrol={ctxCan(ctx, "class.manage")}
                    justRegistered={registered === "1"}
                    preselectSessionId={studentSessions.preselectId}
                    paymentMethods={paymentMethods.map(({ id, name }) => ({ id, name }))}
                  />
                </div>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>

      <Card id="today-sessions" className="scroll-mt-20">
        <CardHeader>
          <CardTitle>{t("liveRailTitle")}</CardTitle>
          <CardDescription>{t("liveRailDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SessionCards
            attendingId={attendingId}
            canSetDiscount={ctxCan(ctx, "session.discount")}
            cards={cards.map((card) => ({
              id: card.id,
              label: card.label,
              teacherName: card.teacherName,
              startTime: card.startTime,
              endTime: card.endTime,
              rooms: card.rooms,
              displayStatus: card.displayStatus,
              autoClosed: card.autoClosed,
              checkedIn: card.checkedIn,
              roomSeats: card.roomSeats,
              canAttend: card.canAttend,
              end: card.end,
              overtime: card.overtime,
              canViewReceipt: card.canViewReceipt,
              price: card.price,
              acceptsCheckIn: card.acceptsCheckIn,
              discount: card.discount,
            }))}
          />
        </CardContent>
      </Card>

      {receiptCard && receiptView ? (
        <ReceiptDialog
          title={t("receipt.title", { session: receiptCard.label })}
          description={[receiptCard.teacherName, formatTimeRange(receiptCard.startTime, receiptCard.endTime, locale)]
            .filter(Boolean)
            .join(" · ")}
          closeHref={attendingId ? `${ROUTES.centerReception}?session=${attendingId}` : ROUTES.centerReception}
          printHref={ROUTES.centerSessionPrint(receiptCard.id)}
          closeLabel={t("receipt.close")}
          printLabel={t("receipt.print")}
          newTabLabel={t("receipt.opensInNewTab")}
        >
          <ReceiptTabs
            receipt={
              <SessionReceiptShort
                receipt={receiptView}
                showProfit={ctxCan(ctx, "center.profit.view")}
                locale={locale}
                timeZone={timeZone}
              />
            }
            details={
              <SessionReceipt
                totals={receiptView.totals}
                attendance={receiptView.attendance}
                showProfit={ctxCan(ctx, "center.profit.view")}
                locale={locale}
                timeZone={timeZone}
                closure={receiptView.closure}
                changes={receiptView.changes}
                cutChanges={receiptView.cutChanges}
                voids={receiptView.voids}
                refunds={receiptView.refunds}
                unpaid={receiptView.unpaid}
                discounts={receiptView.discounts}
                workbooks={receiptView.workbooks}
                fastNames={receiptView.fastNames}
              />
            }
          />
        </ReceiptDialog>
      ) : null}
    </div>
  );
}
