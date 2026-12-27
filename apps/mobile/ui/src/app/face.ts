import { useEffect, useState } from "react";
import { api, type LoginResponse } from "@desktop/api/client";
import { tr } from "../i18n";
import { phonePlatform } from "./phone";

/**
 * Вход по Face ID или отпечатку (ADR-0096). Лицо сверяет сам телефон; серверу уходит только подпись одноразового
 * задания ключом, который телефон хранит у себя.
 */

const bytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const text = (data: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** На iPhone — «Face ID», на Android — «отпечаток или лицо». */
const apple = () => phonePlatform(navigator.userAgent) === "ios";
export const faceText = {
  title: () => tr(apple() ? "m.face_title" : "m.face_title_any"),
  enter: () => tr(apple() ? "m.face_enter" : "m.face_enter_any"),
  notYet: () => tr(apple() ? "m.face_not_yet" : "m.face_not_yet_any"),
  noKey: () => tr(apple() ? "m.face_no_key" : "m.face_no_key_any"),
};

/** Умеет ли телефон узнавать владельца. Без защищённого соединения и без блокировки экрана — нет. */
export function useFaceAvailable(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable().then(
      (yes) => live && setOn(yes),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return on;
}

/** Телефон не подтвердил: отменили, не узнал, ключа нет. */
export class FaceRefused extends Error {}

/** Вход; `null` — на этом телефоне Face ID ещё не включали. */
export async function faceLogin(device: string): Promise<LoginResponse | null> {
  const { challenge, credential_id } = await api.faceLoginStart(device);
  if (credential_id === null) return null;
  const key = await navigator.credentials
    .get({ publicKey: { challenge: bytes(challenge), allowCredentials: [{ type: "public-key", id: bytes(credential_id), transports: ["internal"] }], userVerification: "required", timeout: 60_000 } })
    .catch(() => null);
  if (!(key instanceof PublicKeyCredential)) throw new FaceRefused();
  const r = key.response as AuthenticatorAssertionResponse;
  return api.faceLogin(device, { authenticator_data: text(r.authenticatorData), client_data: text(r.clientDataJSON), signature: text(r.signature) });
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
}
