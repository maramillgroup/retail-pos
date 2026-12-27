import { useCallback, useEffect, useRef, useState } from "react";
import { PIN_FREE, PIN_LENGTH, usePinFree } from "@retail/ui-kit";
import { api } from "@desktop/api/client";
import { failText, useEnv } from "../app/env";
import { FaceRefused, faceEnable, faceText } from "../app/face";
import { tr } from "../i18n";
import { PinDots, PinPad } from "./Pin";
import { Btn, Failed, Sheet } from "./parts";

/** Включить вход по Face ID: свой PIN-код (`known` — только что введён при входе), затем подтверждение телефона. */
export function FaceSheet({ known, onDone, onClose }: { known: string | null; onDone: () => void; onClose: () => void }) {
  const env = useEnv();
  const free = usePinFree();
  const [pin, setPin] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = useCallback(
    async (code: string) => {
      setBusy(true);
      setError(null);
      try {
        setChallenge((await api.faceStart(env.session, code)).challenge);
      } catch (e) {
        setError(failText(env, e, tr("kit.do_failed")));
      } finally {
        setPin("");
        setBusy(false);
      }
    },
    [env],
  );
  const given = free ? PIN_FREE : known;
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || given === null) return;
    asked.current = true;
    void start(given);
  }, [given, start]);
  const enable = async () => {
    if (challenge === null) return;
    setBusy(true);
    setError(null);
    try {
      await faceEnable(env.session, challenge, { name: env.me.display_name, store: env.me.store_name });
      onDone();
    } catch (e) {
      setError(e instanceof FaceRefused ? faceText.noKey() : failText(env, e, tr("kit.do_failed")));
      setBusy(false);
    }
  };
  const type = (v: string) => {
    setPin(v);
    setError(null);
    if (v.length === PIN_LENGTH) void start(v);
  };
  return (
    <Sheet title={faceText.title()} hold onClose={onClose}>
      <p className="m-note">{tr(challenge === null && given === null ? "m.face_pin" : "m.face_text")}</p>
      {error && <Failed text={error} />}
      {challenge === null && (given === null || error !== null) ? (
        <>
          <PinDots value={pin} bad={error !== null} />
          <PinPad value={pin} onChange={type} disabled={busy} />
        </>
      ) : (
        <>
          <Btn kind="main" disabled={busy || challenge === null} onClick={() => void enable()}>
            {tr("m.face_on")}
          </Btn>
          <Btn onClick={onClose}>{tr("m.face_later")}</Btn>
        </>
      )}
    </Sheet>
  );
}
