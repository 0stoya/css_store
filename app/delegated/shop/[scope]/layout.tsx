import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getDelegationScope, getBrowserGeneration, getDelegatedToken } from "@/lib/delegation-session";
import { getDelegationStatus } from "@/lib/magento/delegation";
import { StoreActionScope } from "@/components/store-action-scope";
import { exitDelegation } from "@/app/delegated/actions";
import { StoreScopeProvider } from "@/components/store-link";
export const dynamic = "force-dynamic";

export default async function DelegatedLayout({ children, params }: {
  children: ReactNode; params: Promise<{ scope: string }>;
}) {
  const { scope } = await params;
  if (scope !== await getDelegationScope()) notFound();
  const token = await getDelegatedToken();
  const status = token ? await getDelegationStatus(token).catch(() => null) : null;
  const generation = await getBrowserGeneration();
  const verified = status && status.browser_generation === generation;
  return <StoreScopeProvider scope={scope}><div className="delegated-session-active">
    {verified ? <aside className="impersonation-banner" role="status" aria-label="Company impersonation">
      <span><strong>Acting as {status.target_name}</strong> · Original user: {status.actor_name}</span>
      <form action={exitDelegation}><StoreActionScope scope={scope}/><button type="submit">End session</button></form>
    </aside> : null}
    {children}
  </div></StoreScopeProvider>;
}
