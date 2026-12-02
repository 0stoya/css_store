import test from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const origin = loadTypeScript(root, "lib/delegated-origin.ts");
const signing = loadTypeScript(root, "lib/magento/order-channel.ts", { "node:crypto": crypto });
const source = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const generation = "s-1760000000-" + "a".repeat(32);
const a = generation + "~" + "b".repeat(32);
const b = generation + "~" + "c".repeat(32);

function env(values, run) {
  const prior = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]));
  try {
    for (const [k,v] of Object.entries(values)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    return run();
  } finally {
    for (const [k,v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
}

test("same existing HTTPS Store origin, no wildcard host dependency", () => {
  env({CSS_STORE_URL: "https://store.example.invalid", CSS_DELEGATED_STORE_URL: "https://obsolete.example.invalid"}, () => {
    assert.equal(origin.storeOrigin().origin, "https://store.example.invalid");
    assert.equal(origin.handoffPrefix(generation), "/delegated/handoff/" + generation);
    assert.equal(origin.freshBrowserGeneration(generation, 1760000121), false);
    assert.equal(origin.freshBrowserGeneration(generation, 1760000120), true);
  });
  for (const raw of ["http://store.example.invalid","https://store.example.invalid/other","https://user@store.example.invalid"]) {
    env({CSS_STORE_URL:raw}, () => assert.throws(() => origin.storeOrigin()));
  }
});

test("exact shopping route retains scope across links, encoded product SKUs, query parameters and APIs", () => {
  const prefix = origin.shopPrefix(a);
  for (const path of ["/catalogue", "/catalogue/category/abc", "/product/C120%2FNV%2F3XL", "/basket", "/checkout/employee", "/checkout/delivery", "/checkout/payment", "/checkout/confirmation", "/api/basket/summary"]) {
    assert.equal(origin.allowedDelegatedPath(path), true, path);
    assert.equal(origin.scopedStorePath(a,path), prefix+path);
    assert.equal(origin.parseShopPath(prefix+path).scope,a);
  }
  for (const path of ["/login", "/account", "/account/credit-orders", "/reset-password", "/api/auth/sso/start", "/api/auth/impersonate/start", "/api/punchout/return", "/punchout/session/abc","//evil.invalid","/product/..","/product/%2e%2e","/product/%5c"]) {
    assert.equal(origin.allowedDelegatedPath(path), false, path);
    assert.equal(origin.scopedStorePath(a,path), prefix);
  }
  assert.equal(origin.scopedStorePath(a,"/"),prefix+"/catalogue");
  assert.equal(origin.scopedStorePath(a,"/delegated?error=expired"),prefix+"?error=expired");
  assert.equal(origin.scopedStorePath(a,origin.shopPrefix(b)+"/basket"),prefix);
  assert.equal(origin.scopedStorePath(null,"/basket"),"/basket");
  assert.equal(origin.parseShopPath("/basket"),null);
  assert.notEqual(origin.scopedCookieName(a),origin.scopedCookieName(b));
  assert.equal(origin.parseShopScope(generation),null);
});

test("signed shopping binds exact request body, store, token and fresh nonce", () => {
  const key = "source-free-fixture-not-a-deployment-key";
  env({CSS_STORE_ORDER_CHANNEL_ENABLED: "1", CSS_STORE_ORDER_CHANNEL_SIGNING_KEY: key}, () => {
    const token = "cssimp1_" + "a".repeat(43);
    const body = JSON.stringify({query:"query StoreCustomerCart { customerCart { id } }", variables:{}});
    const digest = s => crypto.createHash("sha256").update(s).digest("hex");
    const generation = "s-1760000000-" + "a".repeat(32);
    const headers = signing.delegatedRequestHeaders(token,"default",body,generation);
    assert.equal(headers["X-CSS-Delegation-Generation"], generation);
    const timestamp = headers["X-CSS-Delegation-Timestamp"];
    const nonce = headers["X-CSS-Delegation-Nonce"];
    const sig = headers["X-CSS-Delegation-Signature"];
    const sign = (t,s,b) => crypto.createHmac("sha256",key).update(["css-delegated-graphql-v2",generation,s,digest(t),timestamp,nonce,digest(b)].join("\n")).digest("hex");
    assert.equal(sig,sign(token,"default",body));
    assert.notEqual(sig,sign(token,"default",body+" "));
    assert.notEqual(sig,sign(token,"other",body));
    assert.notEqual(sig,sign("cssimp1_"+"b".repeat(43),"default",body));
    assert.notEqual(nonce,signing.delegatedRequestHeaders(token,"default",body,generation)["X-CSS-Delegation-Nonce"]);
    assert.throws(() => signing.delegatedRequestHeaders("ordinary-token","default",body,generation));
  });
  env({CSS_STORE_ORDER_CHANNEL_ENABLED: "0", CSS_STORE_ORDER_CHANNEL_SIGNING_KEY: key}, () => assert.throws(() => signing.delegatedRequestHeaders("cssimp1_"+"a".repeat(43),"default","{}","s-1760000000-"+"a".repeat(32))));
});


function custody() {
  const jar = new Map();
  let requestHeaders = new Headers();
  const cookieApi = { get: name => jar.get(name), set: (name,value,options) => jar.set(name,{value,options}) };
  const headersApi = { cookies: async () => cookieApi, headers: async () => requestHeaders };
  const session = loadTypeScript(root,"lib/delegation-session.ts",{
    "node:crypto":crypto,"next/headers":headersApi,"@/lib/delegated-origin":origin,
    "@/lib/app-switch-session":{beginAppSwitch:async()=>({}),consumeAppSwitchState:async()=>null},
  });
  const auth = loadTypeScript(root,"lib/session.ts",{
    "next/headers":headersApi,"next/navigation":{redirect:path=>{throw new Error("redirect:"+path)}},
    "@/lib/delegation-session":session,"@/lib/delegated-origin":origin,
  });
  const scope = (value,post=false) => {
    requestHeaders=new Headers();
    if(value) requestHeaders.set(origin.SCOPE_HEADER,value);
    if(post) requestHeaders.set(origin.ACTION_SCOPE_HEADER,"1");
  };
  return {jar,session,auth,scope};
}

test("each credential owns an exact cookie path, even if the generation is reused", async () => {
  const {jar,session,auth,scope} = custody();
  const tokenA = "cssimp1_"+"a".repeat(43), tokenB = "cssimp1_"+"b".repeat(43);
  const gen = session.newBrowserGeneration();
  const expiry = Math.floor(Date.now()/1000)+899;
  const scopeA=await session.setDelegatedToken(tokenA,expiry,gen);
  const scopeB=await session.setDelegatedToken(tokenB,expiry,gen);
  assert.notEqual(scopeA,scopeB);
  const cookieA=origin.scopedCookieName(scopeA), cookieB=origin.scopedCookieName(scopeB);
  assert.equal(jar.get(cookieA).options.path,origin.shopPrefix(scopeA));
  assert.equal(jar.get(cookieA).options.secure,true);
  assert.equal(jar.get(cookieA).options.httpOnly,true);
  assert.equal(Object.hasOwn(jar.get(cookieA).options,"domain"),false);
  jar.set("css_store_customer",{value:"ordinary-token"});
  scope(scopeA);
  assert.equal(await auth.getCustomerToken(),tokenA);
  scope(scopeB);
  assert.equal(await auth.getCustomerToken(),tokenB);
  await session.clearDelegatedToken();
  assert.equal(await auth.getCustomerToken(),null);
  scope(scopeA);
  assert.equal(await auth.getCustomerToken(),tokenA);
  jar.set(cookieA,{value:tokenB});
  assert.equal(await auth.getCustomerToken(),null,"new token cannot take over an old path");
  scope(null);
  assert.equal(await auth.getCustomerToken(),"ordinary-token");
});

test("old, missing and misplaced form markers fail before token selection", async () => {
  const {session,auth,scope} = custody();
  const expiry=Math.floor(Date.now()/1000)+899;
  const scopeA=await session.setDelegatedToken("cssimp1_"+"a".repeat(43),expiry,session.newBrowserGeneration());
  const scopeB=await session.setDelegatedToken("cssimp1_"+"b".repeat(43),expiry,session.newBrowserGeneration());
  const oldForm=new FormData();oldForm.set(origin.FORM_SCOPE,scopeA);
  scope(scopeB,true);
  await assert.rejects(auth.requireCustomerToken(oldForm),/different or ended session/);
  await assert.rejects(auth.requireCustomerToken(new FormData()),/different or ended session/);
  await assert.rejects(auth.requireCustomerToken(),/different or ended session/);
  const current=new FormData();current.set(origin.FORM_SCOPE,scopeB);
  assert.equal(await auth.requireCustomerToken(current),"cssimp1_"+"b".repeat(43));
  scope(null,true);
  await assert.rejects(auth.requireCustomerToken(oldForm),/different or ended session/);
});

test("proxy strips forged scope headers and permits only the route's own credentials and Origin", () => {
  const response = (status,headers) => ({status,headers:new Headers(headers)});
  class MockResponse {
    constructor(_body,options){return response(options.status);}
    static next(options){return {...response(200),forwarded:options.request.headers};}
    static redirect(url,status){return {...response(status),location:String(url)};}
  }
  const {proxy}=loadTypeScript(root,"proxy.ts",{"next/server":{NextResponse:MockResponse},"@/lib/delegated-origin":origin});
  const run=(path,method="GET",cookie="",requestOrigin="https://store.example.invalid")=>{
    const headers=new Headers({host:"store.example.invalid",origin:requestOrigin,[origin.SCOPE_HEADER]:b,[origin.ACTION_SCOPE_HEADER]:"1"});
    return proxy({headers,nextUrl:{pathname:path},method,cookies:{get:()=>cookie?{value:cookie}:undefined}});
  };
  env({CSS_STORE_URL:"https://store.example.invalid"},()=>{
    const normal=run("/basket");
    assert.equal(normal.forwarded.get(origin.SCOPE_HEADER),null);
    assert.equal(normal.forwarded.get(origin.ACTION_SCOPE_HEADER),null);
    const token="cssimp1_"+"a".repeat(43);
    const path=origin.shopPrefix(a)+"/basket";
    assert.equal(run(path,"POST").status,403);
    assert.equal(run(path,"POST",token,"https://evil.invalid").status,403);
    assert.equal(run(origin.shopPrefix(a)+"/account","GET",token).status,404);
    const valid=run(path,"POST",token);
    assert.equal(valid.forwarded.get(origin.SCOPE_HEADER),a);
    assert.equal(valid.forwarded.get(origin.ACTION_SCOPE_HEADER),"1");
  });
});

test("existing pages and actions use scoped links, API calls and original form markers", () => {
  for (const path of ["app/catalogue/page.tsx","app/basket/page.tsx","app/product/[sku]/page.tsx","app/checkout/delivery/page.tsx","app/checkout/payment/page.tsx","app/delegated/page.tsx","app/delegated/shop/[scope]/layout.tsx"]) {
    const page=source(path);
    const forms=[...page.matchAll(/<form\s+action=\{[^\n]*?\}[^>\n]*>/g)];
    assert.ok(forms.length,path);
    for(const form of forms) assert.ok(page.slice(form.index+form[0].length).startsWith("<StoreActionScope scope={scope}/>"),path);
  }
  for (const path of ["app/basket/actions.ts","app/catalogue/actions.ts","app/product/[sku]/actions.ts","app/product/[sku]/grouped-actions.ts","app/checkout/employee/actions.ts","app/checkout/delivery/actions.ts","app/checkout/delivery/defaults.ts","app/checkout/payment/actions.ts"]) {
    assert.doesNotMatch(source(path),/await requireCustomerToken\(\)/,path);
    assert.match(source(path),/await requireCustomerToken\(formData\)/,path);
    assert.match(source(path),/await getStoreRedirect\(redirect\)/,path);
  }
  for(const path of ["components/basket-images.tsx","components/basket-nav-link.tsx","components/catalogue-badges.tsx","components/catalogue-search.tsx"]){
    assert.match(source(path),/fetch\(storePath\(/,path);
  }
  assert.match(source("lib/client/navigation-categories.ts"),/const key = `\$\{endpoint\}:\$\{scopeKey \|\| "customer"\}`/);
  assert.match(source("lib/magento/client.ts"),/delegatedRequestHeaders\(token, storeCode, bodyText, generation\)/);
  assert.match(source("lib/magento/client.ts"),/body: bodyText/);
});
