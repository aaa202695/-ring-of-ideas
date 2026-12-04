"""观念年轮 HTTP API（仅使用 Python 标准库）。

启动：
    python -m zhihu_api.server --port 8787

前端通过同源代理访问以下接口：
    GET /api/health
    GET /api/catalog
    GET /api/topics/{slug}
    GET /api/search?q=远程办公&limit=10
    GET /api/live?topic=远程办公&years=5&limit=10
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import traceback
from dataclasses import dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Optional
from urllib.parse import parse_qs, unquote, urlparse

from . import __version__
from .client import ZhihuClient
from .config import Config
from .errors import AuthError, NotFoundError, RateLimitError, ZhihuError
from .topic_service import LiveTopicService, TopicRepository


@dataclass
class ApiState:
    repository: TopicRepository
    client: ZhihuClient
    live: LiveTopicService
    allowed_origins: tuple[str, ...]


def default_data_dir() -> Path:
    candidates = [
        Path(os.environ.get("ROD_DATA_DIR", "")),
        Path.cwd() / "data",
        Path.cwd() / "rings-of-discourse-claude-local" / "data",
        Path(__file__).resolve().parent.parent / "data",
        Path(__file__).resolve().parent.parent
        / "rings-of-discourse-claude-local"
        / "data",
    ]
    for path in candidates:
        if str(path) and (path / "queries.json").is_file():
            return path.resolve()
    return (Path.cwd() / "data").resolve()


class RodApiHandler(BaseHTTPRequestHandler):
    server_version = f"RingsOfDiscourse/{__version__}"

    @property
    def state(self) -> ApiState:
        return getattr(self.server, "api_state")

    def log_message(self, fmt: str, *args: Any) -> None:
        sys.stderr.write(
            f"[api] {self.address_string()} - {fmt % args}\n"
        )

    def _cors_headers(self) -> dict[str, str]:
        origin = self.headers.get("Origin", "")
        allowed = self.state.allowed_origins
        if not origin or "*" not in allowed and origin not in allowed:
            return {}
        return {
            "Access-Control-Allow-Origin": origin if "*" not in allowed else "*",
            "Access-Control-Allow-Methods": "GET, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            "Vary": "Origin",
        }

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(
            "utf-8"
        )
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in self._cors_headers().items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def _error(
        self,
        status: int,
        code: str,
        message: str,
        *,
        detail: str | None = None,
    ) -> None:
        payload: dict[str, Any] = {"error": {"code": code, "message": message}}
        if detail:
            payload["error"]["detail"] = detail
        self._send_json(status, payload)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(HTTPStatus.NO_CONTENT)
        for key, value in self._cors_headers().items():
            self.send_header(key, value)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = parse_qs(parsed.query)

        try:
            if path == "/":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "name": "观念年轮 API",
                        "version": __version__,
                        "endpoints": [
                            "/api/health",
                            "/api/catalog",
                            "/api/topics/{slug}",
                            "/api/search?q=...",
                            "/api/live?topic=...",
                        ],
                    },
                )
                return

            if path == "/api/health":
                cfg = self.state.client.config
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "status": "ok",
                        "version": __version__,
                        "topics": len(self.state.repository.catalog()),
                        "authConfigured": bool(cfg.token or cfg.cookie),
                        "apiStyle": cfg.api_style,
                    },
                )
                return

            if path == "/api/catalog":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "topics": self.state.repository.catalog(),
                        "source": "backend",
                    },
                )
                return

            if path == "/api/suggestions":
                value = (query.get("q") or [""])[0].strip().lower()
                entries = [
                    entry
                    for entry in self.state.repository.catalog()
                    if not value or value in entry["topic"].lower() or value in entry["slug"]
                ]
                self._send_json(HTTPStatus.OK, {"topics": entries[:8]})
                return

            if path.startswith("/api/topics/"):
                slug = unquote(path.removeprefix("/api/topics/")).strip()
                try:
                    topic = self.state.repository.get_topic(slug)
                except KeyError as exc:
                    raise NotFoundError(f"没有找到话题：{slug}") from exc
                self._send_json(HTTPStatus.OK, topic)
                return

            if path == "/api/search":
                value = (query.get("q") or [""])[0].strip()
                if not value:
                    raise ValueError("缺少搜索关键词 q")
                limit = max(1, min(int((query.get("limit") or ["10"])[0]), 20))
                items = self.state.client.search(value, limit=limit)
                self._send_json(
                    HTTPStatus.OK,
                    {"query": value, "items": items, "count": len(items)},
                )
                return

            if path == "/api/live":
                value = (query.get("topic") or query.get("q") or [""])[0].strip()
                years = int((query.get("years") or ["5"])[0])
                limit = int((query.get("limit") or ["10"])[0])
                result = self.state.live.get(value, years=years, limit=limit)
                self._send_json(
                    HTTPStatus.OK,
                    {"topic": result.topic, "warnings": result.warnings},
                )
                return

            if path == "/api/hot":
                limit = max(1, min(int((query.get("limit") or ["10"])[0]), 100))
                items = self.state.client.hot_list(limit=limit)
                self._send_json(HTTPStatus.OK, {"items": items, "count": len(items)})
                return

            raise NotFoundError(f"未知接口：{path}")
        except NotFoundError as exc:
            self._error(HTTPStatus.NOT_FOUND, "not_found", str(exc))
        except AuthError as exc:
            self._error(
                HTTPStatus.UNAUTHORIZED,
                "upstream_auth",
                "知乎鉴权失败，请检查后端令牌、接口地址与鉴权模式。",
                detail=str(exc),
            )
        except RateLimitError as exc:
            self._error(
                HTTPStatus.TOO_MANY_REQUESTS,
                "upstream_rate_limit",
                "知乎接口触发限流，请稍后重试。",
                detail=str(exc),
            )
        except ZhihuError as exc:
            status = (
                HTTPStatus.BAD_GATEWAY
                if exc.status is None or exc.status >= 500
                else exc.status
            )
            self._error(
                status,
                "upstream_error",
                "后端请求知乎失败。",
                detail=str(exc),
            )
        except (ValueError, KeyError) as exc:
            self._error(HTTPStatus.BAD_REQUEST, "invalid_request", str(exc))
        except Exception:  # pragma: no cover - 保留服务并输出诊断
            traceback.print_exc()
            self._error(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                "internal_error",
                "后端内部错误，请查看服务日志。",
            )


class RodApiServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        api_state: ApiState,
    ) -> None:
        super().__init__(server_address, RodApiHandler)
        self.api_state = api_state


def create_server(
    host: str = "127.0.0.1",
    port: int = 8787,
    *,
    data_dir: str | Path | None = None,
    client: ZhihuClient | None = None,
    allow_origins: tuple[str, ...] | None = None,
) -> RodApiServer:
    repository = TopicRepository(data_dir or default_data_dir())
    if not repository.catalog():
        raise ValueError(
            f"{repository.data_dir} 下没有 data/queries.json 或话题数据"
        )
    client = client or ZhihuClient(Config.from_env())
    origins = allow_origins or tuple(
        item.strip()
        for item in os.environ.get(
            "ROD_ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
        ).split(",")
        if item.strip()
    )
    live = LiveTopicService(client)
    state = ApiState(
        repository=repository,
        client=client,
        live=live,
        allowed_origins=origins,
    )
    return RodApiServer((host, port), state)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m zhihu_api.server",
        description="启动观念年轮 HTTP API。",
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--data-dir", help="包含 queries.json、raw、topics 的数据目录")
    parser.add_argument(
        "--allow-origin",
        action="append",
        dest="allowed_origins",
        help="允许的前端 Origin，可重复；默认允许本地 3000 端口",
    )
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except (OSError, ValueError):  # pragma: no cover
                pass
    args = build_parser().parse_args(argv)
    try:
        server = create_server(
            args.host,
            args.port,
            data_dir=args.data_dir,
            allow_origins=tuple(args.allowed_origins) if args.allowed_origins else None,
        )
    except (ValueError, OSError) as exc:
        print(f"启动失败：{exc}", file=sys.stderr)
        return 1

    host, port = server.server_address
    print(f"观念年轮 API 已启动：http://{host}:{port}")
    print(f"数据目录：{server.api_state.repository.data_dir}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在停止 API……")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
