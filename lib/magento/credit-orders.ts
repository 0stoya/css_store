import { MagentoGraphQLError, magentoGraphQL } from "@/lib/magento/client";

export type CreditOrderScope = "MY" | "COMPANY" | "APPROVAL" | "PO";

export type CreditOrderActions = {
  can_view: boolean;
  can_approve: boolean;
  can_reject: boolean;
  can_cancel: boolean;
  can_place_order: boolean;
  can_add_comment: boolean;
  can_enter_po_number: boolean;
  requires_payment_details: boolean;
};

export type CreditOrderComment = {
  comment_id: number;
  creator_company_user_id: number;
  comment: string;
  created_at: string | null;
};

export type CreditOrderLog = {
  log_id: number;
  actor_company_user_id: number | null;
  activity_type: string | null;
  message: string | null;
  created_at: string | null;
};

export type CreditOrderItem = {
  item_id: number;
  sku: string;
  name: string;
  quantity: number;
  unit_price: number;
  row_total: number;
  currency_code: string | null;
  employee_name?: string | null;
  employee_code?: string | null;
  product_type?: string | null;
  variant_skus?: string[] | null;
  line_amounts_complete?: boolean | null;
};

export type CreditOrderReview = {
  items: CreditOrderItem[];
  totals: {
    currency_code: string;
    subtotal_excl_tax: number | null;
    discount_amount: number | null;
    shipping_amount: number | null;
    tax_amount: number | null;
    grand_total: number;
  } | null;
  delivery_address: {
    recipient: string | null;
    company: string | null;
    street: string[];
    city: string | null;
    region: string | null;
    postcode: string | null;
    country_code: string | null;
  } | null;
  is_virtual: boolean | null;
};

export type CreditOrder = {
  credit_order_id: number;
  number: string;
  status: string;
  company_id: number;
  creator_company_user_id: number;
  creator_name?: string | null;
  items?: CreditOrderItem[] | null;
  review?: CreditOrderReview | null;
  grand_total: number;
  shipping_method: string | null;
  payment_method: string | null;
  auto_approved: boolean;
  approved_by: number[];
  order_id: number | null;
  order_number: string | null;
  created_at: string | null;
  updated_at: string | null;
  actions: CreditOrderActions;
  comments?: CreditOrderComment[];
  logs?: CreditOrderLog[];
};

export type CreditOrderPage = {
  total_count: number;
  items: CreditOrder[];
  page_info: {
    page_size: number;
    current_page: number;
    total_pages: number;
  };
};

export type CreditOrderListContext = {
  customer: { firstname: string; lastname: string };
  css_company_context: {
    selected_company_id: number | null;
    selected_company_user_id: number | null;
    companies: Array<{
      company_id: number;
      name: string | null;
      reference: string | null;
      selected: boolean;
    }>;
  };
  css_credit_orders: CreditOrderPage;
};

export type CreditOrderDetailContext = {
  customer: { firstname: string; lastname: string };
  css_company_context: {
    selected_company_id: number | null;
    selected_company_user_id: number | null;
    companies: Array<{
      company_id: number;
      name: string | null;
      reference: string | null;
      selected: boolean;
    }>;
  };
  css_credit_order: CreditOrder & {
    comments: CreditOrderComment[];
    logs: CreditOrderLog[];
  };
};

const CREDIT_ORDER_FIELDS = /* GraphQL */ `
  credit_order_id
  number
  status
  company_id
  creator_company_user_id
  grand_total
  shipping_method
  payment_method
  auto_approved
  approved_by
  order_id
  order_number
  created_at
  updated_at
  actions {
    can_view
    can_approve
    can_reject
    can_cancel
    can_place_order
    can_add_comment
    can_enter_po_number
    requires_payment_details
  }
`;

// During a staged rollout older Magento instances can retain the strict query.
const optionalQueue = process.env.CSS_STORE_LEGACY_CREDIT_QUEUES === "1"
  ? "css_credit_orders" : "css_credit_orders: css_credit_orders_if_allowed";

const creditOrderListQuery = (withCreator: boolean, optional = false) => /* GraphQL */ `
  query StoreCreditOrders($scope: CssCreditOrderScope!, $currentPage: Int!, $pageSize: Int!) {
    customer { firstname lastname }
    css_company_context {
      selected_company_id
      selected_company_user_id
      companies { company_id name reference selected }
    }
    ${optional ? optionalQueue : "css_credit_orders"}(scope: $scope, currentPage: $currentPage, pageSize: $pageSize) {
      total_count
      page_info { page_size current_page total_pages }
      items { ${CREDIT_ORDER_FIELDS} ${withCreator ? "creator_name" : ""} }
    }
  }
`;

