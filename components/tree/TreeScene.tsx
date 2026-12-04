"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  crownBaseY,
  generateTree,
  type TreeData,
  type TreeForm,
} from "@/lib/tree/generateTree";

interface TreeSceneProps {
  seed: number;
  showLeaves: boolean;
  form: TreeForm;
  /** 递增触发切面运镜：镜头直接转向并正对年轮切面 */
  cutSignal?: number;
  /** 年轮切面画布（由话题数据渲染，见 lib/rings/renderRingsCanvas） */
  cutCanvas?: HTMLCanvasElement | null;
  /** 镜头已对正切面，可交接 SVG 年轮层 */
  onCutReady?: () => void;
  /** 递增触发复位：撤回切面、恢复树与镜头 */
  resetSignal?: number;
}

const TREE_DPR_CAP = 1.5;

/** 切面高度与半径：古树主干在这个高度约 0.78m 粗 */
const CUT_HEIGHT = 1.2;
const CUT_CAMERA_DURATION_MS = 1500;

interface CutRun {
  start: number;
  camFrom: THREE.Vector3;
  targetFrom: THREE.Vector3;
  upFrom: THREE.Vector3;
  camTo: THREE.Vector3;
  targetTo: THREE.Vector3;
  upTo: THREE.Vector3;
  controlPoint: THREE.Vector3;
  group: THREE.Group;
  cutHeight: number;
  cutRadius: number;
  texture: THREE.CanvasTexture;
  stumpTexture: THREE.CanvasTexture;
  faceMat: THREE.MeshBasicMaterial;
  stumpMat: THREE.MeshBasicMaterial;
  rimMat: THREE.MeshBasicMaterial;
  shock: THREE.Mesh;
  shockMat: THREE.MeshBasicMaterial;
  impactBlade: THREE.Group;
  impactBladeMat: THREE.MeshBasicMaterial;
  impactBladeRimMat: THREE.MeshBasicMaterial;
  flash: HTMLDivElement | null;
  ready: boolean;
  /** 减少动态效果：直接呈现切面，不播放运镜 */
  instant: boolean;
}

/* ---------------- 程序化纹理 ---------------- */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type LeafPalette = [string, string];

const LEAF_PALETTES: LeafPalette[] = [
  ["#f2e2ab", "#fbf0c9"],
  ["#efe0a2", "#f8edc2"],
  ["#ece1a8", "#f7eec8"],
  ["#f5e7b6", "#fdf5d6"],
  ["#efe3ad", "#f9f0cc"],
  ["#f1e4aa", "#fbf2cf"],
  ["#eadd9f", "#f6ebc0"],
  ["#f0e6b3", "#faf3d1"],
];

function drawGinkgoLeaf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  angle: number,
  palette: LeafPalette,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // 叶柄
  ctx.strokeStyle = "rgba(122, 84, 36, 0.55)";
  ctx.lineWidth = Math.max(1.5, r * 0.028);
  ctx.beginPath();
  ctx.moveTo(0, r * 0.16);
  ctx.lineTo(0, 0);
  ctx.stroke();

  // 扇形叶面（顶部带银杏缺口）
  const gradient = ctx.createLinearGradient(0, 0, 0, -r);
  gradient.addColorStop(0, palette[0]);
  gradient.addColorStop(1, palette[1]);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-r * 0.55, -r * 0.5, -r * 0.95, -r * 0.85);
  ctx.quadraticCurveTo(-r * 0.5, -r * 1.03, -r * 0.14, -r * 0.9);
  ctx.quadraticCurveTo(0, -r * 0.8, r * 0.14, -r * 0.9);
  ctx.quadraticCurveTo(r * 0.5, -r * 1.03, r * 0.95, -r * 0.85);
  ctx.quadraticCurveTo(r * 0.55, -r * 0.5, 0, 0);
  ctx.closePath();
  ctx.fill();

  // 叶脉
  ctx.strokeStyle = "rgba(146, 94, 26, 0.32)";
  ctx.lineWidth = Math.max(1, r * 0.012);
  for (let v = -4; v <= 4; v++) {
    const a = (v / 4) * 0.95;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.06);
    ctx.lineTo(Math.sin(a) * r * 0.88, -Math.cos(a) * r * 0.86);
    ctx.stroke();
  }

  // 叶缘一圈略深，压住边缘
  ctx.strokeStyle = "rgba(120, 74, 18, 0.22)";
  ctx.lineWidth = Math.max(1, r * 0.02);
  ctx.beginPath();
  ctx.moveTo(-r * 0.95, -r * 0.85);
  ctx.quadraticCurveTo(0, -r * 1.12, r * 0.95, -r * 0.85);
  ctx.stroke();

  ctx.restore();
}

