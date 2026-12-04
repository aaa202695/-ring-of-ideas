import { Color, Euler, MathUtils, Quaternion, Vector3 } from "three";

/**
 * 程序化银杏树（遵循"层 / 团 / 透"三律）。
 * - 骨架：主干笔直穿冠，主枝分 5 个错开的轮层向外托出，层间留空；枝梢末端上扬。
 * - 叶相：图集每格是一小簇短枝贴生叶；叶片按"叶团"聚集，团内共享基准朝向、
 *   压成朝外的叶盘，少量随机翻转做闪点；颜色按冠内位置由外向内、由上向下转黄。
 * - 固定种子可复现；birth 字段供生长动画按序出现。
 */

export type TreeForm =
  | "layered"
  | "umbrella"
  | "tall"
  | "columnar"
  | "conical"
  | "weeping"
  | "ancient";

export interface TreeParams {
  seed: number;
  height?: number;
  /** 是否生成叶片（false 时只生成枝干骨架） */
  withLeaves?: boolean;
  /** 树形：layered = 层冠；umbrella = 宽伞（默认）；tall = 高冠 */
  form?: TreeForm;
  /** 叶片密度倍率（LOD 用），默认 1 */
  densityScale?: number;
  /** 是否裁枝（默认 true）。隐藏叶子看骨架时传 false，得到完整自然骨架 */
  pruneBranches?: boolean;
  /** 叶片卡片大小倍率（默认 1）：林带用更大的卡片，少量叶片也能铺满 */
  leafScale?: number;
  /** 叶空间倍率（默认 1）：叶团半径、叶盘厚度与叶卡一起放大，供放大两倍的古树使用 */
  leafSpace?: number;
  /** 覆盖树形的叶盘张角（默认取树形配置） */
  clumpSpread?: number;
  /** 覆盖树形的冠内压暗量（默认取树形配置） */
  innerDark?: number;
  /** 叶色整体向秋日金黄推的强度（默认 0；古树主角用） */
  golden?: number;
  /** 落叶加亮加量的倍率（默认 1）：只有主角树用，林带保持安静 */
  litterBoost?: number;
}

interface TreeFormConfig {
  crownCenterYT: number;
  crownRxT: number;
  crownRyT: number;
  layerTs: number[];
  layerProfiles: number[];
  limbCountChance: number;
  elevBase: number;
  elevStep: number;
  elevMin: number;
  lengthBase: number;
  curlBase: number;
  curlStep: number;
  tipLiftBase: number;
  tipLiftStep: number;
  clumpMin: number;
  clumpMax: number;
  fillAnchors: number;
  litterCount: number;
  litterRadius: number;
  /** 主干粗细倍率（古树用），默认 1 */
  trunkScale?: number;
  /** 枝梢下弯强度（垂枝形），0 表示不上不下弯 */
  droop?: number;
  /** 枝条摆动噪声倍率（古树虬曲用），默认 1 */
  wobble?: number;
  /** 冠底以上需要额外裁掉的低位横枝高度（相对冠底，古树用），0 表示不裁 */
  pruneBelow?: number;
  /** 裁枝面相对冠体包络的收缩系数（默认 1；越小枝端缩得越靠内） */
  pruneMargin?: number;
  /** 下端枝尖削短：低于这个水平半径的枝尖会被截到"帽"内（0 关闭） */
  trimLowRadius?: number;
  /** 削短作用的高度范围（相对冠底），从冠底线性放开到不受限 */
  trimLowHeight?: number;
  /** 冠体上收比例：0 为椭球，越大冠顶越尖（塔形用） */
  crownTaper?: number;
  /** 叶团下垂强度（垂枝形）：>0 时叶片在叶团内向下拉长成垂帘 */
  hang?: number;
  /** 补叶团沿层高的垂向抖动（默认 0.09），越小层缝越清晰 */
  fillJitter?: number;
  /** 冠底以下贴着主干的一圈净空半径：>0 时该范围内的叶子移除，露出树干 */
  trunkClearRadius?: number;
  /** 叶盘半径倍率（默认 1）：越大相邻叶团越咬合，冠更连片但单团更薄 */
  clumpSpread?: number;
  /** 冠内压暗量（默认 0）：把冠深处的叶子额外压黑，拉开冠缘与冠心的明暗 */
  innerDark?: number;
  /** 主枝起始粗细（相对该高度主干半径的倍率，默认 0.4）：古树用更粗的骨架 */
  limbRadius?: number;
}

