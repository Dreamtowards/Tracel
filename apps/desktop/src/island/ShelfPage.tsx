import { useEffect, useMemo, useState } from "react";
import SolidIcon from "./SolidIcon";
import {
  formatFileSize,
  previewClipText,
  type ShelfController,
  type ShelfItem,
} from "./useShelf";

export type ShelfSubTab = "files" | "clipboard";

function kindTag(item: ShelfItem): string {
  if (item.kind === "folder") return "";
  if (item.ext) return item.ext.slice(0, 4).toUpperCase();
  return "FILE";
}

export default function ShelfPage({
  shelf,
  subTab,
  onSubTabChange,
  dragOver = false,
}: {
  shelf: ShelfController;
  subTab: ShelfSubTab;
  onSubTabChange: (tab: ShelfSubTab) => void;
  dragOver?: boolean;
}) {
  const [confirmClearFiles, setConfirmClearFiles] = useState(false);
  const [confirmClearClips, setConfirmClearClips] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmClearFiles) return;
    const timer = setTimeout(() => setConfirmClearFiles(false), 3000);
    return () => clearTimeout(timer);
  }, [confirmClearFiles]);

  useEffect(() => {
    if (!confirmClearClips) return;
    const timer = setTimeout(() => setConfirmClearClips(false), 3000);
    return () => clearTimeout(timer);
  }, [confirmClearClips]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = setTimeout(() => setCopiedId(null), 1400);
    return () => clearTimeout(timer);
  }, [copiedId]);

  useEffect(() => {
    if (!copiedPath) return;
    const timer = setTimeout(() => setCopiedPath(null), 1400);
    return () => clearTimeout(timer);
  }, [copiedPath]);

  const sortedClips = useMemo(() => {
    const pinned = shelf.clipboard.items.filter((c) => c.pinned);
    const recent = shelf.clipboard.items.filter((c) => !c.pinned);
    return [...pinned, ...recent];
  }, [shelf.clipboard.items]);

  const recentClipCount = useMemo(
    () => shelf.clipboard.items.filter((c) => !c.pinned).length,
    [shelf.clipboard.items],
  );

  return (
    <div className="island-shelf" key="shelf">
      <div className="island-shelf-bar">
        <div
          className="island-segmented"
          role="tablist"
          aria-label="置物架功能切换"
        >
          <button
            role="tab"
            aria-selected={subTab === "files"}
            className={subTab === "files" ? "active" : undefined}
            onClick={() => {
              onSubTabChange("files");
              setConfirmClearClips(false);
            }}
          >
            <span>置物架</span>
            {shelf.items.length > 0 && (
              <em aria-label={`${shelf.items.length} 个项目`}>
                {shelf.items.length}
              </em>
            )}
          </button>
          <button
            role="tab"
            aria-selected={subTab === "clipboard"}
            className={subTab === "clipboard" ? "active" : undefined}
            onClick={() => {
              onSubTabChange("clipboard");
              setConfirmClearFiles(false);
            }}
          >
            <span>剪贴板</span>
            {shelf.clipboard.items.length > 0 && (
              <em aria-label={`${shelf.clipboard.items.length} 条记录`}>
                {shelf.clipboard.items.length}
              </em>
            )}
          </button>
        </div>

        <div className="island-shelf-actions">
          {subTab === "files" ? (
            <>
              <button
                className="island-shelf-action"
                title="从电脑添加文件到置物架"
                onClick={() => void shelf.pickFiles()}
              >
                <SolidIcon name="plus" size={12} filled={false} />
                <span>添加</span>
              </button>
              {shelf.items.length > 0 && (
                <button
                  className={
                    confirmClearFiles
                      ? "island-shelf-action danger"
                      : "island-shelf-action"
                  }
                  title={
                    confirmClearFiles
                      ? "再点一次清空置物架（原文件不动）"
                      : "清空置物架"
                  }
                  onClick={() => {
                    if (confirmClearFiles) {
                      setConfirmClearFiles(false);
                      void shelf.clearFiles();
                    } else {
                      setConfirmClearFiles(true);
                    }
                  }}
                >
                  <span>{confirmClearFiles ? "确认清空" : "清空"}</span>
                </button>
              )}
            </>
          ) : (
            <>
              <button
                className={
                  shelf.clipboard.enabled
                    ? "island-shelf-action recording"
                    : "island-shelf-action"
                }
                aria-pressed={shelf.clipboard.enabled}
                title={
                  shelf.clipboard.enabled
                    ? "点击暂停剪贴板记录"
                    : "点击开启剪贴板记录"
                }
                onClick={() =>
                  void shelf.setClipboardEnabled(!shelf.clipboard.enabled)
                }
              >
                <i className="island-record-dot" aria-hidden="true" />
                <span>{shelf.clipboard.enabled ? "记录中" : "已暂停"}</span>
              </button>
              {recentClipCount > 0 && (
                <button
                  className={
                    confirmClearClips
                      ? "island-shelf-action danger"
                      : "island-shelf-action"
                  }
                  title={
                    confirmClearClips
                      ? "再点一次清空未固定记录（固定条目保留）"
                      : "清空未固定记录"
                  }
                  onClick={() => {
                    if (confirmClearClips) {
                      setConfirmClearClips(false);
                      void shelf.clearRecentClips();
                    } else {
                      setConfirmClearClips(true);
                    }
                  }}
                >
                  <span>{confirmClearClips ? "确认清空" : "清空"}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="island-shelf-stage">
        {subTab === "files" ? (
          shelf.items.length === 0 ? (
            <div
              className="island-shelf-dropzone"
              onClick={() => void shelf.pickFiles()}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  void shelf.pickFiles();
                }
              }}
            >
              <span className="island-shelf-glyph" aria-hidden="true">
                <SolidIcon name="tray" size={24} filled={false} />
              </span>
              <strong>把文件拖到这里暂存</strong>
              <span>仅记录文件位置，不复制原文件 · 重启永久保留</span>
            </div>
          ) : (
            <div className="island-shelf-grid">
              {shelf.items.map((item) => {
                const tag = kindTag(item);
                const pathCopied = copiedPath === item.path;
                return (
                  <div
                    key={item.path}
                    className={`island-shelf-tile${item.exists ? "" : " is-missing"}`}
                  >
                    <button
                      className="island-shelf-tile-main"
                      title={`${item.name}\n${item.path}`}
                      onClick={() => void shelf.openFile(item.path)}
                    >
                      <span
                        className="island-file-badge"
                        data-kind={item.kind}
                        aria-hidden="true"
                      >
                        {item.kind === "folder" ? (
                          <SolidIcon name="folder" size={20} filled />
                        ) : (
                          <span>{tag}</span>
                        )}
                      </span>
                      <strong>{item.name}</strong>
                      <small>
                        {formatFileSize(item.sizeBytes, item.kind, item.exists)}
                      </small>
                    </button>
                    <button
                      className="island-tile-remove"
                      aria-label={`从置物架移除 ${item.name}`}
                      title="从置物架移除（保留原文件）"
                      onClick={() => void shelf.removeFile(item.path)}
                    >
                      <SolidIcon name="close" size={10} filled={false} />
                    </button>
                    <div className="island-tile-quick">
                      <button
                        aria-label={`在文件夹中显示 ${item.name}`}
                        title="在文件夹中显示"
                        onClick={() => void shelf.revealFile(item.path)}
                      >
                        <SolidIcon name="folder" size={11} filled={false} />
                      </button>
                      <button
                        aria-label={`复制 ${item.name} 完整路径`}
                        title="复制路径"
                        onClick={async () => {
                          if (await shelf.copyText(item.path)) {
                            setCopiedPath(item.path);
                          }
                        }}
                      >
                        <SolidIcon
                          name={pathCopied ? "check" : "copy"}
                          size={11}
                          filled={false}
                        />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : !shelf.clipboard.enabled && sortedClips.length === 0 ? (
          <div className="island-shelf-dropzone">
            <span className="island-shelf-glyph" aria-hidden="true">
              <SolidIcon name="clipboard" size={23} filled={false} />
            </span>
            <strong>剪贴板记录已暂停</strong>
            <span>开启后，最近复制的文字会本地持久化保存</span>
            <button
              className="island-shelf-enable"
              onClick={() => void shelf.setClipboardEnabled(true)}
            >
              开启记录
            </button>
          </div>
        ) : sortedClips.length === 0 ? (
          <div className="island-shelf-dropzone">
            <span className="island-shelf-glyph" aria-hidden="true">
              <SolidIcon name="clipboard" size={23} filled={false} />
            </span>
            <strong>复制的文字会自动出现在这里</strong>
            <span>本地持久化保存 · 重启软件不丢失</span>
          </div>
        ) : (
          <div className="island-clip-list" role="list">
            {sortedClips.map((clip) => {
              const preview = previewClipText(clip.text);
              const isCopied = copiedId === clip.id;
              return (
                <div
                  key={clip.id}
                  role="listitem"
                  className={`island-clip-row${clip.pinned ? " is-pinned" : ""}`}
                >
                  <button
                    className="island-clip-main"
                    title={`${clip.text.slice(0, 400)}${clip.text.length > 400 ? "…" : ""}\n点击复制`}
                    onClick={async () => {
                      if (await shelf.copyText(clip.text)) {
                        setCopiedId(clip.id);
                      }
                    }}
                  >
                    <span
                      className="island-clip-marker"
                      aria-hidden="true"
                    >
                      {clip.pinned ? (
                        <SolidIcon name="pin" size={11} filled />
                      ) : (
                        <i />
                      )}
                    </span>
                    <span className="island-clip-text">{preview}</span>
                    {isCopied ? (
                      <span className="island-clip-copied">已复制</span>
                    ) : (
                      <time>{clip.at}</time>
                    )}
                  </button>
                  <div className="island-clip-tools">
                    <button
                      className={clip.pinned ? "pinned" : undefined}
                      aria-label={clip.pinned ? "取消固定" : "固定条目"}
                      aria-pressed={clip.pinned}
                      title={
                        clip.pinned ? "取消固定" : "固定（清空时保留）"
                      }
                      onClick={() => void shelf.togglePinClip(clip.id)}
                    >
                      <SolidIcon
                        name="pin"
                        size={12}
                        filled={clip.pinned}
                      />
                    </button>
                    <button
                      aria-label="删除此条记录"
                      title="删除"
                      onClick={() => void shelf.removeClip(clip.id)}
                    >
                      <SolidIcon name="close" size={10.5} filled={false} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {dragOver && subTab === "files" && (
          <div className="island-shelf-drag-overlay" aria-live="polite">
            <SolidIcon name="tray" size={26} filled={false} />
            <strong>松开放入置物架</strong>
            <span>仅保存文件引用，不移动原文件</span>
          </div>
        )}
      </div>

      {shelf.notice && (
        <div className="island-shelf-notice" role="status">
          {shelf.notice}
        </div>
      )}
    </div>
  );
}