/** 2×4 图集：每格是一小簇银杏叶 */
export function createLeafAtlas(): THREE.CanvasTexture {
  const cell = 256;
  const canvas = document.createElement("canvas");
  canvas.width = cell * 2;
  canvas.height = cell * 4;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");

  for (let variant = 0; variant < 8; variant++) {
    const rng = mulberry32(97 + variant * 131);
    const cx = (variant % 2) * cell + cell / 2;
    const cy = Math.floor(variant / 2) * cell + cell / 2;
    const palette = LEAF_PALETTES[variant];

    // 第 8 格是一片孤叶：留给地面落叶等需要单片叶的场景
    if (variant === 7) {
      drawGinkgoLeaf(
        ctx,
        cx + (rng() - 0.5) * cell * 0.04,
        cy + cell * 0.1,
        cell * (0.29 + rng() * 0.04),
        (rng() - 0.5) * 0.6,
        palette,
      );
      continue;
    }

    // 其余格画短枝上的 3 片贴生叶：真实银杏一个短枝挂 3–7 片叶，
    // 一张卡片因此是一小簇叶，而不是一片被放大的孤叶
    const baseX = cx + (rng() - 0.5) * cell * 0.05;
    const baseY = cy + cell * 0.24;
    ctx.strokeStyle = "rgba(110, 76, 32, 0.6)";
    ctx.lineWidth = Math.max(1.5, cell * 0.008);
    ctx.beginPath();
    ctx.moveTo(baseX + cell * 0.01, baseY + cell * 0.055);
    ctx.lineTo(baseX, baseY - cell * 0.015);
    ctx.stroke();

    const fan = [-0.5, 0.02, 0.48];
    for (let i = 0; i < 3; i++) {
      drawGinkgoLeaf(
        ctx,
        baseX + (rng() - 0.5) * cell * 0.06,
        baseY + (rng() - 0.5) * cell * 0.035,
        cell * (0.19 + rng() * 0.05),
        fan[i] + (rng() - 0.5) * 0.2,
        palette,
      );
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** 树皮：竖向纹理 + 裂纹 + 结疤 */
export function createBarkTexture(): THREE.CanvasTexture {
  // 2 倍分辨率纹理：同样的图案，贴在两倍粗的古树上不再糊成竖条
  const S = 2;
  const width = 256 * S;
  const height = 512 * S;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  const rng = mulberry32(20261218);

  ctx.fillStyle = "#6f6357";
  ctx.fillRect(0, 0, width, height);

  // 大尺度色带：树皮整体明暗的起伏
  for (let i = 0; i < 26; i++) {
    const x = rng() * width;
    const y = rng() * height;
    const w = (6 + rng() * 26) * S;
    const h = (50 + rng() * 130) * S;
    const dark = rng() < 0.5;
    ctx.fillStyle = dark
      ? `rgba(42, 34, 27, ${0.08 + rng() * 0.14})`
      : `rgba(172, 158, 138, ${0.06 + rng() * 0.1})`;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, (rng() - 0.5) * 0.15, 0, Math.PI * 2);
    ctx.fill();
  }

  // 深纵裂：长而连续的主裂纹，一侧带亮棱
  for (let i = 0; i < 84; i++) {
    const x = rng() * width;
    const y0 = rng() * height;
    const len = (60 + rng() * 220) * S;
    const bend = (rng() - 0.5) * 16 * S;
    ctx.strokeStyle = `rgba(26, 19, 14, ${0.28 + rng() * 0.34})`;
    ctx.lineWidth = (1 + rng() * 3.4) * S;
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.bezierCurveTo(
      x + bend * 0.4,
      y0 + len * 0.33,
      x + bend,
      y0 + len * 0.66,
      x + bend * 0.3,
      y0 + len,
    );
    ctx.stroke();
    if (rng() < 0.6) {
      ctx.strokeStyle = `rgba(196, 183, 163, ${0.08 + rng() * 0.12})`;
      ctx.lineWidth = (0.8 + rng() * 1.2) * S;
      ctx.beginPath();
      ctx.moveTo(x + (2 + rng() * 2.5) * S, y0 + 6 * S);
      ctx.bezierCurveTo(
        x + bend * 0.4 + 2.5 * S,
        y0 + len * 0.33,
        x + bend + 2.5 * S,
        y0 + len * 0.66,
        x + bend * 0.3 + 2.5 * S,
        y0 + len - 4 * S,
      );
      ctx.stroke();
    }
  }

  // 细木纹：加深裂缝之间的丝缕感
  for (let i = 0; i < 320; i++) {
    const x = rng() * width;
    const y = rng() * height;
    const len = (18 + rng() * 110) * S;
    const dark = rng() < 0.6;
    ctx.strokeStyle = dark
      ? `rgba(30, 23, 17, ${0.08 + rng() * 0.16})`
      : `rgba(186, 172, 152, ${0.05 + rng() * 0.1})`;
    ctx.lineWidth = (0.5 + rng() * 1.6) * S;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      x + (rng() - 0.5) * 5 * S,
      y + len * 0.5,
      x + (rng() - 0.5) * 7 * S,
      y + len,
    );
    ctx.stroke();
  }

  // 皮孔与横向小裂口
  for (let i = 0; i < 220; i++) {
    const x = rng() * width;
    const y = rng() * height;
    const r = (0.8 + rng() * 2.2) * S;
    ctx.fillStyle = `rgba(32, 24, 18, ${0.15 + rng() * 0.25})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.7, r * 0.8, (rng() - 0.5) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 34; i++) {
    const x = rng() * width;
    const y = rng() * height;
    const len = (10 + rng() * 46) * S;
    ctx.strokeStyle = `rgba(24, 17, 12, ${0.2 + rng() * 0.28})`;
    ctx.lineWidth = (1 + rng() * 2.2) * S;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + len * 0.5, y + (rng() - 0.5) * 9 * S, x + len, y);
    ctx.stroke();
  }

  // 结疤
  for (let i = 0; i < 9; i++) {
    const x = rng() * width;
    const y = rng() * height;
    const r = (6 + rng() * 14) * S;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, "rgba(26, 18, 12, 0.7)");
    grad.addColorStop(0.7, "rgba(34, 25, 18, 0.35)");
    grad.addColorStop(1, "rgba(34, 25, 18, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 0.6, r * 1.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(196, 183, 163, 0.16)";
    ctx.lineWidth = 1.5 * S;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 0.82, r * 1.9, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** 银杏林地面：深色泥土上铺满落叶，可平铺，贴图约覆盖 4m */
export function createGroundTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  const rng = mulberry32(20261219);

  ctx.fillStyle = "#3d2f18";
  ctx.fillRect(0, 0, size, size);

  // 大块斑驳：深土、暗金、亮金交替，整体是落叶层的暖金色
  for (let i = 0; i < 40; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 40 + rng() * 150;
    const kind = rng();
    ctx.fillStyle =
      kind < 0.3
        ? `rgba(30, 23, 12, ${0.12 + rng() * 0.16})`
        : kind < 0.72
          ? `rgba(120, 92, 40, ${0.1 + rng() * 0.16})`
          : `rgba(152, 118, 54, ${0.08 + rng() * 0.12})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.5 + rng() * 0.6), rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // 细土粒与叶屑：以暖金、暗褐为主
  for (let i = 0; i < 2600; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const warm = rng() < 0.78;
    ctx.fillStyle = warm
      ? `rgba(${90 + rng() * 80}, ${64 + rng() * 60}, ${20 + rng() * 24}, ${0.22 + rng() * 0.3})`
      : `rgba(${48 + rng() * 24}, ${36 + rng() * 18}, ${18 + rng() * 12}, ${0.25 + rng() * 0.3})`;
    ctx.fillRect(x, y, 1 + rng() * 1.6, 1 + rng() * 1.6);
  }

  // 少量枯草：留住一点生机，但不再是绿草坪
  const grassColors = [
    "rgba(104, 88, 42, 0.5)",
    "rgba(128, 104, 48, 0.45)",
    "rgba(86, 72, 36, 0.55)",
  ];
  for (let i = 0; i < 280; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 2.5 + rng() * 6;
    const lean = (rng() - 0.5) * 0.9;
    ctx.strokeStyle = grassColors[Math.floor(rng() * grassColors.length)];
    ctx.lineWidth = 0.6 + rng() * 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.sin(lean) * len, y - Math.cos(lean) * len);
    ctx.stroke();
  }

  const leafColors = [
    "#c69a3c",
    "#b5842e",
    "#d9ae52",
    "#8e6626",
    "#6c4d1f",
    "#e2bd63",
    "#a97a2a",
  ];

  const drawLeaf = (
    x: number,
    y: number,
    r: number,
    rot: number,
    color: string,
    alpha: number,
  ) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    // 双扇面，中间留一道缺口：银杏叶的轮廓
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r, 0.12, 1.2);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r, -1.2, -0.12);
    ctx.closePath();
    ctx.fill();
    // 叶柄
    ctx.strokeStyle = "rgba(58, 39, 19, 0.75)";
    ctx.lineWidth = Math.max(0.7, r * 0.1);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-r * 1.25, 0);
    ctx.stroke();
    ctx.restore();
  };

  const maxR = 18;
  for (let i = 0; i < 1400; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 5 + rng() * 14;
    const rot = rng() * Math.PI * 2;
    const color = leafColors[Math.floor(rng() * leafColors.length)];
    const alpha = 0.72 + rng() * 0.28;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const px = x + ox * size;
        const py = y + oy * size;
        if (px < -maxR || px > size + maxR || py < -maxR || py > size + maxR) {
          continue;
        }
        drawLeaf(px, py, r, rot, color, alpha);
      }
    }
  }

  // 少量断枝和细梗
  for (let i = 0; i < 26; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 18 + rng() * 60;
    const ang = rng() * Math.PI * 2;
    ctx.strokeStyle = `rgba(52, 34, 17, ${0.35 + rng() * 0.3})`;
    ctx.lineWidth = 0.8 + rng() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/* ---------------- 几何构建 ---------------- */

export function buildBranchGeometry(
  tree: TreeData,
  highDetail = false,
): THREE.BufferGeometry {
  const geometries: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  for (const segment of tree.segments) {
    dir.copy(segment.end).sub(segment.start);
    const length = dir.length();
    if (length < 1e-4) continue;
    dir.normalize();

    // 主角树用更多截面：近看树干轮廓不再是八边形；林带保持低面数
    const radialSegments = highDetail
      ? segment.radiusStart > 0.25
        ? 16
        : segment.radiusStart > 0.06
          ? 12
          : 6
      : segment.radiusStart > 0.06
        ? 8
        : segment.radiusStart > 0.025
          ? 6
          : 5;
    const geometry = new THREE.CylinderGeometry(
      segment.radiusEnd,
      segment.radiusStart,
      length,
      radialSegments,
      1,
      true,
    );
    geometry.translate(0, length / 2, 0);
    quat.setFromUnitVectors(up, dir);
    geometry.applyQuaternion(quat);
    geometry.translate(segment.start.x, segment.start.y, segment.start.z);

    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3);
    const births = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = segment.color.r;
      colors[i * 3 + 1] = segment.color.g;
      colors[i * 3 + 2] = segment.color.b;
      births[i] = segment.birth;
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute("birth", new THREE.BufferAttribute(births, 1));
    geometries.push(geometry);
  }

  const merged = mergeGeometries(geometries, false);
  geometries.forEach((geometry) => geometry.dispose());
  if (!merged) throw new Error("Failed to merge branch geometry");
  return merged;
}

export function buildLeafGeometry(tree: TreeData): THREE.InstancedBufferGeometry {
  const count = tree.leaves.length;
  const plane = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.setAttribute("position", plane.attributes.position);
  geometry.setAttribute("normal", plane.attributes.normal);
  geometry.setAttribute("uv", plane.attributes.uv);
  geometry.instanceCount = count;

  const offsets = new Float32Array(count * 3);
  const quats = new Float32Array(count * 4);
  const colors = new Float32Array(count * 3);
  const cells = new Float32Array(count * 2);
  const scales = new Float32Array(count);
  const births = new Float32Array(count);
  const shades = new Float32Array(count);

  tree.leaves.forEach((leaf, i) => {
    offsets[i * 3] = leaf.position.x;
    offsets[i * 3 + 1] = leaf.position.y;
    offsets[i * 3 + 2] = leaf.position.z;
    quats[i * 4] = leaf.quaternion.x;
    quats[i * 4 + 1] = leaf.quaternion.y;
    quats[i * 4 + 2] = leaf.quaternion.z;
    quats[i * 4 + 3] = leaf.quaternion.w;
    colors[i * 3] = leaf.color.r;
    colors[i * 3 + 1] = leaf.color.g;
    colors[i * 3 + 2] = leaf.color.b;
    cells[i * 2] = (leaf.cell % 2) * 0.5;
    cells[i * 2 + 1] = Math.floor(leaf.cell / 2) * 0.25;
    scales[i] = leaf.scale;
    births[i] = leaf.birth;
    shades[i] = leaf.shade;
  });

  geometry.setAttribute("aOffset", new THREE.InstancedBufferAttribute(offsets, 3));
  geometry.setAttribute("aQuat", new THREE.InstancedBufferAttribute(quats, 4));
  geometry.setAttribute("aColor", new THREE.InstancedBufferAttribute(colors, 3));
  geometry.setAttribute("aCell", new THREE.InstancedBufferAttribute(cells, 2));
  geometry.setAttribute("aScale", new THREE.InstancedBufferAttribute(scales, 1));
  geometry.setAttribute("aBirth", new THREE.InstancedBufferAttribute(births, 1));
  geometry.setAttribute("aShade", new THREE.InstancedBufferAttribute(shades, 1));

  return geometry;
}

/* ---------------- 场景 ---------------- */

