"use server";

import { getLocale } from "next-intl/server";

import type { ContactAnswer } from "@/components/student-contact/contact-window";
import { assistantActionScope } from "@/lib/auth/assistant-context";
import { loadContactWords } from "@/lib/contact-words";
import { prisma } from "@/lib/db/client";
import { ownContactCard } from "@/lib/db/private-contact-card";
import { contactCardSchema, type ContactCardInput } from "@/lib/validation/student-contact";

const FORBIDDEN: ContactAnswer = { error: "forbidden" };

/**
 * ADD7 (D-ADD7-11) — Contact, for an assistant with `students.phones` and their
 * teacher's own students. The teacher is re-resolved with the session's user; the
 * reader asks for the permission at that branch again (`lib/db/private-contacts.ts`).
 */
export async function loadAssistantContactAction(teacherId: string, input: ContactCardInput): Promise<ContactAnswer> {
  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  const parsed = contactCardSchema.safeParse(input);
  if (!parsed.success) return { error: "notFound" };
  const card = await ownContactCard(prisma, {
    viewer: { teacherUserId: scope.acting.teacherUserId, assistantUserId: scope.user.id },
    id: parsed.data.studentProfileId,
    place: parsed.data.place,
    locale: (await getLocale()) === "ar" ? "ar" : "en",
    words: await loadContactWords(),
  });
  return card ? { card } : { error: "notFound" };
}
