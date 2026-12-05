import { useI18n } from "@tracel/timeline";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import { Check, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { BootstrapPayload } from "./model";
import { PrivateInput, useCalendarPrivacy } from "./CalendarPrivacy";

export function GoogleConnectDialog({
  open,
  supportsOAuth,
  bootstrap,
  onSaveConfig,
  onClearConfig,
  onConnect,
  onCancelConnect,
  onClose,
}: {
  open: boolean;
  supportsOAuth: boolean;
  bootstrap: BootstrapPayload;
  onSaveConfig: (clientId: string, clientSecret: string) => Promise<void>;
  onClearConfig: () => Promise<void>;
  onConnect: () => Promise<void>;
  onCancelConnect: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { text } = useCalendarPrivacy();
  const ref = useRef<HTMLDialogElement>(null);
  const [editingConfig, setEditingConfig] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [waitingBrowser, setWaitingBrowser] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setError("");
      setEditingConfig(!bootstrap.oauthConfigured);
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  }, [open, bootstrap.oauthConfigured]);

  if (!open) return null;

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSaveConfig(clientId, clientSecret);
      setEditingConfig(false);
      setClientSecret("");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleClearConfig = async () => {
    setError("");
    setBusy(true);
    try {
      await onClearConfig();
      setClientId("");
      setClientSecret("");
      setEditingConfig(false);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const sourceLabel =
    bootstrap.oauthSource === "builtin"
      ? t("Built-in OAuth")
      : bootstrap.oauthSource === "env"
        ? t("Environment OAuth")
        : bootstrap.oauthSource === "custom"
          ? t("Custom OAuth")
          : t("OAuth configured");

  const handleConnect = async () => {
    setError("");
    setWaitingBrowser(true);
    try {
      await onConnect();
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setWaitingBrowser(false);
    }
  };

  return (
    <dialog
      ref={ref}
      className="cal-dialog cal-connect-dialog"
      onCancel={(e) => {
        e.preventDefault();
        if (waitingBrowser) void onCancelConnect();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !waitingBrowser) onClose();
      }}
    >
      <div className="cal-dialog-header">
        <h2>{t("Connect Google Calendar")}</h2>
        <Button
          variant="ghost"
          className="cal-icon-btn"
          aria-label={t("Close")}
          onClick={() => {
            if (waitingBrowser) void onCancelConnect();
            onClose();
          }}
        >
          <X size={15} />
        </Button>
      </div>

      {!supportsOAuth ? (
        <div className="cal-dialog-body">
          <p className="cal-dialog-copy">
            {t("Google Calendar OAuth requires the Windows desktop client")}
          </p>
          <div className="cal-dialog-footer">
            <Button variant="secondary" onClick={onClose}>
              {t("Close")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="cal-dialog-body">
          <p className="cal-dialog-copy">
            {t(
              "Create a Desktop OAuth 2.0 Client ID in Google Cloud Console (Calendar API enabled), then sign in locally without any relay server.",
            )}
          </p>

          {bootstrap.oauthConfigured && !editingConfig ? (
            <div className="cal-oauth-configured">
              <div className="cal-oauth-badge">
                <Check size={13} />
                <span>{sourceLabel}</span>
                {bootstrap.oauthClientIdHint && (
                  <code>{text(bootstrap.oauthClientIdHint)}</code>
                )}
              </div>
              <div className="cal-oauth-actions">
                {bootstrap.oauthHasCustomConfig && (
                  <Button
                    variant="ghost"
                    className="cal-mini-btn"
                    disabled={busy}
                    onClick={() => void handleClearConfig()}
                  >
                    {t("Clear custom config")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  className="cal-mini-btn"
                  disabled={busy}
                  onClick={() => setEditingConfig(true)}
                >
                  {t("Change OAuth client")}
                </Button>
              </div>
            </div>
          ) : (
            <form className="cal-oauth-form" onSubmit={(e) => void handleSaveConfig(e)}>
              {bootstrap.oauthConfigured && (
                <div className="cal-oauth-current-hint">
                  <span>{`${t("Active OAuth client")}: ${sourceLabel}`}</span>
                  {bootstrap.oauthClientIdHint && <code>{text(bootstrap.oauthClientIdHint)}</code>}
                </div>
              )}
              <div className="cal-form-row">
                <label htmlFor="cal-oauth-id">{t("Client ID")}</label>
                <PrivateInput
                  id="cal-oauth-id"
                  type="text"
                  required
                  placeholder="1234567890-xxx.apps.googleusercontent.com"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                />
              </div>
              <div className="cal-form-row">
                <label htmlFor="cal-oauth-secret">{t("Client Secret")}</label>
                <input
                  id="cal-oauth-secret"
                  type="password"
                  required
                  placeholder="GOCSPX-..."
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                />
              </div>
              <div className="cal-oauth-form-actions">
                {bootstrap.oauthHasCustomConfig && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void handleClearConfig()}
                  >
                    {t("Clear custom config")}
                  </Button>
                )}
                {bootstrap.oauthConfigured && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setEditingConfig(false)}
                  >
                    {t("Cancel")}
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={busy || !clientId.trim() || !clientSecret.trim()}
                >
                  {t("Save configuration")}
                </Button>
              </div>
            </form>
          )}

          {waitingBrowser && (
            <div className="cal-oauth-waiting">
              <Loader2 size={14} className="cal-spin" />
              <span>{t("Waiting for Google authorization in browser…")}</span>
            </div>
          )}

          {error && (
            <p className="cal-dialog-error" role="alert">
              {text(error)}
            </p>
          )}

          <div className="cal-dialog-footer">
            {waitingBrowser ? (
              <Button variant="secondary" onClick={() => void onCancelConnect()}>
                {t("Cancel authorization")}
              </Button>
            ) : (
              <>
                <Button variant="ghost" onClick={onClose}>
                  {t("Cancel")}
                </Button>
                <Button
                  variant="secondary"
                  className="cal-primary-btn"
                  disabled={!bootstrap.oauthConfigured || editingConfig}
                  onClick={() => void handleConnect()}
                >
                  {t("Sign in with Google")}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
