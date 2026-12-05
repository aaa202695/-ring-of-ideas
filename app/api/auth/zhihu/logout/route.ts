import { NextRequest, NextResponse } from "next/server";
import {
  clearZhihuOAuthErrorCookie,
  clearZhihuOAuthStateCookie,
  clearZhihuProfileCookie,
} from "@/lib/zhihu-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const response = NextResponse.json(
    { ok: true },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
  clearZhihuProfileCookie(request, response);
  clearZhihuOAuthStateCookie(request, response);
  clearZhihuOAuthErrorCookie(request, response);
  return response;
}