const TREE_FORMS: Record<TreeForm, TreeFormConfig> = {
  // 层冠：四层"托盘"叠成的宝塔——层间大缝、每层层盘压平、梢头微翘
  layered: {
    crownCenterYT: 0.62,
    crownRxT: 0.42,
    crownRyT: 0.36,
    layerTs: [0.36, 0.51, 0.66, 0.81],
    layerProfiles: [0.9, 1.06, 0.95, 0.62],
    limbCountChance: 0.5,
    elevBase: 18,
    elevStep: 5,
    elevMin: 6,
    lengthBase: 0.32,
    curlBase: -0.025,
    curlStep: 0.002,
    tipLiftBase: 0.06,
    tipLiftStep: 0.02,
    clumpMin: 50,
    clumpMax: 70,
    fillAnchors: 110,
    fillJitter: 0.02,
    litterCount: 420,
    litterRadius: 4.6,
  },
  // 本版：参考实拍银杏的宽伞形——低位起枝、近水平层叠、冠宽约为高的 1.2 倍
  umbrella: {
    crownCenterYT: 0.6,
    crownRxT: 0.62,
    crownRyT: 0.34,
    layerTs: [0.26, 0.38, 0.5, 0.62, 0.74, 0.85],
    layerProfiles: [0.78, 0.95, 1.05, 1.05, 0.9, 0.7],
    limbCountChance: 0.6,
    elevBase: 10,
    elevStep: 5,
    elevMin: 4,
    lengthBase: 0.38,
    curlBase: -0.018,
    curlStep: 0.003,
    tipLiftBase: 0.022,
    tipLiftStep: 0.008,
    clumpMin: 55,
    clumpMax: 75,
    fillAnchors: 220,
    litterCount: 480,
    litterRadius: 6.0,
  },
  // 高冠形：主干露得高，冠在上部摊成宽而略扁的伞盖，像公园里的成年银杏
  tall: {
    crownCenterYT: 0.73,
    crownRxT: 0.55,
    crownRyT: 0.24,
    layerTs: [0.55, 0.64, 0.73, 0.82, 0.9],
    layerProfiles: [0.8, 1.0, 1.05, 0.95, 0.7],
    limbCountChance: 0.55,
    elevBase: 12,
    elevStep: 5,
    elevMin: 6,
    lengthBase: 0.34,
    curlBase: -0.014,
    curlStep: 0.003,
    tipLiftBase: 0.018,
    tipLiftStep: 0.008,
    clumpMin: 55,
    clumpMax: 75,
    fillAnchors: 230,
    litterCount: 460,
    litterRadius: 5.2,
  },
  // 柱形：窄高直立，枝条陡峭上收，像一根金色烛台
  columnar: {
    crownCenterYT: 0.6,
    crownRxT: 0.24,
    crownRyT: 0.44,
    layerTs: [0.26, 0.38, 0.5, 0.62, 0.74, 0.86],
    layerProfiles: [0.95, 1.0, 0.95, 0.85, 0.7, 0.5],
    limbCountChance: 0.5,
    elevBase: 34,
    elevStep: 4,
    elevMin: 20,
    lengthBase: 0.2,
    curlBase: 0.0,
    curlStep: 0.004,
    tipLiftBase: 0.03,
    tipLiftStep: 0.012,
    clumpMin: 50,
    clumpMax: 70,
    fillAnchors: 200,
    litterCount: 380,
    litterRadius: 3.8,
  },
  // 塔形：下宽上尖的圆锥，年轻银杏的体态
  conical: {
    crownCenterYT: 0.64,
    crownRxT: 0.46,
    crownRyT: 0.34,
    crownTaper: 0.8,
    layerTs: [0.3, 0.42, 0.54, 0.66, 0.78, 0.88],
    layerProfiles: [1.05, 1.0, 0.88, 0.72, 0.52, 0.34],
    limbCountChance: 0.5,
    elevBase: 20,
    elevStep: 6,
    elevMin: 10,
    lengthBase: 0.3,
    curlBase: 0.0,
    curlStep: 0.002,
    tipLiftBase: 0.02,
    tipLiftStep: 0.008,
    clumpMin: 50,
    clumpMax: 70,
    fillAnchors: 210,
    litterCount: 400,
    litterRadius: 4.2,
  },
  // 垂枝形：枝条先上扬，梢头再弯垂下来，像一挂金瀑布
  weeping: {
    crownCenterYT: 0.64,
    crownRxT: 0.55,
    crownRyT: 0.3,
    layerTs: [0.3, 0.42, 0.54, 0.66, 0.78, 0.88],
    layerProfiles: [0.95, 1.05, 1.0, 0.9, 0.75, 0.55],
    limbCountChance: 0.55,
    elevBase: 30,
    elevStep: 3,
    elevMin: 14,
    lengthBase: 0.36,
    curlBase: 0.02,
    curlStep: 0.002,
    tipLiftBase: 0.0,
    tipLiftStep: 0.0,
    droop: 0.85,
    hang: 3.2,
    trunkClearRadius: 0.9,
    clumpMin: 55,
    clumpMax: 75,
    fillAnchors: 100,
    litterCount: 520,
    litterRadius: 6.0,
  },
  // 古树形：粗短主干、低而舒展的巨冠、虬曲的粗枝
  ancient: {
    crownCenterYT: 0.46,
    crownRxT: 0.7,
    crownRyT: 0.26,
    layerTs: [0.24, 0.36, 0.48, 0.6, 0.72],
    layerProfiles: [1.0, 1.08, 1.02, 0.86, 0.62],
    limbCountChance: 0.7,
    elevBase: 15,
    elevStep: 5.5,
    elevMin: 0,
    lengthBase: 0.38,
    curlBase: -0.02,
    curlStep: 0.003,
    tipLiftBase: 0.02,
    tipLiftStep: 0.008,
    trunkScale: 1.9,
    wobble: 2.2,
    limbRadius: 0.58,
    trimLowRadius: 2.5,
    trimLowHeight: 2,
    clumpMin: 65,
    clumpMax: 90,
    fillAnchors: 250,
    clumpSpread: 1.3,
    innerDark: 0.55,
    litterCount: 560,
    litterRadius: 6.8,
  },
};

