import { NextResponse, type NextRequest } from "next/server";
import { allowedDelegatedPath, browserGenerationForHost, browserGenerationOrigin, delegatedStoreOrigin, isDelegatedOriginHost, isDelegationEntryHost } from "@/lib/delegated-origin";

export function proxy(request: NextRequest) {
  const host = request.headers.get("host");
  if (!isDelegatedOriginHost(host)) return NextResponse.next();
  const path = request.nextUrl.pathname;
  const generation = browserGenerationForHost(host);
  const entryHost = isDelegationEntryHost(host);
  if (!generation && !entryHost) return new NextResponse("Unknown delegated origin.", { status: 404 });
  const origin = generation ? browserGenerationOrigin(generation) : delegatedStoreOrigin()!;
  const raw = request.cookies.get("__Host-css_delegation_shop")?.value ?? "";
  const prefix = generation ? generation + ":" : "";
  const token = raw.startsWith(prefix) ? raw.slice(prefix.length) : "";
  const entry = path === "/delegated" || path === "/api/health"
    || (entryHost && path === "/delegated/start")
    || (Boolean(generation) && (path === "/delegated/bootstrap" || path === "/delegated/callback"));
  const method = request.method;
  const valid = allowedDelegatedPath(path) && (entry || (generation !== null
    && path !== "/delegated/start" && /^cssimp1_[A-Za-z0-9_-]{43}$/.test(token)));
  // GET/HEAD may navigate; a stale POST must never redirect into another context.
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
