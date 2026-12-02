import { NextResponse, type NextRequest } from "next/server";
import { allowedDelegatedPath, delegatedStoreOrigin, isDelegatedOriginHost } from "@/lib/delegated-origin";

export function proxy(request: NextRequest) {
  if (!isDelegatedOriginHost(request.headers.get("host"))) return NextResponse.next();
  const path = request.nextUrl.pathname;
  const origin = delegatedStoreOrigin()!;
  const token = request.cookies.get("css_delegation_shop")?.value;
  const entry = path === "/delegated" || path === "/delegated/start" || path === "/delegated/callback" || path === "/api/health";
  const method = request.method;
  const valid = allowedDelegatedPath(path) && (entry || /^cssimp1_[A-Za-z0-9_-]{43}$/.test(token ?? ""));
  // No normal login, account-management, SSO, PunchOut or Staff route on
  // this origin, and no unsafe POST redirect into another user's session.
  if (!valid || (method !== "GET" && method !== "HEAD" && (method !== "POST" || request.headers.get("origin") !== origin.origin))) {
    if (method !== "GET" && method !== "HEAD") return new NextResponse("Delegated session unavailable.", { status: 403 });
    return NextResponse.redirect(new URL("/delegated", origin), 303);
  }
  const response = NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
export const config = { matcher: ["/((?!_next/static|_next/image|css-logo.png|always-in-stock.png|favicon.ico).*)"] };
