import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import load from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const compat = load(root, "lib/magento/cart-compat.ts");
const token = "fixture-customer-token";
const json = value => JSON.parse(JSON.stringify(value));
const makeLine = (uid, sku, qty, variant, type = "ConfigurableCartItem") => ({
  uid, __typename: type, quantity: qty,
  product: {sku, name: sku + " product", small_image: null},
  ...(type === "ConfigurableCartItem" ? {
    configurable_options: [{option_label:"Size",value_label:sku === "BE4601" ? "08" : "S"}],
    configured_variant: variant ? {sku: variant, name: variant + " name"} : null,
  } : {}),
  prices: {price:{value:20,currency:"GBP"},row_total:{value:qty*20,currency:"GBP"}},
  css_employee: {employee_id:7,employee_name:"Fixture Employee",employee_code:"private-employee"},
  css_kit: sku === "GROUP/COMPONENT" ? {parent_kit_product_id:99,employee_id:7,employee_name:"Fixture Employee",employee_code:"private-employee"} : null,
});
const lines = [
  makeLine("line-a","GROUP/COMPONENT",2,"GROUP/PARENT"),
  makeLine("line-b","BE4601",1,null),
  makeLine("line-c","OTHER",3,"OTHER/S"),
  makeLine("line-d","SIMPLE",2,null,"SimpleCartItem"),
];
const nativeCart = {
  id:"private-cart", total_quantity:8, items:lines,
  prices:{subtotal_excluding_tax:{value:160,currency:"GBP"},grand_total:{value:192,currency:"GBP"}},
  css_company_discount:{applied:false,label:"",percent:0,amount:0,base_amount:0,currency:"GBP",base_currency:"GBP"},
  css_purchase_eligibility:{approval_status:"APPROVAL_REQUIRED",items:[]},
};
function context(cart = nativeCart) {
  return {customer:{firstname:"Private",lastname:"Customer"},
    css_company_context:{companies:[{company_id:9,name:"Private Company",selected:true}]},
    css_company_employee_configuration:{uses_employee:true,multi_employee_basket:true},
    customerCart:cart};
}
const recoveryCart = () => ({...json(nativeCart),items:lines.map(line => {
  const rest = json(line);
  delete rest.configured_variant;
  return rest;
})});
function variantError(index = 1, category) {
  return {message:"Internal server error",path:["customerCart","items",index,"configured_variant"],
    ...(category ? {extensions:{category}} : {})};
}
const partial = () => context({...json(nativeCart),items:lines.map((line,index)=>index===1?null:json(line))});
const failure = () => ({data:partial(),errors:[variantError()]});

function fixture(answers, customerToken = token) {
  const calls = [];
  const logs = [];
  const source = readFileSync(new URL("../lib/magento/client.ts",import.meta.url),"utf8");
  const emitted = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const mod = {exports:{}};
  vm.runInNewContext(emitted.outputText,{
    module:mod,exports:mod.exports,Error,AbortSignal,Date,process:{env:{}},
    console:{warn:(...args)=>logs.push(args),info:()=>{}},
    require(name) {
      if(name==="next/navigation") return {redirect(location){throw new Error("redirect:"+location);}};
      if(name==="@/lib/config") return {getMagentoConfig:()=>({graphqlUrl:"https://magento.example.invalid/graphql",storeCode:"default"})};
      if(name==="@/lib/magento/order-channel") return {orderChannelHeaders:()=>({}),delegatedRequestHeaders:()=>({"X-Delegated-Fixture":"signed"})};
      if(name==="@/lib/delegation-session") return {getBrowserGeneration:async()=>"fixture-generation"};
      throw new Error("Unexpected import "+name);
    },
    fetch:async(_url,request)=>{
      const {query,variables} = JSON.parse(request.body);
      const op = /\b(?:query|mutation)\s+(\w+)/.exec(query)?.[1];
      calls.push({op,query,variables,headers:request.headers});
      assert.equal(request.headers.Authorization,"Bearer "+customerToken);
      assert.ok(answers.length,"Unexpected extra GraphQL call: "+op);
      const answer = answers.shift();
      return new Response(JSON.stringify(answer.body || answer),{status:answer.status || 200});
    },
  });
  const imports = {"@/lib/magento/client":mod.exports,"@/lib/magento/cart-compat":compat,
    "@/lib/magento/cart-images":{basketImageNeedsFallback:()=>false,getGroupedParentPresentationMap:async()=>new Map()},
    "@/lib/magento/employee":{getActiveEmployees:async()=>[{employee_id:7}]}};
  return {calls,logs,client:mod.exports,basket:load(root,"lib/magento/basket-page.ts",imports),
    cart:load(root,"lib/magento/cart.ts",imports)};
}