/** 树冠底缘高度：树干在此高度以下的部分是裸露的 */
export function crownBaseY(form: TreeForm, height: number): number {
  const cfg = TREE_FORMS[form];
  return (cfg.crownCenterYT - cfg.crownRyT) * height;
}

export interface BranchSegment {
  start: Vector3;
  end: Vector3;
  radiusStart: number;
  radiusEnd: number;
  birth: number;
  color: Color;
}

/** 一张叶片卡片：位置 + 朝向 + 大小 + 图集格 + 色调 + 生长时间 + 明暗 */
export interface LeafCard {
  position: Vector3;
  quaternion: Quaternion;
  scale: number;
  cell: number;
  color: Color;
  birth: number;
  shade: number;
}

export interface TreeData {
  segments: BranchSegment[];
  leaves: LeafCard[];
  height: number;
}

const UP = new Vector3(0, 1, 0);
const CARD_NORMAL = new Vector3(0, 0, 1);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 树皮纹理本身带颜色，这里只放明暗/冷暖的乘法系数 */
const BARK = {
  trunkBase: new Color(0.82, 0.78, 0.72),
  trunkTop: new Color(0.98, 0.93, 0.86),
  primary: new Color(0.92, 0.87, 0.8),
  secondary: new Color(0.82, 0.77, 0.7),
  twig: new Color(0.66, 0.62, 0.56),
};

/** 主干中心线：根部通直、正立在原点，向上才逐渐产生轻微弯曲 */
function trunkPoint(t: number, height: number): Vector3 {
  const bend = MathUtils.smoothstep(t, 0.12, 0.8);
  return new Vector3(
    bend * (Math.sin(t * 2.0 + 0.7) * 0.07 + t * t * 0.05),
    t * height,
    bend * Math.cos(t * 1.5 + 0.4) * 0.05,
  );
}

/** 银杏主干粗壮，向上缓慢收细；根颈是短而缓的一圈膨大，不是裙摆 */
function trunkRadius(t: number, height: number, scale = 1): number {
  const base = height * 0.038 * scale;
  const taper = 1 - 0.86 * Math.pow(t, 0.9);
  const collar = 1 + 0.18 * Math.exp(-t * 7);
  return Math.max(base * taper * collar, 0.006);
}

/**
 * 渲染用的树干半径：在平滑半径上叠低频起伏。
 * 只进树干几何，不动 trunkRadius——枝条的起点/粗细与叶片位置保持原样。
 */
function trunkSurfaceRadius(t: number, height: number, scale = 1): number {
  const r = trunkRadius(t, height, scale);
  const wobble =
    1 + 0.06 * Math.sin(t * 13.5 + 0.9) + 0.028 * Math.sin(t * 33.0 + 2.2);
  const knuckle = 1 + 0.06 * Math.exp(-t * 8.0) * Math.sin(t * 24.0 + 0.35);
  return r * wobble * knuckle;
}

interface LeafAnchor {
  position: Vector3;
  normal: Vector3;
  radius: number;
  birth: number;
}

interface CrownEnvelope {
  center: Vector3;
  rx: number;
  ry: number;
  rz: number;
  /** 冠体上收比例：0 为椭球，越大冠顶越尖 */
  taper?: number;
}

interface GrowContext {
  rng: () => number;
  segments: BranchSegment[];
  leaves: LeafCard[];
  anchors: LeafAnchor[];
  maxY: number;
  withLeaves: boolean;
  cfg?: TreeFormConfig;
  /** 叶片卡片大小倍率（默认 1），林带用更大的卡片铺满树冠 */
  leafScale?: number;
  /** 叶空间倍率（默认 1）：叶团整体放大，让叶冠的尺度跟上被放大的树 */
  leafSpace?: number;
  /** 叶色向金黄推的强度，0 为树形默认的绿黄过渡 */
  golden?: number;
  /** 落叶倍率（默认 1），林带保持原样 */
  litterBoost?: number;
}

const CROWN_EXP = 2.8;

/** 冠体在高度 y 处的水平收缩系数（塔形用）；椭球形恒为 1 */
function crownWidthScale(crown: CrownEnvelope, y: number): number {
  const taper = crown.taper ?? 0;
  if (taper <= 0) return 1;
  const u = MathUtils.clamp(
    (y - (crown.center.y - crown.ry)) / (crown.ry * 2),
    0,
    1,
  );
  return Math.max(0.12, 1 - taper * Math.pow(u, 1.15));
}

