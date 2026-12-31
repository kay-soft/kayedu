"use server";

import { getLocale } from "next-intl/server";

import type { ContactAnswer } from "@/components/student-contact/contact-window";
import { getCurrentUser } from "@/lib/auth/session";
import { loadContactWords } from "@/lib/contact-words";
import { prisma } from "@/lib/db/client";
import { ownContactCard } from "@/lib/db/private-contact-card";
import { contactCardSchema, type ContactCardInput } from "@/lib/validation/student-contact";

/**
 * ADD7 (D-ADD7-11) — Contact, for a teacher and a student they typed the contact of:
 * the numbers of **their own copy**, found by the account that is signed in. Somebody
 * else's student, a branch's number or an id from another list finds nothing.
 */
export async function loadOwnContactAction(input: ContactCardInput): Promise<ContactAnswer> {
  const user = await getCurrentUser();
  if (!user) return { error: "forbidden" };
  const parsed = contactCardSchema.safeParse(input);
  if (!parsed.success) return { error: "notFound" };
  const card = await ownContactCard(prisma, {
    viewer: { teacherUserId: user.id },
    id: parsed.data.studentProfileId,
    place: parsed.data.place,
    locale: (await getLocale()) === "ar" ? "ar" : "en",
    words: await loadContactWords(),
  });
  return card ? { card } : { error: "notFound" };
}
