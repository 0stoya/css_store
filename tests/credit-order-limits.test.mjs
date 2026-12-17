import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const context = { selected_company_id: 7, selected_company_user_id: 21 };
const actions = { can_view: true, can_approve: true };
const order = { credit_order_id: 40, company_id: 7, creator_company_user_id: 9, grand_total: 148.44, actions };
const buyer = { user_id: 9, approval_type: "value", approval_threshold: 100 };
const directory = { company_id: 7, company_user_id: 21, can_view_users: true, users: [buyer] };
class MagentoGraphQLError extends Error {}

function fixture(answer = directory) {
  const calls = [];
  const { getCurrentApprovalLimits } = loadTypeScript(root, "lib/magento/credit-order-limits.ts", {
    "@/lib/magento/client": {
      MagentoGraphQLError,
      magentoGraphQL: async (query, variables, token) => {
        calls.push({ query, token });
        if (answer instanceof Error) throw answer;
        return { css_company_admin: answer };
      },
    },
  });
  return { calls, read: (orders = [order]) => getCurrentApprovalLimits("customer", context, orders) };
}

test("one customer query compares only the matching buyer on each order", async () => {
  const { calls, read } = fixture();
  const limits = await read([order, { ...order, credit_order_id: 41, grand_total: 100 },
    { ...order, credit_order_id: 42, grand_total: 99 }, { ...order, credit_order_id: 43, creator_company_user_id: 10 },
    { ...order, credit_order_id: 44, grand_total: 100.01 }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, "customer");
  assert.doesNotMatch(calls[0].query, /css_admin_|email|firstname|lastname/);
  assert.deepEqual([...limits.keys()], [40, 44]);
  assert.equal(limits.get(40).excess, 48.44);
  assert.equal(limits.get(40).threshold, 100);
  assert.equal(limits.get(44).excess, 0.01);
});

test("skip the directory for non-decisions, other companies and known foreign currencies", async () => {
  const { read, calls } = fixture();
  await read([]);
  await read([{ ...order, company_id: 8 }, { ...order, actions: { can_view: true, can_cancel: true } },
    { ...order, auto_approved: true }, { ...order, review: { totals: { currency_code: "EUR" } } }]);
  assert.equal(calls.length, 0);
});

test("no hint for denied access, changed actor, missing or ambiguous rules, or unavailable API", async () => {
  for (const patch of [{ company_id: 8 }, { company_user_id: 22 }, { can_view_users: false },
    { users: [] }, { users: [buyer, buyer] }, { users: [{ ...buyer, approval_threshold: null }] },
    { users: [{ ...buyer, approval_threshold: -1 }] }, { users: [{ ...buyer, approval_type: "all" }] },
    { users: [{ ...buyer, approval_type: "template" }] }]) {
    assert.equal((await fixture({ ...directory, ...patch }).read()).size, 0);
  }
  assert.equal((await fixture(new MagentoGraphQLError()).read()).size, 0);
  await assert.rejects(fixture(new Error("NEXT_REDIRECT")).read(), /NEXT_REDIRECT/);
});

test("queue and detail show current values without waiting for the directory to render the page", async () => {
  const jsx = (type, props) => ({ type, props });
  const { ApprovalLimit } = loadTypeScript(root, "app/account/credit-orders/approval-limit.tsx", {
    react: { Suspense: Symbol("Suspense") }, "react/jsx-runtime": { jsx, jsxs: jsx },
    "./credit-orders.module.css": { default: {} },
  });
  const limits = fixture().read();
  for (const detail of [false, true]) {
    const { fallback, children } = ApprovalLimit({ limits, orderId: 40, detail }).props;
    assert.equal(fallback, null);
    const content = JSON.stringify(await children.type(children.props));
    assert.match(content, /current/);
    assert.match(content, /£48.44/);
    assert.match(content, /£100.00/);
    assert.equal(await children.type({ limits, orderId: 41, detail }), null);
  }
});
