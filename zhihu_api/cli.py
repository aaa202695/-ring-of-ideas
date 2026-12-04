"""命令行入口：python -m zhihu_api <hot|search|answer|article|smoke>。"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Optional

from .client import ZhihuClient
from .config import Config
from .errors import ZhihuError


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="zhihu_api",
        description="知乎 API 命令行：热榜、搜索、回答与文章详情。",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_hot = sub.add_parser("hot", help="拉取热榜")
    p_hot.add_argument("--limit", type=int, default=50, help="条数，1-100，默认 50")
    p_hot.add_argument("--json", action="store_true", help="输出 JSON")
    p_hot.add_argument("--raw", action="store_true", help="输出接口原始数据")

    p_search = sub.add_parser("search", help="综合搜索")
    p_search.add_argument("query", help="关键词")
    p_search.add_argument("--offset", type=int, default=0, help="偏移量，默认 0")
    p_search.add_argument("--limit", type=int, default=20, help="条数，1-20，默认 20")
    p_search.add_argument("--json", action="store_true", help="输出 JSON")
    p_search.add_argument("--raw", action="store_true", help="输出接口原始数据")

    p_answer = sub.add_parser("answer", help="回答详情")
    p_answer.add_argument("answer_id", help="回答 id（数字）")
    p_answer.add_argument("--json", action="store_true", help="输出 JSON")
    p_answer.add_argument("--raw", action="store_true", help="输出接口原始数据")
    p_answer.add_argument("--no-content", action="store_true", help="不打印正文")

    p_article = sub.add_parser("article", help="文章详情")
    p_article.add_argument("article_id", help="文章 id（数字）")
    p_article.add_argument("--json", action="store_true", help="输出 JSON")
    p_article.add_argument("--raw", action="store_true", help="输出接口原始数据")
    p_article.add_argument("--no-content", action="store_true", help="不打印正文")

    sub.add_parser("smoke", help="连通性自检（拉 3 条热榜）")
    return parser


def _dump_json(payload: object) -> None:
    print(json.dumps(payload, ensure_ascii=False, indent=2))


def _print_hot(items: list[dict]) -> None:
    if not items:
        print("（没有数据）")
        return
    for item in items:
        print(f"{item['rank']:>2}. {item['title']}")
        if item["heat"]:
            print(f"    热度：{item['heat']}")
        if item["url"]:
            print(f"    {item['url']}")


def _print_search(items: list[dict]) -> None:
    if not items:
        print("（没有结果）")
        return
    labels = {"answer": "回答", "article": "文章", "question": "问题"}
    for index, item in enumerate(items, start=1):
        label = labels.get(item["type"], item["type"] or "内容")
        print(f"{index:>2}. [{label}] {item['title']}")
        meta = []
        if item["author"]:
            meta.append(item["author"])
        if item["url"]:
            meta.append(item["url"])
        if meta:
            print("    " + " · ".join(meta))
        if item["excerpt"]:
            print("    " + " ".join(item["excerpt"].split())[:120])


def _print_detail(item: dict, show_content: bool) -> None:
    print(item["title"] or f"（{item['type']} {item['id']}）")
    meta = []
    if item["author"]:
        meta.append(f"作者：{item['author']}")
    meta.append(f"赞同：{item['voteup']}")
    meta.append(f"评论：{item['comments']}")
    print("    " + "    ".join(meta))
    if item["url"]:
        print("    " + item["url"])
    if show_content and item["content"]:
        print("\n" + item["content"])


def _cmd_smoke(client: ZhihuClient) -> int:
    cfg = client.config
    print(f"基地址：{cfg.base_url}")
    print(f"鉴权模式：{cfg.auth_mode}    令牌：{'已配置' if cfg.token else '未配置'}")
    try:
        items = client.hot_list(limit=3)
    except ZhihuError as exc:
        print(f"未打通：{exc}")
        print("请检查网络 / 代理 / ZHIHU_BASE_URL，以及令牌是否属于该地址对应的服务。")
        return 1
    if not items:
        print("接口可达，但没有返回热榜数据（可能被风控拦截或响应结构变化）。")
        return 1
    print(f"成功拉取 {len(items)} 条热榜：")
    for item in items:
        print(f"  {item['rank']}. {item['title']}")
    return 0


def _run(args: argparse.Namespace, client: ZhihuClient) -> int:
    if args.command == "hot":
        data = client.hot_list(limit=args.limit, raw=args.raw)
        if args.json or args.raw:
            _dump_json(data)
        else:
            _print_hot(data)
    elif args.command == "search":
        data = client.search(
            args.query, offset=args.offset, limit=args.limit, raw=args.raw
        )
        if args.json or args.raw:
            _dump_json(data)
        else:
            _print_search(data)
    elif args.command == "answer":
        data = client.answer(args.answer_id, raw=args.raw)
        if args.json or args.raw:
            _dump_json(data)
        else:
            _print_detail(data, show_content=not args.no_content)
    elif args.command == "article":
        data = client.article(args.article_id, raw=args.raw)
        if args.json or args.raw:
            _dump_json(data)
        else:
            _print_detail(data, show_content=not args.no_content)
    elif args.command == "smoke":
        return _cmd_smoke(client)
    else:  # pragma: no cover
        raise SystemExit(f"未知命令：{args.command}")
    return 0


def main(argv: Optional[list[str]] = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except (OSError, ValueError):  # pragma: no cover
                pass
    args = build_parser().parse_args(argv)
    try:
        config = Config.from_env()
    except ValueError as exc:
        print(f"配置错误：{exc}", file=sys.stderr)
        return 2
    client = ZhihuClient(config)
    try:
        return _run(args, client)
    except ZhihuError as exc:
        print(f"请求失败：{exc}", file=sys.stderr)
        if exc.status in (401, 403):
            print(
                "提示：检查 .env 中的 ZHIHU_TOKEN / ZHIHU_AUTH_MODE / "
                "ZHIHU_COOKIE 是否与令牌所属服务匹配。",
                file=sys.stderr,
            )
        return 2
    except ValueError as exc:
        print(f"参数错误：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
