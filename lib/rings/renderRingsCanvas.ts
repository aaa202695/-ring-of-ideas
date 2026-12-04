/**
 * 把数据年轮画进 Canvas，供 3D 切面贴图使用。
 *
 * 与 SVG 交互层共用 buildRingsLayout：同一年、同一圈宽、同一条裂缝，
 * 3D 切面与 SVG 年轮是同一张年轮。切面上不画年份刻字等交互元素。
 *
 * 仅在浏览器端调用（需要 canvas）。
 */

import type { Topic } from "@/lib/types";
import { buildRingsLayout } from "./generateRings";

const TAU = Math.PI * 2;

export function renderRingsCanvas(topic: Topic, size = 1536): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const cx = size / 2;
  const cy = size / 2;
  const unit = size / 1000;
  const discR = size / 2;

  const layout = buildRingsLayout(topic, {
    cx,
    cy,
    pithRadius: 26 * unit,
    innerRadius: 52 * unit,
    outerRadius: 440 * unit,
    gap: 11 * unit,
    seed: 20261204,
    labelAngle: 1.4,
  });

  // 树皮断面
  ctx.beginPath();
  ctx.arc(cx, cy, discR, 0, TAU);
  const bark = ctx.createRadialGradient(cx, cy, discR * 0.9, cx, cy, discR);
  bark.addColorStop(0, "#4a3524");
  bark.addColorStop(0.55, "#2e2016");
  bark.addColorStop(1, "#160f09");
  ctx.fillStyle = bark;
  ctx.fill();

  // 树皮纤维
  {
    let a = 0.13;
    for (let i = 0; i < 150; i++) {
      a += 0.11 + (i % 7) * 0.013;
      const r0 = layout.woodRadius + 4 * unit;
      const r1 = discR - 2 * unit;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a + 0.012) * r1, cy + Math.sin(a + 0.012) * r1);
      ctx.strokeStyle = i % 3 === 0 ? "rgba(122,92,58,0.22)" : "rgba(10,7,4,0.3)";
      ctx.lineWidth = (0.9 + (i % 5) * 0.3) * unit;
      ctx.stroke();
    }
  }

  // 木面
  const woodPath = new Path2D(layout.woodPath);
  const wood = ctx.createRadialGradient(
    cx - 60 * unit,
    cy - 90 * unit,
    20 * unit,
    cx,
    cy,
    layout.woodRadius * 0.99,
  );
  wood.addColorStop(0, "#DEAD69");
  wood.addColorStop(0.34, "#D5A15D");
  wood.addColorStop(0.67, "#C88C49");
  wood.addColorStop(0.9, "#B77435");
  wood.addColorStop(1, "#8F5529");
  ctx.fillStyle = wood;
  ctx.fill(woodPath);

  ctx.save();
  ctx.clip(woodPath);

  // 细木纹
  for (const ring of layout.fineRings) {
    ctx.strokeStyle = `rgba(110,65,36,${Math.min(0.16, ring.opacity * 1.5)})`;
    ctx.lineWidth = ring.width * unit;
    ctx.stroke(new Path2D(ring.path));
  }

  // 年度带边界、带内细纹与转折裂缝
  for (const band of layout.bands) {
    ctx.strokeStyle = "rgba(82,49,22,0.5)";
    ctx.lineWidth = 1.2 * unit;
    ctx.stroke(new Path2D(band.outerPath));

    ctx.strokeStyle = "rgba(63,38,17,0.24)";
    ctx.lineWidth = 0.75 * unit;
    for (const companion of band.companionPaths) {
      ctx.stroke(new Path2D(companion));
    }

    if (band.crackPath) {
      const crack = new Path2D(band.crackPath);
      ctx.lineCap = "round";

      // 细裂口：先用木色边缘压出断层，再用深色芯线收束。
      for (const branchPath of band.crackBranchPaths) {
        const branch = new Path2D(branchPath);
        ctx.strokeStyle = "rgba(74,43,23,0.32)";
        ctx.lineWidth = 1.8 * unit;
        ctx.stroke(branch);
        ctx.strokeStyle = "rgba(22,12,6,0.9)";
        ctx.lineWidth = 0.72 * unit;
        ctx.stroke(branch);
      }

      ctx.strokeStyle = "rgba(59,33,17,0.3)";
      ctx.lineWidth = Math.max(4.2, band.crackGlowWidth * 0.82) * unit;
      ctx.stroke(crack);

      ctx.strokeStyle = "rgba(20,11,5,0.98)";
      ctx.lineWidth =
        Math.max(1.8, Math.min(3.2, (band.r1 - band.r0) * 0.13)) * unit;
      ctx.stroke(crack);

      ctx.save();
      ctx.translate(0.45 * unit, -0.3 * unit);
      ctx.strokeStyle = "rgba(232,201,143,0.18)";
      ctx.lineWidth = 0.58 * unit;
      ctx.stroke(crack);
      ctx.restore();
    }
  }

  // 髓心
  const pith = ctx.createRadialGradient(cx, cy, 0, cx, cy, layout.pithRadius * 1.5);
  pith.addColorStop(0, "#6B3E21");
  pith.addColorStop(0.55, "#452816");
  pith.addColorStop(1, "#24140C");
  ctx.beginPath();
  ctx.arc(cx, cy, layout.pithRadius * 1.5, 0, TAU);
  ctx.fillStyle = pith;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 5 * unit, 0, TAU);
  ctx.fillStyle = "rgba(29,15,7,0.85)";
  ctx.fill();

  // 木面边缘压暗
  const edge = ctx.createRadialGradient(
    cx,
    cy,
    layout.woodRadius * 0.55,
    cx,
    cy,
    layout.woodRadius,
  );
  edge.addColorStop(0, "rgba(42,23,10,0)");
  edge.addColorStop(1, "rgba(42,23,10,0.48)");
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, size, size);

  ctx.restore();

  // 木面与树皮的接缝
  ctx.strokeStyle = "rgba(22,15,8,0.7)";
  ctx.lineWidth = 3 * unit;
  ctx.stroke(woodPath);

  return canvas;
}
