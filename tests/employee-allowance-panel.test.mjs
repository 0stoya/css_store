import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { ArrowRight, CircleCheck, Clock3, ShoppingBasket } from "lucide-react";
import load from "./helpers/load-typescript.mjs";

const { EmployeeAllowancePanel } = load(process.cwd(), "components/employee-allowance-panel.tsx", {
  "react/jsx-runtime": jsx,
  "lucide-react": { ArrowRight, CircleCheck, Clock3, ShoppingBasket },
  "@/components/store-link": { __esModule: true, default: "a" },
});
const render = (remaining, additional, minimum = 1, shared = true) =>
  renderToStaticMarkup(createElement(EmployeeAllowancePanel, {
    name: "Test & Co", remaining, additional, minimum, shared,
  }));

test("The quantity available to add already accounts for all basket options", () => {
  const first = render(1,1);
  assert.match(first,/Test &amp; Co/);
  assert.match(first,/1 available to add/);
  assert.match(first,/Shared across all options/);
  assert.doesNotMatch(first,/href=/);
  const partial = render(10,8);
  assert.match(partial,/8 available to add/);
  assert.match(partial,/2 already in your basket/);
  assert.match(partial,/href="\/basket"/);
});

test("A filled basket is distinct from no allowance and below-minimum quantities", () => {
  const full = render(1,0);
  assert.match(full,/Full allowance in basket/);
  assert.match(full,/View basket/);
  assert.doesNotMatch(full,/role="alert"|0 more|class="error/);
  assert.match(render(0,0),/No allowance available/);
  assert.doesNotMatch(render(0,0),/Full allowance|View basket/);
  assert.match(render(3,1,2),/Below the minimum/);
  assert.doesNotMatch(render(1,1,1,false),/Shared across/);
});

test("Panel follows the price branch, SKU labels preserve the submitted child identity", () => {
  const page = readFileSync("app/product/[sku]/page.tsx","utf8");
  const panel = page.indexOf("<EmployeeAllowancePanel");
  assert.ok(panel > page.indexOf('className="pdp-price-card"') && panel < page.indexOf('className="pdp-status-grid"'));
  assert.match(page,/name=\{`child_\$\{originalIndex\}_sku`\} value=\{child.sku\}/);
  assert.match(page,/<strong>\{child.name\}<\/strong>[\s\S]*?SKU <bdi>\{child.sku\}/);
  assert.match(readFileSync("components/configurable-product-controls.tsx","utf8"),/SKU <bdi>\{selectedVariant.product.sku\}/);
  assert.match(readFileSync("components/starter-kit-builder.tsx","utf8"),/variant\?\.product.sku \?\? item.sku/);
});
