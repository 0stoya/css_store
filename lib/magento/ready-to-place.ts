import { cache } from "react";
import { MagentoGraphQLError, magentoGraphQL } from "@/lib/magento/client";
import type { CreditOrder } from "@/lib/magento/credit-orders";

type Candidate = Pick<CreditOrder, "credit_order_id" | "company_id" | "number" | "status" |
  "order_id" | "order_number" | "grand_total" | "created_at" | "actions">;

type Result = {
  css_company_context: { selected_company_id: number; selected_company_user_id: number };
  css_credit_orders: { items: Candidate[]; page_info: { total_pages: number; current_page: number } } | null;
};

const query = /* GraphQL */ `
  query StoreReadyToPlace($scope: CssCreditOrderScope!, $page: Int!) {
    css_company_context { selected_company_id selected_company_user_id }
    ${process.env.CSS_STORE_LEGACY_CREDIT_QUEUES === "1" ? "css_credit_orders" : "css_credit_orders: css_credit_orders_if_allowed"}(scope: $scope, statuses: ["approved"], currentPage: $page, pageSize: 100) {
      page_info { current_page total_pages }
      items {
        credit_order_id company_id number status order_id order_number grand_total created_at
        actions { can_view can_place_order requires_payment_details can_enter_po_number }
      }
    }
  }
`;

function eligible(order: Candidate) {
  return order.status === "approved" && !order.order_id && !order.order_number
    && order.actions?.can_view === true && order.actions.can_place_order === true
    && order.actions.requires_payment_details === false && order.actions.can_enter_po_number === false;
}

// React cache shares reads only within the current server render. Never retain
// a company user's placement permissions between requests.
export const getReadyToPlace = cache(async (token: string, company: number, actor: number) => {
  if (!company || !actor || token.startsWith("cssimp1_")) return null;

  async function read(scope: "MY" | "COMPANY") {
    const rows: Candidate[] = [];
    for (let page = 1; ; page++) {
      let result: Result;
      try {
        result = await magentoGraphQL<Result>(query, { scope, page }, token);
      } catch (error) {
        if (page === 1 && error instanceof MagentoGraphQLError && error.category === "graphql-authorization") return null;
        throw error;
      }
      const { css_company_context: context, css_credit_orders: orders } = result;
      if (context.selected_company_id !== company || context.selected_company_user_id !== actor
        || orders?.items.some(order => order.company_id !== company)) {
        throw new Error("Company changed while loading orders. Refresh your account.");
      }
      // If access changes between pages, discard the whole scope.
      if (orders === null) return null;
      const { current_page, total_pages } = orders.page_info;
      if (current_page !== page || !Number.isInteger(total_pages) || total_pages < 0) {
        throw new Error("Invalid credit order pagination.");
      }
      rows.push(...orders.items);
      if (page >= total_pages) return rows;
    }
  }

  const [own, shared] = await Promise.all([read("MY"), read("COMPANY")]);
  if (!own && !shared) return null;
  // Visibility can overlap. Suppress conflicting snapshots until the next read.
  const unique = new Map<number, Candidate>();
  for (const order of [...(own ?? []), ...(shared ?? [])]) {
    const previous = unique.get(order.credit_order_id);
    if (!previous || !eligible(order)) unique.set(order.credit_order_id, order);
  }
  return [...unique.values()].filter(eligible).sort((a, b) => b.credit_order_id - a.credit_order_id);
});
