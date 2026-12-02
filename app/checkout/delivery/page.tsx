import Link from "@/components/store-link";
import { ArrowLeft, ArrowRight, Check, ChevronDown, MapPin, Phone, Plus, Truck } from "lucide-react";
import { CheckoutSteps } from "@/components/checkout-steps";
import { CheckoutDeliveryDefaults } from "@/components/checkout-delivery-defaults";
import { soleUnselectedShippingMethod } from "@/lib/checkout-defaults";
import { readCompanyDeliveryPolicy, companyPermittedAddresses, companyDefaultAddress, companyDestinationReady, matchesCompanySavedAddress } from "@/lib/company-delivery-policy";
import { EmployeePicker } from "@/components/employee-picker";
import { SiteHeader } from "@/components/site-header";
import type { CartMoney } from "@/lib/magento/cart";
import { getActiveEmployees } from "@/lib/magento/employee";
import { getEmployeeCatalogueMode, getSelectedEmployee } from "@/lib/employee-catalogue";
import {
  getDeliveryContext,
  type CustomerShippingAddress,
  type ShippingCartAddress,
} from "@/lib/magento/shipping";
import { requireCustomerToken, getStoreRedirect } from "@/lib/session";
import { getDelegationScope } from "@/lib/delegation-session";
import { StoreActionScope } from "@/components/store-action-scope";
import { redirect } from "next/navigation";
import { assertNormalCheckoutSession } from "@/lib/punchout/guard";
import { isEmployeeDeliveryReviewPending } from "@/lib/employee-delivery-review";
import {
  assignedOwnedAddress,
  confirmedCartRecipient,
  controlledDeliveryApplies,
} from "@/lib/controlled-employee-delivery";
import { selectCheckoutEmployeeAction } from "../employee/actions";
import { preparePaymentAction } from "../payment/actions";
import {
  selectSavedShippingAddressAction,
  selectShippingMethodAction,
  confirmControlledEmployeeDeliveryAction,
  setNewShippingAddressAction,
} from "./actions";

export const metadata = { title: "Delivery & details" };

function money(value: CartMoney | null | undefined) {
  if (!value) return "—";
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: value.currency }).format(value.value);
}

function normalise(value: string | null | undefined) {
  return (value || "").trim().toLowerCase();
}

function streetKey(street: string[]) {
  return street.map(normalise).filter(Boolean).join("|");
}

function isSelectedSavedAddress(saved: CustomerShippingAddress, current: ShippingCartAddress | null) {
  if (!current) return false;
  return normalise(saved.firstname) === normalise(current.firstname)
    && normalise(saved.lastname) === normalise(current.lastname)
    && streetKey(saved.street) === streetKey(current.street)
    && normalise(saved.city) === normalise(current.city)
    && normalise(saved.postcode) === normalise(current.postcode)
    // Magento may normalise company/telephone when copying saved addresses.
    // The physical destination + recipient name is authoritative for UI.
    && normalise(saved.country_code) === normalise(current.country?.code);
}

function assignedEmployeeId(item: {
  css_employee: { employee_id: number | null } | null;
  css_kit: { employee_id: number | null } | null;
}) {
  return item.css_employee?.employee_id ?? item.css_kit?.employee_id ?? null;
}

