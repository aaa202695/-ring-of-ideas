import type { Topic, TopicCatalogEntry } from "./types";

export type BackendConnectionState = "checking" | "online" | "offline";

interface CatalogResponse {
  topics: TopicCatalogEntry[];
  source: string;
}

interface LiveResponse {
  topic: Topic;
  warnings?: string[];
}

interface ErrorResponse {
  error?: {
    code?: string;
    message?: string;
    detail?: string;
  };
}

export class BackendRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 0, code = "backend_unavailable") {
    super(message);
    this.name = "BackendRequestError";
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(path: string, timeoutMs = 90_000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`/api/backend${path}`, {
      cache: "no-store",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    const text = await response.text();
    let payload: T | ErrorResponse | null = null;
    try {
      payload = text ? (JSON.parse(text) as T | ErrorResponse) : null;
    } catch {
      throw new BackendRequestError(
        `后端返回了无法解析的响应（HTTP ${response.status}）。`,
        response.status,
        "invalid_response",
      );
    }

    if (!response.ok) {
      const error = (payload as ErrorResponse | null)?.error;
      throw new BackendRequestError(
        error?.message || `后端请求失败（HTTP ${response.status}）。`,
        response.status,
        error?.code || "backend_error",
      );
    }
    return payload as T;
  } catch (error) {
    if (error instanceof BackendRequestError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new BackendRequestError(
        "后端响应超时，请稍后重试。",
        0,
        "timeout",
      );
    }
    throw new BackendRequestError(
      "无法连接后端 API，请确认 Python 服务已启动。",
      0,
      "backend_unavailable",
    );
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchBackendCatalog(): Promise<TopicCatalogEntry[]> {
  const payload = await requestJson<CatalogResponse>("/catalog", 8_000);
  if (!Array.isArray(payload.topics)) {
    throw new BackendRequestError("后端目录格式不正确。", 502, "invalid_catalog");
  }
  return payload.topics;
}

export async function fetchBackendTopic(slug: string): Promise<Topic> {
  return requestJson<Topic>(`/topics/${encodeURIComponent(slug)}`);
}

export async function fetchLiveTopic(
  query: string,
  years = 5,
): Promise<Topic> {
  const params = new URLSearchParams({
    topic: query,
    years: String(years),
    limit: "10",
  });
  const payload = await requestJson<LiveResponse>(`/live?${params.toString()}`);
  if (!payload.topic || !Array.isArray(payload.topic.layers)) {
    throw new BackendRequestError("实时话题数据格式不正确。", 502, "invalid_topic");
  }
  return payload.topic;
}
