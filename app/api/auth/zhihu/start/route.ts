import { NextRequest, NextResponse } from "next/server";
import {
  beginZhihuOAuth,
  getZhihuOAuthStatus,
  setZhihuOAuthSessionCookie,
} from "@/lib/zhihu-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const result = beginZhihuOAuth(request);
  const status = getZhihuOAuthStatus(request);
  const destination =
    result.redirectUrl ||
    new URL(
      `/?oauth=${status.configured ? "error" : "config"}`,
      request.nextUrl.origin,
    );
  const response = NextResponse.redirect(destination, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  setZhihuOAuthSessionCookie(request, response, result.sessionId);
  return response;
}
