import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { freshBrowserGeneration } from "@/lib/delegated-origin";

/** Seal only public launch identities. Never transfer a credential in a URL. */
function signLaunch(generation: string, companyId: number, actorId: number, userId: number): string {
  const key = process.env.CSS_STORE_ORDER_CHANNEL_SIGNING_KEY;
  if (!key || key.length < 32 || process.env.CSS_STORE_ORDER_CHANNEL_ENABLED !== "1") {
    throw new Error("Delegated Store launch signing is unavailable.");
  }
  return createHmac("sha256", key).update(
    ["css-delegation-launch-v1", generation, companyId, actorId, userId].join("\n")
  ).digest("hex");
}

export function createDelegationLaunch(companyId: number, actorId: number, userId: number) {
  const generation = "s-" + Math.floor(Date.now() / 1000) + "-" + randomBytes(16).toString("hex");
  return { generation, seal: signLaunch(generation, companyId, actorId, userId) };
}

export function validDelegationLaunch(generation: unknown, companyId: number, actorId: number, userId: number, seal: unknown): boolean {
  if (!freshBrowserGeneration(generation) || typeof seal !== "string" || !/^[a-f0-9]{64}$/.test(seal)) return false;
  const expected = signLaunch(generation, companyId, actorId, userId);
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(seal, "hex"));
}
