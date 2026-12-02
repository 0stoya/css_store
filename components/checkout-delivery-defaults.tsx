"use client";

import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { LoaderCircle } from "lucide-react";
import { applyCheckoutDefaultsAction } from "@/app/checkout/delivery/defaults";
import { StoreActionScope } from "@/components/store-action-scope";

function ApplyButton() {
  const { pending } = useFormStatus();
  return <button className="button secondary" type="submit" disabled={pending}>
    {pending ? "Preparing delivery…" : "Apply delivery defaults"}
  </button>;
}

export function CheckoutDeliveryDefaults({ cartId, companyId, customerId, scope = null }: {
  cartId: string;
  companyId: number;
  customerId: number;
  scope?: string | null;
}) {
  const form = useRef<HTMLFormElement>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !form.current) return;
    started.current = true;
    form.current.requestSubmit();
  }, []);
  return <section className="card delivery-card checkout-defaults-pending" aria-label="Preparing delivery">
    <div className="checkout-loading-status" role="status">
      <LoaderCircle className="checkout-loading-spinner" size={20} aria-hidden="true" />
      <span>Preparing delivery…</span>
    </div>
    <form ref={form} action={applyCheckoutDefaultsAction}><StoreActionScope scope={scope}/>
      <input type="hidden" name="cart_id" value={cartId}/>
      <input type="hidden" name="company_id" value={companyId}/>
      <input type="hidden" name="customer_id" value={customerId}/>
      <ApplyButton/>
    </form>
  </section>;
}