export const LEAF_VERTEX = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec4 aQuat;
  attribute vec3 aColor;
  attribute vec2 aCell;
  attribute float aScale;
  attribute float aShade;

  uniform float uTime;

  varying vec2 vUv;
  varying vec3 vColor;
  varying vec3 vNormalW;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vWorldPos;

  vec3 qrot(vec4 q, vec3 v) {
    return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
  }

  void main() {
    // 阵风：慢波从冠顶扫过，梢部摆幅更大
    float heightT = clamp((aOffset.y - 1.5) / 4.2, 0.0, 1.0);
    float gust = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 0.5 - aOffset.y * 0.65 + aOffset.x * 0.35));
    float sway = sin(uTime * 1.15 + aOffset.x * 1.9 + aOffset.y * 1.2);
    float swayZ = cos(uTime * 0.95 + aOffset.z * 1.6 + aOffset.y * 0.8);

    vec3 local = position * aScale;
    vec3 rotated = qrot(aQuat, local);
    // 乘 modelMatrix：叶子网格挂在任意父节点下也能落到正确位置
    vec4 inst = vec4(aOffset + rotated, 1.0);
    #ifdef USE_INSTANCING
      inst = instanceMatrix * inst;
    #endif
    vec3 worldPos = (modelMatrix * inst).xyz;
    worldPos.x += sway * (0.015 + 0.05 * heightT) * gust;
    worldPos.z += swayZ * (0.012 + 0.04 * heightT) * gust;
    worldPos.y += sin(uTime * 0.8 + aOffset.x * 1.4) * 0.012 * heightT * gust;

    vec3 nLocal = qrot(aQuat, normal);
    #ifdef USE_INSTANCING
      nLocal = mat3(instanceMatrix) * nLocal;
    #endif
    vNormalW = normalize(mat3(modelMatrix) * nLocal);
    vUv = vec2(uv.x * 0.5 + aCell.x, uv.y * 0.25 + aCell.y);
    vColor = aColor;
    vShade = aShade;
    vWorldPos = worldPos;

    vec4 mv = viewMatrix * vec4(worldPos, 1.0);
    vFogDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const LEAF_FRAGMENT = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  // 透光强度：主角树 1.0；林带压低，让树冠看起来是不透光的实心墙
  uniform float uTransmit;
  // 整体亮度：林带压暗，把中心古树衬出来
  uniform float uBright;

  varying vec2 vUv;
  varying vec3 vColor;
  varying vec3 vNormalW;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vWorldPos;

  void main() {
    vec4 tex = texture2D(uAtlas, vUv);
    if (tex.a < 0.4) discard;

    vec3 base = tex.rgb * vColor;
    vec3 n = normalize(vNormalW);
    // 叶片是单面卡片：从背面看时翻转法线，双向都能正常受光
    if (!gl_FrontFacing) n = -n;
    vec3 viewDir = normalize(cameraPosition - vWorldPos);

    float sunDiffuse = max(dot(n, uSunDir), 0.0);
    float back = max(dot(-n, uSunDir), 0.0);
    float towardSun = pow(max(dot(viewDir, -uSunDir), 0.0), 6.0);
    float hemiT = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 hemi = mix(uGroundColor, uSkyColor, hemiT);

    // 正面漫反射 + 逆光透射（薄叶像小灯笼），朝向太阳的叶心再叠一层暖光。
    // 环境光压低、透射抬高：冠内沉入暗部，逆光面成为画面里最亮的一层
    vec3 ambientDiffuse = base * (hemi * 0.2 + uSunColor * sunDiffuse * 0.5);
    vec3 transmit = base * vec3(1.0, 0.55, 0.16) * back * 1.2;
    vec3 lit = ambientDiffuse * vShade + transmit * uTransmit * (0.12 + 0.88 * vShade);

    // 自上而下的透射：冠顶漏下的光穿过叶面，仰视时叶底透出琥珀而不是黑剪影
    float fromBelow = clamp(-viewDir.y, 0.0, 1.0);
    vec3 underGlow = base * vec3(1.0, 0.66, 0.24) * max(-n.y, 0.0)
      * (0.25 + 0.75 * fromBelow) * 0.22 * uTransmit;
    lit += underGlow * (0.4 + 0.6 * vShade);

    // 朝日高光压低：避免换个角度整团叶爆成奶白
    lit += uSunColor * towardSun * back * 0.22;

    // 金色底光：不靠逆光，从任何方向看叶面都保留金黄
    lit += base * vec3(1.0, 0.62, 0.18) * 0.09;

    lit *= uBright;

    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    lit = mix(lit, uFogColor, fogFactor * 0.65);

    gl_FragColor = vec4(lit, 1.0);
  }
