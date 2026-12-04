/**
 * 知乎站内搜索采集脚本
 *
 * 用法：
 *   npm run collect                    # 采集 data/queries.json 中的全部话题
 *   npm run collect -- --slug=remote-work   # 只采一个话题
 *
 * 认证：读取环境变量 ZHIHU_ACCESS_SECRET（依次尝试 .env.local、.env、进程环境）。
 *       密钥只用于请求头，绝不打印、绝不写入文件。
 * 缓存：data/cache/zhihu/<sha1(slug|year|variant)>.json，命中缓存不发请求。
 * 年份归属：条目按 CreateTime（回答/文章发布时间）归圈，而不是按查询年份——
 *           搜索是相关性排序，不保证只返回当年内容（项目书 §7.3）。
 * 输出：data/raw/<slug>/<year>.json（{ year, items }）与 data/raw/<slug>/stats.json。
 *
 * 测试用可选环境变量：ZHIHU_BASE_URL（默认 https://developer.zhihu.com），
 * 用于把请求指向本地 mock 服务，验证采集链路；正式采集不要设置它。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CollectStats, RawItem, RawLayer } from "../lib/types.ts";
import { classifyAd, isRelevant, normalizeTitle } from "../lib/filter.ts";

const DEFAULT_BASE_URL = "https://developer.zhihu.com";
const SEARCH_PATH = "/api/v1/content/zhihu_search";
const COUNT = 10;
const MIN_INTERVAL_MS = 1000;
/** 失败后的重试间隔：首次失败后依次等待 1s / 2s / 4s，共重试 3 次 */
const RETRY_DELAYS_MS = [1000, 2000, 4000];
const REQUEST_TIMEOUT_MS = 20000;

interface QueryTopic {
  slug: string;
  topic: string;
  range: [number, number];
  variants: string[];
}

// ---------------------------------------------------------------- 基础工具

function log(message: string): void {
  console.log(`[collect] ${message}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha1(input: string): string {
  return createHash("sha1").update(input).digest("hex");
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 读取 .env.local / .env（已存在的同名进程变量优先，不会被覆盖） */
function loadEnvFiles(): void {
  for (const name of [".env.local", ".env"]) {
    const file = path.join(process.cwd(), name);
    if (!fs.existsSync(file)) continue;
    try {
      process.loadEnvFile(file);
    } catch {
      log(`警告：${name} 解析失败，已跳过（不会输出其内容）`);
    }
  }
}

function parseArgs(argv: string[]): { slug: string | null } {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--slug=")) return { slug: arg.slice("--slug=".length) };
    if (arg === "--slug" && argv[i + 1]) return { slug: argv[i + 1] };
  }
  return { slug: null };
}

// ---------------------------------------------------------------- 缓存

const CACHE_DIR = path.join(process.cwd(), "data", "cache", "zhihu");

function cachePath(key: string): string {
  return path.join(CACHE_DIR, `${key}.json`);
}

function readCache(key: string): unknown | null {
  const file = cachePath(key);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  } catch {
    log(`警告：缓存 ${key}.json 无法解析，将重新请求`);
    return null;
  }
}

function writeCache(key: string, payload: unknown): void {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(cachePath(key), JSON.stringify(payload), "utf8");
}

// ---------------------------------------------------------------- 请求

let lastRequestAt = 0;

/** 全局请求节流：任意两次请求间隔 ≥ 1s（重试也计入） */
async function throttle(): Promise<void> {
  const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}

async function fetchSearch(
  query: string,
  secret: string,
  baseUrl: string,
): Promise<unknown> {
  const url = `${baseUrl}${SEARCH_PATH}?Query=${encodeURIComponent(query)}&Count=${COUNT}`;
  await throttle();
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${secret}`,
      "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  const payload = (await response.json()) as unknown;
  // 知乎接口在鉴权失败等情况下仍返回 HTTP 200，错误体现在 Code 上（如 20001）
  if (payload && typeof payload === "object" && "Code" in payload) {
    const code = (payload as Record<string, unknown>).Code;
    if (code !== 0 && code !== 200) {
      const message = (payload as Record<string, unknown>).Message ?? "";
      throw new Error(`API 错误 Code=${String(code)} ${String(message)}`);
    }
  }
  return payload;
}

async function fetchWithRetry(
  query: string,
  secret: string,
  baseUrl: string,
): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    if (attempt > 0) {
      const delay = RETRY_DELAYS_MS[attempt - 1];
      log(
        `「${query}」第 ${attempt} 次重试，${delay / 1000}s 后发起（上次失败：${errorText(lastError)}）`,
      );
      await sleep(delay);
    }
    try {
      return await fetchSearch(query, secret, baseUrl);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------- 响应解析与归一化

function looksLikeZhihuItem(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    ("ContentID" in value || "ContentId" in value)
  );
}

/**
 * API 返回结构未在文档中固定（实测为 { Code, Message, Data: [...] }），
 * 这里递归查找第一个“元素形如知乎条目”的数组，对结构变化更稳。
 */
function extractItems(payload: unknown, depth = 0): unknown[] {
  if (depth > 6) return [];
  if (Array.isArray(payload)) {
    if (payload.some(looksLikeZhihuItem)) return payload;
    for (const child of payload) {
      const found = extractItems(child, depth + 1);
      if (found.length > 0) return found;
    }
    return [];
  }
  if (payload && typeof payload === "object") {
    for (const child of Object.values(payload)) {
      const found = extractItems(child, depth + 1);
      if (found.length > 0) return found;
    }
  }
  return [];
}

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** CreateTime 可能是秒/毫秒时间戳或日期字符串，统一为 YYYY-MM-DD */
function formatDate(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? "" : toISODate(date);
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (/^\d{10,13}$/.test(text)) return formatDate(Number(text));
    const matched = text.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
    if (matched) {
      return `${matched[1]}-${matched[2].padStart(2, "0")}-${matched[3].padStart(2, "0")}`;
    }
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) return toISODate(date);
  }
  return "";
}

