import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

function form() {
  const data = new FormData();
  data.set("number", "000000012");
  data.set("purchase_order_number", "PO-012");
  data.set("from", "po");
  return data;
}

function fixture({ mutation, readback, fresh, placement, final, token = "customer-token" } = {}) {
  const placements = [];
  const paths = [];
  let reads = 0;
  const initial = { css_company_context: { selected_company_id: 10, selected_company_user_id: 22 }, css_credit_order: {
    creator_company_user_id: 22, payment_method: "companycredit", grand_total: 20.04,
    number: "000000012", credit_order_id: 12, company_id: 10,
    actions: { can_view: true, can_enter_po_number: true },
    status: "approved",
    order_id: null,
    order_number: null,
    logs: [],
  }};
  const actions = loadTypeScript(root, "app/account/credit-orders/actions.ts", {
    "next/cache": { revalidatePath: (...parts) => paths.push(parts) },
    "next/navigation": {
      redirect: (url) => {
        const error = new Error("Redirect");
        error.location = url;
        throw error;
      },
      unstable_rethrow: () => {},
    },
    "@/lib/magento/credit-orders": {
      getCreditOrder: async () => {
        const result = ++reads === 1 ? initial : fresh ?? readback;
        if (result instanceof Error) throw result;
        return result;
      },
      readPoOutcome: async () => {
        reads++;
        if (placements.length) return final;
        if (readback instanceof Error) throw readback;
        if (!readback) return null;
        return { ...initial.css_credit_order, ...readback.css_credit_order };
      },
      setCreditOrderPurchaseOrderNumber: async () => {
        if (mutation instanceof Error) throw mutation;
        return { ...initial.css_credit_order, ...mutation };
      },
      addCreditOrderComment: async () => {},
      performCreditOrderAction: async (...args) => {
        placements.push(args);
        if (placement instanceof Error) throw placement;
        return placement;
      },
    },
    "@/lib/session": { requireCustomerToken: async () => token },
  });
  return { actions, placements, paths, reads: () => reads };
}

async function redirectTarget(promise) {
  try {
    await promise;
    assert.fail("Expected redirect");
  } catch (error) {
    assert.equal(error.message, "Redirect");
    return new URL(error.location, "https://store.example.test");
  }
}

test("PO mutation error followed by placed Magento order is reconciled as success", async () => {
  const { actions, paths, reads } = fixture({
    mutation: new Error("Approved quote #839 contains an item Magento cannot safely reload."),
    readback: { css_credit_order: {
      status: "order_placed", order_id: 158, order_number: "000000160", logs: [],
    }},
  });
  const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
  assert.equal(url.pathname, "/account/credit-orders");
  assert.equal(url.searchParams.get("scope"), "PO");
  assert.match(url.searchParams.get("notice"), /PO number saved.*Sales order 000000160 created/);
  assert.equal(url.searchParams.get("error"), null);
  assert.equal(reads(), 2);
  assert.deepEqual(paths, [["/account", "layout"]]);
});

test("failed synchronous placement with committed PO yields nonfinal confirmation, not a false error", async () => {
  const { actions } = fixture({
    mutation: new Error("Approved quote #839 contains an item Magento cannot safely reload."),
    readback: { css_credit_order: {
      status: "approved", order_id: null, order_number: null,
      logs: [{ activity_type: "set_purchase_order_number" }],
    }},
  });
  const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
  assert.equal(url.pathname, "/account/credit-orders");
  assert.match(url.searchParams.get("notice"), /PO number saved.*not yet confirmed/);
  assert.equal(url.searchParams.get("error"), null);
});

test("unconfirmed PO outcome never promises a created order or encourages immediate retry", async () => {
  const { actions } = fixture({
    mutation: new Error("internal Magento quote reload exception"),
    readback: { css_credit_order: {
      status: "approved", order_id: null, order_number: null, logs: [],
    }},
  });
  const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
  assert.equal(url.pathname, "/account/credit-orders");
  assert.equal(url.searchParams.get("scope"), "PO");
  assert.match(url.searchParams.get("error"), /PO outcome unconfirmed.*administrator.*before anyone retries/);
  assert.doesNotMatch(url.search, /internal%20Magento/);
});

test("successful PO mutation only claims placement when Magento returns linked order ID", async () => {
  const { actions } = fixture({
    mutation: { status: "approved", order_id: null, order_number: null },
  });
  const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
  assert.match(url.searchParams.get("notice"), /PO number saved.*not yet confirmed/);
  assert.doesNotMatch(url.searchParams.get("notice"), /Sales order created/);
});

