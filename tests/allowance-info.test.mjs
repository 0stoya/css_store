import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { Info, X } from "lucide-react";
import load from "./helpers/load-typescript.mjs";

const root = process.cwd();
const details = load(root, "lib/allowance-details.ts");
const sample = {
  employee_name: null, main_limit: 10, main_days: 365, main_last_day: "2027-08-31", main_purchased: 0,
  rolling_limit: 2, rolling_days: 10, rolling_purchased: 0, basket_quantity: 1, additional: 1,
};
const { AllowanceContent, AllowanceInfo } = load(root, "components/allowance-info.tsx", {
  react: React, "react/jsx-runtime": jsx, "react-dom": {}, "lucide-react": { Info, X },
  "@/app/allowance-action": {}, "@/lib/delegated-origin": {}, "./allowance-info.module.css": { default: {}, __esModule: true },
});
const render = data => renderToStaticMarkup(React.createElement(AllowanceContent, {data}));

test("Only the info button renders before interaction", () => {
  const html = renderToStaticMarkup(React.createElement(AllowanceInfo, {product: "A1117H", target: {sku:"A1117H"}}));
  assert.match(html, /type="button".*aria-haspopup="dialog".*Allowance details for A1117H/);
  assert.doesNotMatch(html, /<dialog|Short-term/);
});
test("Main and rolling periods show the same pending units separately from purchases", () => {
  const html = render(sample);
  assert.match(html, /1 available to add/);
  assert.match(html, /Annual allowance.*10 items.*31 Aug 2027/);
  assert.match(html, /Short-term limit.*2 items.*Rolling 10-day window/);
  assert.equal(html.match(/1 in basket/g).length,2);
  assert.match(html, /short-term limit applies first/);
  assert.match(render({...sample,main_purchased:9, basket_quantity:2,additional:0}), /Basket exceeds this allowance.*main allowance applies first/);
});
test("Employee with no rolling tier has a single period and escaped name", () => {
  const html = render({...sample, employee_name:"A & B", main_days:30, rolling_days:null, rolling_limit:null, rolling_purchased:null});
  assert.match(html, /A &amp; B.*Main allowance/);
  assert.doesNotMatch(html, /Annual|Short-term|Rolling/);
});
test("Incomplete, mismatched or malformed records never populate the modal", () => {
  assert.ok(details.validBreakdown(sample,false));
  assert.ok(!details.validBreakdown(sample,true));
  for (const change of [{rolling_days:null},{main_last_day:"2026-02-31"},{main_purchased:-1},{additional:NaN},{employee_name:"X"}]) {
    assert.equal(details.validBreakdown({...sample,...change},false),false);
  }
});
function setup(mode, deny = false) {
  const calls = [];
  const { readAllowanceDetails } = load(root, "app/allowance-action.ts", {
    "next/navigation": { unstable_rethrow() {} },
    "@/lib/session": { requireCustomerToken: async form => {assert.equal(form.get("scope"),"valid"); return "session";} },
    "@/lib/punchout/guard": {assertNormalCheckoutSession:async()=>{if(deny) throw Error("reserved");}},
    "@/lib/employee-catalogue": {getEmployeeCatalogueMode:async()=>mode, requireSelectedEmployee:async()=>({employeeId:11}),
      assertEmployeeCatalogueProduct:async(_,sku,id)=>{calls.push([sku,id]);}},
    "@/lib/magento/employee-basket-limit": {limitsEnabled:()=>true},
    "@/lib/allowance-details": details,
    "@/lib/magento/client": {magentoGraphQL:async(query,args,token)=>{
      calls.push({query,args,token});
      return {customerCart:{css_allowance_details:{...sample,employee_name:mode?"Test":null}}};
    }},
  });
  return {calls,read: async params=>{
    const form = new FormData();
    for(const [k,v] of Object.entries({scope:"valid",...params}))form.set(k,v);
    return readAllowanceDetails(form);
  }};
}
test("On demand lookup binds employee to signed selection and validates catalogue access", async()=>{
  const {calls,read}=setup({multiEmployeeBasket:false});
  assert.equal((await read({subject:"employee",employee_id:"99",sku:"A1117H"})).employee_name,"Test");
  assert.deepEqual(calls[0],["A1117H",11]);
  assert.equal(calls[1].args.employee,11);
  assert.equal(calls[1].token,"session");
  assert.doesNotMatch(calls[1].query,/mutation|reassign/i);
});
test("Buyer group is basket-only. Mixed targets, PunchOut and multi-employee selection stop before lookup",async()=>{
  const {calls,read}=setup(null);
  assert.equal((await read({group:"17"})).additional,1);
  assert.equal(calls[0].args.group,17);
  assert.equal(calls[0].args.employee,null);
  assert.equal(await read({group:"17",sku:"X"}),null);
  assert.equal(calls.length,1);
  for(const session of [setup(null,true),setup({multiEmployeeBasket:true})]){
    assert.equal(await session.read({subject:"employee",uid:"MQ=="}),null);
    assert.equal(session.calls.length,0);
  }
});