/** 搜索结果可能没有标题（回答没有题目），用正文首句前 40 字兜底 */
function deriveTitle(text: string): string {
  if (!text) return "";
  const firstSentence = text.split(/[。！？!?\n]/)[0] ?? "";
  return firstSentence.slice(0, 40);
}

function normalizeItem(raw: Record<string, unknown>): RawItem | null {
  const contentId = String(raw.ContentID ?? raw.ContentId ?? "").trim();
  if (!contentId) return null;

  const text = stripHtml(
    String(raw.ContentText ?? raw.Content ?? raw.Headline ?? ""),
  );
  const title =
    String(raw.Title ?? raw.QuestionTitle ?? "")
      .trim()
      .replace(/\s*[-–—]\s*知乎$/, "") || deriveTitle(text);

  return {
    itemId: `zhihu:${contentId}`,
    contentId,
    title,
    url: String(raw.Url ?? raw.URL ?? ""),
    author: String(raw.AuthorName ?? ""),
    votes: toNumber(raw.VoteUpCount),
    comments: toNumber(raw.CommentCount),
    createdAt: formatDate(raw.CreateTime ?? raw.CreatedTime),
    contentType: String(raw.ContentType ?? ""),
    authority: toNumber(raw.AuthorityLevel),
    excerpt: text.slice(0, 200),
  };
}

/** 从 createdAt（YYYY-MM-DD）取发布年份；无效返回 null */
function publishYear(item: RawItem): number | null {
  const matched = item.createdAt.match(/^(\d{4})-/);
  if (!matched) return null;
  const year = Number(matched[1]);
  return Number.isFinite(year) ? year : null;
}

// ---------------------------------------------------------------- 排序

/** 赞数 + 内容类型 + 相关性次数 + 年内时间；命中降权词的整体打 0.4 折 */
function rankScore(
  item: RawItem,
  keywords: string[],
  penalized: boolean,
): number {
  let score = item.votes;
  if (/answer|question|article/i.test(item.contentType)) score += 5;
  const text = `${item.title}\n${item.excerpt}`;
  score += keywords.filter((keyword) => text.includes(keyword)).length * 2;
  const month = Number(item.createdAt.slice(5, 7)) || 1;
  score += ((month - 1) / 11) * 1.5;
  if (penalized) score *= 0.4;
  return score;
}

