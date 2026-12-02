import { useCallback, useEffect, useState } from "react";
import { Banner, Button, ErrorBanner, Icon, PinDots, PinPad, Skeleton, useScanner } from "@retail/ui-kit";
import { api, RequestError, type LockScreenUser, type LoginResponse } from "../api/client";

/**
 * Экран блокировки (макет LockScreen): бейдж сканируется сразу; либо сотрудник выбирает себя и вводит PIN.
 * `reason` — почему экран показан (автоблокировка, смена пользователя).
 */
export function LockScreen({
  deviceToken,
  storeName,
  reason,
  onLogin,
  onDeviceRevoked,
}: {
  deviceToken: string;
  storeName: string;
  reason: string | null;
  onLogin: (r: LoginResponse, enteredPin: string | null) => void;
  onDeviceRevoked: () => void;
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
          <Icon name="badge" size={40} className="lock-card__badge" />
          <span className="lock-card__title">Отсканируйте свой бейдж</span>
          <span className="lock-card__sub">или выберите себя и введите PIN-код</span>
          {loadError ? (
            <ErrorBanner message={loadError} onRetry={() => void load()} />
          ) : users === null ? (
            <div className="user-chips" aria-busy="true">
              <Skeleton width="30%" />
              <Skeleton width="30%" />
              <Skeleton width="30%" />
            </div>
          ) : (
            <div className="user-chips" role="radiogroup" aria-label="Кто входит">
              {users.map((u) => (
                <Button
                  key={u.user_id}
                  variant={selected?.user_id === u.user_id ? "primary" : "secondary"}
                  role="radio"
                  aria-checked={selected?.user_id === u.user_id}
                  onClick={() => {
                    setSelected(u);
                    setPin("");
                    setError(null);
                  }}
                >
                  {u.display_name}
                </Button>
              ))}
            </div>
          )}
          <PinDots length={pin.length} />
          {error && <Banner kind="error">{error}</Banner>}
          <PinPad value={pin} onChange={setPin} onSubmit={() => void submitPin()} disabled={busy || !selected} />
        </section>
      </main>
    </div>
  );
}
