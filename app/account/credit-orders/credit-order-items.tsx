import type { CreditOrderItem, CreditOrderReview } from "@/lib/magento/credit-orders";
import history from "../orders/orders.module.css";
import styles from "./credit-orders.module.css";

export function creditOrderReviewMoney(value: number | null | undefined, currency: string | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (currency && /^[A-Z]{3}$/.test(currency)) {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
  }
  return new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

export function CreditOrderItems({ items, review }: {
  items: CreditOrderItem[] | null | undefined;
  review?: CreditOrderReview | null;
}) {
  const totals = review?.totals;
  const address = review?.delivery_address;
  const money = (value: number | null | undefined) => creditOrderReviewMoney(value, totals?.currency_code);

  return <section className={`card ${styles.reviewCard} stack`}>
    <section>
      <div className={history.sectionHeading}>
        <h2>Items</h2>
        {items != null ? <span className="muted small">{items.length} {items.length === 1 ? "line" : "lines"}</span> : null}
      </div>
      {items == null ? <p className="muted small">Original order items are unavailable.</p>
        : items.length === 0 ? <p className="muted small">No visible items were returned for this credit order.</p>
        : <div className={history.itemList}>
          {items.map((item, index) => <article className={history.itemRow} key={`${item.item_id}:${index}`}>
            <div className={history.itemCopy}>
              <div className={history.itemTitle}>
                <strong>{item.name || item.sku || "—"}</strong>
                {item.product_type === "grouped" ? <span className="badge">Grouped item</span>
                  : item.product_type === "configurable" ? <span className="badge">Configured item</span> : null}
              </div>
              <div className="muted small">SKU {item.sku || "—"}</div>
              {item.variant_skus?.length ? <div className="muted small">Variant / components: {item.variant_skus.join(", ")}</div> : null}
              {item.employee_name ? <div className={history.employee}>
                <span className="badge">Employee</span>
                <span>{item.employee_name}{item.employee_code ? ` · ${item.employee_code}` : ""}</span>
              </div> : null}
              {item.line_amounts_complete === false ? <p className="muted small">Saved component prices cannot be represented by one line subtotal.</p> : null}
            </div>
            <dl className={history.itemMoney}>
              <div><dt>Quantity</dt><dd>{item.quantity}</dd></div>
              <div><dt>Unit price</dt><dd>{item.line_amounts_complete === false ? "—" : creditOrderReviewMoney(item.unit_price, item.currency_code)}</dd></div>
              <div><dt>Subtotal</dt><dd>{item.line_amounts_complete === false ? "—" : creditOrderReviewMoney(item.row_total, item.currency_code)}</dd></div>
            </dl>
          </article>)}
        </div>}
      {items?.some(item => !item.currency_code || !/^[A-Z]{3}$/.test(item.currency_code)) ? <p className="muted small">Currency is unavailable for some lines.</p> : null}
    </section>

    <div className={history.detailFooter}>
      <section className={history.orderActionsCard}>
        <h2>Delivery details</h2>
        {review?.is_virtual === true ? <p className="muted small">No physical delivery.</p>
          : address ? <address className={styles.reviewAddress}>
            {address.recipient ? <strong>{address.recipient}</strong> : null}
            {[address.company, ...address.street, address.city, address.region, address.postcode, address.country_code]
              .filter((line): line is string => Boolean(line)).map((line, index) => <span key={index}>{line}</span>)}
          </address>
          : <p className="muted small">Saved delivery address unavailable.</p>}
      </section>
      <section className={history.totalCard}>
        <h2>Order totals</h2>
        {totals ? <dl>
          <div><dt>Subtotal ex VAT</dt><dd>{money(totals.subtotal_excl_tax)}</dd></div>
          {totals.discount_amount !== 0 ? <div><dt>Discount</dt><dd>{money(totals.discount_amount)}</dd></div> : null}
          {review?.is_virtual !== true ? <div><dt>Delivery</dt><dd>{money(totals.shipping_amount)}</dd></div> : null}
          <div><dt>VAT</dt><dd>{money(totals.tax_amount)}</dd></div>
          <div className="basket-grand-total"><dt>Grand total</dt><dd>{money(totals.grand_total)}</dd></div>
        </dl> : <p className="muted small">Saved total breakdown unavailable.</p>}
      </section>
    </div>
  </section>;
}
