import { useCallback, useEffect, useState } from "react";
import {
  Banner,
  Button,
  ErrorBanner,
  PinEntry,
  Select,
  Skeleton,
  useScanner,
  EntryScreen,
} from "@retail/ui-kit";
import { api, RequestError, type LockScreenUser, type LoginResponse } from "../api/client";

/**
 * Экран блокировки (макет LockScreen, ТЗ 8.8): бейдж сканируется и входит сразу, без выбора сотрудника;
 * либо сотрудник выбирает себя в выпадающем списке (имя и роль) и вводит PIN.
 * `reason` — почему экран показан (автоблокировка, смена пользователя).
 */
export function LockScreen({
  deviceToken,
  storeName,
  reason,
  previous = null,
  onLogin,
  onDeviceRevoked,
  onCancel,
}: {
  deviceToken: string;
  storeName: string;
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
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      else setLoadError(e instanceof RequestError ? e.message : "Не удалось загрузить сотрудников");
    }
  }, [deviceToken, onDeviceRevoked, previous]);

  useEffect(() => {
    void load();
  }, [load]);

  const fail = (e: unknown) => {
    setPin("");
    if (e instanceof RequestError && e.code === "device_unknown") onDeviceRevoked();
    else setError(e instanceof RequestError ? e.message : "Не удалось войти");
  };

  const submitPin = async () => {
    if (!selected || pin.length !== 4 || busy) return;
    setBusy(true);
    setError(null);
    try {
      onLogin(await api.loginPin(deviceToken, selected.user_id, pin), pin);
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
      if (e instanceof RequestError && e.status === 401 && e.code === "unauthorized") setError("Бейдж не найден или не действует");
      else fail(e);
    } finally {
      setBusy(false);
    }
  });

  return (
    <EntryScreen title="Вход в систему" lead={reason ?? storeName}>
        <section className="uk-card uk-lock-card" aria-label="Вход">
          <span className="uk-lock-card__title">Отсканируйте свой бейдж</span>
          <span className="uk-lock-card__sub">или выберите себя и введите PIN-код</span>
          {loadError ? (
            <ErrorBanner message={loadError} onRetry={() => void load()} />
          ) : users === null ? (
            <div className="uk-lock-card__user" aria-busy="true">
              <Skeleton />
            </div>
          ) : (
            <div className="uk-lock-card__user">
              <Select
                label="Сотрудник"
                value={selected?.user_id ?? ""}
                onChange={(e) => {
                  setSelected(users.find((u) => u.user_id === e.target.value) ?? null);
                  setPin("");
                  setError(null);
                }}
              >
                {users.length > 1 && <option value="">Выберите себя</option>}
                {users.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.display_name} — {u.role_name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {error && <Banner kind="error">{error}</Banner>}
          {/* PIN — один компонент на всё приложение; на входе цифры всегда (ADR-0036 п. 2). */}
          <PinEntry place="entry" value={pin} onChange={setPin} onSubmit={() => void submitPin()} disabled={busy || !selected} />
          {onCancel && (
            <Button variant="text" onClick={onCancel}>
              Отмена
            </Button>
          )}
        </section>
        {/* «Подключить другой магазин» — только в «Настройки › Связь и копии» с PIN владельца: экран входа доступен
            любому у компьютера (замечание 69 к b1.6). */}
    </EntryScreen>
  );
}
