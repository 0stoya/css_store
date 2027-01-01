import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import load from "./helpers/load-typescript.mjs";

const items = Array.from({length:48},(_,i)=>({sku:"SKU/"+i}));
const row = {sku:"SKU/0",active:true,remaining:2,basket:1,additional:1};
const buyer = {company_id:1,employee_id:null,items:[row]};
const mode = {companyId:1,multiEmployeeBasket:false};
function setup(page=buyer, selection=null, enabled=true, reserved=false){
  const calls=[];
  const {catalogueAllowances}=load(process.cwd(),"lib/magento/catalogue-allowances.ts",{
    "next/navigation":{unstable_rethrow(e){if(e.message==="redirect")throw e;}},
    "@/lib/magento/client":{magentoGraphQL:async(query,variables,token)=>{
      calls.push({query,variables,token});
      if(page instanceof Error) throw page;
      return {css_catalogue_allowances:page};
    }},
    "@/lib/magento/employee-basket-limit":{limitsEnabled:()=>enabled},
    "@/lib/employee-catalogue":{getEmployeeCatalogueMode:async()=>selection,requireSelectedEmployee:async()=>({employeeId:11})},
    "@/lib/delegation-session":{getDelegationScope:async()=>"original"},
    "@/lib/punchout/guard":{assertNormalCheckoutSession:async()=>{if(reserved)throw Error("PunchOut");}},
  });
  return {calls,read:(products=items)=>catalogueAllowances("session",1,products)};
}

test("48 products use a single allowance read with unique SKUs and the original session",async()=>{
  const {calls,read}=setup();
  const cards=await read([...items,items[0]]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].variables.skus.length,48);
  assert.equal(calls[0].token,"session");
  assert.doesNotMatch(calls[0].query,/mutation|customerCart/);
  assert.equal(cards.size,1);
  assert.equal(cards.get(row.sku).label,"1 available to add");
  assert.equal(cards.get(row.sku).scope,"original");
});
test("employee selection, full, exhausted, exceeded and unlisted are distinct",async()=>{
  const {calls,read}=setup({...buyer,employee_id:11,items:[
    {...row,basket:2,additional:0},{...row,sku:"SKU/1",remaining:0,basket:0,additional:0},
    {...row,sku:"SKU/2",basket:3,additional:0},{...row,sku:"SKU/3",remaining:0,basket:0,additional:0,active:false},
  ]},mode);
  const cards=await read();
  assert.equal(calls[0].variables.employee,11);
  assert.equal(cards.get(row.sku).label,"Full allowance in basket");
  assert.equal(cards.get("SKU/1").label,"No allowance available");
  assert.equal(cards.get("SKU/2").state,"over");
  assert.equal(cards.get("SKU/3").active,false);
  assert.equal(cards.get(row.sku).employee,true);
});
test("no batch for empty or oversized pages, multi, disabled employees, or PunchOut",async()=>{
  for (const config of [setup(buyer,mode,false),setup(buyer,{...mode,multiEmployeeBasket:true}),setup(buyer,null,true,true)]){
    assert.equal((await config.read()).size,0);
    assert.equal(config.calls.length,0);
  }
  const {calls,read}=setup();
  await read([]); await read([...items,{sku:"extra"}]);
  assert.equal(calls.length,0);
});
test("no buyer fallback on stale identity, unrequested SKU, invalid numbers or partial failure",async()=>{
  for (const page of [null,Error("offline"),{...buyer,company_id:2},{...buyer,items:[row,row]},
    {...buyer,items:[{...row,sku:"foreign"}]},{...buyer,items:[{...row,additional:2}]},
    {...buyer,items:[{...row,basket:NaN}]}])assert.equal((await setup(page).read()).size,0);
  assert.equal((await setup(buyer,mode).read()).size,0);
  assert.equal((await setup({...buyer,employee_id:12},mode).read()).size,0);
  await assert.rejects(setup(Error("redirect")).read(),/redirect/);
});
test("info button is outside the card link and no per-product allowance query remains",()=>{
  const card=readFileSync("components/product-card.tsx","utf8");
  assert.ok(card.includes("</Link>") && card.indexOf("<AllowanceInfo")>card.indexOf("</Link>"));
  assert.match(card,/target=\{\{sku:product.sku\}\}/);
  for (const file of ["catalogue-page","category-page"])
    assert.doesNotMatch(readFileSync("lib/magento/"+file+".ts","utf8"),/css_purchase_allowance\s*\{/);
  for(const file of ["app/page.tsx","app/catalogue/page.tsx","app/catalogue/category/[key]/page.tsx"])
    assert.equal(readFileSync(file,"utf8").split("await catalogueAllowances(").length,2);
});
