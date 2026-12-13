/**
 * Test cleanup for `AuditLog`, which is append-only since SEC-2b (SEC-60): a
 * trigger refuses every DELETE unless the transaction opts in with
 * `kayedu.audit_maintenance = 'on'` (transaction-local). Only the gate
 * scripts' own throwaway fixtures are ever deleted through here, and the
 * shared dev data is never touched. The one app-side user of the same path is
 * the retention prune (Z10, D-Z10 — `lib/db/audit-prune.ts`), which deletes
 * only rows past their tier (lib/audit-retention.ts).
 */
import type { Prisma, PrismaClient } from "@prisma/client";

export async function deleteAuditRows(
  prisma: PrismaClient,
  where: Prisma.AuditLogWhereInput,
): Promise<number> {
  const [, deleted] = await prisma.$transaction([
    prisma.$executeRaw`SELECT set_config('kayedu.audit_maintenance', 'on', true)`,
    prisma.auditLog.deleteMany({ where }),
  ]);
  return deleted.count;
}

/**
 * Y21 (D-Y21): `PlatformPayment` is append-only too (trigger
 * `PlatformPayment_void_only` refuses a DELETE outside the same opted-in
 * maintenance transaction). Only a gate's own fixture payments go this way.
 */
export async function deletePlatformPayments(
  prisma: PrismaClient,
  where: Prisma.PlatformPaymentWhereInput,
): Promise<number> {
  const [, deleted] = await prisma.$transaction([
    prisma.$executeRaw`SELECT set_config('kayedu.audit_maintenance', 'on', true)`,
    prisma.platformPayment.deleteMany({ where }),
  ]);
  return deleted.count;
}
