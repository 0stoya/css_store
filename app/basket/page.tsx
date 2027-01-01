import { BasketAllowance } from "@/components/basket-allowance";
import { purchaseAllowanceView } from "@/lib/purchase-allowance";
import { capped, previewLimit } from "@/lib/magento/employee-basket-limit";
import Link from "@/components/store-link";
import { ArrowLeft, ArrowRight, Trash2 } from "lucide-react";
import { BasketImageProvider, BasketProductMedia, BasketProductTitleLink } from "@/components/basket-images";
import { EmployeePicker } from "@/components/employee-picker";
import { BasketEditing, BasketCheckout, BasketQuantity, BasketWriteButton } from "./quantity";
import { BasketReloadButton } from "./reload-button";
import { ApprovalSummary } from "@/components/purchase-allowance-summary";
import { SiteHeader } from "@/components/site-header";
import { getBasketPageContext } from "@/lib/magento/basket-page";
import { basketImageNeedsFallback } from "@/lib/magento/cart-images";
import type { CartMoney } from "@/lib/magento/cart";
import { requireCustomerToken } from "@/lib/session";
import { getDelegationScope } from "@/lib/delegation-session";
import { StoreActionScope } from "@/components/store-action-scope";
import { canReturnPurchaseDecision } from "@/lib/punchout/order-message";
import { getActivePunchOutSession } from "@/lib/punchout/active-session";
import { isReservedPunchOutCustomer } from "@/lib/punchout/guard";
import {
  assignBasketItemEmployeeAction,
  removeBasketItemAction,
} from "./actions";

export const metadata = { title: "Basket" };

function money(value: CartMoney | null | undefined) {
  if (!value) return "—";
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: value.currency }).format(value.value);
}

function employeeId(item: { css_employee: { employee_id: number | null } | null; css_kit: { employee_id: number | null } | null }) {
  return item.css_employee?.employee_id ?? item.css_kit?.employee_id ?? null;
}

