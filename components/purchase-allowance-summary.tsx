import { ApprovalReasons } from "./approval-reasons";
import { CircleAlert, ShieldCheck } from "lucide-react";
import type { purchaseAllowanceView } from "@/lib/purchase-allowance";
import styles from "./purchase-allowance-summary.module.css";

export function ApprovalSummary({ view }: { view: ReturnType<typeof purchaseAllowanceView> }) {
  if (!view) return null;
  if (view.unavailable) return <section className={`card ${styles.panel}`} aria-label="Purchase approval">
    <div className={`${styles.notice} ${styles.unavailable}`}>
      <CircleAlert size={18} aria-hidden="true"/>
      <div>
        <strong>Approval status unavailable</strong>
        <span>Checkout will check the basket again before submission.</span>
      </div>
    </div>
  </section>;

  if (!view.requiresApproval) return null;
  if (view.reasons?.length) return <ApprovalReasons preview={view.reasons}/>;
  return <section className={`card ${styles.panel}`} aria-label="Company approval">
    <div className={styles.notice}>
      <ShieldCheck size={18} aria-hidden="true"/>
      <div>
        <strong>Company approval required</strong>
        <span>This basket will go through your company approval workflow before the order is placed.</span>
      </div>
    </div>
  </section>;
}
