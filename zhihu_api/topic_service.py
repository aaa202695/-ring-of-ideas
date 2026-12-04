"""把采集数据整理成前端可直接消费的话题与年轮结构。"""

from __future__ import annotations

import json
import hashlib
import re
import threading
import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping, Optional, Sequence

from .client import ZhihuClient
from .errors import ZhihuError

THEME_COLORS = ("#2F6F6B", "#8A6D3B", "#5B6C8F", "#9C4A4A", "#6E7F4E")
TURNING_POINT_MIN_SHARE_DELTA = 0.10
TERMS_MIN_OCCURRENCES = 2
INSIGHT_LOW_SAMPLE = 8
VOICE_SUMMARY_VERSION = "kanshan-v1"

THEME_RULES: dict[str, tuple[tuple[str, tuple[str, ...]], ...]] = {
    "remote-work": (
        ("工作方式", ("远程", "居家", "在家", "线上", "混合", "坐班", "办公")),
        ("协作工具", ("会议", "协作", "工具", "软件", "文档", "效率")),
        ("企业与制度", ("公司", "企业", "老板", "员工", "制度", "管理", "绩效")),
        ("通勤与生活", ("通勤", "自由", "家庭", "生活", "平衡", "旅游")),
    ),
    "civil-service": (
        ("备考经验", ("备考", "复习", "刷题", "笔试", "面试", "上岸")),
        ("岗位与竞争", ("岗位", "报名", "竞争", "比例", "应届", "专业")),
        ("体制与稳定", ("体制", "稳定", "编制", "铁饭碗", "机关", "事业编")),
        ("待遇与发展", ("工资", "待遇", "晋升", "发展", "收入", "福利")),
    ),
    "graduate-exam": (
        ("备考经验", ("备考", "复习", "刷题", "初试", "复试", "上岸")),
        ("择校与专业", ("择校", "专业", "学校", "跨考", "导师", "调剂")),
        ("学历与就业", ("学历", "就业", "找工作", "读研", "本科", "就业率")),
        ("竞争与心态", ("竞争", "内卷", "焦虑", "报名", "失败", "坚持")),
    ),
    "prepared-dish": (
        ("消费与体验", ("好吃", "难吃", "价格", "口味", "餐厅", "外卖")),
        ("行业与标准", ("行业", "标准", "产业", "企业", "供应链", "监管")),
        ("食品安全", ("安全", "添加剂", "防腐", "健康", "营养", "卫生")),
        ("家庭与便利", ("方便", "省时", "家庭", "做饭", "厨房", "懒人")),
    ),
    "camping": (
        ("装备攻略", ("装备", "帐篷", "天幕", "睡袋", "炉具", "攻略")),
        ("户外体验", ("营地", "露营", "户外", "野餐", "风景", "体验")),
        ("消费与费用", ("价格", "收费", "预算", "消费", "装备", "成本")),
        ("行业与趋势", ("市场", "行业", "趋势", "精致露营", "营地", "旅游")),
    ),
    "new-energy-vehicle": (
        ("购车选择", ("买车", "车型", "品牌", "预算", "推荐", "对比")),
        ("续航与补能", ("续航", "充电", "电池", "换电", "能耗", "补能")),
        ("智能化", ("智能", "智驾", "辅助驾驶", "车机", "自动驾驶", "座舱")),
        ("价格与政策", ("价格", "降价", "补贴", "政策", "购置税", "保险")),
    ),
    "ai-coding": (
        ("工具实践", ("copilot", "cursor", "工具", "代码", "编程", "插件")),
        ("效率变化", ("效率", "提效", "自动化", "节省", "速度", "开发")),
        ("技能与职业", ("程序员", "岗位", "职业", "技能", "工程师", "替代")),
        ("风险与争议", ("风险", "错误", "安全", "版权", "幻觉", "争议")),
    ),
    "fitness": (
        ("训练方法", ("训练", "动作", "计划", "力量", "有氧", "拉伸")),
        ("减脂增肌", ("减脂", "增肌", "体重", "体脂", "热量", "蛋白")),
        ("健身消费", ("健身房", "私教", "课程", "装备", "补剂", "价格")),
        ("健康生活", ("健康", "饮食", "睡眠", "习惯", "身体", "生活")),
    ),
}

