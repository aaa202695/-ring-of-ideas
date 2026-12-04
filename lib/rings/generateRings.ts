/**
 * 年轮几何生成器
 *
 * 把话题的 layers 排成一圈圈数据年轮：每一年是一条“年轮带”，最新年份在
 * 最内圈，越向外年份越早。带宽按样本量的对数拟合，带内按主题占比切成弧段，
 * 转折年是径向裂缝。
 *
 * 纯函数、无 DOM 依赖；同一份几何既能渲染成 SVG 交互层，也能在 3D 切面
 * 交接时画进 canvas 贴图，保证两处是同一张年轮。
 */

import type { Topic } from "@/lib/types";

export interface Harmonic {
  k: number;
  amp: number;
  phase: number;
}

export interface ThemeArc {
  label: string;
  share: number;
  color: string;
  path: string;
}

export interface YearBand {
  year: number;
  sampleCount: number;
  index: number;
  r0: number;
  r1: number;
  rMid: number;
  /** 年轮带外边界（画成一根略深的闭环） */
  outerPath: string;
  innerPath: string;
  /** 带内细纹理线，让一条“数据年轮”看起来像真实木纹 */
  companionPaths: string[];
  arcs: ThemeArc[];
  /** 整条带的环状命中区（evenodd 双环） */
  hitPath: string;
  crackPath: string | null;
  /** 主裂缝附近自然分叉的细裂口 */
  crackBranchPaths: string[];
  crackGlowWidth: number;
  label: { x: number; y: number };
  dominantTheme: string;
  isTurningPoint: boolean;
}

export interface FineRing {
  path: string;
  opacity: number;
  width: number;
}

export interface RingsLayout {
  bands: YearBand[];
  fineRings: FineRing[];
  pithRadius: number;
  woodPath: string;
  barkOuterPath: string;
  center: { x: number; y: number };
  woodRadius: number;
  barkRadius: number;
}

export interface RingsGeometryOptions {
  cx: number;
  cy: number;
  /** 髓心半径 */
  pithRadius?: number;
  /** 第一年（最早一年）的内半径 */
  innerRadius: number;
  /** 最外一年年轮带的外半径 */
  outerRadius: number;
  /** 年轮带之间的间隙 */
  gap?: number;
  seed?: number;
  /** 年份标签所在角度（弧度，默认略偏右下） */
  labelAngle?: number;
}

const TAU = Math.PI * 2;
const SAMPLES = 192;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeHarmonics(
  rng: () => number,
  specs: [number, number][],
): Harmonic[] {
  return specs.map(([k, amp]) => ({
    k,
    amp: amp * (0.75 + rng() * 0.5),
    phase: rng() * TAU,
  }));
}

function factor(harmonics: Harmonic[], theta: number): number {
  let f = 1;
  for (const h of harmonics) f += h.amp * Math.sin(h.k * theta + h.phase);
  return f;
}

/** 按角度采样闭合圆环点集 */
function sampleRing(
  cx: number,
  cy: number,
  radiusAt: (theta: number) => number,
  samples = SAMPLES,
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < samples; i++) {
    const theta = (i / samples) * TAU;
    const r = radiusAt(theta);
    pts.push([cx + Math.cos(theta) * r, cy + Math.sin(theta) * r]);
  }
  return pts;
}

