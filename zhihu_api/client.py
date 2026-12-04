"""知乎 API 客户端：热榜、搜索、回答 / 文章详情。

只依赖标准库，方便在受限网络、离线环境或 CI 里使用；
HTTP 传输可以注入，测试时会用假的 transport。
"""

from __future__ import annotations

import json
import random
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Mapping, Optional, Sequence

from .config import Config
from .errors import AuthError, NotFoundError, RateLimitError, ZhihuError

# transport(method, url, headers, timeout) -> (status, headers, body)
Transport = Callable[[str, str, Mapping[str, str], float], tuple]

RETRYABLE_STATUS = frozenset({429, 500, 502, 503, 504})
MAX_SLEEP_SECONDS = 8.0


def _snippet(body: bytes | str, limit: int = 300) -> str:
    if isinstance(body, bytes):
        text = body.decode("utf-8", errors="replace")
    else:
        text = body
    text = " ".join(text.split())
    return text[:limit]


def _as_list(payload: Any) -> list[dict]:
    if isinstance(payload, dict):
        data = payload.get("data")
        if data is None:
            data = payload.get("Data")
        if isinstance(data, list):
            return [item for item in data if isinstance(item, dict)]
        return []
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    return []


def _retry_after(headers: Mapping[str, str]) -> Optional[float]:
    for key, value in headers.items():
        if key.lower() == "retry-after":
            try:
                seconds = float(value)
            except (TypeError, ValueError):
                return None
            return max(0.0, min(seconds, MAX_SLEEP_SECONDS))
    return None


def _normalize_hot(items: Sequence[dict]) -> list[dict]:
    out: list[dict] = []
    for index, item in enumerate(items, start=1):
        target = item.get("target") or {}
        title_area = target.get("title_area") or {}
        metrics = target.get("metrics_area") or {}
        link = target.get("link") or {}
        title = title_area.get("text") or target.get("title") or item.get("title") or ""
        heat = (
            metrics.get("text")
            or item.get("detail_text")
            or target.get("metrics_area", {}).get("text")
            or ""
        )
        url = link.get("url") or target.get("url") or item.get("url") or ""
        # 热榜接口返回的 target.url 常是 api.zhihu.com，转成网页地址
        if url.startswith("https://api.zhihu.com/questions/"):
            question_id = target.get("id") or url.rstrip("/").rsplit("/", 1)[-1]
            url = f"https://www.zhihu.com/question/{question_id}"
        out.append(
            {
                "rank": index,
                "title": title,
                "url": url,
                "heat": heat,
                "excerpt": item.get("detail_text") or "",
            }
        )
    return out


def _normalize_search(payload: Any) -> list[dict]:
    out: list[dict] = []
    for item in _as_list(payload):
        obj = item.get("object") if isinstance(item.get("object"), dict) else item
        content_type = obj.get("ContentType") or obj.get("contentType") or ""
        kind = obj.get("type") or item.get("type") or content_type
        kind = str(kind).lower()
        obj_id = (
            obj.get("id")
            or obj.get("ContentID")
            or obj.get("ContentId")
            or item.get("id")
        )
        question = obj.get("question") if isinstance(obj.get("question"), dict) else {}
        highlight = item.get("highlight") if isinstance(item.get("highlight"), dict) else {}
        author = obj.get("author") if isinstance(obj.get("author"), dict) else {}
        text = (
            obj.get("ContentText")
            or obj.get("content")
            or obj.get("excerpt")
            or highlight.get("description")
            or ""
        )

        title = ""
        url = ""
        if kind == "answer":
            title = question.get("title") or obj.get("Title") or obj.get("title") or ""
            if question.get("id"):
                url = (
                    f"https://www.zhihu.com/question/{question.get('id')}"
                    f"/answer/{obj_id}"
                )
        elif kind == "question":
            title = obj.get("Title") or obj.get("title") or ""
            if obj_id:
                url = f"https://www.zhihu.com/question/{obj_id}"
        elif kind == "article":
            title = obj.get("Title") or obj.get("title") or ""
            if obj.get("url"):
                url = obj["url"]
            elif obj_id:
                url = f"https://zhuanlan.zhihu.com/p/{obj_id}"
        else:
            title = (
                obj.get("Title")
                or obj.get("title")
                or item.get("Title")
                or item.get("title")
                or ""
            )
            url = obj.get("url") or obj.get("Url") or item.get("Url") or ""

        url = url or obj.get("url") or obj.get("Url") or ""
        excerpt = obj.get("excerpt") or highlight.get("description") or ""
        if not excerpt and text:
            excerpt = " ".join(str(text).split())[:320]
        out.append(
            {
                "type": kind,
                "id": obj_id,
                "title": title,
                "url": url,
                "author": (
                    author.get("name")
                    or obj.get("AuthorName")
                    or item.get("AuthorName")
                    or ""
                ),
                "excerpt": excerpt,
                "content": text,
                "votes": obj.get("voteup_count") or obj.get("VoteUpCount") or 0,
                "comments": obj.get("comment_count") or obj.get("CommentCount") or 0,
                "created": (
                    obj.get("created_time")
                    or obj.get("created")
                    or obj.get("CreateTime")
                    or item.get("CreateTime")
                ),
                "authority": obj.get("AuthorityLevel") or 0,
            }
        )
    return out


