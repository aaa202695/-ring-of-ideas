import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");
const svgPath = path.join(publicDir, "ginkgo-growth-rings-realistic.svg");
const pngPath = path.join(publicDir, "ginkgo-growth-rings-realistic.png");

const W = 2048;
const H = 1536;
const pithX = 1034;
const pithY = 762;
const outerRadius = 542;
const barkOuterRadius = 613;

let seed = 73193;
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}

function signedNoise(amount) {
  return (random() - 0.5) * 2 * amount;
}

function ringPath(radius, index = 0, options = {}) {
  const {
    ovality = 1,
    tilt = 0,
    driftX = 0,
    driftY = 0,
    roughness = 1,
    steps = 420,
  } = options;
  const points = [];
  const phaseA = index * 0.37 + 0.4;
  const phaseB = index * 0.83 + 1.7;
  const drift = radius / outerRadius;
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    const local =
      0.019 * Math.sin(angle * 2 + phaseA) +
      0.011 * Math.sin(angle * 5 - phaseB) +
      0.006 * Math.sin(angle * 11 + phaseA * 1.8) +
      0.0025 * Math.sin(angle * 23 - phaseB * 1.2) +
      0.0015 * Math.sin(angle * 47 + phaseA);
    const compressed =
      -0.012 * Math.exp(-Math.pow((angle - 4.08) / 0.42, 2)) * roughness;
    const r = radius * (1 + local * roughness + compressed);
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const rx = ca * r * ovality - sa * r * tilt;
    const ry = sa * r + ca * r * tilt * 0.35;
    const x = pithX + rx + driftX * drift;
    const y = pithY + ry + driftY * drift;
    points.push(`${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return `${points.join(" ")} Z`;
}

function radialPoint(radius, angle, index = 0, ovality = 1, driftX = 0, driftY = 0) {
  const local =
    0.019 * Math.sin(angle * 2 + index * 0.37 + 0.4) +
    0.011 * Math.sin(angle * 5 - index * 0.83 - 1.7) +
    0.005 * Math.sin(angle * 11 + index * 0.67);
  const r = radius * (1 + local);
  return {
    x: pithX + Math.cos(angle) * r * ovality + driftX,
    y: pithY + Math.sin(angle) * r + driftY,
  };
}

const ringRadii = [31];
while (ringRadii.at(-1) < outerRadius - 3) {
  const current = ringRadii.at(-1);
  const t = current / outerRadius;
  const climatePulse =
    1 + 0.38 * Math.sin(ringRadii.length * 0.47) + 0.22 * Math.sin(ringRadii.length * 1.31 + 1.8);
  const width = (8.8 + random() * 10.5) * (0.55 + 0.5 * t) * Math.max(0.45, climatePulse);
  ringRadii.push(Math.min(outerRadius - 2, current + width));
}
if (ringRadii.length < 42) {
  ringRadii.splice(8, 0, 67, 103, 140);
}

const ringPaths = ringRadii.map((radius, index) =>
  ringPath(radius, index, {
    ovality: 1 + 0.019 * Math.sin(index * 0.39 + 0.8),
    tilt: 0.007 + 0.003 * Math.sin(index * 0.31),
    driftX: 7 + 17 * Math.sin(index * 0.11),
    driftY: -5 + 11 * Math.cos(index * 0.09),
    roughness: 0.92 + 0.13 * Math.sin(index * 0.77),
  })
);

const bandFills = [
  "#D8A763",
  "#CF9853",
  "#E0B06B",
  "#C98E49",
  "#D7A15A",
  "#C18443",
  "#DCA968",
  "#B9783A",
];

const growthBands = [];
for (let i = 0; i < ringPaths.length - 1; i += 1) {
  const bandColor = bandFills[Math.floor(random() * bandFills.length)];
  const lateColor = i % 5 === 0 ? "#7A4527" : i % 3 === 0 ? "#86502C" : "#70401F";
  growthBands.push(`
    <path d="${ringPaths[i + 1]} ${ringPaths[i]}" fill="${bandColor}" fill-rule="evenodd" opacity="${0.52 + random() * 0.2}"/>
    <path d="${ringPaths[i + 1]}" fill="none" stroke="${lateColor}" stroke-width="${1.1 + random() * 2.5}" opacity="${0.62 + random() * 0.28}"/>
  `);
}

const latewoodHairlines = [];
for (let i = 2; i < ringRadii.length; i += 1) {
  if (random() > 0.35) {
    const radius = ringRadii[i] - 1.7 - random() * 2;
    latewoodHairlines.push(`
      <path d="${ringPath(radius, i + 30, {
        ovality: 1 + 0.019 * Math.sin(i * 0.39 + 0.8),
        tilt: 0.007 + 0.003 * Math.sin(i * 0.31),
        driftX: 7 + 17 * Math.sin(i * 0.11),
        driftY: -5 + 11 * Math.cos(i * 0.09),
        roughness: 0.95,
      })}" fill="none" stroke="#4F2C1B" stroke-width="0.65" opacity="0.35"/>
    `);
  }
}

const rays = [];
for (let i = 0; i < 240; i += 1) {
  const angle = (i / 240) * Math.PI * 2 + signedNoise(0.011);
  const inner = 42 + random() * 105;
  const outer = 225 + random() * (outerRadius - 150);
  const index = Math.round((inner / outerRadius) * ringRadii.length);
  const start = radialPoint(inner, angle, index, 1, 9, -2);
  const end = radialPoint(outer, angle, index + 6, 1, 18, -8);
  const bend = signedNoise(8);
  const midX = (start.x + end.x) / 2 - Math.sin(angle) * bend;
  const midY = (start.y + end.y) / 2 + Math.cos(angle) * bend;
  rays.push(
    `<path d="M${start.x.toFixed(1)} ${start.y.toFixed(1)} Q${midX.toFixed(1)} ${midY.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}"/>`
  );
}

const pores = [];
for (let i = 0; i < 1050; i += 1) {
  const angle = random() * Math.PI * 2;
  const radius = 45 + Math.sqrt(random()) * (outerRadius - 65);
  const p = radialPoint(radius, angle, 20, 1, 14, -7);
  const size = 0.45 + random() * 1.3;
  pores.push(
    `<ellipse cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" rx="${size.toFixed(2)}" ry="${(size * 0.55).toFixed(2)}" transform="rotate(${(angle * 180) / Math.PI} ${p.x.toFixed(1)} ${p.y.toFixed(1)})" fill="${random() > 0.45 ? "#6D3C20" : "#F0C887"}" opacity="${(0.18 + random() * 0.38).toFixed(2)}"/>`
  );
}

