import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "观念年轮 · Rings of Discourse",
  description:
    "输入一个中文话题，看见知乎十年讨论长成的年轮——新词在哪一年冒出来，旧词在哪一年消失，共识在哪一年断裂。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="bg-paper font-sans text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
