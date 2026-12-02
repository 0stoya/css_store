import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

class MagentoGraphQLError extends Error {}

const context = {
  customer: { firstname: " Alex ", lastname: " Smith " },
  css_company_context: { selected_company_id: 25, selected_company_user_id: 9, companies: [] },
};
const order = (credit_order_id, creator_company_user_id, company_id = 25) =>
  ({ credit_order_id, creator_company_user_id, company_id });
const directory = {
  company_id: 25, company_user_id: 9, can_view_users: true,
  users: [
    { user_id: 12, customer_id: 9, firstname: "Jamie", lastname: "Jones" },
    { user_id: 13, customer_id: 12, firstname: "Robin", lastname: "Brown" },
    { user_id: 14, firstname: "", lastname: "" },
  ],
};

function fixture(answer = directory) {
  const calls = [];
  const api = loadTypeScript(root, "lib/magento/credit-order-creators.ts", {
    "@/lib/magento/client": {
      MagentoGraphQLError,
      magentoGraphQL: async (query, variables, token) => {
        calls.push({ query, variables, token });
        if (answer instanceof Error) throw answer;
        return { css_company_admin: answer };
      },
    },
  });
  return { api, calls };
}

test("one customer-authorized directory lookup resolves only the visible orders' company-user identities", async () => {
  const { api, calls } = fixture();
  const result = await api.getCreditOrderCreatorLabels("customer-token", context, [
    order(1, 12), order(2, 13), order(3, 12), order(4, 9), order(5, 14), order(6, 99),
  ]);
  assert.deepEqual(Array.from(result, ([id, label]) => [id, label]), [
    [1, "Jamie Jones"], [2, "Robin Brown"], [3, "Jamie Jones"], [4, "Alex Smith"],
    [5, "Another company user"], [6, "Another company user"],
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, "customer-token");
  assert.match(calls[0].query, /users\s*\{\s*user_id firstname lastname\s*\}/);
  assert.doesNotMatch(calls[0].query, /customer_id|email|css_admin_|mutation/);
});

test("own orders, empty lists, invalid creators and other-company orders do not need a directory lookup", async () => {
  const { api, calls } = fixture();
  assert.equal((await api.getCreditOrderCreatorLabels("token", context, [])).size, 0);
  const labels = await api.getCreditOrderCreatorLabels("token", context, [
    order(1, 9), order(2, 0), order(3, 12, 26), order(4, 9, 26),
  ]);
  assert.deepEqual(Array.from(labels, ([id, label]) => [id, label]), [
    [1, "Alex Smith"], [2, "Name unavailable"], [3, "Name unavailable"], [4, "Name unavailable"],
  ]);
  assert.equal(calls.length, 0);
});

test("denied, mismatched or unavailable directory reads never disclose another user's name", async () => {
  for (const answer of [
    { ...directory, can_view_users: false },
    { ...directory, company_id: 26 },
    { ...directory, company_user_id: 10 },
    new MagentoGraphQLError("Directory unavailable"),
  ]) {
    const { api } = fixture(answer);
    const labels = await api.getCreditOrderCreatorLabels("token", context, [order(1, 12)]);
    assert.equal(labels.get(1), "Another company user");
  }
});

test("a genuine session redirect or unexpected programming error is not swallowed", async () => {
  const redirect = new Error("NEXT_REDIRECT");
  const { api } = fixture(redirect);
  await assert.rejects(api.getCreditOrderCreatorLabels("token", context, [order(1, 12)]), (error) => error === redirect);
});

test("both pages start exactly one lookup after authorized data, without awaiting it in the page", () => {
  const list = source("app/account/credit-orders/page.tsx");
  const detail = source("app/account/credit-orders/[number]/page.tsx");
  assert.match(list, /const creatorLabels = getCreditOrderCreatorLabels\(token, data, result\.items\)/);
  assert.match(detail, /const creatorLabels = getCreditOrderCreatorLabels\(token, data, \[order\]\)/);
  assert.doesNotMatch(list + detail, /await getCreditOrderCreatorLabels/);
  assert.equal((list.match(/getCreditOrderCreatorLabels\(/g) || []).length, 1);
  assert.equal((detail.match(/getCreditOrderCreatorLabels\(/g) || []).length, 1);
  assert.match(list, /Created by <CreditOrderCreatorName labels=\{creatorLabels\} orderId=\{order\.credit_order_id\}/);
  assert.match(detail, /<dt>\{delegatedSubmission \? "Buyer" : "Created by"\}<\/dt><dd><CreditOrderCreatorName labels=\{creatorLabels\} orderId=\{order\.credit_order_id\}/);
  assert.match(detail, /log\.activity_type\?\.toLowerCase\(\) === "submit" && log\.actor_company_user_id === order\.creator_company_user_id/);
  assert.equal((detail.match(/<CreditOrderCreatorName labels=\{creatorLabels\}/g) || []).length, 2);
});

test("creator component exposes an immediate small fallback and resolves only the requested order from the shared promise", async () => {
  const Suspense = Symbol("Suspense");
  const jsx = (type, props) => ({ type, props });
  const { CreditOrderCreatorName } = loadTypeScript(root, "app/account/credit-orders/creator-name.tsx", {
    react: { Suspense },
    "react/jsx-runtime": { jsx, jsxs: jsx },
  });
  let resolve;
  const labels = new Promise((done) => { resolve = done; });
  const first = CreditOrderCreatorName({ labels, orderId: 1 });
  const second = CreditOrderCreatorName({ labels, orderId: 2 });
  const missing = CreditOrderCreatorName({ labels, orderId: 3 });
  assert.equal(first.type, Suspense);
  assert.equal(first.props.fallback, "Loading name…");
  assert.equal(first.props.children.props.labels, labels);
  assert.equal(second.props.children.props.labels, labels);
  const firstResult = first.props.children.type(first.props.children.props);
  const secondResult = second.props.children.type(second.props.children.props);
  const missingResult = missing.props.children.type(missing.props.children.props);
  resolve(new Map([[1, "Jamie Jones"], [2, "Robin Brown"]]));
  assert.deepEqual(await Promise.all([firstResult, secondResult, missingResult]), [
    "Jamie Jones", "Robin Brown", "Name unavailable",
  ]);
});

test("native names, including missing names, render immediately without a directory read", () => {
  const { api, calls } = fixture();
  const labels = api.getCreditOrderCreatorLabels("token", context, [
    { ...order(1, 12), creator_name: " Max Hedges " },
    { ...order(2, 13), creator_name: null },
    { ...order(3, 12, 26), creator_name: "Not visible" },
    { ...order(4, 9), creator_name: "Alex Smith" },
  ]);
  assert.equal(typeof labels.then, "undefined");
  assert.equal(labels.get(1), "Max Hedges");
  assert.equal(labels.get(2), "Another company user");
  assert.equal(labels.get(3), "Name unavailable");
  assert.equal(labels.get(4), "Alex Smith");
  assert.equal(calls.length, 0);
  const { CreditOrderCreatorName } = loadTypeScript(root, "app/account/credit-orders/creator-name.tsx", {
    react: { Suspense: Symbol("Suspense") },
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }) },
  });
  assert.equal(CreditOrderCreatorName({ labels, orderId: 1 }), "Max Hedges");
});
