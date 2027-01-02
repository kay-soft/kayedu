"use client";

import { startTransition, useId, useMemo, useState } from "react";
import { UserPlus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { bringFromListsAction } from "@/app/[locale]/(teacher)/teacher/students/bring/actions";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Ltr } from "@/components/shared/ltr";
import { WorkspaceDot } from "@/components/shared/workspace-dot";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { formatPhone } from "@/lib/phone";
import { matchesPerson } from "@/lib/search";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_BRING_MANY_STATE } from "@/lib/validation/private-students";

/** One student the teacher may tick: their own words, so the phone shows. */
export type PickableStudent = { key: string; name: string; phone: string };
export type PickableList = { id: string; name: string | null; color: string | null; students: PickableStudent[] };

/** Rows drawn before "Show all": a long list stays quick on a phone. */
const SHOWN = 50;

/**
 * **From my lists** (ADD6, D-ADD6-6; docs/04 §31.2): tick students of the
 * teacher's own private workspaces, or those they brought to another branch, and
 * add them to this class or session. The search and "Show all" only change what
 * is drawn: whoever is ticked is sent. When some are in another grade than the
 * class it asks once, for all of them; other ticks are another question.
 */
export function BringFromLists({ centerId, place, lists, max }: { centerId: string; place: { kind: "class" | "session"; id: string }; lists: PickableList[]; max: number }) {
  const t = useTranslations("BringMany");
  const tErrors = useTranslations("BringMany.errors");
  const locale = useLocale();
  const searchId = useId();
  const [state, formAction, pending] = useGuardedActionState(bringFromListsAction, IDLE_BRING_MANY_STATE);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  /** Which ticks the server's last answer is about, and which answer was closed. */
  const [sent, setSent] = useState("");
  const [closed, setClosed] = useState<typeof state | null>(null);
  const ticked = [...picked].sort().join();

  const found = useMemo(
    () =>
      lists
        .map((list) => ({ ...list, students: list.students.filter((student) => matchesPerson(query, { names: [student.name], phones: [student.phone] })) }))
        .filter((list) => list.students.length > 0),
    [lists, query],
  );
  const errorText = (key: string, date?: string) => (key === "sessionFull" && date ? tErrors("sessionFullOn", { date }) : tErrors.has(key) ? tErrors(key) : tErrors("failed"));

  function toggle(keys: string[], on: boolean) {
    setPicked((before) => {
      const next = new Set(before);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  function send(decision: boolean) {
    const form = new FormData();
    form.set("locale", locale);
    form.set("centerId", centerId);
    form.set("placeKind", place.kind);
    form.set("placeId", place.id);
    if (decision) form.set("decision", "continue");
    for (const key of picked) form.append("keys", key);
    setSent(ticked);
    startTransition(() => formAction(form));
  }

  if (state.done && closed !== state) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <FormMessage tone={state.done.failed.length > 0 ? "warning" : "success"}>{t("doneSummary", { added: state.done.added, failed: state.done.failed.length })}</FormMessage>
        {state.done.failed.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {state.done.failed.map((row, index) => (
              <li key={index} className="rounded-lg border border-danger/30 p-3 text-sm">
                <p className="font-medium break-words text-text-primary" dir="auto">
                  {row.name}
                </p>
                <p className="mt-1 text-xs text-text-secondary">{errorText(row.error, row.date)}</p>
              </li>
            ))}
          </ul>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full px-4 sm:w-fit"
          onClick={() => {
            setClosed(state);
            setPicked(new Set());
          }}
        >
          {t("addMore")}
        </Button>
      </div>
    );
  }

  const answered = sent === ticked && !pending;
  const asking = answered && (state.otherStudy ?? 0) > 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={searchId} className="text-sm font-medium text-text-primary">
          {t("search")}
        </label>
        <Input id={searchId} type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} autoComplete="off" />
      </div>
      {found.length === 0 ? <p className="text-sm text-text-secondary">{t("searchEmpty")}</p> : null}
      {found.map((list) => {
        const shown = showAll || query.trim() !== "" ? list.students : list.students.slice(0, SHOWN);
        const keys = list.students.map((student) => student.key);
        const on = keys.filter((key) => picked.has(key)).length;
        const all = on === keys.length;
        return (
          <section key={list.id} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-text-primary">
                {list.name ? <WorkspaceDot color={list.color} /> : null}
                <span className="min-w-0 break-words">{list.name ?? t("elsewhere")}</span>
              </h3>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-secondary">
                <Checkbox checked={all} indeterminate={on > 0 && !all} onCheckedChange={(value) => toggle(keys, value === true)} />
                {t("all", { count: keys.length })}
              </label>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2">
              {shown.map((student) => (
                <li key={student.key}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-surface p-3 transition-ui hover:bg-surface-hover">
                    <Checkbox checked={picked.has(student.key)} onCheckedChange={(value) => toggle([student.key], value === true)} />
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm font-medium break-words text-text-primary" dir="auto">
                        {student.name}
                      </span>
                      <Ltr className="w-fit text-xs text-text-secondary">{formatPhone(student.phone)}</Ltr>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {shown.length < list.students.length ? (
              <Button type="button" variant="ghost" className="h-11 w-full px-4 sm:w-fit" onClick={() => setShowAll(true)}>
                {t("showAll", { count: list.students.length })}
              </Button>
            ) : null}
          </section>
        );
      })}
      {asking ? <FormMessage tone="warning">{t("otherStudy", { count: state.otherStudy! })}</FormMessage> : null}
      {answered && state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
      {picked.size > max ? <FormMessage tone="warning">{tErrors("tooMany")}</FormMessage> : null}
      <Button type="button" className="h-11 w-full px-4 sm:w-fit" disabled={pending || picked.size === 0 || picked.size > max} onClick={() => send(asking)}>
        <UserPlus className="size-4" aria-hidden />
        {pending ? t("adding") : asking ? t("addAnyway", { count: picked.size }) : t("add", { count: picked.size })}
      </Button>
    </div>
  );
}
