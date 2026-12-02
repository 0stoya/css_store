import test from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const origin = loadTypeScript(root, "lib/delegated-origin.ts");
const signing = loadTypeScript(root, "lib/magento/order-channel.ts", { "node:crypto": crypto });
const launch = loadTypeScript(root, "lib/delegation-launch.ts", { "node:crypto": crypto, "@/lib/delegated-origin": origin });
const source = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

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

test("delegated origin must be distinct and HTTPS; ordinary host is never delegated", () => {
  env({CSS_STORE_URL: "https://store.example.invalid", CSS_DELEGATED_STORE_URL: "https://delegate.example.invalid"}, () => {
    assert.equal(origin.isDelegatedOriginHost("delegate.example.invalid"), true);
    assert.equal(origin.isDelegatedOriginHost("store.example.invalid"), false);
    assert.equal(origin.isDelegatedOriginHost("delegate.example.invalid.evil.invalid"), false);
    const generation = "s-1760000000-" + "a".repeat(32);
    assert.equal(origin.browserGenerationForHost(generation + ".delegate.example.invalid"), generation);
    assert.equal(origin.browserGenerationOrigin(generation).hostname, generation + ".delegate.example.invalid");
    assert.equal(origin.browserGenerationForHost("delegate.example.invalid"), null);
    assert.equal(origin.browserGenerationForHost("invalid.delegate.example.invalid"), null);
    assert.equal(origin.isDelegatedOriginHost("invalid.delegate.example.invalid"), true);
    assert.equal(origin.freshBrowserGeneration(generation, 1760000121), false);
    assert.equal(origin.freshBrowserGeneration(generation, 1760000120), true);
  });
  env({CSS_STORE_URL: "https://store.example.invalid", CSS_DELEGATED_STORE_URL: "https://store.example.invalid:444"}, () => assert.throws(() => origin.delegatedStoreOrigin()));
  env({CSS_STORE_URL: "https://store.example.invalid", CSS_DELEGATED_STORE_URL: "http://delegate.example.invalid"}, () => assert.throws(() => origin.delegatedStoreOrigin()));
  env({CSS_DELEGATED_STORE_URL: undefined}, () => assert.equal(origin.delegatedStoreOrigin(), null));
});

test("delegated route boundary admits existing shopping only", () => {
  for (const path of ["/", "/catalogue", "/catalogue/category/abc", "/product/sku", "/basket", "/checkout/employee", "/checkout/delivery", "/checkout/payment", "/checkout/confirmation", "/delegated", "/api/basket/summary"]) assert.equal(origin.allowedDelegatedPath(path), true, path);
  for (const path of ["/login", "/account", "/account/credit-orders", "/reset-password", "/api/auth/sso/start", "/api/auth/impersonate/start", "/api/punchout/return", "/punchout/session/abc"]) assert.equal(origin.allowedDelegatedPath(path), false, path);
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

test("ordinary cookie cannot be promoted to delegation and no ordinary fallback on isolated host", () => {
  const session = source("lib/session.ts");
  assert.match(session,/if \(await isDelegatedShoppingHost\(\)\) return getDelegatedToken\(\)/);
  assert.match(session,/return token\?\.startsWith\("cssimp1_"\) \? null : token/);
  const client = source("lib/magento/client.ts");
  assert.match(client,/delegatedRequestHeaders\(token, storeCode, bodyText, generation\)/);
  assert.match(client,/body: bodyText/);
  const proxy = source("proxy.ts");
  assert.match(proxy,/request.headers.get\("host"\)/);
  assert.match(proxy,/request.headers.get\("origin"\) !== origin.origin/);
  assert.match(proxy,/status: 403/);
});

test("new launches are independently generated and signed for one buyer and actor", () => {
  env({CSS_STORE_ORDER_CHANNEL_ENABLED: "1", CSS_STORE_ORDER_CHANNEL_SIGNING_KEY: "source-free-fixture-not-a-deployment-key"}, () => {
    const a = launch.createDelegationLaunch(20,30,40);
    const b = launch.createDelegationLaunch(20,30,41);
    assert.notEqual(a.generation, b.generation);
    assert.equal(launch.validDelegationLaunch(a.generation,20,30,40,a.seal), true);
    assert.equal(launch.validDelegationLaunch(a.generation,20,30,41,a.seal), false);
    assert.equal(launch.validDelegationLaunch(b.generation,20,30,40,a.seal), false);
    assert.equal(launch.validDelegationLaunch("s-1000000000-"+"a".repeat(32),20,30,40,a.seal), false);
  });
});

test("entry host cannot shop, generated hosts cannot launch replacements, cookie and callback require same generation", () => {
  const proxy = source("proxy.ts");
  const bootstrap = source("app/delegated/bootstrap/route.ts");
  const start = source("app/delegated/start/route.ts");
  const callback = source("app/delegated/callback/route.ts");
  const session = source("lib/delegation-session.ts");
  assert.match(proxy,/entryHost && path === "\/delegated\/start"/);
  assert.match(proxy,/generation !== null\s*&& path !== "\/delegated\/start"/);
  assert.match(proxy,/raw.startsWith\(prefix\)/);
  assert.match(proxy,/__Host-css_delegation_shop/);
  assert.match(start,/!isDelegationEntryHost\(request.headers.get\("host"\)\)/);
  assert.match(bootstrap,/validDelegationLaunch\(generation, companyId, actorId, userId, params.get\("seal"\)\)/);
  assert.match(callback,/status.browser_generation !== generation/);
  assert.match(session,/generation \? cookie.generation \+ ":" \+ token : token/);
  assert.match(session,/generation, secure: true/);
});
