import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // 默认 .next；验证构建时可设 NEXT_DIST_DIR 指向独立目录，
  // 避免与正在运行的 dev server 共用 .next 产生冲突。
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
