import { NextRequest, NextResponse } from "next/server";
import {
  beginZhihuOAuth,
  setZhihuOAuthErrorCookie,
  setZhihuOAuthStateCookie,
} from "@/lib/zhihu-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const result = beginZhihuOAuth();
  const destination =
    result.redirectUrl ||
    new URL(result.error ? "/?oauth=config" : "/", request.nextUrl.origin);
  const response = NextResponse.redirect(destination, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  if (result.state) {
    setZhihuOAuthStateCookie(request, response, result.state);
  }
  if (result.error) {
    setZhihuOAuthErrorCookie(request, response, result.error);
  }
  return response;
}
