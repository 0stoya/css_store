import { MagentoGraphQLError, magentoGraphQL } from "@/lib/magento/client";

export type PoReferencePolicy = {
  company_id: number;
  mode: "REQUIRED" | "OPTIONAL" | "AUTO";
  can_enter_manual_po: boolean;
};

const POLICY = /* GraphQL */ `
  query StoreCompanyPoReferencePolicy {
    css_company_po_reference_policy { company_id mode can_enter_manual_po }
  }
`;

export async function getPoReferencePolicy(token: string, companyId: number): Promise<PoReferencePolicy | null> {
  try {
    const result = await magentoGraphQL<{ css_company_po_reference_policy: PoReferencePolicy }>(POLICY, {}, token);
    const policy = result.css_company_po_reference_policy;
    if (!policy || policy.company_id !== companyId
      || !["REQUIRED", "OPTIONAL", "AUTO"].includes(policy.mode)
      || typeof policy.can_enter_manual_po !== "boolean"
      || (policy.mode === "AUTO" && policy.can_enter_manual_po)) {
      throw new Error("Magento did not confirm the PO reference policy for your selected company.");
    }
    return policy;
  } catch (error) {
    // The query is isolated from checkout context: older deployed schemas
    // retain the exact existing backend-required PO retry, not an optional default.
    if (error instanceof MagentoGraphQLError
      && error.category !== "graphql-authorization"
      && /^Cannot query field "css_company_po_reference_policy" on type "Query"\./.test(error.message)) return null;
    throw error;
  }
}

export type CreditOrderPoReference = { mode: PoReferencePolicy["mode"]; reference: string | null };
const ORDER_REFERENCE = /* GraphQL */ `
  query StoreCreditOrderPoReference($number: String!) {
    css_credit_order(number: $number) {
      credit_order_id company_id po_reference { mode reference }
    }
  }
`;

export async function getCreditOrderPoReference(
  token: string, number: string, companyId: number, creditOrderId: number,
): Promise<CreditOrderPoReference | null> {
  try {
    const data = await magentoGraphQL<{
      css_credit_order: { credit_order_id: number; company_id: number; po_reference: CreditOrderPoReference | null };
    }>(ORDER_REFERENCE, { number }, token);
    const order = data.css_credit_order;
    if (!order || order.company_id !== companyId || order.credit_order_id !== creditOrderId) {
      throw new Error("Magento returned PO information for a different credit order.");
    }
    const po = order.po_reference;
    if (po !== null && (!po || !["REQUIRED", "OPTIONAL", "AUTO"].includes(po.mode)
      || (po.reference !== null && typeof po.reference !== "string"))) {
      throw new Error("Magento did not return valid PO reference information.");
    }
    return po;
  } catch (error) {
    if (error instanceof MagentoGraphQLError
      && error.category !== "graphql-authorization"
      && /^Cannot query field "po_reference" on type "CssCreditOrder"\./.test(error.message)) return null;
    throw error;
  }
}
