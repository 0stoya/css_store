import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { SCOPE_HEADER, parseShopScope, validBrowserGeneration, freshBrowserGeneration,
  scopedCookieName, shopPrefix, handoffPrefix } from "@/lib/delegated-origin";
import { beginAppSwitch, consumeAppSwitchState } from "@/lib/app-switch-session";

export async function getDelegationScope(): Promise<string | null> {
  return parseShopScope((await headers()).get(SCOPE_HEADER))?.scope ?? null;
}
export async function isDelegatedShoppingRequest() {
  return (await getDelegationScope()) !== null;
}
export async function getBrowserGeneration() {
  return parseShopScope(await getDelegationScope())?.generation ?? null;
}
export function delegationId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number <= 2147483647 ? number : null;
}
export function validDelegationToken(value: unknown): value is string {
  return typeof value === "string" && /^cssimp1_[A-Za-z0-9_-]{43}$/.test(value);
}
function options(path: string, maxAge: number) {
  return { httpOnly: true, secure: true, sameSite: "lax" as const, path, maxAge };
}
function fingerprint(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex").slice(0, 32);
}
export function newBrowserGeneration() {
  return "s-" + Math.floor(Date.now() / 1000) + "-" + randomBytes(16).toString("hex");
}
function namespace(generation: string) { return "_" + generation; }
function targetCookie(generation: string) { return "css_delegation_target" + namespace(generation); }

export async function beginDelegation(companyId: number, actorId: number, userId: number, generation: string) {
  if (!freshBrowserGeneration(generation)) throw new Error("A new handoff is required.");
  const path = handoffPrefix(generation);
  (await cookies()).set(targetCookie(generation), [companyId, actorId, userId].join(":"), options(path, 120));
  return beginAppSwitch(path, namespace(generation));
}
export async function consumeDelegation(state: string | null, generation: string) {
  if (!freshBrowserGeneration(generation)) return null;
  const path = handoffPrefix(generation);
  const store = await cookies();
  const raw = store.get(targetCookie(generation))?.value ?? "";
  store.set(targetCookie(generation), "", options(path, 0));
  const verifier = await consumeAppSwitchState(state, path, namespace(generation));
  const parts = raw.split(":");
  if (!verifier || parts.length !== 3) return null;
  const [companyId, actorId, userId] = parts.map(delegationId);
  return companyId && actorId && userId && actorId !== userId
    ? { companyId, actorId, userId, verifier } : null;
}
export async function getDelegatedToken() {
  const parsed = parseShopScope(await getDelegationScope());
  if (!parsed) return null;
  const token = (await cookies()).get(scopedCookieName(parsed.scope))?.value;
  if (!validDelegationToken(token)) return null;
  // Even if a generation were reclaimed after cache loss, a new credential
  // has a different fingerprint and can never replace the old route.
  return timingSafeEqual(Buffer.from(fingerprint(token), "hex"), Buffer.from(parsed.fingerprint, "hex"))
    ? token : null;
}
export async function setDelegatedToken(token: string, expiresAt: number, generation: string) {
  const ttl = expiresAt - Math.floor(Date.now() / 1000);
  if (!validDelegationToken(token) || !validBrowserGeneration(generation) || !Number.isInteger(ttl) || ttl <= 0 || ttl > 900) {
    throw new Error("Invalid delegated session.");
  }
  const scope = generation + "~" + fingerprint(token);
  (await cookies()).set(scopedCookieName(scope), token, options(shopPrefix(scope), ttl));
  return scope;
}
export async function clearDelegatedToken() {
  const scope = await getDelegationScope();
  if (scope) (await cookies()).set(scopedCookieName(scope), "", options(shopPrefix(scope), 0));
}
export async function scopedPreferenceCookie(name: string) {
  const scope = await getDelegationScope();
  return scope ? { name: name + "_" + scope, path: shopPrefix(scope), maxAge: 900 }
    : { name, path: "/", maxAge: 60 * 60 * 8 };
}
