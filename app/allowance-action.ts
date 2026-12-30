"use server";

import { unstable_rethrow } from "next/navigation";
import { requireCustomerToken } from "@/lib/session";
import { assertNormalCheckoutSession } from "@/lib/punchout/guard";
import { assertEmployeeCatalogueProduct, getEmployeeCatalogueMode, requireSelectedEmployee } from "@/lib/employee-catalogue";
import { limitsEnabled } from "@/lib/magento/employee-basket-limit";
import { magentoGraphQL } from "@/lib/magento/client";
import { validBreakdown, type Breakdown } from "@/lib/allowance-details";

const query = `
  query StoreAllowanceDetails($staff: Boolean!, $employee: Int, $sku: String, $uid: String, $group: Int) {
    customerCart {
      css_allowance_details(for_employee: $staff, employee_id: $employee, product_sku: $sku, line_uid: $uid, basket_product_id: $group) {
        employee_name main_limit main_days main_purchased main_last_day
        rolling_limit rolling_days rolling_purchased basket_quantity additional
      }
    }
  }
`;

export async function readAllowanceDetails(form: FormData): Promise<Breakdown | null> {
  const token = await requireCustomerToken(form);
  try {
    const staff = form.get("subject") === "employee";
    const sku = String(form.get("sku") ?? "").trim() || null;
    const uid = String(form.get("uid") ?? "").trim() || null;
    const group = form.has("group") ? Number(form.get("group")) : null;
    if ([sku, uid, group].filter(x => x !== null).length !== 1 || (sku && sku.length > 255)
      || (uid && (!staff || uid.length > 128)) || (staff && !limitsEnabled())
      || (group !== null && (staff || !Number.isSafeInteger(group) || group < 1))) return null;
    await assertNormalCheckoutSession();
    const mode = await getEmployeeCatalogueMode(token);
    if (mode && (!staff || mode.multiEmployeeBasket)) return null;
    const employee = mode ? (await requireSelectedEmployee(mode)).employeeId : null;
    if (sku && mode) await assertEmployeeCatalogueProduct(token, sku, employee ?? undefined);
    const data = await magentoGraphQL<{customerCart: {css_allowance_details: Breakdown | null}}>(
      query, { staff, employee, sku, uid, group }, token);
    const details = data.customerCart?.css_allowance_details;
    return validBreakdown(details, staff) ? details : null;
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}