export default async function BasketPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const token = await requireCustomerToken();
  const scope = await getDelegationScope();
  const [basket, messages] = await Promise.all([
    getBasketPageContext(token),
    searchParams,
  ]);
  if (basket.recoveryOnly) {
    return <>
      <SiteHeader customerName={basket.customerName} companyName={basket.selectedCompany?.name} basketQuantity={basket.cart.total_quantity}/>
      <main className="shell basket-page">
        <div className="basket-heading">
          <div><p className="eyebrow">Company basket</p><h1>Basket</h1>
            <p className="muted">{basket.cart.total_quantity} items retained.</p></div>
          <Link className="button secondary" href="/catalogue">Continue shopping</Link>
        </div>
        {messages.error ? <p className="error basket-message" role="alert">{messages.error}</p> : null}
        {messages.notice ? <p className="success basket-message" role="status">{messages.notice}</p> : null}
        <section className="card basket-card stack" aria-label="Basket recovery">
          <p className="error" role="alert">Some item details could not be loaded. Prices, employee assignments and purchase controls cannot be verified in this view. Remove an affected item or reload the basket. Checkout is unavailable.</p>
          <div><BasketReloadButton/></div>
        </section>
        <section className="basket-lines" aria-label="Basket items">
          {basket.cart.itemsV2.items.map(item => <article className="card basket-card stack" key={item.uid}>
            <h2>{item.product.name}</h2>
            <p className="muted small">Product SKU {item.product.sku} · Quantity {item.quantity}</p>
            {item.configurable_options?.map(option => <p key={option.option_label + ":" + option.value_label}>{option.option_label}: {option.value_label}</p>)}
            <form action={removeBasketItemAction}><StoreActionScope scope={scope}/>
              <input type="hidden" name="item_uid" value={item.uid}/>
              <button className="button secondary" type="submit"><Trash2 size={16} aria-hidden="true"/> Remove</button>
            </form>
          </article>)}
        </section>
      </main>
    </>;
  }
  const [punchout, punchoutPrincipal] = await Promise.all([
    getActivePunchOutSession(),
    isReservedPunchOutCustomer(token),
  ]);
  const { cart, ordering, selectedCompany: selected, customerName } = basket;
  const items = cart.itemsV2.items;
  const preview = basket.recovery || punchout || punchoutPrincipal || !items.length
    ? null : await previewLimit(token, ordering, { cartId: cart.id });
  const approval = purchaseAllowanceView(cart.css_purchase_eligibility, items,
    punchout || punchoutPrincipal || basket.recovery ? undefined : basket.creditPreview);
  const buyerLimits = new Map(!ordering.usesEmployee && preview
    ? approval?.rows.map(row => [row.logical_product_id, row] as const) : []);
  const limits = new Map(preview?.limit?.lines.map(line => [line.uid, line]));
  const exceedsAllowance = preview?.limit?.lines.some(line => line.quantity > line.maximum);
  const unverifiedItems = new Set(basket.recovery?.unverifiedItemUids || []);
  const fallbackSkus = items
    .filter((item) => basketImageNeedsFallback(item.product.small_image))
    .map((item) => item.configured_variant?.sku || item.product.sku);
  const activeEmployeeIds = new Set(ordering.employees.map((employee) => employee.employee_id));
  const totalCurrency = cart.prices?.grand_total?.currency || cart.prices?.subtotal_excluding_tax?.currency || "GBP";
  const discountCurrency = cart.css_company_discount.currency || totalCurrency;
  const checkoutHref = "/checkout/delivery";

  return <>
    <SiteHeader customerName={customerName} companyName={selected?.name} basketQuantity={cart.total_quantity}/>
    <main className="shell basket-page">
      <div className="basket-heading">
        <div>
          <p className="eyebrow">Your order</p>
          <h1>Basket</h1>
          <p className="muted">{cart.total_quantity} item{cart.total_quantity === 1 ? "" : "s"} for {selected?.name || "your selected company"}.</p>
        </div>
        <Link className="button secondary basket-continue-shopping" href="/catalogue">
          <ArrowLeft size={16} aria-hidden="true"/>
          <span>Continue shopping</span>
        </Link>
      </div>

      {messages.error ? <p className="error basket-message" role="alert">{messages.error}</p> : null}
      {messages.notice ? <p className="success basket-message" role="status">{messages.notice}</p> : null}
      {basket.recovery ? <section className="card basket-card stack basket-message" aria-label="Basket recovery">
        <p className="error" role="alert">Some basket variant details could not be verified. Your items are retained. Remove the affected items or reload the basket before checkout. Employee changes are unavailable until the basket can be fully verified.</p>
        <div><BasketReloadButton/></div>
      </section> : null}

      {!items.length ? <section className="empty card">
        <h2>Your basket is empty</h2>
        <p className="muted">Browse the catalogue to add products to your order.</p>
        <p><Link className="button" href="/catalogue">Browse products</Link></p>
      </section> : <BasketEditing key={JSON.stringify(items.map(item => item.uid))}><div className="basket-layout basket-production-layout">
        <BasketImageProvider skus={fallbackSkus}>
          <section className="basket-lines" aria-label="Basket items">
            {!punchout && !punchoutPrincipal && <ApprovalSummary view={approval}/>}
            {items.map((item) => {
            const assignedId = employeeId(item);
            const variantUnverified = unverifiedItems.has(item.uid);
            const effectiveSku = variantUnverified ? item.product.sku : item.configured_variant?.sku || item.product.sku;
            const activeAssignedId = assignedId !== null && activeEmployeeIds.has(assignedId) ? assignedId : null;
            const lineLimit = limits.get(item.uid);
            const constraints = item.product.css_purchase_constraints;
            return <article className="card basket-line basket-production-line" key={item.uid}>
              <div className="basket-line-main">
                <BasketProductMedia
                  lookupSku={effectiveSku}
                  productSku={item.product.sku}
                  image={item.product.small_image}
                  productName={item.product.name}
                />

                <div className="basket-line-copy">
                  <div className="basket-line-badges">
                    {item.css_kit ? <span className="badge">Grouped item</span> : null}
                    {variantUnverified
                      ? <span className="badge">Requires attention</span>
                      : <span className="badge">{item.product.css_stock_info?.stock_status || item.product.stock_status || "Stock status unavailable"}</span>}
                  </div>
                  <h2>
                    <BasketProductTitleLink
                      lookupSku={effectiveSku}
                      productSku={item.product.sku}
                      productName={item.product.name}
                    />
                  </h2>
                  <p className="muted small">{variantUnverified ? "Parent SKU" : "SKU"} {effectiveSku}</p>
                  {!variantUnverified && preview && <BasketAllowance item={item} scope={scope}
                    employee={ordering.usesEmployee} employeeName={preview.limit?.employee_name}
                    line={lineLimit} buyerLimits={buyerLimits}/>}
                  {variantUnverified ? <p className="error" role="status">The selected variant could not be verified. Remove this item or reload the basket.</p> : null}
                  {item.configurable_options?.length ? <div className="basket-option-chips" aria-label="Selected options">
                    {item.configurable_options.map((option) => <span key={`${option.option_label}:${option.value_label}`}>
                      <strong>{option.option_label}</strong>
                      <span>{option.value_label}</span>
                    </span>)}
                  </div> : null}
                </div>

                <div className="basket-line-price">
                  <span className="muted">Unit</span>
                  <strong>{money(item.prices?.price)}</strong>
                  <span className="muted">Line total</span>
                  <strong>{money(item.prices?.row_total)}</strong>
                </div>
              </div>

              <div className="basket-line-actions basket-production-actions">
                <BasketQuantity uid={item.uid} scope={scope} quantity={item.quantity}
                  min={constraints?.minimum_quantity ?? 0.0001}
                  max={capped(constraints?.maximum_quantity, lineLimit ? Math.max(lineLimit.maximum, item.quantity) : null)}
                  step={constraints?.increments_enforced ? constraints.quantity_increment : "any"}
                  disabled={variantUnverified}
                />
                <form action={removeBasketItemAction}><StoreActionScope scope={scope}/>
                  <input type="hidden" name="item_uid" value={item.uid}/>
                  <BasketWriteButton className="button secondary basket-remove-button">
                    <Trash2 size={16} aria-hidden="true"/>
                    <span>Remove</span>
                  </BasketWriteButton>
                </form>
              </div>

              {ordering.usesEmployee && ordering.multiEmployeeBasket && basket.recovery ? <p className="muted small">
                Employee: {item.css_employee?.employee_name || item.css_kit?.employee_name || "Not assigned"}
              </p> : null}
              {ordering.usesEmployee && ordering.multiEmployeeBasket && !basket.recovery ? <form action={assignBasketItemEmployeeAction} className="basket-employee-form basket-production-employee"><StoreActionScope scope={scope}/>
                <input type="hidden" name="item_uid" value={item.uid}/>
                <EmployeePicker employees={ordering.employees} defaultSelectedId={activeAssignedId}/>
                <BasketWriteButton className="button secondary">Update Employee</BasketWriteButton>
              </form> : null}
            </article>;
            })}
          </section>
        </BasketImageProvider>

        <aside className="basket-sidebar">
          <section className="card basket-card basket-totals basket-checkout-summary">
            <h2>Order summary</h2>
            <dl>
              <div><dt>Subtotal ex VAT</dt><dd>{money(cart.prices?.subtotal_excluding_tax)}</dd></div>
              {cart.css_company_discount.applied ? <div><dt>{cart.css_company_discount.label || "Company discount"} ({cart.css_company_discount.percent}%)</dt><dd>−{new Intl.NumberFormat("en-GB", { style: "currency", currency: discountCurrency }).format(cart.css_company_discount.amount)}</dd></div> : null}
              <div className="basket-grand-total"><dt>Grand total</dt><dd>{money(cart.prices?.grand_total)}</dd></div>
            </dl>

            <BasketCheckout>
              {basket.recovery ? <>
                <p className="error" role="status">Resolve the affected items and reload the basket before continuing.</p>
                <button className="button" type="button" disabled>
                  {punchout ? "Return basket to purchasing system" : "Continue to checkout"}
                </button>
              </> : preview?.error || exceedsAllowance ? (
                <p className="error" role="alert">{preview?.error || "Reduce the highlighted quantities before checkout."}</p>
              ) : punchout && !canReturnPurchaseDecision(cart.css_purchase_eligibility) ? (
                <p className="error" role="alert">This basket can’t be returned. Check that all products are permitted by your company.</p>
              ) : punchout ? <>
                <p className="muted small">Your purchasing system handles approval. Returning this basket won’t place an order here.</p>
                <form method="POST" action="/api/punchout/return">
                  <button className="button" type="submit">Return basket to purchasing system <ArrowRight size={18} aria-hidden="true"/></button>
                </form>
              </> : punchoutPrincipal ? <p className="muted small" role="status">Your PunchOut session has ended. Start a new session from your purchasing system.</p> : <>
                <p className="muted small">Choose order details and delivery, then review and submit.</p>
                <Link className="button" href={checkoutHref}>
                  <span>Continue to checkout</span>
                  <ArrowRight size={18} aria-hidden="true"/>
                </Link>
              </>}
            </BasketCheckout>
          </section>
        </aside>
      </div></BasketEditing>}
    </main>
  </>;
}
