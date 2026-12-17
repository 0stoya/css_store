import { Suspense } from "react";
import type { ApprovalLimits } from "@/lib/magento/credit-order-limits";
import styles from "./credit-orders.module.css";

type Props = { limits: Promise<ApprovalLimits>; orderId: number; detail?: boolean };
const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

async function LimitMessage({ limits, orderId, detail }: Props) {
  const limit = (await limits).get(orderId);
  if (!limit) return null;
  const excess = gbp.format(limit.excess);
  const threshold = gbp.format(limit.threshold);
  return detail
    ? <aside className={styles.limitPanel}>
        <strong>Above current approval limit</strong>
        <span>This order is <b>{excess}</b> above the buyer’s current approval limit of <b>{threshold}</b>.</span>
      </aside>
    : <span className={styles.limitBadge}>{excess} above current {threshold} approval limit</span>;
}

export function ApprovalLimit(props: Props) {
  return <Suspense fallback={null}><LimitMessage {...props}/></Suspense>;
}