/** 冠体超椭球包络值，与撒叶用的包络一致；<= 1 在冠内 */
function crownExtent(crown: CrownEnvelope, p: Vector3): number {
  const bottom = crown.center.y - crown.ry;
  const taper = crown.taper ?? 0;
  if (taper > 0) {
    // 塔形：截锥包络，冠底到冠顶水平半径线性收窄，上下都不收成尖
    const u = (p.y - bottom) / (crown.ry * 2);
    if (u < -0.02 || u > 1.02) return 2;
    const w = Math.max(0.12, 1 - taper * Math.pow(MathUtils.clamp(u, 0, 1), 1.15));
    const dx = (p.x - crown.center.x) / (crown.rx * w);
    const dz = (p.z - crown.center.z) / (crown.rz * w);
    return dx * dx + dz * dz;
  }
  const dx = Math.abs((p.x - crown.center.x) / crown.rx);
  const dy = Math.abs((p.y - crown.center.y) / crown.ry);
  const dz = Math.abs((p.z - crown.center.z) / crown.rz);
  return Math.pow(dx, CROWN_EXP) + Math.pow(dy, CROWN_EXP) + Math.pow(dz, CROWN_EXP);
}

/** 秋银杏的颜色：外缘/上部先黄，内部/下部留黄绿 */
function seasonTint(rng: () => number, outer: number, heightT: number): Color {
  const t = MathUtils.clamp(outer * 0.7 + heightT * 0.45 - 0.18, 0, 1);
  const green = new Color(0.4, 0.5, 0.14);
  const gold = new Color(1.05, 0.75, 0.27);
  const tint = green.clone().lerp(gold, Math.pow(t, 0.9));
  return tint.multiplyScalar(0.82 + rng() * 0.34);
}

/** 古树主角的目标叶色：比默认秋色更亮、更偏金黄 */
const GOLDEN_TARGET = new Color(1.28, 0.96, 0.34);

function pushLeafCard(
  ctx: GrowContext,
  position: Vector3,
  normalHint: Vector3,
  scale: number,
  birth: number,
  shade: number,
  tint: Color,
  randomness: number,
  cellVariant?: number,
) {
  if (!ctx.withLeaves) return;
  const { rng, leaves } = ctx;

  // 约一成叶子完全随机朝向，做逆光闪点
  const quaternion =
    rng() < randomness
      ? new Quaternion().setFromEuler(
          new Euler(
            rng() * Math.PI * 2,
            rng() * Math.PI * 2,
            rng() * Math.PI * 2,
          ),
        )
      : (() => {
          const n = normalHint
            .clone()
            .normalize()
            .add(
              new Vector3(
                (rng() - 0.5) * 0.5,
                (rng() - 0.5) * 0.5,
                (rng() - 0.5) * 0.5,
              ),
            )
            .normalize();
          const q = new Quaternion().setFromUnitVectors(CARD_NORMAL, n);
          q.multiply(
            new Quaternion().setFromAxisAngle(
              CARD_NORMAL,
              rng() * Math.PI * 2,
            ),
          );
          return q;
        })();

  position.y = Math.min(position.y, ctx.maxY - 0.03);
  leaves.push({
    position,
    quaternion,
    scale,
    cell: cellVariant ?? Math.floor(rng() * 8),
    color: tint.clone(),
    birth: Math.min(birth, 0.99),
    shade,
  });
}

/** 在枝梢叶团里生成叶片：团内共享朝向，只有 5% 乱飞 */
function addLeafClump(
  ctx: GrowContext,
  crown: CrownEnvelope,
  anchor: LeafAnchor,
  minCount = 85,
  maxCount = 120,
) {
  const { rng } = ctx;
  const count = minCount + Math.floor(rng() * (maxCount - minCount + 1));
  // 叶盘越张越开，相邻叶团互相咬合成片；厚度略增，免得盘面变薄透视
  const spread = ctx.cfg?.clumpSpread ?? 1;
  const depthScale = 0.6 + 0.3 * (spread - 1);
  const leafSpace = ctx.leafSpace ?? 1;
  const innerDark = ctx.cfg?.innerDark ?? 0;

  // 叶团压扁成"叶盘"：沿法线薄、朝切向铺开，
  // 远看是一篷向外张开的叶面，而不是一团均匀的绒毛
  const normal = anchor.normal.clone().normalize();
  const helper = Math.abs(normal.y) > 0.92 ? new Vector3(1, 0, 0) : UP;
  const tangentA = new Vector3().crossVectors(normal, helper).normalize();
  const tangentB = new Vector3().crossVectors(normal, tangentA).normalize();

  for (let i = 0; i < count; i++) {
    const phi = rng() * Math.PI * 2;
    const discR = anchor.radius * leafSpace * spread * Math.pow(rng(), 0.4);
    const thin = (rng() - 0.5) * 2 * anchor.radius * leafSpace * depthScale;
    let position = anchor.position
      .clone()
      .addScaledVector(tangentA, Math.cos(phi) * discR)
      .addScaledVector(tangentB, Math.sin(phi) * discR)
      .addScaledVector(normal, thin);

    // 冠缘收拢：探出包络的叶轻轻往回收，轮廓才不会长毛
    const rel = position.clone().sub(crown.center);
    const outward = rel.length() / crown.ry;
    if (outward > 1) {
      const pull = MathUtils.clamp(1 - (outward - 1) * 0.45, 0.85, 1);
      position = crown.center.clone().addScaledVector(rel, pull);
    }

    const outer = MathUtils.clamp(outward, 0, 1.15);
    const heightT = MathUtils.clamp(
      (position.y - (crown.center.y - crown.ry)) / (crown.ry * 2),
      0,
      1,
    );
    // 垂枝形：叶团在锚点下方拉长成垂帘
    const hang = ctx.cfg?.hang ?? 0;
    if (hang > 0) {
      position.y -= hang * Math.pow(rng(), 1.4) * 0.5;
    }
    // 冠内是深琥珀而不是纯黑：越靠冠心压得越暗，但留一点透光的底
    const inside = MathUtils.clamp(1 - outer, 0, 1);
    const shade = MathUtils.clamp(
      0.07 +
        0.92 * outer +
        0.16 * heightT -
        innerDark * inside * inside +
        (rng() - 0.5) * 0.06,
      0.10,
      1.08,
    );

    const tint = seasonTint(rng, outer, heightT);
    const golden = ctx.golden ?? 0;
    if (golden > 0) {
      // 向金黄推：冠缘推得最狠，冠心留一点黄绿做层次
      tint.lerp(GOLDEN_TARGET, golden * (0.72 + 0.28 * outer));
    }
    pushLeafCard(
      ctx,
      position,
      anchor.normal,
      (0.17 + rng() * 0.07) * (ctx.leafScale ?? 1) * leafSpace,
      anchor.birth + rng() * 0.05,
      shade,
      tint,
      0.05,
    );
  }
}