const CREDIT_ORDER_SCOPE_PROBE = /* GraphQL */ `
  query StoreCreditOrderScopeProbe($scope: CssCreditOrderScope!) {
    ${optionalQueue}(scope: $scope, currentPage: 1, pageSize: 1) {
      total_count
    }
  }
`;

const REVIEW_FIELDS = /* GraphQL */ `
  review {
    items { item_id sku name quantity unit_price row_total currency_code employee_name employee_code product_type variant_skus line_amounts_complete }
    totals { currency_code subtotal_excl_tax discount_amount shipping_amount tax_amount grand_total }
    delivery_address { recipient company street city region postcode country_code }
    is_virtual
  }
`;

const creditOrderDetailQuery = (withSnapshot: boolean, withReview = false) => /* GraphQL */ `
  query StoreCreditOrderDetail($number: String!) {
    customer { firstname lastname }
    css_company_context {
      selected_company_id
      selected_company_user_id
      companies { company_id name reference selected }
    }
    css_credit_order(number: $number) {
      ${CREDIT_ORDER_FIELDS}
      ${withReview ? `creator_name ${REVIEW_FIELDS}` : withSnapshot ? "creator_name items { item_id sku name quantity unit_price row_total currency_code }" : ""}
      comments {
        comment_id
        creator_company_user_id
        comment
        created_at
      }
      logs {
        log_id
        actor_company_user_id
        activity_type
        message
        created_at
      }
    }
  }
`;

const ACTION_MUTATIONS: Record<"approve" | "reject" | "cancel" | "place", string> = {
  approve: /* GraphQL */ `
    mutation StoreApproveCreditOrder($input: CssCreditOrderActionInput!) {
      cssApproveCreditOrder(input: $input) { ${CREDIT_ORDER_FIELDS} }
    }
  `,
  reject: /* GraphQL */ `
    mutation StoreRejectCreditOrder($input: CssCreditOrderActionInput!) {
      cssRejectCreditOrder(input: $input) { ${CREDIT_ORDER_FIELDS} }
    }
  `,
  cancel: /* GraphQL */ `
    mutation StoreCancelCreditOrder($input: CssCreditOrderActionInput!) {
      cssCancelCreditOrder(input: $input) { ${CREDIT_ORDER_FIELDS} }
    }
  `,
  place: /* GraphQL */ `
    mutation StorePlaceCreditOrder($input: CssCreditOrderActionInput!) {
      cssPlaceCreditOrder(input: $input) { ${CREDIT_ORDER_FIELDS} }
    }
  `,
};

const ADD_COMMENT = /* GraphQL */ `
  mutation StoreAddCreditOrderComment($input: CssCreditOrderCommentInput!) {
    cssAddCreditOrderComment(input: $input) { ${CREDIT_ORDER_FIELDS} }
  }
`;

const SET_PURCHASE_ORDER_NUMBER = /* GraphQL */ `
  mutation StoreSetCreditOrderPurchaseOrderNumber($input: CssSetCreditOrderPurchaseOrderNumberInput!) {
    cssSetCreditOrderPurchaseOrderNumber(input: $input) { credit_order_id company_id number status order_id order_number }
  }
`;

/** Rollout compatibility: retry only an exact missing optional schema field.
 * Never retry authentication, authorization, transport or resolver errors. */
