"use client";

import { useId, useMemo, useState } from "react";
import type { Topic } from "@/lib/types";
import { buildRingsLayout, mulberry32 } from "@/lib/rings/generateRings";

const CX = 500;
const CY = 362;
const GEOMETRY = {
  cx: CX,
  cy: CY,
  pithRadius: 15,
  innerRadius: 30,
  outerRadius: 272,
  gap: 7,
  seed: 20261204,
  labelAngle: 1.4,
};

interface LeafSpec {
  x: number;
  y: number;
  size: number;
  rot: number;
  opacity: number;
  blur: boolean;
  shadow: boolean;
}

// 按 public/ginkgo-growth-rings-realistic.svg 的散叶布局摆放
const LEAVES: LeafSpec[] = [
  { x: 132, y: 148, size: 50, rot: -38, opacity: 0.74, blur: true, shadow: false },
  { x: 872, y: 116, size: 45, rot: 24, opacity: 0.7, blur: true, shadow: false },
  { x: 84, y: 392, size: 39, rot: 88, opacity: 0.5, blur: true, shadow: false },
  { x: 934, y: 352, size: 37, rot: -74, opacity: 0.46, blur: true, shadow: false },
  { x: 118, y: 598, size: 47, rot: 152, opacity: 0.72, blur: false, shadow: true },
  { x: 894, y: 606, size: 43, rot: -142, opacity: 0.68, blur: false, shadow: true },
  { x: 330, y: 700, size: 33, rot: 168, opacity: 0.6, blur: false, shadow: true },
  { x: 706, y: 708, size: 35, rot: -165, opacity: 0.62, blur: false, shadow: true },
];

/** 银杏扇形叶：叶柄向上展开，顶部中央带缺口 */
function ginkgoLeafPath(size: number): string {
  const R = size;
  const f = (v: number) => (Math.round(v * 10) / 10).toString();
  const pt = (deg: number, radius: number) => {
    const a = (deg * Math.PI) / 180;
    return `${f(Math.cos(a) * radius)} ${f(Math.sin(a) * radius)}`;
  };
  let d = `M0 ${f(R * 0.03)} L${pt(205, R)}`;
  for (let deg = 211; deg <= 269; deg += 6.5) d += ` L${pt(deg, R)}`;
  d += ` L0 ${f(-R * 0.72)}`; // 中央缺口
  for (let deg = 273; deg <= 329; deg += 6.5) d += ` L${pt(deg, R)}`;
  return `${d} Z`;
}

interface RingChartProps {
  topic: Topic;
  selectedYear: number | null;
  onSelectYear?: (year: number) => void;
  onHoverYear?: (year: number | null) => void;
  className?: string;
}

