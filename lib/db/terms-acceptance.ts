import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports: the gates run this outside the Next.js runtime.
import { LEGAL } from "../legal.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Records that **this person** agreed to the version in force (GO1, D-GO1-5).
 * The caller passes the signed-in person's own id and nothing else: there is no
 * way to agree for somebody else, so a support session agrees only as the
 * KayEdu admin and an assistant only as themselves. The version and the time
 * are the server's. Agreeing twice keeps the first time.
 */
export async function acceptCurrentTerms(
  db: Db,
  selfUserId: string,
  now: Date = new Date(),
  version: string = LEGAL.version,
): Promise<boolean> {
  const { count } = await db.user.updateMany({
    where: { id: selfUserId, authId: { not: null }, OR: [{ termsVersion: null }, { termsVersion: { not: version } }] },
    data: { termsVersion: version, termsAcceptedAt: now },
  });
  return count === 1;
}
