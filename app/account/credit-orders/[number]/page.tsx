import { ApprovalReasons, submittedReasons } from "@/components/approval-reasons";
import { ApprovalLimit } from "../approval-limit";
import { getCurrentApprovalLimits } from "@/lib/magento/credit-order-limits";
import Link from "next/link";
import {
  ArrowLeft,
  BadgeCheck,
  CalendarClock,
  FileCheck2,
  CircleCheckBig,
  CreditCard,
  History,
  MessageSquareText,
  ReceiptText,
  Truck,
  UserRound,
} from "lucide-react";
import { canUseCreditOrderScope, getCreditOrderForDisplay } from "@/lib/magento/credit-orders";
import { getCreditOrderCreatorLabels } from "@/lib/magento/credit-order-creators";
import { requireAccountToken } from "@/lib/account-session";
import { getCreditOrderPoReference } from "@/lib/magento/po-reference-policy";
import {
  creditOrderActivityPresentation,
  creditOrderDelegatedSubmission,
  creditOrderActorLabel,
  creditOrderMethodLabel,
  isOutdatedCreditConversionError,
  formatCreditOrderDateTime,
  readableCreditOrderStatus,
} from "../presentation";
import {
  addCreditOrderCommentAction,
  creditOrderLifecycleAction,
  setCreditOrderPurchaseOrderNumberAction,
} from "../actions";
import { CreditOrderCreatorName } from "../creator-name";
import { CreditOrderItems, creditOrderReviewMoney } from "../credit-order-items";
import styles from "../credit-orders.module.css";

export const metadata = { title: "Credit order" };

function money(value: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(value);
}

