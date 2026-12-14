// Magento 2.4.7-p10's itemsV2 resolver can fail while reading the same
// quote's native visible items. Both 2.4.7-p10 and 2.4.9 expose Cart.items.
// Keep that wire representation separate from the existing Store snapshot.
type Snapshot = { id: string; itemsV2: { items: Array<{ uid: string }> } };
export type NativeCart<C extends Snapshot> = Omit<C, "itemsV2"> & { items: C["itemsV2"]["items"] };

export function normalizeNativeCart<T extends { id: string; items: Array<{ uid: string }> }>(
  cart: T,
): Omit<T, "items"> & { itemsV2: { items: T["items"] } } {
  if (!cart || typeof cart.id !== "string" || !cart.id || !Array.isArray(cart.items)) {
    throw new Error("Magento returned an incomplete basket. Review your basket before retrying.");
  }
  const seen = new Set<string>();
  for (const item of cart.items) {
    if (!item || typeof item.uid !== "string" || !item.uid || seen.has(item.uid)) {
      throw new Error("Magento returned invalid basket items. Review your basket before retrying.");
    }
    seen.add(item.uid);
  }
  const { items, ...rest } = cart;
  // Preserve all native lines and all Employee, quantity, price and control data.
  return { ...rest, itemsV2: { items } };
}
