import { Package } from "lucide-react";
import type { CreditOrderItem } from "@/lib/magento/credit-orders";
import styles from "./credit-orders.module.css";

function amount(value: number, currency: string | null) {
  if (!Number.isFinite(value)) return "—";
  if (currency && /^[A-Z]{3}$/.test(currency)) {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
  }
  return new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

export function CreditOrderItems({ items }: { items: CreditOrderItem[] | null | undefined }) {
  return <section className={`card ${styles.timelineCard} ${styles.itemsCard}`}>
    <header className={styles.sectionHeading}>
      <span className={styles.sectionIcon}><Package size={19} aria-hidden="true"/></span>
      <div><h2>Order items</h2>{items?.length ? <p>{items.length} {items.length === 1 ? "line" : "lines"}</p> : null}</div>
    </header>
    {items == null ? <p className="muted small">Original order items are unavailable.</p>
      : items.length === 0 ? <p className="muted small">No visible items were returned for this credit order.</p>
      : <>
        <div className={styles.itemsTableScroll}>
          <table className={styles.itemsTable} aria-label="Original ordered products">
            <thead><tr><th scope="col">Product / SKU</th><th scope="col">Qty</th><th scope="col">Unit price</th><th scope="col">Subtotal</th></tr></thead>
            <tbody>{items.map((item, index) => <tr key={`${item.item_id}:${index}`}>
              <td><strong>{item.name || "—"}</strong><span>{item.sku || "—"}</span></td>
              <td>{item.quantity}</td>
              <td>{amount(item.unit_price, item.currency_code)}</td>
              <td>{amount(item.row_total, item.currency_code)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className={styles.itemsNote}>Original submitted line values. The order total may include tax, delivery and other adjustments.{items.some(item => !item.currency_code || !/^[A-Z]{3}$/.test(item.currency_code)) ? " Currency is unavailable for some lines." : ""}</p>
      </>}
  </section>;
}
