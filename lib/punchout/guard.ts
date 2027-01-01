import { getCustomerToken } from "@/lib/session";
import { getCustomerContext } from "@/lib/magento/context";
import { getReservedPunchOutCustomerIds } from "@/lib/punchout/config";
import { getPunchOutBrowserToken } from "@/lib/punchout/browser-session";

export async function isReservedPunchOutCustomer(token: string) {
  if (process.env.PUNCHOUT_CONFIG_SOURCE === "commerce" && !token.startsWith("cssimp1_")) {
    const { managedReservation } = await import("@/lib/punchout/managed");
    if (await managedReservation(token)) return true;
  }
  const reserved = getReservedPunchOutCustomerIds();
  if (!reserved.length) return false;
  const current = await getCustomerContext(token);
  const id = current.css_company_context.customer_id;
  if (!id || !Number.isSafeInteger(id) || id < 1) throw new Error("Cannot verify customer identity.");
  return reserved.includes(id);
}

export async function isPunchOutShopping(token: string | null) {
  if (token?.startsWith("cssimp1_")) return false;
  return Boolean(await getPunchOutBrowserToken()) || Boolean(token && await isReservedPunchOutCustomer(token));
}
export async function assertNormalCheckoutSession() {
  // Enforce this from every server-side checkout action, not just the button.
  // Expiry/deletion of the browser PunchOut cookie cannot reopen checkout.
  if (await getPunchOutBrowserToken()) {
    throw new Error("Return your basket to your purchasing system.");
  }
  const token = await getCustomerToken();
  if (token && await isReservedPunchOutCustomer(token)) {
    throw new Error("This account is reserved for PunchOut ordering.");
  }
}
