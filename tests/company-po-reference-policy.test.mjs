import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import loadTypeScript from "./helpers/load-typescript.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));

function fixture(request) {
  class MagentoGraphQLError extends Error {
    constructor(message, category) { super(message); this.category = category; }
  }
  return loadTypeScript(root, "lib/magento/po-reference-policy.ts", {
    "@/lib/magento/client": {
      MagentoGraphQLError,
      magentoGraphQL: (query, variables, token) => request(query, variables, token, MagentoGraphQLError),
    },
  });
}
const missing = 'Cannot query field "css_company_po_reference_policy" on type "Query".';
test("isolated old schema error preserves legacy retry, not Optional", async () => {
  const api = fixture(async (_q, _v, _token, Err) => { throw new Err(missing); });
  assert.equal(await api.getPoReferencePolicy("customer-token", 42), null);
});
test("new policy binds to selected company and customer token", async () => {
  const api = fixture(async (query, _variables, token) => {
    assert.match(query, /css_company_po_reference_policy/);
    assert.equal(token, "customer-token");
    return { css_company_po_reference_policy: { company_id: 42, mode: "AUTO", can_enter_manual_po: false } };
  });
  assert.equal((await api.getPoReferencePolicy("customer-token", 42)).mode, "AUTO");
});
test("authorization, wrong company, unknown mode and contradictory AUTO fail", async () => {
  const denied = fixture(async (_q, _v, _t, Err) => { throw new Err(missing, "graphql-authorization"); });
  await assert.rejects(denied.getPoReferencePolicy("customer-token", 42));
  for (const value of [
    { company_id: 43, mode: "AUTO", can_enter_manual_po: false },
    { company_id: 42, mode: "DEFERRED", can_enter_manual_po: true },
    { company_id: 42, mode: "AUTO", can_enter_manual_po: true },
  ]) {
    const api = fixture(async () => ({ css_company_po_reference_policy: value }));
    await assert.rejects(api.getPoReferencePolicy("customer-token", 42), /selected company/);
  }
});
test("Optional manual input does not request mandatory PO and Auto has no synthetic browser input", () => {
  const page = readFileSync(new URL("../app/checkout/payment/page.tsx", import.meta.url), "utf8");
  const optional = page.slice(page.indexOf("{poOptional ?"), page.indexOf("{poAuto ?"));
  const auto = page.slice(page.indexOf("{poAuto ?"), page.indexOf("{shippingAddress ?", page.indexOf("{poAuto ?")));
  assert.match(optional, /name="purchase_order_number"/);
  assert.doesNotMatch(optional, /po_requested/);
  assert.doesNotMatch(auto, /<input/);
  assert.match(auto, /Automatic PO reference/);
});

test("generated PO readback is bound to the already verified credit order", async () => {
  const api = fixture(async (query, vars, token) => {
    assert.match(query, /po_reference \{ mode reference \}/);
    assert.equal(vars.number, "000000042");
    assert.equal(token, "customer-token");
    return { css_credit_order: { company_id: 42, credit_order_id: 83, po_reference: { mode: "AUTO", reference: "AUTO-16" } } };
  });
  assert.equal((await api.getCreditOrderPoReference("customer-token", "000000042", 42, 83)).reference, "AUTO-16");
  await assert.rejects(api.getCreditOrderPoReference("customer-token", "000000042", 42, 84), /different credit order/);
});
test("old credit order schema omits reference without inventing a number", async () => {
  const api = fixture(async (_q, _v, _t, Err) => { throw new Err('Cannot query field "po_reference" on type "CssCreditOrder".'); });
  assert.equal(await api.getCreditOrderPoReference("customer-token", "000000042", 42, 83), null);
});
