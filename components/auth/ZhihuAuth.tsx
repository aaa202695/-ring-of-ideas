"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface ZhihuProfile {
  name: string | null;
  avatarUrl: string | null;
  headline: string | null;
  url: string | null;
}

interface ZhihuOAuthError {
  code: string;
  message: string;
}

interface ZhihuOAuthStatus {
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

function safeZhihuUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol === "https:" &&
      (url.hostname === "zhihu.com" || url.hostname.endsWith(".zhihu.com"))
    ) {
      return url.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export default function ZhihuAuth() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<ZhihuOAuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/zhihu/session", {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("无法读取知乎登录状态。");
      setStatus((await response.json()) as ZhihuOAuthStatus);
      setActionError(null);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "无法读取知乎登录状态。",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    const url = new URL(window.location.href);
    const result = url.searchParams.get("oauth");
    if (result === "success") {
      setOpen(true);
    } else if (result === "error" || result === "config") {
      setOpen(true);
    }
    if (result) {
      url.searchParams.delete("oauth");
      window.history.replaceState(null, "", url);
    }
  }, [loadStatus]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const startLogin = () => {
    setActionError(null);
    if (!status?.configured) {
      setOpen(true);
      return;
    }
    setLoggingIn(true);
    window.location.assign("/api/auth/zhihu/start");
  };

  const logout = async () => {
    setLoggingOut(true);
    setActionError(null);
    try {
      const response = await fetch("/api/auth/zhihu/logout", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("退出知乎账号失败，请重试。");
      await loadStatus();
      setOpen(false);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "退出知乎账号失败，请重试。",
      );
    } finally {
      setLoggingOut(false);
    }
  };

  const profileName = status?.profile?.name || "知乎用户";
  const profileUrl = safeZhihuUrl(status?.profile?.url ?? null);
  const initial = profileName.slice(0, 1);
  const oauthError = actionError || status?.error?.message || null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() =>
          status?.authorized ? setOpen((value) => !value) : startLogin()
        }
        aria-expanded={open}
        aria-label={status?.authorized ? "打开知乎账号" : "使用知乎账号登录"}
        className="flex h-8 items-center gap-2 border border-[#f2e8d5]/20 bg-[#0f130e]/70 px-2.5 text-[10px] tracking-[0.14em] text-[#f2e8d5]/70 backdrop-blur-sm transition-colors hover:border-[#e9b35f]/60 hover:text-[#f0d6a8] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70 disabled:cursor-wait disabled:opacity-60"
        disabled={loading || loggingIn}
      >
        {status?.authorized ? (
          <>
            {status.profile?.avatarUrl ? (
              // The URL comes from Zhihu's server-side user endpoint.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={status.profile.avatarUrl}
                alt=""
                className="h-5 w-5 rounded-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <span className="grid h-5 w-5 place-items-center rounded-full bg-[#e9b35f]/18 text-[9px] text-[#f0d6a8]">
                {initial}
              </span>
            )}
            <span className="max-w-20 truncate">{profileName}</span>
          </>
        ) : (
          <>
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#e9b35f]" />
            {loading || loggingIn ? "连接知乎" : "知乎登录"}
          </>
        )}
      </button>

      {open && (
        <section
          role="dialog"
          aria-label="知乎账号"
          className="absolute right-0 top-full z-50 mt-3 w-[min(286px,calc(100vw-2rem))] border border-[#f2e8d5]/18 bg-[#0f130e]/95 p-4 text-left text-[#f2e8d5] shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[9px] tracking-[0.24em] text-[#e9b35f]/75">
                ZHIHU OAUTH
              </p>
              <h2 className="mt-1 font-serif text-base tracking-[0.16em]">
                {status?.authorized ? profileName : "知乎账号"}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[10px] tracking-[0.16em] text-[#f2e8d5]/40 transition-colors hover:text-[#f2e8d5]"
              aria-label="关闭知乎账号面板"
            >
              关闭
            </button>
          </div>

          {status?.authorized ? (
            <>
              <p className="mt-3 min-h-5 text-[11px] leading-relaxed text-[#f2e8d5]/55">
                {status.profile?.headline || "账号已通过知乎 OAuth 连接。"}
              </p>
              {status.profileWarning && (
                <p className="mt-2 text-[10px] leading-relaxed text-[#d9b27d]/70">
                  {status.profileWarning}
                </p>
              )}
              <p className="mt-3 border-t border-[#f2e8d5]/10 pt-3 text-[9px] leading-relaxed tracking-[0.08em] text-[#f2e8d5]/35">
                {status.stateVerified
                  ? "登录回调已完成 state 校验。"
                  : "平台本次未返回 state；当前仅适合临时联调。"}
              </p>
              <div className="mt-4 flex items-center justify-between gap-3">
                {profileUrl ? (
                  <a
                    href={profileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[10px] tracking-[0.14em] text-[#e9b35f]/80 transition-colors hover:text-[#f0d6a8]"
                  >
                    查看知乎主页
                  </a>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={logout}
                  disabled={loggingOut}
                  className="border border-[#f2e8d5]/18 px-3 py-1.5 text-[10px] tracking-[0.14em] text-[#f2e8d5]/65 transition-colors hover:border-[#d18b62]/55 hover:text-[#f2d7c9] disabled:cursor-wait disabled:opacity-50"
                >
                  {loggingOut ? "退出中" : "退出登录"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mt-3 text-[11px] leading-relaxed text-[#f2e8d5]/55">
                使用知乎账号登录后，可以在这里看到公开昵称、头像和个人简介。
              </p>
              {status && !status.callbackConfigured && (
                <p className="mt-3 border-l border-[#d18b62]/55 pl-3 text-[10px] leading-relaxed text-[#e5bca7]/75">
                  当前地址无法完成 OAuth。请部署到公网 HTTPS，并配置
                  ZHIHU_OAUTH_REDIRECT_URI。
                </p>
              )}
              {status && status.missingConfiguration.length > 0 && (
                <p className="mt-3 break-all text-[9px] leading-relaxed text-[#f2e8d5]/30">
                  缺少服务端配置：{status.missingConfiguration.join("、")}
                </p>
              )}
              {oauthError && (
                <p
                  role="alert"
                  className="mt-3 border border-[#d18b62]/35 bg-[#d18b62]/10 px-3 py-2 text-[10px] leading-relaxed text-[#eac2b2]"
                >
                  {oauthError}
                </p>
              )}
              <button
                type="button"
                onClick={startLogin}
                disabled={!status?.configured || loggingIn}
                className="mt-4 w-full border border-[#e9b35f]/45 bg-[#e9b35f]/10 px-4 py-2 text-[10px] tracking-[0.18em] text-[#f0d6a8] transition-colors hover:bg-[#e9b35f]/15 disabled:cursor-not-allowed disabled:border-[#f2e8d5]/12 disabled:bg-transparent disabled:text-[#f2e8d5]/30"
              >
                {loggingIn
                  ? "正在前往知乎"
                  : status?.configured
                    ? "授权知乎账号"
                    : "等待服务端配置"}
              </button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
