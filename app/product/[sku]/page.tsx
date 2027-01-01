import { isPunchOutShopping } from "@/lib/punchout/guard";
import { AllowanceInfo } from "@/components/allowance-info";
import { buyerAllowancePreview } from "@/lib/magento/buyer-allowance";
import { EmployeeAllowancePanel } from "@/components/employee-allowance-panel";
import { capped, previewLimit } from "@/lib/magento/employee-basket-limit";
import Link from "@/components/store-link";
import { notFound, redirect } from "next/navigation";
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileText,
  PackageCheck,
  Repeat2,
  ShoppingCart,
  Truck,
} from "lucide-react";
import { ConfigurableProductControls } from "@/components/configurable-product-controls";
import { EmployeePicker } from "@/components/employee-picker";
import { GroupedQuantityControl } from "@/components/grouped-quantity-control";
import { DeferredProductBadges } from "@/components/deferred-product-badges";
import { CatalogueBadgeProvider, CatalogueStockOverlay } from "@/components/catalogue-badges";
import { ProductGallery } from "@/components/product-gallery";
import { ProductSpecifications } from "@/components/product-specifications";
import { QuantityStepper } from "@/components/quantity-stepper";
import { SiteHeader } from "@/components/site-header";
import { StarterKitBuilder } from "@/components/starter-kit-builder";
import { getPdpPageContext } from "@/lib/magento/pdp-page";
import { requireCustomerToken, getStoreRedirect } from "@/lib/session";
import { getDelegationScope } from "@/lib/delegation-session";
import { StoreActionScope } from "@/components/store-action-scope";
import { getEmployeeCatalogueMode, getSelectedEmployee } from "@/lib/employee-catalogue";
import { getEmployeeCataloguePolicy } from "@/lib/employee-catalogue-native";
import { addProductToCartAction, saveProductToRepeatListAction } from "./actions";
import { addGroupedChildToCartAction } from "./grouped-actions";

function money(value: number, currency: string) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
}

