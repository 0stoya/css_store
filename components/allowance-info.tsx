"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info, X } from "lucide-react";
import { readAllowanceDetails } from "@/app/allowance-action";
import { FORM_SCOPE } from "@/lib/delegated-origin";
import type { AllowanceTarget, Breakdown } from "@/lib/allowance-details";
import styles from "./allowance-info.module.css";

const qty = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 });
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Period({ title, limit, days, used, basket, lastDay }: {
  title: string; limit: number; days: number; used: number; basket: number; lastDay?: string;
}) {
  const purchased = Math.min(used, limit);
  const pending = Math.min(basket, limit - purchased);
  const width = (amount: number) => limit ? (100 * amount / limit) + "%" : "0%";
  return <section className={styles.period}>
    <div><strong>{title}</strong><b>{qty.format(limit)} {limit === 1 ? "item" : "items"}</b></div>
    <small>{lastDay ? `${days}-day period · through ${date.format(new Date(lastDay))} UTC` : `Rolling ${days}-day window`}</small>
    <div className={styles.bar} aria-hidden="true">
      <i style={{ width: width(purchased) }}/><i style={{ width: width(pending) }}/>
    </div>
    <div className={styles.legend}>
      <span>{qty.format(used)} purchased</span><span>{qty.format(basket)} in basket</span>
      <span>{qty.format(Math.max(0,limit-used-basket))} available</span>
    </div>
  </section>;
}

export function AllowanceContent({ data }: { data: Breakdown }) {
  const rolling = data.rolling_limit !== null && data.rolling_days !== null && data.rolling_purchased !== null;
  const mainLeft = Math.max(0, data.main_limit - data.main_purchased);
  const shortLeft = rolling ? Math.max(0, data.rolling_limit! - data.rolling_purchased!) : Infinity;
  const excess = data.basket_quantity > Math.min(mainLeft, shortLeft);
  return <>
    {data.employee_name && <div className={styles.person}>Employee · <bdi>{data.employee_name}</bdi></div>}
    <div className={styles.result}>{excess ? "Basket exceeds this allowance" :
      data.additional > 0 ? qty.format(data.additional) + " available to add" : "No further allowance available"}</div>
    <Period title={data.main_days === 365 ? "Annual allowance" : "Main allowance"}
      limit={data.main_limit} days={data.main_days} used={data.main_purchased}
      basket={data.basket_quantity} lastDay={data.main_last_day}/>
    {rolling && <Period title="Short-term limit" limit={data.rolling_limit!} days={data.rolling_days!}
      used={data.rolling_purchased!} basket={data.basket_quantity}/>}
    <p className={styles.note}>{rolling && (shortLeft < mainLeft ? "The short-term limit applies first. "
      : shortLeft > mainLeft ? "The main allowance applies first. " : "Both limits have the same amount left. ")}
      {rolling && `Each purchase stops counting towards the short-term limit after ${data.rolling_days} ${data.rolling_days === 1 ? "day" : "days"}. `}
      Basket items count towards availability until you remove them or place your order.</p>
  </>;
}

export function AllowanceInfo({ target, employee, product, scope }: {
  target: AllowanceTarget; employee: boolean; product: string; scope: string | null;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Breakdown | null | undefined>(undefined);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  async function show() {
    const current = ++generation.current;
    setData(undefined);
    setOpen(true);
    const form = new FormData();
    if (scope) form.set(FORM_SCOPE, scope);
    form.set("subject", employee ? "employee" : "buyer");
    for (const [key, value] of Object.entries(target)) form.set(key, String(value));
    const next = await readAllowanceDetails(form).catch(() => null);
    if (current === generation.current) setData(next);
  }
  return <>
    <button type="button" className={styles.info} aria-haspopup="dialog"
      aria-label={`Allowance details for ${product}`} onClick={show}><Info size={17} aria-hidden="true"/></button>
    {open && createPortal(<dialog ref={dialog} className={styles.dialog} aria-labelledby={id} onClose={() => {
      generation.current++;
      setOpen(false);
    }} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <div className={styles.inner}>
        <div className={styles.heading}>
          <h2 id={id}>{employee ? "Employee allowance" : "Your purchase allowance"}</h2>
          <button type="button" aria-label="Close allowance details" onClick={() => dialog.current?.close()}><X size={20}/></button>
        </div>
        <div className={styles.product}>{product}</div>
        <div aria-live="polite">
          {data === undefined ? <p role="status">Checking your allowance…</p> : data ? <AllowanceContent data={data}/> :
            <p>Allowance details are unavailable. Refresh the page to check your current selection.</p>}
        </div>
        <button type="button" className="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
    </dialog>, document.body)}
  </>;
}
