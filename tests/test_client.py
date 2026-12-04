"""客户端单元测试：用假 transport 验证请求构造、鉴权、重试与数据归一化。"""

from __future__ import annotations

import json
import unittest
from urllib.parse import parse_qs, urlparse

from zhihu_api.client import ZhihuClient
from zhihu_api.config import Config
from zhihu_api.errors import AuthError, NotFoundError, RateLimitError, ZhihuError


class FakeTransport:
    """按顺序返回预设响应，并记录每次请求。"""

    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def __call__(self, method, url, headers, timeout):
        self.calls.append(
            {
                "method": method,
                "url": url,
                "headers": dict(headers),
                "timeout": timeout,
            }
        )
        if not self.responses:
            raise AssertionError(f"没有更多预设响应，收到额外请求：{url}")
        status, body = self.responses.pop(0)
        if isinstance(body, (dict, list)):
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            payload = body.encode("utf-8")
        else:
            payload = body
        return status, {"Content-Type": "application/json"}, payload


def make_client(responses, *, config=None, **kwargs):
    transport = FakeTransport(responses)
    config = config or Config(
        base_url="https://api.example.com", token="tok-123", retries=0
    )
    sleeps: list[float] = []
    client = ZhihuClient(
        config,
        transport=transport,
        sleep=sleeps.append,
        **kwargs,
    )
    return client, transport, sleeps


HOT_PAYLOAD = {
    "data": [
        {
            "type": "hot_list_feed",
            "detail_text": "热度 1234 万",
            "target": {
                "title_area": {"text": "如何评价某个新模型？"},
                "metrics_area": {"text": "1234 万热度"},
                "link": {"url": "https://www.zhihu.com/question/1"},
            },
        },
        {
            "type": "hot_list_feed",
            "detail_text": "热度 88 万",
            "target": {
                "title_area": {"text": "第二个话题"},
                "link": {"url": "https://www.zhihu.com/question/2"},
            },
        },
    ]
}


class HotListTests(unittest.TestCase):
    def test_path_limit_headers_and_normalization(self):
        client, transport, _ = make_client([(200, HOT_PAYLOAD)])
        items = client.hot_list(limit=2)

        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["rank"], 1)
        self.assertEqual(items[0]["title"], "如何评价某个新模型？")
        self.assertEqual(items[0]["url"], "https://www.zhihu.com/question/1")
        self.assertEqual(items[0]["heat"], "1234 万热度")
        self.assertEqual(items[1]["heat"], "热度 88 万")

        call = transport.calls[0]
        self.assertEqual(call["method"], "GET")
        parsed = urlparse(call["url"])
        self.assertEqual(parsed.netloc, "api.example.com")
        self.assertEqual(parsed.path, "/api/v3/feed/topstory/hot-lists/total")
        self.assertEqual(parse_qs(parsed.query)["limit"], ["2"])
        self.assertEqual(call["headers"]["Authorization"], "Bearer tok-123")
        self.assertIn("Mozilla", call["headers"]["User-Agent"])
        self.assertGreater(call["timeout"], 0)

    def test_plain_list_payload(self):
        client, _, _ = make_client(
            [(200, [{"title": "纯列表", "url": "https://example.com"}])]
        )
        items = client.hot_list(limit=1)
        self.assertEqual(items[0]["title"], "纯列表")

    def test_real_hot_shape(self):
        payload = {
            "data": [
                {
                    "type": "hot_list_feed",
                    "style_type": "1",
                    "id": "0_1795156941.621394",
                    "card_id": "Q_2106848715306526025",
                    "detail_text": "热度 999 万",
                    "target": {
                        "id": 2106848715306526025,
                        "title": "某个真实话题",
                        "url": "https://api.zhihu.com/questions/2106848715306526025",
                        "type": "question",
                        "created": 1795091847,
                    },
                }
            ]
        }
        client, _, _ = make_client([(200, payload)])
        items = client.hot_list(limit=1)
        self.assertEqual(items[0]["title"], "某个真实话题")
        self.assertEqual(
            items[0]["url"],
            "https://www.zhihu.com/question/2106848715306526025",
        )
        self.assertEqual(items[0]["heat"], "热度 999 万")

    def test_limit_clamped(self):
        client, transport, _ = make_client([(200, {"data": []})])
        client.hot_list(limit=999)
        query = parse_qs(urlparse(transport.calls[0]["url"]).query)
        self.assertEqual(query["limit"], ["100"])

    def test_raw_returns_original_items(self):
        client, _, _ = make_client([(200, HOT_PAYLOAD)])
        items = client.hot_list(limit=2, raw=True)
        self.assertIn("target", items[0])


