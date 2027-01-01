import Link from "@/components/store-link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  MapPin,
  Phone,
  ReceiptText,
  ShoppingBag,
  Truck,
  WalletCards,
} from "lucide-react";
import { BasketAllowance } from "@/components/basket-allowance";
import { previewLimit } from "@/lib/magento/employee-basket-limit";
import { ApprovalSummary } from "@/components/purchase-allowance-summary";
import { checkoutSubmitLabel, purchaseAllowanceView } from "@/lib/purchase-allowance";
import { CheckoutSteps } from "@/components/checkout-steps";
import { SiteHeader } from "@/components/site-header";
import type { CartMoney } from "@/lib/magento/cart";
import { getCheckoutContext } from "@/lib/magento/checkout";
import { getPoReferencePolicy, type PoReferencePolicy } from "@/lib/magento/po-reference-policy";
import { requireCustomerToken, getStoreRedirect } from "@/lib/session";
import { getDelegationScope } from "@/lib/delegation-session";
import { StoreActionScope } from "@/components/store-action-scope";
import { redirect } from "next/navigation";
import { assertNormalCheckoutSession } from "@/lib/punchout/guard";
import { completeCheckoutAction } from "./actions";
import { checkCompanyDeliveryAtPayment } from "@/lib/company-delivery-policy";

export const metadata = { title: "Review & submit" };

function money(value: CartMoney | null | undefined) {
  if (!value) return "—";
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: value.currency }).format(value.value);
}

function lineEmployee(item: {
  css_employee: { employee_name: string } | null;
  css_kit: { employee_name: string } | null;
}) {
  return item.css_employee?.employee_name || item.css_kit?.employee_name || null;
}

function assignedEmployeeId(item: {
  css_employee: { employee_id: number | null } | null;
  css_kit: { employee_id: number | null } | null;
}) {
  return item.css_employee?.employee_id ?? item.css_kit?.employee_id ?? null;
}

