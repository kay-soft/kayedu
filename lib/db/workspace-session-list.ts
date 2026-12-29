import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: `npm run check:workspaces` and
// `npm run check:assistants` run this module outside the Next.js runtime.
import { DEFAULT_PAGE_SIZE, parsePageParam } from "../validation/people.ts";
import { parseSessionDates, type SessionDates, type SessionsAroundSize } from "../validation/session-list.ts";
import { joinSessionLists, sessionListAt, type SessionEntry, type SessionListPart } from "./session-overview.ts";
import { workspaceSessionSource, type WorkspaceSessionRow } from "./workspaces.ts";

type Db = PrismaClient | Prisma.TransactionClient;

export type WorkspaceSessionListData = SessionListPart<SessionEntry<WorkspaceSessionRow>> & {
  dates: SessionDates;
  page: number;
  pageSize: number;
};

/**
 * The sessions a workspace screen shows (BUG8, note 36, D-BUG8-7): the last few
 * and the next few, or the ones between the two days in the address. One
 * workspace, from the reader's own floor on, and one class when `classId` is
 * given — the caller resolved all three.
 */
export async function workspaceSessionList(
  db: Db,
  centerId: string,
  options: {
    query: Record<string, string | undefined>;
    size: SessionsAroundSize;
    floor: Date | null;
    timeZone: string;
    classId?: string | null;
    now?: Date;
  },
): Promise<WorkspaceSessionListData> {
  const { size, floor, timeZone, classId, now = new Date() } = options;
  const dates = parseSessionDates(options.query);
  const page = parsePageParam(options.query.page);
  const pageSize = DEFAULT_PAGE_SIZE;
  const part = await sessionListAt(workspaceSessionSource(db, centerId, { from: floor, classId }), {
    dates,
    size,
    floor,
    timeZone,
    now,
    take: page * pageSize,
  });
  return { ...joinSessionLists([part], { size, page, pageSize }), dates, page, pageSize };
}