def _normalize_answer(payload: dict) -> dict:
    question = payload.get("question") if isinstance(payload.get("question"), dict) else {}
    author = payload.get("author") if isinstance(payload.get("author"), dict) else {}
    answer_id = payload.get("id")
    question_id = question.get("id")
    url = payload.get("url") or ""
    if not url and question_id:
        url = f"https://www.zhihu.com/question/{question_id}/answer/{answer_id}"
    return {
        "type": "answer",
        "id": answer_id,
        "question_id": question_id,
        "title": question.get("title") or "",
        "url": url,
        "author": author.get("name") or "",
        "voteup": payload.get("voteup_count", 0),
        "comments": payload.get("comment_count", 0),
        "created": payload.get("created_time"),
        "updated": payload.get("updated_time"),
        "excerpt": payload.get("excerpt") or "",
        "content": payload.get("content") or "",
    }


def _normalize_article(payload: dict) -> dict:
    author = payload.get("author") if isinstance(payload.get("author"), dict) else {}
    article_id = payload.get("id")
    return {
        "type": "article",
        "id": article_id,
        "title": payload.get("title") or "",
        "url": payload.get("url") or f"https://zhuanlan.zhihu.com/p/{article_id}",
        "author": author.get("name") or "",
        "voteup": payload.get("voteup_count", 0),
        "comments": payload.get("comment_count", 0),
        "created": payload.get("created"),
        "updated": payload.get("updated"),
        "excerpt": payload.get("excerpt") or "",
        "content": payload.get("content") or "",
    }


