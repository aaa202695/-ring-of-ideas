import { randomBytes, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

export const ZHIHU_OAUTH_STATE_COOKIE = "rod_zhihu_oauth_state";
const PROFILE_COOKIE = "rod_zhihu_oauth_profile";
const ERROR_COOKIE = "rod_zhihu_oauth_error";

const AUTHORIZE_URL = "https://openapi.zhihu.com/authorize";
const ACCESS_TOKEN_URL = "https://openapi.zhihu.com/access_token";
const USER_URL = "https://openapi.zhihu.com/user";
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const STATE_TTL_SECONDS = 10 * 60;

export interface ZhihuOAuthError {
  code: string;
  message: string;
}

export interface ZhihuProfile {
  name: string | null;
  avatarUrl: string | null;
  headline: string | null;
  url: string | null;
}

export interface ZhihuOAuthStatus {
  configured: boolean;
  callbackConfigured: boolean;
  authorized: boolean;
  profile: ZhihuProfile | null;
  stateVerified: boolean | null;
  expiresAt: string | null;
  error: ZhihuOAuthError | null;
  profileWarning: string | null;
  missingConfiguration: string[];
}

interface OAuthConfig {
  appId: string;
  appKey: string;
  accessSecret: string;
  redirectUri: string;
  callbackConfigured: boolean;
  configured: boolean;
  missingConfiguration: string[];
}

interface StoredProfileSession {
  profile: ZhihuProfile | null;
  profileWarning: string | null;
  stateVerified: boolean;
  expiresAt: number;
}

export interface OAuthCompletion {
  profile: ZhihuProfile | null;
  profileWarning: string | null;
  stateVerified: boolean;
}

function envValue(name: string): string {
  return (process.env[name] || "").trim();
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function getZhihuOAuthConfig(): OAuthConfig {
  const appId = envValue("ZHIHU_OAUTH_APP_ID");
  const appKey = envValue("ZHIHU_OAUTH_APP_KEY");
  const accessSecret = envValue("ZHIHU_ACCESS_SECRET");
  const redirectUri = envValue("ZHIHU_OAUTH_REDIRECT_URI");
  const callbackConfigured = isHttpsUrl(redirectUri);
  const missingConfiguration: string[] = [];

  if (!appId) missingConfiguration.push("ZHIHU_OAUTH_APP_ID");
  if (!appKey) missingConfiguration.push("ZHIHU_OAUTH_APP_KEY");
  if (!accessSecret) missingConfiguration.push("ZHIHU_ACCESS_SECRET");
  if (!redirectUri) {
    missingConfiguration.push("ZHIHU_OAUTH_REDIRECT_URI");
  } else if (!callbackConfigured) {
    missingConfiguration.push("ZHIHU_OAUTH_REDIRECT_URI (HTTPS)");
  }

  return {
    appId,
    appKey,
    accessSecret,
    redirectUri,
    callbackConfigured,
    configured: missingConfiguration.length === 0,
    missingConfiguration,
  };
}

function secureCookies(request: NextRequest): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  return request.nextUrl.protocol === "https:" || forwardedProto === "https";
}

function cookieBase(request: NextRequest) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: secureCookies(request),
    path: "/",
  };
}

