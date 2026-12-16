"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import {
  addCreditOrderComment,
  getCreditOrder,
  performCreditOrderAction,
  readPoOutcome,
  setCreditOrderPurchaseOrderNumber,
} from "@/lib/magento/credit-orders";
import { requireCustomerToken } from "@/lib/session";

type DetailSource = "ready" | "approvals" | "po" | undefined;

function detailRedirect(
  number: string,
  kind: "error" | "notice",
  message: string,
  from?: DetailSource,
): never {
  const query = new URLSearchParams({ [kind]: message });
  if (from === "approvals" || from === "ready") query.set("from", from);
  if (from === "po") {
    // After a PO is saved, the clerk can lose detail-view permission even if
    // subsequent Magento order conversion fails. Never send a clerk back to
    // an inaccessible order detail, regardless of success or uncertainty.
    redirect(`/account/credit-orders?scope=PO&${query.toString()}`);
  }
  redirect(`/account/credit-orders/${encodeURIComponent(number)}?${query.toString()}`);
}

function errorMessage(error: unknown) {
  unstable_rethrow(error);
  return error instanceof Error ? error.message : "The credit-order action could not be completed.";
}

function cleanNumber(value: FormDataEntryValue | null) {
  return String(value || "").trim();
}

function detailSource(formData: FormData): DetailSource {
  const source = String(formData.get("from") || "");
  return source === "ready" || source === "approvals" || source === "po" ? source : undefined;
}

export async function creditOrderLifecycleAction(formData: FormData) {
  const token = await requireCustomerToken();
  const number = cleanNumber(formData.get("number"));
  const action = String(formData.get("action") || "").trim();
  const comment = String(formData.get("comment") || "").trim();
  const from = detailSource(formData);

  if (!number) redirect(from === "approvals" ? "/account/credit-orders?scope=APPROVAL&error=Missing%20credit-order%20number." : "/account/credit-orders?error=Missing%20credit-order%20number.");
  if (!(["approve", "reject", "cancel", "place"] as string[]).includes(action)) {
    detailRedirect(number, "error", "Unknown credit-order action.", from);
  }

  let approvalFollowup: string | null = null;
  let lifecycleMutationAttempted = false;
  try {
    const { css_credit_order: current, css_company_context: context } = await getCreditOrder(token, number);
    if (action === "approve" || action === "place") {
      if (!context.selected_company_user_id || context.selected_company_id !== current.company_id
        || formData.get("company") !== String(current.company_id)
        || formData.get("actor") !== String(context.selected_company_user_id)) {
        throw new Error("Your company or account has changed. Open this order again under the correct company.");
      }
      if (current.order_id || current.order_number) throw new Error("This purchase already has a sales order.");
    }
    const allowed = action === "approve"
      ? current.actions.can_approve
      : action === "reject"
        ? current.actions.can_reject
        : action === "cancel"
          ? current.actions.can_cancel
          : current.actions.can_place_order && !current.actions.requires_payment_details;

    if (!allowed) throw new Error("This action is no longer available for this credit order.");
    if (comment && !current.actions.can_add_comment) {
      throw new Error("Comments are not available for your account on this credit order.");
    }

    lifecycleMutationAttempted = true;
    const result = await performCreditOrderAction(
      token,
      action as "approve" | "reject" | "cancel" | "place",
      number,
      comment || undefined,
    );
    // A successful approval is not necessarily final in Fluid's multi-stage
    // hierarchy. PO completion is deliberately a separate authorised step.
    if (result.order_id || result.order_number) {
      approvalFollowup = result.order_number ? "Sales order " + result.order_number + " created." : "Sales order created.";
    } else if (action === "place") {
      throw new Error("Placement is unconfirmed. Check order history before trying again.");
    } else if (action === "approve") {
      if (result.status === "approved" && result.actions.can_place_order && !result.actions.requires_payment_details) {
        approvalFollowup = "Approved. Select Place order below to create the sales order.";
      } else if (result.status === "approval_required" || result.status === "pending") {
        approvalFollowup = "Approval recorded. This order is waiting for another approval.";
      } else if (result.status === "approved" && !result.actions.can_place_order
        && !result.actions.requires_payment_details) {
        approvalFollowup = "Approval recorded. An authorised user can add a PO number below if required.";
      }
    }
  } catch (error) {
    // Magento can persist a PO/order transition before a later step fails.
    // Refresh the badge counts even after an attempted-but-failed mutation.
    if (lifecycleMutationAttempted) revalidatePath("/account", "layout");
    detailRedirect(number, "error", errorMessage(error), from);
  }
  if (lifecycleMutationAttempted) revalidatePath("/account", "layout");

  const label = approvalFollowup || (action === "approve"
    ? "Approval recorded."
    : action === "reject"
      ? "Credit order rejected."
      : action === "cancel"
        ? "Credit order cancelled."
        : "Placement requested.");
  detailRedirect(number, "notice", label, from);
}