test("completed sales order takes precedence over stale quote-conversion URL error, not unrelated errors", () => {
  const presentation = loadTypeScript(root, "app/account/credit-orders/presentation.ts");
  const error = "Approved quote #839 contains an item Magento cannot safely reload. Sales-order conversion is held for review.";
  assert.equal(presentation.isOutdatedCreditConversionError("order_placed", 158, error), true);
  assert.equal(presentation.isOutdatedCreditConversionError("approved", null, error), false);
  assert.equal(presentation.isOutdatedCreditConversionError("order_placed", 158, "Comment could not be saved."), false);
  const page = readFileSync(new URL("../app/account/credit-orders/[number]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /messages\.error && !staleConversionError/);
  assert.match(page, /staleConversionError \? <p className="success"/);
});

test("after saving PO, unreadable detail cannot redirect clerk to inaccessible order", async () => {
  const { actions, paths, reads } = fixture({
    mutation: new Error("Magento conversion failed after PO saved"),
    // PO-only staff lose access to this record as soon as it stops being
    // missing-PO. This GraphQL denial is expected, not proof of failed save.
    readback: new Error('The action "view" is not allowed for this credit order.'),
  });
  const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
  assert.equal(url.pathname, "/account/credit-orders");
  assert.equal(url.searchParams.get("scope"), "PO");
  assert.match(url.searchParams.get("error"), /outcome unconfirmed.*administrator.*before anyone retries/);
  assert.equal(url.searchParams.get("notice"), null);
  assert.equal(reads(), 2);
  assert.deepEqual(paths, [["/account", "layout"]]);
  assert.doesNotMatch(url.toString(), /Magento conversion failed|action.*view/i);
});

test("PO list/read error never claims no action was performed", () => {
  const screen = readFileSync(new URL("../app/account/credit-orders/error.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(screen, /No credit-order action has been performed/);
  assert.match(screen, /An earlier PO or order action may still have been saved/);
  assert.match(screen, /before submitting anything again/);
});

test("readback after a successful save detects a subsequently placed order", async () => {
  const { actions, reads } = fixture({
    mutation: { status: "approved" },
    readback: { css_credit_order: { status: "order_placed", order_id: 19, order_number: "000019", po_reference: { reference: "PO-012" } } },
  });
  const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
  assert.equal(reads(), 2);
  assert.match(url.searchParams.get("notice"), /Sales order 000019 created/);
});

test("exact persisted PO directs the buyer to the queue even without an activity log", async () => {
  const { actions } = fixture({ mutation: new Error("timeout"),
    readback: { css_credit_order: { po_reference: { reference: "PO-012" } } } });
  const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
  assert.match(url.searchParams.get("notice"), /Ready to place.*000000012/);
});

test("conflicting PO or order identity stays unconfirmed", async () => {
  for (const fields of [{ company_id: 99 }, { credit_order_id: 99 }, { po_reference: { reference: "other" } }]) {
    const { actions } = fixture({ mutation: new Error("timeout"),
      readback: { css_credit_order: { po_reference: { reference: "PO-012" }, ...fields } } });
    const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
    assert.match(url.searchParams.get("error"), /unconfirmed/);
  }
});

const approved = {
  creator_company_user_id: 22, payment_method: "companycredit",
  credit_order_id: 12, company_id: 10, number: "000000012", status: "approved", grand_total: 20.04,
  order_id: null, order_number: null, po_reference: { reference: "PO-012" },
  actions: { can_view: true, can_place_order: true, requires_payment_details: false, can_enter_po_number: false },
};
const sale = { ...approved, status: "order_placed", order_id: 159, order_number: "000000161" };
const request = {
  mutation: approved,
  readback: { css_credit_order: approved },
  fresh: { css_company_context: { selected_company_id: 10, selected_company_user_id: 22 }, css_credit_order: approved },
  placement: sale,
};

test("an authorised PO writer automatically places once after verified save", async () => {
  const { actions, placements } = fixture(request);
  const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
  assert.deepEqual(placements, [["customer-token", "place", "000000012"]]);
  assert.match(url.searchParams.get("notice"), /Sales order 000000161 created/);
});

test("never automatically replay an ambiguous PO write, a linked sale or a changed context", async () => {
  const changed = fields => ({ fresh: { ...request.fresh, css_credit_order: { ...approved, ...fields } } });
  for (const override of [
    { mutation: new Error("timeout") }, { mutation: sale }, { readback: { css_credit_order: sale } },
    { token: "cssimp1_support" }, { readback: { css_credit_order: { po_reference: { reference: "other" } } } },
    { fresh: { ...request.fresh, css_company_context: { selected_company_id: 10, selected_company_user_id: 23 } } },
    changed({ order_id: 159 }), changed({ order_number: "000000161" }), changed({ grand_total: 21 }),
    changed({ company_id: 11 }), changed({ status: "pending" }), changed({ credit_order_id: 13 }),
    ...["can_place_order", "can_view", "can_enter_po_number", "requires_payment_details"].map(key =>
      changed({ actions: { ...approved.actions, [key]: !approved.actions[key] } })),
  ]) {
    const { actions, placements } = fixture({ ...request, ...override });
    await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
    assert.equal(placements.length, 0);
  }
});

test("a lost placement response is reconciled by readback without another write", async () => {
  for (const final of [sale, approved]) {
    const { actions, placements } = fixture({ ...request, placement: new Error("timeout"), final });
    const url = await redirectTarget(actions.setCreditOrderPurchaseOrderNumberAction(form()));
    assert.equal(placements.length, 1);
    assert.match(url.searchParams.get("notice"), final === sale ? /000000161/ : /not yet confirmed/);
  }
});

test("buyer watch waits for a PO, then uses only the authenticated creator's permission", async () => {
  const expected = { buyer: 22, company: 10, number: approved.number, total: 20.04, id: 12 };
  for (const [override, input, result] of [
    [{}, expected, "placed"],
    [{ readback: { css_credit_order: { po_reference: { reference: null } } } }, expected, "waiting"],
    [{ token: "cssimp1_support" }, expected, "stop"],
    [{}, { ...expected, buyer: 99 }, "stop"],
    [{}, { ...expected, total: 30 }, "stop"],
    [{ fresh: { ...request.fresh, css_credit_order: { ...approved, creator_company_user_id: 99 } } }, expected, "stop"],
    [{ fresh: { ...request.fresh, css_credit_order: { ...approved, actions: { ...approved.actions, can_place_order: false } } } }, expected, "stop"],
  ]) {
    const { actions, placements } = fixture({ ...request, ...override });
    assert.equal(await actions.checkBuyerPlacement(input), result);
    assert.equal(placements.length, result === "placed" ? 1 : 0);
  }
});
