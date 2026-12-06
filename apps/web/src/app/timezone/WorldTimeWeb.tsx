"use client";

import { calendarZh } from "@tracel/calendar/messages.zh";
import { I18nProvider } from "@tracel/timeline";
import { useDesktopTheme } from "@tracel/timeline/desktop/DesktopExplorer";
import { desktopZh } from "@tracel/timeline/desktop/messages.zh";
import { worldTimeZh } from "../../../../desktop/src/worldtime/messages.zh";
import WorldTimeView from "../../../../desktop/src/worldtime/WorldTimeView";
import "./timezone.css";

const messages = { ...desktopZh, ...calendarZh, ...worldTimeZh };

export default function WorldTimeWeb() {
  useDesktopTheme("#d4d4d8", 100, "zh-CN");
  return (
    <I18nProvider locale="zh-CN" messages={messages}>
      <div className="web-timezone">
        <div className="web-timezone-banner">
          <a href="/">← Tracel</a>
          <span>世界时间 · 与桌面版同一界面，城市列表只保存在这个浏览器里</span>
        </div>
        <div className="desktop-ui">
          <div className="local-worldtime-page">
            <WorldTimeView />
          </div>
        </div>
      </div>
    </I18nProvider>
  );
}
