import { useState, type FormEvent } from "react";
import { Banner, Button, SettingLine, TextField } from "@retail/ui-kit";
import { api, RequestError } from "../../api/client";
import { tr } from "../../i18n";
import { note } from "./saveNote";

const EMPTY = { current: "", next: "", again: "" };

/** Пароль владельца: нужен, чтобы подключить устройство. Меняет сам владелец, зная прежний (ADR-0109). */
export function OwnerPassword({ session }: { session: string }) {
  const [v, setV] = useState(EMPTY);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = (key: keyof typeof EMPTY, label: string, complete: string) => (
    <TextField
      label={label}
      type="password"
      autoComplete={complete}
      required
      value={v[key]}
      onChange={(e) => {
        setError(null);
        setV({ ...v, [key]: e.target.value });
      }}
    />
  );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (v.next !== v.again) {
      setError(tr("settings.password_differs"));
      return;
    }
    setBusy(true);
    try {
      await api.changePassword(session, v.current, v.next);
      setV(EMPTY);
      setOpen(false);
      note(tr("settings.password_changed"));
    } catch (err) {
      setError(err instanceof RequestError ? err.message : tr("common.save_failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingLine
      name={tr("settings.owner_password")}
      summary={tr("settings.owner_password_text")}
      open={open}
      onToggle={() => {
        setOpen(!open);
        setV(EMPTY);
        setError(null);
      }}
    >
      <form className="uk-form-card" onSubmit={submit}>
        {field("current", tr("settings.password_current"), "current-password")}
        {field("next", tr("settings.password_new"), "new-password")}
        {field("again", tr("settings.password_again"), "new-password")}
        {error && <Banner kind="error">{error}</Banner>}
        <div>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? tr("app.saving") : tr("settings.password_change")}
          </Button>
        </div>
      </form>
    </SettingLine>
  );
}
