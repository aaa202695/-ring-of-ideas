"""异常类型。"""

from __future__ import annotations


class ZhihuError(Exception):
    """调用知乎接口失败时的基础异常。"""

    def __init__(
        self,
        message: str,
        *,
        status: int | None = None,
        url: str | None = None,
        body: str | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.url = url
        self.body = body

    def __str__(self) -> str:
        text = str(self.args[0]) if self.args else ""
        if self.status is not None:
            text = f"{text}（HTTP {self.status}）"
        if self.url:
            text = f"{text}\n请求地址：{self.url}"
        if self.body:
            text = f"{text}\n响应片段：{self.body}"
        return text


class AuthError(ZhihuError):
    """401 / 403：令牌无效、过期或权限不足。"""


class NotFoundError(ZhihuError):
    """404：资源不存在。"""


class RateLimitError(ZhihuError):
    """429：触发限流。"""
