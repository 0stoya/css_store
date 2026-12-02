import { NextResponse, type NextRequest } from "next/server";
import { isAppSwitchValue } from "@/lib/app-switch-session";
import { delegatedStoreOrigin, freshBrowserGeneration } from "@/lib/delegated-origin";
import { consumeDelegation, getBrowserGeneration, getDelegatedToken, setDelegatedToken } from "@/lib/delegation-session";
import { exchangeDelegation, getDelegationStatus, stopDelegation } from "@/lib/magento/delegation";

export const dynamic = "force-dynamic";

function local(location: string) {
  return new NextResponse(null, { status: 303, headers: {
    Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
  } });
}

export async function GET(request: NextRequest) {
  if (await getDelegatedToken()) return local("/delegated");
  const generation = await getBrowserGeneration();
  if (delegatedStoreOrigin() && !freshBrowserGeneration(generation)) return local("/delegated?error=callback");
  const code = request.nextUrl.searchParams.get("code");
  const expected = await consumeDelegation(request.nextUrl.searchParams.get("state"));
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
    await setDelegatedToken(issued, exchange.expires_at);
    return local("/delegated");
  } catch {
    if (issued) {
      try { await stopDelegation(issued); } catch { /* No local session is installed. Server expiry remains bounded. */ }
    }
    return local("/delegated?error=callback");
  }
}
