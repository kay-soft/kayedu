-- BUG6 (D-BUG6-2): which part of a premium is a yearly plan. Additive.
-- The exclusive end instant of the yearly plan, or null when the premium is not
-- yearly. Read only by lib/auth/premium.ts, written only by lib/db/premium.ts.
ALTER TABLE "User" ADD COLUMN "premiumYearlyUntil" TIMESTAMP(3);

-- Existing premium: yearly when a standing 12-month payment covers it now or
-- ahead. The yearly part ends with that payment's last day (the Cairo midnight
-- after it), and never after the premium itself.
UPDATE "User" AS u
SET "premiumYearlyUntil" = LEAST(
  paid."lastDay" AT TIME ZONE 'Africa/Cairo' AT TIME ZONE 'UTC',
  u."premiumUntil"
)
FROM (
  SELECT p."teacherUserId", (MAX(p."periodTo") + 1)::timestamp AS "lastDay"
  FROM "PlatformPayment" p
  WHERE p."teacherUserId" IS NOT NULL
    AND p."voidedAt" IS NULL
    AND p."periodTo" = (p."periodFrom" + INTERVAL '12 months' - INTERVAL '1 day')::date
  GROUP BY p."teacherUserId"
) AS paid
WHERE paid."teacherUserId" = u."id"
  AND u."premiumUntil" > (now() AT TIME ZONE 'UTC')
  AND paid."lastDay" AT TIME ZONE 'Africa/Cairo' > now();
