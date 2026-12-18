import { useState, type FormEvent } from "react";
import { Banner, Button, TextField } from "@retail/ui-kit";
import { api, RequestError } from "../api/client";
import { detectPlatform } from "./prefs";

/** Первый запуск: владелец регистрирует компьютер своим e-mail и паролем (ТЗ 4.3). */
export function RegisterDevice({ onRegistered }: { onRegistered: (token: string, storeName: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [deviceName, setDeviceName] = useState("Касса 1");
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
      setError(err instanceof RequestError ? err.message : "Не удалось зарегистрировать компьютер");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="uk-center-screen">
      <main className="uk-scr-narrow">
        <div className="uk-brand-mark" aria-hidden="true">
          У
        </div>
        <h1 className="uk-screen-title">Регистрация компьютера</h1>
        <p className="uk-screen-lead">Один раз на этом компьютере. Войдите как владелец магазина.</p>
        <form className="uk-card uk-form-card" onSubmit={submit}>
          <TextField
            label="E-mail владельца"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            label="Пароль"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <TextField
            label="Название компьютера"
            hint="Видно в списке компьютеров магазина, например «Касса 1» или «Ноутбук управляющего»"
            required
            maxLength={60}
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
          />
          {error && <Banner kind="error">{error}</Banner>}
          <Button type="submit" variant="primary" block large disabled={busy}>
            {busy ? "Регистрация…" : "Зарегистрировать компьютер"}
          </Button>
        </form>
      </main>
    </div>
  );
}
