import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useI18n } from "@tracel/timeline";
import { nativeClient } from "./native";

export default function Titlebar({ action, onAction }: { action: "open" | "return"; onAction: () => void }) {
  const { locale, t } = useI18n();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!nativeClient) return;
    let active = true;
    const win = getCurrentWindow();
    const sync = () => {
      void win.isMaximized().then((value) => {
        if (active) setMaximized(value);
      }).catch(() => {});
    };
    sync();
    const unlisten = win.onResized(sync);
    return () => {
      active = false;
      void unlisten.then((stop) => stop());
    };
  }, []);

  const zh = locale.startsWith("zh");
  const win = nativeClient ? getCurrentWindow() : null;
  const actionLabel = t(action === "return" ? "Back to main window" : "Open in new window");

  return (
    <div className="desktop-window-controls" role="group" aria-label={zh ? "窗口控制" : "Window controls"}>
      <button
        type="button"
        className="desktop-window-button"
        aria-label={actionLabel}
        title={actionLabel}
        onClick={onAction}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path
            d={action === "return" ? "M7.75 2.25 2.25 7.75M2.25 4.25v3.5h3.5" : "M2.25 7.75 7.75 2.25M4.25 2.25h3.5v3.5"}
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {win && <>
      <button
        type="button"
        className="desktop-window-button"
        aria-label={zh ? "最小化" : "Minimize"}
        title={zh ? "最小化" : "Minimize"}
        onClick={() => void win.minimize()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1.5 5.25h7" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        className="desktop-window-button"
        aria-label={zh ? (maximized ? "还原" : "最大化") : (maximized ? "Restore" : "Maximize")}
        title={zh ? (maximized ? "还原" : "最大化") : (maximized ? "Restore" : "Maximize")}
        onClick={() => void win.toggleMaximize()}
      >
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path
              d="M3.25 3.25V2.1a.6.6 0 0 1 .6-.6h4.05a.6.6 0 0 1 .6.6v4.05a.6.6 0 0 1-.6.6H6.75"
              fill="none"
              stroke="currentColor"
              strokeWidth="1"
            />
            <rect
              x="1.5"
              y="3.25"
              width="5.25"
              height="5.25"
              rx="0.6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1"
            />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <rect
              x="1.5"
              y="1.5"
              width="7"
              height="7"
              rx="0.8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1"
            />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="desktop-window-button desktop-window-close"
        aria-label={zh ? "关闭" : "Close"}
        title={zh ? "关闭" : "Close"}
        onClick={() => void win.close()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path
            d="M2 2l6 6M8 2L2 8"
            stroke="currentColor"
            strokeWidth="1.05"
            strokeLinecap="round"
          />
        </svg>
      </button>
      </>}
    </div>
  );
}
