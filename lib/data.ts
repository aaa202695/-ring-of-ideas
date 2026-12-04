/**
 * 话题数据读取层（仅服务端使用：依赖 node:fs，不要在客户端组件里 import）。
 *
 * 数据来源：data/topics/*.json，构建期由 Server Component 读取并静态渲染。
 * 结果在单进程内缓存；开发时修改 JSON 需重启 dev server 才能看到变更。
 */
import fs from "node:fs";
import path from "node:path";
import type { Topic, TopicCatalogEntry } from "./types";

const TOPICS_DIR = path.join(process.cwd(), "data", "topics");
const QUERIES_PATH = path.join(process.cwd(), "data", "queries.json");

let cache: Map<string, Topic> | null = null;

function loadAll(): Map<string, Topic> {
  if (cache) return cache;

  const topics = new Map<string, Topic>();

  if (fs.existsSync(TOPICS_DIR)) {
    const files = fs
      .readdirSync(TOPICS_DIR)
      .filter((file) => file.endsWith(".json"));

    for (const file of files) {
      const raw = fs.readFileSync(path.join(TOPICS_DIR, file), "utf8");
      const topic = JSON.parse(raw) as Topic;
      topics.set(topic.slug, topic);
    }
  }

  cache = topics;
  return topics;
}

/** 按 slug 取单个话题；不存在时返回 null */
export function getTopic(slug: string): Topic | null {
  return loadAll().get(slug) ?? null;
}

/** 全部话题，按 slug 字母序返回（稳定顺序，便于静态生成与首页排列） */
export function getAllTopics(): Topic[] {
  return [...loadAll().values()].sort((a, b) =>
    a.slug.localeCompare(b.slug, "en"),
  );
}

let catalogCache: TopicCatalogEntry[] | null = null;

/** 话题库目录：data/queries.json 中的全部候选话题，标注年轮数据是否已就绪 */
export function getTopicCatalog(): TopicCatalogEntry[] {
  if (catalogCache) return catalogCache;

  const withRings = loadAll();
  let entries: { slug: string; topic: string; range: [number, number] }[] = [];

  if (fs.existsSync(QUERIES_PATH)) {
    const parsed = JSON.parse(fs.readFileSync(QUERIES_PATH, "utf8")) as {
      topics?: { slug: string; topic: string; range: [number, number] }[];
    };
    entries = parsed.topics ?? [];
  }

  catalogCache = entries.map((entry) => ({
    slug: entry.slug,
    topic: entry.topic,
    range: entry.range,
    hasRings: withRings.has(entry.slug),
  }));
  return catalogCache;
}
