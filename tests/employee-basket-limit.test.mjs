import test from "node:test";
import assert from "node:assert/strict";
import load from "./helpers/load-typescript.mjs";

const single = { usesEmployee: true, multiEmployeeBasket: false };
const sku = "MLV/SH115/CH/1X";
const line = { uid: "OTE=", sku, quantity: 2, remaining: 1, maximum: 1 };
const limit = { employee_name: "Test Different", additional: 0, remaining: 1, lines: [line] };
function fixture(answer = limit, selected = true) {
  const calls = [];
  const api = load(process.cwd(), "lib/magento/employee-basket-limit.ts", {
    "next/navigation": { unstable_rethrow: () => {} },
    "@/lib/employee-catalogue": {
      getEmployeeCatalogueMode: async () => selected ? single : null,
      requireSelectedEmployee: async () => ({ employeeId: 11 }),
    },
    "@/lib/magento/client": {
      magentoGraphQL: async (_, variables, token) => {
        assert.equal(token, "signed");
        calls.push(variables);
        return { customerCart: { id: "current", css_employee_basket_limit: answer } };
      },
    },
  });
  return { api, calls };
}
process.env.CSS_STORE_EMPLOYEE_ALLOWANCE_ENABLED = "1";
const args = ["signed", single, "current"];

test("Main cap blocks 2 with only 1 left, including a repeated addition", async () => {
  const { api, calls } = fixture({ ...limit, additional: 1, lines: [] });
  await api.checkAddition(...args, sku, 1);
  await assert.rejects(api.checkAddition(...args, sku, 2), /Test Different can add 1 more/);
  assert.equal(calls[0].employeeId, 11);
  await assert.rejects(fixture().api.checkAddition(...args, sku, 1), /add 0 more/);
});

test("Replacement excludes the original quantity and permits incremental reductions", async () => {
  const { api } = fixture();
  await api.checkReplacement(...args, line.uid, 1);
  await assert.rejects(api.checkReplacement(...args, line.uid, 3), /Reduce this line to 1/);
  await assert.rejects(api.checkReplacement(...args, "missing", 1), /changed/);
  await fixture({ ...limit, lines: [{...line, maximum: 0}] }).api.checkReplacement(...args, line.uid, 1);
});

test("The tighter rolling allowance respects existing quantities and product maxima", async () => {
  const { api } = fixture({ ...limit, remaining: 10, additional: 8 });
  const product = "AMS/0353/NV/10/XTW044";
  await api.checkAddition(...args, product, 8);
  await assert.rejects(api.checkAddition(...args, product, 9), /add 8 more/);
  assert.equal(api.capped(5, 8), 5);
  assert.equal(api.capped(null, 8), 8);
  assert.equal(api.capped(5, 0), 0);
});

test("Reassignment checks the proposed employee and signed catalogue selection stays binding", async () => {
  const { api, calls } = fixture(limit, false);
  await assert.rejects(api.checkBasket(...args, 12), /Reduce/);
  assert.equal(calls[0].reassign, true);
  assert.equal(calls[0].employeeId, 12);
  await assert.rejects(fixture().api.checkBasket(...args, 12), /catalogue/);
  await assert.rejects(api.checkCatalogueChoice("signed", 12), /Reduce/);
  assert.equal(calls[1].reassign, false);
});

test("A changed cart or malformed limit blocks the write, explicit null preserves unrestricted ordering", async () => {
  await assert.rejects(fixture().api.checkBasket("signed", single, "old"), /changed/);
  await assert.rejects(fixture({}).api.checkAddition(...args, sku, 1), /check the employee allowance/);
  await fixture(null).api.checkBasket(...args);
});

test("Multi, ordinary and disabled journeys send no new queries", async () => {
  const { api, calls } = fixture();
  await api.checkBasket("signed", {...single, multiEmployeeBasket:true}, "current");
  await api.checkBasket("signed", {...single, usesEmployee:false}, "current");
  process.env.CSS_STORE_EMPLOYEE_ALLOWANCE_ENABLED = "0";
  try { await api.checkBasket(...args); } finally { process.env.CSS_STORE_EMPLOYEE_ALLOWANCE_ENABLED = "1"; }
  assert.equal(calls.length, 0);
});
