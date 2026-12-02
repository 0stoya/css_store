import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("separate scoped HttpOnly cookie preserves ordinary customer and support sessions", () => {
  const lib = source("lib/delegation-session.ts");
  assert.match(lib, /shopPrefix\(scope\), ttl/);
  assert.match(lib, /httpOnly: true/);
  assert.match(lib, /sameSite: "lax"/);
  assert.match(lib, /ttl > 900/);
  assert.match(lib, /beginAppSwitch\(path, namespace\(generation\)\)/);
  assert.match(lib, /consumeAppSwitchState\(state, path, namespace\(generation\)\)/);
  for (const path of ["lib/delegation-session.ts", "app/delegated/start/route.ts", "app/delegated/handoff/[generation]/callback/route.ts", "app/delegated/actions.ts"]) {
    assert.doesNotMatch(source(path), /clearCustomerToken|setCustomerToken|clearPunchOutBrowserToken|setCustomerImpersonation/);
  }
});
test("callback verifies state, company, original actor, target and expiry before installing the session", () => {
  const callback = source("app/delegated/handoff/[generation]/callback/route.ts");
  assert.match(callback, /consumeDelegation\(request.nextUrl.searchParams.get\("state"\), generation\)/);
  assert.match(callback, /status.actor_user_id !== expected.actorId/);
  assert.match(callback, /status.target_user_id !== expected.userId/);
  assert.match(callback, /status.company_id !== expected.companyId/);
  assert.match(callback, /status.expires_at !== exchange.expires_at/);
  assert.match(callback, /status.browser_generation !== generation/);
  assert.ok(callback.indexOf("await getDelegationStatus") < callback.indexOf("await setDelegatedToken"));
  assert.match(callback, /try \{ await stopDelegation\(issued\); \}/);
  assert.match(callback, /shopPrefix\(scope\) \+ \(status.checkout_available === true \? "\/catalogue" : ""\)/);
});
test("qualification uses only the restricted GraphQL exchange/status/stop APIs", () => {
  const lib = source("lib/magento/delegation.ts");
  assert.match(lib, /cssExchangeCompanyImpersonation/);
  assert.match(lib, /css_company_impersonation_status/);
  assert.match(lib, /typeof status.checkout_available !== "boolean"/);
  assert.match(lib, /cssStopCompanyImpersonation !== true/);
  assert.doesNotMatch(lib, /cssExchangeCustomerAppSwitch|generateCustomerTokenAsAdmin|revokeCustomerToken|customerCart|placeOrder/);
});
test("exit must be confirmed by Magento or disclosed as local-only", () => {
  const actions = source("app/delegated/actions.ts");
  assert.match(actions, /await stopDelegation\(token\)/);
  assert.match(actions, /redirect\(await getStorePath\("\/delegated\?error=exit"\)\)/);
  assert.match(actions, /export async function leaveLocalDelegation/);
  assert.match(actions, /server%20exit%20was%20not%20confirmed/);
  const page = source("app/delegated/page.tsx");
  assert.match(page, /Shopping is not available for this session/);
  assert.match(page, /if \(shopping && scope && !params.error\) redirect\(shopPrefix\(scope\) \+ "\/catalogue"\)/);
  assert.match(page, /form action=\{exitDelegation\}/);
  assert.doesNotMatch(page, /Company impersonation check|Verified company session/);
  const layout = source("app/delegated/shop/[scope]/layout.tsx");
  assert.match(layout, /<form action=\{exitDelegation\}><StoreActionScope scope=\{scope\}\/>/);
  assert.match(layout, />End session<\/button>/);
  const header = source("components/site-header.tsx");
  assert.doesNotMatch(header, /href="\/delegated"[^>]*>Session/);
});
