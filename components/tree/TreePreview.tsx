"use client";

import { useEffect, useState } from "react";
import TreeScene from "@/components/tree/TreeScene";
import TopicPanel from "@/components/tree/TopicPanel";
import RingsPreview from "@/components/rings/RingsPreview";
import ZhihuAuth from "@/components/auth/ZhihuAuth";
import type { TreeForm } from "@/lib/tree/generateTree";
import type { Topic, TopicCatalogEntry } from "@/lib/types";
import { renderRingsCanvas } from "@/lib/rings/renderRingsCanvas";
import {
  BackendRequestError,
  fetchBackendCatalog,
  fetchBackendTopic,
  fetchLiveTopic,
  type BackendConnectionState,
} from "@/lib/backend-client";

const DEFAULT_SEED = 20261218;

const FORMS: { id: TreeForm; label: string }[] = [
  { id: "umbrella", label: "宽伞" },
  { id: "layered", label: "层冠" },
  { id: "tall", label: "高冠" },
  { id: "conical", label: "塔形" },
  { id: "columnar", label: "柱形" },
  { id: "weeping", label: "垂枝" },
  { id: "ancient", label: "古树" },
];

interface TreePreviewProps {
  /** 话题库目录：显示全部候选话题，并标注哪些已就绪 */
  catalog: TopicCatalogEntry[];
}

