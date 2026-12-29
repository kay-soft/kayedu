import { NextResponse } from "next/server";

import { getAuthUser } from "@/lib/auth/session";

/**
 * "Is this browser signed in?" (D-SUB-6) — yes or no, and nothing about whom.
 * The pages made ahead of time are one copy for everyone, so their header asks
 * here instead of showing "Sign in" to a person who already is. Reading it
 * opens nothing: every page behind a sign-in checks for itself.
 */
export async function GET() {
  return NextResponse.json({ signedIn: Boolean(await getAuthUser()) }, { headers: { "Cache-Control": "no-store" } });
}