// ---------------------------------------------------------------- 单话题采集

async function collectTopic(
  topic: QueryTopic,
  secret: string,
  baseUrl: string,
): Promise<CollectStats> {
  const [start, end] = topic.range;
  const years: number[] = [];
  for (let year = start; year <= end; year += 1) years.push(year);

  // 1) 拉取所有查询（缓存优先），收集原始条目
  const queries: CollectStats["queries"] = [];
  const collected: RawItem[] = [];
  let totalFailed = 0;

  for (const year of years) {
    for (const variant of topic.variants) {
      const query = `${variant} ${year}`;
      const key = sha1(`${topic.slug}|${year}|${variant}`);

      let payload = readCache(key);
      let status: CollectStats["queries"][number]["status"];

      if (payload !== null) {
        status = "cache";
        log(`「${query}」→ 缓存命中`);
      } else {
        try {
          payload = await fetchWithRetry(query, secret, baseUrl);
          writeCache(key, payload);
          status = "fetched";
          log(`「${query}」→ 请求成功`);
        } catch (error) {
          totalFailed += 1;
          log(`「${query}」→ 请求失败，已放弃：${errorText(error)}`);
          queries.push({ year, variant, status: "failed", recalled: 0 });
          continue;
        }
      }

      const items = extractItems(payload)
        .map((raw) => normalizeItem(raw as Record<string, unknown>))
        .filter((item): item is RawItem => item !== null);
      queries.push({ year, variant, status, recalled: items.length });
      collected.push(...items);
    }
  }

  // 2) 去重（全局）：ContentID + 规范化标题；同时统计按发布年归属的召回量
  const keywords = [topic.topic, ...topic.variants];
  const seenContentIds = new Set<string>();
  const seenTitles = new Set<string>();
  const uniqueByYear = new Map<number, RawItem[]>();
  for (const year of years) uniqueByYear.set(year, []);

  let recalledTotal = 0;
  let outOfRange = 0;
  let noDate = 0;
  const recalledByYear = new Map<number, number>();
  for (const year of years) recalledByYear.set(year, 0);

  for (const item of collected) {
    const year = publishYear(item);
    if (year === null) {
      noDate += 1;
      continue;
    }
    if (year < start || year > end) {
      outOfRange += 1;
      continue;
    }
    recalledTotal += 1;
    recalledByYear.set(year, (recalledByYear.get(year) ?? 0) + 1);

    const titleKey = normalizeTitle(item.title);
    if (seenContentIds.has(item.contentId)) continue;
    if (titleKey && seenTitles.has(titleKey)) continue;
    seenContentIds.add(item.contentId);
    if (titleKey) seenTitles.add(titleKey);
    uniqueByYear.get(year)?.push(item);
  }

  // 3) 相关性 + 去广告过滤，按年写文件
  const outDir = path.join(process.cwd(), "data", "raw", topic.slug);
  fs.mkdirSync(outDir, { recursive: true });

  const yearStats: CollectStats["years"] = [];
  let droppedAdsTotal = 0;

  for (const year of years) {
    const unique = uniqueByYear.get(year) ?? [];

    const kept: { item: RawItem; penalized: boolean }[] = [];
    let droppedAds = 0;
    for (const item of unique) {
      if (!isRelevant(item.title, item.excerpt, keywords)) continue;
      const ad = classifyAd(item.title);
      if (ad.drop) {
        droppedAds += 1;
        continue;
      }
      kept.push({ item, penalized: ad.penalized });
    }
    droppedAdsTotal += droppedAds;

    kept.sort(
      (a, b) =>
        rankScore(b.item, keywords, b.penalized) -
        rankScore(a.item, keywords, a.penalized),
    );

    const layer: RawLayer = { year, items: kept.map((entry) => entry.item) };
    fs.writeFileSync(
      path.join(outDir, `${year}.json`),
      JSON.stringify(layer, null, 2),
      "utf8",
    );

    yearStats.push({
      year,
      recalled: recalledByYear.get(year) ?? 0,
      deduped: unique.length,
      filtered: kept.length,
    });

    log(
      `${topic.slug} ${year}：按发布年召回 ${recalledByYear.get(year) ?? 0}，` +
        `去重后 ${unique.length}，过滤后 ${kept.length}（剔除广告 ${droppedAds}）`,
    );
  }

  const totals = {
    queries: queries.length,
    cached: queries.filter((q) => q.status === "cache").length,
    failed: totalFailed,
    recalled: recalledTotal,
    deduped: yearStats.reduce((sum, stat) => sum + stat.deduped, 0),
    filtered: yearStats.reduce((sum, stat) => sum + stat.filtered, 0),
    outOfRange,
    noDate,
  };

  const stats: CollectStats = {
    slug: topic.slug,
    topic: topic.topic,
    generatedAt: new Date().toISOString(),
    years: yearStats,
    queries,
    totals,
  };

  fs.writeFileSync(
    path.join(outDir, "stats.json"),
    JSON.stringify(stats, null, 2),
    "utf8",
  );

  log(
    `${topic.slug} 完成：查询 ${totals.queries}（缓存 ${totals.cached}，失败 ${totals.failed}），` +
      `按发布年召回 ${totals.recalled}（超出范围 ${outOfRange}，无日期 ${noDate}）` +
      ` → 去重 ${totals.deduped} → 过滤后 ${totals.filtered}，剔除广告 ${droppedAdsTotal}`,
  );

  return stats;
}

