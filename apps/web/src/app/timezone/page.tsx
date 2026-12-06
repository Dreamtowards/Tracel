import type { Metadata } from "next";
import WorldTimeDemo from "./WorldTimeDemo";

export const metadata: Metadata = {
  title: "世界时间",
  description: "把多个城市的当地时间对齐在同一条时间轴上，并在昼夜地图上标出位置。与 Tracel 桌面版同一界面，城市列表只保存在这个浏览器里。",
};

export default function WorldTimePage() {
  return <WorldTimeDemo />;
}