test("2.4.7-p10 null configurable_variant line recovers the complete priced basket, with only that line unverified", async()=>{
  const fresh = recoveryCart();
  const f = fixture([failure(),{data:context(fresh)}]);
  const result = await f.basket.getBasketPageContext(token);
  assert.deepEqual(f.calls.map(x=>x.op),["StoreBasketPage","StoreBasketPageRecovery"]);
  assert.match(f.calls[0].query,/configured_variant\s*\{/);
  assert.doesNotMatch(f.calls[1].query,/configured_variant/);
  assert.deepEqual(json(result.recovery.unverifiedItemUids),["line-b"]);
  assert.equal(result.cart.total_quantity,8);
  assert.deepEqual(json(result.cart.itemsV2.items.map(x=>x.uid)),lines.map(x=>x.uid));
  assert.deepEqual(json(result.cart.prices),nativeCart.prices);
  assert.deepEqual(json(result.cart.css_purchase_eligibility),nativeCart.css_purchase_eligibility);
  assert.deepEqual(json(result.cart.itemsV2.items.map(x=>x.css_employee)),lines.map(x=>x.css_employee));
  assert.deepEqual(json(result.cart.itemsV2.items[0].css_kit),lines[0].css_kit);
  assert.equal(result.cart.itemsV2.items[0].configured_variant.sku,"GROUP/PARENT");
  assert.equal(result.cart.itemsV2.items[1].configured_variant,null);
  assert.equal(result.cart.itemsV2.items[1].product.sku,"BE4601");
  assert.equal(result.cart.itemsV2.items[1].configurable_options[0].value_label,"08");
  assert.deepEqual(json(result.cart.itemsV2.items.map(x=>x.prices)),lines.map(x=>x.prices));
  assert.equal(f.logs.length,1);
  assert.match(f.logs[0][1],/customerCart.items.\[index\].configured_variant/);
  assert.doesNotMatch(JSON.stringify(f.logs),/private-cart|private-employee|fixture-customer-token|BE4601/);
});

test("healthy 2.4.9 response keeps the original single strict read", async()=>{
  const healthy = json(nativeCart);
  healthy.items[1].configured_variant = {sku:"BE4601/08",name:"Size 08"};
  const f=fixture([{data:context(healthy)}]);
  const result=await f.basket.getBasketPageContext(token);
  assert.equal(result.recovery,undefined);
  assert.deepEqual(json(result.cart.itemsV2.items),healthy.items);
  assert.equal(f.calls.length,1);
  assert.equal(f.logs.length,0);
});

test("recovery correlates by UID, not index, and refuses changed options or quantity", async()=>{
  const fresh=recoveryCart();
  fresh.items.reverse();
  fresh.items.find(x=>x.uid==="line-c").configurable_options[0].value_label="M";
  fresh.items.find(x=>x.uid==="line-a").quantity=4;
  const f=fixture([failure(),{data:context(fresh)}]);
  const result=await f.basket.getBasketPageContext(token);
  assert.deepEqual(json(result.recovery.unverifiedItemUids).sort(),["line-a","line-b","line-c"]);
  assert.equal(result.cart.itemsV2.items.find(x=>x.uid==="line-c").configured_variant,null);
  assert.equal(result.cart.itemsV2.items.find(x=>x.uid==="line-a").quantity,4);
});

test("recovery with new quote, company or no partial data never reuses variant evidence",async()=>{
  for (const [first, second] of [
    [failure(), context({...recoveryCart(),id:"new-cart"})],
    [failure(), {...context(recoveryCart()),css_company_context:{companies:[{company_id:10,name:"Another",selected:true}]}}],
    [{errors:[variantError()],data:null},context(recoveryCart())],
  ]) {
    const f=fixture([first,{data:second}]);
    const result=await f.basket.getBasketPageContext(token);
    assert.deepEqual(json(result.recovery.unverifiedItemUids),["line-a","line-b","line-c"]);
    assert.equal(result.cart.itemsV2.items.length,4);
    assert.equal(f.calls.length,2);
  }
});

test("recovery never hides unrelated errors, authentication, missing paths, or a failed second read",async()=>{
  for(const body of [
    {data:partial(),errors:[{message:"Internal server error",path:["customerCart","prices"]}]},
    {data:partial(),errors:[variantError(1,"graphql-authorization")]},
    {data:partial(),errors:[variantError(),{message:"Internal server error",path:["customerCart","prices"]}]},
    {data:partial(),errors:[{message:"Internal server error"}]},
  ]) {
    const f=fixture([body]);
    await assert.rejects(()=>f.basket.getBasketPageContext(token),/Internal server error/);
    assert.equal(f.calls.length,1);
  }
  const f=fixture([failure(),{errors:[{message:"Recovery not available"}]}]);
  await assert.rejects(()=>f.basket.getBasketPageContext(token),/Recovery not available/);
  assert.equal(f.calls.length,2);
});

test("non-variant item failure or failed rich recovery opens a minimal removal-only view", async()=>{
  const minimal = {...nativeCart,items:lines.map(({uid,quantity,product,configurable_options})=>
    ({uid,quantity,product:{sku:product.sku,name:product.name},configurable_options}))};
  const itemFailure = {data:partial(),errors:[{message:"Internal server error",path:["customerCart","items",1,"product","css_stock_info"]}]};
  for (const answers of [
    [itemFailure,{data:context(minimal)}],
    [failure(),itemFailure,{data:context(minimal)}],
  ]) {
    const f=fixture(answers);
    const result=await f.basket.getBasketPageContext(token);
    assert.equal(result.recoveryOnly,true);
    assert.deepEqual(json(result.cart.itemsV2.items).map(x=>x.uid),lines.map(x=>x.uid));
    assert.equal(f.calls.at(-1).op,"StoreBasketPageRecoveryBasic");
    assert.doesNotMatch(f.calls.at(-1).query,/configured_variant|prices|css_purchase_eligibility|css_employee/);
  }
  const f=fixture([itemFailure,{errors:[{message:"Basic read failed"}]}]);
  await assert.rejects(()=>f.basket.getBasketPageContext(token),/Basic read failed/);
  assert.equal(f.calls.length,2);
});

test("a partial result with an additional authorization failure never opens recovery", async()=>{
  const f=fixture([{data:partial(),errors:[variantError(),variantError(0,"graphql-authorization")]}]);
  await assert.rejects(()=>f.basket.getBasketPageContext(token),/Internal server error/);
  assert.equal(f.calls.length,1);
});

test("checkout/cart reads and mutations never adopt basket-page partial recovery", async()=>{
  const f=fixture([failure(),failure()]);
  await assert.rejects(()=>f.cart.getCustomerCart(token),/Internal server error/);
  await assert.rejects(()=>f.cart.getCustomerCartWriteContext(token),/Internal server error/);
  assert.deepEqual(f.calls.map(x=>x.op),["StoreCustomerCart","StoreCustomerCartWriteContext"]);
});

test("normal and delegated recovery use the same authenticated request path",async()=>{
  const delegated="cssimp1_fixture";
  const f=fixture([failure(),{data:context(recoveryCart())}],delegated);
  const result=await f.basket.getBasketPageContext(delegated);
  assert.deepEqual(json(result.recovery.unverifiedItemUids),["line-b"]);
  assert.equal(f.calls.length,2);
  assert.ok(f.calls.every(x=>x.headers["X-Delegated-Fixture"]==="signed"));
  assert.equal(JSON.parse(f.logs[0][1]).tokenKind,"delegated");
});

test("remove and update use native UID mutation with resolver-free summary; no replay on uncertain result",async()=>{
  const without=lines.filter(x=>x.uid!=="line-b").map(x=>({uid:x.uid}));
  const f=fixture([
    {data:{removeItemFromCart:{cart:{id:nativeCart.id,total_quantity:7,items:without}}}},
    {data:{updateCartItems:{cart:{id:nativeCart.id,total_quantity:9,items:without}}}},
    {errors:[{message:"Uncertain mutation outcome"}]},
  ]);
  const removed=await f.cart.removeCartItem(token,nativeCart.id,"line-b");
  assert.deepEqual(json(removed.itemsV2.items),without);
  await f.cart.updateCartItem(token,nativeCart.id,"line-a",4);
  await assert.rejects(()=>f.cart.removeCartItem(token,nativeCart.id,"line-b"),/Uncertain mutation outcome/);
  assert.deepEqual(f.calls.map(x=>x.op),["StoreRemoveCartItem","StoreUpdateCartItem","StoreRemoveCartItem"]);
  for (const call of f.calls) {
    assert.doesNotMatch(call.query,/configured_variant|product\s*\{/);
    assert.match(call.query,/items\s*\{\s*uid\s*\}/);
  }
  assert.equal(f.calls[0].variables.itemUid,"line-b");
});

test("recovery UI keeps remove available and checkout/employee changes blocked",()=>{
  const page=readFileSync(new URL("../app/basket/page.tsx",import.meta.url),"utf8");
  assert.match(page,/variantUnverified \? "Parent SKU" : "SKU"/);
  assert.match(page,/form action=\{removeBasketItemAction\}/);
  assert.match(page,/disabled=\{variantUnverified\}/);
  assert.match(page,/ordering.multiEmployeeBasket && !basket.recovery/);
  assert.match(page,/basket.recovery \? <>[\s\S]*?type="button" disabled[\s\S]*?: punchout \?/);
});

test("remove action uses current quote membership and checks Magento returned absence, never repeats an uncertain removal", async()=>{
  class Redirect extends Error {}
  const calls=[];
  let retained=false;
  const action=load(root,"app/basket/actions.ts",{
    "next/cache":{},
    "next/navigation":{redirect:path=>{throw new Redirect(path);},unstable_rethrow:error=>{if(error instanceof Redirect)throw error;}},
    "@/lib/session":{requireCustomerToken:async()=>token,getStoreRedirect:async redirect=>redirect},
    "@/lib/magento/cart":{
      getCustomerCartSummary:async()=>({id:"cart",itemsV2:{items:[{uid:"bad"},{uid:"good"}]}}),
      removeCartItem:async(_token,id,uid)=>{
        calls.push({id,uid});
        return {id,itemsV2:{items:retained?[{uid:"bad"},{uid:"good"}]:[{uid:"good"}]}};
      },
    },
    "@/lib/magento/employee":{},
    "@/lib/magento/employee-basket-limit": { limitsEnabled: () => false },
    "@/lib/employee-catalogue":{},
  });
  const form=new FormData();form.set("item_uid","bad");
  await assert.rejects(()=>action.removeBasketItemAction(form),error=>error instanceof Redirect&&error.message.includes("notice="));
  retained=true;
  await assert.rejects(()=>action.removeBasketItemAction(form),error=>error instanceof Redirect&&error.message.includes("error="));
  assert.deepEqual(calls,[{id:"cart",uid:"bad"},{id:"cart",uid:"bad"}]);
  form.set("item_uid","outside");
  await assert.rejects(()=>action.removeBasketItemAction(form),error=>error instanceof Redirect&&error.message.includes("error="));
  assert.equal(calls.length,2);
});

test("legacy schemas retry the missing approval preview only for display queries", async () => {
  const missing = {message:'Cannot query field "approval_reasons" on type "CssCartPurchaseEligibility".'};
  const f = fixture([{errors:[missing]}, {data:context()}]);
  await f.basket.getBasketPageContext(token);
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[0].query, /approval_reasons/);
  assert.doesNotMatch(f.calls[1].query, /approval_reasons/);
  for (const errors of [[missing, {message:"denied"}], [{...missing,extensions:{category:"graphql-authorization"}}]]) {
    const g = fixture([{errors}]);
    await assert.rejects(g.basket.getBasketPageContext(token));
    assert.equal(g.calls.length, 1);
  }
  const m = fixture([{errors:[missing]}]);
  await assert.rejects(m.client.magentoGraphQL("mutation StoreReviewPage { approval_reasons { code } }",{},token));
  assert.equal(m.calls.length, 1);
});

test("basket reads the same buyer's credit exemption without changing the decision", async()=>{
  const {purchaseAllowanceView}=load(root,"lib/purchase-allowance.ts");
  const eligibility={approval_status:"APPROVAL_REQUIRED",
    approval_reasons:[{code:"NO_ALLOWANCE",label:"Mersea",product_id:44,requested:2}],
    items:[{logical_product_id:44,requested_quantity:2,status:"APPROVAL_REQUIRED",
      has_active_restriction:false,reason:"NO_ACTIVE_RESTRICTION"}]};
  const data=context({...nativeCart,css_purchase_eligibility:eligibility});
  Object.assign(data.css_company_context,{selected_company_id:9,selected_company_user_id:31});
  data.css_ordering_capabilities={company_id:9,company_user_id:31,can_submit_credit_order:true,can_auto_approve_credit_order:true};
  const f=fixture([{data}]);
  const result=await f.basket.getBasketPageContext(token);
  assert.equal(f.calls.length,1);
  assert.match(f.calls[0].query,/css_ordering_capabilities\s*\{[^}]*can_auto_approve_credit_order/);
  assert.match(f.calls[0].query,/approval_reasons\s*\{[^}]*product_id/);
  const raw=result.cart.css_purchase_eligibility;
  assert.equal(purchaseAllowanceView(raw,[],result.creditPreview),null);
  assert.equal(purchaseAllowanceView(raw,[]).requiresApproval,true);
  result.creditPreview.css_ordering_capabilities.company_id=10;
  assert.equal(purchaseAllowanceView(raw,[],result.creditPreview).requiresApproval,true);
  assert.deepEqual(json(raw),eligibility);
});