/** 闭合 Catmull-Rom → 三次贝塞尔，得到平滑的木头轮廓 */
function closedSmoothPath(points: [number, number][]): string {
  const n = points.length;
  const f = (v: number) => (Math.round(v * 10) / 10).toString();
  let d = `M${f(points[0][0])} ${f(points[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + "Z";
}

/** 环带扇区：外沿顺时针、内沿逆时针，闭合成填充路径 */
function sectorPath(
  cx: number,
  cy: number,
  a0: number,
  a1: number,
  radiusOuter: (theta: number) => number,
  radiusInner: (theta: number) => number,
): string {
  const steps = Math.max(6, Math.ceil(((a1 - a0) / TAU) * 120));
  const f = (v: number) => (Math.round(v * 10) / 10).toString();
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const theta = a0 + ((a1 - a0) * i) / steps;
    const r = radiusOuter(theta);
    pts.push([cx + Math.cos(theta) * r, cy + Math.sin(theta) * r]);
  }
  for (let i = steps; i >= 0; i--) {
    const theta = a0 + ((a1 - a0) * i) / steps;
    const r = radiusInner(theta);
    pts.push([cx + Math.cos(theta) * r, cy + Math.sin(theta) * r]);
  }
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) d += `L${f(pts[i][0])} ${f(pts[i][1])}`;
  return d + "Z";
}

/** 从内向外的一条锯齿状径向裂缝 */
function crackPath(
  cx: number,
  cy: number,
  angle: number,
  rStart: number,
  rEnd: number,
  seed: number,
): string {
  const rng = mulberry32(seed);
  const steps = 14;
  const f = (v: number) => (Math.round(v * 10) / 10).toString();
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = rStart + (rEnd - rStart) * t;
    const theta = angle + (rng() - 0.5) * 0.03 + Math.sin(t * 9 + angle) * 0.008;
    const x = cx + Math.cos(theta) * r;
    const y = cy + Math.sin(theta) * r;
    d += i === 0 ? `M${f(x)} ${f(y)}` : `L${f(x)} ${f(y)}`;
  }
  return d;
}

/** 木材与树皮外轮廓：更强、更低频的起伏 */
export function woodOutlinePath(
  cx: number,
  cy: number,
  radius: number,
  seed: number,
  roughness: number,
): string {
  const rng = mulberry32(seed);
  const treeH = makeHarmonics(rng, [
    [1, 0.004],
    [2, 0.005],
    [3, 0.004],
  ]);
  const edgeH = makeHarmonics(rng, [
    [2, 0.55 * roughness],
    [3, 0.35 * roughness],
    [6, 0.18 * roughness],
    [11, 0.1 * roughness],
  ]);
  return closedSmoothPath(
    sampleRing(cx, cy, (t) => radius * factor(treeH, t) * factor(edgeH, t)),
  );
}

export function buildRingsLayout(
  topic: Topic,
  options: RingsGeometryOptions,
): RingsLayout {
  const {
    cx,
    cy,
    pithRadius = 16,
    innerRadius,
    outerRadius,
    gap = 7,
    seed = 20261204,
    labelAngle = 1.4,
  } = options;

  const rngTree = mulberry32(seed);
  // 整棵树共享的起伏：让各年轮像同一根树干里长出来的
  const treeH = makeHarmonics(rngTree, [
    [1, 0.006],
    [2, 0.007],
    [3, 0.006],
    [5, 0.005],
  ]);

  // 年轮的时间方向与常见树轮一致：髓心为最新一年，向树皮方向回溯历史。
  const layers = [...topic.layers].sort((a, b) => b.year - a.year);
  const count = layers.length;

  // 带宽按 log10(样本量 + 1) 拟合；总宽不足时等比收缩，保证全部落在木面内
  const weights = layers.map((l) => Math.max(0.9, Math.log10(l.sampleCount + 1)));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const available = outerRadius - innerRadius - gap * Math.max(0, count - 1);
  const scale = available / weightSum;

  const bands: YearBand[] = [];

  let cursor = innerRadius;
  layers.forEach((layer, index) => {
    const r0 = cursor;
    const r1 = r0 + weights[index] * scale;
    cursor = r1 + gap;

    const bandRng = mulberry32((seed ^ (layer.year * 2654435761)) >>> 0);
    const ringH = makeHarmonics(bandRng, [
      [2, 0.004],
      [3, 0.006],
      [4, 0.005],
      [6, 0.004],
    ]);

    const radiusAt = (base: number) => (theta: number) =>
      base * factor(treeH, theta) * factor(ringH, theta);
    const outerAt = radiusAt(r1);
    const innerAt = radiusAt(r0);

    const outerPath = closedSmoothPath(sampleRing(cx, cy, outerAt));
    const innerPath = closedSmoothPath(sampleRing(cx, cy, innerAt));

    // 带内细纹理线
    const companionPaths = [0.22, 0.45, 0.68, 0.86].map((frac, i) => {
      const h = makeHarmonics(
        mulberry32((seed + index * 977 + i * 131) >>> 0),
        [
          [3, 0.005],
          [5, 0.004],
          [8, 0.003],
        ],
      );
      const base = r0 + (r1 - r0) * frac;
      return closedSmoothPath(
        sampleRing(cx, cy, (t) => base * factor(treeH, t) * factor(h, t)),
      );
    });

    // 主题弧段：每年从顶部开始，带一点错位抖动避免接缝成一条直线
    const themes = layer.themes;
    const startJitter = (bandRng() - 0.5) * 0.14;
    let angleCursor = -Math.PI / 2 + startJitter;
    const arcs: ThemeArc[] = [];
    for (const theme of themes) {
      const sweep = Math.max(0, theme.share) * TAU;
      const a0 = angleCursor + 0.012;
      const a1 = angleCursor + sweep - 0.012;
      angleCursor += sweep;
      if (a1 <= a0) continue;
      arcs.push({
        label: theme.label,
        share: theme.share,
        color: topic.themePalette[theme.label] ?? "#8A6D3B",
        path: sectorPath(cx, cy, a0, a1, outerAt, innerAt),
      });
    }

    const isTurningPoint = Boolean(layer.turningPoint);
    let crack: string | null = null;
    const crackBranches: string[] = [];
    if (isTurningPoint) {
      const angle = -1.05 + (bandRng() - 0.5) * 0.6;
      const crackSeed = (seed + layer.year * 7) >>> 0;
      crack = crackPath(
        cx,
        cy,
        angle,
        pithRadius + 2,
        r1 + 14,
        crackSeed,
      );
      const branchStart = pithRadius + (r1 - pithRadius) * 0.38;
      crackBranches.push(
        crackPath(
          cx,
          cy,
          angle + 0.05,
          branchStart,
          r1 * 0.88,
          crackSeed + 17,
        ),
        crackPath(
          cx,
          cy,
          angle - 0.04,
          branchStart + (r1 - branchStart) * 0.34,
          r1 * 0.73,
          crackSeed + 31,
        ),
      );
    }

    const rMid = (r0 + r1) / 2;
    const labelRadius = rMid * 1.002;
    const dominant = [...themes].sort((a, b) => b.share - a.share)[0];

    bands.push({
      year: layer.year,
      sampleCount: layer.sampleCount,
      index,
      r0,
      r1,
      rMid,
      outerPath,
      innerPath,
      companionPaths,
      arcs,
      hitPath: `${outerPath}${innerPath}`,
      crackPath: crack,
      crackBranchPaths: crackBranches,
      crackGlowWidth: Math.max(5, (r1 - r0) * 0.28),
      label: {
        x: cx + Math.cos(labelAngle) * labelRadius,
        y: cy + Math.sin(labelAngle) * labelRadius,
      },
      dominantTheme: dominant?.label ?? "",
      isTurningPoint,
    });
  });

  // 与数据无关的细木纹：垫在数据年轮底下，补足真实截面的密度
  const rngFine = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const fineRings: FineRing[] = [];
  const fineCount = 96;
  for (let i = 0; i < fineCount; i++) {
    const t = i / (fineCount - 1);
    const base = pithRadius * 1.2 + t * (outerRadius + 12 - pithRadius * 1.2);
    const h = makeHarmonics(
      mulberry32((seed + i * 7919) >>> 0),
      [
        [2, 0.005],
        [3, 0.004],
        [5, 0.004],
        [7, 0.0025],
      ],
    );
    fineRings.push({
      path: closedSmoothPath(
        sampleRing(cx, cy, (theta) => base * factor(treeH, theta) * factor(h, theta)),
      ),
      opacity: 0.04 + rngFine() * 0.065,
      width: 0.55 + rngFine() * 0.75,
    });
  }

  return {
    bands,
    fineRings,
    pithRadius,
    center: { x: cx, y: cy },
    woodPath: woodOutlinePath(cx, cy, outerRadius + 16, seed ^ 0x51ed, 0.02),
    barkOuterPath: woodOutlinePath(cx, cy, outerRadius + 54, seed ^ 0xb4c5, 0.04),
    woodRadius: outerRadius + 16,
    barkRadius: outerRadius + 54,
  };
}