class ZhihuClient:
    """知乎接口客户端。

    参数
    ----
    config: 不传时从环境变量 / .env 读取。
    transport: 可注入的 HTTP 传输函数，签名见模块顶部 Transport。
    sleep: 重试等待函数，测试时可替换为空实现。
    """

    def __init__(
        self,
        config: Optional[Config] = None,
        *,
        transport: Optional[Transport] = None,
        sleep: Callable[[float], None] = time.sleep,
        backoff_base: float = 0.5,
    ) -> None:
        self.config = config or Config.from_env()
        self._transport: Transport = transport or self._urllib_transport
        self._sleep = sleep
        self._backoff_base = max(0.0, backoff_base)

    # ------------------------------------------------------------------ 传输
    def _urllib_transport(
        self,
        method: str,
        url: str,
        headers: Mapping[str, str],
        timeout: float,
    ) -> tuple:
        request = urllib.request.Request(url, method=method, headers=dict(headers))
        context = None
        if not self.config.verify_tls:
            context = ssl.create_default_context()
            context.check_hostname = False
            context.verify_mode = ssl.CERT_NONE
        try:
            with urllib.request.urlopen(request, timeout=timeout, context=context) as resp:
                return resp.status, dict(resp.headers), resp.read()
        except urllib.error.HTTPError as exc:
            body = exc.read() if exc.fp else b""
            return exc.code, dict(exc.headers or {}), body

    def _build_url(self, path: str, params: Optional[Mapping[str, Any]] = None) -> str:
        if not path.startswith(("http://", "https://")):
            path = "/" + path.lstrip("/")
            url = self.config.base_url + path
        else:
            url = path
        if params:
            pairs = [(k, v) for k, v in params.items() if v is not None]
            query = urllib.parse.urlencode(pairs, doseq=True)
            if query:
                url = url + ("&" if "?" in url else "?") + query
        return url

    def _base_headers(self) -> dict[str, str]:
        return {
            "User-Agent": self.config.user_agent,
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "Referer": "https://www.zhihu.com/",
            "x-requested-with": "fetch",
            "X-Request-Timestamp": str(int(time.time())),
        }

    def _headers(self) -> dict[str, str]:
        headers = self._base_headers()
        cfg = self.config
        if cfg.auth_mode == "bearer" and cfg.token:
            headers[cfg.auth_header] = f"{cfg.token_prefix}{cfg.token}"
        elif cfg.auth_mode == "header" and cfg.token:
            headers[cfg.auth_header] = cfg.token
        elif cfg.auth_mode == "cookie":
            cookie = cfg.cookie or (f"z_c0={cfg.token}" if cfg.token else "")
            if cookie:
                headers["Cookie"] = cookie
        return headers

    def _delay(self, attempt: int) -> float:
        base = min(MAX_SLEEP_SECONDS, self._backoff_base * (2 ** (attempt - 1)))
        return base + random.uniform(0, base * 0.25)

    def _error_for(
        self,
        status: int,
        body: bytes,
        url: str,
        headers: Mapping[str, str],
    ) -> ZhihuError:
        snippet = _snippet(body)
        message = f"请求失败（HTTP {status}）"
        if status in (401, 403):
            message = "鉴权失败：令牌无效、过期或权限不足"
            return AuthError(message, status=status, url=url, body=snippet)
        if status == 404:
            return NotFoundError("资源不存在", status=status, url=url, body=snippet)
        if status == 429:
            return RateLimitError(
                "触发限流", status=status, url=url, body=snippet
            )
        return ZhihuError(message, status=status, url=url, body=snippet)

    def request_json(
        self,
        path: str,
        params: Optional[Mapping[str, Any]] = None,
        *,
        headers: Optional[Mapping[str, str]] = None,
    ) -> Any:
        """GET 请求并解析 JSON，带重试。"""
        cfg = self.config
        url = self._build_url(path, params)
        request_headers = self._headers()
        if headers:
            request_headers.update(headers)
        attempts = 1 + cfg.retries
        last_error: Optional[ZhihuError] = None

        for attempt in range(1, attempts + 1):
            try:
                status, response_headers, body = self._transport(
                    "GET", url, request_headers, cfg.timeout
                )
            except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
                last_error = ZhihuError(f"网络请求失败：{exc}", url=url)
                if attempt < attempts:
                    self._sleep(self._delay(attempt))
                    continue
                raise last_error from exc

            if status >= 400:
                error = self._error_for(status, body, url, response_headers)
                if status in RETRYABLE_STATUS and attempt < attempts:
                    retry_after = _retry_after(response_headers)
                    self._sleep(
                        retry_after if retry_after is not None else self._delay(attempt)
                    )
                    continue
                raise error

            if not body.strip():
                return {}
            try:
                return json.loads(body.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise ZhihuError(
                    "响应不是合法的 JSON：" + _snippet(body), url=url
                ) from exc

        raise last_error or ZhihuError("请求失败", url=url)

    # ------------------------------------------------------------------ 接口
    def hot_list(self, limit: int = 50, *, raw: bool = False) -> list[dict]:
        """热榜。"""
        limit = max(1, min(int(limit), 100))
        payload = self.request_json(self.config.path("hot"), {"limit": limit})
        items = _as_list(payload)
        return items if raw else _normalize_hot(items)

    def search(
        self,
        query: str,
        *,
        offset: int = 0,
        limit: int = 20,
        raw: bool = False,
    ) -> list[dict]:
        """综合搜索（问题 / 回答 / 文章）。"""
        query = (query or "").strip()
        if not query:
            raise ValueError("搜索关键词不能为空")
        offset = max(0, int(offset))
        limit = max(1, min(int(limit), 20))
        if self.config.uses_open_platform:
            params = {"Query": query, "Count": limit}
        else:
            params = {
                "t": "general",
                "q": query,
                "offset": offset,
                "limit": limit,
                "correction": 1,
                "show_all_topics": 0,
            }
        payload = self.request_json(self.config.path("search"), params)
        items = _as_list(payload)
        return items if raw else _normalize_search(payload)

    def answer(self, answer_id: str | int, *, raw: bool = False) -> dict:
        """回答详情（正文为 HTML）。"""
        answer_id = self._check_id(answer_id, "回答")
        payload = self.request_json(
            self.config.path("answer").format(id=answer_id),
            {
                "include": "content,voteup_count,comment_count,excerpt,"
                "author,question,created_time,updated_time"
            },
        )
        if not isinstance(payload, dict):
            raise ZhihuError("响应格式异常：期望 JSON 对象")
        return payload if raw else _normalize_answer(payload)

    def article(self, article_id: str | int, *, raw: bool = False) -> dict:
        """文章详情（正文为 HTML）。"""
        article_id = self._check_id(article_id, "文章")
        payload = self.request_json(
            self.config.path("article").format(id=article_id),
            {
                "include": "content,voteup_count,comment_count,excerpt,"
                "author,created,updated"
            },
        )
        if not isinstance(payload, dict):
            raise ZhihuError("响应格式异常：期望 JSON 对象")
        return payload if raw else _normalize_article(payload)

    @staticmethod
    def _check_id(value: str | int, label: str) -> str:
        text = str(value).strip()
        if not text.isdigit():
            raise ValueError(f"{label} id 必须是数字：{value!r}")
        return text
