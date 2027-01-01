import styles from "./approval-reasons.module.css";

const headings = {
  SHORT_TERM: "Short-term allowance exceeded",
  MAIN_LIMIT: "Main allowance exceeded",
  BOTH_LIMITS: "Main and short-term allowances exceeded",
  NO_ALLOWANCE: "Your company requires approval for this item.",
  COMPANY_POLICY: "Company policy requires approval",
  VALUE_THRESHOLD: "Order value exceeds the approval threshold",
  UNVERIFIED: "Purchase allowance could not be verified",
} as const;

type Reason = {
  code: keyof typeof headings;
  label?: string;
  requested?: number;
  available?: number;
  excess?: number;
  main_limit?: number;
  main_used?: number;
  rolling_limit?: number | null;
  rolling_used?: number | null;
  days?: number | null;
};
type Event = { activity_type: string | null; message: string | null; actor_company_user_id: number | null };
type Evidence = { reasons: Reason[]; omitted: number };

function valid(value: unknown): value is Reason {
  if (!value || typeof value !== "object") return false;
  const row = value as Reason;
  if (typeof row.code !== "string" || !Object.hasOwn(headings, row.code)) return false;
  if (["COMPANY_POLICY", "VALUE_THRESHOLD", "UNVERIFIED"].includes(row.code)) return true;
  if (typeof row.label !== "string" || !Number.isFinite(row.requested) || !(Number(row.requested) > 0)) return false;
  if (row.code === "NO_ALLOWANCE") return true;
  const quantities = [row.available, row.excess, row.main_limit, row.main_used];
  if (row.code !== "MAIN_LIMIT" || row.days != null) {
    if (!Number.isInteger(row.days) || Number(row.days) < 1) return false;
    quantities.push(row.rolling_limit ?? undefined, row.rolling_used ?? undefined);
  }
  return quantities.every(n => typeof n === "number" && Number.isFinite(n) && n >= 0)
    && Number(row.excess) > 0;
}

export function submittedReasons(logs: Event[], credit: number, company: number, buyer: number): Evidence | null {
  const matches = logs.filter(log => log.activity_type === "approval_reason");
  if (matches.length !== 1 || matches[0].actor_company_user_id !== null) return null;
  try {
    const entry = JSON.parse(matches[0].message ?? "");
    const p = entry.params;
    if (entry.action !== "approval_reason" || p.version !== 1 || p.credit_id !== credit ||
        p.company_id !== company || p.buyer_id !== buyer || !Number.isSafeInteger(p.omitted) || p.omitted < 0) return null;
    const reasons = JSON.parse(p.reasons);
    if (!Array.isArray(reasons) || !reasons.length || !reasons.every(valid)) return null;
    return { reasons, omitted: p.omitted };
  } catch {
    return null;
  }
}

export function ApprovalReasons({ evidence, preview, pending = false, compact = false }: {
  evidence?: Evidence | null;
  preview?: unknown[];
  pending?: boolean;
  compact?: boolean;
}) {
  const rows = evidence?.reasons ?? (Array.isArray(preview) ? preview.filter(valid) : []);
  if (!rows.length && preview) return <p className={styles.panel}>Company approval required</p>;
  if (!rows.length) return pending
    ? <p className={styles.compact}>No recorded approval reason is available for this order.</p>
    : null;
  return <section className={compact ? styles.compact : styles.panel} aria-label="Approval reasons">
    {!compact && <strong className={styles.title}>{preview ? "Company approval required" : "Why approval was requested"}</strong>}
    {rows.map((row, i) => {
      const limited = ["SHORT_TERM", "MAIN_LIMIT", "BOTH_LIMITS"].includes(row.code);
      return <div key={i} className={styles.row}>
        <strong>{headings[row.code]}</strong>
        {(limited || row.code === "NO_ALLOWANCE") && <span>{row.label}</span>}
        {limited && <>
          <span>{row.requested} requested · {row.available} available{preview ? "" : " at submission"} · <b>{row.excess} over the limit</b></span>
          {!compact && row.days != null && <span>Rolling {row.days}-day limit · {row.rolling_limit} {row.rolling_limit === 1 ? "item" : "items"} · {row.rolling_used} previously purchased</span>}
          {!compact && <span>Main allowance · {row.main_limit} {row.main_limit === 1 ? "item" : "items"} · {row.main_used} previously purchased</span>}
        </>}
      </div>;
    })}
    {!!evidence?.omitted && <span>Additional reasons not shown ({evidence.omitted})</span>}
  </section>;
}
