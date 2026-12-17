import { MagentoGraphQLError, magentoGraphQL } from "@/lib/magento/client";
import type { CreditOrder, CreditOrderListContext } from "@/lib/magento/credit-orders";

type Directory = {
  css_company_admin: {
    company_id: number;
    company_user_id: number;
    can_view_users: boolean;
    users: { user_id: number; approval_type: string; approval_threshold: number | null }[];
  };
};

const LIMITS = /* GraphQL */ `
  query StoreCurrentApprovalLimits {
    css_company_admin {
      company_id
      company_user_id
      can_view_users
      users { user_id approval_type approval_threshold }
    }
  }
`;

export type ApprovalLimits = ReadonlyMap<number, { threshold: number; excess: number }>;

// A current comparison only. Never infer why an order entered the queue.
export async function getCurrentApprovalLimits(
  token: string,
  context: CreditOrderListContext["css_company_context"],
  orders: readonly CreditOrder[],
): Promise<ApprovalLimits> {
  const result = new Map<number, { threshold: number; excess: number }>();
  const { selected_company_id: company, selected_company_user_id: viewer } = context;
  if (!company || !viewer) return result;
  const pending = orders.filter(order =>
    order.company_id === company && order.actions.can_view
    && (order.actions.can_approve || order.actions.can_reject)
    && !order.auto_approved && !order.order_id
    && Number.isSafeInteger(order.creator_company_user_id) && order.creator_company_user_id > 0
    && (!order.review?.totals || order.review.totals.currency_code === "GBP"));
  if (!pending.length) return result;

  try {
    const { css_company_admin: directory } = await magentoGraphQL<Directory>(LIMITS, {}, token);
    if (directory?.company_id !== company || directory.company_user_id !== viewer
      || directory.can_view_users !== true || !Array.isArray(directory.users)) return result;

    const wanted = new Set(pending.map(order => order.creator_company_user_id));
    const limits = new Map<number, number | null>();
    for (const user of directory.users) {
      if (!wanted.has(user.user_id)) continue;
      const threshold = user.approval_threshold;
      limits.set(user.user_id, !limits.has(user.user_id) && user.approval_type === "value"
        && typeof threshold === "number" && Number.isFinite(threshold) && threshold >= 0 ? threshold : null);
    }
    for (const order of pending) {
      const threshold = limits.get(order.creator_company_user_id);
      if (threshold == null || !Number.isFinite(order.grand_total)) continue;
      const pence = Math.round(order.grand_total * 100) - Math.round(threshold * 100);
      if (pence > 0) result.set(order.credit_order_id, { threshold, excess: pence / 100 });
    }
  } catch (error) {
    // Keep session redirects intact. The optional directory may deny access.
    if (!(error instanceof MagentoGraphQLError)) throw error;
  }
  return result;
}