function missingCreditOrderDisplayField(error: unknown): boolean {
  return error instanceof MagentoGraphQLError
    && !["graphql-authorization", "graphql-authentication"].includes(error.category ?? "")
    && /^Cannot query field ["'](?:creator_name|items)["'] on type ["']CssCreditOrder["'](?:\.|$)/.test(error.message);
}

export async function getCreditOrders(token: string, scope: CreditOrderScope, currentPage: number, pageSize = 10) {
  const variables = { scope, currentPage, pageSize };
  try {
    return await magentoGraphQL<CreditOrderListContext>(creditOrderListQuery(true), variables, token);
  } catch (error) {
    if (!missingCreditOrderDisplayField(error)) throw error;
    return magentoGraphQL<CreditOrderListContext>(creditOrderListQuery(false), variables, token);
  }
}

/** Try the real queue read first. On authorization failure the caller must
 * re-check the existing scope probes before deciding whether to fall back. */
export async function getCreditOrdersIfAllowed(token: string, scope: CreditOrderScope, currentPage: number, pageSize = 10) {
  try {
    type OptionalList = CreditOrderListContext | { css_credit_orders: null };
    const read = (withCreator: boolean) => magentoGraphQL<OptionalList>(
      creditOrderListQuery(withCreator, true), { scope, currentPage, pageSize }, token,
    );
    const data = await read(true).catch(error => {
      if (!missingCreditOrderDisplayField(error)) throw error;
      return read(false);
    });
    return data.css_credit_orders === null ? null : data;
  } catch (error) {
    if (error instanceof MagentoGraphQLError && error.category === "graphql-authorization") return null;
    throw error;
  }
}

export function getCreditOrder(token: string, number: string) {
  return magentoGraphQL<CreditOrderDetailContext>(creditOrderDetailQuery(false), { number }, token);
}

/** Display-only fields are never requested by mutation preflight/readback. */
export async function getCreditOrderForDisplay(token: string, number: string) {
  try {
    return await magentoGraphQL<CreditOrderDetailContext>(creditOrderDetailQuery(true, true), { number }, token);
  } catch (error) {
    // Preserve the accepted item/name experience during phased deployment.
    // Only the exact missing review field permits a fallback to #176.
    const missingReview = error instanceof MagentoGraphQLError
      && !["graphql-authorization", "graphql-authentication"].includes(error.category ?? "")
      && /^Cannot query field ["']review["'] on type ["']CssCreditOrder["'](?:\.|$)/.test(error.message);
    if (!missingReview) {
      if (!missingCreditOrderDisplayField(error)) throw error;
      return getCreditOrder(token, number);
    }
  }
  try {
    return await magentoGraphQL<CreditOrderDetailContext>(creditOrderDetailQuery(true), { number }, token);
  } catch (error) {
    if (!missingCreditOrderDisplayField(error)) throw error;
    return getCreditOrder(token, number);
  }
}

/** Exact number of pending tasks, or null when the user has no scope ACL.
 * The same lightweight query previously only tested whether the scope exists. */
export async function getCreditOrderScopeCount(token: string, scope: CreditOrderScope): Promise<number | null> {
  try {
    const data = await magentoGraphQL<{ css_credit_orders: { total_count: number } | null }>(
      CREDIT_ORDER_SCOPE_PROBE,
      { scope },
      token,
    );
    return data.css_credit_orders === null ? null : data.css_credit_orders.total_count;
  } catch (error) {
    if (error instanceof MagentoGraphQLError && error.category === "graphql-authorization") return null;
    throw error;
  }
}

export async function canUseCreditOrderScope(token: string, scope: CreditOrderScope) {
  return (await getCreditOrderScopeCount(token, scope)) !== null;
}

export async function performCreditOrderAction(
  token: string,
  action: "approve" | "reject" | "cancel" | "place",
  number: string,
  comment?: string,
) {
  const field = action === "approve"
    ? "cssApproveCreditOrder"
    : action === "reject"
      ? "cssRejectCreditOrder"
      : action === "cancel"
        ? "cssCancelCreditOrder"
        : "cssPlaceCreditOrder";

  const data = await magentoGraphQL<Record<string, CreditOrder>>(
    ACTION_MUTATIONS[action],
    {
      input: {
        number,
        ...(comment?.trim() ? { comment: comment.trim() } : {}),
      },
    },
    token,
  );
  return data[field];
}

export async function addCreditOrderComment(token: string, number: string, comment: string) {
  const data = await magentoGraphQL<{ cssAddCreditOrderComment: CreditOrder }>(
    ADD_COMMENT,
    { input: { number, comment } },
    token,
  );
  return data.cssAddCreditOrderComment;
}

// Read only the evidence needed after a PO write. Avoid unrelated comments,
// display fields and action resolvers which may fail after the order changes.
export async function readPoOutcome(token: string, number: string) {
  type Outcome = Pick<CreditOrder, "credit_order_id" | "company_id" | "number" | "status" | "order_id" | "order_number"> & {
    po_reference?: { reference: string | null } | null;
    logs?: { activity_type: string | null }[];
  };
  try {
    const result = await magentoGraphQL<{ css_credit_order: Outcome }>(
      `query StorePoOutcome($number: String!) {
        css_credit_order(number: $number) {
          credit_order_id company_id number status order_id order_number
          po_reference { reference }
        }
      }`, { number }, token,
    );
    return result.css_credit_order;
  } catch (error) {
    if (!(error instanceof MagentoGraphQLError)
      || ["graphql-authorization", "graphql-authentication"].includes(error.category ?? "")
      || !/^Cannot query field ["']po_reference["'] on type ["']CssCreditOrder["']/.test(error.message)) throw error;
    return (await getCreditOrder(token, number)).css_credit_order as Outcome;
  }
}

export async function setCreditOrderPurchaseOrderNumber(
  token: string,
  number: string,
  purchaseOrderNumber: string,
) {
  type SavedOrder = Pick<CreditOrder, "credit_order_id" | "company_id" | "number" | "status" | "order_id" | "order_number">;
  const data = await magentoGraphQL<{ cssSetCreditOrderPurchaseOrderNumber: SavedOrder }>(
    SET_PURCHASE_ORDER_NUMBER,
    { input: { number, purchase_order_number: purchaseOrderNumber } },
    token,
  );
  return data.cssSetCreditOrderPurchaseOrderNumber;
}
