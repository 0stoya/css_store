import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import loadTypeScript from "./helpers/load-typescript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
class MagentoGraphQLError extends Error {
  constructor(message, category) {
    super(message);
    this.category = category;
  }
}

function fixture(answer) {
  const calls = [];
  const api = loadTypeScript(root, "lib/magento/credit-orders.ts", {
    "@/lib/magento/client": {
      MagentoGraphQLError,
      magentoGraphQL: async (query, variables, token) => {
        calls.push({ query, variables, token });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  });
  return { api, calls };
}

test("a successful empty approval queue is authoritative without separate probes", async () => {
  const data = { css_credit_orders: { items: [], total_count: 0 } };
  const { api, calls } = fixture(data);
  assert.equal(await api.getCreditOrdersIfAllowed("customer-token", "APPROVAL", 2, 10), data);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, "customer-token");
  assert.equal(calls[0].variables.scope, "APPROVAL");
  assert.equal(calls[0].variables.currentPage, 2);
  assert.equal(calls[0].variables.pageSize, 10);
  assert.match(calls[0].query, /creator_name/);
  assert.doesNotMatch(calls[0].query, /css_company_admin|unit_price|row_total/);
});

test("only a GraphQL authorization failure requests the existing fallback checks", async () => {
  const denied = fixture(new MagentoGraphQLError("denied", "graphql-authorization"));
  assert.equal(await denied.api.getCreditOrdersIfAllowed("token", "APPROVAL", 1), null);
  for (const error of [new Error("NEXT_REDIRECT"), new MagentoGraphQLError("network", "network")]) {
    const { api } = fixture(error);
    await assert.rejects(api.getCreditOrdersIfAllowed("token", "APPROVAL", 1), (err) => err === error);
  }
});

test("approval success skips all four scope probes and uses its own company context", () => {
  const list = source("app/account/credit-orders/page.tsx");
  assert.match(list, /requested === "APPROVAL"\s*\? await getCreditOrdersIfAllowed\(token, "APPROVAL", page, PAGE_SIZE\)/);
  assert.match(list, /if \(approvalData\) \{\s*allowedScopes.add\("APPROVAL"\);\s*\} else \{/);
  for (const scope of ["MY", "COMPANY", "APPROVAL", "PO"]) {
    assert.equal(list.split('canUseCreditOrderScope(token, "' + scope + '")').length - 1, 1);
  }
  assert.match(list, /approvalData \?\? await getCreditOrders\(token, activeScope, page, PAGE_SIZE\)/);
  assert.match(list, /selectedCompany = data.css_company_context.companies.find/);
  assert.doesNotMatch(list, /getCustomerContext/);
  assert.match(list, /getCreditOrderCreatorLabels\(token, data, result.items\)/);
});

test("detail only probes the explicitly requested back-link scope", () => {
  const detail = source("app/account/credit-orders/[number]/page.tsx");
  assert.match(detail, /messages.from === "approvals" \? canUseCreditOrderScope\(token, "APPROVAL"\) : Promise.resolve\(false\)/);
  assert.match(detail, /messages.from === "po" \? canUseCreditOrderScope\(token, "PO"\) : Promise.resolve\(false\)/);
  assert.match(detail, /fromApprovals = messages.from === "approvals" && canApprove/);
  assert.match(detail, /fromPoQueue = messages.from === "po" && canEnterPo/);
  assert.match(detail, /getCreditOrderCreatorLabels\(token, data, \[order\]\)/);
});
