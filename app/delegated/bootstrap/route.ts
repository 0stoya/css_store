import { NextResponse, type NextRequest } from "next/server";
import { getAdminPortalUrl } from "@/lib/config";
import { beginDelegation, delegationId, getDelegatedToken } from "@/lib/delegation-session";
import { browserGenerationForHost } from "@/lib/delegated-origin";
import { validDelegationLaunch } from "@/lib/delegation-launch";

export const dynamic = "force-dynamic";

function local(location: string) {
  return new NextResponse(null, { status: 303, headers: {
    Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
  } });
}

export async function GET(request: NextRequest) {
  if (await getDelegatedToken()) return local("/delegated");
  const generation = browserGenerationForHost(request.headers.get("host"));
  const params = request.nextUrl.searchParams;
  const companyId = delegationId(params.get("companyId"));
  const actorId = delegationId(params.get("actorId"));
  const userId = delegationId(params.get("userId"));
  if (!generation || !companyId || !actorId || !userId || actorId === userId
    || !validDelegationLaunch(generation, companyId, actorId, userId, params.get("seal"))) {
    return local("/delegated?error=start");
  }
  const { state, challenge } = await beginDelegation(companyId, actorId, userId);
  const destination = new URL("/portal/impersonation", getAdminPortalUrl());
  for (const [key, value] of Object.entries({companyId, actorId, userId, state, challenge, generation})) {
    destination.searchParams.set(key, String(value));
  }
  const response = NextResponse.redirect(destination, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
