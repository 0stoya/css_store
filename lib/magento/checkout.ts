import { normalizeNativeCart, type NativeCart } from "@/lib/magento/cart-compat";
import { magentoGraphQL } from "@/lib/magento/client";
import type { CartEmployeeAssignment, CartKitMetadata, CartMoney } from "@/lib/magento/cart";
import type { PurchaseAllowanceEligibility } from "@/lib/purchase-allowance";
import type { SelectedShippingMethod } from "@/lib/magento/shipping";

export type CheckoutPaymentMethod = {
  code: string;
  title: string;
};

export type CheckoutCartItem = {
  uid: string;
  quantity: number;
  product: { allowance_product_id: number | null; sku: string; name: string };
  configured_variant?: { sku: string; name: string } | null;
  configurable_options?: Array<{ option_label: string; value_label: string }> | null;
  css_kit: CartKitMetadata | null;
  css_employee: CartEmployeeAssignment | null;
};

export type CheckoutShippingAddress = {
  firstname: string;
  lastname: string;
  company: string | null;
  street: string[];
  city: string;
  region: { code: string | null; label: string | null } | null;
  postcode: string;
  telephone: string;
  country: { code: string; label: string | null } | null;
  selected_shipping_method: SelectedShippingMethod | null;
};

export type CheckoutContext = {
  customer: {
    firstname: string;
    lastname: string;
  };
  css_company_context: {
    customer_id: number | null;
    selected_company_id: number | null;
    selected_company_user_id: number | null;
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
  customerCart: {
    id: string;
    total_quantity: number;
    itemsV2: { items: CheckoutCartItem[] };
    shipping_addresses: CheckoutShippingAddress[];
    available_payment_methods: CheckoutPaymentMethod[];
    selected_payment_method: CheckoutPaymentMethod | null;
    prices: {
      subtotal_excluding_tax: CartMoney | null;
      grand_total: CartMoney | null;
    } | null;
    css_purchase_eligibility: PurchaseAllowanceEligibility | null;
  };
  css_ordering_capabilities: {
    authenticated: boolean;
    company_context: boolean;
    company_active: boolean;
    can_checkout: boolean;
    can_submit_credit_order: boolean;
    can_auto_approve_credit_order: boolean;
    company_id: number | null;
    company_user_id: number | null;
  };
};

export type CreditOrderSubmission = {
  credit_order_id: number;
  credit_order_number: string | null;
  status: string;
  auto_approved: boolean;
  approval_required: boolean;
  grand_total: number;
  payment_method: string | null;
  order_id: number | null;
  order_number: string | null;
  order_placed: boolean;
};

const CHECKOUT_CONTEXT = /* GraphQL */ `
  query StoreReviewPage {
    customer { firstname lastname }
    css_company_context {
      customer_id
      selected_company_id
      selected_company_user_id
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
        quantity
        product { allowance_product_id: id sku name }
        ... on ConfigurableCartItem {
          configured_variant { sku name }
          configurable_options { option_label value_label }
        }
        css_kit { employee_id employee_name employee_code parent_kit_product_id }
        css_employee { employee_id employee_name employee_code }
      }
      shipping_addresses {
        firstname
        lastname
        company
        street
        city
        region { code label }
        postcode
        telephone
        country { code label }
        selected_shipping_method {
          carrier_code
          method_code
          carrier_title
          method_title
          amount { value currency }
        }
      }
      available_payment_methods { code title }
      selected_payment_method { code title }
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
    }
    css_ordering_capabilities {
      authenticated
      company_context
      company_active
      can_checkout
      can_submit_credit_order
      can_auto_approve_credit_order
      company_id
      company_user_id
    }
  }
`;

// Controlled Employee delivery modifies only the cart's shipping street to
// include the recipient. Billing remains the manager's original saved Magento
// address, never a copy of the order-only "Attn:" line.
const SET_BILLING_SAVED_ADDRESS = /* GraphQL */ `
  mutation StoreSetBillingSavedAddress($cartId: String!, $customerAddressId: Int!) {
    setBillingAddressOnCart(
      input: {
        cart_id: $cartId
        billing_address: { customer_address_id: $customerAddressId }
      }
    ) {
      cart { id }
    }
  }
`;

const SET_BILLING_SAME_AS_SHIPPING = /* GraphQL */ `
  mutation StoreSetBillingSameAsShipping($cartId: String!) {
    setBillingAddressOnCart(
      input: {
        cart_id: $cartId
        billing_address: { same_as_shipping: true }
      }
    ) {
      cart { id }
    }
  }
`;

const SET_PAYMENT_METHOD = /* GraphQL */ `
  mutation StoreSetPaymentMethod($cartId: String!, $code: String!) {
    setPaymentMethodOnCart(
      input: {
        cart_id: $cartId
        payment_method: { code: $code }
      }
    ) {
      cart {
        id
        selected_payment_method { code title }
      }
    }
  }
`;

// Use Magento's native PaymentMethodInput.purchase_order_number only when
// the backend has explicitly requested a PO during company credit checkout.
// Keep the original mutation untouched for all standard payment flows.
const SET_PAYMENT_METHOD_WITH_PO = /* GraphQL */ `
  mutation StoreSetPaymentMethodWithPo($cartId: String!, $code: String!, $purchaseOrderNumber: String!) {
    setPaymentMethodOnCart(
      input: {
        cart_id: $cartId
        payment_method: { code: $code, purchase_order_number: $purchaseOrderNumber }
      }
    ) {
      cart {
        id
        selected_payment_method { code title }
      }
    }
  }
`;

const PLACE_ORDER = /* GraphQL */ `
  mutation StorePlaceOrder($cartId: String!) {
    placeOrder(input: { cart_id: $cartId }) {
      order { order_number }
    }
  }
`;

const SUBMIT_CREDIT_ORDER = /* GraphQL */ `
  mutation StoreSubmitCreditOrder($cartId: String!) {
    cssSubmitCreditOrder(input: { cart_id: $cartId }) {
      credit_order_id
      credit_order_number
      status
      auto_approved
      approval_required
      grand_total
      payment_method
      order_id
      order_number
      order_placed
    }
  }
`;

export async function getCheckoutContext(token: string): Promise<CheckoutContext> {
  const data = await magentoGraphQL<Omit<CheckoutContext, "customerCart"> & {
    customerCart: NativeCart<CheckoutContext["customerCart"]>;
  }>(CHECKOUT_CONTEXT, {}, token);
  return { ...data, customerCart: normalizeNativeCart(data.customerCart) };
}

export async function setBillingSavedAddress(token: string, cartId: string, customerAddressId: number) {
  const data = await magentoGraphQL<{
    setBillingAddressOnCart: { cart: { id: string } };
  }>(SET_BILLING_SAVED_ADDRESS, { cartId, customerAddressId }, token);
  return data.setBillingAddressOnCart.cart;
}

export async function setBillingSameAsShipping(token: string, cartId: string) {
  const data = await magentoGraphQL<{
    setBillingAddressOnCart: { cart: { id: string } };
  }>(SET_BILLING_SAME_AS_SHIPPING, { cartId }, token);
  return data.setBillingAddressOnCart.cart;
}

export async function setCheckoutPaymentMethod(
  token: string,
  cartId: string,
  code: string,
  purchaseOrderNumber?: string,
) {
  const withPo = Boolean(purchaseOrderNumber);
  const data = await magentoGraphQL<{
    setPaymentMethodOnCart: {
      cart: { id: string; selected_payment_method: CheckoutPaymentMethod | null };
    };
  }>(
    withPo ? SET_PAYMENT_METHOD_WITH_PO : SET_PAYMENT_METHOD,
    withPo ? { cartId, code, purchaseOrderNumber } : { cartId, code },
    token,
  );
  return data.setPaymentMethodOnCart.cart;
}

export async function placeCheckoutOrder(token: string, cartId: string) {
  const data = await magentoGraphQL<{
    placeOrder: { order: { order_number: string } };
  }>(PLACE_ORDER, { cartId }, token);
  return data.placeOrder.order;
}

export async function submitCreditOrder(token: string, cartId: string) {
  const data = await magentoGraphQL<{
    cssSubmitCreditOrder: CreditOrderSubmission;
  }>(SUBMIT_CREDIT_ORDER, { cartId }, token);
  return data.cssSubmitCreditOrder;
}
