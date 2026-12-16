"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { checkBuyerPlacement } from "./actions";

export default function BuyerPlacement({ expected, amount }: {
  expected: Parameters<typeof checkBuyerPlacement>[0]; amount: string;
}) {
  const router = useRouter();
  const [watch, setWatch] = useState<{ order: typeof expected; until: number } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const identity = JSON.stringify(expected);

  useEffect(() => {
    if (!watch || identity !== JSON.stringify(watch.order)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      if (Date.now() >= watch!.until) {
        setWatch(null);
        setMessage("Waiting ended. Refresh to check the order.");
        return;
      }
      setBusy(true);
      const result = await checkBuyerPlacement(watch!.order).catch(() => "stop");
      if (!active) return;
      setBusy(false);
      if (result === "waiting") {
        timer = setTimeout(check, 30000);
        return;
      }
      setWatch(null);
      setMessage(result === "placed" ? "Sales order confirmed." : "Automatic placement stopped. Check order status before trying again.");
      router.refresh();
    }
    timer = setTimeout(check, 15000);
    return () => { active = false; clearTimeout(timer); };
  }, [watch, identity, router]);

  return <div className="notice">
    <p>Keep this page open and stay signed in for up to 15 minutes. Once the PO is saved, we’ll try to place this order once for {amount} if you still have permission.</p>
    {watch ? <button className="button secondary" disabled={busy} onClick={() => setWatch(null)}>
      {busy ? "Checking order and placement…" : "Stop waiting for PO"}
    </button> : !message && <button className="button" onClick={() => setWatch({ order: expected, until: Date.now() + 900000 })}>
      Place automatically when PO arrives
    </button>}
    <p role="status">{message}</p>
  </div>;
}
