import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Icon, PIN_FREE, PIN_LENGTH, usePinFree, useScanner } from "@retail/ui-kit";
import { api, RequestError, type LockScreenUser, type LoginResponse } from "@desktop/api/client";
import { tr } from "../i18n";
import { CodeScanner } from "../scan/CodeScanner";
import { PinDots, PinPad } from "../ui/Pin";
import { Btn, Failed, Field, IconBtn, initial } from "../ui/parts";
import { FaceRefused, faceIcon, faceLogin, faceText, useFaceAvailable } from "./face";
import { useBackLayer } from "./nav";
import { phonePlatform } from "./phone";

/** Логотип магазина в круге или первая буква его названия. */
export function Logo({ name, logo }: { name: string; logo: string | null }) {
  return <span className="m-logo">{logo ? <img src={logo} alt="" /> : initial(name || tr("m.phone_name_example"))}</span>;
}

/** Первый запуск: владелец подключает телефон своим e-mail и паролем (ТЗ 4.3, ADR-0094). */
export function Register({ onRegistered }: { onRegistered: (token: string, storeName: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState<string>(tr("m.phone_name_example"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.registerDevice({ email: email.trim(), password, device_name: name.trim(), platform: phonePlatform(navigator.userAgent), app_version: __APP_VERSION__ });
      onRegistered(r.device_token, r.store_name);
    } catch (err) {
      setError(err instanceof RequestError ? (err.offline ? tr("m.no_link") : err.message) : tr("app.device_register_failed"));
      setBusy(false);
    }
  };
  return (
    <div className="m-app">
      <div className="m-scroll">
        <form className="m-entry" onSubmit={(e) => void submit(e)}>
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
          {error && <Failed text={error} />}
          <Btn kind="main" type="submit" disabled={busy}>
            {busy ? tr("app.registering") : tr("m.register_go")}
          </Btn>
        </form>
      </div>
    </div>
  );
}

/** Передумали менять сотрудника: стрелка сверху слева и «Назад» самого телефона. */
function BackToWork({ onBack }: { onBack: () => void }) {
  useBackLayer(onBack);
  return (
    <span className="m-entry__back">
      <IconBtn icon="back" label={tr("kit.back")} onClick={onBack} />
    </span>
  );
}

/** Вход: сотрудник из ленты и PIN-код, или бейдж — камерой либо сканером (ТЗ 8.8). Четвёртая цифра входит сама. */
export function Login({ device, storeName, logo, reason, previous, onLogin, onRevoked, onBack }: { device: string; storeName: string; logo: string | null; reason: string | null; previous: string | null; onLogin: (r: LoginResponse, pin: string | null, wantFace: boolean) => void; onRevoked: () => void; onBack?: () => void }) {
  const [users, setUsers] = useState<LockScreenUser[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [who, setWho] = useState<string | null>(previous);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [scan, setScan] = useState(false);
  const busy = useRef(false);
  const free = usePinFree();
  const can = useFaceAvailable();
  // Face ID на телефоне у одного сотрудника: у остальных вместо него — бейдж. Не включён ни у кого — кнопка предлагает
  // включить (замечание 1137).
  const holder = users?.find((u) => u.face);
  const face = can && (!holder || holder.user_id === who);
  // Нажали Face ID, а он не включён: после входа по PIN-коду программа предложит включить.
  const wantFace = useRef(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(null);
    api.lockScreenUsers(device).then(
      (list) => {
        setUsers(list);
        // Никто не выбран — выбран тот, чей Face ID на этом телефоне: видно, кто войдёт.
        setWho((w) => (list.some((u) => u.user_id === w) ? w : (list.length === 1 ? list[0] : list.find((u) => u.face))?.user_id ?? null));
      },
      (e: unknown) => {
        if (e instanceof RequestError && e.code === "device_unknown") onRevoked();
        else setFailed(e instanceof RequestError && !e.offline ? e.message : tr("m.no_link"));
      },
    );
  }, [device, onRevoked]);
  useEffect(() => load(), [load]);
  // Прежний сотрудник выбран, а лента длинная — он виден сразу.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector("[aria-pressed=true]")?.scrollIntoView?.({ inline: "center", block: "nearest" });
  }, [users]);

  const enter = async (go: () => Promise<LoginResponse>, typed: string | null) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      onLogin(await go(), typed, wantFace.current);
    } catch (e) {
      setPin("");
      if (e instanceof RequestError && e.code === "device_unknown") onRevoked();
      else if (typed === null && e instanceof RequestError && e.status === 401 && e.code === "unauthorized") setError(tr("app.badge_invalid"));
      else setError(e instanceof RequestError ? (e.offline ? tr("m.no_link") : e.message) : tr("app.login_failed"));
    } finally {
      busy.current = false;
    }
  };
  const badge = (code: string) => void enter(() => api.loginBadge(device, code), null);
  useScanner(badge, !scan);
  const byFace = async () => {
    if (busy.current) return;
    // Никто не выбран — значит, Face ID здесь ещё ни у кого не включён.
    if (!who) {
      wantFace.current = true;
      return setNote(faceText.notYet());
    }
    busy.current = true;
    setPin("");
    setError(null);
    setNote(null);
    try {
      const r = await faceLogin(device, who);
      if (r) return onLogin(r, null, false);
      wantFace.current = true;
      setNote(faceText.notYet());
    } catch (e) {
      if (e instanceof RequestError && e.code === "device_unknown") onRevoked();
      else setError(e instanceof RequestError && e.offline ? tr("m.no_link") : tr(e instanceof FaceRefused ? "m.face_refused" : "m.face_failed"));
    } finally {
      busy.current = false;
    }
  };
  const type = (v: string) => {
    if (!who) return setError(tr("m.pick_first"));
    setPin(v);
    setError(null);
    if (v.length === PIN_LENGTH) void enter(() => api.loginPin(device, who, v), v);
  };

  return (
    <div className="m-app">
      <div className="m-scroll">
        <main className="m-entry">
          {onBack && <BackToWork onBack={onBack} />}
          <div className="m-entry__top">
            <Logo name={storeName} logo={logo} />
            <h1>{storeName}</h1>
            {reason && <p>{reason}</p>}
          </div>
          {failed ? (
            <Failed text={failed} onRetry={load} />
          ) : (
            <div ref={strip} className="m-who" role="group" aria-label={tr("common.employee")} aria-busy={users === null}>
              {(users ?? []).map((u) => (
                <button
                  key={u.user_id}
                  type="button"
                  aria-pressed={u.user_id === who}
                  onClick={() => {
                    setWho(u.user_id);
                    setNote(null);
                    setPin("");
                    setError(null);
                  }}
                >
                  <span className="m-ava">{initial(u.display_name)}</span>
                  {u.display_name}
                  <small>{u.role_name}</small>
                </button>
              ))}
            </div>
          )}
          <div className="m-entry__pin">
            <PinDots value={pin} bad={error !== null && !pin} />
            {error ? <Failed text={error} /> : note && <p className="m-note" role="status">{note}</p>}
          </div>
          {free ? (
            <>
              <Btn kind="main" disabled={!who} onClick={() => who && void enter(() => api.loginPin(device, who, PIN_FREE), null)}>
                {tr("kit.enter")}
              </Btn>
              {face && <Btn icon={faceIcon()} onClick={() => void byFace()}>{faceText.enter()}</Btn>}
            </>
          ) : (
            <PinPad
              value={pin}
              onChange={type}
              corner={
                face ? (
                  <button type="button" data-plain aria-label={faceText.enter()} onClick={() => void byFace()}>
                    <Icon name={faceIcon()} size={30} />
                  </button>
                ) : (
                  <button type="button" data-plain aria-label={tr("app.scan_your_badge")} onClick={() => setScan(true)}>
                    <Icon name="barcode" size={28} />
                  </button>
                )
              }
            />
          )}
        </main>
      </div>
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
