import { CircleCheck, ShoppingBasket, ShieldAlert } from "lucide-react";
import { AllowanceInfo } from "@/components/allowance-info";
import type { CartItemSnapshot } from "@/lib/magento/cart";
import type { PurchaseAllowanceDecision } from "@/lib/purchase-allowance";

const qty = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 });

type Props = {
  item: Pick<CartItemSnapshot, "uid" | "quantity" | "css_kit"> & {
    product: Pick<CartItemSnapshot["product"], "name" | "allowance_product_id">;
  };
  scope: string | null;
  employee: boolean;
  employeeName?: string;
  line?: { uid: string; maximum: number; quantity: number };
  buyerLimits: ReadonlyMap<number, PurchaseAllowanceDecision>;
};

export function BasketAllowance({ item, scope, employee, employeeName, line, buyerLimits }: Props) {
  const group = item.css_kit?.parent_kit_product_id || item.product.allowance_product_id;
  const buyer = !employee && group ? buyerLimits.get(group) : undefined;
  // Employee maximum already excludes sibling lines. Buyer requested_quantity includes them.
  let balance: number;
  if (employee) {
    if (!employeeName || !line || line.uid !== item.uid || line.quantity !== item.quantity) return null;
    balance = line.maximum - line.quantity;
  } else {
    if (!buyer) return null;
    balance = buyer.remaining_quantity - buyer.requested_quantity;
  }
  const left = Math.round(balance * 10000) / 10000;
  const state = left > 0 ? "available" : left === 0 ? "full" : "over";
  const Icon = left > 0 ? CircleCheck : left === 0 ? ShoppingBasket : ShieldAlert;
  const label = left > 0 ? qty.format(left) + " available to add"
    : left === 0 ? "Full allowance in basket"
    : !employee ? "Basket exceeds your allowance"
    : line?.maximum === 0 ? "Remove this item or reduce other items sharing this allowance"
    : "Reduce quantity by " + qty.format(-left);

  return <div className={`basket-allowance catalogue-allowance is-${state}`}>
    <Icon size={16} aria-hidden="true"/>
    <span>{employee && <><bdi>{employeeName}</bdi> · </>}{label}</span>
    <AllowanceInfo target={buyer ? { group: buyer.logical_product_id } : { uid: item.uid }}
      employee={employee} product={item.product.name} scope={scope}/>
  </div>;
}
