"use client";

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Image from "next/image";
import type {
  Layer,
  Question,
  Quote,
  RepresentativeQuestionGroup,
  Term,
  Theme,
  Topic,
} from "@/lib/types";
import RingChart from "./RingChart";

interface RingsPreviewProps {
  topic: Topic;
}

function questionKey(url: string, itemId: string): string {
  const matched = url.match(/\/question\/(\d+)/);
  return matched ? `question:${matched[1]}` : `item:${itemId}`;
}

function buildQuestionGroups(
  questions: Question[],
  quotes: Quote[],
): RepresentativeQuestionGroup[] {
  const groups: RepresentativeQuestionGroup[] = questions.map((question) => ({
    ...question,
    quotes: [],
  }));

  for (const quote of quotes) {
    const key = questionKey(quote.url, quote.itemId);
    let group = groups.find(
      (item) => questionKey(item.url, item.itemId) === key,
    );
    if (!group) {
      group = {
        title: quote.title || quote.text.slice(0, 40) || "相关讨论",
        url: quote.url,
        votes: quote.votes,
        itemId: quote.itemId,
        quotes: [],
      };
      groups.push(group);
    }
    group.quotes.push(quote);
  }

  return groups;
}

function asSentence(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  return /[。！？!?]$/.test(normalized) ? normalized : `${normalized}。`;
}

function formatTermNames(terms: Term[], limit = 2): string {
  return terms
    .slice(0, limit)
    .map((term) => `「${term.term}」`)
    .join("、");
}

function qualitativeTrend(currentShare: number, previousShare: number): string {
  const delta = currentShare - previousShare;
  if (delta >= 0.12) return "明显升温";
  if (delta >= 0.04) return "有所升温";
  if (delta <= -0.12) return "明显回落";
  if (delta <= -0.04) return "有所回落";
  return "保持稳定";
}

function summarizeLayer(
  topic: Topic,
  layer: Layer,
  previousLayer: Layer | null,
  selectedTheme: Theme | null,
): string {
  const dominantTheme = [...layer.themes].sort(
    (left, right) => right.share - left.share,
  )[0];
  const previousDominantTheme = previousLayer
    ? [...previousLayer.themes].sort(
        (left, right) => right.share - left.share,
      )[0]
    : null;

  if (selectedTheme?.voiceSummary) {
    return selectedTheme.voiceSummary;
  }

  if (!selectedTheme && layer.voiceSummary) {
    return layer.voiceSummary;
  }

  if (!selectedTheme && layer.insight?.explanation) {
    return layer.insight.explanation;
  }

  if (!dominantTheme) {
    return `${layer.year} 年，关于「${topic.topic}」的可回溯样本不足，暂不形成变化判断。`;
  }

  const currentTheme = selectedTheme ?? dominantTheme;
  const currentShare = Math.round(currentTheme.share * 100);
  const sampleRatio =
    previousLayer === null
      ? null
      : (layer.sampleCount - previousLayer.sampleCount) /
        Math.max(1, previousLayer.sampleCount);

  let leadSentence: string;
  if (selectedTheme) {
    const previousSameTheme =
      previousLayer?.themes.find(
        (theme) => theme.label === selectedTheme.label,
      ) ?? null;
    const themeContext = previousSameTheme
      ? `「${selectedTheme.label}」占全年样本 ${currentShare}%，较上年${qualitativeTrend(
          selectedTheme.share,
          previousSameTheme.share,
        )}`
      : `「${selectedTheme.label}」占全年样本 ${currentShare}%，开始形成可追溯的变化线`;
    leadSentence = `${layer.year} 年，${themeContext}。${selectedTheme.summary}`;
  } else if (!previousLayer || !previousDominantTheme) {
    leadSentence = `${layer.year} 年，「${dominantTheme.label}」是「${topic.topic}」最突出的讨论主题，占全年样本 ${currentShare}%。${dominantTheme.summary}`;
  } else if (dominantTheme.label !== previousDominantTheme.label) {
    leadSentence = `${layer.year} 年，「${topic.topic}」的讨论重心从「${previousDominantTheme.label}」转向「${dominantTheme.label}」，后者占全年样本 ${currentShare}%。${dominantTheme.summary}`;
  } else {
    leadSentence = `${layer.year} 年，「${dominantTheme.label}」继续主导「${topic.topic}」的讨论，占全年样本 ${currentShare}%。${dominantTheme.summary}`;
  }

  const detailSentences: string[] = [];
  if (layer.turningPoint) {
    detailSentences.push(
      asSentence(
        `转折点「${layer.turningPoint.title}」：${layer.turningPoint.description}`,
      ),
    );
  }

  const relatedNewTerms = selectedTheme
    ? layer.newTerms.filter((term) =>
        term.itemIds.some((itemId) => selectedTheme.itemIds.includes(itemId)),
      )
    : layer.newTerms;
  const relatedFadedTerms = selectedTheme
    ? layer.fadedTerms.filter((term) =>
        term.itemIds.some((itemId) => selectedTheme.itemIds.includes(itemId)),
      )
    : layer.fadedTerms;
  const termClauses: string[] = [];
  if (relatedNewTerms.length > 0) {
    termClauses.push(`新词${formatTermNames(relatedNewTerms)}进入讨论`);
  }
  if (relatedFadedTerms.length > 0) {
    termClauses.push(`${formatTermNames(relatedFadedTerms)}等说法退场`);
  }
  if (termClauses.length > 0) {
    detailSentences.push(asSentence(termClauses.join("，而")));
  }

  if (
    detailSentences.length < 2 &&
    (layer.sampleCount < 10 || (sampleRatio !== null && sampleRatio <= -0.15))
  ) {
    detailSentences.push(
      asSentence(
        layer.sampleCount < 10
          ? `全年仅有 ${layer.sampleCount} 条有效样本，这一判断的稳定性有限`
          : "相关样本较上年明显收缩，这一变化更适合作为方向信号",
      ),
    );
  }

  return [asSentence(leadSentence), ...detailSentences.slice(0, 2)].join("");
}

interface ThemeQuestionListProps {
  groups: RepresentativeQuestionGroup[];
  expandedQuestions: Set<string>;
  idPrefix: string;
  onToggleQuestion: (key: string) => void;
}