export async function addCreditOrderCommentAction(formData: FormData) {
  const token = await requireCustomerToken();
  const number = cleanNumber(formData.get("number"));
  const comment = String(formData.get("comment") || "").trim();
  const from = detailSource(formData);

  if (!number) redirect(from === "approvals" ? "/account/credit-orders?scope=APPROVAL&error=Missing%20credit-order%20number." : "/account/credit-orders?error=Missing%20credit-order%20number.");
  if (!comment) detailRedirect(number, "error", "Enter a comment before submitting.", from);

  try {
    const current = (await getCreditOrder(token, number)).css_credit_order;
    if (!current.actions.can_add_comment) {
      throw new Error("Comments are no longer available for this credit order.");
    }
    await addCreditOrderComment(token, number, comment);
  } catch (error) {
    detailRedirect(number, "error", errorMessage(error), from);
  }

  detailRedirect(number, "notice", "Comment added.", from);
}

type PoOrder = Awaited<ReturnType<typeof getCreditOrder>>["css_credit_order"];

function approvedWithoutSale(order: Pick<PoOrder, "status" | "order_id" | "order_number">) {
  return order.status === "approved" && order.order_id === null && order.order_number === null;
}

function sameOrder(expected: PoOrder, actual: Pick<PoOrder, "number" | "company_id" | "credit_order_id">) {
  return actual.number === expected.number && actual.company_id === expected.company_id
    && actual.credit_order_id === expected.credit_order_id;
}

// One new request only after a successful PO mutation and exact PO readback.
// Use the same customer. Never turn an ambiguous write into an automatic retry.
async function placeAfterPo(token: string, current: PoOrder, actor: number, reference: string) {
  const { css_company_context: context, css_credit_order: fresh } = await getCreditOrder(token, current.number);
  if (context.selected_company_id !== current.company_id || context.selected_company_user_id !== actor
    || fresh.creator_company_user_id !== current.creator_company_user_id || fresh.payment_method !== current.payment_method
    || !sameOrder(current, fresh) || fresh.grand_total !== current.grand_total) return null;
  if (fresh.status === "order_placed" && (fresh.order_id ?? 0) > 0) return fresh;
  if (!approvedWithoutSale(fresh) || fresh.actions.can_view !== true || fresh.actions.can_place_order !== true
    || fresh.actions.requires_payment_details !== false || fresh.actions.can_enter_po_number !== false) return null;

  try {
    const result = await performCreditOrderAction(token, "place", current.number);
    if (sameOrder(current, result) && result.status === "order_placed" && (result.order_id ?? 0) > 0) return result;
  } catch (error) {
    unstable_rethrow(error);
  } finally {
    revalidatePath("/account", "layout");
  }
  // The sale may have committed even when the placement response was lost.
  const final = await readPoOutcome(token, current.number);
  return final && sameOrder(current, final) && final.po_reference?.reference === reference
    && final.status === "order_placed" && (final.order_id ?? 0) > 0 ? final : null;
}

