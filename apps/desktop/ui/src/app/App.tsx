import { useCallback, useEffect, useRef, useState } from "react";
import { Banner, Button } from "@retail/ui-kit";
import { api, CHANGED_EVENT, isLocalServer, RequestError, type LoginResponse, type Me } from "../api/client";
import { RESTORED_EVENT, useReconnect } from "../api/link";
import { bootDone } from "./boot";
import { useBrand } from "./brand";
import { dropHeld } from "../modules/pos/autoHold";
import { ForcedPinChange } from "./ChangePin";
import { ConfirmStaff } from "./ConfirmStaff";
import { LockScreen, type LockKind } from "./LockScreen";
import { isNativeNav, leaveScreen, startHistory } from "./nav";
import type { FirstLogin } from "./ownerEntry";
import { detectPlatform, prefs } from "./prefs";
import { RegisterDevice } from "./RegisterDevice";
import { Shell } from "./Shell";
import { useIdleLock } from "./useIdleLock";
import { tr } from "../i18n";

/** Автоблокировка, пока настройки магазина не загружены (ТЗ 4.3, 9.9 `security.autolock_min`). */
const AUTOLOCK_MINUTES = 30;
/** Как часто проверять, не изменились ли права вошедшего, мс. */
const ME_EVERY = 20_000;

type Phase =
  | { kind: "register" }
  // Сервер на ПК ещё не связан с сервером учёта — начальная копия данных магазина (ADR-0044 п. 1).
  // `first` — магазин только что создали: владелец входит сам, PIN-код он уже задал (ADR-0110).
  // `fresh` — компьютер только что зарегистрировали: копия загружается, даже если база ПК осталась от прежней
  // регистрации (замечание 836).
  | { kind: "link"; token: string; error: string | null; fresh?: boolean; first?: FirstLogin }
  // `resume` — «Сменить сотрудника»: «Назад» возвращает в ту же сессию (замечание 186).
  | { kind: "lock"; reason: string | null; why?: LockKind; previous?: string | null; resume?: { session: string; me: Me } }
  | { kind: "loading"; session: string; pin: string | null }
  | { kind: "change_pin"; session: string; pin: string | null }
  | { kind: "shell"; session: string; me: Me }
  | { kind: "error"; session: string; pin: string | null; message: string };

