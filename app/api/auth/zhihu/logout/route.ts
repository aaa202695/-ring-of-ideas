import { NextRequest, NextResponse } from "next/server";
import {
  clearZhihuOAuthSessionCookie,
  logoutZhihuOAuth,
} from "@/lib/zhihu-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  logoutZhihuOAuth(request);
  const response = NextResponse.json(
    { ok: true },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
  clearZhihuOAuthSessionCookie(request, response);
  return response;
}
