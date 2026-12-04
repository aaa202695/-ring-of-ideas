"""知乎 API 轻量客户端（纯标准库）。"""

from .client import ZhihuClient
from .config import Config
from .errors import AuthError, NotFoundError, RateLimitError, ZhihuError

__all__ = [
    "AuthError",
    "Config",
    "NotFoundError",
    "RateLimitError",
    "ZhihuClient",
    "ZhihuError",
]

__version__ = "0.1.0"