function encodeCookie(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeCookie<T>(value: string | undefined): T | null {
  if (!value) return null;
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

function readProfileSession(
  request: NextRequest,
): StoredProfileSession | null {
  const session = decodeCookie<StoredProfileSession>(
    request.cookies.get(PROFILE_COOKIE)?.value,
  );
  if (!session || session.expiresAt <= Date.now()) return null;
  return session;
}

export function setZhihuOAuthStateCookie(
  request: NextRequest,
  response: NextResponse,
  state: string,
): void {
  response.cookies.set({
    ...cookieBase(request),
    name: ZHIHU_OAUTH_STATE_COOKIE,
    value: state,
    maxAge: STATE_TTL_SECONDS,
  });
}

export function readZhihuOAuthState(request: NextRequest): string | null {
  return request.cookies.get(ZHIHU_OAUTH_STATE_COOKIE)?.value || null;
}

export function clearZhihuOAuthStateCookie(
  request: NextRequest,
  response: NextResponse,
): void {
  response.cookies.set({
    ...cookieBase(request),
    name: ZHIHU_OAUTH_STATE_COOKIE,
    value: "",
    maxAge: 0,
  });
}

function setProfileCookie(
  request: NextRequest,
  response: NextResponse,
  completion: OAuthCompletion,
  expiresAt: number,
): void {
  const session: StoredProfileSession = {
    profile: completion.profile,
    profileWarning: completion.profileWarning,
    stateVerified: completion.stateVerified,
    expiresAt,
  };
  response.cookies.set({
    ...cookieBase(request),
    name: PROFILE_COOKIE,
    value: encodeCookie(session),
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearZhihuProfileCookie(
  request: NextRequest,
  response: NextResponse,
): void {
  response.cookies.set({
    ...cookieBase(request),
    name: PROFILE_COOKIE,
    value: "",
    maxAge: 0,
  });
}

export function setZhihuOAuthErrorCookie(
  request: NextRequest,
  response: NextResponse,
  error: ZhihuOAuthError,
): void {
  response.cookies.set({
    ...cookieBase(request),
    name: ERROR_COOKIE,
    value: encodeCookie({
      code: error.code.slice(0, 80),
      message: error.message.slice(0, 240),
    } satisfies ZhihuOAuthError),
    maxAge: 5 * 60,
  });
}

export function clearZhihuOAuthErrorCookie(
  request: NextRequest,
  response: NextResponse,
): void {
  response.cookies.set({
    ...cookieBase(request),
    name: ERROR_COOKIE,
    value: "",
    maxAge: 0,
  });
}

export function getZhihuOAuthStatus(request: NextRequest): ZhihuOAuthStatus {
  const config = getZhihuOAuthConfig();
  const session = readProfileSession(request);
  const error = decodeCookie<ZhihuOAuthError>(
    request.cookies.get(ERROR_COOKIE)?.value,
  );

  return {
    configured: config.configured,
    callbackConfigured: config.callbackConfigured,
    authorized: Boolean(session),
    profile: session?.profile ?? null,
    stateVerified: session?.stateVerified ?? null,
    expiresAt: session ? new Date(session.expiresAt).toISOString() : null,
    error,
    profileWarning: session?.profileWarning ?? null,
    missingConfiguration: config.missingConfiguration,
  };
}

export function beginZhihuOAuth(): {
  state: string | null;
  redirectUrl: string | null;
  error: ZhihuOAuthError | null;
} {
  const config = getZhihuOAuthConfig();
  if (!config.configured) {
    return {
      state: null,
      redirectUrl: null,
      error: {
        code: "oauth_not_configured",
        message: `知乎 OAuth 尚未配置完整：${config.missingConfiguration.join("、")}`,
      },
    };
  }

  const state = randomBytes(32).toString("base64url");
  const authorizeUrl = new URL(AUTHORIZE_URL);
  authorizeUrl.searchParams.set("redirect_uri", config.redirectUri);
  authorizeUrl.searchParams.set("app_id", config.appId);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("state", state);

  return {
    state,
    redirectUrl: authorizeUrl.toString(),
    error: null,
  };
}

export function oauthStateMatches(
  received: string,
  expected: string | null,
): boolean {
  if (!expected) return false;
  const receivedBuffer = Buffer.from(received);
  const expectedBuffer = Buffer.from(expected);
  return (
    receivedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(receivedBuffer, expectedBuffer)
  );
}

function shortMessage(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  return value.trim().slice(0, 240);
}

function responseMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;
  const data =
    record.data && typeof record.data === "object"
      ? (record.data as Record<string, unknown>)
      : null;
  return shortMessage(
    data?.message ?? record.message ?? record.Message,
    fallback,
  );
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("知乎开放平台返回了无法解析的响应。");
  }
}

async function exchangeAuthorizationCode(
  config: OAuthConfig,
  code: string,
): Promise<string> {
  const body = new URLSearchParams({
    app_id: config.appId,
    app_key: config.appKey,
    grant_type: "authorization_code",
    redirect_uri: config.redirectUri,
    code,
  });
  const response = await fetch(ACCESS_TOKEN_URL, {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const payload = await parseResponse(response);
  const record =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  const data =
    record.data && typeof record.data === "object"
      ? (record.data as Record<string, unknown>)
      : {};
  const token =
    data.access_token ??
    record.access_token ??
    data.AccessToken ??
    record.AccessToken;

  if (!response.ok || typeof token !== "string" || !token) {
    throw new Error(responseMessage(payload, "未获得知乎 OAuth Access Token。"));
  }
  return token;
}

function profileValue(
  record: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

async function fetchZhihuProfile(
  config: OAuthConfig,
  token: string,
): Promise<ZhihuProfile | null> {
  const response = await fetch(USER_URL, {
    method: "GET",
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${config.accessSecret}`,
      "Content-Type": "application/json",
      "X-OAuth-Token": token,
      "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
    },
  });
  const payload = await parseResponse(response);
  if (!response.ok || !payload || typeof payload !== "object") {
    throw new Error("无法读取知乎账号资料。");
  }

  const root = payload as Record<string, unknown>;
  const source =
    root.data ??
    root.Data ??
    root.user ??
    root.User ??
    root.profile ??
    root.Profile;
  if (!source || typeof source !== "object") {
    throw new Error("知乎账号资料响应中没有用户对象。");
  }

  let record = source as Record<string, unknown>;
  if (Array.isArray(source)) {
    const first = source[0];
    if (!first || typeof first !== "object") return null;
    record = first as Record<string, unknown>;
  } else if (
    record.Items &&
    Array.isArray(record.Items) &&
    record.Items[0] &&
    typeof record.Items[0] === "object"
  ) {
    record = record.Items[0] as Record<string, unknown>;
  }

  return {
    name: profileValue(record, ["name", "Name", "Fullname", "fullname"]),
    avatarUrl: profileValue(record, [
      "avatar_url",
      "AvatarUrl",
      "AvatarURL",
      "avatarUrl",
    ]),
    headline: profileValue(record, ["headline", "Headline"]),
    url: profileValue(record, ["url", "Url", "URL"]),
  };
}

export async function completeZhihuOAuth(
  code: string,
  stateVerified: boolean,
): Promise<OAuthCompletion> {
  const config = getZhihuOAuthConfig();
  if (!config.configured) {
    throw Object.assign(new Error("知乎 OAuth 服务端配置不完整。"), {
      code: "oauth_not_configured",
    });
  }

  const token = await exchangeAuthorizationCode(config, code);
  try {
    const profile = await fetchZhihuProfile(config, token);
    return {
      profile,
      profileWarning: profile
        ? null
        : "授权成功，但没有返回可展示的账号资料。",
      stateVerified,
    };
  } catch {
    return {
      profile: null,
      profileWarning: "授权成功，但暂时无法读取账号资料。",
      stateVerified,
    };
  }
}

export function persistZhihuCompletion(
  request: NextRequest,
  response: NextResponse,
  completion: OAuthCompletion,
): void {
  setProfileCookie(
    request,
    response,
    completion,
    Date.now() + SESSION_TTL_SECONDS * 1000,
  );
}

export function oauthReturnUrl(
  request: NextRequest,
  result: "success" | "error",
): URL {
  const url = new URL("/", request.nextUrl.origin);
  url.searchParams.set("oauth", result);
  return url;
}
