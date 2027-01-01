import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import * as icons from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import load from "./helpers/load-typescript.mjs";

const root = process.cwd();
const common = { "react/jsx-runtime": jsx, "lucide-react": icons };
const view = load(root, "lib/purchase-allowance.ts");
const css = {__esModule:true,default:{}};
const approval = load(root, "components/purchase-allowance-summary.tsx", {
  "./approval-reasons": load(root, "components/approval-reasons.tsx", {
    ...common, "./approval-reasons.module.css": { __esModule: true, default: {} },
  }),
  ...common, "./purchase-allowance-summary.module.css": css,
});
const info = load(root, "components/allowance-info.tsx", {
  ...common, react: React, "react-dom": {}, "@/app/allowance-action": {},
  "@/lib/delegated-origin": {}, "./allowance-info.module.css": css,
});
const none = () => null;
const line = {uid:"row",quantity:2,maximum:2};
const ok = {limit:{employee_name:"Lee",lines:[line]},error:null};

async function render({employee=false, multi=false, preview=ok, status="ALLOWED", credit=false, punch=false, eligibility, auto=false, actor=7}={}) {
  const targets = [];
  const calls = [];
  const badge = load(root, "components/basket-allowance.tsx", {
    ...common, "@/components/allowance-info": {AllowanceInfo(props) {
      targets.push([props.employee,props.target.uid ?? props.target.group,props.scope]);
      return React.createElement(info.AllowanceInfo,props);
    }},
  });
  const checkout = {
    customer:{firstname:"A",lastname:"B"}, css_company_context:{companies:[],selected_company_id:1,selected_company_user_id:7},
    css_company_employee_configuration:{uses_employee:employee,multi_employee_basket:multi},
    css_ordering_capabilities:{authenticated:true,company_context:true,company_active:true,can_checkout:true,can_submit_credit_order:credit,can_auto_approve_credit_order:auto,company_id:1,company_user_id:actor},
    customerCart:{id:"cart",total_quantity:2,available_payment_methods:[{code:"companycredit",title:"Credit"}],
      shipping_addresses:[{street:[],selected_shipping_method:{carrier_title:"Delivery"}}],
      itemsV2:{items:[{uid:"row", quantity:2,product:{name:"Gloves",sku:"parent",allowance_product_id:11},
        configured_variant:{sku:"A1117H"},css_kit:{parent_kit_product_id:1912},
        css_employee:employee ? {employee_id:8,employee_name:"Lee"} : null}]},
      css_purchase_eligibility:eligibility ?? {approval_status:status,items:[{logical_product_id:1912,has_active_restriction:true,
        allowed_quantity:10,purchased_quantity:0,remaining_quantity:2,requested_quantity:2}]},
    },
  };
  const page = load(root, "app/checkout/payment/page.tsx", {
    ...common, "@/components/store-link":{__esModule:true,default:"a"}, "@/components/basket-allowance":badge,
    "@/components/purchase-allowance-summary":approval, "@/lib/purchase-allowance":view,
    "@/components/checkout-steps":{CheckoutSteps:none}, "@/components/site-header":{SiteHeader:none},
    "@/lib/magento/checkout":{getCheckoutContext:async()=>checkout},
    "@/lib/magento/po-reference-policy":{getPoReferencePolicy:async()=>({mode:"AUTO"})},
    "@/lib/session":{requireCustomerToken:async()=>"token",getStoreRedirect:async()=>()=>{throw Error("redirect");}},
    "@/lib/delegation-session":{getDelegationScope:async()=>"support"},
    "@/components/store-action-scope":{StoreActionScope:none}, "next/navigation":{},
    "@/lib/punchout/guard":{assertNormalCheckoutSession:async()=>{if(punch)throw Error("punchout");}},
    "./actions":{completeCheckoutAction:"/submit"}, "@/lib/company-delivery-policy":{checkCompanyDeliveryAtPayment:none},
    "@/lib/magento/employee-basket-limit":{previewLimit:async(t,o,r)=>{calls.push(r.cartId);return preview;}},
  });
  const html = renderToStaticMarkup(await page.default({searchParams:Promise.resolve({})}));
  return {html,targets,calls};
}

