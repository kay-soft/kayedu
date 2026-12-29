import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { paymentProofLink } from "@/lib/db/payment-proofs";
import { logBestEffort } from "@/lib/log";

/**
 * The picture of a transfer to KayEdu (D-SUB-8). For a platform admin only —
 * `paymentProofLink` asks again — and a 404 for everybody else, so nobody learns
 * that one exists. It redirects to a signed URL that stops working after 10
 * minutes; nothing is cached.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ proofId: string }> }) {
  const { proofId } = await params;
  const notFound = new NextResponse(null, { status: 404 });
  const user = await getCurrentUser();
  if (!user?.isPlatformAdmin) return notFound;
  const signed = await paymentProofLink(prisma, { actorUserId: user.id, proofId }).catch(logBestEffort("payment proof signed URL"));
  if (!signed) return notFound;
  const response = NextResponse.redirect(signed, 302);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
