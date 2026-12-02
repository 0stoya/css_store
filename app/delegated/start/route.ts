import { NextResponse, type NextRequest } from "next/server";
import { getAdminPortalUrl } from "@/lib/config";
import { beginDelegation, delegationId, newBrowserGeneration } from "@/lib/delegation-session";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const companyId = delegationId(params.get("companyId"));
  const actorId = delegationId(params.get("actorId"));
  const userId = delegationId(params.get("userId"));
  if (!companyId || !actorId || !userId || actorId === userId) {
    return new NextResponse("Invalid delegation selection.", { status: 400 });
  }
  // The Store creates the handoff generation. No hostname or callback input.
  const generation = newBrowserGeneration();
  const { state, challenge } = await beginDelegation(companyId, actorId, userId, generation);
  const destination = new URL("/portal/impersonation", getAdminPortalUrl());
  for (const [key, value] of Object.entries({companyId, actorId, userId, state, challenge, generation})) {
    destination.searchParams.set(key, String(value));
  }
  destination.hash = "portal-users";
  const response = NextResponse.redirect(destination, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
