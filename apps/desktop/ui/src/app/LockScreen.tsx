import { useCallback, useEffect, useState } from "react";
import { Banner, ConfirmDialog, ErrorBanner, PinDots, PinPad, Select, Skeleton, useScanner } from "@retail/ui-kit";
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
  onLogin,
  onDeviceRevoked,
  onUnlink,
}: {
  deviceToken: string;
  storeName: string;
  reason: string | null;
  onLogin: (r: LoginResponse, enteredPin: string | null) => void;
  onDeviceRevoked: () => void;
  onUnlink: (revoked?: boolean) => Promise<void>;
}) {
  const [askUnlink, setAskUnlink] = useState(false);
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
      if (list.length === 1) setSelected(list[0]);
    } catch (e) {
      if (e instanceof RequestError && e.code === "device_unknown") onDeviceRevoked();
      else setLoadError(e instanceof RequestError ? e.message : "Не удалось загрузить сотрудников");
    }
  }, [deviceToken, onDeviceRevoked]);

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
    <div className="center-screen">
      <main className="narrow">
        <div className="brand-mark" aria-hidden="true">
          У
        </div>
        <h1 className="screen-title">Вход в систему</h1>
        <p className="screen-lead">{reason ?? storeName}</p>
        <section className="uk-card lock-card" aria-label="Вход">
          <span className="lock-card__title">Отсканируйте свой бейдж</span>
          <span className="lock-card__sub">или выберите себя и введите PIN-код</span>
          {loadError ? (
            <ErrorBanner message={loadError} onRetry={() => void load()} />
          ) : users === null ? (
            <div className="lock-card__user" aria-busy="true">
              <Skeleton />
            </div>
          ) : (
            <div className="lock-card__user">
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
          <PinDots length={pin.length} />
          {error && <Banner kind="error">{error}</Banner>}
          <PinPad value={pin} onChange={setPin} onSubmit={() => void submitPin()} disabled={busy || !selected} />
        </section>
        <button type="button" className="lock-other" onClick={() => setAskUnlink(true)}>
          Подключить другой магазин
        </button>
      </main>
      {askUnlink && (
        <ConfirmDialog
          title="Подключить другой магазин?"
          text={`Компьютер будет отвязан от магазина «${storeName}». Для подключения понадобятся e-mail и пароль владельца магазина.`}
          okLabel="Отвязать и подключить"
          pin={false}
          onConfirm={() => onUnlink()}
          onClose={() => setAskUnlink(false)}
        />
      )}
    </div>
  );
}
