import { redirect } from "next/navigation";
import { requireCustomerToken } from "@/lib/session";
import { isPunchOutShopping } from "@/lib/punchout/guard";

// Pages, layouts and actions can execute independently. Check before account IO.
export async function requireAccountToken(formData?: FormData) {
  const token = await requireCustomerToken(formData);
  if (await isPunchOutShopping(token)) redirect("/basket");
  return token;
}
