import { cookies } from "next/headers";
import { isDelegatedShoppingRequest } from "@/lib/delegation-session";

const COOKIE = "css_store_punchout";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export async function getPunchOutBrowserToken() {
  if (await isDelegatedShoppingRequest()) return null;
  const value = (await cookies()).get(COOKIE)?.value || null;
  return value && TOKEN_PATTERN.test(value) ? value : null;
}
export async function setPunchOutBrowserToken(token: string, maxAgeSeconds: number) {
  if (await isDelegatedShoppingRequest()) throw new Error("PunchOut is unavailable in delegated shopping.");
  if (!TOKEN_PATTERN.test(token)) throw new Error("Invalid PunchOut browser token.");
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "lax", path: "/", maxAge: maxAgeSeconds,
  });
}
export async function clearPunchOutBrowserToken() {
  if (await isDelegatedShoppingRequest()) throw new Error("PunchOut is unavailable in delegated shopping.");
  (await cookies()).delete(COOKIE);
}
