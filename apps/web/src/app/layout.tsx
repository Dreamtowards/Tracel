import type { Metadata } from "next";
import "@fontsource/ibm-plex-sans-condensed/latin-400.css";
import "@fontsource/ibm-plex-sans-condensed/latin-500.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "./globals.css";

const title = "Tracel — Windows 活动时间轴与桌面工具";
const description = "在同一条时间轴上回看应用活动和系统性能。Tracel 还提供灵动岛、世界时间、AI 额度和日历。";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, locale: "zh_CN", type: "website" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