export const metadata = { title: "Product" };

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ sku: string }>;
  searchParams: Promise<{ added?: string; saved?: string; error?: string }>;
}) {
  const token = await requireCustomerToken();
  const scope = await getDelegationScope();
  const go: (path: string) => never = await getStoreRedirect(redirect);
  const [{ sku: rawSku }, status] = await Promise.all([params, searchParams]);
  const sku = decodeURIComponent(rawSku);
  const mode = await getEmployeeCatalogueMode(token);
  const selected = mode ? await getSelectedEmployee(mode) : null;
  if (mode && !selected) go("/catalogue?choose=1");
  if (mode && selected) {
    const policy = await getEmployeeCataloguePolicy(token, mode.companyId, selected.employeeId);
    if (policy.catalogueScope === "EXPLICIT_SKUS" && !policy.skus.includes(sku)) notFound();
  }
  const allowRepeatLists = !scope && !await isPunchOutShopping(token);
  const pdp = await getPdpPageContext(token, sku, allowRepeatLists);
  const { product, selectedCompany, customerName, employeeOrderingBlocked, repeatLists, storefrontPolicy } = pdp;
  // Only present the signed shopping beneficiary in Employee Catalogue mode.
  // All ordinary company modes preserve the complete existing Employee picker.
  const employeeOrdering = mode && selected
    ? { ...pdp.employeeOrdering, employees: pdp.employeeOrdering.employees.filter(
        (employee) => employee.employee_id === selected.employeeId) }
    : pdp.employeeOrdering;
  if (!product) notFound();

  const price = product.price_range?.minimum_price;
  const allowance = mode ? null : product.css_purchase_allowance;
  const allowanceBlocked = Boolean(allowance?.has_active_restriction && allowance.remaining_quantity <= 0);
  const starterKit = product.__typename === "CssGroupedConfigurableProduct";
  const nativeGrouped = product.__typename === "GroupedProduct";
  const grouped = starterKit || nativeGrouped;
  const configurable = product.__typename === "ConfigurableProduct";
  const simpleProduct = product.__typename === "SimpleProduct";
  const supported = ["SimpleProduct", "ConfigurableProduct", "CssGroupedConfigurableProduct", "GroupedProduct"].includes(product.__typename);
  const preview = employeeOrderingBlocked || storefrontPolicy.hideAddToCart
    ? null : await previewLimit(token, employeeOrdering, { sku: product.sku });
  const buyerPreview = allowance?.has_active_restriction && !employeeOrderingBlocked
    && employeeOrdering.usesEmployee === false && !employeeOrdering.multiEmployeeBasket
    && !storefrontPolicy.hideAddToCart && supported
    ? await buyerAllowancePreview(token, allowance) : null;
  const extra = preview?.limit?.additional;
  const minimum = grouped ? 1 : product.css_purchase_constraints?.minimum_quantity || 1;
  const limitBlocked = Boolean(preview?.error) || (extra != null && extra < minimum);
  const canAdd = !employeeOrderingBlocked && !storefrontPolicy.hideAddToCart && !limitBlocked && product.css_stock_info.available && !allowanceBlocked && supported;
  const gallery = (product.media_gallery || []).filter((image) => Boolean(image.url)).sort((a, b) => (a.position || 0) - (b.position || 0));
  const stockLabel = product.css_stock_info.stock_status || (product.css_stock_info.available ? "Available" : "Unavailable");
  const productTypeLabel = starterKit ? "Starter kit" : grouped ? "Product set" : "Product";
  const addLabel = storefrontPolicy.addToCartLabel || "Add to basket";
  const groupedItems = (product.items || [])
    .map((item, originalIndex) => ({ item, originalIndex }))
    .sort((a, b) => (a.item.position || 0) - (b.item.position || 0));
  const starterKitItems = starterKit
    ? groupedItems.map(({ item, originalIndex }) => {
        const child = item.product;
        const childPrice = child.price_range?.minimum_price.final_price;
        const allowanceBlocked = Boolean(
          !mode && child.css_purchase_allowance?.has_active_restriction
          && child.css_purchase_allowance.remaining_quantity <= 0,
        );
        const available = child.css_stock_info.available && !allowanceBlocked;
        const minPositive = Math.max(1, child.css_purchase_constraints?.minimum_quantity || 1);
        const step = child.css_purchase_constraints?.increments_enforced
          ? child.css_purchase_constraints.quantity_increment
          : 1;
        return {
          index: originalIndex,
          sku: child.sku,
          name: child.name,
          image: child.small_image || null,
          priceLabel: !storefrontPolicy.hidePrice && childPrice && childPrice.value > 0
            ? money(childPrice.value, childPrice.currency)
            : null,
          available,
          unavailableReason: !child.css_stock_info.available
            ? child.css_stock_info.delivery_message || "Currently unavailable."
            : allowanceBlocked
              ? "No remaining purchase allowance."
              : null,
          minPositive,
          max: capped(child.css_purchase_constraints?.maximum_quantity, extra) ?? null,
          step,
          options: child.configurable_options || [],
          variants: child.variants || [],
        };
      })
    : [];
  // Kit membership changes reset local quantities and options without a setState effect.
  const starterKitBuilderKey = `${product.sku}:${starterKitItems.map((item) => `${item.index}:${item.sku}`).join("|")}`;
  const configurableOptions = product.configurable_options || [];
  const configurableOrderTitle = configurableOptions.length === 1
    ? `Choose your ${configurableOptions[0].label.toLowerCase()}`
    : "Choose your options";

  // Keep the native simple-product cart contract and Employee assignment intact.
  // The same form moves alongside the price, or stands alone when pricing is hidden.
  const simpleBuyForm = simpleProduct ? <form action={addProductToCartAction} className="pdp-simple-buy-form"><StoreActionScope scope={scope}/>
    <input type="hidden" name="product_sku" value={product.sku}/>
    {employeeOrdering.usesEmployee && employeeOrdering.multiEmployeeBasket ? <div className="pdp-simple-buy-employee">
      <EmployeePicker employees={employeeOrdering.employees} label="Who is this for?" defaultSelectedId={selected?.employeeId ?? null}/>
    </div> : null}
    <div className="pdp-simple-buy-controls">
      <QuantityStepper
        name="quantity"
        defaultValue={Math.max(1, product.css_purchase_constraints?.minimum_quantity || 1)}
        min={product.css_purchase_constraints?.minimum_quantity || 1}
        max={capped(product.css_purchase_constraints?.maximum_quantity, extra)}
        step={product.css_purchase_constraints?.increments_enforced ? product.css_purchase_constraints.quantity_increment : "any"}
      />
      <button className="button order-primary-action" type="submit" disabled={!canAdd}>
        <ShoppingCart size={19} aria-hidden="true"/>
        <span>{canAdd ? addLabel : "Ordering unavailable"}</span>
      </button>
    </div>
    {!canAdd ? <p className="pdp-order-unavailable">
      <CircleAlert size={16} aria-hidden="true"/>
      <span>This product can’t currently be added to the basket.</span>
    </p> : null}
    {employeeOrdering.usesEmployee && !employeeOrdering.multiEmployeeBasket ? <p className="pdp-checkout-note">
      {mode ? "Employee selected before browsing; the Employee's Purchase Controls are checked in the basket and checkout." : "Employee selection happens at the start of checkout."}
    </p> : null}
  </form> : null;

  return <>
    <SiteHeader customerName={customerName} companyName={selectedCompany?.name}/>
    <main className="shell pdp-page">
      <nav className="pdp-breadcrumb" aria-label="Breadcrumb">
        <Link href="/catalogue">Products</Link>
        <ChevronRight size={15} aria-hidden="true"/>
        <span aria-current="page">{product.name}</span>
      </nav>

      {status.added === "1" ? <p className="success pdp-message" role="status">Added to basket.</p> : null}
      {status.saved === "1" ? <p className="success pdp-message" role="status">Selection saved to your repeat-order list.</p> : null}
      {status.error ? <p className="error pdp-message" role="alert">{status.error}</p> : null}
      {employeeOrderingBlocked ? <p className="error pdp-message" role="alert">
        You can view this product, but you can’t order it with your current account permissions. Please ask your company administrator for help.
      </p> : null}

      <CatalogueBadgeProvider skus={[product.sku]}>
      <section className="pdp pdp-hero">
        <div className={`pdp-gallery card ${starterKit && !gallery.length ? "starter-kit-hero-card" : ""}`}>
          {starterKit && !gallery.length ? (
            <div className="starter-kit-hero-media">
              <span className="starter-kit-hero-icon"><PackageCheck size={52} aria-hidden="true" /></span>
              <div>
                <span>Starter kit</span>
                <strong>{starterKitItems.length} products to configure</strong>
                <small>Choose sizes and quantities below, then add the kit selection in one go.</small>
              </div>
            </div>
          ) : (
            <ProductGallery
              images={gallery.map((image) => ({ url: image.url, label: image.label }))}
              productName={product.name}
              overlay={<CatalogueStockOverlay sku={product.sku}/>}
            />
          )}
        </div>

        <div className="pdp-info">
          {!configurable ? <p className="eyebrow">{productTypeLabel}</p> : null}
          <h1>{product.name}</h1>
          <DeferredProductBadges sku={product.sku} initialValues={product}/>
          <div className="pdp-meta-row">
            <span className="pdp-sku">SKU {product.sku}</span>
            <span className={`product-stock ${product.css_stock_info.available ? "available" : "unavailable"}`}>{stockLabel}</span>
          </div>

          {!starterKit && !storefrontPolicy.hidePrice && price ? <div className="pdp-price-card">
            <div>
              <span className="pdp-price-label">Your price</span>
              <strong className="pdp-price-value">{money(price.final_price.value, price.final_price.currency)}</strong>
              {price.regular_price.value > price.final_price.value ? <del>{money(price.regular_price.value, price.regular_price.currency)}</del> : null}
            </div>
            {simpleBuyForm}
          </div> : simpleProduct ? <div className="pdp-simple-buy-standalone">{simpleBuyForm}</div> : null}

          {preview?.error ? <p className="error pdp-message" role="alert">{preview.error}</p> : null}
          {preview?.limit && preview.limit.remaining != null && extra != null ? <EmployeeAllowancePanel
            info={<AllowanceInfo target={{ sku: product.sku }} employee product={product.name} scope={scope}/>}
            name={preview.limit.employee_name}
            remaining={preview.limit.remaining}
            additional={extra}
            minimum={minimum}
            shared={grouped || configurable}
          /> : null}

          {buyerPreview ? <EmployeeAllowancePanel
            {...buyerPreview}
            info={<AllowanceInfo target={{ sku: product.sku }} employee={false} product={product.name} scope={scope}/>}
            minimum={minimum}
            shared={grouped || configurable}
          /> : null}

          <div className="pdp-status-grid">
            {product.css_stock_info.delivery_message ? <div className={`pdp-status-card ${product.css_stock_info.available ? "positive" : "blocked"}`}>
              <Truck size={19} aria-hidden="true"/>
              <div><strong>Delivery</strong><span>{product.css_stock_info.delivery_message}</span></div>
            </div> : null}

            {!buyerPreview && allowance?.has_active_restriction ? <div className={`pdp-status-card ${allowanceBlocked ? "blocked" : ""}`}>
              <CircleAlert size={19} aria-hidden="true"/>
              <div><strong>Purchase allowance</strong><span>{allowance.remaining_quantity} remaining of {allowance.allowed_quantity}</span></div>
            </div> : null}
          </div>

          {configurable ? <form action={addProductToCartAction} className="configurable-order-card"><StoreActionScope scope={scope}/>
            <input type="hidden" name="product_sku" value={product.sku}/>
            <div className="configurable-order-card-heading">
              <h2>{configurableOrderTitle}</h2>
            </div>

            <ConfigurableProductControls
              options={configurableOptions}
              variants={product.variants || []}
              constraints={extra == null ? product.css_purchase_constraints : {
                minimum_quantity: 1, increments_enforced: false, quantity_increment: 1,
                ...product.css_purchase_constraints,
                maximum_quantity: capped(product.css_purchase_constraints?.maximum_quantity, extra) ?? null,
              }}
              canAdd={canAdd}
              addLabel={addLabel}
              employeeOrdering={employeeOrdering}
              defaultEmployeeId={selected?.employeeId ?? null}
            />

            {employeeOrdering.usesEmployee && !employeeOrdering.multiEmployeeBasket ? <p className="pdp-checkout-note configurable-checkout-note">
              {mode ? "Employee selected before browsing; the Employee's Purchase Controls are checked in the basket and checkout." : "Employee selection happens at the start of checkout."}
            </p> : null}
          </form> : null}

          {product.description?.html ? <details className="pdp-description-card" open>
            <summary>
              <span><FileText size={18} aria-hidden="true"/>Product details</span>
              <ChevronDown className="pdp-description-chevron" size={18} aria-hidden="true"/>
            </summary>
            <div className="product-description" dangerouslySetInnerHTML={{ __html: product.description.html }}/>
          </details> : null}
        </div>
      </section>
      </CatalogueBadgeProvider>

      <ProductSpecifications values={product}/>

      {starterKit ? <section className="card starter-kit-order-panel">
        <div className="starter-kit-order-heading">
          <div>
            <p className="eyebrow">Starter kit</p>
            <h2>Build this starter kit</h2>
            <p>Choose the products, sizes and quantities needed, then add the full selection to the basket in one go.</p>
          </div>
          <span>{starterKitItems.length} kit items</span>
        </div>

        <form action={addProductToCartAction} className="starter-kit-form"><StoreActionScope scope={scope}/>
          <input type="hidden" name="product_sku" value={product.sku}/>

          {employeeOrdering.usesEmployee && employeeOrdering.multiEmployeeBasket ? <section className="starter-kit-employee">
            <div>
              <strong>Who is this kit for?</strong>
              <span>The Employee is attached to every item added from this kit.</span>
            </div>
            <EmployeePicker employees={employeeOrdering.employees} defaultSelectedId={selected?.employeeId ?? null}/>
          </section> : null}

          <StarterKitBuilder key={starterKitBuilderKey} items={starterKitItems} canAdd={canAdd}/>

          {employeeOrdering.usesEmployee && !employeeOrdering.multiEmployeeBasket ? <p className="pdp-checkout-note starter-kit-checkout-note">
            {mode ? "Employee selected before browsing; the Employee's Purchase Controls are checked in the basket and checkout." : "Employee selection happens at the start of checkout."}
          </p> : null}

          {allowRepeatLists ? <section className="repeat-save-card starter-kit-repeat-card stack">
            <div className="pdp-repeat-heading">
              <Repeat2 size={19} aria-hidden="true"/>
              <div>
                <strong>Save this kit selection</strong>
                <p className="muted small">Save the current sizes and quantities to one of your repeat-order lists.</p>
              </div>
            </div>
            {repeatLists.length ? <div className="pdp-repeat-actions">
              <label className="field">
                <span>Repeat-order list</span>
                <select name="repeat_list_id" defaultValue="">
                  <option value="" disabled>Choose a list</option>
                  {repeatLists.map((list) => <option key={list.list_id} value={list.list_id}>{list.name}</option>)}
                </select>
              </label>
              <button
                className="button secondary"
                type="submit"
                formAction={saveProductToRepeatListAction}
                disabled={!canAdd || !starterKitItems.length}
              >Save selection</button>
            </div> : <p className="muted small">No repeat lists yet. <Link href="/account/repeat-orders">Create one in your account</Link>.</p>}
          </section> : null}
        </form>
      </section> : null}

      {!starterKit && !configurable && !simpleProduct ? <section className="card order-panel pdp-order-panel">
        <div className="order-panel-header">
          <div>
            <p className="eyebrow">Order this product</p>
            <h2>{grouped ? "Build your order" : configurable ? "Choose your options" : "Choose a quantity"}</h2>
          </div>
          <p>{grouped
            ? "Choose the product and quantity you need, then add that line to your basket."
            : configurable
              ? "Select the product options and quantity you need."
              : "Choose how many you need, then add the item to your basket."}</p>
        </div>

        {!supported ? <p className="error" role="alert">This product can’t currently be ordered online.</p> : null}

        <form action={grouped ? addGroupedChildToCartAction : addProductToCartAction} className={`pdp-order-form ${grouped ? "grouped-order-form" : "single-order-form"}`}><StoreActionScope scope={scope}/>
          <input type="hidden" name="product_sku" value={product.sku}/>

          <div className="pdp-order-main stack">
            {employeeOrdering.usesEmployee && employeeOrdering.multiEmployeeBasket ? <section className="pdp-option-section pdp-employee-section">
              <div className="pdp-option-heading">
                <strong>Who is this for?</strong>
              </div>
              <EmployeePicker employees={employeeOrdering.employees} defaultSelectedId={selected?.employeeId ?? null}/>
            </section> : null}

            {grouped ? <section className="pdp-option-section grouped-section">
              <div className="pdp-option-heading">
                <strong>Products in this set</strong>
              </div>
              <div className="grouped-lines" aria-label="Grouped product options">
                {groupedItems.map(({ item, originalIndex }) => {
                  const child = item.product;
                  const childPrice = child.price_range?.minimum_price.final_price;
                  const childAllowanceBlocked = Boolean(!mode && child.css_purchase_allowance?.has_active_restriction && child.css_purchase_allowance.remaining_quantity <= 0);
                  const childAvailable = child.css_stock_info.available && !childAllowanceBlocked;
                  return <article className={`grouped-line pdp-grouped-line ${childAvailable ? "" : "unavailable"}`} key={child.uid}>
                    <input type="hidden" name={`child_${originalIndex}_sku`} value={child.sku}/>
                    <div className="grouped-product-name">
                      <div className="pdp-grouped-title-row">
                        <strong>{child.name}</strong>
                        {!storefrontPolicy.hidePrice && childPrice ? <span className="pdp-grouped-price">{money(childPrice.value, childPrice.currency)}</span> : null}
                      </div>
                      <span className="pdp-variant-sku">SKU <bdi>{child.sku}</bdi></span>
                      {!childAvailable ? <span className="product-stock unavailable">Unavailable</span> : null}
                    </div>

                    {(child.configurable_options || []).length ? <div className="pdp-grouped-options">
                      {(child.configurable_options || []).map((option) => <label className="field" key={option.uid}>
                        <span>{option.label}</span>
                        <select name={`child_${originalIndex}_option`} defaultValue="" disabled={!childAvailable}>
                          <option value="" disabled>Choose {option.label}</option>
                          {option.values.map((value) => <option value={value.uid} key={value.uid}>{value.label}</option>)}
                        </select>
                      </label>)}
                    </div> : null}

                    <GroupedQuantityControl
                      name={`child_${originalIndex}_quantity`}
                      productName={child.name}
                      childSku={child.sku}
                      minPositive={Math.max(1, child.css_purchase_constraints?.minimum_quantity || 1)}
                      max={capped(child.css_purchase_constraints?.maximum_quantity, extra)}
                      step={child.css_purchase_constraints?.increments_enforced ? child.css_purchase_constraints.quantity_increment : 1}
                      disabled={!canAdd || !childAvailable}
                    />
                  </article>;
                })}
                {!product.items?.length ? <p className="error" role="alert">There are no orderable options available for this product.</p> : null}
              </div>
            </section> : null}

            {employeeOrdering.usesEmployee && !employeeOrdering.multiEmployeeBasket ? <p className="pdp-checkout-note">
              {mode ? "Employee selected before browsing; the Employee's Purchase Controls are checked in the basket and checkout." : "Employee selection happens at the start of checkout."}
            </p> : null}

            {!grouped ? <div className="pdp-primary-row">
              <button className="button order-primary-action" type="submit" disabled={!canAdd}>
                <ShoppingCart size={19} aria-hidden="true"/>
                <span>{canAdd ? addLabel : "Ordering unavailable"}</span>
              </button>
              {!canAdd ? <p className="pdp-order-unavailable">
                <CircleAlert size={16} aria-hidden="true"/>
                <span>This product can’t currently be added to the basket.</span>
              </p> : null}
            </div> : null}
          </div>
        </form>
      </section> : null}
    </main>
  </>;
}
