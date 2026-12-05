import { NextRequest, NextResponse } from "next/server";
import { getZhihuOAuthStatus } from "@/lib/zhihu-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  return NextResponse.json(getZhihuOAuthStatus(request), {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