FALLBACK_THEMES = (
    ("回答讨论", ("answer",)),
    ("文章记录", ("article",)),
    ("其他讨论", ()),
)


def _json_file(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _as_int(value: Any, default: int = 0) -> int:
    try:
        return max(0, int(float(value)))
    except (TypeError, ValueError):
        return default


def _clean_text(value: Any) -> str:
    return " ".join(str(value or "").split())


def _published_year(value: Any) -> int | None:
    if isinstance(value, (int, float)) and value > 0:
        stamp = float(value)
        if stamp > 10_000_000_000:
            stamp /= 1000
        try:
            return datetime.fromtimestamp(stamp, tz=timezone.utc).year
        except (OverflowError, OSError, ValueError):
            return None
    text = str(value or "").strip()
    matched = re.match(r"^(\d{4})[-/年]", text)
    return int(matched.group(1)) if matched else None


def _iso_date(value: Any) -> str:
    if isinstance(value, (int, float)) and value > 0:
        stamp = float(value)
        if stamp > 10_000_000_000:
            stamp /= 1000
        try:
            return datetime.fromtimestamp(stamp, tz=timezone.utc).strftime("%Y-%m-%d")
        except (OverflowError, OSError, ValueError):
            return ""
    text = str(value or "").strip()
    matched = re.match(r"^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})", text)
    if matched:
        return f"{matched.group(1)}-{matched.group(2).zfill(2)}-{matched.group(3).zfill(2)}"
    return ""


def _normalize_raw_item(item: Mapping[str, Any]) -> dict[str, Any] | None:
    content_id = str(item.get("ContentID") or item.get("ContentId") or item.get("id") or "")
    title = _clean_text(item.get("Title") or item.get("title"))
    content = _clean_text(
        item.get("ContentText") or item.get("content") or item.get("excerpt")
    )
    url = _clean_text(item.get("Url") or item.get("url"))
    if not (content_id or url):
        return None
    if not title:
        title = content[:72]
    safe_id = content_id or url
    item_id = str(item.get("itemId") or f"zhihu:{safe_id}")
    return {
        "itemId": item_id,
        "contentId": str(item.get("contentId") or safe_id),
        "title": title,
        "url": url,
        "author": _clean_text(item.get("AuthorName") or item.get("author")),
        "votes": _as_int(item.get("VoteUpCount") or item.get("votes")),
        "comments": _as_int(item.get("CommentCount") or item.get("comments")),
        "createdAt": _iso_date(
            item.get("CreateTime")
            or item.get("createdAt")
            or item.get("created")
            or item.get("created_time")
        ),
        "contentType": _clean_text(
            item.get("ContentType") or item.get("contentType") or item.get("type")
        ),
        "authority": _as_int(item.get("AuthorityLevel") or item.get("authority")),
        "excerpt": content[:200],
    }


def _theme_for_item(slug: str, item: Mapping[str, Any]) -> str:
    text = f"{item.get('title', '')}\n{item.get('excerpt', '')}".lower()
    rules = THEME_RULES.get(slug)
    if not rules:
        kind = str(item.get("contentType") or "").lower()
        if "answer" in kind:
            return "回答讨论"
        if "article" in kind:
            return "文章记录"
        return "其他讨论"

    scores: list[tuple[int, int, str]] = []
    for index, (label, words) in enumerate(rules):
        score = sum(max(1, text.count(word.lower())) for word in words if word.lower() in text)
        scores.append((score, -index, label))
    best = max(scores)
    return best[2] if best[0] > 0 else "其他讨论"


def _item_text(item: Mapping[str, Any]) -> str:
    return f"{item.get('title', '')}\n{item.get('excerpt', '')}".lower()


def _theme_rule_words(slug: str, label: str) -> tuple[str, ...]:
    for rule_label, words in THEME_RULES.get(slug, ()):
        if rule_label == label:
            return words
    return ()


def _matched_theme_keywords(
    slug: str,
    label: str,
    items: Iterable[Mapping[str, Any]],
    *,
    limit: int = 3,
) -> list[str]:
    item_list = list(items)
    counts: list[tuple[int, int, str]] = []
    for index, word in enumerate(_theme_rule_words(slug, label)):
        count = sum(1 for item in item_list if word.lower() in _item_text(item))
        if count:
            counts.append((count, -index, word))
    counts.sort(reverse=True)
    return [word for _, _, word in counts[:limit]]


def _theme_summary(
    slug: str,
    label: str,
    year: int,
    theme_items: list[dict[str, Any]],
    share: float,
) -> str:
    keywords = _matched_theme_keywords(slug, label, theme_items)
    keyword_text = "、".join(f"「{word}」" for word in keywords)
    sample_text = (
        f"{year} 年，{len(theme_items)} 条讨论归入「{label}」，占本层样本 "
        f"{round(share * 100)}%"
    )
    if keyword_text:
        return f"{sample_text}，主要涉及{keyword_text}。"
    return f"{sample_text}。"


def _build_theme_layer(
    slug: str,
    year: int,
    items: list[dict[str, Any]],
    palette: list[str],
) -> dict[str, Any]:
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in items:
        grouped[_theme_for_item(slug, item)].append(item)

    total = max(1, len(items))
    themes = []
    for index, (label, theme_items) in enumerate(
        sorted(grouped.items(), key=lambda pair: len(pair[1]), reverse=True)
    ):
        share = len(theme_items) / total
        question_groups = _build_question_groups(theme_items)
        themes.append(
            {
                "label": label,
                "share": round(share, 4),
                "summary": _theme_summary(
                    slug, label, year, theme_items, share
                ),
                "itemIds": [item["itemId"] for item in theme_items],
                "color": palette[index % len(palette)],
                "questions": _choose_questions(theme_items),
                "quotes": _choose_quotes(theme_items),
                "questionGroups": question_groups,
            }
        )
    return {"year": year, "sampleCount": len(items), "themes": themes}


def _choose_quotes(
    items: Iterable[dict[str, Any]],
    *,
    limit: int = 5,
) -> list[dict[str, Any]]:
    quotes = []
    seen_urls: set[str] = set()
    for item in sorted(items, key=lambda entry: entry.get("votes", 0), reverse=True):
        text = _clean_text(item.get("excerpt"))
        url = _clean_text(item.get("url"))
        if len(text) < 20 or not url or url in seen_urls:
            continue
        seen_urls.add(url)
        quotes.append(
            {
                "title": item.get("title") or "知乎原文",
                "text": text[:120],
                "author": item.get("author") or "知乎用户",
                "votes": item.get("votes", 0),
                "date": item.get("createdAt") or "",
                "url": url,
                "itemId": item.get("itemId") or url,
                "contentType": item.get("contentType") or "",
            }
        )
        if len(quotes) >= limit:
            break
    return quotes


def _question_key(item: Mapping[str, Any]) -> str:
    matched = re.search(r"/question/(\d+)", str(item.get("url") or ""))
    if matched:
        return f"question:{matched.group(1)}"
    return f"item:{item.get('itemId') or item.get('url')}"


def _build_question_groups(
    items: Iterable[dict[str, Any]],
) -> list[dict[str, Any]]:
    """先按知乎问题 ID 归类原文，再生成代表问题及其原文。"""
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in items:
        grouped[_question_key(item)].append(item)

    ordered_groups = sorted(
        grouped.values(),
        key=lambda group: max((item.get("votes", 0) for item in group), default=0),
        reverse=True,
    )
    result = []
    for group in ordered_groups[:5]:
        representative = max(
            group,
            key=lambda item: item.get("votes", 0),
        )
        title = _clean_text(representative.get("title"))
        url = _clean_text(representative.get("url"))
        if not title or not url:
            continue
        result.append(
            {
                "title": title[:160],
                "url": url,
                "votes": representative.get("votes", 0),
                "itemId": representative.get("itemId") or url,
                "contentType": representative.get("contentType") or "",
                "quotes": _choose_quotes(group, limit=3),
            }
        )
    return result


def _choose_questions(items: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    questions = []
    for item in sorted(items, key=lambda entry: entry.get("votes", 0), reverse=True):
        title = _clean_text(item.get("title"))
        url = _clean_text(item.get("url"))
        if title and url:
            questions.append(
                {
                    "title": title[:160],
                    "url": url,
                    "votes": item.get("votes", 0),
                    "itemId": item.get("itemId") or url,
                    "contentType": item.get("contentType") or "",
                }
            )
        if len(questions) >= 3:
            break
    return questions


def _term_threshold(sample_count: int) -> int:
    return max(TERMS_MIN_OCCURRENCES, (sample_count + 11) // 12)


def _term_vocabulary(
    slug: str,
    item_groups: Iterable[Iterable[Mapping[str, Any]]],
) -> dict[str, str]:
    vocabulary: dict[str, str] = {}
    for _, words in THEME_RULES.get(slug, ()):
        for word in words:
            normalized = word.casefold()
            if len(normalized) >= 2:
                vocabulary.setdefault(normalized, word)
    for items in item_groups:
        for item in items:
            for token in re.findall(
                r"[A-Za-z][A-Za-z0-9.+#-]{1,24}",
                f"{item.get('title', '')}\n{item.get('excerpt', '')}",
            ):
                normalized = token.casefold()
                if normalized not in {"http", "https", "www"}:
                    vocabulary.setdefault(normalized, token)
    return vocabulary


def _term_occurrences(
    items: list[dict[str, Any]],
    vocabulary: Mapping[str, str],
) -> dict[str, list[str]]:
    occurrences: dict[str, list[str]] = defaultdict(list)
    for normalized, _ in vocabulary.items():
        if re.fullmatch(r"[a-z0-9.+#-]+", normalized):
            pattern = re.compile(
                rf"(?<![a-z0-9]){re.escape(normalized)}(?![a-z0-9])"
            )
        else:
            pattern = None
        for item in items:
            text = _item_text(item)
            matched = bool(pattern.search(text)) if pattern else normalized in text
            if matched:
                occurrences[normalized].append(str(item["itemId"]))
    return occurrences


def _term_shifts(
    slug: str,
    previous_items: list[dict[str, Any]],
    current_items: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    if min(len(previous_items), len(current_items)) < INSIGHT_LOW_SAMPLE:
        return [], []

    vocabulary = _term_vocabulary(slug, (previous_items, current_items))
    previous_occurrences = _term_occurrences(previous_items, vocabulary)
    current_occurrences = _term_occurrences(current_items, vocabulary)
    previous_threshold = _term_threshold(len(previous_items))
    current_threshold = _term_threshold(len(current_items))

    emerging = sorted(
        (
            key
            for key in vocabulary
            if len(current_occurrences.get(key, [])) >= current_threshold
            and not previous_occurrences.get(key)
        ),
        key=lambda key: (-len(current_occurrences[key]), -len(key), key),
    )[:2]
    fading = sorted(
        (
            key
            for key in vocabulary
            if len(previous_occurrences.get(key, [])) >= previous_threshold
            and not current_occurrences.get(key)
        ),
        key=lambda key: (-len(previous_occurrences[key]), -len(key), key),
    )[:2]

    new_terms = [
        {
            "term": vocabulary[key],
            "why": (
                f"本年在 {len(current_occurrences[key])} 条讨论中出现，"
                "上一年未形成同类命中。"
            ),
            "itemIds": current_occurrences[key][:8],
        }
        for key in emerging
    ]
    faded_terms = [
        {
            "term": vocabulary[key],
            "why": (
                f"上一年有 {len(previous_occurrences[key])} 条讨论提及，"
                "本年未再形成同类命中。"
            ),
            "itemIds": previous_occurrences[key][:8],
        }
        for key in fading
    ]
    return new_terms, faded_terms


def _build_annual_insight(
    layer: Mapping[str, Any],
    previous: Mapping[str, Any] | None,
) -> dict[str, Any]:
    themes = list(layer.get("themes") or [])
    dominant = max(themes, key=lambda theme: theme["share"]) if themes else None
    previous_dominant = None
    if previous and previous.get("themes"):
        previous_dominant = max(
            previous["themes"], key=lambda theme: theme["share"]
        )

    sample_count = int(layer.get("sampleCount") or 0)
    turning = layer.get("turningPoint")
    new_terms = list(layer.get("newTerms") or [])
    faded_terms = list(layer.get("fadedTerms") or [])
    previous_sample_count = (
        int(previous.get("sampleCount") or 0) if previous else None
    )
    sample_ratio = None
    if previous and previous.get("sampleCount"):
        sample_ratio = (
            sample_count - int(previous["sampleCount"])
        ) / max(1, int(previous["sampleCount"]))

    baseline_insufficient = (
        previous_sample_count is not None
        and previous_sample_count < INSIGHT_LOW_SAMPLE
    )
    if (
        sample_count < INSIGHT_LOW_SAMPLE
        or baseline_insufficient
        or dominant is None
    ):
        change_type = "insufficient"
    elif turning:
        change_type = "turn"
    elif previous_dominant and dominant["label"] != previous_dominant["label"]:
        change_type = "shift"
    elif new_terms:
        change_type = "new_variable"
    elif sample_ratio is not None and sample_ratio <= -0.15:
        change_type = "decline"
    else:
        change_type = "continuation"

    if dominant is None:
        headline = f"{layer.get('year')} 年样本不足，暂不形成变化判断"
    elif change_type == "insufficient":
        headline = f"{layer.get('year')} 年样本有限，暂难判断长期趋势"
    elif turning:
        headline = str(turning["title"])
    elif change_type == "shift" and previous_dominant:
        headline = (
            f"讨论重心从「{previous_dominant['label']}」"
            f"转向「{dominant['label']}」"
        )
    elif new_terms:
        headline = f"「{new_terms[0]['term']}」进入讨论视野"
    elif change_type == "decline":
        headline = f"「{dominant['label']}」讨论明显收缩"
    else:
        headline = f"「{dominant['label']}」仍是讨论主线"

    explanation_parts: list[str] = []
    if dominant:
        explanation_parts.append(str(dominant["summary"]))
    if turning:
        explanation_parts.append(
            f"转折点「{turning['title']}」：{turning['description']}"
        )
    elif new_terms or faded_terms:
        term_parts = []
        if new_terms:
            term_parts.append(
                "新词"
                + "、".join(f"「{term['term']}」" for term in new_terms)
                + "进入讨论"
            )
        if faded_terms:
            term_parts.append(
                "、".join(f"「{term['term']}」" for term in faded_terms)
                + "等说法退场"
            )
        explanation_parts.append("，而".join(term_parts) + "。")
    if sample_count < INSIGHT_LOW_SAMPLE:
        explanation_parts.append(
            f"全年仅有 {sample_count} 条有效样本，这一判断的稳定性有限。"
        )
    elif baseline_insufficient:
        explanation_parts.append(
            f"上一年仅有 {previous_sample_count} 条有效样本，"
            "同比变化只适合作为方向提示。"
        )
    elif sample_ratio is not None and sample_ratio <= -0.15:
        explanation_parts.append(
            "相关样本较上年明显收缩，这一变化更适合作为方向信号。"
        )

    evidence_ids: list[str] = []
    if dominant:
        evidence_ids.extend(dominant.get("itemIds") or [])
    if turning:
        evidence_ids.extend(turning.get("itemIds") or [])
    for term in new_terms:
        evidence_ids.extend(term.get("itemIds") or [])
    unique_evidence_ids = list(dict.fromkeys(str(item_id) for item_id in evidence_ids))

    if (
        sample_count >= 20
        and not baseline_insufficient
        and len(unique_evidence_ids) >= 5
    ):
        confidence = "high"
    elif (
        sample_count >= INSIGHT_LOW_SAMPLE
        and not baseline_insufficient
        and len(unique_evidence_ids) >= 3
    ):
        confidence = "medium"
    else:
        confidence = "low"

    return {
        "changeType": change_type,
        "headline": headline,
        "explanation": "".join(explanation_parts),
        "tension": turning["title"] if turning else None,
        "watch": (
            f"观察「{new_terms[0]['term']}」是否在后续年份持续出现"
            if new_terms
            else None
        ),
        "evidenceIds": unique_evidence_ids[:12],
        "confidence": confidence,
    }


def _turning_point(previous: Mapping[str, Any], current: Mapping[str, Any]) -> dict[str, Any] | None:
    if (
        int(previous.get("sampleCount", INSIGHT_LOW_SAMPLE)) < INSIGHT_LOW_SAMPLE
        or int(current.get("sampleCount", INSIGHT_LOW_SAMPLE)) < INSIGHT_LOW_SAMPLE
    ):
        return None
    previous_themes = previous.get("themes") or []
    current_themes = current.get("themes") or []
    if not previous_themes or not current_themes:
        return None
    prev_top = max(previous_themes, key=lambda theme: theme["share"])
    curr_top = max(current_themes, key=lambda theme: theme["share"])
    delta = round(abs(curr_top["share"] - prev_top["share"]), 6)
    if (
        prev_top["label"] == curr_top["label"]
        or delta < TURNING_POINT_MIN_SHARE_DELTA
    ):
        return None
    return {
        "title": f"主题重心从「{prev_top['label']}」转向「{curr_top['label']}」",
        "description": (
            f"与 {previous['year']} 年相比，「{prev_top['label']}」占比由 "
            f"{round(prev_top['share'] * 100)}% 变为 "
            f"{round(curr_top['share'] * 100)}%，"
            f"「{curr_top['label']}」成为本层最大主题。"
        ),
        "prevYear": previous["year"],
        "itemIds": list(curr_top.get("itemIds") or [])[:8],
    }


def build_topic_from_raw(
    slug: str,
    meta: Mapping[str, Any],
    raw_layers: Sequence[tuple[int, list[dict[str, Any]]]],
    stats: Optional[Mapping[str, Any]] = None,
) -> dict[str, Any]:
    palette = list(THEME_COLORS)
    theme_names: list[str] = []
    for _, items in raw_layers:
        for item in items:
            label = _theme_for_item(slug, item)
            if label not in theme_names:
                theme_names.append(label)

    layers = []
    previous: dict[str, Any] | None = None
    previous_items: list[dict[str, Any]] | None = None
    for year, items in raw_layers:
        if not items:
            continue
        layer = _build_theme_layer(slug, year, items, palette)
        if previous_items is None:
            layer["newTerms"] = []
            layer["fadedTerms"] = []
        else:
            new_terms, faded_terms = _term_shifts(
                slug, previous_items, items
            )
            layer["newTerms"] = new_terms
            layer["fadedTerms"] = faded_terms
        layer["turningPoint"] = _turning_point(previous, layer) if previous else None
        layer["insight"] = _build_annual_insight(layer, previous)
        layer["questions"] = _choose_questions(items)
        layer["quotes"] = _choose_quotes(items)
        layers.append(layer)
        previous = layer
        previous_items = items

    if not layers:
        raise ValueError(f"话题 {slug} 没有可用条目")

    years = [layer["year"] for layer in layers]
    total = sum(layer["sampleCount"] for layer in layers)
    totals = (stats or {}).get("totals") or {}
    theme_palette = {
        name: palette[index % len(palette)] for index, name in enumerate(theme_names)
    }
    return {
        "slug": slug,
        "topic": meta.get("topic") or slug,
        "range": [min(years), max(years)],
        "summary": (
            f"{min(years)}–{max(years)} 年共汇总 {total} 条可回溯讨论，"
            f"按标题与摘录中的关键词分为 {len(theme_palette)} 类；"
            "每段主题说明都对应本层原始条目。"
        ),
        "themePalette": theme_palette,
        "layers": layers,
        "method": {
            "queries": _as_int(totals.get("queries")),
            "recalled": _as_int(totals.get("recalled"), total),
            "selected": total,
            "note": (
                "由后端从 data/raw 下的真实采集条目动态汇总。"
                "主题为关键词分类，新词与转折判断仅在数据满足规则时生成。"
            ),
        },
        "isMock": False,
        "provenance": {
            "source": "data/raw",
            "analysis": "keyword",
            "generatedAt": datetime.now(tz=timezone.utc).isoformat(),
        },
    }


def voice_source_hash(topic: Mapping[str, Any]) -> str:
    source = {
        "version": VOICE_SUMMARY_VERSION,
        "topic": topic.get("topic"),
        "layers": [
            {
                "year": layer.get("year"),
                "sampleCount": layer.get("sampleCount"),
                "insight": layer.get("insight"),
                "newTerms": [
                    {"term": term.get("term"), "why": term.get("why")}
                    for term in layer.get("newTerms", [])
                ],
                "fadedTerms": [
                    {"term": term.get("term"), "why": term.get("why")}
                    for term in layer.get("fadedTerms", [])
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
                        "share": theme.get("share"),
                        "summary": theme.get("summary"),
                    }
                    for theme in layer.get("themes", [])
                ],
            }
            for layer in topic.get("layers", [])
        ],
    }
    encoded = json.dumps(
        source,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _clear_voice_summaries(topic: dict[str, Any]) -> None:
    topic.pop("voiceSummary", None)
    for layer in topic.get("layers", []):
        layer.pop("voiceSummary", None)
        for theme in layer.get("themes", []):
            theme.pop("voiceSummary", None)


def _attach_voice_summaries(
    topic: dict[str, Any],
    voice_path: Path,
) -> dict[str, Any]:
    _clear_voice_summaries(topic)
    if not voice_path.is_file():
        return topic
    try:
        document = _json_file(voice_path)
    except (OSError, ValueError, json.JSONDecodeError):
        return topic
    if not isinstance(document, dict):
        return topic

    store = (document.get("topics") or {}).get(str(topic.get("slug") or ""))
    if (
        not isinstance(store, dict)
        or store.get("sourceHash") != voice_source_hash(topic)
    ):
        return topic

    layer_entries = {
        int(entry["year"]): entry
        for entry in store.get("years") or []
        if isinstance(entry, dict) and str(entry.get("year", "")).isdigit()
    }
    for layer in topic.get("layers", []):
        entry = layer_entries.get(int(layer.get("year") or 0))
        if not entry:
            continue
        summary = _clean_text(entry.get("voiceSummary"))
        if summary:
            layer["voiceSummary"] = summary
        theme_entries = {
            str(theme.get("label") or ""): _clean_text(theme.get("voiceSummary"))
            for theme in entry.get("themes") or []
            if isinstance(theme, dict)
        }
        for theme in layer.get("themes", []):
            summary = theme_entries.get(str(theme.get("label") or ""))
            if summary:
                theme["voiceSummary"] = summary
    return topic


class TopicRepository:
    def __init__(self, data_dir: str | Path) -> None:
        self.data_dir = Path(data_dir).resolve()
        self._cache: dict[str, dict[str, Any]] = {}
        self._lock = threading.Lock()

    @property
    def queries_path(self) -> Path:
        return self.data_dir / "queries.json"

    def _query_topics(self) -> list[dict[str, Any]]:
        if not self.queries_path.is_file():
            return []
        payload = _json_file(self.queries_path)
        topics = payload.get("topics") if isinstance(payload, dict) else None
        return [topic for topic in (topics or []) if isinstance(topic, dict)]

    def _raw_years(self, slug: str) -> list[Path]:
        raw_dir = self.data_dir / "raw" / slug
        if not raw_dir.is_dir():
            return []
        return sorted(
            (
                path
                for path in raw_dir.glob("*.json")
                if path.stem.isdigit() and path.is_file()
            ),
            key=lambda path: int(path.stem),
        )

    def catalog(self) -> list[dict[str, Any]]:
        entries = []
        for meta in self._query_topics():
            slug = str(meta.get("slug") or "")
            if not slug:
                continue
            has_raw = bool(self._raw_years(slug))
            curated = self.data_dir / "topics" / f"{slug}.json"
            has_curated = curated.is_file()
            entries.append(
                {
                    "slug": slug,
                    "topic": meta.get("topic") or slug,
                    "range": meta.get("range") or [],
                    "hasRings": has_raw or has_curated,
                    "source": "raw" if has_raw else ("curated" if has_curated else "none"),
                }
            )
        return entries

    def get_meta(self, slug: str) -> dict[str, Any]:
        for meta in self._query_topics():
            if meta.get("slug") == slug:
                return meta
        raise KeyError(slug)

    def get_topic(self, slug: str) -> dict[str, Any]:
        if not re.fullmatch(r"[a-z0-9-]{1,80}", slug):
            raise KeyError(slug)
        with self._lock:
            cached = self._cache.get(slug)
            if cached is not None:
                return _attach_voice_summaries(
                    cached,
                    self.data_dir / "voice-summaries.json",
                )

            meta = self.get_meta(slug)
            raw_layers: list[tuple[int, list[dict[str, Any]]]] = []
            for path in self._raw_years(slug):
                payload = _json_file(path)
                raw_items = payload.get("items") if isinstance(payload, dict) else []
                normalized = [
                    item
                    for item in (
                        _normalize_raw_item(raw)
                        for raw in (raw_items or [])
                        if isinstance(raw, Mapping)
                    )
                    if item is not None
                ]
                raw_layers.append((int(path.stem), normalized))

            stats_path = self.data_dir / "raw" / slug / "stats.json"
            stats = _json_file(stats_path) if stats_path.is_file() else None
            if any(items for _, items in raw_layers):
                topic = build_topic_from_raw(slug, meta, raw_layers, stats)
            else:
                curated_path = self.data_dir / "topics" / f"{slug}.json"
                if not curated_path.is_file():
                    raise KeyError(slug)
                topic = _json_file(curated_path)
                if not isinstance(topic, dict):
                    raise ValueError(f"话题文件格式错误：{curated_path}")

            self._cache[slug] = topic
            return _attach_voice_summaries(
                topic,
                self.data_dir / "voice-summaries.json",
            )


def build_live_topic(
    query: str,
    items: list[dict[str, Any]],
    *,
    start_year: int,
    end_year: int,
    warnings: list[str] | None = None,
) -> dict[str, Any]:
    by_year: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for item in items:
        year = _published_year(item.get("createdAt"))
        if year is not None and start_year <= year <= end_year:
            by_year[year].append(item)

    slug = "live-" + re.sub(r"[^a-z0-9]+", "-", query.lower()).strip("-")[:24]
    slug = slug.rstrip("-") or "live-topic"
    topic = build_topic_from_raw(
        "__live__",
        {"slug": slug, "topic": query, "range": [start_year, end_year]},
        sorted(by_year.items()),
    )
    topic["slug"] = slug
    topic["range"] = [start_year, end_year]
    topic["isLive"] = True
    topic["method"]["note"] = (
        "实时搜索结果，按发布日期归年；样本少时只展示可回溯内容，"
        "不生成新词或因果结论。"
    )
    topic["warnings"] = warnings or []
    return topic


@dataclass
class LiveResult:
    topic: dict[str, Any]
    warnings: list[str]


class LiveTopicService:
    def __init__(
        self,
        client: ZhihuClient,
        *,
        sleep=time.sleep,
        cache_ttl_seconds: int = 24 * 60 * 60,
        request_interval: float = 1.0,
        now_year: int | None = None,
    ) -> None:
        self.client = client
        self.sleep = sleep
        self.cache_ttl_seconds = max(0, cache_ttl_seconds)
        self.request_interval = max(0.0, request_interval)
        self.now_year = now_year or datetime.now(tz=timezone.utc).year
        self._cache: dict[tuple[str, int, int], tuple[float, LiveResult]] = {}
        self._lock = threading.Lock()
        self._last_request = 0.0

    def _call_search(self, query: str, limit: int) -> list[dict[str, Any]]:
        wait = self.request_interval - (time.monotonic() - self._last_request)
        if wait > 0:
            self.sleep(wait)
        try:
            return self.client.search(query, limit=limit)
        finally:
            self._last_request = time.monotonic()

    def get(self, query: str, *, years: int = 5, limit: int = 10) -> LiveResult:
        normalized = _clean_text(query)
        if not normalized:
            raise ValueError("话题不能为空")
        if len(normalized) > 80:
            raise ValueError("话题不能超过 80 个字符")
        years = max(1, min(int(years), 10))
        limit = max(1, min(int(limit), 10))
        end_year = self.now_year
        start_year = end_year - years + 1
        key = (normalized, years, limit)

        with self._lock:
            cached = self._cache.get(key)
            if cached and time.monotonic() - cached[0] < self.cache_ttl_seconds:
                return cached[1]

        collected: list[dict[str, Any]] = []
        warnings: list[str] = []
        last_error: Exception | None = None
        for year in range(end_year, start_year - 1, -1):
            try:
                results = self._call_search(f"{normalized} {year}", limit)
            except (ZhihuError, ValueError, OSError) as exc:
                last_error = exc
                warnings.append(f"{year} 年检索失败：{exc}")
                continue
            for result in results:
                item = _normalize_raw_item(result)
                if item is not None:
                    collected.append(item)

        seen_ids: set[str] = set()
        seen_urls: set[str] = set()
        unique: list[dict[str, Any]] = []
        for item in collected:
            item_id = item["itemId"]
            url = item["url"]
            if item_id in seen_ids or (url and url in seen_urls):
                continue
            seen_ids.add(item_id)
            if url:
                seen_urls.add(url)
            unique.append(item)

        if not unique:
            if last_error:
                raise last_error
            raise ValueError("近几年的检索没有返回带发布时间的可回溯条目")

        topic = build_live_topic(
            normalized,
            unique,
            start_year=start_year,
            end_year=end_year,
            warnings=warnings,
        )
        result = LiveResult(topic=topic, warnings=warnings)
        if self.cache_ttl_seconds:
            with self._lock:
                self._cache[key] = (time.monotonic(), result)
        return result