export default function RingChart({
  topic,
  selectedYear,
  onSelectYear,
  onHoverYear,
  className,
}: RingChartProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const [hoveredYear, setHoveredYear] = useState<number | null>(null);

  const layout = useMemo(
    () => buildRingsLayout(topic, GEOMETRY),
    [topic],
  );

  // 背景碎屑与树皮纤维（纯装饰，固定种子）
  const speckles = useMemo(() => {
    const rng = mulberry32(97531);
    return Array.from({ length: 120 }, () => ({
      x: rng() * 1000,
      y: rng() * 760,
      r: 0.5 + rng() * 1.5,
      o: 0.04 + rng() * 0.09,
    }));
  }, []);

  const barkFibers = useMemo(() => {
    const rng = mulberry32(48271);
    const fibers: {
      d: string;
      dark: boolean;
      width: number;
      opacity: number;
    }[] = [];
    const { woodRadius, barkRadius } = layout;
    for (let i = 0; i < 74; i++) {
      const a = rng() * Math.PI * 2;
      const r0 = woodRadius + 1 + rng() * 4;
      const r1 = barkRadius - 2 - rng() * 6;
      const bend = (rng() - 0.5) * 0.02;
      const p = (r: number, t: number) => {
        const rr = r * (1 + Math.sin(t * 5 + i) * 0.004);
        return `${(CX + Math.cos(t) * rr).toFixed(1)} ${(CY + Math.sin(t) * rr).toFixed(1)}`;
      };
      fibers.push({
        d: `M${p(r0, a)} Q${p((r0 + r1) / 2, a + bend)} ${p(r1, a + bend * 0.4)}`,
        dark: rng() > 0.42,
        width: 0.7 + rng() * 1.5,
        opacity: 0.12 + rng() * 0.14,
      });
    }
    return fibers;
  }, [layout]);

  const rays = useMemo(() => {
    const rng = mulberry32(30517);
    const { woodRadius } = layout;
    return Array.from({ length: 84 }, () => {
      const a = rng() * Math.PI * 2;
      const r0 = 26 + rng() * (woodRadius - 70);
      const r1 = Math.min(woodRadius - 8, r0 + 30 + rng() * 150);
      const bend = (rng() - 0.5) * 0.008;
      return {
        d: `M${(CX + Math.cos(a) * r0).toFixed(1)} ${(
          CY +
          Math.sin(a) * r0
        ).toFixed(1)} L${(CX + Math.cos(a + bend) * r1).toFixed(1)} ${(
          CY +
          Math.sin(a + bend) * r1
        ).toFixed(1)}`,
        opacity: 0.025 + rng() * 0.05,
        width: 0.5 + rng() * 0.7,
      };
    });
  }, [layout]);

  const setHover = (year: number | null) => {
    setHoveredYear(year);
    onHoverYear?.(year);
  };

  return (
    <div className={className}>
      <svg
        viewBox="0 0 1000 760"
        className="h-auto w-full select-none"
        role="group"
        aria-label={`${topic.topic}话题年轮，${topic.layers[0]?.year} 至 ${
          topic.layers[topic.layers.length - 1]?.year
        } 年，每年一圈`}
      >
        <defs>
          <radialGradient id={`${uid}-floor`} cx="48%" cy="43%" r="78%">
            <stop offset="0" stopColor="#555744" />
            <stop offset="0.48" stopColor="#383D2C" />
            <stop offset="0.8" stopColor="#23291D" />
            <stop offset="1" stopColor="#151A13" />
          </radialGradient>
          <radialGradient id={`${uid}-wood`} cx="43%" cy="38%" r="72%">
            <stop offset="0" stopColor="#DEAD69" />
            <stop offset="0.34" stopColor="#D5A15D" />
            <stop offset="0.67" stopColor="#C88C49" />
            <stop offset="0.9" stopColor="#B77435" />
            <stop offset="1" stopColor="#8F5529" />
          </radialGradient>
          <radialGradient id={`${uid}-pith`} cx="41%" cy="38%" r="68%">
            <stop offset="0" stopColor="#6B3E21" />
            <stop offset="0.55" stopColor="#452816" />
            <stop offset="1" stopColor="#24140C" />
          </radialGradient>
          <linearGradient id={`${uid}-bark`} x1="0.1" y1="0.05" x2="0.8" y2="0.95">
            <stop offset="0" stopColor="#61482E" />
            <stop offset="0.28" stopColor="#2A2017" />
            <stop offset="0.62" stopColor="#55402B" />
            <stop offset="1" stopColor="#17130F" />
          </linearGradient>
          <linearGradient id={`${uid}-sweep`} x1="0.15" y1="0.05" x2="0.8" y2="0.85">
            <stop offset="0" stopColor="#FFF0C9" stopOpacity="0.25" />
            <stop offset="0.45" stopColor="#F4D89D" stopOpacity="0.04" />
            <stop offset="1" stopColor="#2B180C" stopOpacity="0.22" />
          </linearGradient>
          <linearGradient id={`${uid}-leaf`} x1="0.2" y1="0.05" x2="0.62" y2="1">
            <stop offset="0" stopColor="#D9B04A" />
            <stop offset="0.56" stopColor="#B98528" />
            <stop offset="1" stopColor="#7E4C18" />
          </linearGradient>
          <radialGradient id={`${uid}-vignette`} cx="50%" cy="46%" r="76%">
            <stop offset="0.52" stopColor="#050704" stopOpacity="0" />
            <stop offset="0.82" stopColor="#050704" stopOpacity="0.3" />
            <stop offset="1" stopColor="#050704" stopOpacity="0.55" />
          </radialGradient>
          <radialGradient id={`${uid}-woodEdge`} cx="43%" cy="38%" r="70%">
            <stop offset="0.62" stopColor="#2A170A" stopOpacity="0" />
            <stop offset="1" stopColor="#2A170A" stopOpacity="0.42" />
          </radialGradient>

          <filter id={`${uid}-woodNoise`} x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.012 0.07"
              numOctaves={4}
              seed={41}
              result="noise"
            />
            <feColorMatrix in="noise" type="saturate" values="0.06" />
            <feComponentTransfer>
              <feFuncA type="table" tableValues="0 0.2" />
            </feComponentTransfer>
          </filter>
          <filter id={`${uid}-fineGrain`} x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.75"
              numOctaves={3}
              seed={5}
              result="noise"
            />
            <feColorMatrix in="noise" type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncA type="table" tableValues="0 0.1" />
            </feComponentTransfer>
          </filter>
          <filter id={`${uid}-barkNoise`} x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.05 0.017"
              numOctaves={5}
              seed={11}
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale={9}
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
          <filter id={`${uid}-stumpShadow`} x="-40%" y="-40%" width="180%" height="190%">
            <feDropShadow
              dx={12}
              dy={30}
              stdDeviation={34}
              floodColor="#050704"
              floodOpacity={0.68}
            />
          </filter>
          <filter id={`${uid}-leafBlur`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation={2} />
          </filter>
          <filter id={`${uid}-leafShadow`} x="-60%" y="-60%" width="220%" height="220%">
            <feDropShadow
              dx={3}
              dy={8}
              stdDeviation={6}
              floodColor="#050704"
              floodOpacity={0.5}
            />
          </filter>
          <filter id={`${uid}-crackGlow`} x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation={4.5} />
          </filter>
          <clipPath id={`${uid}-woodClip`}>
            <path d={layout.woodPath} />
          </clipPath>
        </defs>

        {/* 林地 */}
        <rect width="1000" height="760" fill={`url(#${uid}-floor)`} />
        <g fill="#A6905A">
          {speckles.map((s, i) => (
            <circle key={i} cx={s.x} cy={s.y} r={s.r} opacity={s.o} />
          ))}
        </g>

        {/* 散落的银杏叶（树桩后层） */}
        {LEAVES.slice(0, 4).map((leaf, i) => (
          <g
            key={i}
            transform={`translate(${leaf.x} ${leaf.y}) rotate(${leaf.rot})`}
            opacity={leaf.opacity}
            filter={`url(#${uid}-leafBlur)`}
          >
            <path d={ginkgoLeafPath(leaf.size)} fill={`url(#${uid}-leaf)`} />
            <g
              fill="none"
              stroke="#C9892D"
              strokeWidth={0.55}
              opacity={0.38}
            >
              <path d={`M0 0 L${leaf.size * -0.6} ${leaf.size * -0.55}`} />
              <path d={`M0 0 L0 ${leaf.size * -0.66}`} />
              <path d={`M0 0 L${leaf.size * 0.6} ${leaf.size * -0.55}`} />
            </g>
            <line
              x1={0}
              y1={leaf.size * 0.03}
              x2={0}
              y2={leaf.size * 0.42}
              stroke="#8A5A24"
              strokeWidth={1.4}
              opacity={0.7}
            />
          </g>
        ))}

        {/* 树桩 */}
        <g filter={`url(#${uid}-stumpShadow)`}>
          <path
            d={layout.barkOuterPath}
            fill={`url(#${uid}-bark)`}
            filter={`url(#${uid}-barkNoise)`}
          />
          {barkFibers.map((fiber, i) => (
            <path
              key={i}
              d={fiber.d}
              fill="none"
              stroke={fiber.dark ? "#0C0805" : "#7A5C3A"}
              strokeWidth={fiber.width}
              opacity={fiber.opacity}
              strokeLinecap="round"
            />
          ))}
          <path d={layout.woodPath} fill={`url(#${uid}-wood)`} />

          <g clipPath={`url(#${uid}-woodClip)`}>
            {/* 髓心 */}
            <circle
              cx={CX}
              cy={CY}
              r={layout.pithRadius * 1.4}
              fill={`url(#${uid}-pith)`}
            />
            <circle cx={CX} cy={CY} r={3.2} fill="#1D0F07" opacity={0.85} />
            <circle
              cx={CX}
              cy={CY}
              r={layout.pithRadius * 0.55}
              fill="none"
              stroke="#3A2214"
              strokeWidth={0.8}
              opacity={0.5}
            />

            {/* 细木纹（与数据无关） */}
            {layout.fineRings.map((ring, i) => (
              <path
                key={i}
                d={ring.path}
                fill="none"
                stroke="#6E4124"
                strokeWidth={ring.width}
                opacity={ring.opacity}
              />
            ))}

            {/* 髓射线：从髓心向外的细短纹 */}
            {rays.map((ray, i) => (
              <path
                key={i}
                d={ray.d}
                fill="none"
                stroke="#6B4426"
                strokeWidth={ray.width}
                opacity={ray.opacity}
              />
            ))}

            {/* 数据年轮 */}
            {layout.bands.map((band) => {
              const active =
                hoveredYear === null
                  ? selectedYear === band.year
                  : hoveredYear === band.year;
              const dim =
                hoveredYear !== null &&
                hoveredYear !== band.year &&
                selectedYear !== band.year;
              const crackCoreWidth = Math.max(
                1.8,
                Math.min(3.2, (band.r1 - band.r0) * 0.13),
              );
              return (
                <g
                  key={band.year}
                  data-year={band.year}
                  aria-hidden="true"
                  pointerEvents="none"
                  opacity={dim ? 0.82 : 1}
                  style={{ transition: "opacity 220ms ease" }}
                >
                  <path
                    d={band.outerPath}
                    fill="none"
                    stroke={active ? "#F0C77E" : "#523116"}
                    strokeWidth={active ? 1.6 : 1.1}
                    opacity={active ? 0.8 : 0.58}
                  />
                  <path
                    d={band.innerPath}
                    fill="none"
                    stroke="#5D3A1C"
                    strokeWidth={0.8}
                    opacity={0.4}
                  />
                  {band.companionPaths.map((d, i) => (
                    <path
                      key={i}
                      d={d}
                      fill="none"
                      stroke="#3F2611"
                      strokeWidth={0.72}
                      opacity={0.27}
                    />
                  ))}

                  {band.crackPath && (
                    <g pointerEvents="none">
                      {band.crackBranchPaths.map((path, index) => (
                        <g key={index}>
                          <path
                            d={path}
                            fill="none"
                            stroke="#4A2B17"
                            strokeWidth={1.8}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity={active ? 0.36 : 0.28}
                          />
                          <path
                            d={path}
                            fill="none"
                            stroke="#160C06"
                            strokeWidth={0.72}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity={0.88}
                          />
                        </g>
                      ))}
                      <path
                        d={band.crackPath}
                        fill="none"
                        stroke="#3B2111"
                        strokeWidth={band.crackGlowWidth}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity={active ? 0.38 : 0.27}
                      />
                      <path
                        d={band.crackPath}
                        fill="none"
                        stroke="#140B05"
                        strokeWidth={crackCoreWidth}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity={0.98}
                      />
                      <path
                        d={band.crackPath}
                        fill="none"
                        stroke="#E8C98F"
                        strokeWidth={0.58}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity={active ? 0.22 : 0.13}
                        transform="translate(0.45 -0.3)"
                      />
                    </g>
                  )}

                  <path
                    d={band.hitPath}
                    fill="transparent"
                    fillRule="evenodd"
                  />
                  {selectedYear === band.year && (
                    <path
                      d={band.outerPath}
                      fill="none"
                      stroke="#FFD98A"
                      strokeWidth={7}
                      opacity={0.35}
                      filter={`url(#${uid}-crackGlow)`}
                      pointerEvents="none"
                    />
                  )}
                  {active && (
                    <path
                      d={band.hitPath}
                      fill="#FFD98A"
                      fillOpacity={selectedYear === band.year ? 0.2 : 0.08}
                      fillRule="evenodd"
                      pointerEvents="none"
                    />
                  )}

                  <text
                    x={band.label.x}
                    y={band.label.y}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={14}
                    fontFamily="var(--font-serif-sc), serif"
                    letterSpacing={0.6}
                    fill={active ? "#201005" : "#2F1A0A"}
                    fillOpacity={active ? 1 : 0.82}
                    fontWeight={active ? 700 : 500}
                    stroke="#F3E2BD"
                    strokeWidth={active ? 3.4 : 2.8}
                    strokeOpacity={active ? 0.7 : 0.42}
                    paintOrder="stroke"
                    pointerEvents="none"
                  >
                    {band.year}
                  </text>
                </g>
              );
            })}

            {/* 木面纹理与光 */}
            <rect
              x="0"
              y="0"
              width="1000"
              height="760"
              fill="#8A6A44"
              filter={`url(#${uid}-woodNoise)`}
              opacity={0.75}
            />
            <rect
              x="0"
              y="0"
              width="1000"
              height="760"
              fill={`url(#${uid}-sweep)`}
              opacity={0.85}
            />
            <path d={layout.woodPath} fill={`url(#${uid}-woodEdge)`} />
          </g>

          <path
            d={layout.woodPath}
            fill="none"
            stroke="#160F08"
            strokeWidth={2}
            opacity={0.6}
          />
        </g>

        {/* 散落的银杏叶（树桩前层，落在地上） */}
        {LEAVES.slice(4).map((leaf, i) => (
          <g
            key={i}
            transform={`translate(${leaf.x} ${leaf.y}) rotate(${leaf.rot})`}
            opacity={leaf.opacity}
            filter={`url(#${uid}-leafShadow)`}
          >
            <path d={ginkgoLeafPath(leaf.size)} fill={`url(#${uid}-leaf)`} />
            <g
              fill="none"
              stroke="#C9892D"
              strokeWidth={0.55}
              opacity={0.38}
            >
              <path d={`M0 0 L${leaf.size * -0.6} ${leaf.size * -0.55}`} />
              <path d={`M0 0 L0 ${leaf.size * -0.66}`} />
              <path d={`M0 0 L${leaf.size * 0.6} ${leaf.size * -0.55}`} />
            </g>
            <line
              x1={0}
              y1={leaf.size * 0.03}
              x2={0}
              y2={leaf.size * 0.42}
              stroke="#8A5A24"
              strokeWidth={1.4}
              opacity={0.7}
            />
          </g>
        ))}

        <rect width="1000" height="760" fill={`url(#${uid}-vignette)`} />
        <rect
          width="1000"
          height="760"
          filter={`url(#${uid}-fineGrain)`}
          opacity={0.16}
          pointerEvents="none"
        />

        {/* 交互层：位于所有视觉与装饰元素之上，只包含透明环形命中区 */}
        <g aria-label="可选年份">
          {layout.bands.map((band) => (
            <g
              key={band.year}
              data-year={band.year}
              role="button"
              tabIndex={0}
              aria-label={`${band.year} 年，样本 ${band.sampleCount} 条，主导主题 ${band.dominantTheme}`}
              aria-pressed={selectedYear === band.year}
              className="cursor-pointer outline-none"
              onMouseEnter={() => setHover(band.year)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(band.year)}
              onBlur={() => setHover(null)}
              onClick={() => onSelectYear?.(band.year)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelectYear?.(band.year);
                }
              }}
            >
              <path
                d={band.hitPath}
                fill="transparent"
                fillRule="evenodd"
                pointerEvents="all"
              />
            </g>
          ))}
        </g>
      </svg>

      <ul className="sr-only">
        {layout.bands.map((band) => (
          <li key={band.year}>
            {band.year} 年：样本 {band.sampleCount} 条，主导主题
            {band.dominantTheme}
            {band.isTurningPoint ? "，本年出现转折点" : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
