import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import load from "./helpers/load-typescript.mjs";

function fixture() {
  const events = [];
  const api = load(process.cwd(), "app/basket/actions.ts", {
    "next/cache": { refresh: () => events.push("refresh") },
    "next/navigation": { unstable_rethrow: () => {} },
    "@/lib/session": { requireCustomerToken: async data => {
      assert.equal(data.get("css_delegation_scope"), "scope");
      return "customer";
    } },
    "@/lib/employee-catalogue": {},
    "@/lib/magento/employee": { getEmployeeOrdering: async () => ({}) },
    "@/lib/magento/employee-basket-limit": {
      limitsEnabled: () => true,
      checkReplacement: async (token, _, cart, uid, quantity) => {
        events.push([token, cart, uid, quantity]);
        if (quantity > 1) throw Error("One remaining");
      },
    },
    "@/lib/magento/cart": {
      getCustomerCartSummary: async () => ({ id: "cart", itemsV2: { items: [{ uid: "line" }] } }),
      updateCartItem: async (...args) => events.push(["write", ...args]),
    },
  });
  return { events, save(quantity, uid = "line") {
    const form = new FormData();
    form.set("css_delegation_scope", "scope");
    form.set("item_uid", uid);
    form.set("quantity", quantity);
    return api.autosaveQuantity(form);
  }};
}

test("Auto-save authenticates the original form, checks the limit, writes once and refreshes", async () => {
  const {save, events} = fixture();
  assert.equal(await save("1"), null);
  assert.deepEqual(events, [["customer","cart","line",1], ["write","customer","cart","line",1], "refresh"]);
});

test("Invalid, missing and over-limit rows never trigger a write", async () => {
  const {save, events} = fixture();
  for (const qty of ["", "NaN", "-1", "0"]) assert.match(await save(qty), /greater than zero/);
  assert.match(await save("1", "other"), /no longer available/);
  assert.equal(await save("2"), "One remaining");
  assert.deepEqual(events.filter(Array.isArray), [["customer","cart","line",2]]);
});

test("Button bursts coalesce, typing waits longer, invalid and reverted edits cancel", () => {
  const timers = new Map();
  let seq = 0, submitted = 0, valid = true;
  const form = { requestSubmit: () => submitted++, reportValidity: () => valid };
  const jsx = (type, props) => ({type, props});
  const stepper = () => {};
  const imports = {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: {
      createContext: () => ({}), useContext: () => ({active:null,select:()=>{}}),
      useRef: v => ({current: v === null ? form : v}), useState: v => [v,()=>{}],
      useTransition: () => [false], useEffect: () => {},
    },
    "@/components/quantity-stepper": { QuantityStepper: stepper },
    "@/components/store-action-scope": {}, "./actions": {},
  };
  const exports = {};
  const source = fs.readFileSync("app/basket/quantity.tsx","utf8");
  const js = ts.transpileModule(source,{compilerOptions:{
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  }}).outputText;
  vm.runInNewContext(js, {exports,require:key=>imports[key],window:{
    setTimeout(fn,ms){ timers.set(++seq,{fn,ms}); return seq; },
    clearTimeout(id){ timers.delete(id); },
  }});
  const component = exports.BasketQuantity({uid:"a",quantity:2});
  const change = component.props.children.find(child=>child.type===stepper).props.onValueChange;
  for (const n of ["3","4","5"]) change(n,"button");
  assert.equal(timers.size,1);
  assert.equal(timers.get(seq).ms,350);
  timers.get(seq).fn();
  change("1","input"); change("10","input");
  assert.equal(timers.size,1);
  assert.equal(timers.get(seq).ms,700);
  valid=false;
  timers.get(seq).fn();
  change("2","input");
  assert.equal(timers.size,0);
  assert.equal(submitted,1);
});
