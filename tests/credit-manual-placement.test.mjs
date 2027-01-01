import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import loadTypeScript from "./helpers/load-typescript.mjs";

async function attempt(action, overrides = {}, result = {}) {
  const calls = [];
  const current = {
    company_id: 10, actions: { can_approve: true, can_place_order: true }, ...overrides,
  };
  const { creditOrderLifecycleAction } = loadTypeScript(fileURLToPath(new URL("../", import.meta.url)), "app/account/credit-orders/actions.ts", {
    "next/cache": { revalidatePath() {} },
    "next/navigation": {
      redirect(url) { throw Object.assign(new Error("redirect"), { url }); },
      unstable_rethrow(error) { if (error.url) throw error; },
    },
    "@/lib/account-session": { requireAccountToken: async () => "customer" },
    "@/lib/magento/credit-orders": {
      getCreditOrder: async () => ({
        css_company_context: { selected_company_id: 10, selected_company_user_id: 20 },
        css_credit_order: current,
      }),
      performCreditOrderAction: async (token, op, number) => {
        calls.push([token, op, number]);
        return result;
      },
    },
  });
  const form = new FormData();
  for (const [key, value] of Object.entries({ action, number: "000012", company: "10", actor: "20" })) form.set(key, value);
  try { await creditOrderLifecycleAction(form); }
  catch (error) {
    if (!error.url) throw error;
    return { calls, params: new URL(error.url, "https://store.example").searchParams };
  }
  assert.fail("Expected redirect");
}

test("approval offers a separate placement step without placing automatically", async () => {
  const { calls, params } = await attempt("approve", {}, { status: "approved", actions: { can_place_order: true } });
  assert.deepEqual(calls, [["customer", "approve", "000012"]]);
  assert.match(params.get("notice"), /Place order/);
});

test("placement requires matching company, current permission and an unlinked order", async () => {
  for (const state of [{ company_id: 11 }, { order_id: 5 }, { order_number: "012" }, { actions: {} },
    { actions: { can_place_order: true, requires_payment_details: true } }]) {
    const { calls, params } = await attempt("place", state);
    assert.equal(calls.length, 0);
    assert.ok(params.has("error"));
  }
});

test("only confirmed placement reports a sales order", async () => {
  const pending = await attempt("place", {}, { status: "approved" });
  assert.match(pending.params.get("error"), /unconfirmed/);
  const placed = await attempt("place", {}, { status: "order_placed", order_id: 8, order_number: "000008" });
  assert.deepEqual(placed.calls, [["customer", "place", "000012"]]);
  assert.match(placed.params.get("notice"), /000008/);
});