function ThemeQuestionList({
  groups,
  expandedQuestions,
  idPrefix,
  onToggleQuestion,
}: ThemeQuestionListProps) {
  if (groups.length === 0) {
    return (
      <p className="mt-2 text-[9.5px] tracking-[0.06em] text-[#F2E8D5]/25">
        本主题暂无已校验问题。
      </p>
    );
  }

  return (
    <div className="mt-2.5 space-y-2.5">
      {groups.map((question, index) => {
        const answerKey = `${idPrefix}:${question.itemId}`;
        const answersExpanded = expandedQuestions.has(answerKey);
        const answersId = `answers-${idPrefix}-${index}`;

        return (
          <article
            key={`${question.itemId}-${index}`}
            className="overflow-hidden rounded-md border border-[#F2E8D5]/10 bg-[#F2E8D5]/[0.025]"
          >
            <div className="flex items-stretch">
              <a
                href={question.url}
                target="_blank"
                rel="noreferrer"
                className="group min-w-0 flex-1 px-3 py-2.5 transition-colors hover:bg-[#E8C98F]/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-[-2px] focus-visible:outline-[#e9b35f]/70"
              >
                <p className="font-serif text-[11.5px] leading-relaxed text-[#F2E8D5]/75 transition-colors group-hover:text-[#FFE9C2]">
                  {question.title}
                </p>
                <div className="mt-1.5 flex items-center justify-between text-[8.5px] tracking-[0.1em] text-[#F2E8D5]/30">
                  <span>{question.votes} 赞同</span>
                  <span className="text-[#E8C98F]/50 group-hover:text-[#E8C98F]">
                    打开知乎 ↗
                  </span>
                </div>
              </a>
              {question.quotes.length > 0 && (
                <button
                  type="button"
                  aria-expanded={answersExpanded}
                  aria-controls={answersId}
                  aria-label={`${answersExpanded ? "收起" : "展开"}该问题的高赞回答`}
                  onClick={() => onToggleQuestion(answerKey)}
                  className="flex w-[54px] shrink-0 flex-col items-center justify-center gap-1 border-l border-[#F2E8D5]/10 text-[8px] tracking-[0.08em] text-[#E8C98F]/45 transition-colors hover:bg-[#E8C98F]/10 hover:text-[#E8C98F] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-[-2px] focus-visible:outline-[#e9b35f]/70"
                >
                  <span>{question.quotes.length} 条</span>
                  <span
                    aria-hidden="true"
                    className={`text-[12px] transition-transform ${
                      answersExpanded ? "rotate-180" : ""
                    }`}
                  >
                    ⌄
                  </span>
                </button>
              )}
            </div>

            {answersExpanded && (
              <div
                id={answersId}
                className="space-y-2 border-t border-[#F2E8D5]/10 bg-black/10 px-3 py-2.5"
              >
                {question.quotes.map((quote, quoteIndex) => (
                  <a
                    key={`${quote.itemId}-${quoteIndex}`}
                    href={quote.url}
                    target="_blank"
                    rel="noreferrer"
                    className="group block rounded border-l border-[#E8C98F]/20 bg-[#F2E8D5]/[0.02] px-2.5 py-2 transition-colors hover:bg-[#E8C98F]/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[#e9b35f]/70"
                  >
                    <blockquote className="font-serif text-[10.5px] leading-[1.7] text-[#F2E8D5]/60 transition-colors group-hover:text-[#F2E8D5]/85">
                      “{quote.text}”
                    </blockquote>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[8px] tracking-[0.08em] text-[#F2E8D5]/25">
                      <span>
                        {quote.author || "知乎用户"} · {quote.votes} 赞同
                        {quote.date ? ` · ${quote.date}` : ""}
                      </span>
                      <span className="text-[#E8C98F]/45 group-hover:text-[#E8C98F]">
                        查看原文 ↗
                      </span>
                    </div>
                  </a>
                ))}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

type TermKind = "new" | "faded";

interface TermEvidenceItem {
  itemId: string;
  title: string;
  url: string;
  votes: number;
  date: string;
  excerpt: string;
}

interface TermDetail {
  count: number;
  sourceLabel: string;
  relatedThemes: string[];
  evidence: TermEvidenceItem[];
}

type EvidenceFilter = "all" | "qa" | "article" | "weak" | "marketing";

interface EvidenceDrawerItem {
  itemId: string;
  title: string;
  url: string;
  date: string;
  votes: number;
  author: string;
  excerpt: string;
  sourceKind: "qa" | "article" | "other";
  sourceLabel: string;
  supports: string[];
  weakRelation: boolean;
  suspectedMarketing: boolean;
}

const MARKETING_HINTS = [
  "推荐",
  "测评",
  "实测",
  "横评",
  "种草",
  "选购",
  "优惠",
  "价格",
  "性价比",
  "品牌",
  "旗舰店",
  "解决方案",
  "盘点",
  "攻略",
];

function evidenceSource(
  contentType: string | undefined,
  url: string,
): { sourceKind: EvidenceDrawerItem["sourceKind"]; sourceLabel: string } {
  const kind = (contentType || "").toLowerCase();
  if (/answer|question/.test(kind)) {
    return { sourceKind: "qa", sourceLabel: "回答" };
  }
  if (/article|post/.test(kind)) {
    return { sourceKind: "article", sourceLabel: "文章" };
  }
  if (/zhuanlan\.zhihu\.com|\/p\//.test(url)) {
    return { sourceKind: "article", sourceLabel: "文章" };
  }
  if (/\/question\//.test(url)) {
    return { sourceKind: "qa", sourceLabel: "回答" };
  }
  return { sourceKind: "other", sourceLabel: "讨论" };
}

function buildEvidenceDrawer(layer: Layer): EvidenceDrawerItem[] {
  const quoteById = new Map<string, Quote>();
  const questionById = new Map<string, Question>();
  const addQuote = (quote: Quote) => quoteById.set(quote.itemId, quote);
  const addQuestion = (question: Question) => {
    if (!questionById.has(question.itemId)) {
      questionById.set(question.itemId, question);
    }
  };

  layer.quotes.forEach(addQuote);
  layer.questions.forEach(addQuestion);
  for (const theme of layer.themes) {
    theme.quotes?.forEach(addQuote);
    theme.questions?.forEach(addQuestion);
    theme.questionGroups?.forEach((group) => {
      addQuestion(group);
      group.quotes.forEach(addQuote);
    });
  }

  const ids = new Set([
    ...layer.quotes.map((item) => item.itemId),
    ...layer.questions.map((item) => item.itemId),
    ...layer.themes.flatMap((theme) => theme.itemIds),
    ...(layer.insight?.evidenceIds ?? []),
  ]);
  const insightEvidence = new Set(layer.insight?.evidenceIds ?? []);
  const turningIds = new Set(layer.turningPoint?.itemIds ?? []);
  const terms = [
    ...layer.newTerms.map((term) => ({ term, kind: "新词" })),
    ...layer.fadedTerms.map((term) => ({ term, kind: "退场词" })),
  ];

  return [...ids]
    .map((itemId) => {
      const quote = quoteById.get(itemId);
      const question = questionById.get(itemId);
      const source = quote ?? question;
      if (!source) return null;
      const text = quote?.text || "";
      const relatedThemes = layer.themes.filter((theme) =>
        theme.itemIds.includes(itemId),
      );
      const relatedTerms = terms.filter(({ term }) =>
        term.itemIds.includes(itemId),
      );
      const supports: string[] = [];
      if (turningIds.has(itemId) && layer.turningPoint) {
        supports.push(
          `转折点「${layer.turningPoint.title}」：${layer.turningPoint.description}`,
        );
      }
      for (const theme of relatedThemes.slice(0, 1)) {
        supports.push(
          `主题「${theme.label}」：${theme.voiceSummary ?? theme.summary}`,
        );
      }
      for (const { term, kind } of relatedTerms.slice(0, 1)) {
        supports.push(`${kind}「${term.term}」：${term.why}`);
      }
      if (supports.length === 0 && insightEvidence.has(itemId)) {
        supports.push(`年度判断：${layer.insight?.headline ?? ""}`);
      }
      const sourceType = evidenceSource(
        source.contentType,
        source.url,
      );
      const marketingHits = MARKETING_HINTS.filter((hint) =>
        `${source.title} ${text}`.includes(hint),
      ).length;
      return {
        itemId,
        title: source.title || text.slice(0, 52) || "知乎讨论",
        url: source.url,
        date: quote?.date || "",
        votes: source.votes,
        author: quote?.author || "",
        excerpt: text,
        ...sourceType,
        supports,
        weakRelation: supports.length === 0,
        suspectedMarketing:
          sourceType.sourceKind === "article" &&
          (marketingHits >= 2 ||
            (marketingHits >= 1 && source.votes <= 2)),
      };
    })
    .filter((item): item is EvidenceDrawerItem => item !== null)
    .sort((left, right) => right.votes - left.votes);
}

function buildTermDetail(
  kind: TermKind,
  term: Term,
  layer: Layer,
  previousLayer: Layer | null,
): TermDetail {
  const sourceLayer = kind === "faded" ? previousLayer : layer;
  const sourceLabel = kind === "faded" ? "上一年" : "本年";
  if (!sourceLayer) {
    return { count: 0, sourceLabel, relatedThemes: [], evidence: [] };
  }

  const evidenceById = new Map<string, TermEvidenceItem>();
  for (const quote of sourceLayer.quotes) {
    evidenceById.set(quote.itemId, {
      itemId: quote.itemId,
      title: quote.title || quote.text.slice(0, 48),
      url: quote.url,
      votes: quote.votes,
      date: quote.date,
      excerpt: quote.text,
    });
  }
  for (const question of sourceLayer.questions) {
    if (!evidenceById.has(question.itemId)) {
      evidenceById.set(question.itemId, {
        itemId: question.itemId,
        title: question.title,
        url: question.url,
        votes: question.votes,
        date: "",
        excerpt: "",
      });
    }
  }

  const declaredIds = new Set(term.itemIds);
  let evidence = [...evidenceById.values()].filter((item) =>
    declaredIds.has(item.itemId),
  );
  if (evidence.length === 0) {
    evidence = [...evidenceById.values()].filter((item) =>
      `${item.title} ${item.excerpt}`.includes(term.term),
    );
  }
  const evidenceIds = new Set(
    declaredIds.size > 0
      ? [...declaredIds]
      : evidence.map((item) => item.itemId),
  );
  const relatedThemes = sourceLayer.themes
    .filter(
      (theme) =>
        theme.itemIds.some((itemId) => evidenceIds.has(itemId)) ||
        (evidenceIds.size === 0 && theme.summary.includes(term.term)),
    )
    .map((theme) => theme.label);
  const whyCount = Number(term.why.match(/(\d+)\s*条/)?.[1] ?? 0);

  return {
    count: declaredIds.size || evidence.length || whyCount,
    sourceLabel,
    relatedThemes,
    evidence: evidence.slice(0, 3),
  };
}

export default function RingsPreview({ topic }: RingsPreviewProps) {
  const lastLayer = topic.layers[topic.layers.length - 1];
  const [selectedYear, setSelectedYear] = useState<number>(lastLayer.year);
  const [hoveredYear, setHoveredYear] = useState<number | null>(null);
  const [yearMenuOpen, setYearMenuOpen] = useState(false);
  const [voicePanelState, setVoicePanelState] = useState<
    "prompt" | "summary" | "hidden"
  >("prompt");
  const summaryVisible = voicePanelState === "summary";
  const [avatarOffset, setAvatarOffset] = useState({ x: 0, y: 0 });
  const [avatarDragging, setAvatarDragging] = useState(false);
  const [bubbleSide, setBubbleSide] = useState<"left" | "right">("right");
  const [bubbleMaxWidth, setBubbleMaxWidth] = useState(680);
  const [activeTermKey, setActiveTermKey] = useState<string | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [evidenceFilter, setEvidenceFilter] =
    useState<EvidenceFilter>("all");
  const [activeThemeLabel, setActiveThemeLabel] = useState<string | null>(null);
  const [expandedQuestions, setExpandedQuestions] = useState<Set<string>>(
    () => new Set(),
  );
  const yearMenuRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
    avatarBaseLeft: 0,
    avatarWidth: 0,
  });

  const layer =
    topic.layers.find((item) => item.year === selectedYear) ?? lastLayer;
  const previousLayer =
    topic.layers.find((item) => item.year === layer.year - 1) ?? null;
  const hoveredLayer =
    hoveredYear !== null
      ? (topic.layers.find((item) => item.year === hoveredYear) ?? null)
      : null;
  const activeTerm = activeTermKey?.startsWith("new:")
    ? {
        kind: "new" as const,
        term: layer.newTerms.find(
          (term) => `new:${term.term}` === activeTermKey,
        ),
      }
    : activeTermKey?.startsWith("faded:")
      ? {
          kind: "faded" as const,
          term: layer.fadedTerms.find(
            (term) => `faded:${term.term}` === activeTermKey,
          ),
        }
      : null;
  const activeTermDetail =
    activeTerm?.term === undefined
      ? null
      : buildTermDetail(
          activeTerm.kind,
          activeTerm.term,
          layer,
          previousLayer,
        );
  const evidenceItems = buildEvidenceDrawer(layer);
  const filteredEvidence = evidenceItems.filter((item) => {
    if (evidenceFilter === "qa") return item.sourceKind === "qa";
    if (evidenceFilter === "article") return item.sourceKind === "article";
    if (evidenceFilter === "weak") return item.weakRelation;
    if (evidenceFilter === "marketing") return item.suspectedMarketing;
    return true;
  });
  const evidenceFilters: {
    id: EvidenceFilter;
    label: string;
    count: number;
  }[] = [
    { id: "all", label: "全部", count: evidenceItems.length },
    {
      id: "qa",
      label: "问题与回答",
      count: evidenceItems.filter((item) => item.sourceKind === "qa").length,
    },
    {
      id: "article",
      label: "文章",
      count: evidenceItems.filter((item) => item.sourceKind === "article")
        .length,
    },
    {
      id: "weak",
      label: "弱关联",
      count: evidenceItems.filter((item) => item.weakRelation).length,
    },
    {
      id: "marketing",
      label: "疑似营销",
      count: evidenceItems.filter((item) => item.suspectedMarketing).length,
    },
  ];

  const totalSamples = topic.layers.reduce((a, b) => a + b.sampleCount, 0);
  const paletteEntries = Object.entries(topic.themePalette);

  const activeTheme =
    activeThemeLabel === null
      ? null
      : (layer.themes.find((theme) => theme.label === activeThemeLabel) ?? null);
  const activeThemeQuestions =
    activeTheme?.questions ??
    (activeTheme
      ? layer.questions.filter((question) =>
          activeTheme.itemIds.includes(question.itemId),
        )
      : []);
  const activeThemeQuotes =
    activeTheme?.quotes ??
    (activeTheme
      ? layer.quotes.filter((quote) =>
          activeTheme.itemIds.includes(quote.itemId),
        )
      : []);
  const activeQuestionGroups =
    activeTheme?.questionGroups ??
    buildQuestionGroups(activeThemeQuestions, activeThemeQuotes);
  const layerSummary = summarizeLayer(
    topic,
    layer,
    previousLayer,
    activeTheme,
  );

  const openTheme = (label: string) => {
    setActiveTermKey(null);
    setYearMenuOpen(false);
    setActiveThemeLabel(label);
    setExpandedQuestions(new Set());
  };

  const closeTheme = () => {
    setActiveThemeLabel(null);
    setExpandedQuestions(new Set());
  };

  const selectYear = (year: number) => {
    setSelectedYear(year);
    setActiveTermKey(null);
    setEvidenceOpen(false);
    setEvidenceFilter("all");
    setYearMenuOpen(false);
    setActiveThemeLabel(null);
    setExpandedQuestions(new Set());
  };

  useEffect(() => {
    if (!yearMenuOpen) return;

    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!yearMenuRef.current?.contains(event.target as Node)) {
        setYearMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setYearMenuOpen(false);
    };

    document.addEventListener("pointerdown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [yearMenuOpen]);

  useEffect(() => {
    if (!evidenceOpen) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEvidenceOpen(false);
    };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [evidenceOpen]);

  const toggleQuestion = (key: string) => {
    setExpandedQuestions((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleAvatarPointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const rect = summaryRef.current?.getBoundingClientRect();
    if (!rect) return;

    const baseLeft = rect.left - avatarOffset.x;
    const baseTop = rect.top - avatarOffset.y;
    const avatarRect = event.currentTarget.getBoundingClientRect();
    const edge = 12;
    const minX = edge - baseLeft;
    const minY = edge - baseTop;

    dragStateRef.current = {
      active: true,
      moved: false,
      startX: event.clientX,
      startY: event.clientY,
      originX: avatarOffset.x,
      originY: avatarOffset.y,
      minX,
      maxX: Math.max(minX, window.innerWidth - edge - rect.width - baseLeft),
      minY,
      maxY: Math.max(minY, window.innerHeight - edge - rect.height - baseTop),
      avatarBaseLeft: avatarRect.left - avatarOffset.x,
      avatarWidth: avatarRect.width,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setAvatarDragging(true);
  };

  const handleAvatarPointerMove = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    const drag = dragStateRef.current;
    if (!drag.active) return;

    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) > 4) {
      drag.moved = true;
    }
    const nextX = Math.min(
      drag.maxX,
      Math.max(drag.minX, drag.originX + deltaX),
    );
    const nextY = Math.min(
      drag.maxY,
      Math.max(drag.minY, drag.originY + deltaY),
    );
    const avatarLeft = drag.avatarBaseLeft + nextX;
    const avatarRight = avatarLeft + drag.avatarWidth;
    const edge = 12;
    const gap = 8;
    const rightSpace = window.innerWidth - avatarRight - edge - gap;
    const leftSpace = avatarLeft - edge - gap;
    const useLeft = rightSpace < 420 && leftSpace > rightSpace;
    const availableWidth = useLeft ? leftSpace : rightSpace;

    setBubbleSide(useLeft ? "left" : "right");
    setBubbleMaxWidth(Math.max(96, Math.min(680, availableWidth)));
    setAvatarOffset({
      x: nextX,
      y: nextY,
    });
  };

  const handleAvatarPointerEnd = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    dragStateRef.current.active = false;
    setAvatarDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleAvatarClick = () => {
    if (dragStateRef.current.moved) {
      dragStateRef.current.moved = false;
      return;
    }
    setVoicePanelState((state) =>
      state === "prompt"
        ? "summary"
        : state === "summary"
          ? "hidden"
          : "summary",
    );
  };

  return (
    <main className="rings-page relative min-h-[100svh] w-full overflow-hidden text-[#F2E8D5]">
      <header className="flex items-baseline justify-between px-8 pt-7">
        <div>
          <h1 className="font-serif text-[15px] tracking-[0.32em] text-[#F2E8D5]/90">
            观念年轮
          </h1>
          <p className="mt-2 text-[10px] tracking-[0.22em] text-[#F2E8D5]/40">
            年轮预览 · {topic.topic} {topic.range[0]}–{topic.range[1]}
          </p>
        </div>
        <div className="flex items-center gap-4 text-[10px] tracking-[0.18em] text-[#F2E8D5]/35">
          <span>
            {topic.layers.length} 圈 · 样本 {totalSamples} 条
          </span>
          {topic.isMock && (
            <span className="rounded-full border border-[#F2E8D5]/15 px-2.5 py-1 text-[9px] text-[#F2E8D5]/45">
              示意数据
            </span>
          )}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-6 px-8 pb-10 pt-4 lg:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)] lg:items-start">
        <section className="min-w-0">
          <div className="relative mx-auto w-full max-w-[880px]">
            <RingChart
              topic={topic}
              selectedYear={selectedYear}
              onSelectYear={selectYear}
              onHoverYear={setHoveredYear}
              className="ring-chart-in w-full"
            />
            <div
              ref={summaryRef}
              className={`pointer-events-none absolute left-1 top-1 z-20 h-[72px] w-[72px] sm:left-3 sm:top-3 sm:h-[88px] sm:w-[88px] ${
                avatarDragging ? "z-30" : ""
              }`}
              style={{
                transform: `translate3d(${avatarOffset.x}px, ${avatarOffset.y}px, 0)`,
              }}
            >
              <button
                type="button"
                aria-controls="kanshan-summary"
                aria-expanded={summaryVisible}
                aria-label={
                  summaryVisible
                    ? "隐藏刘看山总结"
                    : voicePanelState === "hidden"
                      ? "显示刘看山总结"
                      : "点我展示年份和主题总结"
                }
                onClick={handleAvatarClick}
                onPointerDown={handleAvatarPointerDown}
                onPointerMove={handleAvatarPointerMove}
                onPointerUp={handleAvatarPointerEnd}
                onPointerCancel={handleAvatarPointerEnd}
                className={`pointer-events-auto absolute bottom-0 left-0 h-[72px] w-[72px] cursor-grab touch-none select-none rounded-full outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[#e9b35f]/70 sm:h-[88px] sm:w-[88px] ${
                  avatarDragging ? "cursor-grabbing" : ""
                }`}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-2 rounded-full bg-[#E8C98F]/10 blur-xl"
                />
                <Image
                  src="/kanshan/liukanshan-greeting.gif"
                  alt="刘看山"
                  width={320}
                  height={320}
                  unoptimized
                  draggable={false}
                  className="relative h-full w-full object-contain drop-shadow-[0_8px_16px_rgba(0,0,0,0.32)]"
                />
              </button>
              <div
                id="kanshan-summary"
                hidden={voicePanelState === "hidden"}
                style={
                  summaryVisible ? { maxWidth: bubbleMaxWidth } : undefined
                }
                className={`pointer-events-auto absolute rounded-2xl border border-[#E8C98F]/15 bg-[#E8C98F]/[0.05] px-4 py-3.5 ${
                  summaryVisible
                    ? `left-0 top-[calc(100%+0.5rem)] w-[min(42.5rem,calc(100vw-4rem))] lg:bottom-0 lg:top-auto lg:w-[min(42.5rem,calc(50vw-4rem))] ${
                        bubbleSide === "right"
                          ? "lg:left-[calc(100%+0.5rem)] lg:rounded-bl-sm lg:before:absolute lg:before:-left-1.5 lg:before:bottom-5 lg:before:h-3 lg:before:w-3 lg:before:rotate-45 lg:before:border-b lg:before:border-l lg:before:border-[#E8C98F]/15 lg:before:bg-[#171B11]"
                          : "lg:left-auto lg:right-[calc(100%+0.5rem)] lg:rounded-br-sm lg:after:absolute lg:after:-right-1.5 lg:after:bottom-5 lg:after:h-3 lg:after:w-3 lg:after:rotate-45 lg:after:border-r lg:after:border-t lg:after:border-[#E8C98F]/15 lg:after:bg-[#171B11]"
                      }`
                    : "left-0 top-[calc(100%+0.5rem)] w-[min(24rem,calc(100vw-4rem))]"
                }`}
              >
                {summaryVisible ? (
                  <>
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="text-[9px] tracking-[0.2em] text-[#E8C98F]/55">
                        {activeTheme
                          ? `主题总结 · ${activeTheme.label} · ${layer.year}`
                          : `变化总结 · ${layer.year}`}
                      </p>
                      <span className="shrink-0 text-[8.5px] tracking-[0.1em] text-[#F2E8D5]/25">
                        {activeTheme ? "主题视角" : "年度视角"}
                      </span>
                    </div>
                    <p className="mt-2 font-serif text-[11.5px] leading-[1.8] text-[#F2E8D5]/60">
                      {layerSummary}
                    </p>
                  </>
                ) : (
                  <p className="text-center font-serif text-[12px] leading-[1.8] text-[#F2E8D5]/70">
                    来，点我一下，年份和主题总结我都给你摆出来。
                  </p>
                )}
              </div>
            </div>
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-3 px-2 text-[10px] tracking-[0.16em] text-[#F2E8D5]/40">
            <span>
              {hoveredLayer
                ? `${hoveredLayer.year} 年 · 样本 ${hoveredLayer.sampleCount} 条 · 主导主题 ${
                    [...hoveredLayer.themes].sort(
                      (a, b) => b.share - a.share,
                    )[0]?.label ?? "—"
                  }`
                : "悬停浏览，点击选择年份"}
            </span>
            <span className="flex items-center gap-3">
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-[2px] w-5 rounded-full bg-[#C2410C]" />
                转折点裂缝
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-full border border-[#E8C98F]/40 bg-[#D5A15D]" />
                每圈 = 一年
              </span>
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 px-2">
            {paletteEntries.map(([label, color]) => (
              <span
                key={label}
                className="flex items-center gap-2 text-[10px] tracking-[0.12em] text-[#F2E8D5]/55"
              >
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: color }}
                />
                {label}
              </span>
            ))}
          </div>

        </section>

        <aside className="relative rounded-xl border border-[#F2E8D5]/10 bg-[#12160F]/70 p-6 backdrop-blur-sm">
          <div
            className={`items-start justify-between gap-4 ${
              activeTheme ? "hidden" : "flex"
            }`}
          >
            <div ref={yearMenuRef} className="group relative min-w-0">
              <span className="block text-[9px] tracking-[0.22em] text-[#F2E8D5]/35">
                选择年份
              </span>
              <span className="relative mt-1.5 flex items-center">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={yearMenuOpen}
                  aria-controls="year-options"
                  onClick={() => setYearMenuOpen((open) => !open)}
                  className="w-[8.2rem] cursor-pointer whitespace-nowrap rounded-md border border-[#F2E8D5]/15 bg-[#10140E]/90 py-1.5 pl-3 pr-10 text-left font-serif text-3xl tracking-wide text-[#F2E8D5] outline-none transition-colors hover:border-[#E8C98F]/35 focus-visible:border-[#E8C98F]/60 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
                >
                  {layer.year}
                </button>
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute right-3 text-[12px] text-[#E8C98F]/60 transition-transform group-hover:text-[#E8C98F] ${
                    yearMenuOpen ? "rotate-180" : ""
                  }`}
                >
                  ▼
                </span>
              </span>
              {yearMenuOpen && (
                <div
                  id="year-options"
                  role="listbox"
                  aria-label="可选年份"
                  className="year-options-scroll absolute left-0 top-full z-30 mt-1.5 max-h-32 w-36 overflow-y-auto rounded-md border border-[#E8C98F]/20 bg-[#10140E]/95 p-1 shadow-2xl backdrop-blur-md"
                >
                  {topic.layers.map((item) => {
                    const active = item.year === layer.year;
                    return (
                      <button
                        key={item.year}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => selectYear(item.year)}
                        className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-[11px] tracking-[0.08em] transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#e9b35f]/70 ${
                          active
                            ? "bg-[#E8C98F]/15 text-[#FFE9C2]"
                            : "text-[#F2E8D5]/65 hover:bg-[#E8C98F]/10 hover:text-[#F2E8D5]"
                        }`}
                      >
                        <span>{item.year} 年</span>
                        {active && (
                          <span className="text-[9px] text-[#E8C98F]">●</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <span className="mt-5 shrink-0 text-[10px] tracking-[0.18em] text-[#F2E8D5]/40">
              样本 {layer.sampleCount} 条
            </span>
          </div>
          <p
            className={`mt-1 text-[10px] tracking-[0.16em] text-[#F2E8D5]/35 ${
              activeTheme ? "hidden" : "block"
            }`}
          >
            {layer.year === topic.range[0]
              ? "最早一年"
              : `${layer.year - 1} → ${layer.year}`}
            <span className="mx-2">·</span>
            {topic.topic}
          </p>

          <div
            className={`mt-5 space-y-2 ${activeTheme ? "hidden" : "block"}`}
          >
            {layer.themes.map((theme) => {
              const themeQuestions =
                theme.questions ??
                layer.questions.filter((question) =>
                  theme.itemIds.includes(question.itemId),
                );
              const themeQuotes =
                theme.quotes ??
                layer.quotes.filter((quote) =>
                  theme.itemIds.includes(quote.itemId),
                );
              const questionGroups =
                theme.questionGroups ??
                buildQuestionGroups(themeQuestions, themeQuotes);
              const active = activeThemeLabel === theme.label;

              return (
                <button
                  key={theme.label}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={active}
                  aria-controls="theme-popover-card"
                  onClick={() => openTheme(theme.label)}
                  className={`block w-full rounded-lg border px-3.5 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70 ${
                    active
                      ? "border-[#E8C98F]/40 bg-[#E8C98F]/10"
                      : "border-[#F2E8D5]/10 bg-black/10 hover:border-[#E8C98F]/25 hover:bg-[#E8C98F]/[0.05]"
                  }`}
                >
                  <span className="flex items-baseline justify-between gap-3 text-[11px] tracking-[0.08em]">
                    <span className="flex items-center gap-2 text-[#F2E8D5]/80">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor:
                            topic.themePalette[theme.label] ?? "#8A6D3B",
                        }}
                      />
                      {theme.label}
                    </span>
                    <span className="flex items-center gap-2 font-serif tabular-nums text-[#F2E8D5]/45">
                      {Math.round(theme.share * 100)}%
                      <span aria-hidden="true" className="text-[12px]">
                        ›
                      </span>
                    </span>
                  </span>
                  <span className="mt-1.5 block h-[3px] w-full overflow-hidden rounded-full bg-[#F2E8D5]/10">
                    <span
                      className="block h-full rounded-full"
                      style={{
                        width: `${Math.max(3, theme.share * 100)}%`,
                        backgroundColor:
                          topic.themePalette[theme.label] ?? "#8A6D3B",
                      }}
                    />
                  </span>
                  <span className="mt-2 block text-[10.5px] leading-relaxed text-[#F2E8D5]/40">
                    {theme.summary}
                  </span>
                  <span className="mt-2 flex items-center justify-between text-[9px] tracking-[0.1em] text-[#F2E8D5]/25">
                    <span>
                      问题 {questionGroups.length} · 原文 {themeQuotes.length}
                    </span>
                    <span className="text-[#E8C98F]/45">查看卡片</span>
                  </span>
                </button>
              );
            })}
          </div>

          {!activeTheme && (
            <button
              type="button"
              onClick={() => {
                setEvidenceFilter("all");
                setEvidenceOpen(true);
              }}
              className="mt-4 flex w-full items-center justify-between rounded-lg border border-[#F2E8D5]/10 bg-black/10 px-3.5 py-2.5 text-left text-[10px] tracking-[0.12em] text-[#F2E8D5]/50 transition-colors hover:border-[#E8C98F]/30 hover:bg-[#E8C98F]/[0.05] hover:text-[#F2E8D5]/80 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
            >
              <span>查看依据</span>
              <span className="flex items-center gap-2 text-[8.5px] text-[#E8C98F]/45">
                {evidenceItems.length} 条证据
                <span aria-hidden="true">→</span>
              </span>
            </button>
          )}

          {layer.turningPoint && (
            <div
              className={`mt-6 border-l-2 border-[#C2410C] pl-3 ${
                activeTheme ? "hidden" : "block"
              }`}
            >
              <p className="text-[10px] tracking-[0.2em] text-[#E8834A]/80">
                转折点 · {layer.turningPoint.prevYear} → {layer.year}
              </p>
              <p className="mt-1.5 font-serif text-[13px] leading-relaxed text-[#F2E8D5]/85">
                {layer.turningPoint.title}
              </p>
              <p className="mt-1 text-[10.5px] leading-relaxed text-[#F2E8D5]/45">
                {layer.turningPoint.description}
              </p>
            </div>
          )}

          {(layer.newTerms.length > 0 || layer.fadedTerms.length > 0) && (
            <section
              aria-labelledby={`term-change-${layer.year}`}
              className={`mt-6 border-t border-[#F2E8D5]/10 pt-4 ${
                activeTheme ? "hidden" : "block"
              }`}
            >
              <div className="flex items-baseline justify-between gap-3">
                <h3
                  id={`term-change-${layer.year}`}
                  className="text-[9px] tracking-[0.18em] text-[#F2E8D5]/50"
                >
                  年度词汇变化
                </h3>
                <span className="text-[8.5px] tracking-[0.08em] text-[#F2E8D5]/25">
                  点击词语查看依据
                </span>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="flex items-center gap-1.5 text-[9px] tracking-[0.14em] text-[#E8C98F]/60">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#D5A15D]" />
                    新进入
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {layer.newTerms.length === 0 ? (
                      <span className="text-[9.5px] text-[#F2E8D5]/25">
                        本年暂无达到门槛的新词
                      </span>
                    ) : (
                      layer.newTerms.map((term) => {
                        const key = `new:${term.term}`;
                        const active = activeTermKey === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-expanded={active}
                            aria-controls="active-term-detail"
                            onClick={() =>
                              setActiveTermKey(active ? null : key)
                            }
                            className={`rounded-full border px-2.5 py-1 text-[10px] tracking-[0.06em] transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70 ${
                              active
                                ? "border-[#E8C98F]/55 bg-[#E8C98F]/20 text-[#FFE9C2]"
                                : "border-[#E8C98F]/25 bg-[#E8C98F]/10 text-[#F0D9A8]/80 hover:border-[#E8C98F]/45 hover:text-[#FFE9C2]"
                            }`}
                          >
                            {term.term}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                <div>
                  <p className="flex items-center gap-1.5 text-[9px] tracking-[0.14em] text-[#E7B391]/55">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#C98962]" />
                    正在退场
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {layer.fadedTerms.length === 0 ? (
                      <span className="text-[9.5px] text-[#F2E8D5]/25">
                        本年暂无明显退场词
                      </span>
                    ) : (
                      layer.fadedTerms.map((term) => {
                        const key = `faded:${term.term}`;
                        const active = activeTermKey === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-expanded={active}
                            aria-controls="active-term-detail"
                            onClick={() =>
                              setActiveTermKey(active ? null : key)
                            }
                            className={`rounded-full border px-2.5 py-1 text-[10px] tracking-[0.06em] line-through transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70 ${
                              active
                                ? "border-[#C98962]/55 bg-[#C98962]/15 text-[#F2C9AE] decoration-transparent"
                                : "border-[#F2E8D5]/12 text-[#F2E8D5]/40 decoration-[#F2E8D5]/30 hover:border-[#C98962]/35 hover:text-[#E7B391]/75"
                            }`}
                          >
                            {term.term}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {activeTerm?.term && activeTermDetail && (
                <div
                  id="active-term-detail"
                  role="region"
                  aria-label={`${activeTerm.term.term} 的词汇变化详情`}
                  className="mt-3 rounded-lg border border-[#E8C98F]/15 bg-black/15 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[8.5px] tracking-[0.16em] text-[#E8C98F]/50">
                        {activeTerm.kind === "new" ? "新进入词" : "退场词"}
                      </p>
                      <p className="mt-1 font-serif text-[13px] text-[#F2E8D5]/85">
                        {activeTerm.term.term}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTermKey(null)}
                      aria-label="关闭词汇详情"
                      className="shrink-0 text-[13px] text-[#F2E8D5]/35 transition-colors hover:text-[#F2E8D5] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
                    >
                      ×
                    </button>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[9px] tracking-[0.06em] text-[#F2E8D5]/40">
                    {activeTerm.kind === "new" ? (
                      <span>本年 {activeTermDetail.count} 条讨论提及</span>
                    ) : (
                      <>
                        <span>本年未再命中</span>
                        <span>
                          {activeTermDetail.count > 0
                            ? `上一年 ${activeTermDetail.count} 条讨论提及`
                            : "依据为同比词频缺失"}
                        </span>
                      </>
                    )}
                    <span>
                      关联主题：
                      {activeTermDetail.relatedThemes.length > 0
                        ? activeTermDetail.relatedThemes.join("、")
                        : "暂无法映射"}
                    </span>
                  </div>

                  <p className="mt-2 text-[10px] leading-relaxed text-[#F2E8D5]/50">
                    {activeTerm.term.why}
                  </p>

                  {activeTermDetail.evidence.length > 0 ? (
                    <div className="mt-2.5 space-y-1.5">
                      {activeTermDetail.evidence.map((item) => (
                        <a
                          key={item.itemId}
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="group block rounded border-l border-[#E8C98F]/20 bg-[#F2E8D5]/[0.025] px-2.5 py-2 transition-colors hover:bg-[#E8C98F]/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[#e9b35f]/70"
                        >
                          <p className="line-clamp-2 font-serif text-[10px] leading-relaxed text-[#F2E8D5]/60 group-hover:text-[#F2E8D5]/85">
                            {item.title}
                          </p>
                          <div className="mt-1 flex items-center justify-between gap-2 text-[8px] tracking-[0.08em] text-[#F2E8D5]/25">
                            <span>
                              {item.date || activeTermDetail.sourceLabel}
                              {item.votes > 0 ? ` · ${item.votes} 赞` : ""}
                            </span>
                            <span className="text-[#E8C98F]/40 group-hover:text-[#E8C98F]">
                              查看原文 ↗
                            </span>
                          </div>
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 border-l border-[#F2E8D5]/10 pl-2 text-[9px] leading-relaxed text-[#F2E8D5]/25">
                      当前缓存未包含可展示的代表条目，以上判断依据为同比词频变化。
                    </p>
                  )}
                </div>
              )}
            </section>
          )}

          {topic.isMock && (
            <p
              className={`mt-6 border-t border-[#F2E8D5]/10 pt-3 text-[9.5px] leading-relaxed tracking-[0.06em] text-[#F2E8D5]/30 ${
                activeTheme ? "hidden" : "block"
              }`}
            >
              {topic.method.note}
            </p>
          )}

          {activeTheme && (
            <div
              id="theme-popover-card"
              role="region"
              aria-label={`${activeTheme.label}主题详情`}
              onKeyDown={(event) => {
                if (event.key === "Escape") closeTheme();
              }}
              className="theme-popover-card flex max-h-[calc(100svh-7rem)] flex-col overflow-hidden rounded-lg border border-[#E8C98F]/20 bg-[#0D110C]"
            >
              <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#F2E8D5]/10 bg-[#10140E]/95 px-5 py-4 backdrop-blur-md">
                <div className="min-w-0">
                  <p className="text-[8.5px] tracking-[0.2em] text-[#E8C98F]/45">
                    {layer.year} · 主题详情
                  </p>
                  <h2 className="mt-1 flex items-center gap-2 font-serif text-lg tracking-[0.06em] text-[#F2E8D5]/90">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{
                        backgroundColor:
                          topic.themePalette[activeTheme.label] ?? "#8A6D3B",
                      }}
                    />
                    {activeTheme.label}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={closeTheme}
                  aria-label="返回主题列表"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[#F2E8D5]/15 text-[16px] text-[#F2E8D5]/50 transition-colors hover:border-[#E8C98F]/40 hover:bg-[#E8C98F]/10 hover:text-[#F2E8D5] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
                >
                  ←
                </button>
              </div>

              <div className="theme-card-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-4">
                <div className="flex items-center justify-between text-[9px] tracking-[0.12em] text-[#F2E8D5]/35">
                  <span>
                    样本占比 {Math.round(activeTheme.share * 100)}%
                  </span>
                  <span>
                    问题 {activeQuestionGroups.length} · 原文{" "}
                    {activeThemeQuotes.length}
                  </span>
                </div>
                <p className="mt-3 border-l border-[#E8C98F]/25 pl-3 text-[10.5px] leading-relaxed text-[#F2E8D5]/50">
                  {activeTheme.summary}
                </p>

                <div className="mt-5 flex items-baseline justify-between">
                  <h3 className="text-[9px] tracking-[0.18em] text-[#F2E8D5]/50">
                    代表问题
                  </h3>
                  <span className="text-[8.5px] tracking-[0.1em] text-[#F2E8D5]/25">
                    {activeQuestionGroups.length} 条
                  </span>
                </div>
                <ThemeQuestionList
                  groups={activeQuestionGroups}
                  expandedQuestions={expandedQuestions}
                  idPrefix={`${layer.year}:${activeTheme.label}`}
                  onToggleQuestion={toggleQuestion}
                />
              </div>
            </div>
          )}
        </aside>
      </div>

      {evidenceOpen && (
        <div className="fixed inset-0 z-50">
          <button
            type="button"
            aria-label="关闭证据抽屉"
            onClick={() => setEvidenceOpen(false)}
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="evidence-drawer-title"
            className="absolute inset-y-0 right-0 flex w-full max-w-[620px] flex-col border-l border-[#E8C98F]/20 bg-[#0C100B] shadow-2xl"
          >
            <header className="shrink-0 border-b border-[#F2E8D5]/10 bg-[#10140E]/95 px-5 py-4 backdrop-blur-md">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[8.5px] tracking-[0.2em] text-[#E8C98F]/45">
                    {layer.year} · 证据依据
                  </p>
                  <h2
                    id="evidence-drawer-title"
                    className="mt-1 font-serif text-lg tracking-[0.06em] text-[#F2E8D5]/90"
                  >
                    {topic.topic}
                  </h2>
                  <p className="mt-1 text-[9px] tracking-[0.08em] text-[#F2E8D5]/30">
                    共 {evidenceItems.length} 条可展示证据，当前显示{" "}
                    {filteredEvidence.length} 条
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEvidenceOpen(false)}
                  aria-label="关闭证据抽屉"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[#F2E8D5]/15 text-[16px] text-[#F2E8D5]/50 transition-colors hover:border-[#E8C98F]/40 hover:bg-[#E8C98F]/10 hover:text-[#F2E8D5] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
                >
                  ×
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {evidenceFilters.map((filter) => {
                  const active = evidenceFilter === filter.id;
                  return (
                    <button
                      key={filter.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setEvidenceFilter(filter.id)}
                      className={`rounded-full border px-2.5 py-1 text-[9px] tracking-[0.06em] transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70 ${
                        active
                          ? "border-[#E8C98F]/45 bg-[#E8C98F]/15 text-[#FFE9C2]"
                          : "border-[#F2E8D5]/10 text-[#F2E8D5]/40 hover:border-[#E8C98F]/25 hover:text-[#F2E8D5]/70"
                      }`}
                    >
                      {filter.label} {filter.count}
                    </button>
                  );
                })}
              </div>
            </header>

            <div className="theme-card-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {filteredEvidence.length === 0 ? (
                <div className="grid min-h-48 place-items-center rounded-xl border border-dashed border-[#F2E8D5]/10 text-center text-[10px] leading-relaxed tracking-[0.06em] text-[#F2E8D5]/30">
                  <p>
                    当前筛选下没有可展示证据
                    <br />
                    可切换为“全部”查看其他条目
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredEvidence.map((item) => (
                    <article
                      key={item.itemId}
                      className="rounded-lg border border-[#F2E8D5]/10 bg-[#F2E8D5]/[0.025] p-3.5"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 text-[8px] tracking-[0.08em]">
                        <span className="rounded-full border border-[#E8C98F]/20 px-2 py-0.5 text-[#E8C98F]/65">
                          {item.sourceLabel}
                        </span>
                        {item.weakRelation && (
                          <span className="rounded-full border border-[#C98962]/25 px-2 py-0.5 text-[#E7B391]/60">
                            弱关联
                          </span>
                        )}
                        {item.suspectedMarketing && (
                          <span className="rounded-full border border-[#C98962]/30 bg-[#C98962]/10 px-2 py-0.5 text-[#E7B391]/75">
                            疑似营销
                          </span>
                        )}
                      </div>

                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="group mt-2 block focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
                      >
                        <h3 className="font-serif text-[12px] leading-relaxed text-[#F2E8D5]/80 transition-colors group-hover:text-[#FFE9C2]">
                          {item.title}
                        </h3>
                      </a>

                      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[8.5px] tracking-[0.05em] text-[#F2E8D5]/30">
                        <span>{item.date || "日期未知"}</span>
                        <span>{item.votes} 赞</span>
                        {item.author && <span>{item.author}</span>}
                      </div>

                      {item.excerpt && (
                        <p className="mt-2 line-clamp-3 border-l border-[#E8C98F]/20 pl-2.5 font-serif text-[10px] leading-[1.7] text-[#F2E8D5]/45">
                          {item.excerpt}
                        </p>
                      )}

                      <div className="mt-2.5 rounded border border-[#E8C98F]/10 bg-[#E8C98F]/[0.035] px-2.5 py-2">
                        <p className="text-[8px] tracking-[0.12em] text-[#E8C98F]/45">
                          支撑总结
                        </p>
                        {item.supports.length > 0 ? (
                          <div className="mt-1 space-y-1">
                            {item.supports.slice(0, 2).map((support) => (
                              <p
                                key={support}
                                className="line-clamp-2 font-serif text-[9.5px] leading-relaxed text-[#F2E8D5]/50"
                              >
                                {support}
                              </p>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-1 text-[9px] leading-relaxed text-[#F2E8D5]/30">
                            未找到明确的主题映射，建议人工核验后再引用。
                          </p>
                        )}
                      </div>

                      <div className="mt-2 flex justify-end">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[8.5px] tracking-[0.08em] text-[#E8C98F]/45 transition-colors hover:text-[#E8C98F] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
                        >
                          查看知乎原文 ↗
                        </a>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
