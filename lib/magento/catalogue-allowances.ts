import { unstable_rethrow } from "next/navigation";
import { magentoGraphQL } from "@/lib/magento/client";
import { limitsEnabled } from "@/lib/magento/employee-basket-limit";
import { getEmployeeCatalogueMode, requireSelectedEmployee } from "@/lib/employee-catalogue";
import { getDelegationScope } from "@/lib/delegation-session";
import { assertNormalCheckoutSession } from "@/lib/punchout/guard";

type Row = { sku: string; active: boolean; remaining: number; basket: number; additional: number };
type Page = { company_id: number; employee_id: number | null; items: Row[] };
export type CardAllowance = {
  label: string; state: "available" | "full" | "empty" | "over";
  employee: boolean; active: boolean; scope: string | null;
};
const quantity = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 });
const query = `
  query StoreCatalogueAllowances($skus: [String!]!, $employee: Int, $include: Boolean!) {
    css_catalogue_allowances(skus: $skus, employee_id: $employee, include_employee: $include) {
      company_id employee_id items { sku active remaining basket additional }
    }
  }
`;

export async function catalogueAllowances(token: string, company: number | undefined, products: {sku: string}[]) {
  const empty = new Map<string, CardAllowance>();
  const skus = new Set(products.map(p => p.sku));
  if (!company || !skus.size || skus.size > 48 || skus.has("")) return empty;
  try {
    const mode = await getEmployeeCatalogueMode(token);
    const include = limitsEnabled();
    if (mode && (!include || mode.multiEmployeeBasket || mode.companyId !== company)) return empty;
    const employee = mode ? (await requireSelectedEmployee(mode)).employeeId : null;
    await assertNormalCheckoutSession();
    const scope = await getDelegationScope();
    const { css_catalogue_allowances: page } = await magentoGraphQL<{css_catalogue_allowances: Page | null}>(
      query, { skus: [...skus], employee, include }, token);
    if (!page || page.company_id !== company || !Array.isArray(page.items)
      || (mode && page.employee_id !== employee)) return empty;
    const staff = page.employee_id !== null;
    if (staff && (!include || !Number.isSafeInteger(page.employee_id) || page.employee_id! < 1)) return empty;

    const result = new Map<string, CardAllowance>();
    for (const row of page.items) {
      if (!row || !skus.has(row.sku) || result.has(row.sku) || typeof row.active !== "boolean"
        || ![row.remaining, row.basket, row.additional].every(n => Number.isFinite(n) && n >= 0)
        || (!row.active && (!staff || row.remaining !== 0)) || row.additional > row.remaining
        || Math.abs(Math.max(0, row.remaining - row.basket) - row.additional) > 0.00005) return empty;
      const state = !row.active ? "empty" : row.basket > row.remaining ? "over" :
        row.remaining === 0 ? "empty" : row.additional === 0 ? "full" : "available";
      const label = {
        available: quantity.format(row.additional) + " available to add",
        empty: "No allowance available",
        full: "Full allowance in basket",
        over: "Basket exceeds your allowance",
      }[state];
      result.set(row.sku, { label, state, employee: staff, active: row.active, scope });
    }
    return result;
  } catch (error) {
    // Optional read only. Never show buyer numbers for an employee or guess on errors.
    unstable_rethrow(error);
    return empty;
  }
}
