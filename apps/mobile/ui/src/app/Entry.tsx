import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Icon, PIN_FREE, PIN_LENGTH, usePinFree, useScanner } from "@retail/ui-kit";
import { api, RequestError, type LockScreenUser, type LoginResponse } from "@desktop/api/client";
import type { OwnerStore } from "@desktop/api/generated/OwnerStore";
import { useSignupInfo, type OnConnected } from "@desktop/app/ownerEntry";
import { clock, usePause } from "@desktop/app/pause";
import { tr } from "../i18n";
import { CodeScanner } from "../scan/CodeScanner";
import { PinDots, PinPad } from "../ui/Pin";
import { Btn, Failed, Field, IconBtn, initial, Line, PickSheet, Seg } from "../ui/parts";
import { Connect } from "./Connect";
import { CreateStore, RestorePassword, StoresStep } from "./CreateStore";
import { FaceRefused, faceIcon, faceLogin, faceText, useFaceAvailable } from "./face";
import { useBackLayer } from "./nav";
import { phonePlatform, phonePrefs, savePhonePrefs } from "./phone";

/** Логотип магазина в круге или первая буква его названия. */
export function Logo({ name, logo }: { name: string; logo: string | null }) {
  return <span className="m-logo">{logo ? <img src={logo} alt="" /> : initial(name || tr("m.phone_name_example"))}</span>;
}

/**
 * Первый запуск: сотрудник подключает свой телефон кодом (ADR-0117), владелец магазина — e-mail и паролем (ТЗ 4.3,
 * ADR-0094), затем выбирает, чей он:
 * личный одного сотрудника или общий (ADR-0107). Магазина ещё нет — его создают здесь же (ADR-0110).
 */
