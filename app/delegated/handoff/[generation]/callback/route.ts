import { NextResponse, type NextRequest } from "next/server";
import { isAppSwitchValue } from "@/lib/app-switch-session";
import { freshBrowserGeneration, shopPrefix } from "@/lib/delegated-origin";
import { consumeDelegation, setDelegatedToken } from "@/lib/delegation-session";
import { exchangeDelegation, getDelegationStatus, stopDelegation } from "@/lib/magento/delegation";

export const dynamic = "force-dynamic";

function local(location: string) {
  return new NextResponse(null, { status: 303, headers: {
    Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
  } });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ generation: string }> }) {
  const { generation } = await params;
  if (!freshBrowserGeneration(generation)) return local("/delegated?error=callback");
  const code = request.nextUrl.searchParams.get("code");
  const expected = await consumeDelegation(request.nextUrl.searchParams.get("state"), generation);
  if (!isAppSwitchValue(code) || !expected) return local("/delegated?error=callback");
  let issued: string | null = null;
  try {
    const exchange = await exchangeDelegation(code, expected.verifier);
    issued = exchange.token;
    const status = await getDelegationStatus(issued);
    if (status.actor_user_id !== expected.actorId || status.target_user_id !== expected.userId
      || status.company_id !== expected.companyId || status.expires_at !== exchange.expires_at
      || status.browser_generation !== generation) {
      throw new Error("Delegated identity mismatch.");
    }
    const scope = await setDelegatedToken(issued, exchange.expires_at, generation);
    // Successful shopping sessions need no second confirmation. A status-only
    // credential still lands on the scoped recovery screen, not the catalogue.
    return local(shopPrefix(scope) + (status.checkout_available === true ? "/catalogue" : ""));
  } catch {
    if (issued) {
      try { await stopDelegation(issued); } catch { /* No local credential installed; server expiry remains bounded. */ }
    }
    return local("/delegated?error=callback");
  }
}
