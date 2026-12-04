"use server";

import { normalizeRecoveryEmail, RECOVERY_RESPONSE, requestRecovery } from "@/lib/password-recovery";

export type RecoveryState = { submitted: boolean; message: string | null };

export async function requestRecoveryAction(_previous: RecoveryState, formData: FormData): Promise<RecoveryState> {
  const email = normalizeRecoveryEmail(formData.get("email"));
  if (!email) return { submitted: false, message: "Enter a valid email address." };
  await requestRecovery(email);
  // Always use the same public response for valid input. Magento retains
  // ownership of the reset, security limits, account lookup and delivery.
  return { submitted: true, message: RECOVERY_RESPONSE };
}
