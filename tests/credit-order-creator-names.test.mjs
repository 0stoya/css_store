import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const context = { selected_company_id: 25, selected_company_user_id: 9 };
const order = { company_id: 25, creator_company_user_id: 12, creator_name: " Jamie Jones " };
const { creditOrderCreatorLabel } = loadTypeScript(root, "app/account/credit-orders/presentation.ts");

class MagentoGraphQLError extends Error {
  constructor(message, category) {
    super(message);
    this.category = category;
  }
}

function fixture(answer) {
  const calls = [];
  const api = loadTypeScript(root, "lib/magento/credit-orders.ts", {
    "@/lib/magento/client": {
      MagentoGraphQLError,
      magentoGraphQL: async (query, variables, token) => {
        calls.push({ query, variables, token });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  });
  return { api, calls };
}

test("use the authorized order name without any directory access", () => {
  assert.equal(creditOrderCreatorLabel(order, context), "Jamie Jones");
  assert.equal(creditOrderCreatorLabel({ ...order, creator_name: null }, context), "Another company user");
  assert.equal(creditOrderCreatorLabel({ ...order, creator_name: null, creator_company_user_id: 9 }, context), "You");
});

test("never display names for mismatched company or invalid creator context", () => {
  assert.equal(creditOrderCreatorLabel({ ...order, company_id: 26 }, context), "Name unavailable");
  assert.equal(creditOrderCreatorLabel({ ...order, creator_company_user_id: 0 }, context), "Name unavailable");
  assert.equal(creditOrderCreatorLabel(order, { ...context, selected_company_user_id: null }), "Name unavailable");
});

test("an authorized empty approval queue is a successful read, not an ACL denial", async () => {
  const data = { css_credit_orders: { items: [], total_count: 0 } };
  const { api, calls } = fixture(data);
  assert.equal(await api.getCreditOrdersIfAllowed("token", "APPROVAL", 1), data);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].variables.scope, "APPROVAL");
  assert.equal(calls[0].token, "token");
  assert.match(calls[0].query, /items\s*\{[\s\S]*creator_name/);
  assert.doesNotMatch(calls[0].query, /css_company_admin/);
});

test("actual approval read falls back only for authorization denial", async () => {
  const denied = fixture(new MagentoGraphQLError("denied", "graphql-authorization"));
  assert.equal(await denied.api.getCreditOrdersIfAllowed("token", "APPROVAL", 1), null);
  for (const error of [new Error("NEXT_REDIRECT"), new MagentoGraphQLError("network", "network")]) {
    const { api } = fixture(error);
    await assert.rejects(api.getCreditOrdersIfAllowed("token", "APPROVAL", 1), (err) => err === error);
  }
});

test("name is requested by list and detail reads but not lifecycle mutations or count probes", async () => {
  const { api, calls } = fixture({});
  await api.getCreditOrders("token", "APPROVAL", 1);
  await api.getCreditOrder("token", "0001");
  // Deliberately inspect the query even if the synthetic response has no total count.
  await api.getCreditOrderScopeCount("token", "APPROVAL").catch(() => {});
  assert.match(calls[0].query, /creator_name/);
  assert.match(calls[1].query, /creator_name/);
  assert.doesNotMatch(calls[2].query, /creator_name/);
  const lib = source("lib/magento/credit-orders.ts");
  const mutations = lib.slice(lib.indexOf("const ACTION_MUTATIONS"), lib.indexOf("export function getCreditOrders("));
  assert.doesNotMatch(mutations, /creator_name/);
  const shared = lib.slice(lib.indexOf("const CREDIT_ORDER_FIELDS"), lib.indexOf("const CREDIT_ORDER_LIST"));
  assert.doesNotMatch(shared, /creator_name/);
});

test("queue skips redundant scope probes on the normal approval path, both pages show the name directly", () => {
  const list = source("app/account/credit-orders/page.tsx");
  const detail = source("app/account/credit-orders/[number]/page.tsx");
  assert.match(list, /requested === "APPROVAL"\s*\? await getCreditOrdersIfAllowed\(token, "APPROVAL", page, PAGE_SIZE\)/);
  assert.match(list, /if \(approvalData\) \{\s*allowedScopes.add\("APPROVAL"\);\s*\} else \{/);
  assert.match(list, /approvalData \?\? await getCreditOrders/);
  assert.match(list, /Created by \{creditOrderCreatorLabel\(order, data.css_company_context\)\}/);
  assert.match(detail, /const creatorLabel = creditOrderCreatorLabel\(order, data.css_company_context\)/);
  assert.match(detail, /<dt>Created by<\/dt><dd>\{creatorLabel\}<\/dd>/);
  assert.match(detail, /messages.from === "approvals" \? canUseCreditOrderScope/);
  assert.match(detail, /messages.from === "po" \? canUseCreditOrderScope/);
  assert.match(detail, /log\.actor_company_user_id === order\.creator_company_user_id\s*\? creatorLabel/);
  assert.doesNotMatch(list + detail, /getCreditOrderCreatorLabels|CreditOrderCreatorName|Loading name/);
});
