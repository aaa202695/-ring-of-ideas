/**
 * 观念年轮 · 数据模型
 * 与项目书 §7.5 话题 JSON Schema 一一对应。
 * 所有分析性文字都通过 itemIds 挂到具体条目，无来源不下结论。
 */

/** 某一年中的一个主题分段（年轮上的一段弧） */
export interface Theme {
  label: string;
  /** 占全年样本的比例，同一层内各主题 share 之和约为 1 */
  share: number;
  /** ≤60 字主题概述 */
  summary: string;
  /** 服务端缓存的刘看山口吻总结；缺失时回退到 summary */
  voiceSummary?: string;
  itemIds: string[];
  /** 后端按主题预先分组的代表问题；旧数据可省略，由前端回退过滤 */
  questions?: Question[];
  /** 后端按主题预先分组的高赞原文；旧数据可省略，由前端回退过滤 */
  quotes?: Quote[];
  /** 后端先按问题 ID 分类、再合并了高赞原文的代表问题 */
  questionGroups?: RepresentativeQuestionGroup[];
}

/** 新词 / 消失词。why ≤30 字，必须挂依据条目（消失词可为空数组：依据是"缺席"） */
export interface Term {
  term: string;
  why: string;
  /** 新词为本年命中条目；退场词为上一年命中条目 */
  itemIds: string[];
}

/** 转折点：年轮上的径向裂缝，仅在该年存在时出现 */
export interface TurningPoint {
  title: string;
  /** ≤80 字，必须挂 itemIds */
  description: string;
  prevYear: number;
  itemIds: string[];
}

/** 代表问题 */
export interface Question {
  title: string;
  url: string;
  votes: number;
  itemId: string;
  contentType?: string;
}

export interface RepresentativeQuestionGroup extends Question {
  quotes: Quote[];
}

/** 高赞观点引文，逐字摘录不润色 */
export interface Quote {
  /** 原文标题；旧数据可省略 */
  title?: string;
  text: string;
  author: string;
  votes: number;
  /** ISO 日期，如 "2020-02-03" */
  date: string;
  url: string;
  itemId: string;
  contentType?: string;
}

/** 跨年对照：转折年前后两年各一条代表引文 */
export interface Contrast {
  prevYear: number;
  /** ≤60 字对照说明 */
  note: string;
  prevQuoteId: string;
  currQuoteId: string;
}

/** 年轮的一圈 = 一年 */
export type AnnualChangeType =
  | "turn"
  | "shift"
  | "new_variable"
  | "continuation"
  | "decline"
  | "insufficient";

/** 后端规则分析得到的年度洞察，前端只负责展示 */
export interface AnnualInsight {
  changeType: AnnualChangeType;
  headline: string;
  explanation: string;
  tension: string | null;
  watch: string | null;
  evidenceIds: string[];
  confidence: "high" | "medium" | "low";
}

export interface Layer {
  year: number;
  sampleCount: number;
  /** 服务端缓存的刘看山口吻年度总结；缺失时回退到 insight */
  voiceSummary?: string;
  themes: Theme[];
  newTerms: Term[];
  fadedTerms: Term[];
  turningPoint: TurningPoint | null;
  /** 新后端生成；旧数据或演示数据可能没有 */
  insight?: AnnualInsight;
  questions: Question[];
  quotes: Quote[];
  contrast?: Contrast;
}

/** 采集阶段的归一化条目（data/raw/<slug>/<year>.json 的 items 元素） */
export interface RawItem {
  /** "zhihu:" + contentId */
  itemId: string;
  contentId: string;
  title: string;
  url: string;
  author: string;
  votes: number;
  comments: number;
  /** YYYY-MM-DD；无法解析时为空字符串 */
  createdAt: string;
  /** 原样保留 API 返回值（数字类型映射未知，不臆造） */
  contentType: string;
  authority: number;
  /** 正文摘录，≤200 字 */
  excerpt: string;
}

/** data/raw/<slug>/<year>.json 的结构 */
export interface RawLayer {
  year: number;
  items: RawItem[];
}

/** data/raw/<slug>/stats.json 的结构 */
export interface CollectStats {
  slug: string;
  topic: string;
  generatedAt: string;
  /** 按发布年归属的每层统计：recalled 为该年原始召回次数，deduped 为去重后条目数 */
  years: {
    year: number;
    recalled: number;
    deduped: number;
    filtered: number;
  }[];
  /** 每条查询（话题 × 查询年份 × 变体）的结果状态 */
  queries: {
    year: number;
    variant: string;
    status: "cache" | "fetched" | "failed";
    recalled: number;
  }[];
  totals: {
    queries: number;
    cached: number;
    failed: number;
    recalled: number;
    deduped: number;
    filtered: number;
    /** CreateTime 不在该话题年份区间内、被丢弃的条目数 */
    outOfRange: number;
    /** CreateTime 无法解析、被丢弃的条目数 */
    noDate: number;
  };
}

/** 一个话题的完整数据 */
export interface Topic {
  slug: string;
  topic: string;
  range: [number, number];
  /** 一句话变化摘要 */
  summary: string;
  /** 主题名 → 颜色，颜色取自固定色板 */
  themePalette: Record<string, string>;
  layers: Layer[];
  method: {
    queries: number;
    recalled: number;
    selected: number;
    note: string;
  };
  /** 值为 true 表示整份数据为虚构示例，仅用于开发与演示流程 */
  isMock?: boolean;
}

/** 话题库目录项（data/queries.json）：hasRings 表示年轮数据已整理、可交互 */
export interface TopicCatalogEntry {
  slug: string;
  topic: string;
  range: [number, number];
  hasRings: boolean;
}
