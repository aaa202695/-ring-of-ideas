import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

function backendBaseUrl(): string {
  return (process.env.BACKEND_API_URL || "http://127.0.0.1:8787").replace(
    /\/+$/,
    "",
  );
}

export async function GET(request: Request, context: RouteContext) {
  const { path } = await context.params;
  const sourceUrl = new URL(request.url);
  const upstream = new URL(
    `/api/${path.map((part) => encodeURIComponent(part)).join("/")}`,
    backendBaseUrl(),
  );
  upstream.search = sourceUrl.search;

  const timeoutMs = Math.max(
    5_000,
    Number(process.env.BACKEND_TIMEOUT_MS) || 90_000,
  );
  try {
    const response = await fetch(upstream, {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json" },
    });
    const body = await response.text();
    return new NextResponse(body, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("content-type") || "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return NextResponse.json(
      {
        error: {
          code: timedOut ? "backend_timeout" : "backend_unavailable",
          message: timedOut
            ? "后端响应超时，请稍后重试。"
            : "无法连接后端 API，请确认 Python 服务已启动。",
        },
      },
      { status: 503 },
    );
  }
}