export default async function DeliveryPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string; defaults?: string }>;
}) {
  const token = await requireCustomerToken();
  const scope = await getDelegationScope();
  const go: (path: string) => never = await getStoreRedirect(redirect);
  try { await assertNormalCheckoutSession(); }
  catch { go("/basket?error=This%20basket%20must%20be%20returned%20through%20your%20purchasing%20system."); }
  const [delivery, messages] = await Promise.all([
    getDeliveryContext(token),
    searchParams,
  ]);
  const selectedCompany = delivery.css_company_context.companies.find((company) => company.selected) || null;
  const customerName = `${delivery.customer.firstname} ${delivery.customer.lastname}`.trim();
  const cart = delivery.customerCart;
  const shippingAddress = cart.shipping_addresses[0] || null;
  const methods = (shippingAddress?.available_shipping_methods || []).filter((method) => method.available !== false);
  const selectedMethod = shippingAddress?.selected_shipping_method || null;
  const selectedMethodOption = selectedMethod
    ? methods.find((method) => method.carrier_code === selectedMethod.carrier_code && method.method_code === selectedMethod.method_code) || null
    : null;
  const canCheckout = delivery.css_ordering_capabilities.authenticated
    && delivery.css_ordering_capabilities.company_context
    && delivery.css_ordering_capabilities.company_active
    && delivery.css_ordering_capabilities.can_checkout;
  const companyPolicy = canCheckout && cart.total_quantity > 0 ? await readCompanyDeliveryPolicy(delivery) : null;
  const allowedAddresses = companyPolicy ? companyPermittedAddresses(delivery, companyPolicy) : [];
  const defaultCountry = delivery.customer.addresses.find((address) => address.default_shipping)?.country_code
    || delivery.customer.addresses[0]?.country_code
    || "GB";
  const employeeConfig = delivery.css_company_employee_configuration;
  const singleEmployeeCheckout = employeeConfig.uses_employee && !employeeConfig.multi_employee_basket;
  // Read the company opt-in only for canonical single-Employee ordering.
  // When the policy DB cannot be read, fail closed rather than showing the
  // unrestricted Magento address book.
  const controlled = singleEmployeeCheckout ? await controlledDeliveryApplies(delivery) : false;
  const employees = singleEmployeeCheckout ? await getActiveEmployees(token) : [];
  const activeEmployeeIds = new Set(employees.map((employee) => employee.employee_id));
  const assignedIds = cart.itemsV2.items.map(assignedEmployeeId).filter((id): id is number => id !== null);
  const currentEmployeeId = singleEmployeeCheckout
    && assignedIds.length === cart.itemsV2.items.length
    && assignedIds.length > 0
    && assignedIds.every((id) => id === assignedIds[0])
    && activeEmployeeIds.has(assignedIds[0])
    ? assignedIds[0]
    : null;
  const catalogueMode = await getEmployeeCatalogueMode(token);
  const selectedCatalogueEmployee = catalogueMode ? await getSelectedEmployee(catalogueMode) : null;
  if (catalogueMode && !selectedCatalogueEmployee) go("/catalogue?choose=1");
  const employeeReady = (!singleEmployeeCheckout || currentEmployeeId !== null)
    && (!catalogueMode || !singleEmployeeCheckout
      || currentEmployeeId === selectedCatalogueEmployee?.employeeId);
  const deliveryReviewPending = singleEmployeeCheckout && currentEmployeeId !== null
    ? await isEmployeeDeliveryReviewPending(cart.id)
    : false;
  const assignedAddress = controlled && currentEmployeeId !== null
    ? await assignedOwnedAddress(delivery, currentEmployeeId)
    : null;
  const controlledAddress = assignedAddress && allowedAddresses.some((address) => address.id === assignedAddress.id)
    ? assignedAddress : null;
  const companyReady = Boolean(companyPolicy && companyDestinationReady(delivery, companyPolicy, controlled, controlledAddress));
  const controlledRecipient = controlledAddress
    ? confirmedCartRecipient(controlledAddress, shippingAddress)
    : null;
  const controlledReady = !controlled || (controlledRecipient !== null && !deliveryReviewPending);
  // Only one saved-address card can be marked selected, even when the
  // Magento address book contains duplicate identities/physical locations.
  const selectedSavedId = allowedAddresses.find((address) =>
    companyPolicy?.mode === "UNRESTRICTED" ? isSelectedSavedAddress(address, shippingAddress) : matchesCompanySavedAddress(address, shippingAddress),
  )?.id ?? null;

  // Do not automatically change a selected destination or clear an Employee review.
  // Only POST from the actual checkout page, never on a server render or Link prefetch.
  const companyId = delivery.css_company_context.selected_company_id;
  const customerId = delivery.css_company_context.customer_id;
  const needsAddress = !singleEmployeeCheckout && companyPolicy !== null
    && (!shippingAddress || !companyReady) && companyDefaultAddress(delivery, companyPolicy) !== null;
  const needsMethod = companyReady && soleUnselectedShippingMethod(shippingAddress) !== null;
  if (!messages.error && messages.defaults !== "done" && canCheckout && cart.total_quantity > 0
    && employeeReady && controlledReady && !deliveryReviewPending
    && companyId && customerId && (needsAddress || needsMethod)) {
    return <>
      <SiteHeader customerName={customerName} companyName={selectedCompany?.name} basketQuantity={cart.total_quantity}/>
      <main className="shell stack delivery-page">
        <CheckoutSteps current="delivery"/>
        <CheckoutDeliveryDefaults cartId={cart.id} companyId={companyId} customerId={customerId} scope={scope}/>
      </main>
    </>;
  }

  return <>
    <SiteHeader customerName={customerName} companyName={selectedCompany?.name} basketQuantity={cart.total_quantity}/>
    <main className="shell stack delivery-page">
      <CheckoutSteps current="delivery"/>

      <header className="checkout-heading checkout-heading-compact">
        <h1>Delivery &amp; details</h1>
        <Link className="button secondary delivery-back" href="/basket">
          <ArrowLeft size={16} aria-hidden="true"/>
          <span>Back to basket</span>
        </Link>
      </header>

      {messages.error ? <p className="error" role="alert">{messages.error}</p> : null}
      {messages.notice && messages.notice !== "Delivery method selected." ? <p className="success" role="status">{messages.notice}</p> : null}
      {!cart.total_quantity ? <section className="empty card"><h2>Your basket is empty</h2><p><Link className="button" href="/catalogue">Browse products</Link></p></section> : null}
      {cart.total_quantity > 0 && !canCheckout ? <p className="error" role="alert">This company is not currently able to continue through checkout.</p> : null}

      {cart.total_quantity > 0 ? <div className="delivery-layout delivery-layout-refined">
        <div className="stack delivery-main-column">
          {singleEmployeeCheckout ? <section className="card delivery-card checkout-employee-inline">
            <div className="checkout-card-intro">
              <h2>Who is this order for?</h2>
              <p>Select one Employee for the whole order.</p>
            </div>
            {catalogueMode && selectedCatalogueEmployee ? (
              <div className="stack">
                <strong>Shopping for {selectedCatalogueEmployee.name}</strong>
                <p className="muted small-text">
                  This Employee was selected before browsing. Catalogue Restrictions and purchasing controls are checked separately.
                </p>
                {!employeeReady ? <p className="error" role="alert">
                  The basket is not assigned to the selected Employee. Review your basket before checkout.
                </p> : null}
                <Link href="/catalogue?choose=1" className="button secondary">Change Employee</Link>
              </div>
            ) : employees.length ? <form action={selectCheckoutEmployeeAction} className="checkout-employee-form"><StoreActionScope scope={scope}/>
              <EmployeePicker
                employees={employees}
                name="employee_id"
                label="Employee"
                defaultSelectedId={currentEmployeeId}
              />
              <button className="button secondary checkout-employee-apply" type="submit">
                {employeeReady ? "Change Employee" : "Use this Employee"}
              </button>
            </form> : <p className="error" role="alert">No active Employees are available for this company. Please contact your account administrator before continuing.</p>}
          </section> : null}

          <section className="card delivery-card delivery-address-card">
            {controlled ? (
              <>
                <div className="checkout-card-intro">
                  <h2>Assigned Employee delivery</h2>
                  <p>This company uses the address assigned to the selected Employee. Other saved and custom destinations are unavailable.</p>
                </div>
                {!employeeReady ? (
                  <p className="notice">Choose an Employee to view their assigned destination.</p>
                ) : !controlledAddress ? (
                  <p className="error" role="alert">
                    {assignedAddress ? "This Employee's assigned delivery address conflicts with the company delivery policy. Contact your administrator." : "This Employee has no available assigned delivery address. Ask your company administrator to select an address in the Employee editor."}
                  </p>
                ) : (
                  <div className="delivery-controlled-destination">
                    <div className="delivery-controlled-location">
                      <MapPin size={19} aria-hidden="true"/>
                      <div>
                        <strong>{controlledAddress.company || selectedCompany?.name || "Delivery location"}</strong>
                        {controlledAddress.street.filter(Boolean).map((line, index) => (
                          <span key={index}>{line}</span>
                        ))}
                        <span>{controlledAddress.city}, {controlledAddress.postcode}</span>
                      </div>
                      {controlledReady ? <span className="badge">Confirmed</span> : null}
                    </div>
                    <form action={confirmControlledEmployeeDeliveryAction} className="delivery-controlled-recipient"><StoreActionScope scope={scope}/>
                      <label htmlFor="controlled-delivery-recipient">Name of person receiving delivery</label>
                      <input
                        id="controlled-delivery-recipient"
                        name="recipient_name"
                        autoComplete="off"
                        placeholder="e.g. John Smith"
                        defaultValue={controlledRecipient ?? ""}
                        minLength={2}
                        maxLength={80}
                        required
                      />
                      <p className="muted small">
                        The name is added as the first street line on this order only.
                        Your company&apos;s saved Magento address is not changed.
                      </p>
                      <button className="button" type="submit" disabled={!canCheckout}>
                        {controlledReady ? "Update recipient" : "Confirm recipient and address"}
                      </button>
                    </form>
                    {controlled && !controlledReady ? (
                      <p className="notice" role="status">Confirm the recipient&apos;s name before reviewing this order.</p>
                    ) : null}
                  </div>
                )}
              </>
            ) : (
              <>
            {deliveryReviewPending ? <p className="notice" role="status">Please confirm a delivery address for this Employee. The previous Employee’s address is not automatically confirmed.</p> : null}
            <div className="checkout-card-intro">
              <h2>Delivery address</h2>
              <p>{companyPolicy?.mode === "DEFAULT_ONLY" ? "Your company uses your default delivery address." : companyPolicy?.mode === "APPROVED_ONLY" ? "Choose an approved saved address." : "Choose one of your saved addresses."}</p>
            </div>
            {allowedAddresses.length ? <div className="address-grid delivery-address-grid">
              {allowedAddresses.map((address) => {
                const selectedAddress = address.id === selectedSavedId;
                const countryName = delivery.countries.find((country) => country.id === address.country_code)?.full_name_locale || address.country_code;
                return <article className={`address-card delivery-saved-address ${selectedAddress ? "selected" : ""}`} key={address.id}>
                  <div className="delivery-address-heading">
                    <span className="delivery-address-icon"><MapPin size={18} aria-hidden="true"/></span>
                    <div>
                      <strong>{address.firstname} {address.lastname}</strong>
                      {address.default_shipping ? <span className="badge">Default</span> : null}
                      {address.company ? <small>{address.company}</small> : null}
                    </div>
                  </div>

                  <div className="delivery-address-details">
                    <div className="delivery-address-detail">
                      <span>Address</span>
                      <strong className="delivery-address-lines">{address.street.filter(Boolean).map((line) => <span key={line}>{line}</span>)}</strong>
                    </div>
                    <div className="delivery-address-detail">
                      <span>City</span>
                      <strong>{[address.city, address.region?.region].filter(Boolean).join(", ")}</strong>
                    </div>
                    <div className="delivery-address-detail">
                      <span>Country</span>
                      <strong>{countryName}</strong>
                    </div>
                    <div className="delivery-address-detail">
                      <span>Postcode</span>
                      <strong>{address.postcode}</strong>
                    </div>
                  </div>

                  {address.telephone ? <a className="delivery-address-phone" href={`tel:${address.telephone}`}>
                    <Phone size={16} aria-hidden="true"/>
                    <span>{address.telephone}</span>
                  </a> : null}

                  <form action={selectSavedShippingAddressAction}><StoreActionScope scope={scope}/>
                    <input type="hidden" name="customer_address_id" value={address.id}/>
                    <button className={`button ${selectedAddress ? "delivery-address-selected-button" : "secondary"}`} type="submit" disabled={(selectedAddress && !deliveryReviewPending) || !canCheckout}>
                      {selectedAddress && !deliveryReviewPending ? <><Check size={16} aria-hidden="true"/><span>Selected</span></> : selectedAddress ? "Confirm this address" : "Deliver here"}
                    </button>
                  </form>
                </article>;
              })}
            </div> : <p className="notice">{companyPolicy?.mode === "UNRESTRICTED" ? "You do not have a saved delivery address. Enter an address below to continue." : "No permitted saved delivery address is available. Contact your company administrator."}</p>}

            {companyPolicy?.mode === "UNRESTRICTED" ? <details className="delivery-alt-address" open={!delivery.customer.addresses.length}>
              <summary>
                <span><Plus size={17} aria-hidden="true"/>Use a different address</span>
                <ChevronDown className="delivery-alt-chevron" size={18} aria-hidden="true"/>
              </summary>
              <div className="delivery-alt-address-body">
                <p className="muted small">{companyPolicy.addressBookLocked ? "Use this address for the current order only." : "Use this address for the current order, with the option to save it for future orders."}</p>
                <form action={setNewShippingAddressAction} className="delivery-form"><StoreActionScope scope={scope}/>
                  <label className="field"><span>First name</span><input name="firstname" autoComplete="given-name" defaultValue={delivery.customer.firstname} required/></label>
                  <label className="field"><span>Last name</span><input name="lastname" autoComplete="family-name" defaultValue={delivery.customer.lastname} required/></label>
                  <label className="field delivery-span-2"><span>Company</span><input name="company" autoComplete="organization" defaultValue={selectedCompany?.name || ""}/></label>
                  <label className="field delivery-span-2"><span>Address line 1</span><input name="street_1" autoComplete="address-line1" required/></label>
                  <label className="field delivery-span-2"><span>Address line 2</span><input name="street_2" autoComplete="address-line2"/></label>
                  <label className="field"><span>Town / city</span><input name="city" autoComplete="address-level2" required/></label>
                  <label className="field"><span>County / region</span><input name="region" autoComplete="address-level1"/></label>
                  <label className="field"><span>Postcode</span><input name="postcode" autoComplete="postal-code" required/></label>
                  <label className="field"><span>Country</span><select name="country_code" autoComplete="country" defaultValue={defaultCountry} required>
                    {delivery.countries.map((country) => <option value={country.id} key={country.id}>{country.full_name_locale || country.id}</option>)}
                  </select></label>
                  <label className="field delivery-span-2"><span>Telephone</span><input name="telephone" type="tel" autoComplete="tel" required/></label>
                  {!scope && !companyPolicy.addressBookLocked ? <label className="delivery-save-address delivery-span-2">
                    <input name="save_in_address_book" type="checkbox" value="1"/>
                    <span>
                      <strong>Save this address for next time</strong>
                      <small>Magento will add it to your address book when the order is placed.</small>
                    </span>
                  </label> : null}
                  <div className="delivery-span-2"><button className="button" type="submit" disabled={!canCheckout}>Use this address</button></div>
                </form>
              </div>
            </details> : null}
              </>
            )}
          </section>

          {shippingAddress && companyReady && controlledReady ? <section className="card delivery-card delivery-method-card">
            <div className="checkout-card-intro">
              <h2>Delivery method</h2>
              {methods.length !== 1 ? <p>Choose how you’d like this order delivered.</p> : null}
            </div>
            <div className="shipping-method-list delivery-method-list">
              {methods.map((method) => {
                const active = selectedMethod?.carrier_code === method.carrier_code && selectedMethod.method_code === method.method_code;
                return <form action={selectShippingMethodAction} className={`shipping-method delivery-method-option ${active ? "selected" : ""}`} key={`${method.carrier_code}:${method.method_code}`}><StoreActionScope scope={scope}/>
                  <input type="hidden" name="carrier_code" value={method.carrier_code}/>
                  <input type="hidden" name="method_code" value={method.method_code}/>
                  <span className="delivery-method-icon"><Truck size={18} aria-hidden="true"/></span>
                  <div className="delivery-method-copy">
                    <strong>{method.carrier_title || method.carrier_code}</strong>
                    <span>{method.method_title || method.method_code}</span>
                    {method.error_message ? <span className="muted small">{method.error_message}</span> : null}
                  </div>
                  <strong className="delivery-method-price">{money(method.amount)}</strong>
                  <button className={`button ${active ? "delivery-selected-button" : "secondary"}`} type="submit" disabled={active || !canCheckout}>
                    {active ? <><Check size={16} aria-hidden="true"/><span>Selected</span></> : "Select"}
                  </button>
                </form>;
              })}
            </div>
            {!methods.length ? <p className="error" role="alert">No delivery methods are currently available for this address and basket.</p> : null}
          </section> : null}
        </div>

        <aside className="delivery-summary-column">
          <section className="card delivery-card basket-totals checkout-summary-card delivery-summary-card">
            <h2>Order summary</h2>
            <p className="muted small">{cart.total_quantity} item{cart.total_quantity === 1 ? "" : "s"}</p>
            <dl>
              <div><dt>Subtotal ex VAT</dt><dd>{money(cart.prices?.subtotal_excluding_tax)}</dd></div>
              {selectedMethod ? <div><dt>Delivery</dt><dd>{selectedMethodOption ? money(selectedMethodOption.amount) : "Selected"}</dd></div> : null}
              <div className="basket-grand-total"><dt>Grand total</dt><dd>{money(cart.prices?.grand_total)}</dd></div>
            </dl>

            {singleEmployeeCheckout && !employeeReady ? <p className="muted small delivery-summary-hint">Choose an Employee to continue.</p> : controlled && !controlledReady ? <p className="muted small delivery-summary-hint">Confirm this Employee&apos;s assigned address and recipient before continuing.</p> : deliveryReviewPending ? <p className="muted small delivery-summary-hint">Confirm the delivery address above to continue.</p> : selectedMethod ? <div className="delivery-summary-method">
              <Truck size={17} aria-hidden="true"/>
              <span>{selectedMethod.carrier_title || selectedMethod.carrier_code} · {selectedMethod.method_title || selectedMethod.method_code}</span>
            </div> : <p className="muted small delivery-summary-hint">Choose a delivery address and method to continue.</p>}

            {selectedMethodOption && canCheckout && employeeReady && companyReady && controlledReady && !deliveryReviewPending ? <form action={preparePaymentAction} className="delivery-summary-action"><StoreActionScope scope={scope}/>
              <button className="button checkout-forward" type="submit">
                <span>Review order</span>
                <ArrowRight size={17} aria-hidden="true"/>
              </button>
            </form> : null}
          </section>
        </aside>
      </div> : null}
    </main>
  </>;
}
