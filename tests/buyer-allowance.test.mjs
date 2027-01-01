import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { ArrowRight, CircleCheck, Clock3, ShoppingBasket } from "lucide-react";
import load from "./helpers/load-typescript.mjs";

const { EmployeeAllowancePanel } = load(process.cwd(), "components/employee-allowance-panel.tsx", {
  "react/jsx-runtime": jsx,
  "lucide-react": { ArrowRight, CircleCheck, Clock3, ShoppingBasket },
  "@/components/store-link": { __esModule: true, default: "a" },
});
const product = { logical_product_id: 17, has_active_restriction: true, remaining_quantity: 3 };
const row = { ...product, requested_quantity: 2 };
const redirect = Error("redirect");
function setup(items) {
  const calls = [];
  const { buyerAllowancePreview } = load(process.cwd(), "lib/magento/buyer-allowance.ts", {
    "next/navigation": { unstable_rethrow(error) { if (error === redirect) throw error; } },
    "@/lib/magento/client": { magentoGraphQL: async (...args) => {
      calls.push(args);
      if (items instanceof Error) throw items;
      return { customerCart: { css_purchase_eligibility: items && { items } } };
    } },
  });
  return { calls, read: (input = product) => buyerAllowancePreview("buyer-session", input) };
}
async function render(items, input) {
  const props = await setup(items).read(input);
  assert.ok(props);
  return renderToStaticMarkup(createElement(EmployeeAllowancePanel, { ...props, minimum: 1, shared: true }));
}
test("Buyer preview uses the authenticated aggregate once across options", async () => {
  const { calls, read } = setup([{ ...row, logical_product_id: 99 }, row]);
  assert.equal((await read()).additional, 1);
  assert.equal(calls[0][2], "buyer-session");
  assert.match(calls[0][0], /customerCart[\s\S]*css_purchase_eligibility/);
  assert.doesNotMatch(calls[0][0], /employee|mutation/i);
  const html = await render([row]);
  assert.match(html, /Your purchase allowance/);
  assert.match(html, /1 available to add/);
  assert.match(html, /2 already in your basket/);
  assert.doesNotMatch(html, /Employee allowance/);
});
test("Buyer empty, full, exceeded and exhausted are distinct", async () => {
  assert.match(await render([]), /3 available to add/);
  assert.match(await render([{ ...row, requested_quantity: 3 }]), /Full allowance in basket.*View basket/);
  assert.match(await render([{ ...row, requested_quantity: 4 }]), /Basket exceeds your allowance/);
  assert.match(await render([], { ...product, remaining_quantity: 0 }), /No allowance available/);
});
test("Never invent basket data or swallow a session redirect", async () => {
  const { calls, read } = setup([]);
  assert.equal(await read({ ...product, has_active_restriction: false }), null);
  assert.equal(calls.length, 0);
  for (const value of [null, Error("offline"), [null], [row, row], [{ ...row, requested_quantity: -1 }],
    [{ ...row, remaining_quantity: 2 }], [{ ...row, has_active_restriction: false }]]) {
    assert.equal(await setup(value).read(), null);
  }
  await assert.rejects(setup(redirect).read(), redirect);
});
