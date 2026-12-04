import type { Metadata } from "next";
import TreeStress from "@/components/tree/TreeStress";

export const metadata: Metadata = {
  title: "多树压力测试 · 观念年轮",
};

export default function TreeStressPage() {
  return <TreeStress />;
}
