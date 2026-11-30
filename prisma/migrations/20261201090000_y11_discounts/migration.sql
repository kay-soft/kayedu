-- Y11 (D-Y11) — discounts: on one payment, or session-wide, with who bears
-- them. Additive only: three enums, seven Payment columns (0 / null by
-- default, so every existing payment reads as undiscounted), seven Session
-- columns (null = no session discount), the CHECKs that make the ledger's
-- arithmetic the database's too (SEC-2b "Ledger invariants are the database's
-- too"), and the baseline grants for the two new actions on every existing
-- branch. No data is changed: every existing row was checked first (dev 797,
-- staging 785 payments — 0 with shares not summing to amount, 0 with amount
-- other than price, 0 with a negative share).
--
-- Generated part: `prisma migrate diff --from-url <dev DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove).

-- CreateEnum
CREATE TYPE "DiscountKind" AS ENUM ('PERCENT', 'FIXED');

-- CreateEnum
CREATE TYPE "DiscountSource" AS ENUM ('STUDENT', 'SESSION');

-- CreateEnum
CREATE TYPE "DiscountBearer" AS ENUM ('BRANCH', 'TEACHER', 'SPLIT');

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "discountCenterPartSnapshot" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "discountKind" "DiscountKind",
ADD COLUMN     "discountReason" TEXT,
ADD COLUMN     "discountSnapshot" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "discountSource" "DiscountSource",
ADD COLUMN     "discountTeacherPartSnapshot" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "discountValue" INTEGER;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "discountBearer" "DiscountBearer",
ADD COLUMN     "discountBranchPart" INTEGER,
ADD COLUMN     "discountKind" "DiscountKind",
ADD COLUMN     "discountReason" TEXT,
ADD COLUMN     "discountSetAt" TIMESTAMP(3),
ADD COLUMN     "discountSetBy" TEXT,
ADD COLUMN     "discountValue" INTEGER;


-- ── Hand-written (Y11, D-Y11) ──────────────────────────────────────────────

-- 1. Payment: the money always reconciles from its own frozen columns.
--    centerShare + teacherShare = amount, and amount = price − discount.
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_shares_sum_to_amount"
  CHECK ("centerShareSnapshot" + "teacherShareSnapshot" = "amount");

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_is_price_less_discount"
  CHECK ("amount" = "priceSnapshot" - "discountSnapshot");

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_shares_non_negative"
  CHECK ("centerShareSnapshot" >= 0 AND "teacherShareSnapshot" >= 0);

--    The two parts of a discount are never negative and always add up to it.
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_discount_parts_non_negative"
  CHECK ("discountCenterPartSnapshot" >= 0 AND "discountTeacherPartSnapshot" >= 0);

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_discount_parts_sum"
  CHECK ("discountCenterPartSnapshot" + "discountTeacherPartSnapshot" = "discountSnapshot");

--    Undiscounted: 0 and nulls. Discounted: 0 < D ≤ price, with what was
--    entered, where it came from and the reason (D-Y11 items 1, 4).
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_discount_shape"
  CHECK (
    ("discountSnapshot" = 0 AND "discountKind" IS NULL AND "discountValue" IS NULL
      AND "discountSource" IS NULL AND "discountReason" IS NULL)
    OR ("discountSnapshot" > 0 AND "discountSnapshot" <= "priceSnapshot"
      AND "discountKind" IS NOT NULL AND "discountValue" IS NOT NULL AND "discountValue" > 0
      AND "discountSource" IS NOT NULL AND "discountReason" IS NOT NULL)
  );

-- 2. Session: a session-wide discount is either wholly absent or wholly set;
--    a percent is 1–100; the branch's part is set for SPLIT only. The stamp
--    columns (discountSetBy / discountSetAt) outlive a clear on purpose.
ALTER TABLE "Session" ADD CONSTRAINT "Session_discount_shape"
  CHECK (
    ("discountKind" IS NULL AND "discountValue" IS NULL AND "discountBearer" IS NULL
      AND "discountBranchPart" IS NULL AND "discountReason" IS NULL)
    OR ("discountKind" IS NOT NULL AND "discountValue" IS NOT NULL AND "discountBearer" IS NOT NULL
      AND "discountReason" IS NOT NULL AND "discountValue" > 0
      AND ("discountKind" <> 'PERCENT' OR "discountValue" <= 100)
      AND (("discountBearer" = 'SPLIT') = ("discountBranchPart" IS NOT NULL))
      AND ("discountBranchPart" IS NULL OR "discountBranchPart" >= 0))
  );

-- 3. The baseline grants for the two new actions (D-Y11 item 7), on every
--    existing BRANCH — the rows `provisionCenterBaseline` writes for a new
--    one (DEFAULT_ROLE_GRANTS: OWNER and MANAGER). A PERSONAL workspace gets
--    no baseline (CLAUDE.md rule 13). RECEPTIONIST is grantable but off by
--    default: no row (deny by default). ON CONFLICT keeps a centre's own
--    explicit row, so a re-run changes nothing.
INSERT INTO "PermissionGrant" ("id", "centerId", "role", "action", "allowed", "createdAt", "updatedAt")
SELECT gen_random_uuid(), c."id", r."role"::"Role", a."action", true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Center" c
CROSS JOIN (VALUES ('OWNER'), ('MANAGER')) AS r("role")
CROSS JOIN (VALUES ('payment.discount'), ('session.discount')) AS a("action")
WHERE c."kind" = 'BRANCH'
ON CONFLICT ("centerId", "role", "action") DO NOTHING;
