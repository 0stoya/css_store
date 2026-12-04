import { createHmac, randomBytes } from "node:crypto";
import { requestCustomerPasswordReset } from "@/lib/magento/auth";

export const RECOVERY_RESPONSE = "If an account exists for that email address, a new link can be sent. Please check your inbox and junk folder. If nothing arrives, try again later or contact your company administrator.";

// Small per-process guard in addition to Magento's authoritative native
// rate limits. Bounded memory, no clear-text email storage, no token storage.
// A restart resets this additional guard; never disable native protection.
const secret = randomBytes(32);
const requests = new Map<string, number>();
const recent: number[] = [];
const WINDOW = 60_000;
const MAX_RECENT = 20;
const MAX_KEYS = 2000;

export function normalizeRecoveryEmail(value: unknown) {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

function admit(email: string, now: number) {
  while (recent.length && recent[0] <= now - WINDOW) recent.shift();
  for (const [key, at] of requests) if (at <= now - WINDOW) requests.delete(key);
  const key = createHmac("sha256", secret).update(email).digest("hex");
  if (requests.has(key) || recent.length >= MAX_RECENT || requests.size >= MAX_KEYS) return false;
  requests.set(key, now);
  recent.push(now);
  return true;
}

export async function requestRecovery(email: string) {
  if (!normalizeRecoveryEmail(email)) return;
  if (!admit(email, Date.now())) return;
  try {
    // Do not expose success, absence, lockout, CAPTCHA or rate-limit detail.
    // No retry: the message may have been accepted before a failure.
    await requestCustomerPasswordReset(email);
  } catch {
    // Deliberately no email, token, raw upstream errors or response logged.
  }
}
