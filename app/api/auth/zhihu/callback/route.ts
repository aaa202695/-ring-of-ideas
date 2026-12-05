import { NextRequest, NextResponse } from "next/server";
import {
  completeZhihuOAuth,
  clearZhihuOAuthErrorCookie,
  clearZhihuOAuthStateCookie,
  oauthReturnUrl,
  oauthStateMatches,
  persistZhihuCompletion,
  readZhihuOAuthState,
  setZhihuOAuthErrorCookie,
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
  const code =
    request.nextUrl.searchParams.get("authorization_code") ||
    request.nextUrl.searchParams.get("code");
  const returnedState = request.nextUrl.searchParams.get("state");
  const expectedState = readZhihuOAuthState(request);

  if (!expectedState) {
    const response = noStoreRedirect(oauthReturnUrl(request, "error"));
    setZhihuOAuthErrorCookie(request, response, {
      code: "state_cookie_missing",
      message: "知乎登录会话已失效，请重新发起登录。",
    });
    return response;
  }

  if (!code) {
    const response = noStoreRedirect(oauthReturnUrl(request, "error"));
    setZhihuOAuthErrorCookie(request, response, {
      code: "code_missing",
      message: "知乎登录回调缺少 authorization_code。",
    });
    return response;
  }

  if (returnedState && !oauthStateMatches(returnedState, expectedState)) {
    const response = noStoreRedirect(oauthReturnUrl(request, "error"));
    setZhihuOAuthErrorCookie(request, response, {
      code: "state_mismatch",
      message: "知乎登录回调的 state 校验失败。",
    });
    clearZhihuOAuthStateCookie(request, response);
    return response;
  }

  try {
    const completion = await completeZhihuOAuth(
      code,
      Boolean(returnedState),
    );
    const response = noStoreRedirect(oauthReturnUrl(request, "success"));
    persistZhihuCompletion(request, response, completion);
    clearZhihuOAuthStateCookie(request, response);
    clearZhihuOAuthErrorCookie(request, response);
    return response;
  } catch (error) {
    const response = noStoreRedirect(oauthReturnUrl(request, "error"));
    setZhihuOAuthErrorCookie(request, response, {
      code:
        error instanceof Error && "code" in error
          ? String(error.code)
          : "oauth_failed",
      message:
        error instanceof Error ? error.message : "知乎账号授权失败，请重试。",
    });
    clearZhihuOAuthStateCookie(request, response);
    return response;
  }
}
