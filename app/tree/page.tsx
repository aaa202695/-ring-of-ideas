import type { Metadata } from "next";
import { getTopicCatalog } from "@/lib/data";
import TreePreview from "@/components/tree/TreePreview";

export const metadata: Metadata = {
  title: "树形预览 · 观念年轮",
};

export default function TreePage() {
  return <TreePreview catalog={getTopicCatalog()} />;
}
