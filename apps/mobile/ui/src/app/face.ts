import { useEffect, useMemo, useState } from "react";
import type { FaceConfirm } from "@retail/ui-kit";
import { api, type LoginResponse } from "@desktop/api/client";
import { tr } from "../i18n";
import { phonePlatform } from "./phone";

/**
 * Вход и подтверждение операций по Face ID или отпечатку (ADR-0096). Лицо сверяет сам телефон; серверу уходит только подпись одноразового
 * задания ключом, который телефон хранит у себя.
 */

const bytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const text = (data: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** На iPhone — «Face ID», на Android — отпечаток: лицо большинство телефонов браузеру не даёт (замечание 968). */
const apple = () => phonePlatform(navigator.userAgent) === "ios";
export const faceIcon = () => (apple() ? "face" : "finger");
export const faceText = {
  title: () => tr(apple() ? "m.face_title" : "m.face_title_any"),
  name: () => tr(apple() ? "m.face_name" : "m.face_name_any"),
  enter: () => tr(apple() ? "m.face_enter" : "m.face_enter_any"),
  orPin: () => tr(apple() ? "m.face_or_pin" : "m.face_or_pin_any"),
  notYet: () => tr(apple() ? "m.face_not_yet" : "m.face_not_yet_any"),
  confirm: () => tr(apple() ? "m.face_confirm" : "m.face_confirm_any"),
  absent: () => tr(apple() ? "m.face_absent" : "m.face_absent_any"),
  noKey: () => tr(apple() ? "m.face_no_key" : "m.face_no_key_any"),
};

/**
 * Умеет ли телефон узнавать владельца; `null` — ещё не ответил. Без защищённого соединения и без блокировки экрана — нет.
 * Вернулись из настроек телефона — спрашиваем снова.
 */
export function useFaceAvailable(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const ask = async () => {
      const yes = await (window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable() ?? Promise.resolve(false)).catch(() => false);
      if (live) setOn(yes);
    };
    const back = () => {
      if (document.visibilityState === "visible") void ask();
    };
    void ask();
    document.addEventListener("visibilitychange", back);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", back);
    };
  }, []);
  return on;
}

/** Телефон не подтвердил: отменили, не узнал, ключа нет. */
export class FaceRefused extends Error {}

/** Ответ телефона на задание сервера. */
async function answer({ challenge, credential_id }: { challenge: string; credential_id: string | null }, signal?: AbortSignal) {
  if (credential_id === null) throw new FaceRefused();
  const key = await navigator.credentials
    .get({ signal, publicKey: { challenge: bytes(challenge), allowCredentials: [{ type: "public-key", id: bytes(credential_id), transports: ["internal"] }], userVerification: "required", timeout: 60_000 } })
    .catch(() => null);
  if (!(key instanceof PublicKeyCredential)) throw new FaceRefused();
  const r = key.response as AuthenticatorAssertionResponse;
  return { authenticator_data: text(r.authenticatorData), client_data: text(r.clientDataJSON), signature: text(r.signature) };
}

/** Вход; `null` — на этом телефоне Face ID ещё не включали. `signal` — ждать телефон больше незачем: входят иначе. */
export async function faceLogin(device: string, signal: AbortSignal): Promise<LoginResponse | null> {
  const start = await api.faceLoginStart(device);
  return start.credential_id === null ? null : api.faceLogin(device, await answer(start, signal));
}

const CHANGED = "retail:face";
/** Face ID включили или выключили — кнопка в окнах подтверждения появляется или пропадает сразу. */
export const faceChanged = () => window.dispatchEvent(new Event(CHANGED));

/** Подтверждение операций: `null` — телефон не узнаёт владельца или Face ID на нём не включён. */
export function useFaceConfirm(session: string | null): FaceConfirm | null {
  const can = useFaceAvailable();
  const [user, setUser] = useState<string | null>(null);
  useEffect(() => {
    if (!can || !session) return;
    let live = true;
    const load = () => void api.faceStatus(session).then((s) => live && setUser(s.user_id), () => undefined);
    load();
    window.addEventListener(CHANGED, load);
    return () => {
      live = false;
      window.removeEventListener(CHANGED, load);
    };
  }, [can, session]);
  return useMemo(
    () =>
      user && session
        ? {
            user,
            label: faceText.confirm(),
            icon: faceIcon(),
            ask: async (signal) => {
              const signed = await answer(await api.faceConfirmStart(session), signal).catch((e: unknown) => {
                throw e instanceof FaceRefused ? new FaceRefused(tr("m.face_not_confirmed")) : e;
              });
              return (await api.faceConfirm(session, signed)).code;
            },
          }
        : null,
    [user, session],
  );
}

/** Создать ключ на телефоне и передать серверу его открытую часть. Вызывать прямо из нажатия: иначе Safari откажет. */
export async function faceEnable(session: string, challenge: string, person: { name: string; store: string }): Promise<void> {
  const key = await navigator.credentials
    .create({
      publicKey: {
        challenge: bytes(challenge),
        rp: { name: person.store },
        // Метка ключа — своя у каждого включения: ключ второго телефона того же человека не затрёт этот в связке ключей.
        user: { id: crypto.getRandomValues(new Uint8Array(32)), name: person.name, displayName: person.name },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "preferred" },
        attestation: "none",
        timeout: 60_000,
      },
    })
    .catch(() => null);
  if (!(key instanceof PublicKeyCredential)) throw new FaceRefused();
  const r = key.response as AuthenticatorAttestationResponse;
  const open = r.getPublicKey();
  if (!open) throw new FaceRefused();
  await api.faceEnable(session, { credential_id: text(key.rawId), public_key: text(open), client_data: text(r.clientDataJSON) });
  faceChanged();
}
