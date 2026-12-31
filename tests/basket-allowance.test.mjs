import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const { BasketAllowance } = load(root, "components/basket-allowance.tsx", {
  ...common, "@/components/allowance-info": { AllowanceInfo: ({target, employee, scope}) =>
    React.createElement("button", null, [employee ? "staff" : "buyer", target.group ?? target.uid, scope].join("/")) },
});
const item = {uid:"row1", quantity:1, product:{name:"Gloves", allowance_product_id:1912}};
const decision = {logical_product_id:1912, has_active_restriction:true, allowed_quantity:10,
  purchased_quantity:0, remaining_quantity:2, requested_quantity:1, status:"ALLOWED"};
const buyerLimits = new Map([[1912,decision]]);
const line = {uid:"row1", quantity:1, maximum:2};
const staff = {employee:true, employeeName:"Lee", line};
const render = (props = {}) => renderToStaticMarkup(React.createElement(BasketAllowance,
  {item, scope:"support", employee:false, buyerLimits, ...props}));

test("Buyer uses the rolling remainder and opens the existing scoped group dialog", () => {
  assert.match(render(), /1 available to add.*buyer\/1912\/support/);
  for (const [requested_quantity, expected] of [[2,"Full allowance in basket"],[3,"Basket exceeds your allowance"]]) {
    const rows = new Map([[1912,{...decision,requested_quantity}]]);
    const variant = {...item,product:{...item.product, allowance_product_id:122},css_kit:{parent_kit_product_id:1912}};
    assert.ok(render({item:variant,buyerLimits:rows}).includes(expected));
  }
  assert.equal(render({buyerLimits:new Map()}),"");
});
test("Employee maximum excludes other variants already, and details use the exact line", () => {
  assert.match(render(staff), /Lee.*1 available to add.*staff\/row1\/support/);
  assert.match(render({...staff,line:{...line,maximum:1}}),/Full allowance in basket/);
  assert.match(render({...staff,line:{...line,maximum:0}}),/Remove this item/);
  assert.match(render({...staff,item:{...item,quantity:3},line:{...line,quantity:3}}),/Reduce quantity by 1/);
});
test("No buyer fallback for missing or stale employee limits", () => {
  for(const bad of [undefined,{...line,uid:"other"},{...line,quantity:4}])
    assert.equal(render({...staff,line:bad}),"");
});
test("Basket keeps company approval and unknown-state notices without the records panel", () => {
  const notice = approval_status => renderToStaticMarkup(React.createElement(ApprovalSummary,
    {view:view.purchaseAllowanceView({approval_status, items:[decision]},[item])}));
  assert.equal(notice("ALLOWED"),"");
  assert.match(notice("APPROVAL_REQUIRED"),/Company approval required/);
  assert.doesNotMatch(notice("APPROVAL_REQUIRED"),/Buyer allowance records|<details/);
  assert.match(notice("UNKNOWN"),/Approval status unavailable/);
});
test("Line badge stays under SKU and out of recovery and PunchOut. Existing limits still gate checkout", () => {
  const page = readFileSync("app/basket/page.tsx","utf8");
  assert.match(page,/basket.recovery \|\| punchout \|\| punchoutPrincipal/);
  assert.match(page,/\{effectiveSku\}<\/p>\s*\{!variantUnverified && preview && <BasketAllowance/);
  assert.match(page,/!ordering.usesEmployee && preview/);
  assert.match(page,/preview\?\.error \|\| exceedsAllowance/);
  assert.doesNotMatch(page,/PurchaseAllowanceSummary|showRecords/);
});
