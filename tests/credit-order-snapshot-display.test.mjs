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
  const answer = { css_credit_order: { creator_name: "Max Hedges", items: [
    { item_id: 7, sku: "SKU", name: "Original", quantity: 3, unit_price: 10.04, row_total: 30.12, currency_code: "GBP" },
  ] } };
  const { api, calls } = fixture(answer);
  assert.equal(await api.getCreditOrderForDisplay("customer-token", "000001340"), answer);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, "customer-token");
  assert.equal(calls[0].variables.number, "000001340");
  assert.match(calls[0].query, /creator_name\s+items\s*\{\s*item_id sku name quantity unit_price row_total currency_code\s*\}/);
  assert.doesNotMatch(calls[0].query, /css_admin_|customerCart|products\s*\(/);
});

test("old schema retries the same authorized detail once without optional fields", async () => {
  const old = { css_credit_order: { number: "000001340" } };
  const { api, calls } = fixture(new MagentoGraphQLError('Cannot query field "items" on type "CssCreditOrder".', "graphql-validation"), old);
  assert.equal(await api.getCreditOrderForDisplay("customer-token", "000001340"), old);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].token, calls[0].token);
  assert.equal(calls[1].variables.number, calls[0].variables.number);
  assert.doesNotMatch(calls[1].query, /creator_name|unit_price|row_total/);
  assert.equal(old.css_credit_order.items, undefined);
});

test("old queue schema retains legacy names and performs no item request", async () => {
  const old = { css_credit_orders: { items: [] } };
  const { api, calls } = fixture(new MagentoGraphQLError('Cannot query field "creator_name" on type "CssCreditOrder".'), old);
  assert.equal(await api.getCreditOrders("customer-token", "APPROVAL", 2, 10), old);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].token, calls[0].token);
  assert.equal(calls[1].variables.scope, "APPROVAL");
  assert.equal(calls[1].variables.currentPage, 2);
  assert.doesNotMatch(calls[0].query + calls[1].query, /unit_price|row_total|css_admin_/);
  assert.doesNotMatch(calls[1].query, /creator_name/);
});

test("no retry for authorization, unrelated schema or transport errors", async () => {
  for (const error of [
    new MagentoGraphQLError("Denied", "graphql-authorization"),
    new MagentoGraphQLError('Cannot query field "items" on type "CssCreditOrder".', "graphql-authorization"),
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
  const missing = { css_credit_order: { items: null } };
  const empty = { css_credit_order: { items: [] } };
  const { api, calls } = fixture(missing, empty, {});
  assert.equal((await api.getCreditOrderForDisplay("token", "1")).css_credit_order.items, null);
  assert.equal((await api.getCreditOrderForDisplay("token", "1")).css_credit_order.items.length, 0);
  await api.getCreditOrder("token", "1");
  assert.doesNotMatch(calls[2].query, /creator_name|unit_price|row_total/);
});

test("detail places the original-item table above actions and distinguishes unavailable from empty", () => {
  const detail = readFileSync(new URL("../app/account/credit-orders/[number]/page.tsx", import.meta.url), "utf8");
  const items = readFileSync(new URL("../app/account/credit-orders/credit-order-items.tsx", import.meta.url), "utf8");
  assert.match(detail, /getCreditOrderForDisplay\(token, number\)/);
  assert.match(detail, /<CreditOrderItems items=\{order.items\}\/>\s*\{hasActions/);
  assert.match(items, /items == null/);
  assert.match(items, /items.length === 0/);
  assert.match(items, /item\.sku/);
  assert.match(items, /item\.quantity/);
  assert.match(items, /amount\(item\.unit_price, item\.currency_code\)/);
  assert.match(items, /amount\(item\.row_total, item\.currency_code\)/);
  assert.doesNotMatch(items, /quantity\s*\*|customerCart|magentoGraphQL/);
});
