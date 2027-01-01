import type { CreditPreview } from "@/lib/purchase-allowance";
import { normalizeNativeCart, type NativeCart } from "@/lib/magento/cart-compat";
import type { CartItemSnapshot, CartSnapshot } from "@/lib/magento/cart";
import { getBasketPageItemFailure, magentoGraphQL } from "@/lib/magento/client";
import { getActiveEmployees, type EmployeeOrdering } from "@/lib/magento/employee";

export type BasketPageCart = Pick<
  CartSnapshot,
  "id" | "total_quantity" | "itemsV2" | "prices" | "css_purchase_eligibility" | "css_company_discount"
>;

type BasketPageQuery = CreditPreview & {
  customer: {
    firstname: string;
    lastname: string;
  };
  css_company_context: {
    companies: Array<{
      company_id: number;
      name: string | null;
      selected: boolean;
    }>;
  };
  css_company_employee_configuration: {
    uses_employee: boolean;
    multi_employee_basket: boolean;
  };
  customerCart: NativeCart<BasketPageCart>;
};

// The fallback is a fresh, strict read of all cart lines and their actual
// prices, employee/control data. It never selects the failing resolver.
function basketPageQuery(recovery: boolean) {
  return /* GraphQL */ `
  query ${recovery ? "StoreBasketPageRecovery" : "StoreBasketPage"} {
    customer {
      firstname
      lastname
    }
    css_ordering_capabilities {
      company_id company_user_id can_submit_credit_order can_auto_approve_credit_order
    }
    css_company_context {
      selected_company_id selected_company_user_id
      companies {
        company_id
        name
        selected
      }
    }
    css_company_employee_configuration {
      uses_employee
      multi_employee_basket
    }
    customerCart {
      id
      total_quantity
      items {
        uid
        __typename
        quantity
        product {
          allowance_product_id: id
          sku
          name
          stock_status
          small_image { url label }
          css_stock_info {
            available
            stock_status
            delivery_message
          }
          css_purchase_constraints {
            minimum_quantity
            maximum_quantity
            quantity_increment
            increments_enforced
          }
        }
        prices {
          price { value currency }
          row_total { value currency }
        }
        ... on ConfigurableCartItem {
          ${recovery ? "" : "configured_variant { sku name }"}
          configurable_options { option_label value_label }
        }
        css_kit {
          employee_id
          employee_name
          employee_code
          parent_kit_product_id
        }
        css_employee {
          employee_id
          employee_name
          employee_code
        }
      }
      prices {
        subtotal_excluding_tax { value currency }
        grand_total { value currency }
      }
      css_purchase_eligibility {
        approval_status
        approval_reasons { code product_id label requested available excess main_limit main_used rolling_limit rolling_used days }
        items {
          logical_product_id
          has_active_restriction
          allowed_quantity
          purchased_quantity
          remaining_quantity
          requested_quantity
          status
          reason
        }
      }
      css_company_discount {
        applied
        label
        percent
        amount
        base_amount
        currency
        base_currency
      }
    }
  }
`;
}
const BASKET_PAGE = basketPageQuery(false);
const BASKET_PAGE_RECOVERY = basketPageQuery(true);

// Last-resort view for internal errors on other individual item fields.
// Deliberately omit prices, eligibility and employee fields: a missing
// financial/control value must not be misrepresented as zero or allowed.
const BASKET_RECOVERY_BASIC = /* GraphQL */ `
  query StoreBasketPageRecoveryBasic {
    customer { firstname lastname }
    css_company_context { companies { company_id name selected } }
    customerCart {
      id
      total_quantity
      items {
        uid
        quantity
        product { sku name }
        ... on ConfigurableCartItem {
          configurable_options { option_label value_label }
        }
      }
    }
  }
`;
type RecoveryBasicItem = Pick<CartItemSnapshot, "uid" | "quantity" | "configurable_options"> & {
  product: Pick<CartItemSnapshot["product"], "sku" | "name">;
};
type RecoveryBasicCart = {
  id: string;
  total_quantity: number;
  itemsV2: { items: RecoveryBasicItem[] };
};
type RecoveryBasicQuery = Pick<BasketPageQuery, "customer" | "css_company_context"> & {
  customerCart: NativeCart<RecoveryBasicCart>;
};
export type BasketBasicRecoveryContext = {
  recoveryOnly: true;
  customerName: string;
  selectedCompany: { company_id: number; name: string | null } | null;
  cart: RecoveryBasicCart;
};

async function getBasketBasicRecovery(token: string): Promise<BasketBasicRecoveryContext> {
  const data = await magentoGraphQL<RecoveryBasicQuery>(BASKET_RECOVERY_BASIC, {}, token);
  const selected = data.css_company_context.companies.find(company => company.selected);
  const cart = normalizeNativeCart(data.customerCart);
  // Do not render incomplete positions as real line identities.
  if (!Number.isFinite(cart.total_quantity) || cart.itemsV2.items.some(item =>
    typeof item.product?.sku !== "string" || !item.product.sku.trim()
    || typeof item.product.name !== "string" || !Number.isFinite(item.quantity) || item.quantity <= 0
  )) throw new Error("Magento returned incomplete basket recovery data. Review the basket before retrying.");
  return {
    recoveryOnly: true,
    customerName: `${data.customer.firstname} ${data.customer.lastname}`.trim(),
    selectedCompany: selected ? { company_id: selected.company_id, name: selected.name } : null,
    cart,
  };
}

