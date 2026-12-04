"""后端话题汇总与 HTTP 接口测试。"""

from __future__ import annotations

import json
import socket
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from zhihu_api.client import ZhihuClient
from zhihu_api.config import Config
from zhihu_api.server import create_server
from zhihu_api.topic_service import (
    LiveTopicService,
    TopicRepository,
    _build_annual_insight,
    _term_shifts,
    _turning_point,
    voice_source_hash,
)


class FakeSearchClient:
    def __init__(self, responses: dict[str, list[dict]] | None = None) -> None:
        self.responses = responses or {}
        self.calls: list[str] = []

    def search(self, query: str, *, limit: int = 20, raw: bool = False) -> list[dict]:
        self.calls.append(query)
        return list(self.responses.get(query, []))


def write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def seed_data(root: Path) -> None:
    write_json(
        root / "queries.json",
        {
            "topics": [
                {
                    "slug": "remote-work",
                    "topic": "远程办公",
                    "range": [2024, 2025],
                    "variants": ["远程办公", "居家办公"],
                }
            ]
        },
    )
    write_json(
        root / "raw" / "remote-work" / "2024.json",
        {
            "year": 2024,
            "items": [
                {
                    "itemId": "zhihu:1",
                    "contentId": "1",
                    "title": "远程办公如何提高协作效率？",
                    "url": "https://www.zhihu.com/question/1/answer/1",
                    "author": "甲",
                    "votes": 10,
                    "comments": 2,
                    "createdAt": "2024-03-01",
                    "contentType": "Answer",
                    "authority": 4,
                    "excerpt": "远程办公需要明确协作边界，并用文档沉淀每一次讨论。",
                },
                {
                    "itemId": "zhihu:2",
                    "contentId": "2",
                    "title": "公司如何管理远程团队？",
                    "url": "https://zhuanlan.zhihu.com/p/2",
                    "author": "乙",
                    "votes": 8,
                    "comments": 1,
                    "createdAt": "2024-06-01",
                    "contentType": "Article",
                    "authority": 3,
                    "excerpt": "企业管理远程团队时，需要把目标、权限和复盘机制写清楚。",
                },
            ],
        },
    )
    write_json(
        root / "raw" / "remote-work" / "2025.json",
        {
            "year": 2025,
            "items": [
                {
                    "itemId": "zhihu:3",
                    "contentId": "3",
                    "title": "混合办公是不是新的默认制度？",
                    "url": "https://www.zhihu.com/question/3/answer/3",
                    "author": "丙",
                    "votes": 20,
                    "comments": 5,
                    "createdAt": "2025-01-01",
                    "contentType": "Answer",
                    "authority": 4,
                    "excerpt": "混合办公正在成为很多公司的默认安排，员工也更关注生活平衡。",
                }
            ],
        },
    )
    write_json(
        root / "raw" / "remote-work" / "stats.json",
        {
            "totals": {
                "queries": 4,
                "recalled": 3,
            }
        },
    )


