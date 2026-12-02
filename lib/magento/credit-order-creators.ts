import { MagentoGraphQLError, magentoGraphQL } from "@/lib/magento/client";
import type { CreditOrder, CreditOrderListContext } from "@/lib/magento/credit-orders";

type CreatorOrder = Pick<CreditOrder, "credit_order_id" | "company_id" | "creator_company_user_id" | "creator_name">;
type CreatorContext = Pick<CreditOrderListContext, "customer" | "css_company_context">;
type CompanyDirectory = {
  css_company_admin: {
    company_id: number;
    company_user_id: number;
    can_view_users: boolean;
    users: Array<{ user_id: number; firstname: string; lastname: string }>;
  };
};

const CREATOR_DIRECTORY = /* GraphQL */ `
  query StoreCreditOrderCreatorDirectory {
    css_company_admin {
      company_id
      company_user_id
      can_view_users
      users { user_id firstname lastname }
    }
  }
`;

function fullName(person: { firstname: string; lastname: string }) {
  return [person.firstname, person.lastname].map((part) => part?.trim()).filter(Boolean).join(" ");
}

/**
 * The credit-order response supplies company-user IDs, not customer IDs.
 * Resolve only creators of the already-authorized orders, under the same
 * customer token and verified selected-company membership. One optional
 * directory read per page, never one request per order or an admin-token read.
 */
export function getCreditOrderCreatorLabels(
  token: string,
  context: CreatorContext,
  orders: readonly CreatorOrder[],
): Map<number, string> | Promise<Map<number, string>> {
  const labels = new Map<number, string>();
  const { selected_company_id: companyId, selected_company_user_id: currentUser } = context.css_company_context;
  const pending: CreatorOrder[] = [];
  for (const order of orders) {
    if (!companyId || !currentUser || order.company_id !== companyId
      || !Number.isSafeInteger(order.creator_company_user_id) || order.creator_company_user_id <= 0) {
      labels.set(order.credit_order_id, "Name unavailable");
      continue;
    }
    // Native null is authoritative: do not query the entire company directory
    // for a removed creator or unavailable optional name on the new schema.
    if (order.creator_name !== undefined) {
      labels.set(order.credit_order_id, order.creator_name?.trim()
        || (order.creator_company_user_id === currentUser ? "You" : "Another company user"));
      continue;
    }
    if (order.creator_company_user_id === currentUser) {
      labels.set(order.credit_order_id, fullName(context.customer) || "You");
      continue;
    }
    labels.set(order.credit_order_id, "Another company user");
    pending.push(order);
  }
  if (!pending.length || !companyId || !currentUser) return labels;
  return resolveLegacyNames(token, companyId, currentUser, pending, labels);
}

async function resolveLegacyNames(
  token: string,
  companyId: number,
  currentUser: number,
  pending: CreatorOrder[],
  labels: Map<number, string>,
): Promise<Map<number, string>> {
  try {
    const data = await magentoGraphQL<CompanyDirectory>(CREATOR_DIRECTORY, {}, token);
    const directory = data.css_company_admin;
    if (!directory || directory.company_id !== companyId || directory.company_user_id !== currentUser
      || directory.can_view_users !== true || !Array.isArray(directory.users)) return labels;

    const wanted = new Set(pending.map((order) => order.creator_company_user_id));
    const names = new Map<number, string>();
    for (const user of directory.users) {
      if (!wanted.has(user.user_id)) continue;
      const name = fullName(user);
      if (name) names.set(user.user_id, name);
    }
    for (const order of pending) {
      const name = names.get(order.creator_company_user_id);
      if (name) labels.set(order.credit_order_id, name);
    }
  } catch (error) {
    // Optional display-only lookup: ACL denial, unsupported schema, or Magento
    // unavailability must not break approval pages. Session redirects and
    // unexpected programming errors still propagate.
    if (!(error instanceof MagentoGraphQLError)) throw error;
  }
  return labels;
}