type BasketWireItem = CartItemSnapshot & { __typename?: string };
type BasketRecovery = { unverifiedItemUids: string[] };

function sameOptions(left: BasketWireItem, right: BasketWireItem) {
  const a = left.configurable_options;
  const b = right.configurable_options;
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length
    && a.every((option, index) => typeof option?.option_label === "string"
      && typeof option?.value_label === "string"
      && option.option_label === b[index]?.option_label
      && option.value_label === b[index]?.value_label);
}

// A GraphQL non-null error can null out one complete cart item. Do not
// correlate the two reads by array position: the cart may have changed.
// Only carry forward presentation metadata for the same UID, parent SKU,
// quantity and selected options. Never use it as checkout/assignment evidence.
function recoverBasketVariants(
  fresh: BasketPageQuery,
  partialData: unknown,
  failedIndexes: number[],
): BasketRecovery {
  const partial = partialData as Partial<BasketPageQuery> | null;
  const current = normalizeNativeCart(fresh.customerCart);
  const priorCart = partial?.customerCart;
  const priorCompanies = partial?.css_company_context?.companies;
  const currentCompanies = fresh.css_company_context.companies;
  const sameContext = priorCart?.id === current.id && Array.isArray(priorCompanies)
    && Array.isArray(currentCompanies)
    && priorCompanies.find(company => company?.selected)?.company_id
      === currentCompanies.find(company => company?.selected)?.company_id;

  const candidates = new Map<string, BasketWireItem>();
  const duplicates = new Set<string>();
  const failed = new Set(failedIndexes);
  if (sameContext && Array.isArray(priorCart?.items)) {
    priorCart.items.forEach((row, index) => {
      if (!row || typeof row.uid !== "string" || !row.uid) return;
      if (candidates.has(row.uid)) duplicates.add(row.uid);
      candidates.set(row.uid, failed.has(index) ? { ...row, configured_variant: null } : row);
    });
  }

  const unverifiedItemUids: string[] = [];
  for (const item of fresh.customerCart.items as BasketWireItem[]) {
    if (item.__typename !== "ConfigurableCartItem") {
      // Magento explicitly identifies the item type on the fresh read.
      // Missing type evidence is not treated as a Simple SKU.
      if (typeof item.__typename !== "string" || !item.__typename) unverifiedItemUids.push(item.uid);
      continue;
    }
    // The recovery query does not request a variant. Never trust an
    // unexpected field returned on the recovery wire.
    item.configured_variant = null;
    const prior = candidates.get(item.uid);
    const variant = prior?.configured_variant;
    if (!prior || duplicates.has(item.uid) || prior.__typename !== item.__typename
        || prior.product?.sku !== item.product?.sku || prior.quantity !== item.quantity
        || !sameOptions(prior, item) || typeof variant?.sku !== "string" || !variant.sku.trim()
        || typeof variant.name !== "string") {
      unverifiedItemUids.push(item.uid);
      continue;
    }
    item.configured_variant = variant;
  }
  // Recovery is presentation-only, even if a concurrent change removed the
  // offending line. A completely successful new basket read is required.
  return { unverifiedItemUids };
}

export type BasketPageContext = {
  recoveryOnly?: false;
  creditPreview?: CreditPreview;
  customerName: string;
  selectedCompany: {
    company_id: number;
    name: string | null;
  } | null;
  cart: BasketPageCart;
  ordering: EmployeeOrdering;
  recovery?: BasketRecovery;
};

export async function getBasketPageContext(token: string): Promise<BasketPageContext | BasketBasicRecoveryContext> {
  let data: BasketPageQuery;
  let recovery: BasketRecovery | undefined;
  try {
    data = await magentoGraphQL<BasketPageQuery>(BASKET_PAGE, {}, token);
  } catch (error) {
    const failure = getBasketPageItemFailure(error);
    if (!failure) throw error;
    if (!failure.variantOnly) return getBasketBasicRecovery(token);
    try {
      data = await magentoGraphQL<BasketPageQuery>(BASKET_PAGE_RECOVERY, {}, token);
    } catch (recoveryError) {
      if (!getBasketPageItemFailure(recoveryError)) throw recoveryError;
      return getBasketBasicRecovery(token);
    }
    recovery = recoverBasketVariants(data, failure.partialData, failure.failedIndexes);
  }
  const configuration = data.css_company_employee_configuration;

  const ordering: EmployeeOrdering = {
    usesEmployee: configuration.uses_employee,
    multiEmployeeBasket: configuration.multi_employee_basket,
    employees: configuration.uses_employee && configuration.multi_employee_basket
      ? await getActiveEmployees(token)
      : [],
  };

  const selectedCompany = data.css_company_context.companies.find((company) => company.selected) || null;

  return {
    customerName: `${data.customer.firstname} ${data.customer.lastname}`.trim(),
    selectedCompany: selectedCompany
      ? { company_id: selectedCompany.company_id, name: selectedCompany.name }
      : null,
    creditPreview: selectedCompany?.company_id === data.css_company_context.selected_company_id ? {
      css_company_context: data.css_company_context,
      css_ordering_capabilities: data.css_ordering_capabilities,
    } : undefined,
    cart: normalizeNativeCart(data.customerCart),
    ordering,
    ...(recovery ? { recovery } : {}),
  };
}
