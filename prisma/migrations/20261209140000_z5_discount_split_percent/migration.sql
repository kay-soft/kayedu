-- Z5 (D-Z05 item 1) — a Split discount can be entered as the branch's
-- percent of the discount, beside Y11's amount. Additive: one enum, two
-- nullable columns on Payment and two on Session (null = not a split, or a
-- split recorded before Z5, which reads as AMOUNT with its stored part). No
-- row is changed: every existing row satisfies the new CHECKs with the new
-- columns null.
--
-- Generated part: `prisma migrate diff --from-url <dev DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove).

-- CreateEnum
CREATE TYPE "DiscountSplitKind" AS ENUM ('PERCENT', 'AMOUNT');

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "discountSplitKind" "DiscountSplitKind",
ADD COLUMN     "discountSplitValue" INTEGER;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "discountSplitKind" "DiscountSplitKind",
ADD COLUMN     "discountSplitValue" INTEGER;


-- ── Hand-written (Z5, D-Z05) ───────────────────────────────────────────────

-- 1. Payment: the split as entered is set together, on a discounted row only,
--    and agrees with the frozen centre part it produced (lib/money.ts
--    `discountedSplit`): PERCENT q (0–100) → centre part = round(D × q / 100)
--    (`Math.round` on a non-negative value = (D × q + 50) div 100); AMOUNT →
--    the centre part itself. The teacher part is D − centre part already
--    (`Payment_discount_parts_sum`).
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_discount_split_shape"
  CHECK (
    ("discountSplitKind" IS NULL AND "discountSplitValue" IS NULL)
    OR ("discountSplitKind" IS NOT NULL AND "discountSplitValue" IS NOT NULL
      AND "discountSnapshot" > 0
      AND (
        ("discountSplitKind" = 'PERCENT'
          AND "discountSplitValue" BETWEEN 0 AND 100
          AND "discountCenterPartSnapshot"::bigint
            = ("discountSnapshot"::bigint * "discountSplitValue" + 50) / 100)
        OR ("discountSplitKind" = 'AMOUNT'
          AND "discountSplitValue" = "discountCenterPartSnapshot")
      ))
  );

-- 2. Session: Y11's shape CHECK required a stored branch part on every SPLIT.
--    A percent split has none (its part depends on each payment's price), so
--    the CHECK is replaced, under the same name, by one that keeps every Y11
--    rule and adds the split's own. Every existing row satisfies it (the new
--    columns are null: a SPLIT reads as before Z5, with its part).
ALTER TABLE "Session" DROP CONSTRAINT "Session_discount_shape";

ALTER TABLE "Session" ADD CONSTRAINT "Session_discount_shape"
  CHECK (
    ("discountKind" IS NULL AND "discountValue" IS NULL AND "discountBearer" IS NULL
      AND "discountBranchPart" IS NULL AND "discountReason" IS NULL
      AND "discountSplitKind" IS NULL AND "discountSplitValue" IS NULL)
    OR ("discountKind" IS NOT NULL AND "discountValue" IS NOT NULL AND "discountBearer" IS NOT NULL
      AND "discountReason" IS NOT NULL AND "discountValue" > 0
      AND ("discountKind" <> 'PERCENT' OR "discountValue" <= 100)
      AND ("discountBranchPart" IS NULL OR "discountBranchPart" >= 0)
      AND (("discountSplitKind" IS NULL) = ("discountSplitValue" IS NULL))
      AND (
        -- Branch or Teacher: no part, no split.
        ("discountBearer" <> 'SPLIT' AND "discountBranchPart" IS NULL AND "discountSplitKind" IS NULL)
        -- A split set before Z5: its part only (reads as AMOUNT).
        OR ("discountBearer" = 'SPLIT' AND "discountSplitKind" IS NULL AND "discountBranchPart" IS NOT NULL)
        -- A split as an amount: the part, and the split as entered is that part.
        OR ("discountBearer" = 'SPLIT' AND "discountSplitKind" = 'AMOUNT'
          AND "discountBranchPart" IS NOT NULL AND "discountSplitValue" = "discountBranchPart")
        -- A split as a percent of the discount: 0–100, no stored part.
        OR ("discountBearer" = 'SPLIT' AND "discountSplitKind" = 'PERCENT'
          AND "discountBranchPart" IS NULL AND "discountSplitValue" BETWEEN 0 AND 100)
      ))
  );
