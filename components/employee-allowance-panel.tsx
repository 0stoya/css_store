import { ArrowRight, CircleCheck, Clock3, ShoppingBasket } from "lucide-react";
import Link from "@/components/store-link";

type Props = {
  name: string;
  remaining: number;
  additional: number;
  minimum: number;
  shared: boolean;
};

const format = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 });

export function EmployeeAllowancePanel({ name, remaining, additional, minimum, shared }: Props) {
  // Additional is clamped to zero. It cannot tell us an exact over-limit basket count.
  const inBasket = remaining > additional;
  const state = remaining === 0 ? "empty" : additional === 0 ? "full"
    : additional < minimum ? "minimum" : "available";
  const Icon = state === "full" ? ShoppingBasket : state === "available" ? CircleCheck : Clock3;
  const title = {
    available: `${format.format(additional)} available to add`,
    full: "Full allowance in basket",
    empty: "No allowance available",
    minimum: "Below the minimum quantity",
  }[state];
  const detail = {
    available: inBasket ? `${format.format(remaining - additional)} already in your basket.` : "",
    full: "To change your selection, edit your basket.",
    empty: "This employee has no remaining allowance for this product.",
    minimum: `${format.format(additional)} available. The minimum is ${format.format(minimum)}.`,
  }[state];

  return <section className={`employee-allowance is-${state}`} aria-label="Employee allowance">
    <span className="employee-allowance-icon"><Icon size={20} aria-hidden="true"/></span>
    <div className="employee-allowance-copy" role="status">
      <span>Employee allowance · <bdi>{name}</bdi></span>
      <strong>{title}</strong>
      {detail || shared ? <small>{[detail, shared ? "Shared across all options." : ""].filter(Boolean).join(" ")}</small> : null}
    </div>
    {inBasket ? <Link href="/basket">View basket <ArrowRight size={16} aria-hidden="true"/></Link> : null}
  </section>;
}