class SearchTests(unittest.TestCase):
    def test_params_and_normalization(self):
        payload = {
            "data": [
                {
                    "type": "search_result",
                    "highlight": {"description": "摘要 <em>关键词</em>"},
                    "object": {
                        "type": "answer",
                        "id": 111,
                        "excerpt": "回答摘要",
                        "author": {"name": "张三"},
                        "question": {"id": 9, "title": "问题标题"},
                    },
                },
                {
                    "type": "search_result",
                    "object": {
                        "type": "article",
                        "id": 222,
                        "title": "文章标题",
                        "author": {"name": "李四"},
                    },
                },
                {
                    "type": "search_result",
                    "object": {
                        "type": "question",
                        "id": 333,
                        "title": "另一个问题",
                    },
                },
            ]
        }
        client, transport, _ = make_client([(200, payload)])
        items = client.search("人工 智能", offset=5, limit=10)

        query = parse_qs(urlparse(transport.calls[0]["url"]).query)
        self.assertEqual(query["q"], ["人工 智能"])
        self.assertEqual(query["offset"], ["5"])
        self.assertEqual(query["limit"], ["10"])
        self.assertEqual(query["t"], ["general"])

        self.assertEqual(items[0]["type"], "answer")
        self.assertEqual(
            items[0]["url"], "https://www.zhihu.com/question/9/answer/111"
        )
        self.assertEqual(items[0]["author"], "张三")
        self.assertEqual(items[0]["excerpt"], "回答摘要")

        self.assertEqual(items[1]["url"], "https://zhuanlan.zhihu.com/p/222")
        self.assertEqual(items[2]["title"], "另一个问题")

    def test_highlight_fallback(self):
        payload = {
            "data": [
                {
                    "object": {
                        "type": "answer",
                        "id": 1,
                        "question": {"id": 2, "title": "q"},
                    },
                    "highlight": {"description": "高亮摘要"},
                }
            ]
        }
        client, _, _ = make_client([(200, payload)])
        items = client.search("q")
        self.assertEqual(items[0]["excerpt"], "高亮摘要")

    def test_empty_query_rejected(self):
        client, transport, _ = make_client([])
        with self.assertRaises(ValueError):
            client.search("   ")
        self.assertEqual(transport.calls, [])


class DetailTests(unittest.TestCase):
    def test_answer(self):
        payload = {
            "id": 555,
            "voteup_count": 10,
            "comment_count": 3,
            "content": "<p>正文</p>",
            "excerpt": "摘要",
            "author": {"name": "作者"},
            "question": {"id": 777, "title": "问题"},
            "created_time": 1700000000,
            "updated_time": 1700000100,
        }
        client, transport, _ = make_client([(200, payload)])
        item = client.answer("555")

        self.assertEqual(
            item["url"], "https://www.zhihu.com/question/777/answer/555"
        )
        self.assertEqual(item["content"], "<p>正文</p>")
        self.assertEqual(item["author"], "作者")
        self.assertEqual(item["voteup"], 10)

        parsed = urlparse(transport.calls[0]["url"])
        self.assertEqual(parsed.path, "/api/v4/answers/555")
        include = parse_qs(parsed.query)["include"][0]
        self.assertIn("content", include)
        self.assertIn("voteup_count", include)

    def test_article(self):
        payload = {
            "id": 888,
            "title": "文章",
            "content": "<div>正文</div>",
            "voteup_count": 1,
            "comment_count": 0,
            "author": {"name": "作者"},
        }
        client, transport, _ = make_client([(200, payload)])
        item = client.article(888)

        self.assertEqual(item["url"], "https://zhuanlan.zhihu.com/p/888")
        self.assertEqual(item["title"], "文章")
        self.assertEqual(urlparse(transport.calls[0]["url"]).path, "/api/v4/articles/888")

    def test_raw_detail(self):
        client, _, _ = make_client([(200, {"id": 5, "extra": "keep"})])
        item = client.answer(5, raw=True)
        self.assertEqual(item["extra"], "keep")

    def test_non_numeric_id_rejected(self):
        client, transport, _ = make_client([])
        with self.assertRaises(ValueError):
            client.answer("abc")
        with self.assertRaises(ValueError):
            client.article("12x")
        self.assertEqual(transport.calls, [])


class AuthTests(unittest.TestCase):
    def test_custom_header_mode(self):
        config = Config(
            base_url="https://api.example.com",
            token="key-1",
            auth_mode="header",
            auth_header="x-api-key",
            retries=0,
        )
        client, transport, _ = make_client([(200, {"data": []})], config=config)
        client.hot_list(limit=1)
        headers = transport.calls[0]["headers"]
        self.assertEqual(headers["x-api-key"], "key-1")
        self.assertNotIn("Authorization", headers)

    def test_cookie_mode(self):
        config = Config(
            base_url="https://api.example.com",
            token="z-c0-value",
            auth_mode="cookie",
            retries=0,
        )
        client, transport, _ = make_client([(200, {"data": []})], config=config)
        client.hot_list(limit=1)
        self.assertEqual(transport.calls[0]["headers"]["Cookie"], "z_c0=z-c0-value")

    def test_explicit_cookie_wins(self):
        config = Config(
            base_url="https://api.example.com",
            token="ignored",
            auth_mode="cookie",
            cookie="z_c0=direct; other=1",
            retries=0,
        )
        client, transport, _ = make_client([(200, {"data": []})], config=config)
        client.hot_list(limit=1)
        self.assertEqual(
            transport.calls[0]["headers"]["Cookie"], "z_c0=direct; other=1"
        )

    def test_none_mode(self):
        config = Config(
            base_url="https://api.example.com", token="x", auth_mode="none", retries=0
        )
        client, transport, _ = make_client([(200, {"data": []})], config=config)
        client.hot_list(limit=1)
        headers = transport.calls[0]["headers"]
        self.assertNotIn("Authorization", headers)
        self.assertNotIn("Cookie", headers)

    def test_invalid_auth_mode(self):
        with self.assertRaises(ValueError):
            Config(auth_mode="magic")

    def test_bearer_prefix_stripped_from_token(self):
        config = Config(base_url="https://api.example.com", token="Bearer abc")
        self.assertEqual(config.token, "abc")


