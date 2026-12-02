// Old wildcard and status-only handoffs cannot install credentials in the new route model.
import { NextResponse } from "next/server";
export function GET() { return new NextResponse("Start a new company impersonation session from Portal.", { status: 410 }); }
