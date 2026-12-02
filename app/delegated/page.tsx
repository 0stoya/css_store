import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAdminPortalUrl } from "@/lib/config";
import { getDelegatedToken, getDelegationScope, getBrowserGeneration } from "@/lib/delegation-session";
import { shopPrefix } from "@/lib/delegated-origin";
import { StoreActionScope } from "@/components/store-action-scope";
import Link from "@/components/store-link";
import { getDelegationStatus } from "@/lib/magento/delegation";
import { exitDelegation, leaveLocalDelegation } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shopping session unavailable", referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function DelegationPage({ searchParams }: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const scope = await getDelegationScope();
  const generation = await getBrowserGeneration();
  const token = await getDelegatedToken();
  const status = token ? await getDelegationStatus(token).catch(() => null) : null;
  const shopping = scope !== null && status?.browser_generation === generation && status?.checkout_available === true;
  // Legacy root links go straight to the exact buyer's catalogue when valid.
  // Keep the root only for failed, expired, status-only or exit-recovery cases.
  if (shopping && scope && !params.error) redirect(shopPrefix(scope) + "/catalogue");
  const portal = new URL("/portal?view=users#portal-users", getAdminPortalUrl()).toString();

  return <main className="delegation-pilot">
    <section className="card stack">
      <h1>{params.error === "exit" ? "Session exit not confirmed" : "Shopping session unavailable"}</h1>
      {params.error === "exit" ? <p className="error" role="alert">Magento did not confirm session exit. Retry, or leave locally without confirming server revocation.</p>
        : params.error === "shopping" ? <p role="alert">Shopping could not be loaded. Retry or end this session.</p>
        : params.error ? <p className="error" role="alert">The shopping handoff could not be verified. Start again from the Company Portal.</p>
        : status ? <p role="status">Shopping is not available for this session.</p>
        : <p role="status">This shopping session has ended or is unavailable. Start again from the Company Portal.</p>}
      {shopping ? <Link href="/catalogue" className="button secondary">Return to shopping</Link> : null}
      {token ? <form action={exitDelegation}><StoreActionScope scope={scope}/><button className="button" type="submit">{params.error === "exit" ? "Retry end session" : "End session and return to Portal"}</button></form>
        : <a className="button" href={portal} rel="noreferrer">Return to Portal</a>}
      {token && (!status || params.error === "exit") ? <form action={leaveLocalDelegation}><StoreActionScope scope={scope}/>
        <button className="button secondary" type="submit">Leave local session only</button>
      </form> : null}
    </section>
  </main>;
}
