import { useCallback, useEffect, useRef, useState } from "react";
import { CoveredContext, FaceConfirmContext, plural } from "@retail/ui-kit";
import { api, CHANGED_EVENT, RequestError, type LoginResponse, type Me } from "@desktop/api/client";
import { RESTORED_EVENT, useReconnect } from "@desktop/api/link";
import { bootDone } from "@desktop/app/boot";
import { useBrand } from "@desktop/app/brand";
import { ForcedPinChange } from "@desktop/app/ChangePin";
import { ConfirmStaff } from "@desktop/app/ConfirmStaff";
import { prefs } from "@desktop/app/prefs";
import { useIdleLock } from "@desktop/app/useIdleLock";
import { forgetPush } from "@desktop/modules/notify/push";
import { dropHeld } from "@desktop/modules/pos/autoHold";
import { tr, trForms } from "../i18n";
import { BadgeCamera } from "../scan/BadgeCamera";
import { FaceSheet } from "../ui/FaceSheet";
import { EntryContext, Failed, Loading } from "../ui/parts";
import { Login, Register } from "./Entry";
import { useFaceAvailable, useFaceConfirm } from "./face";
import { useLeaveLock } from "./leave";
import { goRoot, useBackLayer } from "./nav";
import { phonePrefs, savePhonePrefs } from "./phone";
import { Shell } from "./Shell";
import { rememberShop } from "./shopIcon";

const AUTOLOCK_MINUTES = 30;
/** Как часто проверять, не изменились ли права вошедшего, мс. */
const ME_EVERY = 20_000;

interface Work {
  session: string;
  me: Me;
}

type Phase =
  | { kind: "register" }
  | { kind: "lock"; reason: string | null; locked?: boolean; previous: string | null; back?: Work; /** Программу свернули: экран сотрудника закрыт, но не убран (ADR-0139). */ kept?: Work }
  | { kind: "loading" }
  | { kind: "change_pin"; session: string; pin: string | null }
  | { kind: "shell"; session: string; me: Me }
  | { kind: "error"; session: string; pin: string | null; message: string };

