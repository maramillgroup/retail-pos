import { useCallback, useEffect, useState } from "react";
import { api, RequestError } from "../api/client";
import type { OwnerStore } from "../api/generated/OwnerStore";
import type { SignupInfo } from "../api/generated/SignupInfo";
import { tr } from "../i18n";

/**
 * Создание магазина и восстановление пароля до входа (ADR-0110) — общие шаги программы для компьютера и телефона;
 * вид у каждой свой. Правила проверяет сервер учёта, здесь — только подсказка до отправки.
 */

export const PASSWORD_MIN = 10;
const CLOSED: SignupInfo = { open: false, mail: false };

/** Что умеет сервер; старый сервер или нет связи — ни того, ни другого, остаётся вход. */
export function useSignupInfo(): SignupInfo {
  const [info, setInfo] = useState(CLOSED);
  useEffect(() => {
    let live = true;
    const load = () => void api.signupInfo().then((i) => live && setInfo(i), () => undefined);
    load();
    window.addEventListener("online", load);
    return () => {
      live = false;
      window.removeEventListener("online", load);
    };
  }, []);
  return info;
}

/** Кто вошёл в новый магазин: PIN-код только что придуман, второй раз его не спрашивают. */
export interface FirstLogin {
  user: string;
  pin: string;
}
export type OnConnected = (token: string, storeName: string, first?: FirstLogin) => void | Promise<void>;
export type DeviceAbout = { device_name: string; platform: string; personal: boolean };

/** Простой PIN-код: цифры одинаковые или идут подряд. */
export function simplePin(pin: string): boolean {
  const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
  return [0, 1, -1].some((s) => steps.every((x) => x === s));
}

export function pinProblem(pin: string, again: string): { text: string; at: "pin" | "again" } | null {
  if (!/^\d{4}$/.test(pin)) return { text: tr("app.own_pin_4_digits"), at: "pin" };
  if (simplePin(pin)) return { text: tr("app.own_pin_simple"), at: "pin" };
  return pin === again ? null : { text: tr("app.own_pin_mismatch"), at: "again" };
}

const EMPTY = { store_name: "", city: "", owner_name: "", email: "", password: "" };
export type StoreFields = typeof EMPTY;

/** Владелец, чей пароль уже проверен: он добавляет ещё один магазин. */
export interface KnownOwner {
  email: string;
  password: string;
}
export type OnPickStore = (owner: KnownOwner, store: OwnerStore) => void;

function useStep() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (go: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await go();
    } catch (e) {
      setError(e instanceof RequestError ? e.message : tr("kit.do_failed"));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

/**
 * Новый магазин: сведения, затем PIN-код, затем код из письма — когда сервер отправляет письма. Ещё один магазин
 * (`owner`): только название, город и PIN-код. Если оказалось, что магазины у владельца уже есть, — шаг «stores»:
 * подключить один из них или всё-таки создать новый.
 */
export function useCreateStore(serverMail: boolean, device: DeviceAbout, onConnected: OnConnected, owner?: KnownOwner) {
  const mail = serverMail && !owner;
  const [step, setStep] = useState<"about" | "pin" | "code" | "stores">("about");
  const [fields, setFields] = useState<StoreFields>({ ...EMPTY, ...owner });
  const [stores, setStores] = useState<OwnerStore[]>([]);
  // Один на форму: повтор после обрыва связи второго магазина не создаёт.
  const [requestId] = useState(() => crypto.randomUUID());
  const [repeat, setRepeat] = useState(owner?.password ?? "");
  const [pin, setPin] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const { busy, error, setError, run } = useStep();
  const email = fields.email.trim();
  const letter = async () => {
    await api.emailCode({ email, purpose: "signup" });
    setSentTo(email);
  };
  const create = async (ownPin: string, code: string, another = owner !== undefined) => {
    const r = await api.createStore({ request_id: requestId, ...fields, email, pin: ownPin, code, another, ...device, app_version: __APP_VERSION__ });
    if (r.result === "created") return await onConnected(r.device_token, r.store_name, { user: r.owner_id, pin: ownPin });
    setStores(r.stores);
    setStep("stores");
  };
  return {
    step,
    fields,
    busy,
    error,
    email,
    /** Код из письма — последним шагом. */
    mail,
    stores,
    /** Письмо отправлено ещё раз. */
    again,
    set: (key: keyof StoreFields, value: string) => {
      setError(null);
      setFields((f) => ({ ...f, [key]: value }));
    },
    back: () => {
      setError(null);
      setStep(step === "code" ? "pin" : "about");
    },
    /** Пароль ещё раз: на сервер не уходит. */
    repeat,
    setRepeat: (value: string) => {
      setError(null);
      setRepeat(value);
    },
    /** Письмо уходит уже здесь: пока владелец придумывает PIN-код, оно доходит. */
    aboutDone: () => {
      if (fields.password.length < PASSWORD_MIN) return setError(tr("app.password_short"));
      if (fields.password !== repeat) return setError(tr("settings.password_differs"));
      void run(async () => {
        if (mail && sentTo !== email) await letter();
        setStep("pin");
      });
    },
    pinDone: (value: string) => {
      setPin(value);
      if (mail) setStep("code");
      else void run(() => create(value, ""));
    },
    another: () => void run(() => create(pin, "", true)),
    codeDone: (code: string) => void run(() => create(pin, code)),
    resend: () =>
      void run(async () => {
        setAgain(false);
        await letter();
        setAgain(true);
      }),
  };
}

/** Забытый пароль: e-mail, затем код из письма и новый пароль. */
export function useRestorePassword(onDone: (email: string) => void) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const { busy, error, setError, run } = useStep();
  const to = email.trim();
  return {
    email,
    sent,
    busy,
    error,
    setEmail: (v: string) => {
      setError(null);
      setEmail(v);
    },
    back: () => {
      setError(null);
      setSent(false);
    },
    send: () =>
      void run(async () => {
        await api.emailCode({ email: to, purpose: "password" });
        setSent(true);
      }),
    save: (code: string, password: string, repeat: string) => {
      if (password.length < PASSWORD_MIN) return setError(tr("app.password_short"));
      if (password !== repeat) return setError(tr("settings.password_differs"));
      void run(async () => {
        await api.resetPassword({ email: to, code, new_password: password });
        onDone(to);
      });
    },
  };
}
