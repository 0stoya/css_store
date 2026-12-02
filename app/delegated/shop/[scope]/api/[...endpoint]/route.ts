import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getDelegationScope, getDelegatedToken } from "@/lib/delegation-session";
import { GET as basketSummary } from "@/app/api/basket/summary/route";
import { POST as basketImages } from "@/app/api/basket/images/route";
import { POST as badges } from "@/app/api/catalogue/badges/route";
import { GET as suggest } from "@/app/api/catalogue/suggest/route";
import { GET as categories } from "@/app/api/navigation/categories/route";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ scope: string; endpoint: string[] }> };
async function admitted(context: RouteContext) {
  const { scope, endpoint } = await context.params;
  return scope === await getDelegationScope() && await getDelegatedToken() ? endpoint.join("/") : null;
}
export async function GET(request: NextRequest, context: RouteContext) {
  switch (await admitted(context)) {
    case "basket/summary": return basketSummary();
    case "catalogue/suggest": return suggest(request);
    case "navigation/categories": return categories();
    default: return new NextResponse("Delegated API unavailable.", { status: 403 });
  }
}
export async function POST(request: NextRequest, context: RouteContext) {
  switch (await admitted(context)) {
    case "basket/images": return basketImages(request);
    case "catalogue/badges": return badges(request);
    default: return new NextResponse("Delegated API unavailable.", { status: 403 });
  }
}
