import { NextResponse, type NextRequest } from "next/server";
import { SCOPE_HEADER, ACTION_SCOPE_HEADER, SHOP_ROOT, HANDOFF_ROOT,
  parseShopPath, scopedCookieName, shopPrefix, validBrowserGeneration,
  allowedDelegatedPath, storeOrigin } from "@/lib/delegated-origin";

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  // Never accept client-supplied scope headers, including on ordinary paths.
  headers.delete(SCOPE_HEADER);
  headers.delete(ACTION_SCOPE_HEADER);
  const path = request.nextUrl.pathname;
  const isShop = path === SHOP_ROOT || path.startsWith(SHOP_ROOT + "/");
  const isHandoff = path.startsWith(HANDOFF_ROOT + "/");
  const start = path === "/delegated/start";
  if (!isShop && !isHandoff && !start) {
    const response = NextResponse.next({ request: { headers } });
    if (path === "/reset-password" || path === "/forgot-password") {
      response.headers.set("Cache-Control", "private, no-store");
      response.headers.set("Referrer-Policy", "no-referrer");
      response.headers.set("X-Robots-Tag", "noindex, nofollow");
    }
    return response;
  }
  let origin: URL;
  try { origin = storeOrigin(); } catch { return new NextResponse("Company impersonation unavailable.", { status: 503 }); }
  if (request.headers.get("host")?.toLowerCase() !== origin.host.toLowerCase()) {
    return new NextResponse("Invalid Store origin.", { status: 403 });
  }
  const method = request.method;
  if (isShop) {
    const scope = parseShopPath(path);
    if (!scope || !allowedDelegatedPath(scope.path)) return new NextResponse("Unknown delegated route.", { status: 404 });
    const token = request.cookies.get(scopedCookieName(scope.scope))?.value ?? "";
    const sessionPage = scope.path === "/";
    if (!sessionPage && !/^cssimp1_[A-Za-z0-9_-]{43}$/.test(token)) {
      if (method !== "GET" && method !== "HEAD" || scope.path.startsWith("/api/")) return new NextResponse("Delegated session ended.", { status: 403 });
      return NextResponse.redirect(new URL(shopPrefix(scope.scope), origin), 303);
    }
    if (method !== "GET" && method !== "HEAD") {
      if (method !== "POST" || request.headers.get("origin") !== origin.origin) {
        return new NextResponse("Invalid delegated request.", { status: 403 });
      }
      if (!scope.path.startsWith("/api/")) headers.set(ACTION_SCOPE_HEADER, "1");
    }
    headers.set(SCOPE_HEADER, scope.scope);
  } else {
    const parts = path.slice(HANDOFF_ROOT.length + 1).split("/");
    if ((isHandoff && (parts.length !== 2 || !validBrowserGeneration(parts[0]) || parts[1] !== "callback"))
      || (method !== "GET" && method !== "HEAD")) return new NextResponse("Invalid delegation handoff.", { status: 403 });
  }
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}
export const config = { matcher: ["/((?!_next/static|_next/image|css-logo.png|always-in-stock.png|favicon.ico).*)"] };
