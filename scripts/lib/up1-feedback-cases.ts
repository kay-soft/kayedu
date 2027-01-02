import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { toastLift } from "../../components/ui/toast-place.ts";
import { claim, deliver, deliverTo, howSaid, isQuestion, linkAnswer, newestAnswer, redirectHref, redirectWords, sameSubmission, type Channel, type Speaker } from "../../lib/ui/answers.ts";
import { sameJson } from "./same-json.ts";
import { findSenders } from "./up1-feedback-scan.ts";

/**
 * **UP1 — "Saved" is seen where the person is** (D-UP1-1). `check:account` runs
 * `savedIsSeenCases`, with no database. The rule's pure half runs here; the real
 * hooks run in React in a second process (`up1-hook-run.mjs`), where the row, the
 * window or the page goes away with the answer. That no button is left out is
 * `check:design`'s "Every save is seen".
 */
type Check = (name: string, passed: boolean, detail?: string) => void;

/** Backlog entry 100: the buttons whose message could be lost with their row. Never shorten this list. */
const LEAVES_WITH_ITS_ROW: [what: string, file: string, action: string][] = [
  ["a student's Leave class", "app/[locale]/(student)/student/reservations/leave-class-button.tsx", "leaveClassAction"],
  ["a student's Cancel booking", "app/[locale]/(student)/student/reservations/cancel-booking-button.tsx", "cancelBookingAction"],
  ["a student's Cancel request", "app/[locale]/(student)/student/reservations/cancel-button.tsx", "cancelReservationAction"],
  ["a class's Remove", "app/[locale]/(center)/classes/[id]/class-roster.tsx", "removeEnrollmentAction"],
  ["a class's Block student", "app/[locale]/(center)/classes/[id]/class-roster.tsx", "blockEnrollmentAction"],
  ["Staff: revoke an invitation", "app/[locale]/(center)/settings/staff/staff-result-actions.tsx", "revokeInvitationAction"],
  ["Staff: revoke a branch", "app/[locale]/(center)/settings/staff/staff-result-actions.tsx", "revokeMembershipBranchAction"],
  ["a teacher's revoke an invitation", "app/[locale]/(teacher)/teacher/assistants/assistant-controls.tsx", "revokeAssistantInviteAction"],
  ["a teacher's remove an assistant", "app/[locale]/(teacher)/teacher/assistants/assistant-controls.tsx", "removeAssistantAction"],
  ["a teacher's stop bringing students", "components/teacher/bring-students-buttons.tsx", "stopBringingStudentsAction"],
  ["an assistant's Leave", "app/[locale]/account/assistant-controls.tsx", "leaveAssistantAction"],
  ["a family's Cancel invitation", "app/[locale]/account/family-controls.tsx", "cancelInvitationAction"],
  ["a family's Unlink", "app/[locale]/account/family-controls.tsx", "unlinkChildAction"],
  ["a student page's Cancel code", "app/[locale]/(center)/students/[id]/parent-access.tsx", "cancelParentCodeAction"],
  ["a student page's Remove parent", "app/[locale]/(center)/students/[id]/parent-access.tsx", "revokeParentLinkAction"],
  ["a teacher's approval", "app/[locale]/(teacher)/teacher/approvals/reservation-actions.tsx", "approveOwnReservationAction"],
  ["a teacher's decline", "app/[locale]/(teacher)/teacher/approvals/reservation-actions.tsx", "declineOwnReservationAction"],
  ["the branch's answer to a teacher's request", "app/[locale]/(center)/approvals/teacher-request-actions.tsx", "declineTeacherRequestAction"],
  ["…and its approval", "app/[locale]/(center)/approvals/schedule-request-card-actions.tsx", "approveBringRequestAction"],
  ["Undo promotion", "app/[locale]/(center)/students/promote/undo-promotion-button.tsx", "undoPromotionAction"],
  ["a private class's weekly time", "components/teacher/workspaces/workspace-class-controls.tsx", "removeWorkspaceSlotAction"],
  ["a private class's student", "components/teacher/workspaces/workspace-student-controls.tsx", "removeWorkspaceEnrollmentAction"],
];

export function savedIsSeenCases(check: Check): void {
  console.log("\nUP1 — \"Saved\" is seen where the person is");
  ruleCases(check);
  placeCases(check);
  hookCases(check);

  const { senders } = findSenders(process.cwd());
  const lost = LEAVES_WITH_ITS_ROW.filter(([, file, action]) => !senders.some((sender) => sender.file === file && sender.action === action && sender.success && sender.error));
  check(`UP1: each of the ${LEAVES_WITH_ITS_ROW.length} buttons that leave with their row says both answers through that hook (backlog 100)`, lost.length === 0, lost.map(([what]) => what).join(", "));
}