class RepositoryTests(unittest.TestCase):
    def test_raw_data_is_preferred_over_mock_curated_file(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            seed_data(root)
            write_json(
                root / "topics" / "remote-work.json",
                {
                    "slug": "remote-work",
                    "topic": "远程办公",
                    "range": [2024, 2025],
                    "layers": [],
                    "isMock": True,
                },
            )
            topic = TopicRepository(root).get_topic("remote-work")
            self.assertFalse(topic["isMock"])
            self.assertEqual([layer["year"] for layer in topic["layers"]], [2024, 2025])
            self.assertEqual(topic["layers"][0]["sampleCount"], 2)
            self.assertTrue(topic["layers"][0]["quotes"])
            self.assertTrue(topic["layers"][0]["questions"])
            self.assertEqual(
                topic["layers"][0]["questions"][0]["contentType"],
                "Answer",
            )
            self.assertEqual(
                topic["layers"][0]["quotes"][0]["contentType"],
                "Answer",
            )
            self.assertEqual(topic["method"]["queries"], 4)
            question_groups = [
                group
                for theme in topic["layers"][0]["themes"]
                for group in theme["questionGroups"]
            ]
            grouped_quote_ids = {
                quote["itemId"]
                for group in question_groups
                for quote in group["quotes"]
            }
            theme_quote_ids = {
                quote["itemId"]
                for theme in topic["layers"][0]["themes"]
                for quote in theme["quotes"]
            }
            self.assertTrue(theme_quote_ids)
            self.assertTrue(theme_quote_ids.issubset(grouped_quote_ids))
            self.assertIn("insight", topic["layers"][0])
            self.assertNotIn(
                "远程办公如何提高协作效率？",
                topic["layers"][0]["insight"]["explanation"],
            )
            self.assertEqual(
                topic["layers"][1]["insight"]["changeType"],
                "insufficient",
            )
            self.assertEqual(topic["layers"][0]["newTerms"], [])
            self.assertEqual(topic["layers"][0]["fadedTerms"], [])

    def test_turning_point_triggers_at_ten_percentage_points(self) -> None:
        previous = {
            "year": 2024,
            "themes": [
                {"label": "旧主题", "share": 0.40, "itemIds": ["old"]},
                {"label": "新主题", "share": 0.25, "itemIds": ["new-1"]},
            ],
        }
        current = {
            "year": 2025,
            "themes": [
                {"label": "旧主题", "share": 0.30, "itemIds": ["old"]},
                {"label": "新主题", "share": 0.50, "itemIds": ["new-2"]},
            ],
        }
        turning = _turning_point(previous, current)
        self.assertIsNotNone(turning)
        self.assertEqual(turning["prevYear"], 2024)
        self.assertEqual(turning["title"], "主题重心从「旧主题」转向「新主题」")

    def test_catalog_marks_raw_topics_ready(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            seed_data(root)
            catalog = TopicRepository(root).catalog()
            self.assertEqual(len(catalog), 1)
            self.assertTrue(catalog[0]["hasRings"])
            self.assertEqual(catalog[0]["source"], "raw")

    def test_term_shifts_find_emerging_and_fading_keywords(self) -> None:
        previous_items = [
            {
                "itemId": f"old-{index}",
                "title": "居家办公如何安排",
                "excerpt": "居家办公需要稳定边界。",
            }
            for index in range(8)
        ]
        current_items = [
            {
                "itemId": f"new-{index}",
                "title": "混合办公成为制度",
                "excerpt": "混合办公需要明确到岗天数。",
            }
            for index in range(8)
        ]

        new_terms, faded_terms = _term_shifts(
            "remote-work", previous_items, current_items
        )

        self.assertIn("混合", {term["term"] for term in new_terms})
        self.assertIn("居家", {term["term"] for term in faded_terms})
        self.assertTrue(all(term["itemIds"] for term in new_terms))
        self.assertTrue(all(term["itemIds"] for term in faded_terms))

    def test_annual_insight_has_evidence_and_watch_signal(self) -> None:
        previous = {
            "year": 2024,
            "sampleCount": 10,
            "themes": [
                {
                    "label": "旧主题",
                    "share": 0.6,
                    "itemIds": ["old-1", "old-2"],
                }
            ],
        }
        current = {
            "year": 2025,
            "sampleCount": 20,
            "themes": [
                {
                    "label": "新主题",
                    "share": 0.75,
                    "summary": "新主题进入讨论中心。",
                    "itemIds": ["new-1", "new-2", "new-3", "new-4"],
                }
            ],
            "newTerms": [
                {
                    "term": "新变量",
                    "why": "本年开始集中出现。",
                    "itemIds": ["new-5"],
                }
            ],
            "fadedTerms": [],
            "turningPoint": None,
        }

        insight = _build_annual_insight(current, previous)

        self.assertEqual(insight["changeType"], "shift")
        self.assertEqual(insight["confidence"], "high")
        self.assertIn("新变量", insight["watch"])
        self.assertEqual(
            set(insight["evidenceIds"]),
            {"new-1", "new-2", "new-3", "new-4", "new-5"},
        )

    def test_annual_insight_rejects_low_sample_baseline(self) -> None:
        previous = {
            "year": 2024,
            "sampleCount": 3,
            "themes": [
                {
                    "label": "旧主题",
                    "share": 1.0,
                    "itemIds": ["old-1"],
                }
            ],
        }
        current = {
            "year": 2025,
            "sampleCount": 20,
            "themes": [
                {
                    "label": "新主题",
                    "share": 0.75,
                    "summary": "新主题进入讨论中心。",
                    "itemIds": ["new-1", "new-2", "new-3", "new-4"],
                }
            ],
            "newTerms": [],
            "fadedTerms": [],
            "turningPoint": None,
        }

        insight = _build_annual_insight(current, previous)

        self.assertEqual(insight["changeType"], "insufficient")
        self.assertEqual(insight["confidence"], "low")
        self.assertIn("上一年仅有 3 条", insight["explanation"])

    def test_voice_summaries_attach_only_for_matching_source(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            seed_data(root)
            core_topic = TopicRepository(root).get_topic("remote-work")
            source_hash = voice_source_hash(core_topic)
            first_year = core_topic["layers"][0]
            first_theme = first_year["themes"][0]
            write_json(
                root / "voice-summaries.json",
                {
                    "version": 1,
                    "topics": {
                        "remote-work": {
                            "sourceHash": source_hash,
                            "years": [
                                {
                                    "year": first_year["year"],
                                    "voiceSummary": "这是年度口吻总结。",
                                    "themes": [
                                        {
                                            "label": first_theme["label"],
                                            "voiceSummary": "这是主题口吻总结。",
                                        }
                                    ],
                                }
                            ],
                        }
                    },
                },
            )

            topic = TopicRepository(root).get_topic("remote-work")

            self.assertEqual(
                topic["layers"][0]["voiceSummary"],
                "这是年度口吻总结。",
            )
            self.assertEqual(
                topic["layers"][0]["themes"][0]["voiceSummary"],
                "这是主题口吻总结。",
            )

            document = json.loads(
                (root / "voice-summaries.json").read_text(encoding="utf-8")
            )
            document["topics"]["remote-work"]["sourceHash"] = "stale"
            write_json(root / "voice-summaries.json", document)
            stale_topic = TopicRepository(root).get_topic("remote-work")
            self.assertNotIn("voiceSummary", stale_topic["layers"][0])


class LiveServiceTests(unittest.TestCase):
    def test_live_topic_groups_by_publish_date_and_deduplicates(self) -> None:
        client = FakeSearchClient(
            {
                "远程办公 2026": [
                    {
                        "id": 1,
                        "title": "远程办公的新变化",
                        "url": "https://zhihu.com/q/1",
                        "author": "甲",
                        "votes": 3,
                        "comments": 1,
                        "created": 1767225600,
                        "type": "answer",
                        "excerpt": "这是足够长的可回溯讨论正文，用来说明远程办公的新变化。",
                    }
                ],
                "远程办公 2025": [
                    {
                        "id": 1,
                        "title": "远程办公的新变化",
                        "url": "https://zhihu.com/q/1",
                        "author": "甲",
                        "votes": 3,
                        "comments": 1,
                        "created": 1767225600,
                        "type": "answer",
                        "excerpt": "这是足够长的可回溯讨论正文，用来说明远程办公的新变化。",
                    }
                ],
            }
        )
        service = LiveTopicService(
            client,  # type: ignore[arg-type]
            sleep=lambda _: None,
            request_interval=0,
            now_year=2026,
        )
        result = service.get("远程办公", years=2, limit=10)
        self.assertEqual(len(result.topic["layers"]), 1)
        self.assertEqual(result.topic["layers"][0]["year"], 2026)
        self.assertEqual(len(client.calls), 2)

    def test_empty_query_rejected(self) -> None:
        service = LiveTopicService(
            FakeSearchClient(),  # type: ignore[arg-type]
            sleep=lambda _: None,
            request_interval=0,
        )
        with self.assertRaises(ValueError):
            service.get("   ")


class OpenPlatformSearchTests(unittest.TestCase):
    def test_open_platform_protocol_is_used(self) -> None:
        calls = []

        def transport(method, url, headers, timeout):
            calls.append(
                {
                    "method": method,
                    "url": url,
                    "headers": dict(headers),
                    "timeout": timeout,
                }
            )
            return (
                200,
                {"Content-Type": "application/json"},
                json.dumps(
                    {
                        "Code": 0,
                        "Data": [
                            {
                                "ContentID": "123",
                                "ContentType": "Answer",
                                "Title": "如何理解远程办公？",
                                "Url": "https://www.zhihu.com/question/1/answer/123",
                                "AuthorName": "甲",
                                "ContentText": "远程办公需要清楚的目标与协作边界。",
                                "VoteUpCount": 7,
                                "CommentCount": 2,
                                "CreateTime": "2026-01-02",
                            }
                        ],
                    },
                    ensure_ascii=False,
                ).encode("utf-8"),
            )

        client = ZhihuClient(
            Config(
                base_url="https://developer.zhihu.com",
                token="secret",
                retries=0,
            ),
            transport=transport,
        )
        items = client.search("远程办公", limit=5)

        parsed = urlparse(calls[0]["url"])
        query = parse_qs(parsed.query)
        self.assertEqual(parsed.path, "/api/v1/content/zhihu_search")
        self.assertEqual(query["Query"], ["远程办公"])
        self.assertEqual(query["Count"], ["5"])
        self.assertEqual(calls[0]["headers"]["Authorization"], "Bearer secret")
        self.assertIn("X-Request-Timestamp", calls[0]["headers"])
        self.assertEqual(items[0]["type"], "answer")
        self.assertEqual(items[0]["title"], "如何理解远程办公？")
        self.assertEqual(items[0]["created"], "2026-01-02")


class HttpApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        seed_data(root)
        client = ZhihuClient(
            Config(base_url="https://api.example.com", token="token", retries=0)
        )
        self.server = create_server(
            "127.0.0.1",
            0,
            data_dir=root,
            client=client,
            allow_origins=("*",),
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        host, port = self.server.server_address
        self.base_url = f"http://{host}:{port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()

    def get_json(self, path: str) -> tuple[int, dict]:
        request = urllib.request.Request(self.base_url + path)
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, json.loads(response.read().decode("utf-8"))

    def test_health_catalog_and_topic(self) -> None:
        status, health = self.get_json("/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(health["status"], "ok")
        self.assertTrue(health["authConfigured"])

        status, catalog = self.get_json("/api/catalog")
        self.assertEqual(status, 200)
        self.assertEqual(catalog["topics"][0]["slug"], "remote-work")

        status, topic = self.get_json("/api/topics/remote-work")
        self.assertEqual(status, 200)
        self.assertEqual(topic["slug"], "remote-work")
        self.assertFalse(topic["isMock"])

    def test_missing_topic_returns_404(self) -> None:
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.get_json("/api/topics/not-found")
        self.assertEqual(ctx.exception.code, 404)


if __name__ == "__main__":
    unittest.main()
