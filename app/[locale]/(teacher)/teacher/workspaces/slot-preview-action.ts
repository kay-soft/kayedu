"use server";

import { getLocale } from "next-intl/server";
import { z } from "zod";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { workspaceSlotPreview, type WorkspaceSlotAnswer, type WorkspaceSlotQuestion } from "@/lib/db/workspace-slot-preview";
import { isValidTime } from "@/lib/scheduling";

const id = z.string().trim().min(1).max(64);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().refine(isValidTime);
const slot = z.object({ dayOfWeek: z.number().int().min(0).max(6), startTime: time, endTime: time });

const schema = z.object({
  workspaceId: id,
  question: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("newClass"), slots: z.array(slot).min(1).max(14), startDate: day, endDate: day }),
    z.object({ kind: z.literal("class"), classGroupId: id, startDate: day, endDate: day }),
    slot.extend({ kind: z.literal("slot"), classGroupId: id }),
    z.object({ kind: z.literal("newSession"), classGroupId: id.nullable(), date: day, startTime: time, endTime: time }),
    z.object({ kind: z.literal("session"), sessionId: id, date: day, startTime: time, endTime: time }),
  ]),
});

/**
 * BUG2 (note 4) — the live check of a workspace's own forms: the clashes inside
 * it and the owner's own sessions elsewhere (`lib/db/workspace-slot-preview.ts`,
 * which authorises it like the write). A half-typed form, or anyone but the
 * owner, gets null; the save checks everything again.
 */
export async function previewWorkspaceSlotAction(input: { workspaceId: string; question: WorkspaceSlotQuestion }): Promise<WorkspaceSlotAnswer | null> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return null;
  const user = await getCurrentUser();
  if (!user) return null;
  return workspaceSlotPreview(prisma, user.id, parsed.data.workspaceId, parsed.data.question, { locale: await getLocale() });
}