// ---------------------------------------------------------------- 主流程

function precheckSecrets(topics: QueryTopic[], secret: string): void {
  if (secret) return;
  const missing = topics
    .flatMap((topic) => {
      const years: number[] = [];
      for (let year = topic.range[0]; year <= topic.range[1]; year += 1) {
        years.push(year);
      }
      return years.flatMap((year) =>
        topic.variants.map((variant) => ({ topic, year, variant })),
      );
    })
    .filter(({ topic, year, variant }) => {
      const key = sha1(`${topic.slug}|${year}|${variant}`);
      return !fs.existsSync(cachePath(key));
    });

  if (missing.length > 0) {
    console.error(
      `[collect] 缺少 ZHIHU_ACCESS_SECRET，且有 ${missing.length} 个查询没有缓存。\n` +
        `请在 .env.local 中填写 ZHIHU_ACCESS_SECRET 后重试（该键仅用于请求头，不会被打印或写入任何文件）。`,
    );
    process.exit(1);
  }
}

async function main(): Promise<void> {
  loadEnvFiles();
  const args = parseArgs(process.argv.slice(2));

  const queriesFile = path.join(process.cwd(), "data", "queries.json");
  if (!fs.existsSync(queriesFile)) {
    console.error(`[collect] 找不到 ${queriesFile}`);
    process.exit(1);
  }
  const { topics } = JSON.parse(fs.readFileSync(queriesFile, "utf8")) as {
    topics: QueryTopic[];
  };

  const selected = args.slug
    ? topics.filter((topic) => topic.slug === args.slug)
    : topics;

  if (selected.length === 0) {
    console.error(
      `[collect] data/queries.json 中没有话题 "${args.slug}"。可用：${topics
        .map((topic) => topic.slug)
        .join(", ")}`,
    );
    process.exit(1);
  }

  const secret = process.env.ZHIHU_ACCESS_SECRET ?? "";
  const baseUrl = (process.env.ZHIHU_BASE_URL || DEFAULT_BASE_URL).replace(
    /\/$/,
    "",
  );
  precheckSecrets(selected, secret);

  let totalFailed = 0;
  for (const topic of selected) {
    const stats = await collectTopic(topic, secret, baseUrl);
    totalFailed += stats.totals.failed;
  }

  if (totalFailed > 0) {
    console.error(
      `[collect] 有 ${totalFailed} 个查询在重试后仍失败，对应年份的数据可能不完整，请检查网络或凭据后重跑（已成功的缓存会跳过）。`,
    );
    process.exitCode = 1;
  } else {
    log("全部完成。");
  }
}

main().catch((error: unknown) => {
  console.error(`[collect] 未预期的错误：${errorText(error)}`);
  process.exit(1);
});
