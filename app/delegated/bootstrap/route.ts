// Retired wildcard bootstrap. Never accept a caller-selected shopping origin.
import { NextResponse } from "next/server";
export function GET() { return new NextResponse("Start a new company impersonation session from Portal.", { status: 410 }); }
