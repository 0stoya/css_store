import { notFound, redirect } from "next/navigation";
import { allowedDelegatedPath, parseShopScope, shopPrefix } from "@/lib/delegated-origin";
import { getDelegationScope } from "@/lib/delegation-session";
import SessionPage from "@/app/delegated/page";
import CataloguePage from "@/app/catalogue/page";
import CategoryPage from "@/app/catalogue/category/[key]/page";
import BasketPage from "@/app/basket/page";
import ProductPage from "@/app/product/[sku]/page";
import DeliveryPage from "@/app/checkout/delivery/page";
import PaymentPage from "@/app/checkout/payment/page";
import ConfirmationPage from "@/app/checkout/confirmation/page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Company impersonation", referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function DelegatedShopPage({ params, searchParams }: {
  params: Promise<{ scope: string; route?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { scope, route = [] } = await params;
  if (!parseShopScope(scope) || scope !== await getDelegationScope()) notFound();
  const path = "/" + route.map(encodeURIComponent).join("/");
  if (!allowedDelegatedPath(path) || path.startsWith("/api/")) notFound();
  const values = await searchParams;
  const search = Promise.resolve(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "string" ? v : undefined])));
  if (path === "/") return <SessionPage searchParams={search}/>;
  if (path === "/catalogue") return <CataloguePage searchParams={search}/>;
  if (path === "/basket") return <BasketPage searchParams={search}/>;
  if (path === "/checkout/employee") redirect(shopPrefix(scope) + "/checkout/delivery");
  if (path === "/checkout/delivery") return <DeliveryPage searchParams={search}/>;
  if (path === "/checkout/payment") return <PaymentPage searchParams={search}/>;
  if (path === "/checkout/confirmation") return <ConfirmationPage searchParams={search}/>;
  if (route.length === 2 && route[0] === "product") {
    return <ProductPage params={Promise.resolve({ sku: encodeURIComponent(route[1]) })} searchParams={search}/>;
  }
  if (route.length === 3 && route[0] === "catalogue" && route[1] === "category") {
    return <CategoryPage params={Promise.resolve({ key: encodeURIComponent(route[2]) })} searchParams={search}/>;
  }
  notFound();
}
