import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
class MagentoGraphQLError extends Error {
  constructor(message, category) {
    super(message);
    this.category = category;
  }
}
function fixture(...answers) {
  const calls = [];
  const api = loadTypeScript(root, "lib/magento/credit-orders.ts", {
    "@/lib/magento/client": {
      MagentoGraphQLError,
      magentoGraphQL: async (query, variables, token) => {
        const answer = answers[calls.length];
        calls.push({ query, variables, token });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  });
  return { api, calls };
}

test("detail requests frozen snapshot lines and name in one customer-authorized query", async () => {
  const answer = { css_credit_order: { creator_name: "Max Hedges", review: { items: [
    { item_id: 7, sku: "SKU", name: "Original", quantity: 3, unit_price: 10.04, row_total: 30.12, currency_code: "GBP" },
  ], totals: null, delivery_address: null, is_virtual: null } } };
  const { api, calls } = fixture(answer);
  assert.equal(await api.getCreditOrderForDisplay("customer-token", "000001340"), answer);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, "customer-token");
  assert.equal(calls[0].variables.number, "000001340");
  assert.match(calls[0].query, /creator_name\s+review\s*\{\s*items\s*\{\s*item_id sku name quantity unit_price row_total currency_code employee_name employee_code product_type variant_skus line_amounts_complete\s*\}/);
  assert.match(calls[0].query, /totals\s*\{\s*currency_code subtotal_excl_tax discount_amount shipping_amount tax_amount grand_total\s*\}/);
  assert.match(calls[0].query, /delivery_address\s*\{\s*recipient company street city region postcode country_code\s*\}/);
  assert.doesNotMatch(calls[0].query, /css_admin_|customerCart|products\s*\(/);
});

test("old schema retries the same authorized detail without optional fields", async () => {
  const old = { css_credit_order: { number: "000001340" } };
  const { api, calls } = fixture(new MagentoGraphQLError('Cannot query field "creator_name" on type "CssCreditOrder".', "graphql-validation"), old);
  assert.equal(await api.getCreditOrderForDisplay("customer-token", "000001340"), old);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].token, calls[0].token);
  assert.equal(calls[1].variables.number, calls[0].variables.number);
  assert.doesNotMatch(calls[1].query, /creator_name|unit_price|row_total/);
  assert.equal(old.css_credit_order.items, undefined);
});

test("the preceding Commerce schema keeps working with original items and creator", async () => {
  const previous = { css_credit_order: { creator_name: "Buyer", items: [] } };
  const { api, calls } = fixture(new MagentoGraphQLError('Cannot query field "review" on type "CssCreditOrder".', "graphql-validation"), previous);
  assert.equal(await api.getCreditOrderForDisplay("customer-token", "000001340"), previous);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].token, calls[0].token);
  assert.equal(calls[1].variables.number, calls[0].variables.number);
  assert.match(calls[1].query, /creator_name\s+items\s*\{/);
  assert.doesNotMatch(calls[1].query, /delivery_address|employee_name|tax_amount/);
});

test("old queue schema retains legacy names and performs no item request", async () => {
  const old = { css_credit_orders: { items: [] } };
  const { api, calls } = fixture(new MagentoGraphQLError('Cannot query field "creator_name" on type "CssCreditOrder".'), old);
  assert.equal(await api.getCreditOrders("customer-token", "APPROVAL", 2, 10), old);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].token, calls[0].token);
  assert.equal(calls[1].variables.scope, "APPROVAL");
  assert.equal(calls[1].variables.currentPage, 2);
  assert.doesNotMatch(calls[0].query + calls[1].query, /unit_price|row_total|css_admin_|delivery_address|employee_name/);
  assert.doesNotMatch(calls[1].query, /creator_name/);
});

test("no retry for authorization, unrelated schema or transport errors", async () => {
  for (const error of [
    new MagentoGraphQLError("Denied", "graphql-authorization"),
    new MagentoGraphQLError('Cannot query field "review" on type "CssCreditOrder".', "graphql-authorization"),
    new MagentoGraphQLError('Cannot query field "items" on type "Query".'),
    new MagentoGraphQLError("Network error", "network"),
    new Error("NEXT_REDIRECT"),
  ]) {
    const { api, calls } = fixture(error);
    await assert.rejects(api.getCreditOrderForDisplay("customer-token", "000001340"), (err) => err === error);
    assert.equal(calls.length, 1);
  }
});

test("null and empty snapshots stay distinct, and mutation preflight does not load items", async () => {
  const missing = { css_credit_order: { review: null } };
  const empty = { css_credit_order: { review: { items: [] } } };
  const { api, calls } = fixture(missing, empty, {});
  assert.equal((await api.getCreditOrderForDisplay("token", "1")).css_credit_order.review, null);
  assert.equal((await api.getCreditOrderForDisplay("token", "1")).css_credit_order.review.items.length, 0);
  await api.getCreditOrder("token", "1");
  assert.doesNotMatch(calls[2].query, /creator_name|unit_price|row_total|delivery_address|employee_name/);
});

test("detail reuses history item and total styles above actions, preserving missing values", () => {
  const detail = readFileSync(new URL("../app/account/credit-orders/[number]/page.tsx", import.meta.url), "utf8");
  const items = readFileSync(new URL("../app/account/credit-orders/credit-order-items.tsx", import.meta.url), "utf8");
  assert.match(detail, /getCreditOrderForDisplay\(token, number\)/);
  assert.match(detail, /<CreditOrderItems items=\{order\.review\?\.items \?\? order\.items\} review=\{order\.review\}\/>\s*\{hasActions/);
  assert.match(items, /items == null/);
  assert.match(items, /items.length === 0/);
  assert.match(items, /item\.sku/);
  assert.match(items, /item\.quantity/);
  assert.match(items, /creditOrderReviewMoney\(item\.unit_price, item\.currency_code\)/);
  assert.match(items, /creditOrderReviewMoney\(item\.row_total, item\.currency_code\)/);
  assert.match(items, /history\.itemRow/);
  assert.match(items, /history\.totalCard/);
  assert.match(items, /item\.employee_name/);
  assert.match(items, /address\.street/);
  assert.match(items, /totals\.tax_amount/);
  assert.match(items, /value == null/);
  assert.match(items, /line_amounts_complete === false/);
  assert.doesNotMatch(items, /quantity\s*\*|customerCart|magentoGraphQL/);
});