/** 合冠叶：沿轮层高度补叶团，层间保持稀疏，让树冠连成整体又保留透光缝 */
function addCanopyFill(
  ctx: GrowContext,
  crown: CrownEnvelope,
  height: number,
  layerFractions: number[],
  anchorCount: number,
) {
  const { rng } = ctx;
  for (let i = 0; i < anchorCount; i++) {
    const layer = layerFractions[Math.floor(rng() * layerFractions.length)];
    const y = (layer + (rng() - 0.5) * (ctx.cfg?.fillJitter ?? 0.09)) * height;
    const dy = MathUtils.clamp((y - crown.center.y) / crown.ry, -0.98, 0.98);
    // 椭球冠按高度收缩；塔形冠是完全展宽，靠 crownWidthScale 收顶
    const horizontal = crown.taper && crown.taper > 0
      ? 1
      : Math.sqrt(Math.max(0, 1 - dy * dy));
    const rMax = crown.rx * horizontal * crownWidthScale(crown, y);
    const r = rMax * (0.35 + 0.65 * Math.sqrt(rng()));
    const theta = rng() * Math.PI * 2;
    const position = new Vector3(
      Math.cos(theta) * r,
      y,
      Math.sin(theta) * r,
    );
    const normal = position
      .clone()
      .sub(crown.center)
      .normalize()
      .addScaledVector(UP, 0.35)
      .normalize();
    addLeafClump(
      ctx,
      crown,
      {
        position,
        normal,
        radius: 0.22 + rng() * 0.16,
        birth: 0.72 + rng() * 0.18,
      },
      40,
      60,
    );
  }
}

/**
 * 树下散落的金叶。
 * boost > 1 时（主角树）：叶片加量放大，并顺着三圈同心环铺开，
 * 留出环间空地，顺带为"年轮"主题埋一条伏笔；林带用原样，保持安静。
 */
function addLitter(
  ctx: GrowContext,
  count: number,
  radiusMax: number,
  boost = 1,
) {
  const { rng } = ctx;
  const boosted = boost > 1;
  const total = Math.round(count * boost);
  const bands = [
    { r: 0.34, w: 0.1 },
    { r: 0.66, w: 0.09 },
    { r: 0.96, w: 0.08 },
  ];
  for (let i = 0; i < total; i++) {
    const angle = rng() * Math.PI * 2;
    let radius: number;
    if (boosted && rng() < 0.72) {
      const band = bands[Math.floor(rng() * bands.length)];
      radius = (band.r + (rng() - 0.5) * band.w) * radiusMax;
    } else {
      radius = 0.9 + Math.pow(rng(), 0.55) * radiusMax;
    }
    if (boosted) radius = Math.max(radius, 0.55);
    const position = new Vector3(
      Math.cos(angle) * radius,
      0.012 + rng() * 0.01,
      Math.sin(angle) * radius,
    );
    const tint = (
      boosted ? new Color(1.0, 0.66, 0.23) : new Color(0.95, 0.62, 0.2)
    ).multiplyScalar(0.9 + rng() * 0.35);
    pushLeafCard(
      ctx,
      position,
      UP,
      boosted ? (0.14 + rng() * 0.05) * 1.5 : 0.14 + rng() * 0.05,
      0.92 + rng() * 0.06,
      boosted ? 0.7 + rng() * 0.24 : 0.55 + rng() * 0.3,
      tint,
      0,
      7,
    );
  }
}

/**
 * 分枝生成器：
 *   depth 1 = 主枝（轮层枝），2 = 次枝，3 = 细枝（挂叶团）。
 *   curl：渐进的俯仰变化；tipLift：让枝梢末端上扬，"托光"。
 */