function ruleCases(check: Check) {
  const heard: string[] = [];
  const toast = (kind: string, words: string) => void heard.push(`${kind} ${words}`);
  const speaker = (name: string, mounted = true): Speaker => ({
    mounted,
    speak: (answer) => ("status" in answer && answer.status ? { kind: "success", message: `${name} saved` } : "error" in answer && answer.error ? { kind: "error", message: `${name} refused` } : null),
    redirected: (href) => (href === "/en/classes" ? `${name} deleted` : null),
  });
  const said = (speakers: Speaker[], answer: object) => {
    heard.length = 0;
    deliverTo(new Set(speakers) as Channel, answer, toast);
    return [...heard];
  };

  const once = { status: "saved" };
  const [first, again] = [said([speaker("row")], once), said([speaker("row")], once)];
  check("UP1: an answer is said once, whoever asks again", sameJson(first, ["success row saved"]) && again.length === 0 && howSaid(once) === "success");
  check("UP1: two parts on the page that know the same answer say it once", sameJson(said([speaker("row"), speaker("window")], { status: "saved" }), ["success row saved"]));
  check("UP1: a part that left speaks only when nobody is there", sameJson(said([speaker("window", false), speaker("row")], { status: "saved" }), ["success row saved"]) && sameJson(said([speaker("window", false)], { error: "x" }), ["error window refused"]));
  const silent = {};
  check("UP1: an answer with nothing to say is not counted as said", said([speaker("row")], silent).length === 0 && howSaid(silent) === null && claim(silent, "error") && !claim(silent, "error"));
  check("UP1: a state that is no answer says nothing", !deliver(null, [speaker("row")], toast) && !deliver("saved", [speaker("row")], toast));

  const channel: Channel = new Set([speaker("class")]);
  check("UP1: an action that ends on another page says its words on the way, and only for the page it knows", redirectWords(channel, "/en/classes") === "class deleted" && redirectWords(channel, "/en/login") === null);
  check(
    "UP1: a redirect is told from every other failure, whatever its address holds",
    redirectHref({ digest: "NEXT_REDIRECT;push;/en/a;b?x=1;307;" }) === "/en/a;b?x=1" && redirectHref({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" }) === null && redirectHref(new Error("NEXT_REDIRECT")) === null && redirectHref(null) === null,
  );

  const [approve, decline]: { error: string | null }[] = [{ error: "full" }, { error: null }];
  linkAnswer(approve, channel);
  linkAnswer(decline, channel);
  check("UP1: of two buttons in one row, the last answer is the one shown", newestAnswer(approve, decline) === decline && newestAnswer(decline, approve) === decline);

  check(
    "UP1: a question is not a refusal, and a refusal is not a question",
    isQuestion({ gradeWarning: { student: 1 } }) && isQuestion({ error: "joiningNeedsConfirmation" }) && isQuestion({ error: "x", entryWarning: {} }) && !isQuestion({ error: "sessionClosed" }) && !isQuestion({ gradeWarning: null, error: "x" }) && !isQuestion(null),
  );
  const form = (...fields: [string, string][]) => fields.reduce((data, [name, value]) => (data.append(name, value), data), new FormData());
  check(
    "UP1: the same form twice is one save; one changed field makes it another",
    sameSubmission(form(["id", "1"], ["day", "2"]), form(["id", "1"], ["day", "2"])) && !sameSubmission(form(["id", "1"]), form(["id", "2"])) && !sameSubmission(form(["id", "1"]), form(["id", "1"], ["day", "2"])),
  );
}

function placeCases(check: Check) {
  const phone = { height: 667, seenTop: 0, seenHeight: 667 };
  const across = { left: 16, right: 359 };
  const bar = { top: 603, bottom: 667, left: 0, right: 375 };
  check("UP1: a toast stands at the foot of the page, and above the phone's bottom bar", toastLift(phone, across, []) === 0 && toastLift(phone, across, [bar]) === 64);
  check("UP1: …above the highest of two bars, and above a window's own buttons", toastLift(phone, across, [bar, { top: 540, bottom: 603, left: 0, right: 375 }]) === 127);
  check("UP1: …above the keyboard, and above a bar that stands on it", toastLift({ ...phone, seenHeight: 367 }, across, []) === 300 && toastLift({ ...phone, seenHeight: 367 }, across, [{ top: 303, bottom: 367, left: 0, right: 375 }]) === 364);
  check(
    "UP1: a bar that is hidden, far up the page or beside it moves nothing",
    toastLift(phone, across, [{ top: 0, bottom: 0, left: 0, right: 0 }]) === 0 && toastLift(phone, across, [{ top: 100, bottom: 160, left: 0, right: 375 }]) === 0 && toastLift({ height: 800, seenTop: 0, seenHeight: 800 }, { left: 1000, right: 1340 }, [{ top: 736, bottom: 800, left: 0, right: 900 }]) === 0,
  );
  check("UP1: a toast never leaves the top of the screen", toastLift({ ...phone, seenHeight: 90 }, across, []) === 507);
}

function hookCases(check: Check) {
  const run = spawnSync(process.execPath, ["--no-warnings", join(import.meta.dirname, "up1-hook-run.mjs")], { encoding: "utf8", timeout: 60_000 });
  if (run.status !== 0) {
    check("UP1: the real hooks run", false, (run.stderr || run.stdout).slice(-800));
    return;
  }
  const report = JSON.parse(run.stdout.slice(run.stdout.lastIndexOf("\n{") + 1)) as Record<string, string[]>;
  const expected: Record<string, string[]> = {
    "nobody has words for the refusal": ["error toast.notSaved"],
    "a question is not a refusal": [],
    "it ends on another page": ["success gone to /en/classes"],
    "pressed twice": ["success done:removed", "ran 1"],
    "two different forms": ["success done:removed", "success done:removed", "ran 2"],
    "saved twice, one after the other": ["success done:removed", "success done:removed"],
    "no internet, then Retry": ["error toast.networkError", "success done:removed"],
  };
  for (const kind of ["guarded", "departing"]) {
    for (const way of ["the row goes with the answer", "the row goes before the answer", "the row stays"]) expected[`${kind}: ${way}`] = ["success done:removed"];
    for (const way of ["refused, and the row goes", "refused"]) expected[`${kind}: ${way}`] = ["error refused:sessionClosed"];
  }
  for (const [name, words] of Object.entries(expected)) check(`UP1: in React, ${name}: ${words.join(", ") || "nothing is said"}`, sameJson(report[name], words), JSON.stringify(report[name]));
}
