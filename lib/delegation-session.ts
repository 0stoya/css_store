import { cookies, headers } from "next/headers";
import { isDelegatedOriginHost } from "@/lib/delegated-origin";
import { beginAppSwitch, consumeAppSwitchState } from "@/lib/app-switch-session";

const PATH = "/delegated";
const TARGET = "css_delegation_target";
const TOKEN = "css_delegation_session";
const SHOP_TOKEN = "css_delegation_shop";

export async function isDelegatedShoppingHost() {
  return isDelegatedOriginHost((await headers()).get("host"));
}

async function tokenCookie() {
  return await isDelegatedShoppingHost()
    ? { name: SHOP_TOKEN, path: "/" } : { name: TOKEN, path: PATH };
}

function options(maxAge: number) {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: PATH, maxAge };
}

export function delegationId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number <= 2147483647 ? number : null;
}

export function validDelegationToken(value: unknown): value is string {
  return typeof value === "string" && /^cssimp1_[A-Za-z0-9_-]{43}$/.test(value);
}

export async function beginDelegation(companyId: number, actorId: number, userId: number) {
  const store = await cookies();
  store.set(TARGET, [companyId, actorId, userId].join(":"), options(120));
  return beginAppSwitch(PATH);
}

export async function consumeDelegation(state: string | null) {
  const store = await cookies();
  const raw = store.get(TARGET)?.value ?? "";
  store.set(TARGET, "", options(0));
  const verifier = await consumeAppSwitchState(state, PATH);
  const parts = raw.split(":");
  if (!verifier || parts.length !== 3) return null;
  const [companyId, actorId, userId] = parts.map(delegationId);
  return companyId && actorId && userId && actorId !== userId
    ? { companyId, actorId, userId, verifier } : null;
}

export async function getDelegatedToken() {
  const cookie = await tokenCookie();
  const token = (await cookies()).get(cookie.name)?.value;
  return validDelegationToken(token) ? token : null;
}

export async function setDelegatedToken(token: string, expiresAt: number) {
  const ttl = expiresAt - Math.floor(Date.now() / 1000);
  if (!validDelegationToken(token) || !Number.isInteger(ttl) || ttl <= 0 || ttl > 900) {
    throw new Error("Invalid delegated session.");
  }
  const cookie = await tokenCookie();
  (await cookies()).set(cookie.name, token, { ...options(ttl), path: cookie.path });
}

export async function clearDelegatedToken() {
  const cookie = await tokenCookie();
  (await cookies()).set(cookie.name, "", { ...options(0), path: cookie.path });
}
