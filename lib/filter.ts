/**
 * 采集过滤规则：去广告、标题规范化、相关性判断。
 *
 * 规则集中在此文件，可随时调整；collect.ts 只消费这里的函数与配置。
 * drop    = 直接剔除（明显导流、招商类）
 * penalize = 保留但降权（软文倾向的营销词）
 */
export interface AdRule {
  term: string;
  action: "drop" | "penalize";
}

export const AD_RULES: AdRule[] = [
  { term: "哪家好", action: "drop" },
  { term: "代理", action: "drop" },
  { term: "招商", action: "drop" },
  { term: "加盟", action: "drop" },
  { term: "什么值得买", action: "drop" },
  { term: "方案", action: "penalize" },
  { term: "落地", action: "penalize" },
  { term: "盘点", action: "penalize" },
  { term: "测评", action: "penalize" },
  { term: "推荐", action: "penalize" },
  { term: "合集", action: "penalize" },
  { term: "首选", action: "penalize" },
  { term: "排行榜", action: "penalize" },
  { term: "十大", action: "penalize" },
];

/** 规范化标题：去掉空格、标点、符号并转小写，用于去重 */
export function normalizeTitle(title: string): string {
  return title.replace(/[\s　\p{P}\p{S}]/gu, "").toLowerCase();
}

export interface AdVerdict {
  /** 命中 drop 规则，应剔除 */
  drop: boolean;
  /** 命中降权词，保留但排名靠后 */
  penalized: boolean;
  /** 命中的规则词，便于日志与人工复核 */
  hits: string[];
}

export function classifyAd(title: string): AdVerdict {
  const hits: string[] = [];
  let drop = false;
  let penalized = false;

  for (const rule of AD_RULES) {
    if (title.includes(rule.term)) {
      hits.push(rule.term);
      if (rule.action === "drop") drop = true;
      else penalized = true;
    }
  }

  return { drop, penalized, hits };
}

/** 相关性：标题或摘录包含话题词或任一同义变体 */
export function isRelevant(
  title: string,
  excerpt: string,
  keywords: string[],
): boolean {
  const text = `${title}\n${excerpt}`;
  return keywords.some((keyword) => text.includes(keyword));
}