`;

/* ---------------- 几何缓存与场景 API ---------------- */

interface TreeGeometries {
  branch: THREE.BufferGeometry;
  leaf: THREE.InstancedBufferGeometry | null;
  /** 树冠底缘高度：以下为裸露树干 */
  canopyBaseY: number;
}

const GEOMETRY_CACHE_LIMIT = 3;
const GEOMETRY_CACHE = new Map<string, TreeGeometries>();

/** 主角古树的尺寸：约为其他树形的两倍，压在林地中央 */
const HERO_HEIGHT = 11.2;
/** 叶密度倍率：叶卡与叶团已按叶空间倍率放大，密度不再需要撑满 */
const HERO_DENSITY = 1.7;
/** 叶空间倍率：叶团半径与叶卡一起随两倍树高放大，粗枝才包得住 */
const HERO_LEAF_SPACE = 1.7;

/** 按 (树形, 种子, 叶/骨模式) 缓存已生成的几何：切换叶子/种子/树形时不再重新生成与上传 */
function getTreeGeometries(
  form: TreeForm,
  seed: number,
  bare: boolean,
): TreeGeometries {
  const key = `${form}:${seed}:${bare ? "bare" : "leaf"}`;
  const cached = GEOMETRY_CACHE.get(key);
  if (cached) {
    GEOMETRY_CACHE.delete(key);
    GEOMETRY_CACHE.set(key, cached);
    return cached;
  }

  // 隐藏叶子时给完整自然骨架：不裁枝、不生成叶片；古树主角放大两倍
  const isHeroAncient = form === "ancient";
  const tree = generateTree({
    seed,
    form,
    height: isHeroAncient ? HERO_HEIGHT : undefined,
    densityScale: isHeroAncient ? HERO_DENSITY : 1,
    leafSpace: isHeroAncient ? HERO_LEAF_SPACE : undefined,
    golden: isHeroAncient ? 0.92 : undefined,
    litterBoost: isHeroAncient ? 2.4 : undefined,
    withLeaves: !bare,
    pruneBranches: !bare,
  });
  const entry: TreeGeometries = {
    branch: buildBranchGeometry(tree, isHeroAncient),
    leaf: bare ? null : buildLeafGeometry(tree),
    canopyBaseY: crownBaseY(form, tree.height),
  };
  GEOMETRY_CACHE.set(key, entry);

  while (GEOMETRY_CACHE.size > GEOMETRY_CACHE_LIMIT) {
    const oldestKey = GEOMETRY_CACHE.keys().next().value;
    if (!oldestKey || oldestKey === key) break;
    const oldest = GEOMETRY_CACHE.get(oldestKey);
    GEOMETRY_CACHE.delete(oldestKey);
    oldest?.branch.dispose();
    oldest?.leaf?.dispose();
  }

  return entry;
}

export const SUN_DIR = new THREE.Vector3(-0.62, 0.3, -0.72).normalize();
export const SUN_COLOR = new THREE.Color(1.0, 0.78, 0.52).multiplyScalar(1.35);
// 清晨：天空是偏冷的晨光，地面是青苔草地的绿反弹
export const SKY_COLOR = new THREE.Color(0.55, 0.68, 0.85).multiplyScalar(0.44);
export const GROUND_COLOR = new THREE.Color(0.24, 0.18, 0.08).multiplyScalar(0.35);
export const FOG_COLOR = new THREE.Color(0.14, 0.16, 0.2);
export const FOG_DENSITY = 0.0;

interface CameraPreset {
  fov: number;
  position: readonly [number, number, number];
  target: readonly [number, number, number];
  /** 最大拉远距离（默认 30）；主角古树收在空地内，镜头不钻进林带 */
  maxDistance?: number;
  /** 相机高度区间（米）：用户上下转动的上下限，全程保持俯视、不仰视 */
  viewHeight?: readonly [number, number];
}

function cameraConfigFor(form: TreeForm): CameraPreset {
  switch (form) {
    case "tall":
      return {
        fov: 40,
        position: [0.9, 2.7, 12.6] as const,
        target: [0, 3.5, 0] as const,
      };
    case "columnar":
      return {
        fov: 42,
        position: [1.1, 2.3, 11.6] as const,
        target: [0, 3.2, 0] as const,
      };
    case "conical":
      return {
        fov: 42,
        position: [0.9, 2.2, 11.4] as const,
        target: [0, 3.0, 0] as const,
      };
    case "weeping":
      return {
        fov: 42,
        position: [1.0, 2.1, 11.4] as const,
        target: [0, 2.9, 0] as const,
      };
    case "ancient":
      return {
        fov: 44,
        // 抬到树冠中线以上往下看：古树是俯视展示，镜头不再从树下往上仰
        position: [4.3, 8.0, 15.9] as const,
        target: [0, 5.2, 0] as const,
        maxDistance: 21.5,
        // 上限抬到树冠顶以上：允许用户一路俯视到树冠正上方
        viewHeight: [6.4, 12.5] as const,
      };
    case "layered":
      return {
        fov: 40,
        position: [0.9, 2.0, 10.9] as const,
        target: [0, 3.35, 0] as const,
      };
    default:
      return {
        fov: 42,
        position: [0.9, 2.1, 11.6] as const,
        target: [0, 2.9, 0] as const,
      };
  }
}

interface SceneApi {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  composer: EffectComposer;
  leafAtlas: THREE.CanvasTexture;
  barkTexture: THREE.CanvasTexture;
  /** 全场景共享的叶片材质（主角树与林带树共用） */
  leafMaterial: THREE.ShaderMaterial | null;
  /** 林带专用的叶片材质（透光更低） */
  forestLeafMaterials: THREE.ShaderMaterial[] | null;
  prefersReduced: boolean;
  /** 当前树形的上下视角区间（极角）：默认机位到两端极限，全程俯视 */
  viewLimits: { minPolar: number; maxPolar: number } | null;
}

/** 把“相机高度区间”按当前树形机位的半径换算成 OrbitControls 的极角区间 */
function applyViewLimits(api: SceneApi, cfg: CameraPreset) {
  const [px, py, pz] = cfg.position;
  const [tx, ty, tz] = cfg.target;
  const radius = Math.hypot(px - tx, py - ty, pz - tz);
  // 下限至少高过冠心 1m、上限不超过冠心 + 3.4m，保证相机永远在树冠中线以上往下看
  const [minHeight, maxHeight] = cfg.viewHeight ?? [ty + 1.0, ty + 3.4];
  const polarAtHeight = (height: number) =>
    Math.acos(THREE.MathUtils.clamp((height - ty) / radius, -1, 1));
  // 相机越高极角越小：minPolar 对应上限高度，maxPolar 对应下限高度
  const minPolar = polarAtHeight(maxHeight);
  const maxPolar = polarAtHeight(minHeight);
  api.viewLimits = { minPolar, maxPolar };
  api.controls.minPolarAngle = minPolar;
  api.controls.maxPolarAngle = maxPolar;
}

/** 树枝材质：每棵树一份（uCanopyBaseY 随树高变化），着色器程序由 three 复用 */
function createBranchMaterial(
  barkTexture: THREE.CanvasTexture,
  canopyBaseY: number,
  camera: THREE.Camera,
  fullTreeTexture = false,
  barkScale = 1,
  dim = 1,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uBark: { value: barkTexture },
      uCanopyBaseY: { value: canopyBaseY },
      uFullTreeTexture: { value: fullTreeTexture ? 1 : 0 },
      uBarkScale: { value: barkScale },
      uDim: { value: dim },
      uSunDir: { value: SUN_DIR },
      uSunColor: { value: SUN_COLOR },
      uSkyColor: { value: SKY_COLOR },
      uGroundColor: { value: GROUND_COLOR },
      uFogColor: { value: FOG_COLOR },
      uFogDensity: { value: FOG_DENSITY },
      uCameraPos: { value: camera.position },
    },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      varying vec3 vColor;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying vec2 vUv;
      varying float vFogDepth;
      void main() {
        vColor = color;
        vUv = uv;
        vec4 pos = vec4(position, 1.0);
        vec3 nrm = normal;
        #ifdef USE_INSTANCING
          pos = instanceMatrix * pos;
          nrm = mat3(instanceMatrix) * nrm;
        #endif
        vNormalW = normalize(mat3(modelMatrix) * nrm);
        vec4 world = modelMatrix * pos;
        vec4 mv = viewMatrix * world;
        vFogDepth = -mv.z;
        vWorldPos = world.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uBark;
      uniform float uCanopyBaseY;
      uniform float uFullTreeTexture;
      uniform float uBarkScale;
      uniform float uDim;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform vec3 uGroundColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uCameraPos;
      varying vec3 vColor;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying vec2 vUv;
      varying float vFogDepth;
      void main() {
        vec3 n = normalize(vNormalW);
        vec3 base;
        if (uFullTreeTexture > 0.5) {
          // 全树纹理：按世界坐标三向投影，干与任意朝向的枝都连续披着同一张树皮
          vec3 wn = pow(abs(n), vec3(3.0));
          float uvScale = 0.85 * uBarkScale;
          vec3 tx = texture2D(uBark, vWorldPos.zy * uvScale).rgb;
          vec3 ty = texture2D(uBark, vWorldPos.xz * 0.8 * uBarkScale).rgb;
          vec3 tz = texture2D(uBark, vWorldPos.xy * uvScale).rgb;
          base = (tx * wn.x + ty * wn.y + tz * wn.z)
            / max(wn.x + wn.y + wn.z, 0.001) * vColor;
        } else {
          // 裸露树干改用世界坐标柱面展开的 UV：纹路沿干连续，不随分段重复
          float ang = atan(vWorldPos.z, vWorldPos.x);
          vec2 trunkUv = vec2(ang * 0.6366, vWorldPos.y * 0.85);
          float axisDist = length(vWorldPos.xz);
          float trunkMask = 1.0 - smoothstep(0.34, 0.62, axisDist);
          float exposed = (1.0 - smoothstep(uCanopyBaseY - 0.15, uCanopyBaseY + 0.35, vWorldPos.y))
            * trunkMask;
          vec2 barkUv = mix(vec2(vUv.x * 2.0, vUv.y * 3.0), trunkUv, exposed);
          base = texture2D(uBark, barkUv).rgb * vColor;
        }
        // 银杏树皮整体为暖褐灰：去饱和后压成深棕，别再像水泥
        float barkLum = dot(base, vec3(0.299, 0.587, 0.114));
        vec3 bark = vec3(barkLum) * vec3(0.46, 0.345, 0.255);
        vec3 viewDir = normalize(uCameraPos - vWorldPos);

        float diffuse = max(dot(n, uSunDir), 0.0);
        float hemiT = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 hemi = mix(uGroundColor, uSkyColor, hemiT);
        vec3 lit = bark * (hemi * 0.62 + uSunColor * diffuse * 0.7);

        // 树冠透过来的暖光：树冠亮起来时，金色环境从上方裹住树皮
        lit += bark * uSunColor * (0.10 + 0.06 * hemiT);

        // 朝向相机的补光：只保证树皮纹理能读，压到很弱
        float front = max(dot(n, viewDir), 0.0);
        lit += bark * front * 0.20;

        // 逆光边缘：让黑背景下的深色枝干仍有轮廓
        float rim = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
        lit += uSunColor * rim * 0.18;

        lit *= uDim;

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        lit = mix(lit, uFogColor, fogFactor * 0.6);
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
    depthWrite: true,
    depthTest: true,
  });
}

/* ---------------- 林带：首圈实体树 + 圈外贴图林墙 ---------------- */

interface ForestRingSpec {
  rA: number;
  rB: number;
  count: number;
  hA: number;
  hB: number;
  density: number;
  leafScale: number;
  /** 该圈的亮度倍率：越远压得越暗，让林子往深处沉下去 */
  brightness: number;
  /** 该圈可用树形：靠内的圈只取冠幅宽的，冠与冠才能连成墙 */
  forms: TreeForm[];
}

/** 最近两圈保留实体树，第三圈起用贴图林墙 */
const FOREST_RINGS: ForestRingSpec[] = [
  {
    rA: 25.0, rB: 28.5, count: 24, hA: 4.6, hB: 5.3, density: 0.5, leafScale: 1.35,
    brightness: 1.0,
    forms: ["umbrella", "weeping", "tall", "layered"],
  },
  {
    rA: 33.5, rB: 36.5, count: 25, hA: 5.4, hB: 7.4, density: 0.42, leafScale: 1.45,
    brightness: 0.93,
    forms: ["umbrella", "tall", "layered", "conical"],
  },
];

/** 冠幅半径：按叶片的水平投影量出真实冠宽，用来保证树与树不重叠 */
function measureCrownRadius(tree: TreeData): number {
  const floor = tree.height * 0.14;
  let r = 0;
  for (const leaf of tree.leaves) {
    if (leaf.position.y < floor) continue;
    const d = Math.hypot(leaf.position.x, leaf.position.z) + leaf.scale * 0.5;
    if (d > r) r = d;
  }
  return r;
}

/** 远景树贴图：四格手绘剪影，远看是一面带洞的金色树墙 */
function createFarTreeAtlas(): THREE.CanvasTexture {
  const cellW = 256;
  const cellH = 384;
  const variantCount = 4;
  const canvas = document.createElement("canvas");
  canvas.width = cellW * variantCount;
  canvas.height = cellH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");

  for (let variant = 0; variant < variantCount; variant++) {
    const rng = mulberry32(311 + variant * 977);
    const ox = variant * cellW;
    ctx.clearRect(ox, 0, cellW, cellH);

    // 树干：从地面到冠心，深褐色，上细下粗
    const trunkX = ox + cellW * 0.5 + (rng() - 0.5) * 18;
    const crownCY = cellH * (0.4 + rng() * 0.08);
    const crownRX = cellW * (0.36 + rng() * 0.05);
    const crownRY = cellH * (0.28 + rng() * 0.06);

    ctx.fillStyle = "rgb(26, 20, 14)";
    ctx.beginPath();
    ctx.moveTo(trunkX - cellW * 0.028, cellH);
    ctx.lineTo(trunkX - cellW * 0.014, crownCY);
    ctx.lineTo(trunkX + cellW * 0.014, crownCY);
    ctx.lineTo(trunkX + cellW * 0.03, cellH);
    ctx.closePath();
    ctx.fill();

    // 冠：大量柔和圆斑堆成，靠下部偏暗、外缘偏亮
    for (let i = 0; i < 300; i++) {
      const a = rng() * Math.PI * 2;
      const rr = Math.pow(rng(), 0.6);
      const x = trunkX + Math.cos(a) * rr * crownRX;
      const y = crownCY + Math.sin(a) * rr * crownRY;
      const rad = 7 + rng() * 15;
      const up = THREE.MathUtils.clamp(0.5 - (y - crownCY) / (crownRY * 2), 0, 1);
      const tone = 0.45 + up * 0.55;
      const g = Math.round(165 * tone + rng() * 24);
      const rch = Math.round(230 * tone + rng() * 25);
      const b = Math.round(45 * tone + rng() * 14);
      ctx.fillStyle = `rgba(${rch}, ${g}, ${b}, ${0.55 + rng() * 0.4})`;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    // 冠缘打散的碎叶点，剪影不呆板
    for (let i = 0; i < 260; i++) {
      const a = rng() * Math.PI * 2;
      const rr = 0.85 + rng() * 0.3;
      const x = trunkX + Math.cos(a) * rr * crownRX;
      const y = crownCY + Math.sin(a) * rr * crownRY;
      ctx.fillStyle = `rgba(${235 + rng() * 20}, ${175 + rng() * 25}, ${60 + rng() * 20}, ${0.8 + rng() * 0.2})`;
      ctx.beginPath();
      ctx.arc(x, y, 1.2 + rng() * 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const FAR_TREE_VERTEX = /* glsl */ `
  attribute vec3 aPos;
  attribute vec3 aSizeAxes; // 高度、宽高比、图集格
  attribute vec3 aTint;

  varying vec2 vUv;
  varying vec3 vTint;
  varying float vFogDepth;

  void main() {
    // 柱面朝向：贴图树正面朝古树（相机就在古树附近），俯仰不跟随
    vec3 toCam = -aPos;
    vec3 right = normalize(vec3(-toCam.z, 0.0001, toCam.x));
    vec3 world = aPos
      + right * (uv.x - 0.5) * aSizeAxes.x * aSizeAxes.y
      + vec3(0.0, uv.y * aSizeAxes.x, 0.0);
    vUv = vec2(uv.x * 0.25 + mod(aSizeAxes.z, 4.0) * 0.25, uv.y);
    vTint = aTint;
    vec4 mv = viewMatrix * vec4(world, 1.0);
    vFogDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const FAR_TREE_FRAGMENT = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec2 vUv;
  varying vec3 vTint;
  varying float vFogDepth;

  void main() {
    vec4 tex = texture2D(uAtlas, vUv);
    if (tex.a < 0.3) discard;
    vec3 col = tex.rgb * vTint;
    float fog = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    col = mix(col, uFogColor, fog * 0.4);
    gl_FragColor = vec4(col, 1.0);
  }
`;

interface ForestBundle {
  group: THREE.Group;
  leafMeshes: THREE.Mesh[];
  leafMaterials: THREE.ShaderMaterial[];
  farMaterial: THREE.ShaderMaterial;
  farTexture: THREE.CanvasTexture;
  stats: { trees: number; far: number; leaves: number; renderedLeaves: number; minClearance: number; rings: number[]; cameraClearance: number; ms: number };
  dispose: () => void;
}

/** 搭整片林子：四圈实例化实体树 + 四圈外贴图远景 */
function buildForest(
  barkTexture: THREE.CanvasTexture,
  leafAtlas: THREE.CanvasTexture,
  camera: THREE.Camera,
): ForestBundle {
  const rng = mulberry32(20261218);
  const startedAt = performance.now();
  const group = new THREE.Group();
  const leafMeshes: THREE.Mesh[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const leafMaterials: THREE.ShaderMaterial[] = [];

  // 每圈一份叶片/枝干材质：透光压到 0.3，逆光时不至于看穿树冠；越远的圈压得越暗
  const makeRingMaterials = (brightness: number) => {
    const leaf = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAtlas: { value: leafAtlas },
        uSunDir: { value: SUN_DIR },
        uSunColor: { value: SUN_COLOR },
        uSkyColor: { value: SKY_COLOR },
        uGroundColor: { value: GROUND_COLOR },
        uFogColor: { value: FOG_COLOR },
        uFogDensity: { value: FOG_DENSITY },
        uTransmit: { value: 0.8 },
        uBright: { value: 1.0 * brightness },
      },
      vertexShader: LEAF_VERTEX,
      fragmentShader: LEAF_FRAGMENT,
      depthWrite: true,
      depthTest: true,
      transparent: false,
      side: THREE.DoubleSide,
    });
    // 林带枝干统一用三向树皮，与实例缩放无关
    const branch = createBranchMaterial(
      barkTexture,
      0,
      camera,
      true,
      1,
      brightness,
    );
    disposables.push(leaf, branch);
    leafMaterials.push(leaf);
    return { leaf, branch };
  };

  const placed: Array<{ x: number; z: number; r: number }> = [];
  const ringCounts: number[] = [];
  let treeCount = 0;
  let leafCount = 0;
  let renderedLeaves = 0;

  const fits = (x: number, z: number, r: number, slack: number) => {
    for (const p of placed) {
      const need = (r + p.r) * slack;
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz < need * need) return false;
    }
    return true;
  };

  FOREST_RINGS.forEach((ring, ringIndex) => {
    const materials = makeRingMaterials(ring.brightness);
    // 每圈三个原型：同圈树是同一批几何的实例，生成成本与显存都不随棵数增长
    const protos: Array<{
      branch: THREE.BufferGeometry;
      leaf: THREE.InstancedBufferGeometry;
      crownR: number;
      leafCount: number;
      instances: Array<{ x: number; z: number; rot: number; scale: number }>;
    }> = [];

    for (let p = 0; p < 3; p++) {
      const form = ring.forms[Math.floor(rng() * ring.forms.length)];
      const height = ring.hA + rng() * (ring.hB - ring.hA);
      const tree = generateTree({
        seed: 4100 + ringIndex * 131 + p * 17,
        form,
        height,
        densityScale: ring.density,
        leafScale: ring.leafScale,
        clumpSpread: 1.3,
        innerDark: 0.45,
        // 近处实体树的叶色也向古树的金色靠
        golden: 0.9,
      });
      const branch = buildBranchGeometry(tree);
      const leaf = buildLeafGeometry(tree);
      disposables.push(branch, leaf);
      leafCount += tree.leaves.length;
      protos.push({
        branch,
        leaf,
        crownR: measureCrownRadius(tree),
        leafCount: tree.leaves.length,
        instances: [],
      });
    }

    // 环向铺开：候选点按角度均分后抖动，放不下就重试别的角度/半径
    for (let k = 0; k < ring.count; k++) {
      const step = (Math.PI * 2) / ring.count;
      for (let attempt = 0; attempt < 48; attempt++) {
        const angle =
          ringIndex * 0.22 + k * step + (rng() - 0.5) * step * 1.2;
        const radius = ring.rA + rng() * (ring.rB - ring.rA);
        const x = Math.cos(angle) * radius;
        const z = Math.sin(angle) * radius;
        const proto = protos[Math.floor(rng() * protos.length)];
        const s = 0.86 + rng() * 0.3;
        const r = proto.crownR * s;
        if (!fits(x, z, r, 1.02)) continue;
        placed.push({ x, z, r });
        proto.instances.push({ x, z, rot: rng() * Math.PI * 2, scale: s });
        treeCount += 1;
        break;
      }
    }

    ringCounts.push(
      protos.reduce((n, proto) => n + proto.instances.length, 0),
    );

    for (const proto of protos) {
      renderedLeaves += proto.leafCount * proto.instances.length;
      // 同圈所有树共用一份几何，只是各自的 modelMatrix 不同：
      // 生成只做一次，显存也只有一份，代价是每棵树两个 draw call
      for (const inst of proto.instances) {
        const holder = new THREE.Group();
        const branchMesh = new THREE.Mesh(proto.branch, materials.branch);
        const leafMesh = new THREE.Mesh(proto.leaf, materials.leaf);
        branchMesh.frustumCulled = false;
        leafMesh.frustumCulled = false;
        holder.add(branchMesh, leafMesh);
        holder.position.set(inst.x, 0, inst.z);
        holder.rotation.y = inst.rot;
        holder.scale.setScalar(inst.scale);
        group.add(holder);
        leafMeshes.push(leafMesh);
      }
    }
  });

  // ---- 四圈以外：贴图远景树，撑起森林的"墙" ----
  // 先量实体树的冠幅净距：任意两棵的冠幅之和与实际间距的最小比值（>1 表示互不重叠）
  let minClearance = Infinity;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const d = Math.hypot(placed[i].x - placed[j].x, placed[i].z - placed[j].z);
      minClearance = Math.min(minClearance, d / (placed[i].r + placed[j].r));
    }
  }

  // 主角相机的环绕半径约 20 米：实体树的冠幅不能伸进这条轨道，否则镜头会穿树
  const HERO_ORBIT_RADIUS = 20.16;
  let cameraClearance = Infinity;
  for (const p of placed) {
    const orbitGap = Math.abs(Math.hypot(p.x, p.z) - HERO_ORBIT_RADIUS) - p.r;
    cameraClearance = Math.min(cameraClearance, orbitGap);
  }

  const farTexture = createFarTreeAtlas();
  disposables.push(farTexture);
  const farMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: farTexture },
      uFogColor: { value: FOG_COLOR },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: FAR_TREE_VERTEX,
    fragmentShader: FAR_TREE_FRAGMENT,
    depthWrite: true,
    depthTest: true,
    transparent: false,
    // 贴图树正面朝古树；从相机看可能落在背面，必须双面才不会被剔除
    side: THREE.DoubleSide,
  });
  disposables.push(farMaterial);

  // 中景三圈与远景三带都用贴图树：近处首圈保留实体树，外面是一面画出来的林墙
  const billboardBands = [
    {
      rA: 42.0, rB: 45.5, count: 90, hA: 7.0, hB: 9.6,
      tint: [1.0, 0.9, 0.52], fill: 0.12, slack: 0.2,
    },
    {
      rA: 50.5, rB: 54.5, count: 100, hA: 8.0, hB: 10.5,
      tint: [0.98, 0.9, 0.56], fill: 0.12, slack: 0.2,
    },
    {
      rA: 60, rB: 84, count: 140, hA: 9, hB: 13,
      tint: [1.0, 0.9, 0.58], fill: 0.18, slack: 0.25,
    },
    {
      rA: 86, rB: 118, count: 160, hA: 12, hB: 17,
      tint: [0.98, 0.92, 0.62], fill: 0.18, slack: 0.25,
    },
    {
      rA: 122, rB: 165, count: 120, hA: 15, hB: 22,
      tint: [0.95, 0.92, 0.68], fill: 0.18, slack: 0.25,
    },
  ];
  const farPositions: number[] = [];
  const farAxes: number[] = [];
  const farTints: number[] = [];
  let farCount = 0;
  for (const band of billboardBands) {
    const step = (Math.PI * 2) / band.count;
    for (let k = 0; k < band.count; k++) {
      const angle = k * step + (rng() - 0.5) * step * 1.2;
      const radius = band.rA + rng() * (band.rB - band.rA);
      const height = band.hA + rng() * (band.hB - band.hA);
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      // 贴图树允许交叠：树冠互相咬合才像一整片林子，只把完全叠在一起的拉开
      if (!fits(x, z, height * band.fill, band.slack)) continue;
      placed.push({ x, z, r: height * band.fill });
      farPositions.push(x, 0, z);
      farAxes.push(height, 0.9, Math.floor(rng() * 4));
      const warm = 0.9 + rng() * 0.2;
      farTints.push(
        band.tint[0] * warm,
        band.tint[1] * warm,
        band.tint[2] * warm,
      );
      farCount += 1;
    }
  }

  const quad = new THREE.PlaneGeometry(1, 1, 1, 1);
  quad.translate(0, 0.5, 0);
  const farGeometry = new THREE.InstancedBufferGeometry();
  farGeometry.index = quad.index;
  farGeometry.setAttribute("position", quad.attributes.position);
  farGeometry.setAttribute("uv", quad.attributes.uv);
  farGeometry.setAttribute("aPos", new THREE.InstancedBufferAttribute(new Float32Array(farPositions), 3));
  farGeometry.setAttribute("aSizeAxes", new THREE.InstancedBufferAttribute(new Float32Array(farAxes), 3));
  farGeometry.setAttribute("aTint", new THREE.InstancedBufferAttribute(new Float32Array(farTints), 3));
  farGeometry.instanceCount = farCount;
  quad.dispose();
  disposables.push(farGeometry);

  const farMesh = new THREE.Mesh(farGeometry, farMaterial);
  farMesh.frustumCulled = false;
  group.add(farMesh);

  return {
    group,
    leafMeshes,
    leafMaterials,
    farMaterial,
    farTexture,
    stats: { trees: treeCount, far: farCount, leaves: leafCount, renderedLeaves, minClearance, rings: ringCounts, cameraClearance, ms: performance.now() - startedAt },
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

export default function TreeScene({
  seed,
  showLeaves,
  form,
  cutSignal,
  cutCanvas,
  onCutReady,
  resetSignal,
}: TreeSceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<SceneApi | null>(null);
  const heroRef = useRef<{
    branches: THREE.Mesh;
    leaves: THREE.Mesh | null;
  } | null>(null);
  const cutApiRef = useRef<{
    start: (canvas: HTMLCanvasElement) => void;
    reset: () => void;
  } | null>(null);
  const cutReadyRef = useRef<(() => void) | null>(null);
  cutReadyRef.current = onCutReady ?? null;
  const formRef = useRef<TreeForm>(form);
  formRef.current = form;

  // 场景生命周期只建一次：渲染器、相机、天空、星空、地面、纹理与后处理
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      container.classList.add("tree-webgl-fallback");
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, TREE_DPR_CAP));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.cursor = "grab";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x120f18);

    const defaultCam = cameraConfigFor("umbrella");
    const camera = new THREE.PerspectiveCamera(defaultCam.fov, 1, 0.1, 400);
    camera.position.set(
      defaultCam.position[0],
      defaultCam.position[1],
      defaultCam.position[2],
    );

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(
      defaultCam.target[0],
      defaultCam.target[1],
      defaultCam.target[2],
    );
    controls.enableDamping = true;
    controls.dampingFactor = 0.055;
    controls.enablePan = false;
    controls.minDistance = 5.6;
    controls.maxDistance = 30;
    // 上下视角按树形在下面的 setup 里换算（见 applyViewLimits），这里只是初始占位
    controls.minPolarAngle = Math.PI * 0.22;
    controls.maxPolarAngle = Math.PI * 0.57;
    controls.autoRotate = !prefersReduced;
    controls.autoRotateSpeed = 0.28;
    controls.update();

    // 开发环境暴露相机与控制器，方便固定机位做截图对比
    if (process.env.NODE_ENV !== "production") {
      (window as unknown as { __treeDebug?: unknown }).__treeDebug = {
        camera,
        controls,
      };
    }

    let idleTimer: number | undefined;
    const handleControlStart = () => {
      controls.autoRotate = false;
      window.clearTimeout(idleTimer);
      renderer.domElement.style.cursor = "grabbing";
    };
    const handleControlEnd = () => {
      renderer.domElement.style.cursor = "grab";
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        controls.autoRotate = !prefersReduced;
      }, 5000);
    };
    controls.addEventListener("start", handleControlStart);
    controls.addEventListener("end", handleControlEnd);

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(1, 1),
      0.3,
      0.35,
      0.95,
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());

    // ---- 天空穹顶：暮色渐变 + 太阳方向的微弱辉光 ----
    const skyGeometry = new THREE.SphereGeometry(160, 32, 20);
    const skyMaterial = new THREE.ShaderMaterial({
      uniforms: { uSunDir: { value: SUN_DIR } },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.2, 1.0);
          // 黄昏：紫蓝天顶 + 橙红地平线
          vec3 zenith = vec3(0.035, 0.045, 0.11);
          vec3 horizon = vec3(0.3, 0.15, 0.09);
          vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.6, h));

          // 地平线余晖：整圈暖橙，朝太阳方向更亮
          float horizonGlow = exp(-max(d.y, 0.0) * 7.0);
          vec2 dirAz = normalize(vec2(d.x, d.z) + vec2(1e-4));
          vec2 sunAz = normalize(vec2(uSunDir.x, uSunDir.z) + vec2(1e-4));
          float az = max(dot(dirAz, sunAz), 0.0);
          col += vec3(1.0, 0.42, 0.16) * horizonGlow * (0.08 + 0.3 * az * az);

          // 太阳辉光：宽一层 + 紧一层
          float sunDot = max(dot(d, uSunDir), 0.0);
          float sunGlow = pow(sunDot, 4.0) * 0.3 + pow(sunDot, 24.0) * 0.18;
          col += vec3(1.0, 0.55, 0.25) * sunGlow;

          // 太阳本体
          float sunDist = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
          float sunDisc = smoothstep(0.013, 0.009, sunDist);
          col += vec3(3.0, 1.6, 0.65) * sunDisc;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const sky = new THREE.Mesh(skyGeometry, skyMaterial);
    sky.renderOrder = -2;
    scene.add(sky);

    // ---- 清晨的天空不需要星空 ----
    const starCount = 0;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    const starSizes = new Float32Array(starCount);
    const starPhases = new Float32Array(starCount);
    {
      const rng = Math.random;
      for (let i = 0; i < starCount; i++) {
        const radius = 70 + rng() * 60;
        const theta = rng() * Math.PI * 2;
        const phi = Math.acos(2 * rng() - 1);
        starPositions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
        starPositions[i * 3 + 1] = radius * Math.cos(phi) + 20;
        starPositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
        const b = 0.06 + Math.pow(rng(), 3) * 0.3;
        starColors[i * 3] = b;
        starColors[i * 3 + 1] = b * 0.95;
        starColors[i * 3 + 2] = b * 0.88;
        starSizes[i] = 0.8 + rng() * 1.2;
        starPhases[i] = rng() * Math.PI * 2;
      }
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(starPositions, 3),
    );
    starGeometry.setAttribute(
      "color",
      new THREE.BufferAttribute(starColors, 3),
    );
    starGeometry.setAttribute("size", new THREE.BufferAttribute(starSizes, 1));
    starGeometry.setAttribute(
      "aPhase",
      new THREE.BufferAttribute(starPhases, 1),
    );
    const starMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPR: { value: renderer.getPixelRatio() },
      },
      vertexShader: /* glsl */ `
        attribute vec3 color;
        attribute float size;
        attribute float aPhase;
        uniform float uTime;
        uniform float uPR;
        varying vec3 vColor;
        varying float vTwinkle;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(size * uPR * 1.6, 0.6, 3.2);
          vColor = color;
          vTwinkle = 0.7 + 0.3 * sin(uTime * 0.8 + aPhase * 3.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vTwinkle;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = pow(smoothstep(0.5, 0.0, d), 2.0);
          gl_FragColor = vec4(vColor * vTwinkle, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const stars = new THREE.Points(starGeometry, starMaterial);
    stars.frustumCulled = false;
    scene.add(stars);

    // ---- 地面：银杏落叶铺成的林地 + 树下的阴影 ----
    const groundTexture = createGroundTexture();
    const groundGeometry = new THREE.CircleGeometry(150, 96).rotateX(
      -Math.PI / 2,
    );
    const groundMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uGroundTex: { value: groundTexture },
        uSunDir: { value: SUN_DIR },
        uFogColor: { value: FOG_COLOR },
        uFogDensity: { value: FOG_DENSITY },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vWorld = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uGroundTex;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec3 vWorld;
        void main() {
          float d = length(vWorld.xz);

          // 两层落叶叠加：一层 4m 铺密，一层 11m 打散平铺的重复感
          vec3 albedo = texture2D(uGroundTex, vWorld.xz * 0.25).rgb;
          vec3 albedoB = texture2D(
            uGroundTex,
            vWorld.xz * 0.09 + vec2(0.31, 0.57)
          ).rgb;
          albedo = mix(albedo, albedoB, 0.35);

          // 朝太阳的地面偏暖：低角度夕阳给地面一点方向感
          vec2 sunAz = normalize(uSunDir.xz + vec2(1e-4));
          float towardSun = max(
            dot(normalize(vWorld.xz + vec2(1e-4)), sunAz),
            0.0
          );
          // 清晨的光：背阴处偏冷，朝太阳一侧偏暖
          vec3 lightTint = mix(
            vec3(0.92, 0.92, 0.95),
            vec3(1.2, 0.98, 0.62),
            towardSun
          );
          vec3 col = albedo * (0.55 + 0.30 * towardSun) * lightTint;

          // 金色树冠落在地上的暖光
          col += vec3(0.05, 0.045, 0.022) * exp(-d * 0.12);

          // 大尺度斑驳：土露出来和叶层更厚的地方交替
          float m = 0.5 + 0.5 * sin(vWorld.x * 0.55 + sin(vWorld.z * 0.37) * 1.7);
          m *= 0.55 + 0.45 * sin(vWorld.z * 0.79 + sin(vWorld.x * 0.43) * 2.1);
          col *= 0.92 + 0.16 * m;

          // 冠影：半径约 8.6 米，边缘用低频噪声打碎
          float edge = 8.6 + (m - 0.5) * 2.6;
          float crownShadow = 1.0 - smoothstep(edge * 0.42, edge, d);
          col *= 1.0 - crownShadow * 0.38;

          // 根部接触暗部：让树干咬进地面
          col *= 1.0 - (1.0 - smoothstep(0.45, 2.6, d)) * 0.30;

          // 远处随雾沉下去
          float fog = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
          col = mix(col, uFogColor, fog * 0.65);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
      depthWrite: false,
    });
    const ground = new THREE.Mesh(groundGeometry, groundMaterial);
    ground.position.y = -0.005;
    scene.add(ground);

    // ---- 纹理（只建一次，切换树形/叶子时复用） ----
    const leafAtlas = createLeafAtlas();
    const barkTexture = createBarkTexture();

    // 全场景共享的叶片材质：主角树与林带树共用
    const sharedLeafMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAtlas: { value: leafAtlas },
        uSunDir: { value: SUN_DIR },
        uSunColor: { value: SUN_COLOR },
        uSkyColor: { value: SKY_COLOR },
        uGroundColor: { value: GROUND_COLOR },
        uFogColor: { value: FOG_COLOR },
        uFogDensity: { value: FOG_DENSITY },
        uTransmit: { value: 1.0 },
        uBright: { value: 1.0 },
      },
      vertexShader: LEAF_VERTEX,
      fragmentShader: LEAF_FRAGMENT,
      depthWrite: true,
      depthTest: true,
      transparent: false,
    });

    const api: SceneApi = {
      renderer,
      scene,
      camera,
      controls,
      composer,
      leafAtlas,
      barkTexture,
      leafMaterial: sharedLeafMaterial,
      forestLeafMaterials: null,
      prefersReduced,
      viewLimits: null,
    };
    apiRef.current = api;

    const resize = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      composer.setSize(width, height);
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    resize();

    const clock = new THREE.Clock();
    let raf = 0;

    // ---- 切面运镜：树隐去，镜头直接滚转正对年轮 ----
    const cutRef: { current: CutRun | null } = { current: null };

    const easeInOutCubic = (t: number) =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

    const startCut = (canvasSource: HTMLCanvasElement) => {
      if (cutRef.current) return;

      const texture = new THREE.CanvasTexture(canvasSource);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;

      const stumpTexture = barkTexture.clone();
      stumpTexture.wrapS = THREE.RepeatWrapping;
      stumpTexture.repeat.set(4, 1);
      stumpTexture.needsUpdate = true;

      // 按当前树形估算切面高度与干径：古树粗壮，其他树形按 5.6m 树高换算
      const heroForm = formRef.current === "ancient";
      const treeHeight = heroForm ? 11.2 : 5.6;
      const trunkScale = heroForm ? 1.9 : 1;
      const cutHeight = heroForm ? CUT_HEIGHT : 0.6;
      const tCut = cutHeight / treeHeight;
      const cutRadius =
        treeHeight *
        0.038 *
        trunkScale *
        (1 - 0.86 * Math.pow(tCut, 0.9)) *
        (1 + 0.18 * Math.exp(-tCut * 7)) *
        1.12;
      const stumpMat = new THREE.MeshBasicMaterial({
        map: stumpTexture,
        color: new THREE.Color(0.4, 0.31, 0.24),
      });
      const stump = new THREE.Mesh(
        new THREE.CylinderGeometry(
          cutRadius,
          cutRadius * 1.08,
          cutHeight,
          64,
          1,
          true,
        ),
        stumpMat,
      );
      stump.position.y = cutHeight / 2;

      const faceMat = new THREE.MeshBasicMaterial({ map: texture });
      const face = new THREE.Mesh(
        new THREE.CircleGeometry(cutRadius, 96).rotateX(-Math.PI / 2),
        faceMat,
      );
      face.position.y = cutHeight + 0.002;

      const rimMat = new THREE.MeshBasicMaterial({
        color: 0xf0a94a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const rim = new THREE.Mesh(
        new THREE.RingGeometry(
          cutRadius * 0.982,
          cutRadius * 1.015,
          96,
        ).rotateX(-Math.PI / 2),
        rimMat,
      );
      rim.position.y = cutHeight + 0.005;

      const group = new THREE.Group();
      group.add(stump, face, rim);
      group.visible = true;
      scene.add(group);

      // 冲击光刃：固定在切面高度，只在命中瞬间扩张并消退，不沿树干移动。
      const impactBladeMat = new THREE.MeshBasicMaterial({
        color: 0xffd68a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const impactBladeSheet = new THREE.Mesh(
        new THREE.RingGeometry(
          cutRadius * 0.22,
          cutRadius * 1.02,
          72,
        ).rotateX(-Math.PI / 2),
        impactBladeMat,
      );
      const impactBladeRimMat = new THREE.MeshBasicMaterial({
        color: 0xfff0c8,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const impactBladeRim = new THREE.Mesh(
        new THREE.RingGeometry(
          cutRadius * 1.03,
          cutRadius * 1.15,
          72,
        ).rotateX(-Math.PI / 2),
        impactBladeRimMat,
      );
      const impactBlade = new THREE.Group();
      impactBlade.add(impactBladeSheet, impactBladeRim);
      impactBlade.position.y = cutHeight + 0.012;
      impactBlade.visible = false;
      scene.add(impactBlade);

      const shockMat = new THREE.MeshBasicMaterial({
        color: 0xffc56e,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const shock = new THREE.Mesh(
        new THREE.RingGeometry(
          cutRadius * 0.86,
          cutRadius * 1.0,
          96,
        ).rotateX(-Math.PI / 2),
        shockMat,
      );
      shock.position.y = cutHeight + 0.008;
      shock.visible = false;
      scene.add(shock);

      controls.enabled = false;
      controls.autoRotate = false;

      const hero = heroRef.current;
      if (hero) {
        hero.branches.visible = false;
        if (hero.leaves) hero.leaves.visible = false;
      }

      const camFrom = camera.position.clone();
      const targetFrom = controls.target.clone();
      const upFrom = camera.up.clone();
      const camTo = new THREE.Vector3(
        0,
        cutHeight + cutRadius * 3.0,
        cutRadius * 0.58,
      );
      const targetTo = new THREE.Vector3(0, cutHeight, 0);
      const controlPoint = camFrom.clone().lerp(camTo, 0.5);
      controlPoint.y = Math.max(camFrom.y, camTo.y) + cutRadius * 2.3;

      const run: CutRun = {
        start: performance.now(),
        camFrom,
        targetFrom,
        upFrom,
        camTo,
        targetTo,
        upTo: new THREE.Vector3(0, 0, -1),
        controlPoint,
        group,
        cutHeight,
        cutRadius,
        texture,
        stumpTexture,
        faceMat,
        stumpMat,
        rimMat,
        shock,
        shockMat,
        impactBlade,
        impactBladeMat,
        impactBladeRimMat,
        flash: flashRef.current,
        ready: false,
        instant: false,
      };
      cutRef.current = run;

      if (prefersReduced) {
        run.instant = true;
        run.ready = true;
        camera.up.copy(run.upTo);
        camera.position.copy(run.camTo);
        controls.target.copy(run.targetTo);
        camera.lookAt(controls.target);
        window.setTimeout(() => cutReadyRef.current?.(), 400);
      }
    };

    const disposeCut = (cut: CutRun) => {
      scene.remove(cut.group);
      scene.remove(cut.shock);
      scene.remove(cut.impactBlade);
      cut.group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      cut.shock.geometry.dispose();
      cut.impactBlade.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      cut.faceMat.dispose();
      cut.stumpMat.dispose();
      cut.rimMat.dispose();
      cut.shockMat.dispose();
      cut.impactBladeMat.dispose();
      cut.impactBladeRimMat.dispose();
      cut.texture.dispose();
      cut.stumpTexture.dispose();
    };

    const resetCut = () => {
      const cut = cutRef.current;
      if (!cut) return;
      disposeCut(cut);
      if (cut.flash) cut.flash.style.opacity = "0";

      const hero = heroRef.current;
      if (hero) {
        hero.branches.visible = true;
        if (hero.leaves) hero.leaves.visible = true;
      }

      camera.up.set(0, 1, 0);
      camera.position.copy(cut.camFrom);
      controls.target.copy(cut.targetFrom);
      controls.enabled = true;
      controls.autoRotate = !prefersReduced;
      controls.update();
      cutRef.current = null;
    };

    cutApiRef.current = { start: startCut, reset: resetCut };

    const updateCut = (now: number) => {
      const cut = cutRef.current;
      if (!cut) return;
      if (cut.instant) {
        const rimK = clamp01((now - cut.start) / 600);
        cut.rimMat.opacity = rimK * 0.34;
        return;
      }
      const t = now - cut.start;

      if (cut.flash) {
        const fade = clamp01(t / 720);
        cut.flash.style.opacity = String((1 - fade) * 0.95);
      }

      // 冲击光刃：只在切面位置短暂爆发，不进行纵向扫描。
      if (t <= 520) {
        const k = clamp01(t / 520);
        cut.impactBlade.visible = true;
        const scale = 0.9 + easeOutCubic(k) * 0.42;
        cut.impactBlade.scale.set(scale, 1, scale);
        cut.impactBladeMat.opacity = (1 - k) * 0.2;
        cut.impactBladeRimMat.opacity = (1 - k) * 0.88;
      } else {
        cut.impactBlade.visible = false;
      }

      // 切面边缘的呼吸光
      const rimK = clamp01(t / 500);
      cut.rimMat.opacity = rimK * 0.34 * (0.86 + 0.14 * Math.sin(now * 0.0045));

      // 切面冲击光环：与镜头转移同时扩散
      if (t <= 900) {
        const k = clamp01(t / 900);
        cut.shock.visible = true;
        const scale = 0.4 + easeOutCubic(k) * 5.5;
        cut.shock.scale.set(scale, 1, scale);
        cut.shockMat.opacity = (1 - k) * 0.8;
      } else {
        cut.shock.visible = false;
      }

      // 相机：点击发送后立即沿二次贝塞尔路径转到切面正上方
      const ck = easeInOutCubic(clamp01(t / CUT_CAMERA_DURATION_MS));
      const p0 = cut.camFrom;
      const p1 = cut.controlPoint;
      const p2 = cut.camTo;
      const inv = 1 - ck;
      camera.position.set(
        inv * inv * p0.x + 2 * inv * ck * p1.x + ck * ck * p2.x,
        inv * inv * p0.y + 2 * inv * ck * p1.y + ck * ck * p2.y,
        inv * inv * p0.z + 2 * inv * ck * p1.z + ck * ck * p2.z,
      );
      controls.target.lerpVectors(cut.targetFrom, cut.targetTo, ck);
      camera.up.lerpVectors(cut.upFrom, cut.upTo, ck).normalize();
      camera.lookAt(controls.target);

      // 对正完成：几乎不停，直接交给 SVG 年轮层
      if (!cut.ready && t >= CUT_CAMERA_DURATION_MS) {
        cut.ready = true;
        cutReadyRef.current?.();
      }
    };

    const renderLoop = () => {
      raf = requestAnimationFrame(renderLoop);
      if (document.hidden) return;

      const delta = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.elapsedTime;

      if (!prefersReduced) {
        if (api.leafMaterial) {
          api.leafMaterial.uniforms.uTime.value = elapsed;
        }
        if (api.forestLeafMaterials) {
          for (const material of api.forestLeafMaterials) {
            material.uniforms.uTime.value = elapsed;
          }
        }
        starMaterial.uniforms.uTime.value = elapsed;
        stars.rotation.y += delta * 0.002;
      }

      if (cutRef.current) {
        updateCut(performance.now());
      } else {
        controls.update();
      }
      composer.render();
    };
    raf = requestAnimationFrame(renderLoop);

    const handleVisibility = () => {
      if (!document.hidden) clock.getDelta();
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearTimeout(idleTimer);
      controls.removeEventListener("start", handleControlStart);
      controls.removeEventListener("end", handleControlEnd);
      cutApiRef.current = null;
      if (cutRef.current) disposeCut(cutRef.current);
      cutRef.current = null;
      controls.dispose();
      leafAtlas.dispose();
      barkTexture.dispose();
      sharedLeafMaterial.dispose();
      groundGeometry.dispose();
      groundMaterial.dispose();
      groundTexture.dispose();
      skyGeometry.dispose();
      skyMaterial.dispose();
      starGeometry.dispose();
      starMaterial.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      apiRef.current = null;
    };
  }, []);

  // 树的内容：几何来自缓存，仅重建材质与网格
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;

    const { scene, camera, controls } = api;
    const camCfg = cameraConfigFor(form);
    camera.fov = camCfg.fov;
    camera.position.set(
      camCfg.position[0],
      camCfg.position[1],
      camCfg.position[2],
    );
    camera.updateProjectionMatrix();
    controls.target.set(camCfg.target[0], camCfg.target[1], camCfg.target[2]);
    controls.maxDistance = camCfg.maxDistance ?? 30;
    // 上下视角锁在“近人视高”区间：左右可转，上下只在这两张验收图之间
    applyViewLimits(api, camCfg);
    controls.update();

    const geoms = getTreeGeometries(form, seed, !showLeaves);
    (window as unknown as { __treeStats?: unknown }).__treeStats = {
      form,
      leaves: geoms.leaf?.instanceCount ?? 0,
      canopyBaseY: geoms.canopyBaseY,
    };

    const branchMaterial = createBranchMaterial(
      api.barkTexture,
      geoms.canopyBaseY,
      camera,
      form === "ancient",
      // 古树两倍粗，树皮纹理也加密，近看才不是糊的
      form === "ancient" ? 1.9 : 1,
    );
    const branches = new THREE.Mesh(geoms.branch, branchMaterial);
    scene.add(branches);

    let leaves: THREE.Mesh | null = null;
    if (showLeaves && geoms.leaf && api.leafMaterial) {
      leaves = new THREE.Mesh(geoms.leaf, api.leafMaterial);
      leaves.frustumCulled = false;
      scene.add(leaves);
    }
    heroRef.current = { branches, leaves };

    return () => {
      scene.remove(branches);
      branchMaterial.dispose();
      if (leaves) scene.remove(leaves);
      heroRef.current = null;
    };
  }, [seed, form, showLeaves]);

  // ---- 林带：四圈实体树（同圈实例化）+ 四圈外贴图远景 ----
  const ringRef = useRef<{
    group: THREE.Group;
    leafMeshes: THREE.Mesh[];
  } | null>(null);

  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const forest = buildForest(api.barkTexture, api.leafAtlas, api.camera);
    api.scene.add(forest.group);
    api.forestLeafMaterials = forest.leafMaterials;
    ringRef.current = { group: forest.group, leafMeshes: forest.leafMeshes };
    (window as unknown as { __forestStats?: unknown }).__forestStats = forest.stats;

    return () => {
      api.scene.remove(forest.group);
      forest.dispose();
      api.forestLeafMaterials = null;
      ringRef.current = null;
    };
  }, []);

  // 叶子开关联动林带
  useEffect(() => {
    const ring = ringRef.current;
    if (!ring) return;
    for (const mesh of ring.leafMeshes) mesh.visible = showLeaves;
  }, [showLeaves]);

  // 切面触发与复位
  const lastCutSignal = useRef(0);
  const lastResetSignal = useRef(0);

  useEffect(() => {
    if (!cutSignal || cutSignal === lastCutSignal.current) return;
    lastCutSignal.current = cutSignal;
    if (cutCanvas) cutApiRef.current?.start(cutCanvas);
  }, [cutSignal, cutCanvas]);

  useEffect(() => {
    if (!resetSignal || resetSignal === lastResetSignal.current) return;
    lastResetSignal.current = resetSignal;
    cutApiRef.current?.reset();
  }, [resetSignal]);

  return (
    <>
      <div
        ref={containerRef}
        className="absolute inset-0 overflow-hidden"
        aria-hidden="true"
      />
      <div
        ref={flashRef}
        className="pointer-events-none absolute inset-0 z-10"
        style={{
          opacity: 0,
          background:
            "radial-gradient(circle at 50% 62%, rgba(255,235,190,0.98), rgba(255,190,105,0.9) 38%, rgba(90,55,20,0.55) 72%, rgba(10,8,5,0.25) 100%)",
        }}
      />
    </>
  );
}
