import { unstable_rethrow } from "next/navigation";
import { getEmployeeCatalogueMode, requireSelectedEmployee } from "@/lib/employee-catalogue";
import { magentoGraphQL } from "@/lib/magento/client";
import type { EmployeeOrdering } from "@/lib/magento/employee";

type Ordering = Pick<EmployeeOrdering, "usesEmployee" | "multiEmployeeBasket">;
type Line = { uid: string; sku: string; quantity: number; maximum: number; remaining: number };
type Limit = { employee_name: string; remaining: number | null; additional: number | null; lines: Line[] };
type Request = { cartId?: string; sku?: string; reassignTo?: number; catalogueChoice?: number };
const unavailable = "We couldn’t check the employee allowance. Refresh the page and try again.";
const query = /* GraphQL */ `
  query StoreEmployeeBasketLimit($employeeId: Int, $sku: String, $reassign: Boolean) {
    customerCart {
      id
      css_employee_basket_limit(employee_id: $employeeId, product_sku: $sku, reassign: $reassign) {
        employee_name remaining additional
        lines { uid sku quantity maximum remaining }
      }
    }
  }
`;

export function limitsEnabled(ordering?: Ordering) {
  return process.env.CSS_STORE_EMPLOYEE_ALLOWANCE_ENABLED === "1"
    && (!ordering || (ordering.usesEmployee && !ordering.multiEmployeeBasket));
}

function valid(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}

async function read(token: string, ordering: Ordering, request: Request): Promise<Limit | null> {
  if (!limitsEnabled(ordering)) return null;
  const mode = request.catalogueChoice ? null : await getEmployeeCatalogueMode(token);
  const selected = mode && !mode.multiEmployeeBasket ? await requireSelectedEmployee(mode) : null;
  if (selected && request.reassignTo && selected.employeeId !== request.reassignTo) {
    throw new Error("Choose the employee selected in the catalogue.");
  }
  const { customerCart } = await magentoGraphQL<{
    customerCart: { id: string; css_employee_basket_limit: Limit | null };
  }>(query, {
    employeeId: request.catalogueChoice ?? request.reassignTo ?? selected?.employeeId ?? null,
    sku: request.sku ?? null,
    reassign: Boolean(request.reassignTo),
  }, token);
  if (!customerCart?.id || (request.cartId && request.cartId !== customerCart.id)) {
    throw new Error("Your basket changed. Refresh the page and try again.");
  }
  const limit = customerCart.css_employee_basket_limit;
  if (limit === null) return null;
  if (!limit?.employee_name || !Array.isArray(limit.lines)
    || limit.lines.some(line => !line?.uid || !line.sku || !valid(line.quantity) || !valid(line.maximum) || !valid(line.remaining))
    || (request.sku && (!valid(limit.additional) || !valid(limit.remaining)))) throw new Error(unavailable);
  return limit;
}

export async function previewLimit(token: string, ordering: Ordering, request: Request) {
  try {
    return { limit: await read(token, ordering, request), error: null };
  } catch (error) {
    unstable_rethrow(error);
    return { limit: null, error: unavailable };
  }
}

export function capped(max: number | null | undefined, allowance?: number | null) {
  return allowance == null ? max ?? undefined : Math.min(max ?? Infinity, allowance);
}

export async function checkAddition(token: string, ordering: Ordering, cartId: string, sku: string, quantity: number) {
  const limit = await read(token, ordering, { cartId, sku });
  if (limit && limit.additional !== null && quantity > limit.additional + 1e-8) {
    throw new Error(`${limit.employee_name} can add ${limit.additional} more of ${sku}. Check the quantities already in your basket.`);
  }
}

function adjustment(name: string, line: Line) {
  return `${name} has ${line.remaining} left for ${line.sku} across the basket. ` +
    (line.maximum > 0 ? `Reduce this line to ${line.maximum} or fewer.` : "Remove this line or reduce other items using the same allowance.");
}

export async function checkReplacement(token: string, ordering: Ordering, cartId: string, uid: string, quantity: number) {
  const limit = await read(token, ordering, { cartId });
  if (!limit) return;
  const line = limit.lines.find(row => row.uid === uid);
  if (!line) throw new Error("Your basket changed. Please refresh it.");
  if (quantity > line.maximum && quantity >= line.quantity) throw new Error(adjustment(limit.employee_name, line));
}

export async function checkBasket(token: string, ordering: Ordering, cartId: string, reassignTo?: number) {
  const limit = await read(token, ordering, { cartId, reassignTo });
  assertFits(limit);
}

// An authorised catalogue choice is a preference, never permission to overwrite existing assignments.
export async function checkCatalogueChoice(token: string, employeeId: number) {
  assertFits(await read(token, { usesEmployee: true, multiEmployeeBasket: false }, { catalogueChoice: employeeId }));
}

function assertFits(limit: Limit | null) {
  if (!limit) return;
  const conflict = limit.lines.find(line => line.quantity > line.maximum);
  if (conflict) throw new Error(adjustment(limit.employee_name, conflict));
}
