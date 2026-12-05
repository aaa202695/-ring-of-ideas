import { NextRequest, NextResponse } from "next/server";
import {
  clearZhihuOAuthErrorCookie,
  getZhihuOAuthStatus,
} from "@/lib/zhihu-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const status = getZhihuOAuthStatus(request);
  const response = NextResponse.json(status, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
  if (status.error) {
    clearZhihuOAuthErrorCookie(request, response);
  }
  return response;
}
