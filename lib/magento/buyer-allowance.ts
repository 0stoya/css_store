import { unstable_rethrow } from "next/navigation";
import type { PurchaseAllowance } from "@/lib/magento/catalogue";
import { magentoGraphQL } from "@/lib/magento/client";

type Row = Pick<PurchaseAllowance, "logical_product_id" | "has_active_restriction" | "remaining_quantity">
  & { requested_quantity: number };
type Response = { customerCart: { css_purchase_eligibility: { items: Row[] } | null } };

// Buyer limits can trigger approval. This preview must never set a cart maximum.
export async function buyerAllowancePreview(token: string, allowance: PurchaseAllowance) {
  const { logical_product_id: id, remaining_quantity: remaining } = allowance;
  if (!allowance.has_active_restriction || !Number.isSafeInteger(id) || id <= 0
    || !Number.isFinite(remaining) || remaining < 0) return null;
  try {
    const data = await magentoGraphQL<Response>(`
      query StoreBuyerAllowancePreview {
        customerCart {
          css_purchase_eligibility {
            items { logical_product_id has_active_restriction remaining_quantity requested_quantity }
          }
        }
      }
    `, {}, token);
    const rows = data.customerCart?.css_purchase_eligibility?.items;
    if (!Array.isArray(rows) || rows.some(row => !Number.isSafeInteger(row?.logical_product_id)
      || row.logical_product_id <= 0)) return null;
    // Magento aggregates all variants by logical product and reports remaining before this basket.
    const matches = rows.filter(row => row.logical_product_id === id);
    if (matches.length > 1) return null;
    const row = matches[0];
    if (row && (row.has_active_restriction !== true || row.remaining_quantity !== remaining
      || !Number.isFinite(row.requested_quantity) || row.requested_quantity < 0)) return null;
    const requested = row?.requested_quantity ?? 0;
    const difference = Number((remaining - requested).toFixed(4));
    return { remaining, additional: Math.max(0, difference), over: difference < 0 };
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}
