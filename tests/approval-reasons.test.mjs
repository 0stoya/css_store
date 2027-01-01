import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as icons from "lucide-react";
import load from "./helpers/load-typescript.mjs";

const root = process.cwd();
const view = load(root, "lib/purchase-allowance.ts");
const common = { "react/jsx-runtime": jsx, "lucide-react": icons };
const { ApprovalSummary } = load(root, "components/purchase-allowance-summary.tsx", {
  "./approval-reasons": load(root, "components/approval-reasons.tsx", {
    ...common, "./approval-reasons.module.css": { __esModule: true, default: {} },
  }),
  ...common, "@/lib/purchase-allowance": view, "./purchase-allowance-summary.module.css": {default:{}},
});
const reasonModule = load(root, "components/approval-reasons.tsx", {
  ...common, "./approval-reasons.module.css": { __esModule: true, default: {} },
});
const short = { code: "SHORT_TERM", label: "Polo <XS>", requested: 6, available: 5, excess: 1,
  main_limit: 10, main_used: 0, rolling_limit: 5, rolling_used: 0, days: 10 };
const event = (changes = {}) => ({
  activity_type: "approval_reason", actor_company_user_id: null,
  message: JSON.stringify({ action: "approval_reason", params: {
    credit_id: 50, buyer_id: 38, company_id: 10, version: 1, omitted: 0, reasons: JSON.stringify([short]), ...changes,
  } }),
});

test("basket uses live evidence and history keeps the original quantities", () => {
  const eligibility = { approval_status: "APPROVAL_REQUIRED", items: [], approval_reasons: [short] };
  const basket = renderToStaticMarkup(React.createElement(ApprovalSummary, { view: view.purchaseAllowanceView(eligibility, []) }));
  assert.match(basket, /Short-term allowance exceeded/);
  assert.match(basket, /1 over the limit/);
  assert.doesNotMatch(basket, /at submission/);
  const evidence = reasonModule.submittedReasons([event()], 50, 10, 38);
  const stored = renderToStaticMarkup(React.createElement(reasonModule.ApprovalReasons, { evidence }));
  assert.match(stored, /6 requested · 5 available at submission/);
  assert.match(stored, /Rolling 10-day limit/);
  assert.match(stored, /Polo &lt;XS&gt;/);
  assert.doesNotMatch(stored, /<XS>/);
});

test("never infer a historical decision or trust unrelated events", () => {
  for (const logs of [[], [event(), event()], [event({ company_id: 11 })], [event({ credit_id: 51 })],
    [event({ buyer_id: 39 })], [event({ version: 2 })], [event({ reasons: "invalid" })],
    [event({ reasons: '[{"code":"SHORT_TERM"}]' })], [{ ...event(), actor_company_user_id: 38 }]]) {
    assert.equal(reasonModule.submittedReasons(logs, 50, 10, 38), null);
  }
});

test("malformed preview keeps the approval notice without exposing the payload", () => {
  const eligibility = { approval_status: "APPROVAL_REQUIRED", items: [], approval_reasons: [{code: "unknown"}] };
  const html = renderToStaticMarkup(React.createElement(ApprovalSummary, { view: view.purchaseAllowanceView(eligibility, []) }));
  assert.match(html, /Company approval required/);
  assert.doesNotMatch(html, /unknown/);
});

test("checkout and submitted requests explain item approval without diagnosing the buyer's setup", () => {
  const rows = [{code: "NO_ALLOWANCE", label: "Fleece 3XL", requested: 1}];
  const eligibility = {approval_status: "APPROVAL_REQUIRED", items: [], approval_reasons: rows};
  const evidence = reasonModule.submittedReasons([event({reasons: JSON.stringify(rows)})], 50, 10, 38);
  for (const element of [
    React.createElement(ApprovalSummary, {view: view.purchaseAllowanceView(eligibility, [])}),
    React.createElement(reasonModule.ApprovalReasons, {evidence}),
  ]) {
    const html = renderToStaticMarkup(element);
    assert.match(html, /Your company requires approval for this item\./);
    assert.match(html, /Fleece 3XL/);
    assert.doesNotMatch(html, /No purchase allowance assigned|over the limit/);
  }
});