export default async function PaymentPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string; po?: string }>;
}) {
  const token = await requireCustomerToken();
  const scope = await getDelegationScope();
  const go: (path: string) => never = await getStoreRedirect(redirect);
  try { await assertNormalCheckoutSession(); }
  catch { go("/basket?error=This%20basket%20must%20be%20returned%20through%20your%20purchasing%20system."); }
  const [checkout, messages] = await Promise.all([
    getCheckoutContext(token),
    searchParams,
  ]);

  const selectedCompany = checkout.css_company_context.companies.find((company) => company.selected) || null;
  const customerName = `${checkout.customer.firstname} ${checkout.customer.lastname}`.trim();
  const cart = checkout.customerCart;
  const capabilities = checkout.css_ordering_capabilities;
  const shippingAddress = cart.shipping_addresses[0] || null;
  const shippingMethod = shippingAddress?.selected_shipping_method || null;
  const methods = cart.available_payment_methods.filter((method) => method.code && method.title);
  const canCheckout = capabilities.authenticated
    && capabilities.company_context
    && capabilities.company_active
    && capabilities.can_checkout;
  const usesCreditOrder = capabilities.can_submit_credit_order;
  let poPolicy: PoReferencePolicy | null = null;
  let poPolicyError = false;
  if (usesCreditOrder && canCheckout && checkout.css_company_context.selected_company_id) {
    try {
      poPolicy = await getPoReferencePolicy(token, checkout.css_company_context.selected_company_id);
    } catch {
      poPolicyError = true;
    }
  }
  const poRequired = usesCreditOrder && (poPolicy
    ? poPolicy.mode === "REQUIRED" && poPolicy.can_enter_manual_po
    : messages.po === "required");
  const poOptional = usesCreditOrder && poPolicy?.mode === "OPTIONAL" && poPolicy.can_enter_manual_po;
  const poAuto = usesCreditOrder && poPolicy?.mode === "AUTO";
  const nativeApprovalAllowed = usesCreditOrder || cart.css_purchase_eligibility?.approval_status === "ALLOWED";
  const employeeConfig = checkout.css_company_employee_configuration;
  const singleEmployeeCheckout = employeeConfig.uses_employee && !employeeConfig.multi_employee_basket;
  const assignedIds = cart.itemsV2.items.map(assignedEmployeeId).filter((id): id is number => id !== null);
  const employeeReady = !singleEmployeeCheckout || (
    assignedIds.length === cart.itemsV2.items.length
    && assignedIds.length > 0
    && assignedIds.every((id) => id === assignedIds[0])
  );
  const baseReady = canCheckout
    && employeeReady
    && nativeApprovalAllowed
    && cart.total_quantity > 0
    && Boolean(shippingAddress && shippingMethod)
    && methods.length > 0;
  let deliveryPolicyError = false;
  if (baseReady) {
    try { await checkCompanyDeliveryAtPayment(token, checkout, "review"); }
    catch { deliveryPolicyError = true; }
  }
  const approval = purchaseAllowanceView(cart.css_purchase_eligibility, cart.itemsV2.items, checkout);
  const buyerLimits = new Map(canCheckout && !employeeConfig.uses_employee
    ? approval?.rows.map(row => [row.logical_product_id, row] as const) : []);
  const preview = canCheckout && singleEmployeeCheckout && employeeReady && cart.total_quantity > 0
    ? await previewLimit(token, { usesEmployee: true, multiEmployeeBasket: false }, { cartId: cart.id })
    : null;
  const lines = preview?.limit?.lines;
  const limits = new Map(lines?.map(line => [line.uid, line]));
  const stale = lines && (limits.size !== lines.length || lines.length !== cart.itemsV2.items.length
    || cart.itemsV2.items.some(item => limits.get(item.uid)?.quantity !== item.quantity));
  const allowanceError = preview?.error || (stale ? "Your basket changed. Check your items before submitting."
    : lines?.some(line => line.quantity > line.maximum) ? "Reduce the highlighted quantities in your basket." : null);
  const ready = baseReady && !deliveryPolicyError && !poPolicyError && !allowanceError;
  const submitLabel = checkoutSubmitLabel(usesCreditOrder, approval?.requiresApproval ? "APPROVAL_REQUIRED" : undefined);

  return <>
    <SiteHeader customerName={customerName} companyName={selectedCompany?.name} basketQuantity={cart.total_quantity}/>
    <main className="shell stack payment-page">
      <CheckoutSteps current="payment"/>

      <header className="checkout-heading checkout-heading-compact">
        <h1>Review &amp; submit</h1>
        <Link className="button secondary payment-back" href="/checkout/delivery">
          <ArrowLeft size={16} aria-hidden="true"/>
          <span>Back to details</span>
        </Link>
      </header>

      {messages.error ? <p className="error" role="alert">{messages.error}
        {usesCreditOrder && !token.startsWith("cssimp1_") ? <> <Link href="/account/credit-orders">Check credit orders</Link></> : null}
      </p> : null}
      {messages.notice ? <p className="success" role="status">{messages.notice}</p> : null}
      {poPolicyError ? <p className="error" role="alert">The PO reference policy could not be verified. Refresh before submitting.</p> : null}
      {deliveryPolicyError ? <p className="error" role="alert">Delivery could not be verified against your company settings. <Link href="/checkout/delivery">Return to delivery</Link>.</p> : null}

      {!cart.total_quantity ? <section className="empty card"><h2>Your basket is empty</h2><p><Link className="button" href="/catalogue">Browse products</Link></p></section> : null}
      {cart.total_quantity > 0 && !canCheckout ? <p className="error" role="alert">This company is not currently able to place this order.</p> : null}
      {cart.total_quantity > 0 && canCheckout && !nativeApprovalAllowed ? <p className="error" role="alert">This order is not currently authorised for submission. Return to your basket or contact your account administrator.</p> : null}
      {cart.total_quantity > 0 && (!shippingAddress || !shippingMethod) ? <section className="notice"><strong>Delivery is not complete.</strong><p className="muted small">Choose a delivery address and method before continuing.</p><p><Link className="button secondary" href="/checkout/delivery">Complete delivery</Link></p></section> : null}
      {cart.total_quantity > 0 && singleEmployeeCheckout && !employeeReady ? <section className="notice"><strong>Employee selection is not complete.</strong><p className="muted small">Choose the Employee for this order before submission.</p><p><Link className="button secondary" href="/checkout/delivery">Complete order details</Link></p></section> : null}

      {cart.total_quantity > 0 ? <form action={completeCheckoutAction} className="payment-layout"><StoreActionScope scope={scope}/>
        <div className="payment-main-column stack">
          <section className="card payment-card">
            <div className="checkout-card-intro">
              <h2>Payment method</h2>
              {methods.length > 1 ? <p>Choose from the payment options available for this order.</p> : null}
            </div>

            {methods.length === 1 ? <div className="payment-method-option payment-method-fixed">
              <span className="payment-method-icon"><WalletCards size={19} aria-hidden="true"/></span>
              <span className="payment-method-copy"><strong>{methods[0].title}</strong></span>
              <input type="hidden" name="payment_method" value={methods[0].code} disabled={!ready}/>
              <span className="payment-radio-mark" aria-label="Selected"><Check size={14}/></span>
            </div> : methods.length ? <div className="payment-method-list" role="radiogroup" aria-label="Payment method">
              {methods.map((method) => {
                const selected = cart.selected_payment_method?.code === method.code;
                return <label className="payment-method-option" key={method.code}>
                  <span className="payment-method-icon"><WalletCards size={19} aria-hidden="true"/></span>
                  <span className="payment-method-copy"><strong>{method.title}</strong></span>
                  <input type="radio" name="payment_method" value={method.code} defaultChecked={selected} required disabled={!ready}/>
                  <span className="payment-radio-mark" aria-hidden="true"><Check size={14}/></span>
                </label>;
              })}
            </div> : <p className="error" role="alert">No payment methods are currently available for this order.</p>}

            {poRequired ? <section className="payment-po-required" aria-labelledby="payment-po-heading">
              <input type="hidden" name="po_requested" value="1"/>
              <h3 id="payment-po-heading">Purchase order number required</h3>
              <p>Your company’s ordering rules require a PO number before this order can be submitted.
                Enter the reference supplied by your company administrator.</p>
              <label className="field" htmlFor="payment-purchase-order-number">
                <span>PO number</span>
                <input
                  id="payment-purchase-order-number"
                  name="purchase_order_number"
                  type="text"
                  required
                  maxLength={16}
                  pattern="[A-Za-z0-9-]{1,16}"
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="payment-po-format"
                  placeholder="e.g. PO-12345"
                />
              </label>
              <small id="payment-po-format">1–16 letters, numbers or dashes. This is checked by Magento when you submit.</small>
            </section> : null}

            {poOptional ? <section className="payment-po-required" aria-labelledby="payment-po-optional-heading">
              <h3 id="payment-po-optional-heading">Purchase order number (optional)</h3>
              <label className="field" htmlFor="payment-optional-po">
                <span>PO number</span>
                <input id="payment-optional-po" name="purchase_order_number" type="text"
                  maxLength={16} pattern="[A-Za-z0-9-]{1,16}" autoComplete="off"
                  spellCheck={false} placeholder="e.g. PO-12345"/>
              </label>
              <small>Leave blank if you do not have a customer PO.</small>
            </section> : null}
            {poAuto ? <div className="payment-context-row">
              <ReceiptText size={17} aria-hidden="true"/>
              <div><strong>Automatic PO reference</strong><span>A unique system reference will be created when you submit.</span></div>
            </div> : null}

            {shippingAddress ? <div className="payment-context-row">
              <ReceiptText size={17} aria-hidden="true"/>
              <div><strong>Billing address</strong><span>Same as your delivery address</span></div>
            </div> : null}
          </section>

          <ApprovalSummary view={approval}/>
          {allowanceError ? <p role="alert" className="error">{allowanceError} <Link href="/basket">Review basket</Link></p> : null}

          <details className="card payment-items-review" open={buyerLimits.size > 0 || limits.size > 0}>
            <summary>
              <span className="payment-items-summary-copy">
                <ShoppingBag size={19} aria-hidden="true"/>
                <span><strong>Review order items</strong><small>{cart.total_quantity} item{cart.total_quantity === 1 ? "" : "s"}</small></span>
              </span>
              <ChevronDown className="payment-items-chevron" size={18} aria-hidden="true"/>
            </summary>
            <div className="payment-item-list">
              {cart.itemsV2.items.map((item) => {
                const sku = item.configured_variant?.sku || item.product.sku;
                const employee = lineEmployee(item);
                const line = stale ? undefined : limits.get(item.uid);
                return <div className="payment-item-row" key={item.uid}>
                  <div>
                    <strong>{item.product.name}</strong>
                    <span>SKU {sku}</span>
                    <BasketAllowance item={item} scope={scope} employee={employeeConfig.uses_employee}
                      employeeName={preview?.limit?.employee_name} line={line} buyerLimits={buyerLimits}/>
                    {item.configurable_options?.length ? <span>{item.configurable_options.map((option) => `${option.option_label}: ${option.value_label}`).join(" · ")}</span> : null}
                    {employee && !line ? <span>Employee: {employee}</span> : null}
                  </div>
                  <strong className="payment-item-qty">Qty {item.quantity}</strong>
                </div>;
              })}
            </div>
          </details>
        </div>

        <aside className="payment-summary-column">
          <section className="card payment-summary-card">
            <h2>Order summary</h2>
            <p className="muted small">{cart.total_quantity} item{cart.total_quantity === 1 ? "" : "s"}</p>

            <dl className="payment-totals">
              <div><dt>Subtotal ex VAT</dt><dd>{money(cart.prices?.subtotal_excluding_tax)}</dd></div>
              {shippingMethod ? <div><dt>Delivery</dt><dd>{money(shippingMethod.amount)}</dd></div> : null}
              <div className="payment-grand-total"><dt>Grand total</dt><dd>{money(cart.prices?.grand_total)}</dd></div>
            </dl>

            {shippingAddress ? <div className="payment-delivery-review">
              <div className="payment-review-heading"><MapPin size={17} aria-hidden="true"/><strong>Delivery</strong></div>
              <strong>{shippingAddress.firstname} {shippingAddress.lastname}</strong>
              <span>{shippingAddress.street.filter(Boolean).join(", ")}</span>
              <span>{shippingAddress.city}</span>
              <span>{shippingAddress.country?.label || shippingAddress.country?.code} · {shippingAddress.postcode}</span>
              {shippingAddress.telephone ? <span className="payment-phone"><Phone size={14} aria-hidden="true"/>{shippingAddress.telephone}</span> : null}
              {shippingMethod ? <span className="payment-shipping-method"><Truck size={15} aria-hidden="true"/>{shippingMethod.carrier_title || shippingMethod.carrier_code} · {shippingMethod.method_title || shippingMethod.method_code}</span> : null}
            </div> : null}

            {usesCreditOrder ? <p className="muted small">
              Check the confirmation for a sales order number. If approval or placement is still required, open Credit orders in your account.
            </p> : null}
            <button className="button payment-submit checkout-forward" type="submit" disabled={!ready || !methods.length}>
              <span>{submitLabel}</span>
              <ArrowRight size={17} aria-hidden="true"/>
            </button>
          </section>
        </aside>
      </form> : null}
    </main>
  </>;
}
