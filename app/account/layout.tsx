import { Suspense, type ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { getReadyToPlace } from "@/lib/magento/ready-to-place";
import { AccountSidebar } from "@/components/account-sidebar";
import { SiteHeader } from "@/components/site-header";
import { getCustomerContext } from "@/lib/magento/context";
import { getCreditOrderScopeCount } from "@/lib/magento/credit-orders";
import { getLatestCompanyOrderDate, hasCompanyOrderPlacedToday } from "@/lib/magento/orders";
import { requireAccountToken } from "@/lib/account-session";

async function ReadyBadge({ token, company, actor }: { token: string; company: number; actor: number }) {
  const orders = await getReadyToPlace(token, company, actor).catch(error => {
    unstable_rethrow(error);
    // An unavailable badge must not prevent customers opening their account.
    return null;
  });
  if (!orders?.length) return null;
  return <span className="account-sidebar-alert-count account-sidebar-alert-count-approval"
    aria-label={orders.length + " ready to place"}>{orders.length > 99 ? "99+" : orders.length}</span>;
}

export default async function AccountLayout({ children }: { children: ReactNode }) {
  const token = await requireAccountToken();
  const [ctx, approvalCount, poCount, latestSalesOrderDate] = await Promise.all([
    getCustomerContext(token),
    getCreditOrderScopeCount(token, "APPROVAL"),
    getCreditOrderScopeCount(token, "PO"),
    getLatestCompanyOrderDate(token),
  ]);
  const selected = ctx.css_company_context.companies.find((company) => company.selected) || null;
  const readyCompany = selected?.active && !token.startsWith("cssimp1_") ? selected : null;
  const name = `${ctx.customer.firstname} ${ctx.customer.lastname}`.trim();

  return <>
    <SiteHeader customerName={name} companyName={selected?.name}
      hasPendingAccountActions={(approvalCount ?? 0) > 0 || (poCount ?? 0) > 0}/>
    <main className="shell account-workspace">
      <AccountSidebar
        name={name}
        email={ctx.customer.email}
        companies={ctx.css_company_context.companies}
        showReady={Boolean(readyCompany)}
        readyBadge={readyCompany ? <Suspense fallback={null}>
          <ReadyBadge token={token} company={readyCompany.company_id} actor={readyCompany.company_user_id}/>
        </Suspense> : null}
        showApprovals={approvalCount !== null}
        showPoNumbers={poCount !== null}
        approvalCount={approvalCount ?? 0}
        poCount={poCount ?? 0}
        recentSalesOrder={hasCompanyOrderPlacedToday(latestSalesOrderDate)}
      />
      {children}
    </main>
  </>;
}
