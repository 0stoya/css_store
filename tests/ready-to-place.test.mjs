import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
class MagentoGraphQLError extends Error {
  category = "graphql-authorization";
}
const row = (id, overrides = {}) => ({
  credit_order_id: id, company_id: 10, number: String(id), status: "approved",
  order_id: null, order_number: null, grand_total: 20.04,
  actions: { can_view: true, can_place_order: true, requires_payment_details: false, can_enter_po_number: false },
  ...overrides,
});
function fixture(read) {
  const calls = [];
  const { getReadyToPlace } = loadTypeScript(root, "lib/magento/ready-to-place.ts", {
    react: { cache: fn => fn },
    "@/lib/magento/client": {
      MagentoGraphQLError,
      magentoGraphQL: async (query, { scope, page }, token) => {
        assert.match(query, /statuses: \["approved"\]/);
        assert.doesNotMatch(query, /mutation|css_admin/);
        assert.equal(token, "buyer");
        calls.push([scope, page]);
        const { items, pages = 1, actor = 20 } = read(scope, page);
        return {
          css_company_context: { selected_company_id: 10, selected_company_user_id: actor },
          css_credit_orders: { items, page_info: { current_page: page, total_pages: pages } },
        };
      },
    },
  });
  return { calls, queue: (token = "buyer") => getReadyToPlace(token, 10, 20) };
}

test("combines permitted scopes and pages, deduplicates and hides conflicting linked orders", async () => {
  const { queue, calls } = fixture((scope, page) => {
    if (scope === "MY") return { items: [row(1), row(2)] };
    return { pages: 2, items: page === 1 ? [row(2), row(1, { order_id: 3 })] : [row(5)] };
  });
  assert.deepEqual(Array.from(await queue(), o => o.number), ["5", "2"]);
  assert.equal(calls.length, 3);
});

test("all placement requirements apply even if the API returns an unexpected status", async () => {
  const restricted = ["can_view", "can_place_order", "requires_payment_details", "can_enter_po_number"]
    .map((key, i) => row(i + 10, { actions: { ...row(1).actions, [key]: !row(1).actions[key] } }));
  const { queue } = fixture(() => ({ items: [
    row(1, { status: "approval_required" }), row(2, { status: "order_placed" }),
    row(3, { order_number: "00042" }), row(4, { order_id: 31 }), ...restricted,
  ] }));
  assert.equal((await queue()).length, 0);
});

test("own orders remain available without company-wide access", async () => {
  const { queue } = fixture(scope => {
    if (scope === "COMPANY") throw new MagentoGraphQLError();
    return { items: [row(5)] };
  });
  assert.equal((await queue())[0].number, "5");
  assert.equal(await fixture(() => { throw new MagentoGraphQLError(); }).queue(), null);
});

test("no delegated reads, mixed actors, cross-company results or silent network failures", async () => {
  const { queue, calls } = fixture(() => ({ items: [] }));
  assert.equal(await queue("cssimp1_support"), null);
  assert.equal(calls.length, 0);
  await assert.rejects(fixture(() => ({ items: [], actor: 21 })).queue(), /Company changed/);
  await assert.rejects(fixture(() => ({ items: [row(6, { company_id: 11 })] })).queue(), /Company changed/);
  await assert.rejects(fixture(() => { throw new Error("network"); }).queue(), /network/);
});

test("nullable queue drops an entire scope on permission loss between pages", async () => {
  const { getReadyToPlace } = loadTypeScript(root, "lib/magento/ready-to-place.ts", {
    react: { cache: fn => fn },
    "@/lib/magento/client": {
      MagentoGraphQLError,
      magentoGraphQL: async (query, { scope, page }) => {
        assert.match(query, /css_credit_orders: css_credit_orders_if_allowed\(/);
        return {
          css_company_context: { selected_company_id: 10, selected_company_user_id: 20 },
          css_credit_orders: page === 2 ? null : {
            items: [row(scope === "MY" ? 1 : 2)],
            page_info: { current_page: page, total_pages: scope === "MY" ? 1 : 2 },
          },
        };
      },
    },
  });
  assert.deepEqual(Array.from(await getReadyToPlace("buyer", 10, 20), order => order.number), ["1"]);
});
