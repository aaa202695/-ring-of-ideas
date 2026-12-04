import { getTopicCatalog } from "@/lib/data";
import TreePreview from "@/components/tree/TreePreview";

export default function HomePage() {
  return <TreePreview catalog={getTopicCatalog()} />;
}
