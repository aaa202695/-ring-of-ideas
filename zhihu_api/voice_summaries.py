"""Generate and cache Liu Kanshan voice summaries with the DeepSeek API.

Only validated annual insights and theme summaries are sent to the model.
Questions, quotations, item IDs and other raw content remain local.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping

from .config import load_dotenv
from .topic_service import (
    TopicRepository,
    VOICE_SUMMARY_VERSION,
    voice_source_hash,
)

DEFAULT_BASE_URL = "https://api.deepseek.com"
DEFAULT_MODEL = "deepseek-chat"
PROMPT_VERSION = f"{VOICE_SUMMARY_VERSION}-batch"

SYSTEM_PROMPT = """\
你是“刘看山”的文案改写器，只改写输入里已经验证过的事实，不新增判断。

表达风格：
- 好奇、温和、清晰的观察者，有一点克制的冷幽默。
- 使用日常中文，不要营销腔、官腔或儿童动画腔。
- 不虚构个人经历，不说“我采访了”“我问过很多知友”。
- 年度总结 2-3 句，主题总结 1-2 句。
- 不罗列问题标题，不引用具体回答，不复述证据清单。
- 样本不足或置信度较低时，要保留不确定语气。
- 不把相关性说成因果关系，不增加输入中没有的数字或结论。