test("Buyer review opens the grouped allowance under the variant SKU without submitting the form", async()=>{
  const {html,targets,calls}=await render();
  assert.deepEqual(calls,[]);
  assert.deepEqual(targets,[[false,1912,"support"]]);
  assert.match(html,/payment-items-review" open=.*SKU A1117H.*Full allowance in basket.*type="button".*aria-haspopup="dialog"/);
  assert.doesNotMatch(html,/Buyer allowance records|<dialog|type="submit" disabled/);
});
test("Employee review checks one basket and shows one employee label with the line dialog",async()=>{
  const {html,targets,calls}=await render({employee:true});
  assert.deepEqual(calls,["cart"]);
  assert.deepEqual(targets,[[true,"row","support"]]);
  assert.equal(html.match(/Lee/g)?.length,1);
  assert.doesNotMatch(html,/type="submit" disabled/);
});
test("Stale, failed and exceeded employee checks block submit, without buyer fallback",async()=>{
  for(const preview of [{error:"Check failed",limit:null}, {limit:{...ok.limit,lines:[]}},
    {limit:{...ok.limit,lines:[{...line,quantity:1}]}}, {limit:{...ok.limit,lines:[{...line,maximum:1}]}}]){
    const {html,targets}=await render({employee:true,preview});
    assert.match(html,/Review basket.*type="submit" disabled/);
    assert.equal(targets.some(([staff])=>!staff),false);
    assert.doesNotMatch(html,/Full allowance in basket/);
  }
});
test("Multi-employee and unrestricted employee checkouts never display the buyer record", async()=>{
  for(const opts of [{multi:true},{preview:{limit:null,error:null}}]){
    const {html,targets}=await render({employee:true,...opts});
    assert.deepEqual(targets,[]);
    assert.match(html,/Employee: Lee/);
    assert.doesNotMatch(html,/type="submit" disabled/);
  }
});
test("Approval notice, native checkout restriction and PunchOut redirect survive review changes",async()=>{
  assert.match((await render({status:"APPROVAL_REQUIRED",credit:true})).html,/Company approval required.*Submit for approval/);
  assert.match((await render({status:"APPROVAL_REQUIRED"})).html,/type="submit" disabled/);
  await assert.rejects(render({employee:true,punch:true}),/redirect/);
});

const missing = {
  approval_status:"APPROVAL_REQUIRED",
  approval_reasons:[{code:"NO_ALLOWANCE",label:"Mersea gloves",product_id:1912,requested:2}],
  items:[{logical_product_id:1912,requested_quantity:2,has_active_restriction:false,
    status:"APPROVAL_REQUIRED",reason:"NO_ACTIVE_RESTRICTION"}],
};

test("own credit auto-approval skips only absent limits in the payment preview",async()=>{
  const {html}=await render({credit:true,auto:true,eligibility:missing});
  assert.doesNotMatch(html,/Company approval required|Submit for approval|No purchase allowance assigned/);
  assert.match(html,/Submit order/);
  assert.equal(missing.approval_status,"APPROVAL_REQUIRED");
  for(const overrides of [{auto:false},{actor:8},{credit:false}]){
    const result=await render({credit:true,auto:true,eligibility:missing,...overrides});
    assert.match(result.html,/Company approval required/);
    if(overrides.credit===false)assert.match(result.html,/type="submit" disabled/);
    else assert.match(result.html,/Submit for approval/);
  }
});

test("policy, thresholds, active limits and incomplete evidence still require review",async()=>{
  for(const eligibility of [
    ...["COMPANY_POLICY","VALUE_THRESHOLD","UNVERIFIED","MAIN_LIMIT","SHORT_TERM"].map(code=>({...missing,approval_reasons:[{code}]})),
    {...missing,approval_reasons:undefined}, {...missing,approval_reasons:[]},
    {...missing,approval_reasons:[{...missing.approval_reasons[0],product_id:88}]},
    {...missing,items:[...missing.items,{...missing.items[0],logical_product_id:77,has_active_restriction:true,reason:"QUANTITY_LIMIT_EXCEEDED"}]},
  ]){
    const {html}=await render({credit:true,auto:true,eligibility});
    assert.match(html,/Company approval required/);
    assert.match(html,/Submit for approval/);
  }
});
