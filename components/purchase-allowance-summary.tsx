import { AllowanceInfo } from "@/components/allowance-info";
import { CircleAlert, ShieldCheck } from "lucide-react";
import { purchaseAllowanceView, type PurchaseAllowanceEligibility } from "@/lib/purchase-allowance";
import styles from "./purchase-allowance-summary.module.css";

type Props = {
  details?: { scope: string | null };
  eligibility: PurchaseAllowanceEligibility | null | undefined;
  items: Array<{
    product: { allowance_product_id?: number | null; name: string };
    css_kit: { parent_kit_product_id: number } | null;
  }>;
};

const quantity = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 });

export function PurchaseAllowanceSummary({ eligibility, items, details }: Props) {
  const view = purchaseAllowanceView(eligibility, items);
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

  return <section className={`card ${styles.panel}`} aria-label="Buyer allowances and company approval">
    {view.requiresApproval ? <div className={styles.notice}>
      <ShieldCheck size={18} aria-hidden="true"/>
      <div>
        <strong>Company approval required</strong>
        <span>This basket will go through your company approval workflow before the order is placed.</span>
      </div>
    </div> : null}
    {view.rows.length ? <details open={view.requiresApproval}>
      <summary>Buyer allowance records</summary>
      <p className={styles.explanation}>These quantities belong to the company user ordering, not the selected Employee. Remaining quantities are before this basket. They are allowance records, not purchasing permission: other company approval rules may apply.</p>
      <ul className={styles.records}>
        {view.rows.map((row) => <li key={row.logical_product_id}>
          <h3>{row.label}{details && <AllowanceInfo target={{ group: row.logical_product_id }}
            employee={false} product={row.label} scope={details.scope}/>}</h3>
          <dl>
            <div><dt>Allowance</dt><dd>{quantity.format(row.allowed_quantity)}</dd></div>
            <div><dt>Previously purchased</dt><dd>{quantity.format(row.purchased_quantity)}</dd></div>
            <div><dt>Remaining before basket</dt><dd>{quantity.format(row.remaining_quantity)}</dd></div>
            <div><dt>In this basket</dt><dd>{quantity.format(row.requested_quantity)}</dd></div>
          </dl>
          {row.showRecordedExcess ? <p className={styles.explanation}>This selection exceeds the recorded allowance. The overall company approval decision is shown above.</p> : null}
        </li>)}
      </ul>
      <p className={styles.explanation}>Rows sharing a product allowance are counted together by Magento, including quantities assigned to different Employees. Checkout rechecks the basket before submission.</p>
    </details> : null}
  </section>;
}