export function Register({ onRegistered }: { onRegistered: OnConnected }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState<string>(tr("m.phone_name_example"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [people, setPeople] = useState<LockScreenUser[] | null>(null);
  const [kind, setKind] = useState<"personal" | "shared">("personal");
  const [owner, setOwner] = useState<string | null>(null);
  const [choose, setChoose] = useState(false);
  const [mode, setMode] = useState<"code" | "enter" | "create" | "another" | "restore">("code");
  /** Магазинов несколько: какой подключить. */
  const [stores, setStores] = useState<OwnerStore[] | null>(null);
  const [store, setStore] = useState<OwnerStore | null>(null);
  const [restored, setRestored] = useState(false);
  const server = useSignupInfo();
  const go = async (picked?: OwnerStore, known = { email: email.trim(), password }) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setRestored(false);
    try {
      if (!people) {
        const all = picked ? [picked] : await api.ownerStores(known);
        if (all.length > 1) setStores(all);
        else {
          const list = await api.registerPeople({ ...known, store_id: all[0]?.store_id });
          setPeople(list);
          // Первым сервер называет владельца магазина: чаще всего это его телефон (ADR-0113).
          setOwner(list[0]?.user_id ?? null);
          setStore(all[0] ?? null);
        }
        return setBusy(false);
      }
      const r = await api.registerDevice({ ...known, store_id: store?.store_id, device_name: name.trim(), platform: phonePlatform(navigator.userAgent), app_version: __APP_VERSION__, ...(kind === "personal" && owner ? { owner_user_id: owner } : {}) });
      await onRegistered(r.device_token, r.store_name);
    } catch (err) {
      setError(err instanceof RequestError ? (err.offline ? tr("m.no_link") : err.message) : tr("app.device_register_failed"));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void go();
  };
  if (mode === "code") return <Connect canCreate={server.open} onOwner={() => setMode("enter")} onCreate={() => setMode("create")} onConnected={onRegistered} />;
  if (mode === "create" || mode === "another")
    return (
      <CreateStore
        mail={server.mail}
        owner={mode === "another" ? { email: email.trim(), password } : undefined}
        deviceName={mode === "another" ? name.trim() : undefined}
        onConnected={onRegistered}
        onPick={(known, picked) => {
          setEmail(known.email);
          setPassword(known.password);
          setMode("enter");
          void go(picked, known);
        }}
        onBack={() => setMode(mode === "create" ? "code" : "enter")}
      />
    );
  if (mode === "restore")
    return (
      <RestorePassword
        onBack={() => setMode("enter")}
        onDone={(to) => {
          setEmail(to);
          setPassword("");
          setError(null);
          setRestored(true);
          setMode("enter");
        }}
      />
    );
  if (people)
    return (
      <div className="m-app">
        <div className="m-scroll">
          <form className="m-entry" onSubmit={submit}>
            <BackArrow
              onBack={() => {
                setPeople(null);
                setOwner(null);
                setError(null);
              }}
            />
            <div className="m-entry__top">
              <span className="m-logo">
                <Icon name="pos" size={34} />
              </span>
              <h1>{tr("m.register_whose")}</h1>
              {stores && store && <p>{store.name}</p>}
            </div>
            <div className="m-entry__whose">
              <Seg label={tr("m.device_type")} value={kind} options={[["personal", tr("m.device_personal")], ["shared", tr("m.device_shared")]] as const} onChange={setKind} />
              <p className="m-note">{tr(kind === "personal" ? "m.device_personal_text" : "m.device_shared_text")}</p>
              {kind === "personal" && <Line title={tr("m.device_owner")} value={people.find((u) => u.user_id === owner)?.display_name ?? tr("m.device_owner_pick")} onClick={() => setChoose(true)} />}
            </div>
            {error && <Failed text={error} />}
            <Btn kind="main" type="submit" disabled={busy || (kind === "personal" && !owner)}>
              {busy ? tr("app.registering") : tr("m.register_go")}
            </Btn>
          </form>
        </div>
        {choose && (
          <PickSheet
            title={tr("m.device_owner")}
            options={people.map((u) => ({ key: u.user_id, label: `${u.display_name} — ${u.role_name}` }))}
            value={owner ?? undefined}
            onPick={(id) => {
              setOwner(id);
              setChoose(false);
            }}
            onClose={() => setChoose(false)}
          />
        )}
      </div>
    );
  if (stores)
    return (
      <StoresStep
        lead={tr("app.which_store_lead")}
        stores={stores}
        busy={busy}
        error={error}
        add={server.open ? { text: tr("app.add_store"), go: () => setMode("another") } : undefined}
        onPick={(picked) => void go(picked)}
        onBack={() => {
          setStores(null);
          setError(null);
        }}
      />
    );
  return (
    <div className="m-app">
      <div className="m-scroll">
        <form className="m-entry" onSubmit={submit}>
          <BackArrow
            onBack={() => {
              setMode("code");
              setError(null);
            }}
          />
          <div className="m-entry__top">
            <span className="m-logo">
              <Icon name="pos" size={34} />
            </span>
            <h1>{tr("m.register_title")}</h1>
            <p>{tr("m.register_lead")}</p>
          </div>
          <Field label={tr("app.owner_email")} type="email" inputMode="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Field label={tr("app.password")} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          <Field label={tr("m.phone_name")} hint={tr("m.phone_name_hint")} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          {restored && <p className="m-note" role="status">{tr("app.password_restored")}</p>}
          {error && <Failed text={error} />}
          <Btn kind="main" type="submit" disabled={busy}>
            {tr("m.register_next")}
          </Btn>
          {server.mail && <Btn onClick={() => setMode("restore")}>{tr("app.forgot_password")}</Btn>}
        </form>
      </div>
    </div>
  );
}

/** Стрелка сверху слева и «Назад» самого телефона. */
export function BackArrow({ onBack }: { onBack: () => void }) {
  useBackLayer(onBack);
  return (
    <span className="m-entry__back">
      <IconBtn icon="back" label={tr("kit.back")} onClick={onBack} />
    </span>
  );
}

/**
 * Вход. Общий телефон: сотрудник из списка и PIN-код, или бейдж — камерой либо сканером (ТЗ 8.8); Face ID нет. Личный
 * (ADR-0107): имя не выбирают, запасной вход — PIN-код владельца. Четвёртая цифра входит сама. Рядом с цифрами одна
 * кнопка: Face ID включён — его значок, не включён — бейдж (замечание 1142). `locked` — программу заблокировали: тот же
 * экран говорит об этом вместо названия магазина (макет «Вход, выход и подтверждения», страница 4).
 */
export function Login({ device, storeName, logo, reason, locked = false, previous, onLogin, onRevoked, onBack }: { device: string; storeName: string; logo: string | null; reason: string | null; locked?: boolean; previous: string | null; onLogin: (r: LoginResponse, pin: string | null, wantFace: boolean) => void | Promise<void>; onRevoked: () => void; onBack?: () => void }) {
  const [users, setUsers] = useState<LockScreenUser[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [who, setWho] = useState<string | null>(onBack ? null : previous);
  const [choose, setChoose] = useState(false);
  const changing = onBack !== undefined;
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [scan, setScan] = useState(false);
  const busy = useRef(false);
  // Пауза после неверных PIN-кодов — только у этого сотрудника; бейдж, Face ID и другие сотрудники работают (ADR-0118).
  const pause = usePause(who);
  const paused = pause.left > 0;
  const free = usePinFree();
  const own = users?.find((u) => u.own_device) ?? null;
  const can = useFaceAvailable();
  const face = can === true && own?.face === true;
  // Выключили, пока экран был открыт: после входа по PIN-коду программа предложит включить снова.
  const wantFace = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  // Телефон не узнал: под ошибкой появляется вход по бейджу — рядом с цифрами остаётся Face ID, его можно повторить.
  const [missed, setMissed] = useState(false);

  const load = useCallback(() => {
    setFailed(null);
    api.lockScreenUsers(device).then(
      (list) => {
        setUsers(list);
        setWho((w) => (list.some((u) => u.user_id === w) ? w : list.length === 1 ? list[0].user_id : null));
      },
      (e: unknown) => {
        if (e instanceof RequestError && e.code === "device_unknown") onRevoked();
        else setFailed(e instanceof RequestError && !e.offline ? e.message : tr("m.no_link"));
      },
    );
  }, [device, onRevoked]);
  // Программу свернули — экран входа уже стоит, а список читается, когда к ней вернулись: в фоне телефон обрывает запросы.
  useEffect(() => {
    const show = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", show);
      load();
    };
    document.addEventListener("visibilitychange", show);
    show();
    return () => document.removeEventListener("visibilitychange", show);
  }, [load]);
  const chosen = users?.find((u) => u.user_id === who) ?? null;

  // Ответа телефона ждут отдельно от входа: сам вызванный Face ID не мешает ни кнопке, ни набору PIN-кода — они его отменяют.
  const waiting = useRef<AbortController | null>(null);
  useEffect(() => () => waiting.current?.abort(), []);
  const enter = async (go: () => Promise<LoginResponse>, typed: string | null) => {
    if (busy.current) return;
    busy.current = true;
    waiting.current?.abort();
    setError(null);
    setMissed(false);
    try {
      const r = await go();
      // Телефон умеет, а Face ID ещё не включён — предложить включить один раз.
      const offer = can === true && own !== null && !own.face && phonePrefs().faceAsked !== own.user_id;
      if (offer) savePhonePrefs({ faceAsked: own.user_id });
      await onLogin(r, typed, offer || wantFace.current);
    } catch (e) {
      setPin("");
      if (e instanceof RequestError && e.code === "device_unknown") onRevoked();
      else if (typed !== null && e instanceof RequestError && e.retryAfter) pause.start(e.retryAfter);
      else if (typed === null && e instanceof RequestError && e.status === 401 && e.code === "unauthorized") setError(tr("app.badge_invalid"));
      else setError(e instanceof RequestError ? (e.offline ? tr("m.no_link") : e.message) : tr("app.login_failed"));
    } finally {
      busy.current = false;
    }
  };
  const badge = (code: string) => void enter(() => api.loginBadge(device, code), null);
  useScanner(badge, !scan);
  const byFace = async (self = false) => {
    if (busy.current) return;
    waiting.current?.abort();
    const { signal } = (waiting.current = new AbortController());
    setPin("");
    setError(null);
    setMissed(false);
    setNote(null);
    try {
      const r = await faceLogin(device, signal);
      if (signal.aborted) return;
      if (r) return await onLogin(r, null, false);
      load();
      if (!self) {
        wantFace.current = true;
        setNote(faceText.notYet());
      }
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof RequestError && e.code === "device_unknown") onRevoked();
      // Сам телефон без нажатия мог не показать окно (Safari): остаётся кнопка.
      else if (self) return;
      else {
        setError(e instanceof RequestError && e.offline ? tr("m.no_link") : tr(e instanceof FaceRefused ? "m.face_refused" : "m.face_failed"));
        setMissed(!(e instanceof RequestError && e.offline));
      }
    }
  };
  // Личный телефон открыли — Face ID сразу, один раз. «Сменить сотрудника» и свёрнутая программа его не вызывают.
  const asked = useRef(false);
  const auto = useRef(byFace);
  auto.current = byFace;
  useEffect(() => {
    if (!face || onBack) return;
    const ask = () => {
      if (asked.current || document.visibilityState !== "visible") return;
      asked.current = true;
      void auto.current(true);
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => document.removeEventListener("visibilitychange", ask);
  }, [face, onBack]);
  const type = (v: string) => {
    // Сотрудники ещё загружаются: код набирают, вход — когда станет известно, чей телефон.
    if (!who && users !== null) return setError(tr("m.pick_first"));
    setPin(v);
    setError(null);
    setMissed(false);
    if (who && v.length === PIN_LENGTH) void enter(() => api.loginPin(device, who, v), v);
  };
  useEffect(() => {
    if (users === null || pin.length !== PIN_LENGTH || busy.current) return;
    if (who) return void enter(() => api.loginPin(device, who, pin), pin);
    setPin("");
    setError(tr("m.pick_first"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [users]);

  return (
    <div className="m-app">
      <div className="m-scroll">
        <main className="m-entry">
          {onBack && <BackArrow onBack={onBack} />}
          <div className="m-entry__top">
            <Logo name={storeName} logo={logo} />
            <h1>{locked ? tr("m.app_locked") : changing ? tr("m.changing") : storeName}</h1>
            {reason && <p>{reason}</p>}
          </div>
          {failed ? (
            <Failed text={failed} onRetry={load} />
          ) : own ? (
            <div className="m-entry__own">
              <span className="m-ava">{initial(own.display_name)}</span>
              <b>{own.display_name}</b>
            </div>
          ) : users?.length === 0 ? (
            <Failed text={tr("m.device_closed")} onRetry={load} />
          ) : (
            <button type="button" className="m-who1 m-entry__who" aria-haspopup="dialog" aria-busy={users === null} aria-label={`${tr("common.employee")}: ${chosen?.display_name ?? (users === null ? "" : tr("m.pick_first"))}`} disabled={users === null} onClick={() => setChoose(true)}>
              {chosen ? (
                <>
                  <span className="m-ava">{initial(chosen.display_name)}</span>
                  <span>
                    <b>{chosen.display_name}</b>
                    <small>{chosen.role_name}</small>
                  </span>
                </>
              ) : (
                <b>{users === null ? "\u00a0" : tr("m.pick_first")}</b>
              )}
              <Icon name="chevronDown" size={20} />
            </button>
          )}
          <div className="m-entry__pin" data-face={face || undefined}>
            {/* Подсказка и ошибка — на одном месте: кружки и цифры не сдвигаются (1127, 1142). */}
            {error ? (
              <p className="m-entry__cap" data-bad role="alert">
                {error}
              </p>
            ) : paused ? (
              // Время меняется каждую секунду: программа чтения с экрана его не повторяет.
              <p className="m-entry__cap" data-bad role="timer">
                {tr("app.retry_in", { time: clock(pause.left) })}
              </p>
            ) : (
              (note !== null || !free) && (
                <p className="m-entry__cap" role={note === null ? undefined : "status"}>
                  {note ?? (face ? faceText.orPin() : tr(changing && !chosen ? "m.pick_or_badge" : "m.pin_or_badge"))}
                </p>
              )
            )}
            <PinDots value={pin} bad={error !== null && !pin} />
            {(missed || (paused && face)) && <Btn onClick={() => setScan(true)}>{tr("m.badge_enter")}</Btn>}
          </div>
          {free ? (
            <Btn kind="main" disabled={!who} onClick={() => who && void enter(() => api.loginPin(device, who, PIN_FREE), null)}>
              {tr("kit.enter")}
            </Btn>
          ) : (
            <PinPad
              value={pin}
              onChange={type}
              disabled={paused}
              corner={
                face ? (
                  <button type="button" data-plain aria-label={faceText.enter()} onClick={() => void byFace()}>
                    <Icon name={faceIcon()} size={32} />
                  </button>
                ) : (
                  // Пока не известно, чей телефон, места не занимает ничто: значок не меняется на глазах.
                  (users !== null || failed !== null) && (
                    <button type="button" data-plain aria-label={tr("app.scan_your_badge")} onClick={() => setScan(true)}>
                      <Icon name="barcode" size={28} />
                    </button>
                  )
                )
              }
            />
          )}
        </main>
      </div>
      {choose && (
        <PickSheet
          title={tr("common.employee")}
          options={(users ?? []).map((u) => ({ key: u.user_id, label: u.display_name, sub: u.role_name }))}
          value={who ?? undefined}
          onPick={(id) => {
            setWho(id);
            setChoose(false);
            setNote(null);
            setPin("");
            setError(null);
          }}
          onClose={() => setChoose(false)}
        />
      )}
      {scan && (
        <CodeScanner
          title={tr("app.scan_your_badge")}
          onClose={() => setScan(false)}
          onCode={(code) => {
            setScan(false);
            badge(code);
          }}
        />
      )}
    </div>
  );
}