export async function checkBuyerPlacement(expected: {
  number: string; company: number; id: number; buyer: number; total: number;
}) {
  const token = await requireCustomerToken();
  if (token.startsWith("cssimp1_")) return "stop";
  const { css_company_context: context, css_credit_order: order } = await getCreditOrder(token, expected.number);
  if (!expected.buyer || context.selected_company_user_id !== expected.buyer
    || context.selected_company_id !== expected.company || order.company_id !== expected.company
    || order.creator_company_user_id !== expected.buyer || order.number !== expected.number
    || order.credit_order_id !== expected.id || order.grand_total !== expected.total
    || order.payment_method !== "companycredit" || !order.actions.can_view) return "stop";
  if (order.status === "order_placed" && (order.order_id ?? 0) > 0) return "placed";
  if (!approvedWithoutSale(order)) return "stop";
  const saved = await readPoOutcome(token, order.number);
  if (!saved || !sameOrder(order, saved) || !approvedWithoutSale(saved) || !saved.po_reference) return "stop";
  const po = saved.po_reference.reference?.trim();
  if (!po) return "waiting";
  return await placeAfterPo(token, order, expected.buyer, po) ? "placed" : "stop";
}

export async function setCreditOrderPurchaseOrderNumberAction(formData: FormData) {
  const token = await requireCustomerToken();
  const number = cleanNumber(formData.get("number"));
  const purchaseOrderNumber = String(formData.get("purchase_order_number") || "").trim();
  const from = detailSource(formData);

  if (!number) redirect(from === "approvals" ? "/account/credit-orders?scope=APPROVAL&error=Missing%20credit-order%20number." : "/account/credit-orders?error=Missing%20credit-order%20number.");
  if (!/^[A-Za-z0-9-]{1,16}$/.test(purchaseOrderNumber)) {
    detailRedirect(number, "error", "PO number must contain 1–16 letters, numbers or dashes.", from);
  }

  let current: PoOrder;
  let actor: number | null = null;
  try {
    const before = await getCreditOrder(token, number);
    current = before.css_credit_order;
    if (before.css_company_context?.selected_company_id === current.company_id) {
      actor = before.css_company_context.selected_company_user_id;
    }
    if (!current.actions.can_enter_po_number) {
      throw new Error("You cannot enter a PO number for this credit order. Check its approval status and your PO role.");
    }
  } catch (error) {
    detailRedirect(number, "error", errorMessage(error), from);
  }

  let confirmedUnplaced = false;
  let saved = false;
  let placed: { order_number: string | null } | null = null;
  try {
    const result = await setCreditOrderPurchaseOrderNumber(token, number, purchaseOrderNumber);
    if (sameOrder(current, result)) {
      confirmedUnplaced = approvedWithoutSale(result);
      saved = true;
      if (result.status === "order_placed" && (result.order_id ?? 0) > 0) placed = result;
    }
  } catch (error) {
    // Placement can throw after the PO is committed. Never repeat the write.
    unstable_rethrow(error);
  }
  revalidatePath("/account", "layout");

  if (!placed) {
    try {
      const order = await readPoOutcome(token, number);
      if (order && sameOrder(current, order)) {
        const linked = order.status === "order_placed" && (order.order_id ?? 0) > 0;
        const legacy = !("po_reference" in order);
        saved = legacy
          ? saved || linked || Boolean(order.logs?.some(entry => entry.activity_type === "set_purchase_order_number"))
          : order.po_reference?.reference === purchaseOrderNumber;
        if (linked && saved) placed = order;
        if (confirmedUnplaced && saved && !legacy && approvedWithoutSale(order) && approvedWithoutSale(current)
          && actor && !token.startsWith("cssimp1_") && current.number === number) {
          placed = await placeAfterPo(token, current, actor, purchaseOrderNumber);
        }
      } else if (order) {
        saved = false;
      }
    } catch (error) {
      // A PO clerk can lose read access as soon as the reference is saved.
      unstable_rethrow(error);
    }
  }
  if (!saved) {
    detailRedirect(number, "error",
      "PO outcome unconfirmed. An administrator must check whether the PO was saved and whether a sales order exists before anyone retries. Credit order " + number + ".", from);
  }
  const notice = placed
    ? "PO number saved. Sales order" + (placed.order_number ? " " + placed.order_number : "") + " created."
    : "PO number saved. Sales order not yet confirmed. Ask an authorised buyer to check Ready to place for credit order " + number + ".";
  detailRedirect(number, "notice", notice, "po");
}
