import { useState, type FormEvent } from "react";
import {
  Banner,
  Button,
  TextField,
  EntryScreen,
} from "@retail/ui-kit";
import { api, RequestError } from "../api/client";
import { detectPlatform } from "./prefs";
import { tr } from "../i18n";

/** Первый запуск: владелец регистрирует компьютер своим e-mail и паролем (ТЗ 4.3). */
export function RegisterDevice({ onRegistered }: { onRegistered: (token: string, storeName: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [deviceName, setDeviceName] = useState(tr("app.register_name_example"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.registerDevice({
        email: email.trim(),
        password,
        device_name: deviceName.trim(),
        platform: detectPlatform(navigator.userAgent),
        app_version: __APP_VERSION__,
      });
      onRegistered(r.device_token, r.store_name);
    } catch (err) {
      setError(err instanceof RequestError ? err.message : tr("app.device_register_failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <EntryScreen title={tr("app.device_registration")} lead={tr("app.device_registration_hint")}>
        <form className="uk-card uk-form-card" onSubmit={submit}>
          <TextField
            label={tr("app.owner_email")}
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            label={tr("app.password")}
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <TextField
            label={tr("app.computer_name")}
            hint={tr("app.computer_name_hint")}
            required
            maxLength={60}
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
          />
          {error && <Banner kind="error">{error}</Banner>}
          <Button type="submit" variant="primary" block disabled={busy}>
            {busy ? tr("app.registering") : tr("app.register_computer")}
          </Button>
        </form>
    </EntryScreen>
  );
}