class RetryTests(unittest.TestCase):
    def test_retry_on_500_then_success(self):
        config = Config(base_url="https://api.example.com", retries=2)
        client, transport, sleeps = make_client(
            [(500, {"error": "boom"}), (200, {"data": []})], config=config
        )
        self.assertEqual(client.hot_list(limit=1), [])
        self.assertEqual(len(transport.calls), 2)
        self.assertEqual(len(sleeps), 1)
        self.assertGreaterEqual(sleeps[0], 0)

    def test_retry_exhausted_raises(self):
        config = Config(base_url="https://api.example.com", retries=1)
        client, transport, _ = make_client(
            [(503, b"busy"), (503, b"busy")], config=config
        )
        with self.assertRaises(ZhihuError) as ctx:
            client.hot_list(limit=1)
        self.assertEqual(ctx.exception.status, 503)
        self.assertEqual(len(transport.calls), 2)

    def test_429_raises_rate_limit(self):
        config = Config(base_url="https://api.example.com", retries=1)
        client, _, _ = make_client([(429, b""), (429, b"")], config=config)
        with self.assertRaises(RateLimitError):
            client.hot_list(limit=1)

    def test_401_raises_auth_error_without_retry(self):
        config = Config(base_url="https://api.example.com", retries=3)
        client, transport, _ = make_client([(401, {"error": "unauthorized"})], config=config)
        with self.assertRaises(AuthError) as ctx:
            client.hot_list(limit=1)
        self.assertEqual(ctx.exception.status, 401)
        self.assertEqual(len(transport.calls), 1)
        self.assertIn("鉴权失败", str(ctx.exception))

    def test_404(self):
        client, _, _ = make_client([(404, b"")])
        with self.assertRaises(NotFoundError):
            client.answer("1")


class ResponseTests(unittest.TestCase):
    def test_empty_body(self):
        client, _, _ = make_client([(204, b"")])
        self.assertEqual(client.hot_list(limit=1), [])

    def test_invalid_json(self):
        client, _, _ = make_client([(200, b"<html>oops</html>")])
        with self.assertRaises(ZhihuError) as ctx:
            client.hot_list(limit=1)
        self.assertIn("不是合法的 JSON", str(ctx.exception))

    def test_trailing_slash_base_url(self):
        config = Config(base_url="https://api.example.com/", retries=0)
        client, transport, _ = make_client([(200, {"data": []})], config=config)
        client.hot_list(limit=1)
        self.assertTrue(transport.calls[0]["url"].startswith("https://api.example.com/api/"))

    def test_custom_path_override(self):
        config = Config(
            base_url="https://api.example.com",
            retries=0,
            paths={"hot": "/custom/hot"},
        )
        client, transport, _ = make_client([(200, {"data": []})], config=config)
        client.hot_list(limit=1)
        self.assertEqual(urlparse(transport.calls[0]["url"]).path, "/custom/hot")


class ConfigTests(unittest.TestCase):
    def test_from_env(self):
        config = Config.from_env(
            env={
                "ZHIHU_TOKEN": "abc",
                "ZHIHU_BASE_URL": "https://gateway.example.com/",
                "ZHIHU_AUTH_MODE": "header",
                "ZHIHU_AUTH_HEADER": "x-api-key",
                "ZHIHU_RETRIES": "4",
                "ZHIHU_TIMEOUT": "9",
                "ZHIHU_VERIFY_TLS": "false",
                "ZHIHU_HOT_PATH": "/v1/hot",
            }
        )
        self.assertEqual(config.token, "abc")
        self.assertEqual(config.base_url, "https://gateway.example.com")
        self.assertEqual(config.auth_mode, "header")
        self.assertEqual(config.auth_header, "x-api-key")
        self.assertEqual(config.retries, 4)
        self.assertEqual(config.timeout, 9)
        self.assertFalse(config.verify_tls)
        self.assertEqual(config.path("hot"), "/v1/hot")
        self.assertEqual(config.path("search"), "/api/v4/search_v3")

    def test_invalid_base_url(self):
        with self.assertRaises(ValueError):
            Config(base_url="ftp://example.com")


if __name__ == "__main__":
    unittest.main()
