import type { Metadata } from "next";
import { getAdminPortalUrl } from "@/lib/config";
import { getDelegatedToken, getDelegationScope, getBrowserGeneration } from "@/lib/delegation-session";
import { StoreActionScope } from "@/components/store-action-scope";
import Link from "@/components/store-link";
import { getDelegationStatus } from "@/lib/magento/delegation";
import { exitDelegation, leaveLocalDelegation } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Company impersonation check", referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function DelegationPage({ searchParams }: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const scope = await getDelegationScope();
  const generation = await getBrowserGeneration();
  const token = await getDelegatedToken();
  const status = token ? await getDelegationStatus(token).catch(() => null) : null;
  const shopping = scope !== null && status?.browser_generation === generation && status?.checkout_available === true;
  const portal = new URL("/portal?view=users#portal-users", getAdminPortalUrl()).toString();

  return <main className="delegation-pilot">
    <section className="card stack">
      <h1>Company impersonation check</h1>
      {status ? <>
        <div className="notice" role="status">
          <strong>Verified company session</strong> · Acting as {status.target_name || "selected user"}
        </div>
        <dl className="stack">
          <div><dt>Original user</dt><dd>{status.actor_name || "—"} (#{status.actor_user_id})</dd></div>
          <div><dt>Acting as</dt><dd>{status.target_name || "—"} (#{status.target_user_id})</dd></div>
          <div><dt>Company</dt><dd>#{status.company_id}</dd></div>
          <div><dt>Expires</dt><dd>{new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" }).format(new Date(status.expires_at * 1000))}</dd></div>
        </dl>
        {shopping ? <><p className="muted">You will use the buyer’s existing Magento basket, catalogue, prices and approval rules. Your ordinary Store and Portal logins have not been replaced.</p>
          <Link href="/catalogue" className="button">Shop as {status.target_name || "selected user"}</Link></> :
          <p className="muted">Shopping and checkout are not enabled on this session screen. Your ordinary Store and Portal logins have not been replaced.</p>}
      </> : <p role="status">No verified delegated session is available.</p>}
      {params.error === "exit" ? <p className="error" role="alert">Magento did not confirm session exit. Retry, or leave the local session without claiming server revocation.</p>
        : params.error ? <p className="error" role="alert">The delegated handoff could not be verified.</p> : null}
      {token ? <form action={exitDelegation}><StoreActionScope scope={scope}/><button className="button" type="submit">End session and return to Portal</button></form>
        : <a className="button" href={portal} rel="noreferrer">Return to Portal</a>}
      {token && (!status || params.error === "exit") ? <form action={leaveLocalDelegation}><StoreActionScope scope={scope}/>
        <button className="button secondary" type="submit">Leave local session only</button>
      </form> : null}
    </section>
  </main>;
}
