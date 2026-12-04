"use client";

import { useEffect, useState } from "react";
import RingsPreview from "@/components/rings/RingsPreview";
import { fetchBackendTopic } from "@/lib/backend-client";
import type { Topic } from "@/lib/types";

interface RingsViewProps {
  slug: string;
}

export default function RingsView({ slug }: RingsViewProps) {
  const [topic, setTopic] = useState<Topic | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchBackendTopic(slug)
      .then((payload) => {
        if (alive) setTopic(payload);
      })
      .catch((reason: unknown) => {
        if (alive) {
          setError(
            reason instanceof Error ? reason.message : "话题数据加载失败。",
          );
        }
      });
    return () => {
      alive = false;
    };
  }, [slug]);

  if (error) {
    return (
      <main className="rings-page grid min-h-[100svh] place-items-center px-8 text-[#F2E8D5]/60">
        <p className="max-w-xl text-center text-sm leading-relaxed tracking-[0.12em]">
          {error}
        </p>
      </main>
    );
  }

  if (!topic) {
    return (
      <main className="rings-page grid min-h-[100svh] place-items-center text-[#F2E8D5]/60">
        <p className="animate-pulse text-sm tracking-[0.2em]">正在读取后端话题数据</p>
      </main>
    );
  }

  return <RingsPreview topic={topic} />;
}
