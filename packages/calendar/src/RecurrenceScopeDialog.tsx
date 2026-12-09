import { useI18n } from "@tracel/timeline";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import { useEffect, useRef } from "react";
import type { EditScope } from "./model";

export function RecurrenceScopeDialog({
  open,
  mode,
  onChoose,
  onClose,
}: {
  open: boolean;
  mode: "edit" | "delete";
  onChoose: (scope: EditScope) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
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
      className="cal-dialog cal-scope-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="cal-dialog-header">
        <h2>{t(mode === "delete" ? "Delete recurring event" : "Edit recurring event")}</h2>
      </div>
      <div className="cal-scope-options">
        <button type="button" className="cal-scope-option" onClick={() => onChoose("this")}>
          {t("This event")}
        </button>
        <button type="button" className="cal-scope-option is-following" onClick={() => onChoose("following")}>
          {t("This and following events")}
        </button>
        <button type="button" className="cal-scope-option is-all" onClick={() => onChoose("all")}>
          {t("All events")}
        </button>
      </div>
      <div className="cal-dialog-footer">
        <Button variant="ghost" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </div>
    </dialog>
  );
}
