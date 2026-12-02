import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import load from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const generation = "s-1760000000-" + "a".repeat(32);
const scope = generation + "~" + "b".repeat(32);
const token = "cssimp1_" + "c".repeat(43);
const expected = { companyId: 10, actorId: 49, userId: 34, verifier: "v".repeat(43) };
const exchange = { token, expires_at: 1760000900 };
const status = { company_id: 10, actor_user_id: 49, target_user_id: 34, expires_at: exchange.expires_at, browser_generation: generation, checkout_available: true };
function harness({reply = status, handoff = expected, fresh = true, installFails = false} = {}) {
  const events = [];
  class MockResponse {
    constructor(_body, options) { this.status = options.status; this.headers = new Headers(options.headers); }
  }
  const route = load(root, "app/delegated/handoff/[generation]/callback/route.ts", {
    "next/server": { NextResponse: MockResponse },
    "@/lib/app-switch-session": { isAppSwitchValue: v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) },
    "@/lib/delegated-origin": { freshBrowserGeneration: g => fresh && g === generation, shopPrefix: s => "/delegated/shop/" + s },
    "@/lib/delegation-session": {
      consumeDelegation: async (state, g) => {events.push(["consume", state, g]); return handoff;},
      setDelegatedToken: async (...args) => { events.push(["install", ...args]); if (installFails) throw new Error("failed"); return scope; },
    },
    "@/lib/magento/delegation": {
      exchangeDelegation: async (...args) => {events.push(["exchange",...args]); return exchange;},
      getDelegationStatus: async t => {events.push(["verify",t]); if (reply instanceof Error) throw reply; return reply;},
      stopDelegation: async t => {events.push(["stop",t]);},
    },
  });
  const run = () => route.GET({ nextUrl: new URL("https://store.example.invalid/callback?state=" + "s".repeat(43) + "&code=" + "k".repeat(43)) }, {params:Promise.resolve({generation})});
  return {events,run};
}
test("verified shopping goes directly to the exact scoped catalogue after credential installation", async () => {
  const h = harness();
  const response = await h.run();
  assert.equal(response.status,303);
  assert.equal(response.headers.get("Location"),"/delegated/shop/" + scope + "/catalogue");
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  assert.equal(response.headers.get("Referrer-Policy"),"no-referrer");
  assert.deepEqual(h.events.map(e=>e[0]),["consume","exchange","verify","install"]);
  assert.deepEqual(h.events.at(-1),["install",token,exchange.expires_at,generation]);
});
test("status-only session never lands on catalogue", async () => {
  const h = harness({reply:{...status,checkout_available:false}});
  assert.equal((await h.run()).headers.get("Location"),"/delegated/shop/" + scope);
});
test("actor, target, company, expiry and generation mismatch revoke without installing or shopping", async () => {
  for (const reply of [{...status,actor_user_id:48},{...status,target_user_id:35},{...status,company_id:11},{...status,expires_at:exchange.expires_at+1},{...status,browser_generation:"wrong"},new Error("unavailable")]) {
    const h = harness({reply});
    assert.equal((await h.run()).headers.get("Location"),"/delegated?error=callback");
    assert.deepEqual(h.events.map(e=>e[0]),["consume","exchange","verify","stop"]);
  }
});
test("expired or missing handoff fails before exchange; install failure revokes", async () => {
  const stale = harness({fresh:false});
  assert.equal((await stale.run()).headers.get("Location"),"/delegated?error=callback");
  assert.deepEqual(stale.events,[]);
  const missing = harness({handoff:null});
  assert.equal((await missing.run()).headers.get("Location"),"/delegated?error=callback");
  assert.deepEqual(missing.events.map(e=>e[0]),["consume"]);
  const failed = harness({installFails:true});
  assert.equal((await failed.run()).headers.get("Location"),"/delegated?error=callback");
  assert.deepEqual(failed.events.map(e=>e[0]),["consume","exchange","verify","install","stop"]);
});
