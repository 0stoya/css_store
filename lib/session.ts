import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDelegatedToken, isDelegatedShoppingHost } from "@/lib/delegation-session";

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
  if (await isDelegatedShoppingHost()) return getDelegatedToken();
  const token = (await cookies()).get(COOKIE)?.value || null;
  return token?.startsWith("cssimp1_") ? null : token;
}

export async function requireCustomerToken() {
  const token = await getCustomerToken();
  if (!token) redirect(await isDelegatedShoppingHost() ? "/delegated" : "/login");
  return token;
}

export async function isCustomerImpersonation() {
  if (await isDelegatedShoppingHost()) return false;
  return (await cookies()).get(IMPERSONATION_COOKIE)?.value === "1";
}

export async function setCustomerToken(token: string) {
  if (await isDelegatedShoppingHost() || token.startsWith("cssimp1_")) throw new Error("Ordinary customer sessions cannot hold delegated credentials.");
  const store = await cookies();
  store.set(COOKIE, token, cookieOptions());
  store.set(IMPERSONATION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
}

export async function setCustomerImpersonation() {
  if (await isDelegatedShoppingHost()) throw new Error("Ordinary customer sessions are unavailable on the delegated Store.");
  (await cookies()).set(IMPERSONATION_COOKIE, "1", cookieOptions());
}

export async function clearCustomerToken() {
  if (await isDelegatedShoppingHost()) throw new Error("Ordinary customer sessions are unavailable on the delegated Store.");
  const store = await cookies();
  store.set(COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  store.set(IMPERSONATION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
}
