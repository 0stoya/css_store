"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { QuantityStepper } from "@/components/quantity-stepper";
import { StoreActionScope } from "@/components/store-action-scope";
import { autosaveQuantity, updateBasketItemAction } from "./actions";

const Editing = createContext<{ active: string | null; select: (uid: string | null) => void }>({
  active: null, select: () => {},
});

export function BasketEditing({ children }: { children: ReactNode }) {
  const [active, select] = useState<string | null>(null);
  return <Editing.Provider value={{ active, select }}>{children}</Editing.Provider>;
}

export function BasketCheckout({ children }: { children: ReactNode }) {
  const { active } = useContext(Editing);
  return <div className="basket-checkout-action" inert={active !== null} aria-busy={active !== null}>
    {children}
  </div>;
}

export function BasketWriteButton({ children, className }: { children: ReactNode; className: string }) {
  const { active } = useContext(Editing);
  return <button className={className} type="submit" disabled={active !== null}>{children}</button>;
}

export function BasketQuantity({ uid, scope, quantity, disabled, min, max, step }: {
  uid: string; scope: string | null; quantity: number; disabled: boolean;
  min: number; max?: number; step: number | "any";
}) {
  const { active, select } = useContext(Editing);
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const saving = useRef(false);
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [reset, setReset] = useState(0);
  const editing = active === uid;
  const locked = disabled || uncertain || pending || (active !== null && !editing);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pending && saving.current) {
      saving.current = false;
      if (!uncertain) select(null);
      setReset(n => n + 1);
    }
  }, [pending, select, uncertain]);

  function change(value: string, source: "button" | "input") {
    window.clearTimeout(timer.current);
    setProblem("");
    if (Number(value) === quantity && value !== "") {
      select(null);
      return;
    }
    select(uid);
    timer.current = window.setTimeout(() => {
      const node = form.current;
      if (!node || saving.current) return;
      if (node.reportValidity()) node.requestSubmit();
    }, source === "button" ? 350 : 700);
  }

  return <form ref={form} action={updateBasketItemAction} className="basket-quantity-form"
    onSubmit={event => {
      event.preventDefault();
      window.clearTimeout(timer.current);
      if (!editing || locked || saving.current) return;
      const data = new FormData(event.currentTarget);
      saving.current = true;
      startTransition(async () => {
        try {
          setProblem(await autosaveQuantity(data) ?? "");
        } catch {
          setUncertain(true);
          setProblem("Couldn’t confirm the quantity. Reload the basket before continuing.");
        }
      });
    }}>
    <StoreActionScope scope={scope}/>
    <input type="hidden" name="item_uid" value={uid}/>
    <QuantityStepper key={quantity + ":" + reset} name="quantity" defaultValue={quantity}
      min={min} max={max} step={step} disabled={locked} compact onValueChange={change}/>
    <noscript><button type="submit" disabled={disabled} className="button secondary basket-update-button">Update</button></noscript>
    <span className="basket-save-status muted small" role="status">
      {pending ? "Updating…" : editing && !uncertain ? <button type="button" className="button secondary" onClick={() => {
        window.clearTimeout(timer.current);
        setReset(n => n + 1);
        select(null);
      }}>Cancel</button> : null}
    </span>
    {problem ? <span role="alert">{problem} <button type="button" onClick={() => location.reload()}>Reload</button></span> : null}
  </form>;
}
