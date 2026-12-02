/** One app, two distinct host-only browser contexts. Never trust forwarded host. */
export function delegatedStoreOrigin(): URL | null {
  const raw = process.env.CSS_DELEGATED_STORE_URL?.trim();
  if (!raw) return null;
  const primary = process.env.CSS_STORE_URL?.trim();
  if (!primary) throw new Error("CSS_STORE_URL is required for isolated delegated shopping.");
  const url = new URL(raw);
  const ordinary = new URL(primary);
  if (url.protocol !== "https:" || ordinary.protocol !== "https:"
    || url.hostname === ordinary.hostname || url.username || url.password
    || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Delegated Store requires a distinct HTTPS hostname.");
  }
  return url;
}
export function isDelegatedOriginHost(host: string | null): boolean {
  const origin = delegatedStoreOrigin();
  return origin !== null && host?.toLowerCase() === origin.host.toLowerCase();
}

export function allowedDelegatedPath(path: string): boolean {
  if (["/delegated", "/delegated/start", "/delegated/callback", "/api/health"].includes(path)) return true;
  if (["/", "/catalogue", "/basket", "/checkout/employee", "/checkout/delivery", "/checkout/payment", "/checkout/confirmation",
    "/api/basket/images", "/api/basket/summary", "/api/catalogue/badges", "/api/catalogue/suggest", "/api/navigation/categories"].includes(path)) return true;
  return /^\/(?:product|catalogue\/category)\/[^/]+$/.test(path);
}