只输出合法 JSON，不要 Markdown，不要解释过程。输出结构必须严格为：
{"slug":"输入 slug","years":[{"year":2024,"voiceSummary":"年度总结","themes":[{"label":"输入中完全一致的主题名","voiceSummary":"主题总结"}]}]}
"""


def _load_environment() -> None:
    for path in (
        Path.cwd() / ".env",
        Path(__file__).resolve().parent.parent / ".env",
    ):
        if path.is_file():
            load_dotenv(path)


def _clean_summary(value: Any) -> str:
    text = " ".join(str(value or "").split())
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    return text.strip()


def _topic_payload(topic: Mapping[str, Any]) -> dict[str, Any]:
    years = []
    for layer in topic.get("layers", []):
        insight = layer.get("insight") or {}
        years.append(
            {
                "year": layer.get("year"),
                "sampleCount": layer.get("sampleCount"),
                "changeType": insight.get("changeType"),
                "headline": insight.get("headline"),
                "explanation": insight.get("explanation"),
                "tension": insight.get("tension"),
                "watch": insight.get("watch"),
                "confidence": insight.get("confidence"),
                "newTerms": [
                    term.get("term") for term in layer.get("newTerms", [])
                ],
                "fadedTerms": [
                    term.get("term") for term in layer.get("fadedTerms", [])
                ],
                "turningPoint": (
                    {
                        "title": layer["turningPoint"].get("title"),
                        "description": layer["turningPoint"].get("description"),
                    }
                    if layer.get("turningPoint")
                    else None
                ),
                "themes": [
                    {
                        "label": theme.get("label"),
                        "share": round(float(theme.get("share") or 0) * 100),
                        "summary": theme.get("summary"),
                    }
                    for theme in layer.get("themes", [])
                ],
            }
        )
    return {"slug": topic.get("slug"), "topic": topic.get("topic"), "years": years}


def _extract_json(content: str) -> dict[str, Any]:
    start = content.find("{")
    end = content.rfind("}")
    if start < 0 or end < start:
        raise ValueError("模型未返回 JSON 对象")
    payload = json.loads(content[start : end + 1])
    if not isinstance(payload, dict):
        raise ValueError("模型返回的 JSON 顶层必须是对象")
    return payload


def _call_deepseek(
    payload: Mapping[str, Any],
    *,
    api_key: str,
    base_url: str,
    model: str,
    timeout: int,
) -> tuple[dict[str, Any], dict[str, Any]]:
    request_payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            },
        ],
        "temperature": 0.25,
        "max_tokens": 8192,
        "response_format": {"type": "json_object"},
    }
    request = urllib.request.Request(
        f"{base_url.rstrip('/')}/chat/completions",
        data=json.dumps(request_payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = json.loads(response.read().decode("utf-8"))
    choices = body.get("choices") or []
    if not choices:
        raise ValueError("DeepSeek 响应缺少 choices")
    content = choices[0].get("message", {}).get("content", "")
    return _extract_json(content), body


def _validate_result(
    topic: Mapping[str, Any],
    result: Mapping[str, Any],
) -> dict[str, Any]:
    if str(result.get("slug") or "") != str(topic.get("slug") or ""):
        raise ValueError("返回的 slug 与请求不一致")

    years = topic.get("layers", [])
    result_years = result.get("years") or []
    result_by_year = {
        int(item["year"]): item
        for item in result_years
        if isinstance(item, dict) and str(item.get("year", "")).isdigit()
    }
    missing_years = [
        int(layer["year"])
        for layer in years
        if int(layer["year"]) not in result_by_year
    ]
    if missing_years:
        raise ValueError(f"缺少年份：{missing_years}")

    cleaned_years = []
    for layer in years:
        year = int(layer["year"])
        annual = result_by_year[year]
        annual_summary = _clean_summary(annual.get("voiceSummary"))
        if not 20 <= len(annual_summary) <= 240:
            raise ValueError(f"{year} 年总结长度异常")

        result_themes = {
            str(theme.get("label") or ""): _clean_summary(
                theme.get("voiceSummary")
            )
            for theme in annual.get("themes") or []
            if isinstance(theme, dict)
        }
        cleaned_themes = []
        for theme in layer.get("themes", []):
            label = str(theme.get("label") or "")
            theme_summary = result_themes.get(label, "")
            if not 4 <= len(theme_summary) <= 180:
                raise ValueError(f"{year} 年主题「{label}」总结缺失或长度异常")
            cleaned_themes.append(
                {"label": label, "voiceSummary": theme_summary}
            )
        cleaned_years.append(
            {
                "year": year,
                "voiceSummary": annual_summary,
                "themes": cleaned_themes,
            }
        )

    return {"slug": topic["slug"], "years": cleaned_years}


def _existing_entry_valid(
    entry: Mapping[str, Any],
    topic: Mapping[str, Any],
) -> bool:
    if entry.get("sourceHash") != voice_source_hash(topic):
        return False
    if entry.get("promptVersion") != PROMPT_VERSION:
        return False
    expected_years = {int(layer["year"]) for layer in topic.get("layers", [])}
    stored_years = {
        int(year["year"])
        for year in entry.get("years") or []
        if isinstance(year, dict) and str(year.get("year", "")).isdigit()
    }
    return expected_years == stored_years


def generate(
    *,
    data_dir: Path,
    slugs: list[str] | None = None,
    force: bool = False,
) -> dict[str, Any]:
    _load_environment()
    api_key = os.environ.get("DEEPSEEK_API_KEY", "").strip()
    if not api_key:
        raise ValueError("缺少 DEEPSEEK_API_KEY")
    base_url = os.environ.get("DEEPSEEK_BASE_URL", DEFAULT_BASE_URL)
    model = os.environ.get("DEEPSEEK_MODEL", DEFAULT_MODEL)
    timeout = int(os.environ.get("DEEPSEEK_TIMEOUT", "120"))

    output_path = data_dir / "voice-summaries.json"
    existing: dict[str, Any] = {}
    if output_path.is_file():
        loaded = json.loads(output_path.read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            existing = loaded
    topics_store = dict(existing.get("topics") or {})

    repository = TopicRepository(data_dir)
    selected = [
        entry["slug"]
        for entry in repository.catalog()
        if entry.get("hasRings")
        and (not slugs or entry["slug"] in set(slugs))
    ]
    prior_usage = existing.get("usage") or {}
    usage_totals = {
        key: int(prior_usage.get(key) or 0)
        for key in ("prompt_tokens", "completion_tokens", "total_tokens")
    }
    generated = 0
    skipped = 0

    for index, slug in enumerate(selected, start=1):
        topic = repository.get_topic(slug)
        current = topics_store.get(slug)
        if not force and isinstance(current, dict) and _existing_entry_valid(
            current, topic
        ):
            skipped += 1
            print(f"[{index}/{len(selected)}] skip {slug}: unchanged")
            continue

        request_payload = _topic_payload(topic)
        last_error: Exception | None = None
        for attempt in range(3):
            try:
                result, response_body = _call_deepseek(
                    request_payload,
                    api_key=api_key,
                    base_url=base_url,
                    model=model,
                    timeout=timeout,
                )
                validated = _validate_result(topic, result)
                topics_store[slug] = {
                    **validated,
                    "sourceHash": voice_source_hash(topic),
                    "promptVersion": PROMPT_VERSION,
                    "model": response_body.get("model") or model,
                    "generatedAt": datetime.now(tz=timezone.utc).isoformat(),
                }
                usage = response_body.get("usage") or {}
                for key in usage_totals:
                    usage_totals[key] += int(usage.get(key) or 0)
                generated += 1
                print(
                    f"[{index}/{len(selected)}] generated {slug}: "
                    f"{len(validated['years'])} years, "
                    f"{sum(len(year['themes']) for year in validated['years'])} themes"
                )
                last_error = None
                break
            except (
                KeyError,
                TypeError,
                ValueError,
                urllib.error.URLError,
            ) as error:
                last_error = error
                if attempt < 2:
                    time.sleep(2**attempt)
        if last_error is not None:
            print(f"[{index}/{len(selected)}] failed {slug}: {last_error}")

    document = {
        "version": 1,
        "provider": "deepseek",
        "model": model,
        "promptVersion": PROMPT_VERSION,
        "generatedAt": datetime.now(tz=timezone.utc).isoformat(),
        "usage": usage_totals,
        "topics": topics_store,
    }
    temporary = output_path.with_suffix(".json.tmp")
    temporary.write_text(
        json.dumps(document, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary.replace(output_path)
    return {
        "output": str(output_path),
        "generated": generated,
        "skipped": skipped,
        "usage": usage_totals,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=Path("rings-of-discourse-claude-local/data"),
    )
    parser.add_argument("--topic", action="append", dest="topics")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    result = generate(
        data_dir=args.data_dir.resolve(),
        slugs=args.topics,
        force=args.force,
    )
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
