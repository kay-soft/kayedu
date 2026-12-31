import type { Prisma } from "@prisma/client";

type Numbers = { altPhone: string | null; contactPhone: string | null };

/**
 * ADD6 (D-ADD6-3) — an account is unlinked from a teacher's private student. The
 * person left behind has no login, and the branch may not have a number of theirs:
 * the second number and the one KayEdu keeps are the account's, so they leave with
 * it. `taken` is what the person loses, `kept` what the account's new person gets;
 * Unlink writes both. The database refuses the unlink when a number stays
 * (`User_private_student_person`).
 */
export async function numbersOfLogin(tx: Prisma.TransactionClient, personId: string): Promise<{ taken: Numbers; kept: Numbers }> {
  const kept = await tx.user.findUniqueOrThrow({ where: { id: personId }, select: { altPhone: true, contactPhone: true } });
  return { taken: { altPhone: null, contactPhone: null }, kept };
}