/** Сессия хранится только в памяти: закрыли приложение — снова экран блокировки. */
export function App() {
  const [device, setDevice] = useState<string | null>(() => prefs.deviceToken());
  const [phase, setPhase] = useState<Phase>(() => {
    const token = prefs.deviceToken();
    if (!token) return { kind: "register" };
    return isLocalServer() ? { kind: "link", token, error: null } : { kind: "lock", reason: null, previous: prefs.lastUser() };
  });

  // Владелец нового магазина попадает в него сразу; не вышло — обычный экран входа.
  const enter = useRef<(token: string, first?: FirstLogin) => Promise<void>>(async () => undefined);
  // Сервер на ПК: база связана — сразу вход; нет — начальная копия с сервера учёта (нужна связь один раз).
  useEffect(() => {
    if (phase.kind !== "link" || phase.error !== null) return;
    let live = true;
    void (async () => {
      try {
        if (isLocalServer() && (phase.fresh || !(await api.localStatus()).linked)) await api.localBootstrap(phase.token);
        if (live) await enter.current(phase.token, phase.first);
      } catch (e) {
        if (live)
          setPhase({
            kind: "link",
            token: phase.token,
            fresh: phase.fresh,
            first: phase.first,
            error: e instanceof RequestError && !e.offline ? e.message : tr("app.first_run_needs_link"),
          });
      }
    })();
    return () => {
      live = false;
    };
  }, [phase]);

  // На экране входа «Назад» нет: по Alt+← и боковой кнопке мыши окно Windows ушло бы на экран прежнего сотрудника
  // (замечание 1021). В самой программе эти клавиши разбирает оболочка.
  const inShell = phase.kind === "shell";
  useEffect(() => {
    if (inShell || detectPlatform(navigator.userAgent) === "macos") return;
    const stop = (e: KeyboardEvent | MouseEvent) => isNativeNav(e) && e.preventDefault();
    window.addEventListener("keydown", stop);
    window.addEventListener("mouseup", stop);
    return () => {
      window.removeEventListener("keydown", stop);
      window.removeEventListener("mouseup", stop);
    };
  }, [inShell]);

  // Заблокировано — тот же сотрудник уже выбран. «Сменить сотрудника» — не выбран никто: прежнему хватит «Назад» (ADR-0118).
  const lock = useCallback(
    (reason: string | null, why?: LockKind) =>
      setPhase((p) => ({
        kind: "lock",
        reason,
        why,
        previous: why === "switch" ? null : p.kind === "shell" ? p.me.user_id : prefs.lastUser(),
        resume: why === "switch" && p.kind === "shell" ? { session: p.session, me: p.me } : undefined,
      })),
    [],
  );

  const deviceRevoked = useCallback(() => {
    // Компьютер подключают заново — нужна связь, а выключить имитацию её отсутствия уже некому (задача 442).
    if (isLocalServer()) void api.stopOfflineTest().catch(() => undefined);
    prefs.forgetDevice();
    dropHeld();
    setDevice(null);
    setPhase({ kind: "register" });
  }, []);

  const loadMe = useCallback(
    async (session: string, pin: string | null) => {
      setPhase({ kind: "loading", session, pin });
      try {
        const me = await api.me(session);
        if (prefs.lastUser() !== me.user_id) {
          // Заблокировал один, вошёл другой — он начинает с «Главной», а не с чужого экрана.
          if (window.location.hash !== "#/pos") leaveScreen();
          startHistory();
        }
        prefs.saveLastUser(me.user_id);
        setPhase(me.must_change_pin ? { kind: "change_pin", session, pin } : { kind: "shell", session, me });
      } catch (e) {
        if (e instanceof RequestError && e.status === 401) lock(tr("app.session_ended"));
        else setPhase({ kind: "error", session, pin, message: e instanceof RequestError ? e.message : tr("app.data_load_failed") });
      }
    },
    [lock],
  );

  const onLogin = useCallback((r: LoginResponse, pin: string | null) => void loadMe(r.session_token, pin), [loadMe]);

  enter.current = async (token, first) => {
    const session = first && (await api.loginPin(token, first.user, first.pin).catch(() => null));
    if (session) onLogin(session, null);
    else setPhase({ kind: "lock", reason: null, previous: prefs.lastUser() });
  };

  const signedIn = phase.kind === "shell" || phase.kind === "change_pin";
  const autolock = phase.kind === "shell" ? phase.me.security.autolock_min : AUTOLOCK_MINUTES;
  useIdleLock(autolock, signedIn, () => lock(tr("app.idle_for", { minutes: autolock }), "locked"));
  // Магазин восстановили из копии: набранный чек и открытые экраны — уже от прежних данных.
  useEffect(() => {
    if (phase.kind !== "shell" && phase.kind !== "change_pin") return;
    const on = () => {
      dropHeld();
      lock(tr("app.data_restored"));
    };
    window.addEventListener(RESTORED_EVENT, on);
    return () => window.removeEventListener(RESTORED_EVENT, on);
  }, [phase.kind, lock]);
  // Роль и «PIN и защиту» меняют, пока сотрудник работает, в том числе на другом компьютере: права, меню и
  // подтверждения обновляются без повторного входа (замечание 564).
  const session = phase.kind === "shell" ? phase.session : null;
  const refreshMe = useCallback(() => {
    if (!session) return;
    api.me(session).then(
      (me) => setPhase((p) => (p.kind === "shell" && p.session === session && JSON.stringify(p.me) !== JSON.stringify(me) ? { ...p, me } : p)),
      (e: unknown) => e instanceof RequestError && e.status === 401 && lock(tr("app.session_ended")),
    );
  }, [session, lock]);
  useReconnect(refreshMe);
  useEffect(() => {
    if (!session) return;
    let soon: number | undefined;
    const changed = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(refreshMe, 500);
    };
    const t = window.setInterval(refreshMe, ME_EVERY);
    window.addEventListener(CHANGED_EVENT, changed);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(soon);
      window.removeEventListener(CHANGED_EVENT, changed);
    };
  }, [session, refreshMe]);
  // Название и логотип поменяли в «Профиле компании» — заголовок окна и меню магазина обновляются сразу.
  const onStore = useCallback((p: Partial<Pick<Me, "store_name" | "store_logo" | "store_look">>) => setPhase((x) => (x.kind === "shell" ? { ...x, me: { ...x.me, ...p } } : x)), []);
  const shell = phase.kind === "shell" ? phase : null;
  const logo = useBrand(device, shell?.session ?? null, shell?.me ?? null);
  // Первый запуск загружает данные магазина — до их конца видна заставка запуска.
  const starting = phase.kind === "link" && phase.error === null;
  useEffect(() => {
    if (!starting) bootDone();
  }, [starting]);
  // Магазин поменял «PIN и защиту» — окна программы работают по-новому сразу, без повторного входа.
  const onSecurity = useCallback((security: Me["security"]) => setPhase((p) => (p.kind === "shell" ? { ...p, me: { ...p.me, security } } : p)), []);

  useEffect(() => {
    if (phase.kind !== "lock") return;
    // Заблокировали — тот же сотрудник вернётся на этот же экран (ADR-0118); из кассы — любой в кассу (замечание 433).
    if (phase.why !== "locked" && window.location.hash !== "#/pos") leaveScreen();
  }, [phase]);

  switch (phase.kind) {
    case "register":
      return (
        <RegisterDevice
          onRegistered={(token, storeName, first) => {
            prefs.saveDevice(token, storeName);
            setDevice(token);
            setPhase(first || isLocalServer() ? { kind: "link", token, error: null, fresh: true, first } : { kind: "lock", reason: null });
          }}
        />
      );
    case "lock":
      return device ? (
        <LockScreen
          deviceToken={device}
          storeName={prefs.storeName()}
          logo={logo}
          reason={phase.reason}
          kind={phase.why}
          previous={phase.previous ?? null}
          onLogin={onLogin}
          onDeviceRevoked={deviceRevoked}
          onCancel={phase.resume ? () => phase.resume && setPhase({ kind: "shell", ...phase.resume }) : undefined}
        />
      ) : null;
    case "link":
      return phase.error === null ? (
        <div className="uk-center-screen" role="status" aria-busy="true" aria-label={tr("app.loading_store_data")} />
      ) : (
        <div className="uk-center-screen">
          <main className="uk-scr-narrow">
            <Banner kind="error" action={<Button onClick={() => setPhase({ ...phase, error: null })}>{tr("kit.retry")}</Button>}>
              {phase.error}
            </Banner>
          </main>
        </div>
      );
    case "loading":
      return <div className="uk-center-screen" aria-busy="true" />;
    case "error":
      return (
        <div className="uk-center-screen">
          <main className="uk-scr-narrow">
            <Banner kind="error" action={<Button onClick={() => void loadMe(phase.session, phase.pin)}>{tr("kit.retry")}</Button>}>
              {phase.message}
            </Banner>
          </main>
        </div>
      );
    case "change_pin":
      return (
        <ForcedPinChange
          session={phase.session}
          knownCurrent={phase.pin}
          onDone={() => void loadMe(phase.session, null)}
          onSwitchUser={() => lock(null)}
        />
      );
    case "shell":
      return (
        <ConfirmStaff session={phase.session} me={phase.me.user_id} name={phase.me.display_name} role={phase.me.role_name}>
          <Shell me={phase.me} session={phase.session} onLock={lock} onUnlink={deviceRevoked} onSecurity={onSecurity} onStore={onStore} storeLogo={logo} />
        </ConfirmStaff>
      );
  }
}
