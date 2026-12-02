/** One Store deployment, one fresh browser origin per shopping handoff. */
const GENERATION = /^s-([0-9]{10})-[a-f0-9]{32}$/;
export function delegatedStoreOrigin(): URL | null {
  const raw = process.env.CSS_DELEGATED_STORE_URL?.trim();
  if (!raw) return null;
  const primary = process.env.CSS_STORE_URL?.trim();
  if (!primary) throw new Error("CSS_STORE_URL is required for isolated delegated shopping.");
  const url = new URL(raw);
  const ordinary = new URL(primary);
  if (url.protocol !== "https:" || ordinary.protocol !== "https:"
    || url.hostname === ordinary.hostname || ordinary.hostname.endsWith("." + url.hostname)
    || url.port || url.username || url.password
    || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Delegated Store requires a distinct HTTPS hostname.");
  }
  return url;
}
export function validBrowserGeneration(value: unknown): value is string {
  return typeof value === "string" && GENERATION.test(value);
}
export function freshBrowserGeneration(value: unknown, now = Math.floor(Date.now() / 1000)): value is string {
  if (!validBrowserGeneration(value)) return false;
  const age = now - Number(value.slice(2, 12));
  return age >= -5 && age <= 120;
}

/** Include invalid descendants so they cannot fall back to the ordinary Store. */
export function isDelegatedOriginHost(host: string | null): boolean {
  const origin = delegatedStoreOrigin();
  const name = host?.toLowerCase();
  return Boolean(origin && name && (name === origin.hostname || name.endsWith("." + origin.hostname)));
}

export function browserGenerationForHost(host: string | null): string | null {
  const origin = delegatedStoreOrigin();
  const name = host?.toLowerCase();
  if (!origin || !name?.endsWith("." + origin.hostname)) return null;
  const label = name.slice(0, -(origin.hostname.length + 1));
  return validBrowserGeneration(label) ? label : null;
}
export function isDelegationEntryHost(host: string | null): boolean {
  const origin = delegatedStoreOrigin();
  return origin !== null && host?.toLowerCase() === origin.hostname;
}
export function browserGenerationOrigin(generation: string): URL {
  const origin = delegatedStoreOrigin();
  if (!origin || !validBrowserGeneration(generation)) throw new Error("Invalid delegated origin.");
  const url = new URL(origin);
  url.hostname = generation + "." + origin.hostname;
  return url;
}

export function allowedDelegatedPath(path: string): boolean {
  if (["/delegated", "/delegated/start", "/delegated/bootstrap", "/delegated/callback", "/api/health"].includes(path)) return true;
  if (["/", "/catalogue", "/basket", "/checkout/employee", "/checkout/delivery", "/checkout/payment", "/checkout/confirmation",
    "/api/basket/images", "/api/basket/summary", "/api/catalogue/badges", "/api/catalogue/suggest", "/api/navigation/categories"].includes(path)) return true;
  return /^\/(?:product|catalogue\/category)\/[^/]+$/.test(path);
}
