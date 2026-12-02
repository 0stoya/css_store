import { NextResponse, type NextRequest } from "next/server";
import { getAdminPortalUrl } from "@/lib/config";
import { beginDelegation, delegationId, getDelegatedToken } from "@/lib/delegation-session";
import { browserGenerationOrigin, delegatedStoreOrigin, isDelegationEntryHost } from "@/lib/delegated-origin";
import { createDelegationLaunch } from "@/lib/delegation-launch";

export const dynamic = "force-dynamic";

function local(location: string) {
  return new NextResponse(null, { status: 303, headers: {
    Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
  } });
}

export async function GET(request: NextRequest) {
  if (await getDelegatedToken()) return local("/delegated");
  const params = request.nextUrl.searchParams;
  const companyId = delegationId(params.get("companyId"));
  const actorId = delegationId(params.get("actorId"));
  const userId = delegationId(params.get("userId"));
  if (!companyId || !actorId || !userId || actorId === userId) return local("/delegated?error=start");
  const configured = delegatedStoreOrigin();
  if (configured) {
    // Only the entry host can launch, and every launch uses a new hostname.
    if (!isDelegationEntryHost(request.headers.get("host"))) return local("/delegated?error=start");
    const launch = createDelegationLaunch(companyId, actorId, userId);
    const bootstrap = new URL("/delegated/bootstrap", browserGenerationOrigin(launch.generation));
    bootstrap.searchParams.set("companyId", String(companyId));
    bootstrap.searchParams.set("actorId", String(actorId));
    bootstrap.searchParams.set("userId", String(userId));
    bootstrap.searchParams.set("seal", launch.seal);
    const response = NextResponse.redirect(bootstrap, 303);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }
  const { state, challenge } = await beginDelegation(companyId, actorId, userId);
  const destination = new URL("/portal/impersonation", getAdminPortalUrl());
  destination.searchParams.set("companyId", String(companyId));
  destination.searchParams.set("actorId", String(actorId));
  destination.searchParams.set("userId", String(userId));
  destination.searchParams.set("state", state);
  destination.searchParams.set("challenge", challenge);
  const response = NextResponse.redirect(destination, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