function crackPath(startRadius, length, angle, width, wobble) {
  const segments = 7;
  let points = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const radius = startRadius + length * t;
    const theta = angle + Math.sin(t * 8.2) * wobble * t + signedNoise(0.004);
    const p = radialPoint(radius, theta, 37, 1, 14, -7);
    points.push(p);
  }
  const left = [];
  const right = [];
  for (let i = 0; i < points.length; i += 1) {
    const angleTo = i < points.length - 1
      ? Math.atan2(points[i + 1].y - points[i].y, points[i + 1].x - points[i].x)
      : Math.atan2(points[i].y - points[i - 1].y, points[i].x - points[i - 1].x);
    const nx = -Math.sin(angleTo);
    const ny = Math.cos(angleTo);
    const taper = width * (1 - (i / points.length) * 0.78);
    left.push({ x: points[i].x + nx * taper, y: points[i].y + ny * taper });
    right.push({ x: points[i].x - nx * taper, y: points[i].y - ny * taper });
  }
  const path = [
    `M${left[0].x.toFixed(1)} ${left[0].y.toFixed(1)}`,
    ...left.slice(1).map((p) => `L${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
    ...right.reverse().map((p) => `L${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
    "Z",
  ].join(" ");
  return path;
}

const cracks = [
  crackPath(52, 476, -0.54, 4.8, 0.035),
  crackPath(110, 322, 2.52, 2.6, -0.028),
  crackPath(190, 255, 4.72, 1.8, 0.018),
]
  .map(
    (d, index) =>
      `<path d="${d}" fill="#2E190F" opacity="${0.82 - index * 0.12}"/><path d="${d}" fill="none" stroke="#E5AD66" stroke-width="1" opacity="0.25"/>`
  )
  .join("");

const barkLayers = [];
for (let i = 0; i < 28; i += 1) {
  const radius = outerRadius + 4 + i * 4.1 + random() * 2.7;
  const color =
    i < 3
      ? "#9A6939"
      : i % 7 === 0
        ? "#49311E"
        : i % 4 === 0
          ? "#1C1711"
          : i % 3 === 0
            ? "#56402B"
            : "#34271B";
  barkLayers.push(
    `<path d="${ringPath(radius, 111 + i, {
      ovality: 1.002 + random() * 0.01,
      tilt: 0.01,
      driftX: 7 + 17 * Math.sin(107 * 0.11),
      driftY: -5 + 11 * Math.cos(107 * 0.09),
      roughness: 1.35 + random() * 0.38,
    })}" fill="none" stroke="${color}" stroke-width="${2.1 + random() * 4.4}" opacity="${0.76 + random() * 0.23}"/>`
  );
}

const barkFlecks = [];
for (let i = 0; i < 360; i += 1) {
  const angle = random() * Math.PI * 2;
  const radius = outerRadius + 5 + random() * 76;
  const p = radialPoint(radius, angle, 121, 1.006, 16, -9);
  const width = 0.8 + random() * 3.8;
  barkFlecks.push(
    `<ellipse cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" rx="${width.toFixed(1)}" ry="${(0.5 + random() * 1.4).toFixed(1)}" transform="rotate(${((angle * 180) / Math.PI).toFixed(1)} ${p.x.toFixed(1)} ${p.y.toFixed(1)})" fill="${random() > 0.43 ? "#B0804C" : "#120E0A"}" opacity="${(0.16 + random() * 0.44).toFixed(2)}"/>`
  );
}

const mossPatches = [];
for (let i = 0; i < 34; i += 1) {
  const angle = 2.82 + random() * 0.6;
  const radius = outerRadius + 22 + random() * 52;
  const p = radialPoint(radius, angle, 145, 1.005, 16, -9);
  mossPatches.push(
    `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${(3 + random() * 10).toFixed(1)}" fill="${random() > 0.5 ? "#657543" : "#81935A"}" opacity="${(0.22 + random() * 0.36).toFixed(2)}"/>`
  );
}

function ginkgoLeafPath(size = 1) {
  const edge = [];
  for (let i = 0; i <= 64; i += 1) {
    const t = -1 + (i / 64) * 2;
    const angle = t * 1.08;
    const notch = Math.exp(-Math.pow(t / 0.085, 2)) * 30;
    const r = (114 + 2.6 * Math.sin(i * 1.31) + 1.2 * Math.sin(i * 4.7) - notch) * size;
    edge.push({
      x: Math.sin(angle) * r,
      y: -Math.cos(angle) * r * 0.94,
    });
  }
  return [
    `M0 ${(74 * size).toFixed(1)}`,
    `C${(-12 * size).toFixed(1)} ${(40 * size).toFixed(1)} ${(-11 * size).toFixed(1)} ${(19 * size).toFixed(1)} ${(-18 * size).toFixed(1)} ${(1 * size).toFixed(1)}`,
    `L${edge[0].x.toFixed(1)} ${edge[0].y.toFixed(1)}`,
    ...edge.slice(1).map((p) => `L${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
    `L${(18 * size).toFixed(1)} ${(1 * size).toFixed(1)}`,
    `C${(11 * size).toFixed(1)} ${(19 * size).toFixed(1)} ${(12 * size).toFixed(1)} ${(40 * size).toFixed(1)} 0 ${(74 * size).toFixed(1)} Z`,
  ].join(" ");
}

function ginkgoLeaf({ x, y, scale = 1, rotation = 0, opacity = 1, palette = "gold", blur = 0 }) {
  const fills = {
    gold: ["#E5B84E", "#C9892D"],
    amber: ["#D59A38", "#A86420"],
    olive: ["#B69A3A", "#7C6A24"],
  };
  const [light, dark] = fills[palette];
  const veins = [];
  for (let i = -8; i <= 8; i += 1) {
    const angle = (i / 8) * 1.04;
    const reach = 99 - Math.abs(i) * 2.2;
    veins.push(
      `<path d="M0 ${(30 * scale).toFixed(1)} Q${(Math.sin(angle) * reach * 0.42 * scale).toFixed(1)} ${(-reach * 0.3 * scale).toFixed(1)} ${(Math.sin(angle) * reach * scale).toFixed(1)} ${(-reach * 0.86 * scale).toFixed(1)}"/>`
    );
  }
  return `
    <g transform="translate(${x} ${y}) rotate(${rotation})" opacity="${opacity}" ${blur ? `filter="url(#leafBlur${blur})"` : ""}>
      <path d="M0 ${(98 * scale).toFixed(1)} C${(-5 * scale).toFixed(1)} ${(84 * scale).toFixed(1)} ${(-3 * scale).toFixed(1)} ${(77 * scale).toFixed(1)} 0 ${(70 * scale).toFixed(1)}" fill="none" stroke="${dark}" stroke-width="${5.5 * scale}" stroke-linecap="round"/>
      <path d="${ginkgoLeafPath(scale)}" fill="url(#leafGradient)" stroke="${dark}" stroke-width="${0.8 * scale}" opacity="0.98" filter="url(#leafSurface)"/>
      <path d="${ginkgoLeafPath(scale)}" fill="${light}" opacity="0.12"/>
      <g fill="none" stroke="${dark}" stroke-width="${1.1 * scale}" opacity="0.42">${veins.join("")}</g>
    </g>
  `;
}

const backgroundLeaves = [
  { x: 240, y: 305, scale: 0.84, rotation: -32, opacity: 0.57, palette: "amber", blur: 3 },
  { x: 1748, y: 264, scale: 0.94, rotation: 28, opacity: 0.58, palette: "gold", blur: 3 },
  { x: 1838, y: 585, scale: 0.62, rotation: 58, opacity: 0.5, palette: "olive", blur: 4 },
  { x: 183, y: 1194, scale: 0.9, rotation: 122, opacity: 0.54, palette: "gold", blur: 4 },
  { x: 1772, y: 1332, scale: 0.82, rotation: 150, opacity: 0.56, palette: "gold", blur: 3 },
  { x: 552, y: 1408, scale: 0.52, rotation: -144, opacity: 0.46, palette: "olive", blur: 4 },
]
  .map((leaf) => ginkgoLeaf(leaf))
  .join("");

const foregroundLeaves = [
  ginkgoLeaf({ x: 1626, y: 1179, scale: 0.54, rotation: 128, opacity: 0.91, palette: "gold" }),
  ginkgoLeaf({ x: 366, y: 1036, scale: 0.43, rotation: -122, opacity: 0.86, palette: "amber" }),
  ginkgoLeaf({ x: 514, y: 383, scale: 0.36, rotation: 202, opacity: 0.72, palette: "gold" }),
].join("");

const fineCracks = [];
for (let i = 0; i < 17; i += 1) {
  const start = 210 + random() * 270;
  const angle = random() * Math.PI * 2;
  const length = 10 + random() * 42;
  const a = radialPoint(start, angle, 55, 1, 13, -6);
  const b = radialPoint(start + length, angle + signedNoise(0.015), 57, 1, 13, -6);
  fineCracks.push(
    `<path d="M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${((a.x + b.x) / 2 + signedNoise(3)).toFixed(1)} ${((a.y + b.y) / 2 + signedNoise(3)).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}" fill="none" stroke="#60371F" stroke-width="${(0.5 + random() * 0.8).toFixed(2)}" opacity="${(0.35 + random() * 0.35).toFixed(2)}"/>`
  );
}

const barkOutline = ringPath(barkOuterRadius, 167, {
  ovality: 1.006,
  tilt: 0.008,
  driftX: 14,
  driftY: -7,
  roughness: 1.55,
});
const woodOutline = ringPaths.at(-1);

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="forestFloor" cx="48%" cy="43%" r="78%">
      <stop offset="0" stop-color="#555744"/>
      <stop offset="0.48" stop-color="#383D2C"/>
      <stop offset="0.8" stop-color="#23291D"/>
      <stop offset="1" stop-color="#151A13"/>
    </radialGradient>
    <radialGradient id="woodGradient" cx="43%" cy="38%" r="71%">
      <stop offset="0" stop-color="#DEAD69"/>
      <stop offset="0.34" stop-color="#D5A15D"/>
      <stop offset="0.67" stop-color="#C88C49"/>
      <stop offset="0.9" stop-color="#B77435"/>
      <stop offset="1" stop-color="#8F5529"/>
    </radialGradient>
    <radialGradient id="pithGradient" cx="41%" cy="38%" r="68%">
      <stop offset="0" stop-color="#6B3E21"/>
      <stop offset="0.55" stop-color="#452816"/>
      <stop offset="1" stop-color="#24140C"/>
    </radialGradient>
    <linearGradient id="barkGradient" x1="0.1" y1="0.05" x2="0.8" y2="0.95">
      <stop offset="0" stop-color="#61482E"/>
      <stop offset="0.28" stop-color="#2A2017"/>
      <stop offset="0.62" stop-color="#55402B"/>
      <stop offset="1" stop-color="#17130F"/>
    </linearGradient>
    <linearGradient id="lightSweep" x1="0.15" y1="0.05" x2="0.8" y2="0.85">
      <stop offset="0" stop-color="#FFF0C9" stop-opacity="0.25"/>
      <stop offset="0.45" stop-color="#F4D89D" stop-opacity="0.04"/>
      <stop offset="1" stop-color="#2B180C" stop-opacity="0.22"/>
    </linearGradient>
    <linearGradient id="leafGradient" x1="0.2" y1="0.05" x2="0.62" y2="1">
      <stop offset="0" stop-color="#F0C552"/>
      <stop offset="0.56" stop-color="#D3942D"/>
      <stop offset="1" stop-color="#9A581D"/>
    </linearGradient>
    <filter id="woodNoise" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.018 0.09" numOctaves="5" seed="41" result="noise"/>
      <feColorMatrix in="noise" type="saturate" values="0.08"/>
      <feComponentTransfer>
        <feFuncA type="table" tableValues="0 0.24"/>
      </feComponentTransfer>
    </filter>
    <filter id="fineGrain" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="3" seed="5" result="noise"/>
      <feColorMatrix in="noise" type="saturate" values="0"/>
      <feComponentTransfer>
        <feFuncA type="table" tableValues="0 0.13"/>
      </feComponentTransfer>
    </filter>
    <filter id="barkNoise" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.05 0.017" numOctaves="5" seed="11" result="noise"/>
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="18" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <filter id="shadow" x="-40%" y="-40%" width="180%" height="190%">
      <feDropShadow dx="12" dy="32" stdDeviation="35" flood-color="#050704" flood-opacity="0.7"/>
    </filter>
    <filter id="softShadow" x="-30%" y="-30%" width="160%" height="170%">
      <feGaussianBlur stdDeviation="24"/>
    </filter>
    <filter id="leafBlur2"><feGaussianBlur stdDeviation="2.3"/></filter>
    <filter id="leafBlur3"><feGaussianBlur stdDeviation="3.4"/></filter>
    <filter id="leafBlur4"><feGaussianBlur stdDeviation="4.7"/></filter>
    <filter id="leafSurface" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.035 0.19" numOctaves="4" seed="27" result="noise"/>
      <feColorMatrix in="noise" type="saturate" values="0" result="gray"/>
      <feComponentTransfer in="gray" result="texture">
        <feFuncA type="table" tableValues="0 0.45"/>
      </feComponentTransfer>
      <feComposite in="texture" in2="SourceAlpha" operator="in" result="maskedTexture"/>
      <feBlend in="SourceGraphic" in2="maskedTexture" mode="multiply"/>
    </filter>
    <filter id="leafShadow" x="-40%" y="-40%" width="180%" height="190%">
      <feDropShadow dx="7" dy="13" stdDeviation="8" flood-color="#090B06" flood-opacity="0.55"/>
    </filter>
    <filter id="vignette">
      <feGaussianBlur stdDeviation="45"/>
    </filter>
    <clipPath id="woodClip"><path d="${woodOutline}"/></clipPath>
    <clipPath id="barkClip"><path d="${barkOutline}"/></clipPath>
    <pattern id="backgroundSpeckles" width="28" height="22" patternUnits="userSpaceOnUse">
      <circle cx="4" cy="6" r="1.2" fill="#B6A56A" opacity="0.16"/>
      <circle cx="19" cy="15" r="0.9" fill="#D1C38D" opacity="0.12"/>
      <circle cx="25" cy="5" r="1.7" fill="#090D08" opacity="0.16"/>
    </pattern>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#forestFloor)"/>
  <rect width="${W}" height="${H}" fill="url(#backgroundSpeckles)"/>
  <rect width="${W}" height="${H}" filter="url(#fineGrain)" opacity="0.48"/>
  <g opacity="0.83">${backgroundLeaves}</g>

  <ellipse cx="1029" cy="1412" rx="758" ry="71" fill="#050704" opacity="0.53" filter="url(#softShadow)"/>
  <ellipse cx="1121" cy="1054" rx="727" ry="679" fill="#060805" opacity="0.56" filter="url(#softShadow)"/>

  <g transform="rotate(-2.6 1034 762)">
    <path d="${barkOutline}" fill="url(#barkGradient)" filter="url(#shadow)"/>
    <g clip-path="url(#barkClip)">
      <rect x="350" y="80" width="1380" height="1380" filter="url(#barkNoise)" opacity="0.46"/>
      ${barkLayers.join("")}
      ${barkFlecks.join("")}
      ${mossPatches.join("")}
      <path d="${ringPath(outerRadius + 9, 122, {
        ovality: 1.02,
        tilt: 0.01,
        driftX: 7,
        driftY: -4,
        roughness: 1.28,
      })}" fill="none" stroke="#9A693A" stroke-width="6" opacity="0.48"/>
    </g>

    <path d="${woodOutline}" fill="url(#woodGradient)"/>
    <g clip-path="url(#woodClip)">
      <rect x="${pithX - outerRadius - 80}" y="${pithY - outerRadius - 80}" width="${outerRadius * 2 + 160}" height="${outerRadius * 2 + 160}" filter="url(#woodNoise)" opacity="0.37"/>
      ${growthBands.join("")}
      ${latewoodHairlines.join("")}
      <g fill="none" stroke="#6E4124" stroke-width="0.72" opacity="0.25">${rays.join("")}</g>
      ${pores.join("")}
      <ellipse cx="1305" cy="1012" rx="43" ry="25" transform="rotate(18 1305 1012)" fill="#7B4A2A" opacity="0.35" filter="url(#softShadow)"/>
      ${fineCracks.join("")}
      ${cracks}
      <path d="${ringPath(30, 0, { driftX: 7, driftY: -4, roughness: 1.1 })}" fill="url(#pithGradient)" opacity="0.97"/>
      <ellipse cx="${pithX + 9}" cy="${pithY - 4}" rx="14" ry="10" fill="#1B0F08" opacity="0.78"/>
      <path d="M350 740 C642 590 1000 520 1320 556 C1510 577 1665 626 1718 702" fill="none" stroke="#2D180C" stroke-width="19" opacity="0.055"/>
      <path d="M455 1220 C770 1320 1100 1290 1460 1040" fill="none" stroke="#F5D394" stroke-width="38" opacity="0.04"/>
    </g>
    <path d="${woodOutline}" fill="url(#lightSweep)"/>
    <path d="${woodOutline}" fill="none" stroke="#4A2716" stroke-width="4.2" opacity="0.7"/>
  </g>

  <g filter="url(#leafShadow)">${foregroundLeaves}</g>
  <ellipse cx="1024" cy="768" rx="1040" ry="782" fill="none" stroke="#050704" stroke-width="210" opacity="0.16" filter="url(#vignette)"/>
  <rect width="${W}" height="${H}" filter="url(#fineGrain)" opacity="0.22"/>
</svg>
`;

fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(svgPath, svg);
await sharp(Buffer.from(svg), { density: 192 })
  .resize(2048, 1536)
  .png({ compressionLevel: 9, palette: false })
  .toFile(pngPath);

console.log(svgPath);
console.log(pngPath);
