"use server";

import { redirect } from "next/navigation";
import { getAdminPortalUrl } from "@/lib/config";
import { clearDelegatedToken, getDelegatedToken } from "@/lib/delegation-session";
import { stopDelegation } from "@/lib/magento/delegation";
import { assertStoreActionScope, getStorePath } from "@/lib/session";
import { getDelegationScope } from "@/lib/delegation-session";

export async function exitDelegation(formData: FormData) {
  await assertStoreActionScope(formData);
  if (!await getDelegationScope()) throw new Error("No delegated session.");

  const token = await getDelegatedToken();
  if (token) {
    try {
      await stopDelegation(token);
    } catch {
      redirect(await getStorePath("/delegated?error=exit"));
    }
  }
  await clearDelegatedToken();
  redirect(new URL("/portal?view=users#portal-users", getAdminPortalUrl()).toString());
}

export async function leaveLocalDelegation(formData: FormData) {
  await assertStoreActionScope(formData);
  if (!await getDelegationScope()) throw new Error("No delegated session.");
  // Explicit fallback when server exit is unavailable. This does not assert
  // remote revocation or touch any ordinary customer session.
  await clearDelegatedToken();
  redirect(new URL("/portal?view=users&error=Delegated%20server%20exit%20was%20not%20confirmed.#portal-users", getAdminPortalUrl()).toString());
}
