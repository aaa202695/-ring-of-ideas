"""配置读取：环境变量优先，其次读取项目根目录或当前目录下的 .env。"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_BASE_URL = "https://www.zhihu.com"

DEFAULT_PATHS = {
    "hot": "/api/v3/feed/topstory/hot-lists/total",
    "search": "/api/v4/search_v3",
    "answer": "/api/v4/answers/{id}",
    "article": "/api/v4/articles/{id}",
}

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

AUTH_MODES = ("bearer", "header", "cookie", "none")
API_STYLES = ("auto", "web", "open")


def _project_root() -> Path:
    return Path(__file__).resolve().parent.parent


def load_dotenv(path: str | os.PathLike[str]) -> None:
    """把 .env 中的键写入进程环境；已存在的变量不会被覆盖。"""
    file_path = Path(path)
    if not file_path.is_file():
        return
    for raw_line in file_path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key.lower().startswith("export "):
            key = key[7:].strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


def _load_dotenv_files() -> None:
    explicit = os.environ.get("ZHIHU_ENV_FILE")
    if explicit:
        load_dotenv(explicit)
        return
    load_dotenv(_project_root() / ".env")
    load_dotenv(Path.cwd() / ".env")


def _env_bool(value: str | None, default: bool) -> bool:
    if value is None or value.strip() == "":
        return default
    return value.strip().lower() not in ("0", "false", "no", "off")


def _env_float(value: str | None, default: float) -> float:
    try:
        return float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default


def _env_int(value: str | None, default: int) -> int:
    try:
        return int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default


@dataclass
class Config:
    """客户端配置。

    鉴权模式：
      - bearer：Authorization: Bearer <token>（默认）
      - header：自定义请求头，值就是 token，例如 x-api-key
      - cookie：把 token 作为 z_c0 登录 Cookie，或直接用 cookie 字段
      - none：不带鉴权信息
    """

    base_url: str = DEFAULT_BASE_URL
    token: str = ""
    auth_mode: str = "bearer"
    auth_header: str = "Authorization"
    token_prefix: str = "Bearer "
    cookie: str = ""
    timeout: float = 15.0
    retries: int = 2
    verify_tls: bool = True
    user_agent: str = DEFAULT_USER_AGENT
    api_style: str = "auto"
    paths: dict[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.base_url = (self.base_url or DEFAULT_BASE_URL).strip().rstrip("/")
        if not self.base_url.lower().startswith(("http://", "https://")):
            raise ValueError("ZHIHU_BASE_URL 必须是 http/https 地址")
        self.auth_mode = (self.auth_mode or "bearer").strip().lower()
        if self.auth_mode not in AUTH_MODES:
            raise ValueError(
                "ZHIHU_AUTH_MODE 只能是 " + " / ".join(AUTH_MODES) + " 之一"
            )
        self.token = (self.token or "").strip()
        if self.token.lower().startswith("bearer "):
            self.token = self.token[7:].strip()
        self.auth_header = (self.auth_header or "Authorization").strip()
        if self.auth_mode == "header" and not self.auth_header:
            raise ValueError("header 模式需要设置 ZHIHU_AUTH_HEADER")
        self.cookie = (self.cookie or "").strip()
        self.timeout = max(1.0, float(self.timeout))
        self.retries = max(0, int(self.retries))
        self.api_style = (self.api_style or "auto").strip().lower()
        if self.api_style not in API_STYLES:
            raise ValueError(
                "ZHIHU_API_STYLE 只能是 " + " / ".join(API_STYLES) + " 之一"
            )
        self.paths = {k: v for k, v in (self.paths or {}).items() if v}

    def path(self, name: str) -> str:
        if name in self.paths:
            return self.paths[name]
        if name == "search" and self.uses_open_platform:
            return "/api/v1/content/zhihu_search"
        return DEFAULT_PATHS[name]

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> "Config":
        """从环境变量（会先加载 .env）构造配置。"""
        if env is None:
            _load_dotenv_files()
            source: dict[str, str] = dict(os.environ)
        else:
            source = dict(env)

        paths: dict[str, str] = {}
        for name in DEFAULT_PATHS:
            value = source.get(f"ZHIHU_{name.upper()}_PATH")
            if value and value.strip():
                paths[name] = value.strip()

        return cls(
            base_url=source.get("ZHIHU_BASE_URL") or DEFAULT_BASE_URL,
            token=source.get("ZHIHU_TOKEN") or "",
            auth_mode=source.get("ZHIHU_AUTH_MODE") or "bearer",
            auth_header=source.get("ZHIHU_AUTH_HEADER") or "Authorization",
            token_prefix=source.get("ZHIHU_TOKEN_PREFIX") or "Bearer ",
            cookie=source.get("ZHIHU_COOKIE") or "",
            timeout=_env_float(source.get("ZHIHU_TIMEOUT"), 15.0),
            retries=_env_int(source.get("ZHIHU_RETRIES"), 2),
            verify_tls=_env_bool(source.get("ZHIHU_VERIFY_TLS"), True),
            user_agent=source.get("ZHIHU_USER_AGENT") or DEFAULT_USER_AGENT,
            api_style=source.get("ZHIHU_API_STYLE") or "auto",
            paths=paths,
        )

    @property
    def uses_open_platform(self) -> bool:
        """是否使用知乎开放平台的 Query/Count 搜索协议。"""
        if self.api_style == "open":
            return True
        if self.api_style == "web":
            return False
        return "developer.zhihu.com" in self.base_url
