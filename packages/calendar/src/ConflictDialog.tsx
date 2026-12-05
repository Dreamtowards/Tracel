import { useI18n } from "@tracel/timeline";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { CalendarEvent, ConflictResolution } from "./model";
import { useCalendarPrivacy } from "./CalendarPrivacy";

function formatSummaryTime(ev: CalendarEvent): string {
  if (ev.isAllDay) return `${ev.startDate ?? ""} → ${ev.endDate ?? ""}`;
  return `${new Date(ev.startMs).toLocaleString()} – ${new Date(ev.endMs).toLocaleTimeString()}`;
}

export function ConflictDialog({
  open,
  conflicts,
  onResolve,
  onClose,
}: {
  open: boolean;
  conflicts: readonly CalendarEvent[];
  onResolve: (eventId: string, resolution: ConflictResolution) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { text } = useCalendarPrivacy();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      className="cal-dialog cal-conflict-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="cal-dialog-header">
        <h2>{t("Sync conflicts")}</h2>
        <Button variant="ghost" className="cal-icon-btn" aria-label={t("Close")} onClick={onClose}>
          <X size={15} />
        </Button>
      </div>

      <div className="cal-dialog-body">
        {conflicts.length === 0 ? (
          <p className="cal-dialog-copy">{t("No conflicts remaining.")}</p>
        ) : (
          <div className="cal-conflict-list">
            {conflicts.map((ev) => (
              <div key={ev.id} className="cal-conflict-item">
                <div className="cal-conflict-cols">
                  <div>
                    <small>{t("Local version")}</small>
                    <strong>{text(ev.title)}</strong>
                    <span>{formatSummaryTime(ev)}</span>
                    {ev.location && <span>{text(ev.location)}</span>}
                  </div>
                  {ev.remoteSnapshot && (
                    <div>
                      <small>{t("Remote version")}</small>
                      <strong>{text(ev.remoteSnapshot.title)}</strong>
                      <span>{formatSummaryTime(ev.remoteSnapshot)}</span>
                      {ev.remoteSnapshot.location && <span>{text(ev.remoteSnapshot.location)}</span>}
                    </div>
                  )}
                </div>
                <div className="cal-conflict-actions">
                  <Button
                    variant="secondary"
                    onClick={() => void onResolve(ev.id, "keepRemote")}
                  >
                    {t("Keep remote")}
                  </Button>
                  <Button
                    variant="secondary"
                    className="cal-primary-btn"
                    onClick={() => void onResolve(ev.id, "keepLocal")}
                  >
                    {t("Keep local")}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="cal-dialog-footer">
        <Button variant="ghost" onClick={onClose}>
          {t("Close")}
        </Button>
      </div>
    </dialog>
  );
}
