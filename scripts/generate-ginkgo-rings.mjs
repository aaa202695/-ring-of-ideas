import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");
const svgPath = path.join(publicDir, "ginkgo-growth-rings-cross-section.svg");
const pngPath = path.join(publicDir, "ginkgo-growth-rings-cross-section.png");

const W = 2048;
const H = 2048;
const cx = 900;
const cy = 1110;
const pithX = 925;
const pithY = 1080;
const outerRadius = 575;
const ringCount = 27;

let seed = 241107;
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}

function irregularRadius(radius, angle, index = 0) {
  const phase = 0.47 + index * 0.21;
  const variation =
    0.018 * Math.sin(angle * 3 + phase) +
    0.009 * Math.sin(angle * 7 - phase * 1.8) +
    0.0045 * Math.sin(angle * 13 + phase * 2.5) +
    0.002 * Math.sin(angle * 23 - phase);
  return radius * (1 + variation);
}

function ringPath(radius, index = 0, ovality = 1) {
  const points = [];
  const steps = 360;
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    const r = irregularRadius(radius, angle, index);
    const x = pithX + Math.cos(angle) * r * ovality;
    const y = pithY + Math.sin(angle) * r;
    points.push(`${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return `${points.join(" ")} Z`;
}

function crackPath(length, startAngle, bend, width) {
  const x0 = pithX + Math.cos(startAngle) * 24;
  const y0 = pithY + Math.sin(startAngle) * 24;
  const x1 = pithX + Math.cos(startAngle) * length;
  const y1 = pithY + Math.sin(startAngle) * length;
  const nx = -Math.sin(startAngle);
  const ny = Math.cos(startAngle);
  const tx = Math.cos(startAngle);
  const ty = Math.sin(startAngle);
  const q1x = x0 + (x1 - x0) * 0.35 + nx * bend;
  const q1y = y0 + (y1 - y0) * 0.35 + ny * bend;
  const q2x = x0 + (x1 - x0) * 0.72 - nx * bend * 0.45;
  const q2y = y0 + (y1 - y0) * 0.72 - ny * bend * 0.45;
  const wx = nx * width;
  const wy = ny * width;
  return [
    `M${(x0 + wx).toFixed(2)} ${(y0 + wy).toFixed(2)}`,
    `Q${(q1x + wx).toFixed(2)} ${(q1y + wy).toFixed(2)} ${(x1 + tx * 8).toFixed(2)} ${(y1 + ty * 8).toFixed(2)}`,
    `Q${(q2x - wx).toFixed(2)} ${(q2y - wy).toFixed(2)} ${(x0 - wx).toFixed(2)} ${(y0 - wy).toFixed(2)} Z`,
  ].join(" ");
}

function ginkgoLeaf({ x, y, scale = 1, rotation = 0, stem = 1, opacity = 0.2, fill = "#8A6D3B" }) {
  const veins = [];
  for (let i = -5; i <= 5; i += 1) {
    const angle = (i / 5) * 55 * (Math.PI / 180);
    const reach = 105 - Math.abs(i) * 4;
    veins.push(
      `<path d="M0 54 Q${(Math.sin(angle) * reach * 0.45).toFixed(1)} ${(-reach * 0.35).toFixed(1)} ${(Math.sin(angle) * reach).toFixed(1)} ${(-reach * 0.88).toFixed(1)}" />`
    );
  }
  return `
    <g transform="translate(${x} ${y}) rotate(${rotation}) scale(${scale})" fill="${fill}" opacity="${opacity}">
      <path d="
        M0 92
        C-8 58 -9 34 -14 10
        C-52 -2 -96 -36 -119 -82
        C-89 -72 -57 -69 -33 -73
        C-39 -100 -28 -130 0 -146
        C28 -130 39 -100 33 -73
        C57 -69 89 -72 119 -82
        C96 -36 52 -2 14 10
        C9 34 8 58 0 92 Z"/>
      <path d="M0 ${92 + 34 * stem} L0 92" stroke="${fill}" stroke-width="7" stroke-linecap="round" opacity="0.9"/>
      <g fill="none" stroke="#F3EDE1" stroke-width="2.2" opacity="0.38">
        ${veins.join("")}
      </g>
    </g>
  `;
}

const rings = [];
for (let i = 0; i <= ringCount; i += 1) {
  const t = i / ringCount;
  const radius = 44 + Math.pow(t, 0.93) * (outerRadius - 44);
  const ovality = 1 + 0.014 * Math.sin(i * 0.71) + 0.006 * Math.sin(i * 1.9);
  rings.push({
    radius,
    path: ringPath(radius, i, ovality),
    lateWidth: 2.2 + 1.4 * Math.sin(i * 1.37) ** 2 + (i === ringCount ? 7 : 0),
  });
}

const growthBands = rings
  .map(
    (ring, i) => `
      <path d="${ring.path}" fill="none" stroke="${i % 4 === 0 ? "#E7BD76" : "#D9A861"}" stroke-width="${10 + (i % 3) * 2.2}" opacity="0.48"/>
      <path d="${ring.path}" fill="none" stroke="${i > 22 ? "#6D3E20" : "#86502A"}" stroke-width="${ring.lateWidth}" opacity="${0.76 + (i % 5) * 0.03}"/>
    `
  )
  .join("");

const rays = [];
for (let i = 0; i < 132; i += 1) {
  const angle = (i / 132) * Math.PI * 2 + (random() - 0.5) * 0.025;
  const inner = 65 + random() * 75;
  const outer = 380 + random() * (outerRadius - 410);
  const wobble = (random() - 0.5) * 12;
  const x1 = pithX + Math.cos(angle) * inner;
  const y1 = pithY + Math.sin(angle) * inner;
  const x2 = pithX + Math.cos(angle) * outer;
  const y2 = pithY + Math.sin(angle) * outer;
  rays.push(
    `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} Q${((x1 + x2) / 2 - Math.sin(angle) * wobble).toFixed(1)} ${((y1 + y2) / 2 + Math.cos(angle) * wobble).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}"/>`
  );
}

