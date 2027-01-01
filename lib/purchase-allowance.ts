/** Display the backend result; do not reproduce approval rules or allowance arithmetic. */
export type PurchaseAllowanceDecision = {
  logical_product_id: number;
  has_active_restriction: boolean;
  allowed_quantity: number;
  purchased_quantity: number;
  remaining_quantity: number;
  requested_quantity: number;
  status: string;
  reason: string | null;
};

export type PurchaseAllowanceEligibility = {
  approval_status: string;
  approval_reasons?: unknown[];
  items: PurchaseAllowanceDecision[];
};

type LabelItem = {
  product: { allowance_product_id?: number | null; name: string };
  css_kit: { parent_kit_product_id: number } | null;
};

export type CreditPreview = {
  css_company_context: { selected_company_id: number | null; selected_company_user_id: number | null };
  css_ordering_capabilities: {
    company_id: number | null; company_user_id: number | null;
    can_submit_credit_order: boolean; can_auto_approve_credit_order: boolean;
  };
};

// Fluid exempts an auto-approving creator from missing allowances. Only change
// presentation when every review reason is explained by that exemption.
// Never change the raw eligibility used by native checkout and PunchOut.
function missingAllowanceOnly(eligibility: PurchaseAllowanceEligibility, preview?: CreditPreview) {
  const caps = preview?.css_ordering_capabilities;
  const context = preview?.css_company_context;
  if (!caps || !context || caps.can_submit_credit_order !== true || caps.can_auto_approve_credit_order !== true
    || !Number.isSafeInteger(caps.company_id) || !(Number(caps.company_id) > 0)
    || !Number.isSafeInteger(caps.company_user_id) || !(Number(caps.company_user_id) > 0)
    || caps.company_id !== context.selected_company_id || caps.company_user_id !== context.selected_company_user_id) return false;

  const reasons = eligibility.approval_reasons;
  if (!Array.isArray(reasons) || !reasons.length || !Array.isArray(eligibility.items)) return false;
  const missing: PurchaseAllowanceDecision[] = [];
  for (const item of eligibility.items) {
    if (!Number.isSafeInteger(item.logical_product_id) || item.logical_product_id < 1 ||
        !Number.isFinite(item.requested_quantity) || item.requested_quantity <= 0) return false;
    if (item.status === "ALLOWED" && item.has_active_restriction === true && item.reason == null) continue;
    if (item.status !== "APPROVAL_REQUIRED" || item.has_active_restriction !== false ||
        item.reason !== "NO_ACTIVE_RESTRICTION") return false;
    missing.push(item);
  }
  return reasons.length === missing.length && reasons.every((reason, index) =>
    !!reason && typeof reason === "object" && "code" in reason && reason.code === "NO_ALLOWANCE"
    && "requested" in reason && reason.requested === missing[index].requested_quantity
    && "product_id" in reason && reason.product_id === missing[index].logical_product_id
    && "label" in reason && typeof reason.label === "string" && !!reason.label.trim());
}

export function purchaseAllowanceView(
  eligibility: PurchaseAllowanceEligibility | null | undefined,
  items: LabelItem[],
  preview?: CreditPreview,
) {
  if (!eligibility) return null;
  const known = eligibility.approval_status === "ALLOWED" || eligibility.approval_status === "APPROVAL_REQUIRED";
  if (!known) return {
    requiresApproval: false,
    unavailable: true,
    rows: [],
  };

  const requiresApproval = eligibility.approval_status === "APPROVAL_REQUIRED" && !missingAllowanceOnly(eligibility, preview);
  const names = new Map<number, Set<string>>();
  for (const item of items) {
    // Group identity, not employee identity or SKU, determines the shared allowance.
    const id = item.css_kit?.parent_kit_product_id || item.product.allowance_product_id;
    if (!id || !item.product.name.trim()) continue;
    const labels = names.get(id) ?? new Set<string>();
    labels.add(item.product.name.trim());
    names.set(id, labels);
  }

  const seen = new Set<number>();
  const rows = (eligibility.items ?? []).filter((decision) => {
    if (!decision.has_active_restriction || !Number.isInteger(decision.logical_product_id) || decision.logical_product_id < 1) return false;
    if (seen.has(decision.logical_product_id)) return false;
    const quantities = [decision.allowed_quantity, decision.purchased_quantity, decision.remaining_quantity, decision.requested_quantity];
    if (!quantities.every((value) => Number.isFinite(value) && value >= 0)) return false;
    seen.add(decision.logical_product_id);
    return true;
  }).map((decision) => ({
    ...decision,
    label: [...(names.get(decision.logical_product_id) ?? [])].join(" / ") || `Product allowance #${decision.logical_product_id}`,
    // Per-product diagnostics do NOT override the company's overall decision.
    showRecordedExcess: requiresApproval && decision.status === "APPROVAL_REQUIRED" && decision.reason === "QUANTITY_LIMIT_EXCEEDED",
  }));

  if (!requiresApproval && rows.length === 0) return null;
  return { requiresApproval, unavailable: false, rows, reasons: eligibility.approval_reasons };
}

export function checkoutSubmitLabel(usesCreditOrder: boolean, approvalStatus: string | null | undefined): string {
  if (!usesCreditOrder) return "Place order";
  return approvalStatus === "APPROVAL_REQUIRED" ? "Submit for approval" : "Submit order";
}
