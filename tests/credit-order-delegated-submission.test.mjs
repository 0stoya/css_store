import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const { creditOrderDelegatedSubmission } = loadTypeScript(root, "app/account/credit-orders/presentation.ts", {});
const marker = {
  version: 1, credit_order_id: 73, company_id: 20, quote_id: 82, store_id: 2,
  actor_user_id: 30, actor_customer_id: 11, buyer_user_id: 40, buyer_customer_id: 22, actor_name: "Original Manager",
};
const log = (patch = {}, metadata = marker) => ({
  log_id: 1, activity_type: "submit", actor_company_user_id: 40,
  message: JSON.stringify({ action: "submit", params: { css_delegated_submission: metadata } }), ...patch,
});
const order = (logs = [log()]) => ({ credit_order_id: 73, company_id: 20, creator_company_user_id: 40, logs });

test("historical native submit activity identifies the original manager, not the buyer or later approver", () => {
  const result = creditOrderDelegatedSubmission(order([log(), { log_id: 2, activity_type: "approve", actor_company_user_id: 55, message: "{}" }]));
  assert.ok(result);
  assert.deepEqual({ ...result }, { logId: 1, actorName: "Original Manager" });
});
test("ordinary, ambiguous, malformed or mismatched histories do not invent a delegated actor", () => {
  for (const candidate of [
    order([]), order([log({message: "{}"})]), order([log(), log({log_id: 2})]),
    order([log({ actor_company_user_id: 30 })]), order([log({}, { ...marker, company_id: 99 })]),
    order([log({}, { ...marker, credit_order_id: 74 })]), order([log({}, { ...marker, buyer_user_id: 30 })]),
    order([log({}, { ...marker, actor_user_id: 40 })]), order([log({}, { ...marker, actor_name: "" })]),
  ]) assert.equal(creditOrderDelegatedSubmission(candidate), null);
});
test("detail distinguishes buyer, historical submitter and later approver without any new GraphQL fields", () => {
  const detail = readFileSync(new URL("../app/account/credit-orders/[number]/page.tsx", import.meta.url), "utf8");
  assert.match(detail, /creditOrderDelegatedSubmission\(order\)/);
  assert.match(detail, /delegatedSubmission \? "Buyer" : "Created by"/);
  assert.match(detail, /<dt>Submitted by<\/dt><dd>\{delegatedSubmission.actorName\}/);
  assert.match(detail, /delegatedSubmission\?\.logId === log.log_id/);
  assert.match(detail, /creditOrderActorLabel\(log.actor_company_user_id, currentUser\)/);
});
