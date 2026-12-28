import { useState, type FormEvent } from "react";
import {
  Banner,
  Button,
  TextField,
  EntryScreen,
} from "@retail/ui-kit";
import { api, RequestError } from "../api/client";
import type { OwnerStore } from "../api/generated/OwnerStore";
import { CreateStore, RestorePassword, StoresScreen } from "./CreateStore";
import { useSignupInfo, type OnConnected } from "./ownerEntry";
import { detectPlatform } from "./prefs";
import { tr } from "../i18n";

/**
 * Первый запуск: владелец регистрирует компьютер своим e-mail и паролем (ТЗ 4.3), а у кого магазина ещё нет — создаёт
 * его здесь же (ADR-0110).
 */
export function RegisterDevice({ onRegistered }: { onRegistered: OnConnected }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [deviceName, setDeviceName] = useState(tr("app.register_name_example"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"enter" | "create" | "another" | "restore">("enter");
  /** Магазинов несколько: какой подключить. */
  const [stores, setStores] = useState<OwnerStore[] | null>(null);
  const [restored, setRestored] = useState(false);
  const server = useSignupInfo();

  const connect = async (store?: OwnerStore, owner = { email: email.trim(), password }) => {
    setBusy(true);
    setError(null);
    setRestored(false);
    try {
      const all = store ? [store] : await api.ownerStores(owner);
      if (all.length > 1) return setStores(all);
      const r = await api.registerDevice({
        ...owner,
        store_id: all[0]?.store_id,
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

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void connect();
  };

  const enter = () => setMode("enter");
  if (mode === "create" || mode === "another")
    return (
      <CreateStore
        mail={server.mail}
        device={{ device_name: mode === "another" ? deviceName.trim() : tr("app.register_name_example"), platform: detectPlatform(navigator.userAgent), personal: false }}
        owner={mode === "another" ? { email: email.trim(), password } : undefined}
        onConnected={onRegistered}
        onPick={(owner, store) => {
          setEmail(owner.email);
          setPassword(owner.password);
          enter();
          void connect(store, owner);
        }}
        onBack={enter}
      />
    );
  if (mode === "restore")
    return (
      <RestorePassword
        onBack={enter}
        onDone={(to) => {
          setEmail(to);
          setPassword("");
          setError(null);
          setRestored(true);
          enter();
        }}
      />
    );
  if (stores)
    return (
      <StoresScreen
        lead={tr("app.which_store_lead")}
        stores={stores}
        busy={busy}
        error={error}
        add={server.open ? { text: tr("app.add_store"), go: () => setMode("another") } : undefined}
        onPick={(store) => void connect(store)}
        onBack={() => {
          setStores(null);
          setError(null);
        }}
      />
    );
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
          {restored && <Banner kind="info">{tr("app.password_restored")}</Banner>}
          {error && <Banner kind="error">{error}</Banner>}
          <Button type="submit" variant="primary" block disabled={busy}>
            {busy ? tr("app.registering") : tr("app.register_computer")}
          </Button>
          {server.mail && (
            <Button variant="text" onClick={() => setMode("restore")}>
              {tr("app.forgot_password")}
            </Button>
          )}
        </form>
        {server.open && (
          <>
            <p className="uk-screen-lead">{tr("app.no_store_yet")}</p>
            <Button block onClick={() => setMode("create")}>
              {tr("app.create_store")}
            </Button>
          </>
        )}
    </EntryScreen>
  );
}