/** Сессия — только в памяти: закрыли приложение — снова вход по PIN-коду. */
export function App() {
  const [device, setDevice] = useState<string | null>(() => prefs.deviceToken());
  const [phase, setPhase] = useState<Phase>(() => (prefs.deviceToken() ? { kind: "lock", reason: null, previous: prefs.lastUser() } : { kind: "register" }));

  // Первый экран готов — заставка запуска доигрывает поверх него и уходит.
  useEffect(bootDone, []);

  // Телефон подключили раньше: значок магазина появится при следующем открытии страницы.
  useEffect(() => {
    if (device) void rememberShop(device).catch(() => undefined);
  }, [device]);

  const faceConfirm = useFaceConfirm(phase.kind === "shell" ? phase.session : null);

  // `locked` — «Заблокировать» и простой: экран говорит, что программа заблокирована.
  const lock = useCallback((reason: string | null, locked = false) => setPhase((p) => (p.kind === "register" ? p : { kind: "lock", reason, locked, previous: p.kind === "shell" ? p.me.user_id : prefs.lastUser() })), []);
  // «Сменить сотрудника»: пока не вошёл другой, «Назад» возвращает прежнего туда, где он был (замечание 844). После
  // блокировки, простоя и повторного запуска возврата нет — только PIN-код.
  const change = useCallback(() => setPhase((p) => (p.kind === "shell" ? { kind: "lock", reason: null, previous: p.me.user_id, back: { session: p.session, me: p.me } } : p)), []);
  // Свернули или погас экран: набранное остаётся под экраном входа. Возврат после «Сменить сотрудника» пропадает, как при простое.
  const cover = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setPhase((p) => {
      if (p.kind === "shell") return { kind: "lock", reason: null, locked: true, previous: p.me.user_id, kept: { session: p.session, me: p.me } };
      return p.kind === "lock" && p.back ? { kind: "lock", reason: null, locked: true, previous: p.back.me.user_id } : p;
    });
  }, []);
  const unlinked = useCallback(() => {
    prefs.forgetDevice();
    void forgetPush().catch(() => undefined);
    dropHeld();
    setDevice(null);
    setPhase({ kind: "register" });
  }, []);

  const loadMe = useCallback(
    async (session: string, pin: string | null) => {
      setPhase({ kind: "loading" });
      try {
        const me = await api.me(session);
        const other = prefs.lastUser() !== me.user_id;
        prefs.saveLastUser(me.user_id);
        // Другой сотрудник не должен попасть на экран прежнего.
        if (other || !/^#\/./.test(window.location.hash)) goRoot(phonePrefs().start ? `#/${phonePrefs().start}` : "#/");
        setPhase(me.must_change_pin ? { kind: "change_pin", session, pin } : { kind: "shell", session, me });
      } catch (e) {
        if (e instanceof RequestError && e.status === 401) lock(tr("app.session_ended"));
        else setPhase({ kind: "error", session, pin, message: e instanceof RequestError ? (e.offline ? tr("m.no_link") : e.message) : tr("app.data_load_failed") });
      }
    },
    [lock],
  );
  // Нажали Face ID до того, как его включили: PIN-код помнится до ответа на предложение включить.
  const [face, setFace] = useState<{ pin: string | null } | null>(null);
  const kept = phase.kind === "lock" ? phase.kept : undefined;
  const keptNow = useRef(kept);
  keptNow.current = kept;
  const onLogin = useCallback(
    async (r: LoginResponse, pin: string | null, wantFace: boolean) => {
      const was = keptNow.current;
      if (was && !r.must_change_pin) {
        // Вошёл тот же сотрудник — тот же экран со всем набранным. Прежняя сессия остаётся: с новой экраны перечитали бы
        // данные и потеряли ввод. Она закончилась или вошёл другой — обычный вход.
        const me = await api.me(r.session_token);
        const alive = me.user_id === was.me.user_id && (await api.me(was.session).then(() => true, (e: unknown) => {
          if (e instanceof RequestError && e.status === 401) return false;
          throw e;
        }));
        if (alive && keptNow.current === was) {
          if (wantFace) setFace({ pin });
          return setPhase({ kind: "shell", session: was.session, me });
        }
      }
      setFace(wantFace ? { pin: r.must_change_pin ? null : pin } : null);
      void loadMe(r.session_token, pin);
    },
    [loadMe],
  );

  const canFace = useFaceAvailable() === true;

  const shell = phase.kind === "shell" ? phase : null;
  const session = shell?.session ?? null;
  const waiting = phase.kind === "lock" ? phase.back : undefined;
  const inside = shell !== null || phase.kind === "change_pin" || waiting !== undefined || kept !== undefined;
  const autolock = (shell ?? waiting ?? kept)?.me.security.autolock_min ?? AUTOLOCK_MINUTES;
  useIdleLock(autolock, inside, () => lock(tr("m.idle", { time: `${autolock} ${plural(autolock, trForms("m.minute_forms"))}` }), true));
  // Сервер прежней версии срока не присылает — «Сразу».
  useLeaveLock((shell ?? waiting)?.me.security.phone_lock_min ?? 0, shell !== null || waiting !== undefined, cover);
  useEffect(() => {
    if (!inside) return;
    const on = () => {
      dropHeld();
      lock(tr("app.data_restored"));
    };
    window.addEventListener(RESTORED_EVENT, on);
    return () => window.removeEventListener(RESTORED_EVENT, on);
  }, [inside, lock]);

  // Права, меню и подтверждения меняют, пока сотрудник работает, — обновляются без повторного входа.
  const refresh = useCallback(() => {
    if (!session) return;
    api.me(session).then(
      (me) => setPhase((p) => (p.kind === "shell" && p.session === session && JSON.stringify(p.me) !== JSON.stringify(me) ? { ...p, me } : p)),
      (e: unknown) => e instanceof RequestError && e.status === 401 && lock(tr("app.session_ended")),
    );
  }, [session, lock]);
  useReconnect(refresh);
  useEffect(() => {
    if (!session) return;
    let soon: number | undefined;
    const changed = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(refresh, 500);
    };
    // Телефон убрали в карман — система останавливает таймеры: при возвращении права и сессия сверяются сразу.
    const back = () => !document.hidden && refresh();
    const t = window.setInterval(refresh, ME_EVERY);
    window.addEventListener(CHANGED_EVENT, changed);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(soon);
      window.removeEventListener(CHANGED_EVENT, changed);
      document.removeEventListener("visibilitychange", back);
    };
  }, [session, refresh]);

  const onMe = useCallback((p: Partial<Me>) => setPhase((x) => (x.kind === "shell" ? { ...x, me: { ...x.me, ...p } } : x)), []);
  const logo = useBrand(device, session, shell?.me ?? null);

  switch (phase.kind) {
    case "register":
      return (
        <Register
          onRegistered={async (token, name, first) => {
            prefs.saveDevice(token, name);
            // Со второго открытия страница уже со значком магазина: его и поставят на экран «Домой». У только что созданного
            // магазина логотипа ещё нет, и открывать заново незачем.
            if (!first && (await rememberShop(token).catch(() => false))) return window.location.replace(window.location.pathname);
            setDevice(token);
            const lockScreen = () => setPhase({ kind: "lock", reason: null, previous: null });
            if (!first) return lockScreen();
            // Магазин только что создали или телефон подключили кодом: PIN-код уже задан, сотрудник входит сразу и может
            // включить Face ID (ADR-0110, 0117).
            setPhase({ kind: "loading" });
            api.loginPin(token, first.user, first.pin).then((r) => {
              if (canFace) savePhonePrefs({ faceAsked: first.user });
              onLogin(r, first.pin, canFace);
            }, lockScreen);
          }}
        />
      );
    case "lock":
    case "shell": {
      const work = shell ?? kept;
      return (
        <>
          {work && (
            <CoveredContext.Provider value={shell === null}>
              <div className="m-work" data-covered={shell === null || undefined}>
                <ConfirmStaff session={work.session} me={work.me.user_id} name={work.me.display_name} role={work.me.role_name}>
                  <FaceConfirmContext.Provider value={faceConfirm}>
                    <BadgeCamera>
                      <Shell key={work.me.user_id} me={work.me} session={work.session} covered={shell === null} onLock={lock} onChange={change} onUnlink={unlinked} onMe={onMe}>
                        {face && <FaceSheet known={face.pin} onDone={() => setFace(null)} onClose={() => setFace(null)} />}
                      </Shell>
                    </BadgeCamera>
                  </FaceConfirmContext.Provider>
                </ConfirmStaff>
              </div>
            </CoveredContext.Provider>
          )}
          {kept && <StayHere />}
          {phase.kind === "lock" && device && (
            <EntryContext.Provider value>
              <Login device={device} storeName={prefs.storeName()} logo={logo} reason={phase.reason} locked={phase.locked} previous={phase.previous} onLogin={onLogin} onRevoked={unlinked} onBack={waiting && (() => setPhase({ kind: "shell", ...waiting }))} />
            </EntryContext.Provider>
          )}
        </>
      );
    }
    case "loading":
      return (
        <div className="m-app">
          <Loading />
        </div>
      );
    case "error":
      return (
        <div className="m-app">
          <div className="m-entry">
            <Failed text={phase.message} onRetry={() => void loadMe(phase.session, phase.pin)} />
          </div>
        </div>
      );
    case "change_pin":
      return (
        <div className="m-app m-own-pin">
          <ForcedPinChange session={phase.session} knownCurrent={phase.pin} onDone={() => void loadMe(phase.session, null)} onSwitchUser={() => lock(null)} />
        </div>
      );
  }
}

/** Под экраном входа ждёт экран сотрудника: «Назад» телефона его не меняет. */
function StayHere() {
  useBackLayer(() => undefined);
  return null;
}
