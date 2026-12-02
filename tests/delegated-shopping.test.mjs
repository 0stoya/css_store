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
    const headers = signing.delegatedRequestHeaders(token,"default",body);
    const timestamp = headers["X-CSS-Delegation-Timestamp"];
    const nonce = headers["X-CSS-Delegation-Nonce"];
    const sig = headers["X-CSS-Delegation-Signature"];
    const sign = (t,s,b) => crypto.createHmac("sha256",key).update(["css-delegated-graphql-v1",s,digest(t),timestamp,nonce,digest(b)].join("\n")).digest("hex");
    assert.equal(sig,sign(token,"default",body));
    assert.notEqual(sig,sign(token,"default",body+" "));
    assert.notEqual(sig,sign(token,"other",body));
    assert.notEqual(sig,sign("cssimp1_"+"b".repeat(43),"default",body));
    assert.notEqual(nonce,signing.delegatedRequestHeaders(token,"default",body)["X-CSS-Delegation-Nonce"]);
    assert.throws(() => signing.delegatedRequestHeaders("ordinary-token","default",body));
  });
  env({CSS_STORE_ORDER_CHANNEL_ENABLED: "0", CSS_STORE_ORDER_CHANNEL_SIGNING_KEY: key}, () => assert.throws(() => signing.delegatedRequestHeaders("cssimp1_"+"a".repeat(43),"default","{}")));
});

test("ordinary cookie cannot be promoted to delegation and no ordinary fallback on isolated host", () => {
  const session = source("lib/session.ts");
  assert.match(session,/if \(await isDelegatedShoppingHost\(\)\) return getDelegatedToken\(\)/);
  assert.match(session,/return token\?\.startsWith\("cssimp1_"\) \? null : token/);
  const client = source("lib/magento/client.ts");
  assert.match(client,/delegatedRequestHeaders\(token, storeCode, bodyText\)/);
  assert.match(client,/body: bodyText/);
  const proxy = source("proxy.ts");
  assert.match(proxy,/request.headers.get\("host"\)/);
  assert.match(proxy,/request.headers.get\("origin"\) !== origin.origin/);
  assert.match(proxy,/status: 403/);
});
