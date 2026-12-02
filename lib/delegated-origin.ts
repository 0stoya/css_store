/** Same-origin route scope: no wildcard hosts, no credential in any URL. */
export const SCOPE_HEADER = "x-css-store-delegation-scope";
export const ACTION_SCOPE_HEADER = "x-css-store-delegation-action";
export const FORM_SCOPE = "css_delegation_scope";
export const SHOP_ROOT = "/delegated/shop";
export const HANDOFF_ROOT = "/delegated/handoff";
const GENERATION = /^s-([0-9]{10})-[a-f0-9]{32}$/;
const SCOPE = /^(s-[0-9]{10}-[a-f0-9]{32})~([a-f0-9]{32})$/;

export function validBrowserGeneration(value: unknown): value is string {
  return typeof value === "string" && GENERATION.test(value);
}
export function freshBrowserGeneration(value: unknown, now = Math.floor(Date.now() / 1000)): value is string {
  if (!validBrowserGeneration(value)) return false;
  const age = now - Number(value.slice(2, 12));
  return age >= -5 && age <= 120;
}
export function parseShopScope(value: unknown): { scope: string; generation: string; fingerprint: string } | null {
  if (typeof value !== "string") return null;
  const match = SCOPE.exec(value);
  return match ? { scope: value, generation: match[1], fingerprint: match[2] } : null;
}
export function scopedCookieName(scope: string): string {
  if (!parseShopScope(scope)) throw new Error("Invalid shopping scope.");
  return "__Secure-css_delegation_" + scope;
}
export function shopPrefix(scope: string): string {
  if (!parseShopScope(scope)) throw new Error("Invalid shopping scope.");
  return SHOP_ROOT + "/" + scope;
}
export function handoffPrefix(generation: string): string {
  if (!validBrowserGeneration(generation)) throw new Error("Invalid handoff.");
  return HANDOFF_ROOT + "/" + generation;
}
export function parseShopPath(path: string) {
  if (!path.startsWith(SHOP_ROOT + "/")) return null;
  const rest = path.slice(SHOP_ROOT.length + 1);
  const slash = rest.indexOf("/");
  const scope = parseShopScope(slash === -1 ? rest : rest.slice(0, slash));
  return scope ? { ...scope, path: slash === -1 ? "/" : rest.slice(slash) } : null;
}
const SHOP_PATHS = new Set([
  "/", "/catalogue", "/basket", "/checkout/employee", "/checkout/delivery",
  "/checkout/payment", "/checkout/confirmation", "/api/basket/images",
  "/api/basket/summary", "/api/catalogue/badges", "/api/catalogue/suggest",
  "/api/navigation/categories",
]);
export function allowedDelegatedPath(path: string): boolean {
  if (SHOP_PATHS.has(path)) return true;
  const match = /^\/(?:product|catalogue\/category)\/([^/]+)$/.exec(path);
  if (!match) return false;
  try {
    const value = decodeURIComponent(match[1]);
    return value !== "." && value !== ".." && !/[\u0000-\u001f\u007f\\]/.test(value);
  } catch { return false; }
}
export function scopedStorePath(scope: string | null, href: string): string {
  if (!scope) return href;
  const prefix = shopPrefix(scope);
  // Only known local shopping paths are admitted. Do not let links, redirects
  // or fetches from this context silently fall into the ordinary Store.
  const query = href.search(/[?#]/);
  const path = query < 0 ? href : href.slice(0, query);
  const suffix = query < 0 ? "" : href.slice(query);
  if (path === "/delegated") return prefix + suffix;
  if (path === "/") return prefix + "/catalogue" + suffix;
  if (allowedDelegatedPath(path)) return prefix + path + suffix;
  const current = parseShopPath(path);
  if (current?.scope === scope && allowedDelegatedPath(current.path)) return href;
  return prefix;
}
export function storeOrigin(): URL {
  const raw = process.env.CSS_STORE_URL?.trim();
  if (!raw) throw new Error("CSS_STORE_URL is required for company impersonation.");
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("CSS_STORE_URL must be the existing clean HTTPS Store origin.");
  }
  return url;
}
