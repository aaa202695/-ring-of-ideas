"use client";

import type { TopicCatalogEntry } from "@/lib/types";

interface TopicPanelProps {
  entries: TopicCatalogEntry[];
  selectedSlug: string | null;
  query: string;
  /** 切面运镜进行中：面板淡出，不遮挡镜头 */
  busy: boolean;
  onSelect: (slug: string) => void;
  onQueryChange: (query: string) => void;
  onConfirm: () => void;
}

/**
 * 树的左侧对话面板：竖直占满左栏，像和这棵树聊天。
 * 顶部一句提问，中间是话题回复，选中的话题落进底部输入条，点发送开始切面。
 * 底色几乎透明（水一样），只靠细边和文字投影保证可读。
 */
export default function TopicPanel({
  entries,
  selectedSlug,
  query,
  busy,
  onSelect,
  onQueryChange,
  onConfirm,
}: TopicPanelProps) {
  const selected = entries.find((entry) => entry.slug === selectedSlug) ?? null;

  return (
    <aside
      aria-label="话题选择"
      className={`topic-panel pointer-events-none absolute bottom-16 left-8 top-24 z-20 flex w-[280px] flex-col transition-opacity duration-500 ${
        busy ? "opacity-0" : "opacity-100"
      }`}
    >
      <div
        className={`flex h-full w-full flex-col overflow-hidden rounded-2xl bg-white/[0.02] p-3 backdrop-blur-[1px] [text-shadow:0_1px_6px_rgba(15,10,4,0.55)] ${
          busy ? "pointer-events-none" : "pointer-events-auto"
        }`}
      >
        <div className="rounded-2xl rounded-tl-md py-1">
          <p className="text-[9px] tracking-[0.28em] text-[#f2e8d5]/40">
            观念年轮
          </p>
          <p className="mt-1.5 font-serif text-[13px] leading-[1.7] tracking-[0.06em] text-[#f2e8d5]/90">
            想看看哪个话题这些年的变化？
          </p>
        </div>

        <div
          role="radiogroup"
          aria-label="可选话题"
          className="topic-scroll mt-4 flex min-h-0 flex-1 flex-col items-start gap-3 overflow-y-auto pr-1"
        >
          {entries.map((entry) => {
            const active = entry.slug === selectedSlug;
            return (
              <button
                key={entry.slug}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={!entry.hasRings}
                onClick={() => onSelect(entry.slug)}
                className={`rounded-full border px-3 py-2 text-[11px] tracking-[0.08em] transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70 ${
                  active
                    ? "border-[#e9b35f]/60 bg-[#e9b35f]/15 text-[#ffe9c2]"
                    : entry.hasRings
                      ? "border-[#f2e8d5]/20 text-[#f2e8d5]/85 hover:border-[#f2e8d5]/45 hover:text-[#f2e8d5]"
                      : "cursor-default border-[#f2e8d5]/12 text-[#f2e8d5]/40"
                }`}
              >
                {entry.topic}
                {!entry.hasRings && (
                  <span className="ml-1.5 text-[9px] tracking-[0.14em] opacity-80">
                    整理中
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <form
          className="mt-3 flex items-center gap-2 rounded-full border border-[#f2e8d5]/10 bg-black/15 py-1 pl-3.5 pr-1"
          onSubmit={(event) => {
            event.preventDefault();
            onConfirm();
          }}
        >
          <input
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            disabled={busy}
            aria-label="输入话题"
            placeholder="输入任意话题"
            maxLength={80}
            className="min-w-0 flex-1 bg-transparent text-[12px] tracking-[0.06em] text-[#f2e8d5]/90 outline-none placeholder:text-[#f2e8d5]/30"
          />
          <button
            type="submit"
            disabled={!query.trim() || busy}
            className="shrink-0 rounded-full border border-[#e9b35f]/50 bg-[#e9b35f]/10 px-3.5 py-1.5 text-[11px] tracking-[0.2em] text-[#f0d6a8] transition-colors hover:border-[#e9b35f]/85 hover:bg-[#e9b35f]/20 hover:text-[#ffe9c2] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70 disabled:cursor-default disabled:opacity-40"
          >
            {busy ? "切入中" : "发送"}
          </button>
        </form>

        <p className="mt-2 pb-0.5 text-center text-[9px] tracking-[0.06em] text-[#f2e8d5]/30">
          {selected
            ? "预置话题由后端汇总真实条目，发送后切入年轮"
            : "库外话题会实时检索最近五年，并标注样本不足"}
        </p>
      </div>
    </aside>
  );
}
