import Link from "next/link";
import { ArrowRight, FileText, PackageCheck } from "lucide-react";
import { CataloguePagination } from "@/components/catalogue-pagination";
import { getCustomerContext } from "@/lib/magento/context";
import { getReadyToPlace } from "@/lib/magento/ready-to-place";
import { requireAccountToken } from "@/lib/account-session";
import { formatCreditOrderDateTime } from "../presentation";
import styles from "../credit-orders.module.css";

export const metadata = { title: "Ready to place" };
const pageSize = 10;
const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

export default async function ReadyPage({ searchParams }: { searchParams: Promise<{page?: string}> }) {
  const token = await requireAccountToken();
  const { css_company_context: context } = await getCustomerContext(token);
  const selected = context.companies.find(c => c.selected && c.active && c.company_id === context.selected_company_id);
  const orders = selected ? await getReadyToPlace(token, selected.company_id, selected.company_user_id) : null;
  const totalPages = Math.ceil((orders?.length ?? 0) / pageSize);
  const requested = Number((await searchParams).page);
  const page = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, totalPages || 1) : 1;

  return <section className="account-workspace-content stack">
    <header className="account-workspace-heading">
      <h1>Ready to place</h1>
      <p className="muted">Review each approved purchase before creating its sales order.</p>
    </header>
    <nav className={styles.scopeBar} aria-label="Credit-order views">
      <Link className={styles.scopeLink} href="/account/credit-orders">Credit orders</Link>
      <Link className={styles.scopeLink} href="/account/orders">Order history</Link>
    </nav>
    {orders === null ? <section className="card empty">
      <h2>Placement unavailable</h2>
      <p>Sign in as an authorised customer and select the ordering company.</p>
    </section> : <>
      <div className={styles.listToolbar}>
        <div className={styles.listToolbarCopy}>
          <span className={styles.listToolbarIcon}><PackageCheck size={18} aria-hidden="true"/></span>
          <div><strong>{orders.length} {orders.length === 1 ? "order" : "orders"} ready to place</strong>
            <span>{selected?.name || "Current company"}</span></div>
        </div>
      </div>
      {!orders.length ? <section className="card empty">
        <h2>No orders ready to place</h2>
        <p className="muted">There are no approved purchases you can place for this company right now.</p>
      </section> : <div className={styles.list}>
        {orders.slice((page - 1) * pageSize, page * pageSize).map(order =>
          <article className={`card ${styles.orderCard}`} key={order.credit_order_id}>
            <div className={styles.orderIcon}><FileText size={19} aria-hidden="true"/></div>
            <div className={styles.orderContent}>
              <div className={styles.orderTitleRow}>
                <h2>Credit order {order.number}</h2>
                <span className={styles.amount}>{money.format(order.grand_total)}</span>
              </div>
              <div className={styles.orderMeta}>
                <span className={styles.softBadge}>Approved</span>
                <span>Submitted {formatCreditOrderDateTime(order.created_at)}</span>
              </div>
            </div>
            <Link className={styles.detailsLink} prefetch={false}
              href={`/account/credit-orders/${encodeURIComponent(order.number)}?from=ready`}
              aria-label={`Review and place credit order ${order.number}`}>
              Review and place <ArrowRight size={17} aria-hidden="true"/>
            </Link>
          </article>)}
      </div>}
      <CataloguePagination currentPage={page} totalPages={totalPages}
        href={target => `/account/credit-orders/ready?page=${target}`} label="Ready to place pages"/>
    </>}
  </section>;
}
