import { NextRequest, NextResponse } from "next/server";
import {
  completeZhihuOAuth,
  oauthReturnUrl,
  recordZhihuOAuthError,
  setZhihuOAuthSessionCookie,
  ZHIHU_OAUTH_SESSION_COOKIE,
} from "@/lib/zhihu-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function noStoreRedirect(destination: URL) {
  const response = NextResponse.redirect(destination, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET(request: NextRequest) {
  const sessionId = request.cookies.get(ZHIHU_OAUTH_SESSION_COOKIE)?.value;
  const code =
    request.nextUrl.searchParams.get("authorization_code") ||
    request.nextUrl.searchParams.get("code");
  const returnedState = request.nextUrl.searchParams.get("state");

  if (!sessionId) {
    const response = noStoreRedirect(oauthReturnUrl(request, "error"));
    return response;
  }

  if (!code) {
    recordZhihuOAuthError(sessionId, {
      code: "code_missing",
      message: "知乎登录回调缺少 authorization_code。",
    });
    const response = noStoreRedirect(oauthReturnUrl(request, "error"));
    setZhihuOAuthSessionCookie(request, response, sessionId);
    return response;
  }

  try {
    await completeZhihuOAuth(request, code, returnedState);
    const response = noStoreRedirect(oauthReturnUrl(request, "success"));
    setZhihuOAuthSessionCookie(request, response, sessionId);
    return response;
  } catch (error) {
    recordZhihuOAuthError(sessionId, {
      code:
        error instanceof Error && "code" in error
          ? String(error.code)
          : "oauth_failed",
      message:
        error instanceof Error ? error.message : "知乎账号授权失败，请重试。",
    });
    const response = noStoreRedirect(oauthReturnUrl(request, "error"));
    setZhihuOAuthSessionCookie(request, response, sessionId);
    return response;
  }
}
