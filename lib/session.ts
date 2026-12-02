import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDelegatedToken, getDelegationScope, isDelegatedShoppingRequest } from "@/lib/delegation-session";
import { scopedStorePath, ACTION_SCOPE_HEADER, FORM_SCOPE } from "@/lib/delegated-origin";

const COOKIE = "css_store_customer";
const IMPERSONATION_COOKIE = "css_store_impersonation";
const SESSION_SECONDS = 60 * 60 * 8;

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_SECONDS,
  };
}

export async function getCustomerToken() {
  if (await isDelegatedShoppingRequest()) return getDelegatedToken();
  const token = (await cookies()).get(COOKIE)?.value || null;
  return token?.startsWith("cssimp1_") ? null : token;
}

/** A server action must retain the scope of the page that rendered its form.
 * Missing/mismatched markers fail before any ordinary or delegated cart work.
 */
export async function assertStoreActionScope(formData?: FormData) {
  const scope = await getDelegationScope();
  const action = (await headers()).get(ACTION_SCOPE_HEADER) === "1";
  const marker = formData?.get(FORM_SCOPE) ?? null;
  if ((scope && (action || formData !== undefined) && marker !== scope)
    || (!scope && marker !== null && marker !== "")) {
    throw new Error("This shopping form belongs to a different or ended session. Reopen the correct basket.");
  }
}

export async function requireCustomerToken(formData?: FormData) {
  await assertStoreActionScope(formData);
  const token = await getCustomerToken();
  if (!token) redirect(scopedStorePath(await getDelegationScope(), await isDelegatedShoppingRequest() ? "/delegated" : "/login"));
  return token;
}

export async function getStorePath(path: string) {
  return scopedStorePath(await getDelegationScope(), path);
}

/** Resolve once, keep native redirect's synchronous never-returning contract. */
export async function getStoreRedirect(nativeRedirect: typeof redirect) {
  const scope = await getDelegationScope();
  return (path: string): never => nativeRedirect(scopedStorePath(scope, path));
}

export async function isCustomerImpersonation() {
  if (await isDelegatedShoppingRequest()) return false;
  return (await cookies()).get(IMPERSONATION_COOKIE)?.value === "1";
}

export async function setCustomerToken(token: string) {
  if (await isDelegatedShoppingRequest() || token.startsWith("cssimp1_")) throw new Error("Ordinary customer sessions cannot hold delegated credentials.");
  const store = await cookies();
  store.set(COOKIE, token, cookieOptions());
  store.set(IMPERSONATION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
}

export async function setCustomerImpersonation() {
  if (await isDelegatedShoppingRequest()) throw new Error("Ordinary customer sessions are unavailable in delegated shopping.");
  (await cookies()).set(IMPERSONATION_COOKIE, "1", cookieOptions());
}

export async function clearCustomerToken() {
  if (await isDelegatedShoppingRequest()) throw new Error("Ordinary customer sessions are unavailable in delegated shopping.");
  const store = await cookies();
  store.set(COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  store.set(IMPERSONATION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
}