function growBranch(
  ctx: GrowContext,
  start: Vector3,
  direction: Vector3,
  length: number,
  radius: number,
  depth: 1 | 2 | 3,
  birth: number,
  curl: number,
  tipLift: number,
  phase: number,
): void {
  const { rng, segments } = ctx;
  const steps = depth === 1 ? 5 : depth === 2 ? 3 : 2;
  const stepLength = length / steps;
  const endRadius = radius * (depth === 3 ? 0.5 : 0.55);

  let position = start.clone();
  const dir = direction.clone().normalize();
  let rad = radius;

  for (let i = 1; i <= steps; i++) {
    const u = i / steps;
    const wobble = ctx.cfg?.wobble ?? 1;
    const droop = depth >= 2 ? (ctx.cfg?.droop ?? 0) : 0;
    dir.y +=
      curl +
      tipLift * u * u -
      droop * u * u +
      Math.sin(u * Math.PI * 2 + phase) * 0.006 * wobble;
    dir.x +=
      Math.sin(u * 2.4 + phase * 1.7) * 0.013 * wobble +
      (rng() - 0.5) * 0.02 * wobble;
    dir.z +=
      Math.cos(u * 2.1 + phase * 1.3) * 0.013 * wobble +
      (rng() - 0.5) * 0.02 * wobble;
    dir.normalize();

    const next = position.clone().addScaledVector(dir, stepLength);
    const nextRad = MathUtils.lerp(radius, endRadius, u);

    const color =
      depth === 1
        ? BARK.primary.clone().lerp(BARK.secondary, u * 0.6)
        : depth === 2
          ? BARK.secondary.clone()
          : BARK.twig.clone();
    color.multiplyScalar(0.92 + rng() * 0.16);

    segments.push({
      start: position.clone(),
      end: next.clone(),
      radiusStart: rad,
      radiusEnd: nextRad,
      birth: Math.min(birth + u * 0.03, 0.9),
      color,
    });

    // 细枝上挂叶团：梢部团大、中段团小
    if (depth === 3) {
      const isTip = i === steps;
      if (isTip || rng() < 0.8) {
        ctx.anchors.push({
          position: next.clone(),
          normal: dir.clone().addScaledVector(UP, 0.35).normalize(),
          radius: isTip ? 0.32 + rng() * 0.18 : 0.2 + rng() * 0.12,
          birth: Math.min(birth + 0.1 + u * 0.05, 0.95),
        });
      }
    }

    // 次枝中段也挂叶团，把轮层填厚
    if (depth === 2 && i >= 2 && rng() < 0.8) {
      ctx.anchors.push({
        position: next.clone(),
        normal: dir.clone().addScaledVector(UP, 0.35).normalize(),
        radius: 0.18 + rng() * 0.12,
        birth: Math.min(birth + 0.1 + u * 0.04, 0.95),
      });
    }

    // 次枝：主枝中段与末端抽生
    if (depth === 1 && i >= 2 && i <= 4 && rng() < 0.8) {
      const yaw = rng() * Math.PI * 2;
      const childDir = dir.clone().applyAxisAngle(UP, yaw);
      childDir.y += (rng() - 0.35) * 0.24;
      childDir.normalize();
      growBranch(
        ctx,
        next.clone(),
        childDir,
        length * (0.44 + rng() * 0.12),
        Math.max(rad * 0.55, 0.008),
        2,
        Math.min(birth + 0.06, 0.85),
        curl * 0.5,
        tipLift * 0.7,
        rng() * Math.PI * 2,
      );
    }

    // 细枝：次枝中段与末端抽生
    if (depth === 2 && i >= 1 && rng() < 0.85) {
      const yaw = rng() * Math.PI * 2;
      const childDir = dir.clone().applyAxisAngle(UP, yaw);
      childDir.y += (rng() - 0.4) * 0.3;
      childDir.normalize();
      growBranch(
        ctx,
        next.clone(),
        childDir,
        length * (0.45 + rng() * 0.16),
        Math.max(rad * 0.55, 0.005),
        3,
        Math.min(birth + 0.05, 0.9),
        curl * 0.4,
        tipLift * 0.8,
        rng() * Math.PI * 2,
      );
    }

    position = next;
    rad = nextRad;
  }

  // 末端分叉
  if (depth < 3) {
    const childCount = depth === 1 ? 2 + (rng() < 0.5 ? 1 : 0) : 2 + (rng() < 0.4 ? 1 : 0);
    const yawBase = rng() * Math.PI * 2;
    for (let c = 0; c < childCount; c++) {
      const yaw = yawBase + (c * Math.PI * 2) / childCount + (rng() - 0.5) * 0.7;
      const childDir = dir.clone().applyAxisAngle(UP, yaw);
      childDir.y += (rng() - 0.4) * 0.26;
      childDir.normalize();
      growBranch(
        ctx,
        position.clone(),
        childDir,
        length * (depth === 1 ? 0.44 : 0.46) * (0.9 + rng() * 0.2),
        Math.max(rad * 0.55, depth === 1 ? 0.008 : 0.005),
        (depth + 1) as 2 | 3,
        Math.min(birth + 0.07, 0.9),
        curl * 0.5,
        tipLift * 0.85,
        rng() * Math.PI * 2,
      );
    }

    // 次枝末端也挂一个小叶团，填补轮层外侧
    if (depth === 2) {
      ctx.anchors.push({
        position: position.clone(),
        normal: dir.clone().addScaledVector(UP, 0.35).normalize(),
        radius: 0.2 + rng() * 0.1,
        birth: Math.min(birth + 0.12, 0.95),
      });
    }
  }
}

