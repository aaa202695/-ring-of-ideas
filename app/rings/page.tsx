import type { Metadata } from "next";
import RingsView from "./RingsView";

export const metadata: Metadata = {
  title: "年轮预览 · 观念年轮",
};

export default function RingsPage() {
  return <RingsView slug="remote-work" />;
}
