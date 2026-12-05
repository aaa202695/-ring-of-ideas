import { randomBytes, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

export const ZHIHU_OAUTH_SESSION_COOKIE = "rod_zhihu_oauth_session";

const AUTHORIZE_URL = "https://openapi.zhihu.com/authorize";
const ACCESS_TOKEN_URL = "https://openapi.zhihu.com/access_token";
const USER_URL = "https://openapi.zhihu.com/user";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const SESSION_TTL_SECONDS = SESSION_TTL_MS / 1000;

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

interface OAuthSession {
  id: string;
  state: string | null;
  token: string | null;
  expiresAt: number | null;
  profile: ZhihuProfile | null;
  profileWarning: string | null;
  stateVerified: boolean | null;
  error: ZhihuOAuthError | null;
  createdAt: number;
  touchedAt: number;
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

interface SessionContext {
  id: string;
  session: OAuthSession;
  created: boolean;
}

type OAuthGlobal = typeof globalThis & {
  __ringsOfDiscourseZhihuSessions?: Map<string, OAuthSession>;
};

const oauthGlobal = globalThis as OAuthGlobal;
const sessions =
  oauthGlobal.__ringsOfDiscourseZhihuSessions ??
  (oauthGlobal.__ringsOfDiscourseZhihuSessions = new Map());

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

function pruneExpiredSessions(now = Date.now()): void {
  for (const [id, session] of sessions) {
    if (now - session.touchedAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
}

function newSession(id: string, now = Date.now()): OAuthSession {
  return {
    id,
    state: null,
    token: null,
    expiresAt: null,
    profile: null,
    profileWarning: null,
    stateVerified: null,
    error: null,
    createdAt: now,
    touchedAt: now,
  };
}

function getSession(id: string | undefined): OAuthSession | null {
  if (!id) return null;
  pruneExpiredSessions();
  const session = sessions.get(id) || null;
  if (session) session.touchedAt = Date.now();
  return session;
}

function getOrCreateSession(request: NextRequest): SessionContext {
  const cookieId = request.cookies.get(ZHIHU_OAUTH_SESSION_COOKIE)?.value;
  const existing = getSession(cookieId);
  if (existing) {
    return { id: existing.id, session: existing, created: false };
  }

  const id = randomBytes(24).toString("base64url");
  const session = newSession(id);
  sessions.set(id, session);
  return { id, session, created: true };
}

function secureCookies(request: NextRequest): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  return request.nextUrl.protocol === "https:" || forwardedProto === "https";
}

export function setZhihuOAuthSessionCookie(
  request: NextRequest,
  response: NextResponse,
  sessionId: string,
): void {
  response.cookies.set({
    name: ZHIHU_OAUTH_SESSION_COOKIE,
    value: sessionId,
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(request),
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearZhihuOAuthSessionCookie(
  request: NextRequest,
  response: NextResponse,
): void {
  response.cookies.set({
    name: ZHIHU_OAUTH_SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(request),
    path: "/",
    maxAge: 0,
  });
}

export function beginZhihuOAuth(request: NextRequest): {
  sessionId: string;
  sessionCreated: boolean;
  redirectUrl: string | null;
  error: ZhihuOAuthError | null;
} {
  const { id, session, created } = getOrCreateSession(request);
  const config = getZhihuOAuthConfig();

  if (!config.configured) {
    session.error = {
      code: "oauth_not_configured",
      message: `知乎 OAuth 尚未配置完整：${config.missingConfiguration.join("、")}`,
    };
    return { sessionId: id, sessionCreated: created, redirectUrl: null, error: session.error };
  }

  session.state = randomBytes(32).toString("base64url");
  session.error = null;
  session.stateVerified = null;
  session.touchedAt = Date.now();

  const authorizeUrl = new URL(AUTHORIZE_URL);
  authorizeUrl.searchParams.set("redirect_uri", config.redirectUri);
  authorizeUrl.searchParams.set("app_id", config.appId);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("state", session.state);

  return {
    sessionId: id,
    sessionCreated: created,
    redirectUrl: authorizeUrl.toString(),
    error: null,
  };
}

export function getZhihuOAuthStatus(request: NextRequest): ZhihuOAuthStatus {
  const config = getZhihuOAuthConfig();
  const session = getSession(
    request.cookies.get(ZHIHU_OAUTH_SESSION_COOKIE)?.value,
  );

  if (!session) {
    return {
      configured: config.configured,
      callbackConfigured: config.callbackConfigured,
      authorized: false,
      profile: null,
      stateVerified: null,
      expiresAt: null,
      error: null,
      profileWarning: null,
      missingConfiguration: config.missingConfiguration,
    };
  }

  if (session.expiresAt && session.expiresAt <= Date.now()) {
    session.token = null;
    session.expiresAt = null;
    session.profile = null;
    session.profileWarning = null;
    session.error = {
      code: "token_expired",
      message: "知乎授权已过期，请重新登录。",
    };
  }

  return {
    configured: config.configured,
    callbackConfigured: config.callbackConfigured,
    authorized: Boolean(session.token),
    profile: session.profile,
    stateVerified: session.stateVerified,
    expiresAt: session.expiresAt
      ? new Date(session.expiresAt).toISOString()
      : null,
    error: session.error,
    profileWarning: session.profileWarning,
    missingConfiguration: config.missingConfiguration,
  };
}

function stateMatches(received: string, expected: string | null): boolean {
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
): Promise<{ token: string; expiresIn: number | null }> {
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

  const expiresValue = data.expires_in ?? record.expires_in ?? data.ExpiresIn;
  const expiresIn = Number(expiresValue);
  return {
    token,
    expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : null,
  };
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
  request: NextRequest,
  code: string,
  returnedState: string | null,
): Promise<void> {
  const session = getSession(
    request.cookies.get(ZHIHU_OAUTH_SESSION_COOKIE)?.value,
  );
  if (!session) {
    throw Object.assign(new Error("知乎登录会话已失效，请重新发起登录。"), {
      code: "session_missing",
    });
  }

  if (returnedState && !stateMatches(returnedState, session.state)) {
    throw Object.assign(new Error("知乎登录回调的 state 校验失败。"), {
      code: "state_mismatch",
    });
  }

  const config = getZhihuOAuthConfig();
  if (!config.configured) {
    throw Object.assign(new Error("知乎 OAuth 服务端配置不完整。"), {
      code: "oauth_not_configured",
    });
  }

  const { token, expiresIn } = await exchangeAuthorizationCode(config, code);
  session.token = token;
  session.expiresAt = Date.now() + (expiresIn ?? SESSION_TTL_SECONDS) * 1000;
  session.stateVerified = Boolean(returnedState);
  session.state = null;
  session.error = null;
  session.profileWarning = null;
  session.touchedAt = Date.now();

  try {
    session.profile = await fetchZhihuProfile(config, token);
    if (!session.profile) {
      session.profileWarning = "授权成功，但没有返回可展示的账号资料。";
    }
  } catch {
    session.profile = null;
    session.profileWarning = "授权成功，但暂时无法读取账号资料。";
  }
}

export function recordZhihuOAuthError(
  sessionId: string,
  error: ZhihuOAuthError,
): void {
  const session = getSession(sessionId);
  if (!session) return;
  session.error = {
    code: error.code.slice(0, 80),
    message: error.message.slice(0, 240),
  };
  session.touchedAt = Date.now();
}

export function logoutZhihuOAuth(request: NextRequest): void {
  const id = request.cookies.get(ZHIHU_OAUTH_SESSION_COOKIE)?.value;
  if (id) sessions.delete(id);
}

export function oauthReturnUrl(
  request: NextRequest,
  result: "success" | "error",
): URL {
  const url = new URL("/", request.nextUrl.origin);
  url.searchParams.set("oauth", result);
  return url;
}
