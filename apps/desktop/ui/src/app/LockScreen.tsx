import { useCallback, useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  ErrorBanner,
  PIN_FREE,
  PIN_LENGTH,
  PinEntry,
  Select,
  Skeleton,
  useScanner,
  EntryScreen,
  usePinFree,
} from "@retail/ui-kit";
import { api, RequestError, type LockScreenUser, type LoginResponse } from "../api/client";
import { tr } from "../i18n";

/**
 * Экран блокировки (макет LockScreen, ТЗ 8.8): бейдж сканируется и входит сразу, без выбора сотрудника;
 * либо сотрудник выбирает себя в выпадающем списке (имя и роль) и вводит PIN.
 * `reason` — почему экран показан (автоблокировка, смена пользователя).
 */
export function LockScreen({
  deviceToken,
  storeName,
  logo,
  reason,
  previous = null,
  onLogin,
  onDeviceRevoked,
  onCancel,
}: {
  deviceToken: string;
  storeName: string;
  logo: string | null;
  reason: string | null;
  /** Кто работал до «Смены пользователя» — выбран в списке сразу. */
  previous?: string | null;
  onLogin: (r: LoginResponse, enteredPin: string | null) => void;
  onDeviceRevoked: () => void;
  /** «Сменить пользователя» передумали — вернуться к прежней работе (замечание 186). */
  onCancel?: () => void;
}) {
  const [users, setUsers] = useState<LockScreenUser[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<LockScreenUser | null>(null);
  const free = usePinFree();
  const [pin, setPin] = useState("");
  const ready = selected !== null && (free || pin.length === PIN_LENGTH);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pinRef = useRef<HTMLInputElement>(null);
  // Сотрудник выбран — курсор в поле PIN-кода; цифра, набранная мимо полей, тоже попадает в него.
  useEffect(() => {
    if (!selected) return;
    pinRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key) && document.activeElement === document.body) pinRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const list = await api.lockScreenUsers(deviceToken);
      setUsers(list);
      // Повторная загрузка списка не сбрасывает уже выбранного сотрудника: прежний подставляется, только пока никто не выбран.
      if (list.length === 1) setSelected(list[0]);
      else if (previous) setSelected((s) => s ?? list.find((u) => u.user_id === previous) ?? null);
    } catch (e) {
      if (e instanceof RequestError && e.code === "device_unknown") onDeviceRevoked();
      else setLoadError(e instanceof RequestError ? e.message : tr("app.staff_load_failed"));
    }
  }, [deviceToken, onDeviceRevoked, previous]);

  useEffect(() => {
    void load();
  }, [load]);

  const fail = (e: unknown) => {
    setPin("");
    if (e instanceof RequestError && e.code === "device_unknown") onDeviceRevoked();
    else setError(e instanceof RequestError ? e.message : tr("app.login_failed"));
  };

  const submitPin = async () => {
    if (!selected || !ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      onLogin(await api.loginPin(deviceToken, selected.user_id, free ? PIN_FREE : pin), free ? null : pin);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  useScanner(async (code) => {
    if (busy) return;
    setPin("");
    setBusy(true);
    setError(null);
    try {
      onLogin(await api.loginBadge(deviceToken, code), null);
    } catch (e) {
      if (e instanceof RequestError && e.status === 401 && e.code === "unauthorized") setError(tr("app.badge_invalid"));
      else fail(e);
    } finally {
      setBusy(false);
    }
  });

  return (
    <EntryScreen store={{ name: storeName, logo }} title={storeName} lead={reason ?? tr("app.login_title")}>
        <section className="uk-card uk-lock-card" aria-label={tr("app.login")}>
          <span className="uk-lock-card__title">{tr("app.scan_your_badge")}</span>
          <span className="uk-lock-card__sub">{tr("app.or_pick_yourself")}</span>
          {loadError ? (
            <ErrorBanner message={loadError} onRetry={() => void load()} />
          ) : users === null ? (
            <div className="uk-lock-card__user" aria-busy="true">
              <Skeleton />
            </div>
          ) : (
            <div className="uk-lock-card__user">
              <Select
                label={tr("common.employee")}
                value={selected?.user_id ?? ""}
                onChange={(e) => {
                  setSelected(users.find((u) => u.user_id === e.target.value) ?? null);
                  setPin("");
                  setError(null);
                }}
              >
                {users.length > 1 && <option value="" disabled>{tr("app.pick_yourself")}</option>}
                {users.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.display_name} — {u.role_name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {error && <Banner kind="error">{error}</Banner>}
          {/* PIN — один вид на всё приложение; на входе цифры открыты сразу (ADR-0059). */}
          {free ? (
            <span className="uk-cf__hint">{tr("kit.pin_free")}</span>
          ) : (
            <PinEntry place="entry" inputRef={pinRef} value={pin} invalid={error !== null} onChange={setPin} onSubmit={() => void submitPin()} disabled={!selected} />
          )}
          <Button variant="primary" size="lg" block disabled={busy || !ready} onClick={() => void submitPin()}>
            {tr("kit.enter")}
          </Button>
          {onCancel && (
            <Button variant="text" onClick={onCancel}>
              {tr("kit.cancel")}
            </Button>
          )}
        </section>
        {/* «Подключить другой магазин» — только в «Настройки › Связь и копии» с PIN владельца: экран входа доступен
            любому у компьютера (замечание 69 к b1.6). */}
    </EntryScreen>
  );
}