export default async function CreditOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ number: string }>;
  searchParams: Promise<{ error?: string; notice?: string; from?: string }>;
}) {
  const token = await requireAccountToken();
  const [{ number }, messages] = await Promise.all([params, searchParams]);
  const [data, canApprove, canEnterPo] = await Promise.all([
    getCreditOrderForDisplay(token, number),
    messages.from === "approvals" ? canUseCreditOrderScope(token, "APPROVAL") : Promise.resolve(false),
    messages.from === "po" ? canUseCreditOrderScope(token, "PO") : Promise.resolve(false),
  ]);
  const order = data.css_credit_order;
  const poInfo = await getCreditOrderPoReference(token, order.number, order.company_id, order.credit_order_id)
    .then((reference) => ({ reference, error: false }))
    .catch(() => ({ reference: null, error: true }));
  const evidence = submittedReasons(order.logs, order.credit_order_id, order.company_id, order.creator_company_user_id);
  const delegatedSubmission = creditOrderDelegatedSubmission(order);
  const orderTotal = order.review?.totals
    ? creditOrderReviewMoney(order.grand_total, order.review.totals.currency_code)
    : money(order.grand_total);
  const limits = getCurrentApprovalLimits(token, data.css_company_context, [order]);
  const creatorLabels = getCreditOrderCreatorLabels(token, data, [order]);
  // URL error banners are historical responses, not authoritative order state.
  // A later queue conversion may have created a real sales order.
  const staleConversionError = isOutdatedCreditConversionError(
    order.status,
    order.order_id,
    messages.error,
  );
  const currentUser = data.css_company_context.selected_company_user_id;
  const company = data.css_company_context.companies.find(entry => entry.company_id === order.company_id);
  const canPlace = !order.order_id && !order.order_number && order.actions.can_place_order && !order.actions.requires_payment_details;
  const missingPoCandidate = order.actions.can_enter_po_number;
  // The clerk's only task is to record the official PO reference, not make
  // another purchasing decision. Keep the normal decision UI for approvers.
  const poClerkView = missingPoCandidate
    && !order.actions.can_approve
    && !order.actions.can_reject
    && !order.actions.can_cancel
    && !canPlace;
  const hasActions = order.actions.can_approve
    || order.actions.can_reject
    || order.actions.can_cancel
    || missingPoCandidate
    || canPlace;
  const fromApprovals = messages.from === "approvals" && canApprove;
  const fromPoQueue = messages.from === "po" && canEnterPo;
  const fromReady = messages.from === "ready";
  const backHref = fromReady ? "/account/credit-orders/ready" : fromApprovals ? "/account/credit-orders?scope=APPROVAL"
    : fromPoQueue ? "/account/credit-orders?scope=PO" : "/account/credit-orders";
  const backLabel = fromReady ? "Back to placement queue" : fromApprovals ? "Back to approvals" : fromPoQueue ? "Back to PO queue" : "Back to credit orders";
  const approvalContext = fromReady ? <input type="hidden" name="from" value="ready"/> : fromApprovals ? <input type="hidden" name="from" value="approvals"/>
    : fromPoQueue ? <input type="hidden" name="from" value="po"/> : null;

  const decisionContext = <>
    <input type="hidden" name="company" value={order.company_id}/>
    <input type="hidden" name="actor" value={currentUser ?? ""}/>
  </>;

  const comments = <section className={`card ${styles.timelineCard}`}>
    <header className={styles.sectionHeading}>
      <span className={styles.sectionIcon}><MessageSquareText size={19} aria-hidden="true"/></span>
      <div>
        <h2>Comments</h2>
        <p>{order.comments.length ? `${order.comments.length} ${order.comments.length === 1 ? "comment" : "comments"}` : "No comments yet"}</p>
      </div>
    </header>

    {order.comments.length ? <div className={styles.commentList}>
      {order.comments.map((comment) => <article className={styles.commentItem} key={comment.comment_id}>
        <div className={styles.commentMeta}>
          <span className={styles.commentAvatar}><UserRound size={15} aria-hidden="true"/></span>
          <div>
            <strong>{creditOrderActorLabel(comment.creator_company_user_id, currentUser)}</strong>
            <span>{formatCreditOrderDateTime(comment.created_at)}</span>
          </div>
        </div>
        <p>{comment.comment}</p>
      </article>)}
    </div> : null}

    {order.actions.can_add_comment ? <form action={addCreditOrderCommentAction} className={styles.commentForm}>
      <input type="hidden" name="number" value={order.number}/>
      {approvalContext}
      <label className="field">
        <span>Add a comment</span>
        <textarea name="comment" required placeholder="Add a note for this credit order"/>
      </label>
      <div className={styles.commentFormActions}><button className="button secondary" type="submit">Add comment</button></div>
    </form> : null}
  </section>;

  const activity = <section className={`card ${styles.timelineCard}`}>
    <header className={styles.sectionHeading}>
      <span className={styles.sectionIcon}><History size={19} aria-hidden="true"/></span>
      <div>
        <h2>Activity</h2>
        <p>{order.logs.length ? `${order.logs.length} ${order.logs.length === 1 ? "update" : "updates"}` : "No activity yet"}</p>
      </div>
    </header>

    {order.logs.length ? <div className={styles.activityTimeline}>
      {order.logs.map((log) => {
        if (log.activity_type === "approval_reason") {
          return <article className={styles.activityItem} key={log.log_id}>
            <span className={styles.activityMarker}><History size={15} aria-hidden="true"/></span>
            <div className={styles.activityCopy}>
              <div className={styles.timelineMeta}><strong>Approval requested</strong><span>{formatCreditOrderDateTime(log.created_at)}</span></div>
              {evidence ? <ApprovalReasons evidence={evidence} compact/> : <p>Recorded reason unavailable.</p>}
            </div>
          </article>;
        }
        const item = creditOrderActivityPresentation(log.activity_type, log.message);
        return <article className={styles.activityItem} key={log.log_id}>
          <span className={styles.activityMarker}><CircleCheckBig size={15} aria-hidden="true"/></span>
          <div className={styles.activityCopy}>
            <div className={styles.timelineMeta}>
              <strong>{item.title}</strong>
              <span>{formatCreditOrderDateTime(log.created_at)}</span>
            </div>
            {item.detail ? <p>{item.detail}</p> : null}
            <small>{delegatedSubmission?.logId === log.log_id
              ? `Submitted by ${delegatedSubmission.actorName} on behalf of the buyer`
              : log.activity_type?.toLowerCase() === "submit" && log.actor_company_user_id === order.creator_company_user_id
              ? <CreditOrderCreatorName labels={creatorLabels} orderId={order.credit_order_id}/> : creditOrderActorLabel(log.actor_company_user_id, currentUser)}</small>
          </div>
        </article>;
      })}
    </div> : null}
  </section>;

  const actions = hasActions ? <aside id="order-actions" className={`card ${styles.actionCard} ${poClerkView ? styles.poClerkActionCard : ""}`}>
    <header className={styles.sectionHeading}>
      <span className={styles.sectionIcon}>{poClerkView ? <FileCheck2 size={19} aria-hidden="true"/> : <BadgeCheck size={19} aria-hidden="true"/>}</span>
      <div>
        <h2>{poClerkView ? "Complete the customer PO" : "Available actions"}</h2>
      </div>
    </header>
    {poClerkView ? <div className={styles.poTaskOrderContext}>
      <div><span>Approved amount</span><strong>{orderTotal}</strong></div>
      <div><span>Credit order</span><strong>{order.number}</strong></div>
      <span className={styles.poApprovedLabel}><BadgeCheck size={15} aria-hidden="true"/> Purchase approved</span>
    </div> : null}
    <div className={styles.actionStack}>
      {order.actions.can_approve ? <form action={creditOrderLifecycleAction} className={styles.actionForm}>
        <input type="hidden" name="number" value={order.number}/>
        <input type="hidden" name="action" value="approve"/>
        {decisionContext}
        {approvalContext}
        <strong>Approve credit order</strong>
        <p className="muted small">If your company needs a PO number, it can be entered by an authorised user once the required approvals are complete.</p>
        {order.actions.can_add_comment ? <textarea name="comment" placeholder="Optional approval comment"/> : null}
        <button className="button" type="submit">Approve</button>
      </form> : null}

      {order.actions.can_reject ? <form action={creditOrderLifecycleAction} className={styles.actionForm}>
        <input type="hidden" name="number" value={order.number}/>
        <input type="hidden" name="action" value="reject"/>
        {approvalContext}
        <strong>Reject credit order</strong>
        {order.actions.can_add_comment ? <textarea name="comment" placeholder="Optional rejection comment"/> : null}
        <button className={`button ${styles.dangerButton}`} type="submit">Reject</button>
      </form> : null}

      {order.actions.can_cancel ? <form action={creditOrderLifecycleAction} className={styles.actionForm}>
        <input type="hidden" name="number" value={order.number}/>
        <input type="hidden" name="action" value="cancel"/>
        {approvalContext}
        <strong>Cancel credit order</strong>
        {order.actions.can_add_comment ? <textarea name="comment" placeholder="Optional cancellation comment"/> : null}
        <button className={`button ${styles.dangerButton}`} type="submit">Cancel</button>
      </form> : null}

      {missingPoCandidate ? <form action={setCreditOrderPurchaseOrderNumberAction} className={`${styles.actionForm} ${poClerkView ? styles.poEntryForm : ""}`}>
        <input type="hidden" name="number" value={order.number}/>
        {approvalContext}
        <strong>Enter official PO number</strong>
        <p className="muted small">Use the number issued by your company&apos;s purchasing system for the approved amount. Saving it may immediately create the Magento sales order.</p>
        <label className="field">
          <span>Customer PO number</span>
          <input
            id={`po-number-${order.credit_order_id}`}
            type="text"
            name="purchase_order_number"
            required
            maxLength={16}
            pattern="[A-Za-z0-9-]+"
            placeholder="e.g. PO-12345"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`po-format-${order.credit_order_id}`}
          />
        </label>
        <small className={styles.poInputHint} id={`po-format-${order.credit_order_id}`}>1–16 letters, numbers or dashes. Once saved, the number cannot be replaced in this workflow.</small>
        <button className="button" type="submit">{poClerkView ? "Save official PO number" : "Save PO number"}</button>
      </form> : null}

      {canPlace ? <form action={creditOrderLifecycleAction} className={styles.actionForm}>
        <input type="hidden" name="number" value={order.number}/>
        <input type="hidden" name="action" value="place"/>
        {decisionContext}
        {approvalContext}
        <strong>Place order for {orderTotal}</strong>
        <p className="muted small">This creates a sales order for {company?.name || "the selected company"}.</p>
        {order.actions.can_add_comment ? <textarea name="comment" placeholder="Optional placement comment"/> : null}
        <button className="button" type="submit">Place order</button>
      </form> : null}
    </div>
  </aside> : null;

  return <section className="account-workspace-content stack">
    <header className={`portal-page-header ${styles.detailHeader}`}>
      <div className="portal-page-heading">
        <p className="eyebrow">Credit order {order.number}</p>
        <h1>{poClerkView ? "Awaiting PO number" : readableCreditOrderStatus(order.status)}</h1>
      </div>
      <Link className="button secondary" href={backHref}><ArrowLeft size={16} aria-hidden="true"/>{backLabel}</Link>
    </header>

    {canPlace || order.actions.can_approve ? <div className="notice">
      <strong>{company?.name || "Current company"} · {orderTotal}</strong>
      <p>{canPlace ? "This credit order is approved. A sales order has yet to be created." : "Review the items and delivery details before approving this purchase."}</p>
      <a className="button secondary" href="#order-actions">{canPlace ? "Review placement" : "Review approval"}</a>
    </div> : null}

    {messages.error && !staleConversionError ? <p className="error" role="alert">{messages.error}</p> : null}
    {staleConversionError ? <p className="success" role="status">Sales order {order.order_number || ""} created.</p> : null}
    {messages.notice ? <p className="success" role="status">{messages.notice}</p> : null}
    {order.actions.requires_payment_details ? <div className={styles.warning} role="status">
      <strong>Payment details are required before this order can be completed.</strong>
      <p className="small">Please contact our team for help completing the payment step.</p>
    </div> : null}

    <section className={`card ${styles.summaryCard}`}>
      <div className={styles.summaryTop}>
        <div>
          <div className={styles.linkedOrder}>
            <span className={`${styles.statusBadge} ${styles.statusBadgePrimary}`}>{readableCreditOrderStatus(order.status)}</span>
            {order.auto_approved ? <span className={styles.softBadge}>Automatically approved</span> : null}
            {order.order_number ? <span className={styles.softBadge}>Sales order {order.order_number}</span> : null}
          </div>
          <p className={styles.summaryLabel}>Credit order</p>
          <strong className={styles.summaryNumber}>{order.number}</strong>
        </div>
        <div className={styles.summaryAmount}>
          <span>Order total</span>
          <strong>{orderTotal}</strong>
        </div>
      </div>

      <ApprovalReasons evidence={evidence} pending={order.status === "approval_required"}/>
      <dl className={styles.summaryFacts}>
        <div><span className={styles.factIcon}><UserRound size={17} aria-hidden="true"/></span><div><dt>{delegatedSubmission ? "Buyer" : "Created by"}</dt><dd><CreditOrderCreatorName labels={creatorLabels} orderId={order.credit_order_id}/></dd></div></div>
        {delegatedSubmission ? <div><span className={styles.factIcon}><UserRound size={17} aria-hidden="true"/></span><div><dt>Submitted by</dt><dd>{delegatedSubmission.actorName}</dd></div></div> : null}
        <div><span className={styles.factIcon}><BadgeCheck size={17} aria-hidden="true"/></span><div><dt>Approvals</dt><dd>{order.approved_by.length}</dd></div></div>
        {poInfo.reference ? <div><span className={styles.factIcon}><ReceiptText size={17} aria-hidden="true"/></span><div>
          <dt>{poInfo.reference.mode === "AUTO" ? "System-generated PO reference" : "Customer PO number"}</dt>
          <dd>{poInfo.reference.reference ?? (poInfo.reference.mode === "AUTO" ? "Not confirmed" : "Not supplied")}</dd>
        </div></div> : poInfo.error ? <div><span className={styles.factIcon}><ReceiptText size={17} aria-hidden="true"/></span><div>
          <dt>PO reference</dt><dd>Unable to verify</dd>
        </div></div> : null}
        <div><span className={styles.factIcon}><CalendarClock size={17} aria-hidden="true"/></span><div><dt>Created</dt><dd>{formatCreditOrderDateTime(order.created_at)}</dd></div></div>
        <div><span className={styles.factIcon}><History size={17} aria-hidden="true"/></span><div><dt>Last updated</dt><dd>{formatCreditOrderDateTime(order.updated_at)}</dd></div></div>
      </dl>

      <div className={styles.fulfilmentGrid}>
        <div>
          <span className={styles.fulfilmentIcon}><CreditCard size={18} aria-hidden="true"/></span>
          <div><span>Payment</span><strong>{creditOrderMethodLabel(order.payment_method, "payment")}</strong></div>
        </div>
        <div>
          <span className={styles.fulfilmentIcon}><Truck size={18} aria-hidden="true"/></span>
          <div><span>Delivery</span><strong>{creditOrderMethodLabel(order.shipping_method, "shipping")}</strong></div>
        </div>
        {order.order_number ? <Link className={styles.salesOrderLink} href="/account/orders">
          <ReceiptText size={17} aria-hidden="true"/>
          <span>View sales order {order.order_number}</span>
        </Link> : null}
      </div>
    </section>

    <ApprovalLimit limits={limits} orderId={order.credit_order_id} detail/>

    <CreditOrderItems items={order.review?.items ?? order.items} review={order.review}/>

    {hasActions ? (poClerkView ? <div className={styles.poTaskLayout}>
      {actions}
      <div className={styles.poSecondaryGrid}>{activity}{comments}</div>
    </div> : <div className={styles.detailGrid}>
      <div className="stack">{comments}{activity}</div>
      {actions}
    </div>) : <div className={styles.detailGridNoActions}>{comments}{activity}</div>}
  </section>;
}
