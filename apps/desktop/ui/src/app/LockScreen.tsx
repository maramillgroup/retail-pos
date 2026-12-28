import { useCallback, useEffect, useRef, useState } from "react";
import { Button, EmployeeLine, EmployeePick, EntryScreen, ErrorBanner, PIN_FREE, PIN_LENGTH, PinEntry, Skeleton, usePinDone, usePinFree, useScanner } from "@retail/ui-kit";
import { api, RequestError, type LockScreenUser, type LoginResponse } from "../api/client";
import { tr } from "../i18n";
import { clock, usePause } from "./pause";

/** Почему показан экран входа: сменить сотрудника (можно вернуться) или заблокировано. */
export type LockKind = "switch" | "locked";

/**
 * Экран входа и блокировки (ADR-0118): сотрудник из выпадающего списка, на личном компьютере — только имя; четвёртая
 * цифра PIN-кода входит сама. Бейдж сканируется сразу и выбора сотрудника не требует.
 */
export function LockScreen({
  deviceToken,
  storeName,
  logo,
  reason,
  kind,
  previous = null,
  onLogin,
  onDeviceRevoked,
  onCancel,
}: {
  deviceToken: string;
  storeName: string;
  logo: string | null;
  /** Строка под заголовком: «30 минут без действий», «Сессия завершена». */
  reason: string | null;
  kind?: LockKind;
  /** Кто работал на этом компьютере последним — выбран в списке сразу. */
  previous?: string | null;
  onLogin: (r: LoginResponse, enteredPin: string | null) => void;
  onDeviceRevoked: () => void;
  /** «Сменить сотрудника» передумали — вернуться к прежней работе (замечание 186). */
  onCancel?: () => void;
}) {
  const [users, setUsers] = useState<LockScreenUser[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<LockScreenUser | null>(null);
  const free = usePinFree();
  const [pin, setPin] = useState("");
  const pause = usePause(selected?.user_id ?? null);
  const ready = selected !== null && pause.left === 0 && (free || pin.length === PIN_LENGTH);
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
    else if (e instanceof RequestError && e.retryAfter) pause.start(e.retryAfter);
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

  usePinDone(pin, () => void submitPin(), ready && !free && !busy);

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

  const own = users?.length === 1 ? users[0] : null;
  const title = kind === "switch" ? tr("app.switch_user") : kind === "locked" ? tr("app.locked") : storeName;
  return (
    // «Подключить другой магазин» здесь нет: экран входа доступен любому у компьютера (замечание 69 к b1.6).
    <EntryScreen store={{ name: storeName, logo }} title={title} lead={reason ?? undefined} card={tr("app.login")}>
      {loadError ? (
        <ErrorBanner message={loadError} onRetry={() => void load()} />
      ) : users === null ? (
        <div className="uk-lock-card__user" aria-busy="true">
          <Skeleton />
        </div>
      ) : own ? (
        <EmployeeLine name={own.display_name} />
      ) : (
        <EmployeePick
          people={users.map((u) => ({ id: u.user_id, name: u.display_name, role: u.role_name }))}
          value={selected?.user_id ?? null}
          onChange={(id) => {
            setSelected(users.find((u) => u.user_id === id) ?? null);
            setPin("");
            setError(null);
          }}
        />
      )}
      {pause.left > 0 ? (
        <div className="uk-lock-pause" role="alert">
          <b>{tr("app.retry_in", { time: clock(pause.left) })}</b>
          <span>{tr("app.or_scan_badge")}</span>
        </div>
      ) : (
        <>
          <span className="uk-lock-hint" role={error ? "alert" : undefined}>
            {error ?? tr(free ? "kit.pin_free" : selected ? "app.pin_or_badge" : "app.pick_or_badge")}
          </span>
          {free ? (
            // Без PIN-кода (сервер разработки) входить нечем — остаётся кнопка.
            <Button variant="primary" size="lg" block disabled={busy || !ready} onClick={() => void submitPin()}>
              {tr("kit.enter")}
            </Button>
          ) : (
            <PinEntry
              place="entry"
              inputRef={pinRef}
              value={pin}
              invalid={error !== null}
              onChange={(v) => {
                if (v) setError(null);
                setPin(v);
              }}
              onSubmit={() => void submitPin()}
              disabled={!selected}
            />
          )}
        </>
      )}
      {onCancel && (
        <Button variant="text" onClick={onCancel}>
          {tr("kit.back")}
        </Button>
      )}
    </EntryScreen>
  );
}