const cracks = [
  { length: 500, angle: -0.29, bend: 7, width: 3.8 },
  { length: 356, angle: 2.48, bend: -5, width: 2.3 },
  { length: 210, angle: 5.25, bend: 3, width: 1.4 },
]
  .map((crack) => `<path d="${crackPath(crack.length, crack.angle, crack.bend, crack.width)}" fill="#4B2818"/>`)
  .join("");

const barkBands = [];
for (let i = 0; i < 16; i += 1) {
  const radius = outerRadius + 6 + i * 5.3 + random() * 2.4;
  barkBands.push(
    `<path d="${ringPath(radius, 88 + i, 0.998 + random() * 0.008)}" fill="none" stroke="${i % 4 === 0 ? "#201A13" : i % 3 === 0 ? "#4A3723" : "#35281A"}" stroke-width="${3.2 + random() * 3.5}" opacity="${0.82 + random() * 0.15}"/>`
  );
}

const barkSpecks = [];
for (let i = 0; i < 180; i += 1) {
  const angle = random() * Math.PI * 2;
  const radius = outerRadius + 7 + random() * 83;
  const x = pithX + Math.cos(angle) * radius;
  const y = pithY + Math.sin(angle) * radius;
  barkSpecks.push(
    `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(0.7 + random() * 2.1).toFixed(1)}" fill="${random() > 0.45 ? "#826446" : "#17130F"}" opacity="${(0.2 + random() * 0.55).toFixed(2)}"/>`
  );
}

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="paper" cx="45%" cy="40%" r="80%">
      <stop offset="0" stop-color="#FFFDF7"/>
      <stop offset="0.68" stop-color="#F3EDE1"/>
      <stop offset="1" stop-color="#E9E0D0"/>
    </radialGradient>
    <radialGradient id="wood" cx="43%" cy="40%" r="70%">
      <stop offset="0" stop-color="#E6B96F"/>
      <stop offset="0.45" stop-color="#D7A158"/>
      <stop offset="0.78" stop-color="#C88942"/>
      <stop offset="1" stop-color="#A86732"/>
    </radialGradient>
    <radialGradient id="pith" cx="50%" cy="45%" r="62%">
      <stop offset="0" stop-color="#6B3E22"/>
      <stop offset="0.6" stop-color="#4B2B19"/>
      <stop offset="1" stop-color="#2F1B11"/>
    </radialGradient>
    <linearGradient id="shadowGradient" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2F2418" stop-opacity="0.34"/>
      <stop offset="1" stop-color="#2F2418" stop-opacity="0"/>
    </linearGradient>
    <filter id="dropShadow" x="-30%" y="-30%" width="160%" height="170%">
      <feDropShadow dx="0" dy="26" stdDeviation="28" flood-color="#35271B" flood-opacity="0.30"/>
    </filter>
    <filter id="paperGrain" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.73" numOctaves="3" seed="17" result="noise"/>
      <feColorMatrix in="noise" type="saturate" values="0"/>
      <feComponentTransfer>
        <feFuncA type="table" tableValues="0 0.11"/>
      </feComponentTransfer>
    </filter>
    <filter id="woodTexture" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.009 0.052" numOctaves="4" seed="9" result="noise"/>
      <feColorMatrix in="noise" type="saturate" values="0"/>
      <feComponentTransfer>
        <feFuncA type="table" tableValues="0 0.18"/>
      </feComponentTransfer>
    </filter>
    <clipPath id="woodClip">
      <path d="${ringPath(outerRadius, 0, 1)}"/>
    </clipPath>
    <filter id="softBlur">
      <feGaussianBlur stdDeviation="3"/>
    </filter>
    <pattern id="fineDots" width="12" height="12" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="3" r="0.7" fill="#6B6459" opacity="0.14"/>
      <circle cx="9" cy="8" r="0.55" fill="#6B6459" opacity="0.10"/>
    </pattern>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#paper)"/>
  <rect width="${W}" height="${H}" fill="url(#fineDots)" opacity="0.35"/>
  <rect width="${W}" height="${H}" filter="url(#paperGrain)" opacity="0.36"/>
  <rect x="62" y="62" width="1924" height="1924" rx="3" fill="none" stroke="#ACA392" stroke-width="1.6" opacity="0.58"/>
  <path d="M84 84 H1964 M84 1964 H1964" stroke="#B7AE9E" stroke-width="0.8" opacity="0.5"/>

  <g opacity="0.72">
    ${ginkgoLeaf({ x: 1692, y: 526, scale: 1.28, rotation: 24, opacity: 0.11, fill: "#8A6D3B" })}
    ${ginkgoLeaf({ x: 1792, y: 660, scale: 0.84, rotation: 50, opacity: 0.075, fill: "#8A6D3B", stem: 0.8 })}
    ${ginkgoLeaf({ x: 325, y: 1560, scale: 1.14, rotation: -31, opacity: 0.095, fill: "#8A6D3B" })}
  </g>

  <g>
    <circle cx="${cx}" cy="${cy + 30}" r="657" fill="#3A2B1D" opacity="0.13" filter="url(#softBlur)"/>
    <path d="${ringPath(outerRadius + 72, 110, 1.002)}" fill="#2E241A" filter="url(#dropShadow)"/>
    <path d="${ringPath(outerRadius + 48, 91, 0.999)}" fill="#5D452B"/>
    ${barkBands.join("")}
    ${barkSpecks.join("")}

    <path d="${ringPath(outerRadius + 2, 0, 1)}" fill="url(#wood)"/>
    <g clip-path="url(#woodClip)">
      <rect x="${pithX - outerRadius}" y="${pithY - outerRadius}" width="${outerRadius * 2}" height="${outerRadius * 2}" filter="url(#woodTexture)" opacity="0.34"/>
      <g fill="none" stroke="#9C6538" stroke-width="0.8" opacity="0.20">${rays.join("")}</g>
      ${growthBands}
      <path d="${ringPath(outerRadius - 6, 80, 1.001)}" fill="none" stroke="#6B3B20" stroke-width="3" opacity="0.7"/>
      ${cracks}
      <path d="${ringPath(29, 0, 1)}" fill="url(#pith)" filter="url(#softBlur)" opacity="0.95"/>
      <circle cx="${pithX + 2}" cy="${pithY - 1}" r="9" fill="#24150D" opacity="0.75"/>
    </g>
    <path d="${ringPath(outerRadius + 4, 0, 1)}" fill="none" stroke="#5F351E" stroke-width="2.2" opacity="0.85"/>
  </g>

  <g fill="none" stroke="#6B6459" stroke-width="1.25" opacity="0.74">
    <path d="M1518 728 C1582 704 1608 682 1654 660"/>
    <path d="M1342 614 C1434 596 1498 578 1574 566"/>
    <path d="M1015 1075 C1240 1012 1430 960 1600 934"/>
    <path d="M1128 1282 C1266 1296 1378 1344 1488 1420"/>
    <path d="M754 1596 C706 1660 692 1690 674 1736"/>
  </g>
  <g fill="#C2410C">
    <circle cx="1518" cy="728" r="4.5"/>
    <circle cx="1342" cy="614" r="4.5"/>
    <circle cx="1015" cy="1075" r="4.5"/>
    <circle cx="1128" cy="1282" r="4.5"/>
    <circle cx="754" cy="1596" r="4.5"/>
  </g>

  <g font-family="'Noto Sans SC', 'Microsoft YaHei', sans-serif" fill="#1E1B16">
    <g transform="translate(112 126)">
      <text x="0" y="0" font-family="Georgia, 'Noto Serif SC', serif" font-size="27" letter-spacing="5.2" fill="#6B6459">BOTANICAL STUDY · NO. 01</text>
      <text x="0" y="88" font-family="'Noto Serif SC', STSong, serif" font-size="70" font-weight="600" letter-spacing="1.5">银杏 · 年轮切面</text>
      <text x="2" y="137" font-family="Georgia, 'Noto Serif SC', serif" font-size="25" letter-spacing="4.4" fill="#6B6459">GINKGO BILOBA</text>
      <path d="M2 172 H534" stroke="#ACA18F" stroke-width="1.3"/>
      <text x="2" y="207" font-size="22" fill="#6B6459" letter-spacing="1.2">每一圈，记录着一个生长季。</text>
    </g>

    <g transform="translate(1648 650)" font-size="22">
      <text x="0" y="0" font-family="Georgia, serif" font-size="16" letter-spacing="2.5" fill="#8A6D3B">BARK / 树皮</text>
      <text x="0" y="34" fill="#6B6459">保护层与韧皮部</text>
    </g>
    <g transform="translate(1536 546)" font-size="22">
      <text x="0" y="0" font-family="Georgia, serif" font-size="16" letter-spacing="2.5" fill="#8A6D3B">LATEWOOD / 晚材</text>
      <text x="0" y="34" fill="#6B6459">颜色更深，排列紧密</text>
    </g>
    <g transform="translate(1604 912)" font-size="22">
      <text x="0" y="0" font-family="Georgia, serif" font-size="16" letter-spacing="2.5" fill="#8A6D3B">EARLYWOOD / 早材</text>
      <text x="0" y="34" fill="#6B6459">生长季初期形成</text>
    </g>
    <g transform="translate(1496 1450)" font-size="22">
      <text x="0" y="0" font-family="Georgia, serif" font-size="16" letter-spacing="2.5" fill="#8A6D3B">PITH / 髓心</text>
      <text x="0" y="34" fill="#6B6459">树干最初的中心</text>
    </g>
    <g transform="translate(682 1748)" font-size="22">
      <text x="0" y="0" font-family="Georgia, serif" font-size="16" letter-spacing="2.5" fill="#8A6D3B">GROWTH CRACK / 生长裂缝</text>
      <text x="0" y="34" fill="#6B6459">应力留下的时间痕迹</text>
    </g>
  </g>

  <g transform="translate(112 1810)">
    <path d="M0 0 H124" stroke="#C2410C" stroke-width="2"/>
    <text x="0" y="42" font-family="'Noto Sans SC', 'Microsoft YaHei', sans-serif" font-size="19" letter-spacing="1.1" fill="#6B6459">银杏木 · 横切面示意 / TRANSVERSE SECTION</text>
  </g>
  <g transform="translate(1648 1798)" font-family="Georgia, serif" text-anchor="end" fill="#6B6459">
    <text x="0" y="0" font-size="17" letter-spacing="3.2">ANNUAL RINGS</text>
    <text x="0" y="32" font-size="15" letter-spacing="1.4">≈ 27 GROWTH SEASONS</text>
  </g>
</svg>
`;

fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(svgPath, svg);
await sharp(Buffer.from(svg), { density: 192 })
  .resize(2048, 2048)
  .png({ compressionLevel: 9, palette: false })
  .toFile(pngPath);

console.log(svgPath);
console.log(pngPath);
