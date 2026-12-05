import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getTopicCatalog } from "@/lib/data";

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

async function localJsonResponse(
  routePath: string[],
): Promise<NextResponse | null> {
  if (routePath.length === 1 && routePath[0] === "health") {
    return NextResponse.json({
      status: "ok",
      version: "cloud-local",
      topics: getTopicCatalog().length,
      authConfigured: false,
      apiStyle: "local",
    });
  }

  if (routePath.length === 1 && routePath[0] === "catalog") {
    return NextResponse.json({
      topics: getTopicCatalog(),
      source: "local",
    });
  }

  if (
    routePath.length === 2 &&
    routePath[0] === "topics" &&
    /^[a-z0-9-]+$/.test(routePath[1])
  ) {
    const topicPath = path.join(
      process.cwd(),
      "data",
      "topics",
      `${routePath[1]}.json`,
    );
    try {
      const body = await readFile(topicPath, "utf8");
      return new NextResponse(body, {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/json; charset=utf-8",
        },
      });
    } catch {
      return NextResponse.json(
        {
          error: {
            code: "not_found",
            message: `没有找到话题：${routePath[1]}`,
          },
        },
        { status: 404 },
      );
    }
  }

  return null;
}

function localOnly(): boolean {
  return process.env.ROD_LOCAL_DATA_ONLY === "1";
}

export async function GET(request: Request, context: RouteContext) {
  const { path } = await context.params;
  if (localOnly()) {
    const local = await localJsonResponse(path);
    return (
      local ??
      NextResponse.json(
        {
          error: {
            code: "local_only",
            message: "当前部署只包含预置话题数据，库外实时检索暂不可用。",
          },
        },
        { status: 503 },
      )
    );
  }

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
    const local = await localJsonResponse(path);
    if (local) {
      return local;
    }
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
