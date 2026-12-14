import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import load from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const compat = load(root, "lib/magento/cart-compat.ts");
const token = "fixture-token";
const lines = Array.from({ length: 35 }, (_, i) => ({
  uid: "line-" + i, quantity: i + 1, product: { sku: "sku-" + i, small_image: null },
  configured_variant: { sku: "variant-" + i },
  css_employee: { employee_id: i % 2 + 1, employee_name: "Fixture", employee_code: "E" + i },
  css_kit: null,
}));
const native = {
  id: "cart-fixture", total_quantity: 630, items: lines,
  css_purchase_eligibility: { approval_status: "APPROVAL_REQUIRED" },
  prices: { grand_total: { value: 100, currency: "GBP" } },
};
const context = {
  customerCart: native,
  customer: { firstname: "Test", lastname: "Buyer" },
  css_company_context: { companies: [{ company_id: 1, name: "Fixture", selected: true }] },
  css_company_employee_configuration: { uses_employee: true, multi_employee_basket: true },
};
const plain = v => JSON.parse(JSON.stringify(v));

function fixture({ reject = false, nativeError = false, malformed = false, open = false } = {}) {
  const calls = [];
  const client = {
    MagentoGraphQLError: Error,
    async magentoGraphQL(query, variables, customerToken) {
      const op = /\b(?:query|mutation)\s+(\w+)/.exec(query)?.[1];
      calls.push({ op, query, variables, customerToken });
      assert.equal(customerToken, token);
      assert.doesNotMatch(query, /\bitemsV2\s*\{/);
      assert.match(query, /\bitems\s*\{\s*uid\b/);
      if (reject) throw new Error("Native GraphQL error");
      const cart = malformed ? { id: native.id, items: null } : native;
      switch (op) {
        case "StoreCustomerCart":
        case "StoreCustomerCartSummary":
        case "StoreCustomerCartWriteContext":
        case "StoreBasketPage":
        case "StoreReviewPage":
        case "StoreDeliveryPage":
          return { ...context, customerCart: cart };
        case "StoreAddProducts":
          return { addProductsToCart: { cart: nativeError ? null : cart,
            user_errors: nativeError ? [{ code: "REJECTED", message: "Native item rejected" }] : [] } };
        case "StoreAddGroupedConfigurable":
          return { cssAddGroupedConfigurableProductsToCart: { cart,
            purchase_decision: nativeError ? { status: "NOT_ALLOWED", reason: "Purchase denied" } : { status: "ALLOWED" } } };
        case "StoreAddNativeGrouped": return { cssAddNativeGroupedProductsToCart: cart };
        case "StoreUpdateCartItem": return { updateCartItems: { cart } };
        case "StoreRemoveCartItem": return { removeItemFromCart: { cart } };
        case "StoreAssignCartEmployee": return { cssAssignCartEmployee: cart };
        case "StoreAssignCartItemEmployee": return { cssAssignCartItemEmployee: cart };
        default: throw new Error("Unexpected operation: " + op);
      }
    },
  };
  const imports = {
    "@/lib/magento/cart-compat": compat,
    "@/lib/magento/client": client,
    "@/lib/magento/cart-images": { basketImageNeedsFallback: () => false, getGroupedParentPresentationMap: async () => new Map() },
    "@/lib/magento/employee": { getActiveEmployees: async () => [{ employee_id: 1 }], openEmployeePurchasingApiEnabled: () => open },
  };
  return { calls, cart: load(root, "lib/magento/cart.ts", imports),
    basket: load(root, "lib/magento/basket-page.ts", imports),
    checkout: load(root, "lib/magento/checkout.ts", imports),
    shipping: load(root, "lib/magento/shipping.ts", imports) };
}
function assertCart(cart) {
  assert.equal(cart.id, native.id);
  assert.deepEqual(plain(cart.itemsV2.items), lines);
  assert.equal(Object.hasOwn(cart, "items"), false);
}
test("native Cart.items preserves every visible line, Employee and price/control payload", async () => {
  const f = fixture();
  const full = await f.cart.getCustomerCart(token);
  assertCart(full);
  assert.deepEqual(plain(full.prices), native.prices);
  assert.equal(full.css_purchase_eligibility.approval_status, "APPROVAL_REQUIRED");
  assertCart(await f.cart.getCustomerCartSummary(token));
  assertCart(await f.cart.getCustomerCartWriteContext(token));
  assert.equal(f.calls.length, 3);
});
test("basket and both delivery modes and checkout use compatible wire selection", async () => {
  for (const open of [false, true]) {
    const f = fixture({ open });
    assertCart((await f.basket.getBasketPageContext(token)).cart);
    assertCart((await f.shipping.getDeliveryContext(token)).customerCart);
    assertCart((await f.checkout.getCheckoutContext(token)).customerCart);
    assert.equal(f.calls.length, 3);
  }
});
test("all native add/update/remove/assignment paths normalize one mutation response only", async () => {
  const f = fixture();
  assertCart(await f.cart.addNativeProduct(token, native.id, { sku: "s", quantity: 2, selectedOptions: ["option"] }));
  assertCart(await f.cart.addGroupedConfigurableProduct(token, {
    cartId: native.id, parentSku: "group", employeeId: 1,
    items: [{ configurableSku: "child", variantSku: "variant", quantity: 2 }],
  }));
  assertCart(await f.cart.addNativeGroupedProducts(token, { cartId: native.id, parentSku: "group", items: [{sku:"s",quantity:2}] }));
  assertCart(await f.cart.updateCartItem(token, native.id, "line-1", 2));
  assertCart(await f.cart.removeCartItem(token, native.id, "line-1"));
  assertCart(await f.cart.assignCartEmployee(token, native.id, 1));
  assertCart(await f.cart.assignCartItemEmployee(token, native.id, "line-1", 1));
  assert.equal(f.calls.length, 7);
  assert.equal(f.calls[1].variables.input.employee_id, 1);
  assert.equal(f.calls[6].variables.employeeId, 1);
});
test("native rejection and NOT_ALLOWED remain errors; never replay an attempted mutation", async () => {
  const f = fixture({ nativeError: true });
  await assert.rejects(() => f.cart.addNativeProduct(token, native.id, {sku:"s",quantity:1}), /Native item rejected/);
  await assert.rejects(() => f.cart.addGroupedConfigurableProduct(token, { cartId:native.id, parentSku:"g",items:[] }), /Purchase denied/);
  assert.equal(f.calls.length, 2);
  const r = fixture({ reject: true });
  await assert.rejects(() => r.cart.updateCartItem(token, native.id, "line-1", 2), /Native GraphQL error/);
  assert.equal(r.calls.length, 1);
});
test("null, missing or duplicate items never turn into an empty successful basket", async () => {
  for (const invalid of [null, {}, {id:"c",items:null}, {id:"c",items:[null]},
    {id:"c",items:[{uid:"a"},{uid:"a"}]}, {id:"c",items:[{}]}]) {
    assert.throws(() => compat.normalizeNativeCart(invalid), /Review your basket before retrying/);
  }
  assert.equal(compat.normalizeNativeCart({id:"c",items:[]}).itemsV2.items.length,0);
  const f = fixture({ malformed: true });
  await assert.rejects(() => f.cart.getCustomerCartSummary(token), /incomplete basket/);
  await assert.rejects(() => f.cart.addNativeProduct(token,native.id,{sku:"s",quantity:1}), /incomplete basket/);
  assert.equal(f.calls.length,2);
});