/** 削枝后的粗枝末端：补一小截收尖，不再露出平切的断面 */
function capPrunedTips(segments: BranchSegment[]): BranchSegment[] {
  const key = (v: Vector3) =>
    `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
  const hasChild = new Set(segments.map((seg) => key(seg.start)));
  const caps: BranchSegment[] = [];
  for (const seg of segments) {
    if (seg.radiusEnd < 0.022) continue;
    if (hasChild.has(key(seg.end))) continue;
    const dir = seg.end.clone().sub(seg.start);
    if (dir.lengthSq() < 1e-8) continue;
    dir.normalize();
    // 短而钝的收口：像自然折断的枝桩，而不是削尖的铅笔
    const capLen = Math.min(0.2, Math.max(0.06, seg.radiusEnd * 0.7));
    caps.push({
      start: seg.end.clone(),
      end: seg.end.clone().addScaledVector(dir, capLen),
      radiusStart: seg.radiusEnd,
      radiusEnd: Math.max(0.004, seg.radiusEnd * 0.12),
      birth: Math.min(seg.birth + 0.01, 0.95),
      color: seg.color.clone().multiplyScalar(0.9),
    });
  }
  return caps.length ? segments.concat(caps) : segments;
}

export function generateTree({
  seed,
  height = 5.6,
  withLeaves = true,
  form = "umbrella",
  densityScale = 1,
  pruneBranches = true,
  leafScale = 1,
  leafSpace = 1,
  clumpSpread,
  innerDark,
  golden = 0,
  litterBoost = 1,
}: TreeParams): TreeData {
  const baseCfg = TREE_FORMS[form];
  // 林带会覆盖叶盘张角/冠内压暗，不改动树形预设本身
  const cfg: TreeFormConfig =
    clumpSpread === undefined && innerDark === undefined
      ? baseCfg
      : {
          ...baseCfg,
          clumpSpread: clumpSpread ?? baseCfg.clumpSpread,
          innerDark: innerDark ?? baseCfg.innerDark,
        };
  const trunkScale = cfg.trunkScale ?? 1;
  const rng = mulberry32(seed);
  const segments: BranchSegment[] = [];
  const leaves: LeafCard[] = [];
  const ctx: GrowContext = {
    rng,
    segments,
    leaves,
    anchors: [],
    maxY: height * 1.16,
    withLeaves,
    cfg,
    leafScale,
    leafSpace,
    golden,
    litterBoost,
  };

  // ---- 主干：根部通直穿冠，顶梢收在冠顶以内，不外露光杆 ----
  const trunkSteps = 26;
  const trunkEndT = 0.94;
  for (let i = 0; i < trunkSteps; i++) {
    const t0 = (i / trunkSteps) * trunkEndT;
    const t1 = ((i + 1) / trunkSteps) * trunkEndT;
    const start = trunkPoint(t0, height);
    const end = trunkPoint(t1, height);
    const color = BARK.trunkBase
      .clone()
      .lerp(BARK.trunkTop, Math.pow(t0, 0.75));
    color.multiplyScalar(0.94 + rng() * 0.12);
    segments.push({
      start,
      end,
      radiusStart: trunkSurfaceRadius(t0, height, trunkScale),
      radiusEnd: trunkSurfaceRadius(t1, height, trunkScale),
      birth: 0.02 + t0 * 0.24,
      color,
    });
  }

  // ---- 根：不生成，主干直接在根部收住（保留旧的随机数消耗，枝条与叶片保持不变） ----
  for (let i = 0; i < 5; i++) {
    rng(); // 原方位抖动
    rng(); // 原根长
  }

  // 用于叶色/明暗的参考冠体（宽伞形或层冠形由树形参数决定）
  const crown: CrownEnvelope = {
    center: new Vector3(0, height * cfg.crownCenterYT, 0),
    rx: height * cfg.crownRxT,
    ry: height * cfg.crownRyT,
    rz: height * cfg.crownRxT,
    taper: cfg.crownTaper ?? 0,
  };

  // ---- 主枝：错开的轮层，层间留缝，枝梢末端上扬 ----
  const layerTs = cfg.layerTs;
  const layerProfile = cfg.layerProfiles;

  for (let layer = 0; layer < layerTs.length; layer++) {
    const t = layerTs[layer] + (rng() - 0.5) * 0.012;
    const center = trunkPoint(t, height);
    const trunkR = trunkRadius(t, height, trunkScale);
    const count = 3 + (rng() < cfg.limbCountChance ? 1 : 0);
    const baseAz = rng() * Math.PI * 2 + layer * 0.8;

    for (let j = 0; j < count; j++) {
      const az =
        baseAz + (j * Math.PI * 2) / count + (rng() - 0.5) * 0.5;
      // 下部枝条接近水平，往上逐渐抬升（具体角度由树形决定）
      const elevDeg =
        cfg.elevBase + cfg.elevStep * layer + (rng() - 0.5) * 8;
      const elevation = MathUtils.degToRad(Math.max(cfg.elevMin, elevDeg));
      const dir = new Vector3(
        Math.cos(az) * Math.cos(elevation),
        Math.sin(elevation),
        Math.sin(az) * Math.cos(elevation),
      );
      const start = center
        .clone()
        .addScaledVector(
          new Vector3(Math.cos(az), 0, Math.sin(az)),
          trunkR * 0.45,
        );
      const length =
        height * cfg.lengthBase * layerProfile[layer] * (0.9 + rng() * 0.2);
      // 下层微垂、上层上扬；枝梢末端再抬一次
      const curl =
        cfg.curlBase + cfg.curlStep * layer + (rng() - 0.5) * 0.008;
      const tipLift = cfg.tipLiftBase + cfg.tipLiftStep * layer;
      growBranch(
        ctx,
        start,
        dir,
        length,
        Math.max(
          trunkR * (cfg.limbRadius ?? 0.4) * (0.85 + rng() * 0.3),
          0.013,
        ),
        1,
        0.22 + layer * 0.045,
        curl,
        tipLift,
        rng() * Math.PI * 2,
      );
    }
  }

  // 顶梢的几团叶，收住树冠但不封死
  for (let i = 0; i < 5; i++) {
    const t = 0.88 + i * 0.018;
    const theta = rng() * Math.PI * 2;
    const r = (0.12 + rng() * 0.4) * crownWidthScale(crown, t * height);
    ctx.anchors.push({
      position: new Vector3(
        Math.cos(theta) * r,
        t * height,
        Math.sin(theta) * r,
      ),
      normal: new Vector3(
        Math.cos(theta) * 0.4,
        1,
        Math.sin(theta) * 0.4,
      ).normalize(),
      radius: 0.22 + rng() * 0.12,
      birth: 0.82 + i * 0.02,
    });
  }

  // ---- 叶片：叶团 + 合冠叶 + 树下落叶 ----
  if (withLeaves) {
    const clumpMin = Math.max(6, Math.round(cfg.clumpMin * densityScale));
    const clumpMax = Math.max(clumpMin + 2, Math.round(cfg.clumpMax * densityScale));
    const fillCount = Math.max(10, Math.round(cfg.fillAnchors * densityScale));
    for (const anchor of ctx.anchors) {
      addLeafClump(ctx, crown, anchor, clumpMin, clumpMax);
    }
    addCanopyFill(ctx, crown, height, layerTs, fillCount);
    addLitter(ctx, cfg.litterCount, cfg.litterRadius, ctx.litterBoost ?? 1);
  }

  // ---- 削枝：枝端探出叶冠的段落不再渲染（只删枝干几何，叶片生成保持不变） ----
  const crownBottom = crown.center.y - crown.ry;
  const pruneBelow = cfg.pruneBelow ?? 0;
  const pruneLimit = Math.pow(cfg.pruneMargin ?? 1, CROWN_EXP);
  const trimLow = cfg.trimLowRadius ?? 0;
  const trimHeight = cfg.trimLowHeight ?? 0;

  // 低处收得紧、高处放开：枝尖的"帽"
  const capAt = (p: Vector3): number => {
    if (trimLow <= 0) return Infinity;
    const t = MathUtils.clamp((p.y - crownBottom) / trimHeight, 0, 1);
    return trimLow + (crown.rx - trimLow) * t * t;
  };

  let visibleSegments: BranchSegment[] = segments;
  if (pruneBranches) {
    visibleSegments = [];
    for (const seg of segments) {
      // 树干与根部不参与裁枝
      if (Math.min(seg.start.y, seg.end.y) <= crownBottom) {
        visibleSegments.push(seg);
        continue;
      }
      // 冠底附近的低位横枝：整段裁掉（保留开关）
      if (
        pruneBelow > 0 &&
        seg.end.y < crownBottom + pruneBelow &&
        Math.hypot(seg.end.x, seg.end.z) > 1
      ) {
        continue;
      }
      // 下端枝尖削短：出"帽"的段落二分截短到帽内
      let out = seg;
      if (trimLow > 0 && Math.hypot(seg.end.x, seg.end.z) > capAt(seg.end)) {
        let lo = 0;
        let hi = 1;
        for (let k = 0; k < 12; k++) {
          const m = (lo + hi) / 2;
          const p = seg.start.clone().lerp(seg.end, m);
          if (Math.hypot(p.x, p.z) > capAt(p)) hi = m;
          else lo = m;
        }
        if (lo <= 0.02) continue;
        out = {
          ...seg,
          end: seg.start.clone().lerp(seg.end, lo),
          radiusEnd: MathUtils.lerp(seg.radiusStart, seg.radiusEnd, lo),
        };
        if (out.radiusEnd < 0.006) continue;
      }
      // 仍探出叶冠包络的枝端不渲染
      if (crownExtent(crown, out.end) > pruneLimit) continue;
      visibleSegments.push(out);
    }
  }

  visibleSegments = capPrunedTips(visibleSegments);

  // ---- 树干净空：冠底以下、主干附近不放叶子，露出带纹理的树干 ----
  const clearRadius = cfg.trunkClearRadius ?? 0;
  const finalLeaves =
    clearRadius > 0
      ? leaves.filter((leaf) => {
          if (leaf.position.y >= crownBottom) return true;
          return Math.hypot(leaf.position.x, leaf.position.z) >= clearRadius;
        })
      : leaves;

  return { segments: visibleSegments, leaves: finalLeaves, height };
}