export default function TreePreview({ catalog }: TreePreviewProps) {
  const [catalogEntries, setCatalogEntries] = useState(catalog);
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [showLeaves, setShowLeaves] = useState(true);
  const [form, setForm] = useState<TreeForm>("ancient");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(
    () => catalog.find((entry) => entry.hasRings)?.slug ?? null,
  );
  const [cutSignal, setCutSignal] = useState(0);
  const [resetSignal, setResetSignal] = useState(0);
  const [cutCanvas, setCutCanvas] = useState<HTMLCanvasElement | null>(null);
  const [cutTopic, setCutTopic] = useState<Topic | null>(null);
  const [cutting, setCutting] = useState(false);
  const [ringsOpen, setRingsOpen] = useState(false);
  const [handoffKey, setHandoffKey] = useState(0);
  const [query, setQuery] = useState(
    () =>
      catalog.find((entry) => entry.hasRings)?.topic ??
      catalog[0]?.topic ??
      "",
  );
  const [backendState, setBackendState] =
    useState<BackendConnectionState>("checking");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleCut = async () => {
    const normalizedQuery = query.trim();
    if (!normalizedQuery || cutting) return;

    setErrorMessage(null);
    setCutting(true);
    try {
      let topic: Topic | null = null;
      if (selectedSlug) {
        topic = await fetchBackendTopic(selectedSlug);
        setBackendState("online");
      } else {
        const known = catalogEntries.find(
          (entry) => entry.topic.trim() === normalizedQuery,
        );
        if (known?.hasRings) {
          topic = await fetchBackendTopic(known.slug);
          setSelectedSlug(known.slug);
        } else {
          topic = await fetchLiveTopic(normalizedQuery);
          setCatalogEntries((entries) =>
            entries.some((entry) => entry.slug === topic!.slug)
              ? entries
              : [
                  ...entries,
                  {
                    slug: topic!.slug,
                    topic: topic!.topic,
                    range: topic!.range,
                    hasRings: true,
                  },
                ],
          );
          setSelectedSlug(topic.slug);
        }
        setBackendState("online");
      }

      setCutTopic(topic);
      setCutCanvas(renderRingsCanvas(topic, 1536));
      setCutSignal((value) => value + 1);
    } catch (error) {
      setCutting(false);
      if (
        error instanceof BackendRequestError &&
        (error.code === "backend_unavailable" || error.code === "timeout")
      ) {
        setBackendState("offline");
      }
      setErrorMessage(
        error instanceof Error ? error.message : "话题加载失败，请稍后重试。",
      );
    }
  };

  const handleCutReady = () => {
    setRingsOpen(true);
    setHandoffKey((value) => value + 1);
  };

  const handleBack = () => {
    setRingsOpen(false);
    setCutting(false);
    setErrorMessage(null);
    setResetSignal((value) => value + 1);
  };

  const handleSelectTopic = (slug: string) => {
    const entry = catalogEntries.find((item) => item.slug === slug);
    setSelectedSlug(slug);
    if (entry) setQuery(entry.topic);
    setErrorMessage(null);
  };

  const handleQueryChange = (value: string) => {
    setQuery(value);
    const exact = catalogEntries.find(
      (entry) => entry.topic.trim() === value.trim(),
    );
    setSelectedSlug(exact?.slug ?? null);
    setErrorMessage(null);
  };

  useEffect(() => {
    let alive = true;
    fetchBackendCatalog()
      .then((backendCatalog) => {
        if (!alive) return;
        setCatalogEntries(backendCatalog);
        setBackendState("online");
        setSelectedSlug((current) => {
          if (current && backendCatalog.some((entry) => entry.slug === current)) {
            return current;
          }
          return backendCatalog.find((entry) => entry.hasRings)?.slug ?? current;
        });
      })
      .catch(() => {
        if (alive) setBackendState("offline");
      });
    return () => {
      alive = false;
    };
  }, []);

  // 支持 /tree?seed=123&form=layered 直接查看某个种子与树形
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const seedParam = params.get("seed");
    if (seedParam && Number.isFinite(Number(seedParam))) {
      setSeed(Number(seedParam));
    }
    const formParam = params.get("form");
    if (FORMS.some((f) => f.id === formParam)) {
      setForm(formParam as TreeForm);
    }
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("seed", String(seed));
    url.searchParams.set("form", form);
    window.history.replaceState(null, "", url);
  }, [seed, form]);

  return (
    <main className="relative h-[100svh] w-full overflow-hidden bg-[#060504] text-[#f2e8d5]">
      <TreeScene
        seed={seed}
        showLeaves={showLeaves}
        form={form}
        cutSignal={cutSignal}
        cutCanvas={cutCanvas}
        onCutReady={handleCutReady}
        resetSignal={resetSignal}
      />

      <div className="tree-vignette pointer-events-none absolute inset-0" />
      <div className="tree-grain pointer-events-none absolute inset-0" />

      <header className="pointer-events-none absolute left-8 top-7 select-none">
        <h1 className="font-serif text-[15px] tracking-[0.32em] text-[#f2e8d5]/90">
          观念年轮
        </h1>
        <p className="mt-2 text-[10px] tracking-[0.22em] text-[#f2e8d5]/40">
          银杏 · 树形预览
        </p>
      </header>

      <div className="absolute right-8 top-7 z-30 flex items-center gap-3">
        <div className="pointer-events-none flex items-center gap-2 text-[10px] tracking-[0.18em] text-[#f2e8d5]/45">
          <span
            className={`inline-block h-1.5 w-1.5 rounded-full ${
              backendState === "online"
                ? "bg-[#9fc58c]"
                : backendState === "offline"
                  ? "bg-[#d18b62]"
                  : "animate-pulse bg-[#e9b35f]"
            }`}
          />
          {backendState === "online"
            ? "后端已连接"
            : backendState === "offline"
              ? "后端未连接"
              : "连接后端"}
        </div>
        <ZhihuAuth />
      </div>

      <TopicPanel
        entries={catalogEntries}
        selectedSlug={selectedSlug}
        query={query}
        busy={cutting}
        onSelect={handleSelectTopic}
        onQueryChange={handleQueryChange}
        onConfirm={handleCut}
      />

      {errorMessage && (
        <div
          role="alert"
          className="absolute bottom-24 left-1/2 z-30 flex max-w-[min(560px,calc(100vw-4rem))] -translate-x-1/2 items-start gap-3 rounded-xl border border-[#d18b62]/45 bg-[#1a120c]/90 px-4 py-3 text-[11px] leading-relaxed tracking-[0.05em] text-[#f2d7c9] shadow-2xl backdrop-blur-sm"
        >
          <span className="min-w-0 flex-1">{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="shrink-0 text-[#f2e8d5]/50 transition-colors hover:text-[#f2e8d5]"
            aria-label="关闭错误提示"
          >
            关闭
          </button>
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-6 px-8 pb-8">
        <p className="select-none text-[11px] tracking-[0.18em] text-[#f2e8d5]/45">
          拖拽旋转 · 滚轮缩放
        </p>

        <div className="flex items-center gap-4">
          <span className="select-none text-[10px] tracking-[0.16em] text-[#f2e8d5]/30">
            种子 {seed}
          </span>
          <button
            type="button"
            onClick={() =>
              setForm((v) => {
                const next =
                  (FORMS.findIndex((f) => f.id === v) + 1) % FORMS.length;
                return FORMS[next].id;
              })
            }
            className="border border-[#f2e8d5]/20 px-4 py-2 text-[11px] tracking-[0.2em] text-[#f2e8d5]/70 transition-colors hover:border-[#e9b35f]/60 hover:text-[#f0d6a8] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
          >
            树形：{FORMS.find((f) => f.id === form)?.label}
          </button>
          <button
            type="button"
            onClick={() => setShowLeaves((v) => !v)}
            className="border border-[#f2e8d5]/20 px-4 py-2 text-[11px] tracking-[0.2em] text-[#f2e8d5]/70 transition-colors hover:border-[#e9b35f]/60 hover:text-[#f0d6a8] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
          >
            {showLeaves ? "隐藏叶子" : "显示叶子"}
          </button>
          <button
            type="button"
            onClick={() => setSeed(Math.floor(Math.random() * 1_000_000_000))}
            className="border border-[#f2e8d5]/20 px-4 py-2 text-[11px] tracking-[0.2em] text-[#f2e8d5]/70 transition-colors hover:border-[#e9b35f]/60 hover:text-[#f0d6a8] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
          >
            换一棵
          </button>
        </div>
      </div>

      {ringsOpen && cutTopic && (
        <>
          <div className="cut-rings-overlay fixed inset-0 z-30 overflow-y-auto">
            <RingsPreview topic={cutTopic} />
            <button
              type="button"
              onClick={handleBack}
              className="fixed bottom-6 right-6 z-40 border border-[#F2E8D5]/25 bg-[#0f130e]/75 px-4 py-2 text-[11px] tracking-[0.2em] text-[#F2E8D5]/80 backdrop-blur-sm transition-colors hover:border-[#e9b35f]/60 hover:text-[#f0d6a8] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#e9b35f]/70"
            >
              返回树
            </button>
          </div>
          <div
            key={handoffKey}
            aria-hidden="true"
            className="handoff-flash pointer-events-none fixed inset-0 z-40"
          />
        </>
      )}
    </main>
  );
}
