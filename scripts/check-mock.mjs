/**
 * mock 话题数据自检：结构、数量、占比、引用完整性、新词/消失词规则。
 * 用法：node scripts/check-mock.mjs data/topics/remote-work.json
 * 无第三方依赖；后续可用 scripts/validate.ts 取代。
 */
import fs from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("用法: node scripts/check-mock.mjs <topic.json>");
  process.exit(1);
}

const topic = JSON.parse(fs.readFileSync(file, "utf8"));
const errors = [];
const fail = (msg) => errors.push(msg);

/** 某年全部条目的可检索文本 */
function yearTexts(layer) {
  return [
    ...layer.questions.map((q) => q.title),
    ...layer.quotes.map((q) => q.text),
  ].join("\n");
}

const years = topic.layers.map((l) => l.year);
const [start, end] = topic.range;
for (let y = start; y <= end; y += 1) {
  if (!years.includes(y)) fail(`缺少年份 ${y}`);
}

const seenUrls = new Set();
let sampleSum = 0;

for (const layer of topic.layers) {
  const tag = `${layer.year}年`;
  sampleSum += layer.sampleCount;

  if (layer.themes.length !== 3) fail(`${tag}: 主题数应为 3，实际 ${layer.themes.length}`);
  const shareSum = layer.themes.reduce((s, t) => s + t.share, 0);
  if (Math.abs(shareSum - 1) > 0.001) fail(`${tag}: 主题 share 之和为 ${shareSum}`);
  for (const theme of layer.themes) {
    if (!(theme.label in topic.themePalette)) fail(`${tag}: 主题「${theme.label}」不在 themePalette 中`);
    if (!theme.itemIds.length) fail(`${tag}: 主题「${theme.label}」缺少 itemIds`);
  }

  if (layer.newTerms.length !== 2) fail(`${tag}: 新词应为 2 个，实际 ${layer.newTerms.length}`);
  if (layer.fadedTerms.length < 1 || layer.fadedTerms.length > 2)
    fail(`${tag}: 消失词应为 1–2 个，实际 ${layer.fadedTerms.length}`);

  if (layer.questions.length !== 3) fail(`${tag}: 问题应为 3 个`);
  if (layer.quotes.length !== 3) fail(`${tag}: 引文应为 3 条`);

  const ids = new Set([
    ...layer.questions.map((q) => q.itemId),
    ...layer.quotes.map((q) => q.itemId),
  ]);
  const checkIds = (label, itemIds) => {
    for (const id of itemIds) if (!ids.has(id)) fail(`${tag}: ${label} 引用了不存在的条目 ${id}`);
  };

  for (const theme of layer.themes) checkIds(`主题「${theme.label}」`, theme.itemIds);
  for (const term of [...layer.newTerms, ...layer.fadedTerms]) checkIds(`词「${term.term}」`, term.itemIds);
  if (layer.turningPoint) checkIds("转折点", layer.turningPoint.itemIds);

  const texts = yearTexts(layer);
  for (const term of layer.newTerms) {
    if (!texts.includes(term.term)) fail(`${tag}: 新词「${term.term}」未出现在当年条目原文中`);
    if (term.why.length > 30) fail(`${tag}: 词「${term.term}」why 超过 30 字（${term.why.length}）`);
  }
  for (const term of layer.fadedTerms) {
    if (texts.includes(term.term)) fail(`${tag}: 消失词「${term.term}」却出现在当年条目原文中`);
  }
  for (const theme of layer.themes) {
    if (theme.summary.length > 60) fail(`${tag}: 主题「${theme.label}」summary 超过 60 字`);
  }

  if (layer.turningPoint) {
    if (layer.year !== 2024) fail(`${tag}: 转折点只允许出现在 2024 年`);
    if (layer.turningPoint.description.length > 80) fail(`${tag}: 转折点 description 超过 80 字`);
    if (layer.turningPoint.prevYear !== layer.year - 1) fail(`${tag}: 转折点 prevYear 应为 ${layer.year - 1}`);
  }
  if (layer.year === 2024 && !layer.turningPoint) fail("2024年: 缺少转折点");

  for (const q of layer.questions) {
    if (seenUrls.has(q.url)) fail(`${tag}: URL 重复 ${q.url}`);
    seenUrls.add(q.url);
  }
  for (const q of layer.quotes) {
    if (seenUrls.has(q.url)) fail(`${tag}: URL 重复 ${q.url}`);
    seenUrls.add(q.url);
    if (!q.text.startsWith("[示例]")) fail(`${tag}: 引文未以 [示例] 开头`);
    if (q.author !== "示例作者") fail(`${tag}: 引文作者应为「示例作者」`);
    if (!q.date.startsWith(String(layer.year))) fail(`${tag}: 引文日期 ${q.date} 不在当年`);
  }
}

if (topic.isMock !== true) fail("缺少 isMock: true");
if (sampleSum !== topic.method.selected) fail(`sampleCount 总和 ${sampleSum} ≠ method.selected ${topic.method.selected}`);

const tpYears = topic.layers.filter((l) => l.turningPoint).map((l) => l.year);
if (tpYears.length !== 1 || tpYears[0] !== 2024) fail(`转折点年份异常: ${tpYears.join(",")}`);

const layer2024 = topic.layers.find((l) => l.year === 2024);
if (layer2024 && !layer2024.contrast) fail("2024年: 缺少 contrast");
if (layer2024?.contrast) {
  const prev = topic.layers.find((l) => l.year === layer2024.contrast.prevYear);
  const prevIds = new Set([
    ...(prev?.questions.map((q) => q.itemId) ?? []),
    ...(prev?.quotes.map((q) => q.itemId) ?? []),
  ]);
  const currIds = new Set([
    ...layer2024.questions.map((q) => q.itemId),
    ...layer2024.quotes.map((q) => q.itemId),
  ]);
  if (!prevIds.has(layer2024.contrast.prevQuoteId)) fail("contrast.prevQuoteId 在上一年不存在");
  if (!currIds.has(layer2024.contrast.currQuoteId)) fail("contrast.currQuoteId 在当年不存在");
}

if (errors.length) {
  console.error(`✗ ${errors.length} 个问题：`);
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}
console.log(`✓ ${file} 通过：${topic.layers.length} 年（${start}–${end}），样本合计 ${sampleSum}，引用完整。`);
