import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import load from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("native recovery requests no customer, Staff or integration token", async () => {
  const calls = [];
  const auth = load(root, "lib/magento/auth.ts", {
    "@/lib/magento/client": { magentoGraphQL: async (...args) => {
      calls.push(args); return { requestPasswordResetEmail: true };
    } },
  });
  assert.equal(await auth.requestCustomerPasswordReset("user@example.invalid"), true);
  assert.match(calls[0][0], /requestPasswordResetEmail\(email: \$email\)/);
  assert.equal(calls[0][1].email, "user@example.invalid");
  assert.equal(calls[0].length, 2);
});

function fixture(outcome) {
  const emails = [];
  const recovery = load(root, "lib/password-recovery.ts", {
    "node:crypto": { createHmac, randomBytes },
    "@/lib/magento/auth": { requestCustomerPasswordReset: async email => {
      emails.push(email);
      if (outcome === "error") throw new Error("private backend detail");
      return outcome === "true";
    } },
  });
  const actions = load(root, "app/forgot-password/actions.ts", { "@/lib/password-recovery": recovery });
  const submit = async email => {
    const form = new FormData(); form.set("email", email);
    return actions.requestRecoveryAction({ submitted: false, message: null }, form);
  };
  return { submit, emails };
}

test("valid input has the same response on success, absence and upstream failure", async () => {
  const results = [];
  for (const outcome of ["true", "false", "error"]) {
    const { submit, emails } = fixture(outcome);
    results.push(JSON.stringify(await submit(" USER@example.invalid ")));
    assert.deepEqual(emails, ["user@example.invalid"]);
  }
  assert.equal(new Set(results).size, 1);
  assert.doesNotMatch(results[0], /private backend detail/);
});

test("malformed email does not call Magento and duplicate requests are suppressed", async () => {
  const { submit, emails } = fixture("true");
  assert.equal((await submit("bad")).submitted, false);
  await submit("USER@example.invalid"); await submit("user@example.invalid");
  assert.deepEqual(emails, ["user@example.invalid"]);
});

test("additional local global admission is bounded", async () => {
  const { submit, emails } = fixture("true");
  for (let i = 0; i < 30; i++) await submit("user" + i + "@example.invalid");
  assert.equal(emails.length, 20);
});

test("existing invitation URL remains supported and new recovery tokens can use fragments", () => {
  assert.match(source("app/login/page.tsx"), /href="\/forgot-password"/);
  assert.match(source("app/reset-password/page.tsx"), /queryToken=\{token\}/);
  const reset = source("app/reset-password/reset-password-form.tsx");
  assert.match(reset, /window.location.hash/);
  assert.match(reset, /queryToken \|\| fromFragment/);
  assert.match(reset, /href="\/forgot-password"/);
  assert.match(source("proxy.ts"), /path === "\/reset-password" \|\| path === "\/forgot-password"/);
  assert.match(source("proxy.ts"), /Referrer-Policy", "no-referrer"/);
});
