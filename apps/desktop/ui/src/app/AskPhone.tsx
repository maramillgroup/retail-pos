import { useCallback, useEffect, useRef, useState } from "react";
import { Button, PosButton, PosModal, PosNote, PosRow, formatMoney } from "@retail/ui-kit";
import { RequestError, api, type AskView } from "../api/client";
import { tr } from "../i18n";
import type { AskAbout } from "./security";

/** Как часто спрашивать ответ: его ждут, стоя у кассы. */
const EVERY_MS = 2000;

const hhmm = (at: string) => new Date(at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
const failed = (e: unknown) => (e instanceof RequestError && !e.offline ? e.message : tr("ask.offline"));

const send = (about: AskAbout, permission: string) =>
  api.ask(about.session, { id: crypto.randomUUID(), permission, title: about.title, lines: about.lines, amount: about.amount, percent_bp: about.percent_bp });

/** «Отправить запрос на телефон» под полем PIN-кода (ADR-0121). */
export function AskSend({ about, right, onSent }: { about: AskAbout; right: string; onSent: (v: AskView) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button
        variant="secondary"
        size="lg"
        block
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          send(about, right)
            .then(onSent)
            .catch((e: unknown) => {
              setError(failed(e));
              setBusy(false);
            });
        }}
      >
        {tr("ask.send")}
      </Button>
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

/** Запрос отправлен: ждём первый ответ. Разрешили — действие выполняется само. */
export function AskWait({ about, first, onAgain, onAllowed, onClose }: { about: AskAbout; first: AskView; onAgain: (v: AskView) => void; onAllowed: (id: string) => Promise<void>; onClose: () => void }) {
  const [view, setView] = useState(first);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { session } = about;
  const done = useRef(false);
  const allowed = useRef(onAllowed);
  allowed.current = onAllowed;
  const waiting = view.status === "waiting";
  useEffect(() => {
    setView(first);
    done.current = false;
  }, [first]);
  const run = useCallback((id: string) => {
    if (done.current) return;
    done.current = true;
    setError(null);
    allowed.current(id).catch((e: unknown) => {
      // Связь прервалась — ответ ещё действует, повторить можно той же кнопкой.
      done.current = false;
      setError(e instanceof Error ? e.message : tr("kit.do_failed"));
    });
  }, []);
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const t = window.setInterval(() => {
      api
        .askView(session, first.id)
        .then((v) => {
          if (!live) return;
          setError(null);
          setView(v);
          if (v.status === "allowed") run(v.id);
        })
        .catch((e: unknown) => live && setError(failed(e)));
    }, EVERY_MS);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [waiting, session, first.id, run]);
  // Окно закрыли, пока ждали, — отвечать уже не на что.
  const open = useRef(waiting);
  open.current = waiting;
  useEffect(
    () => () => {
      if (open.current) void api.askCancel(session, first.id).catch(() => undefined);
    },
    [session, first.id],
  );
  const again = () => {
    setBusy(true);
    send(about, first.permission)
      .then(onAgain)
      .catch((e: unknown) => setError(failed(e)))
      .finally(() => setBusy(false));
  };
  const refused = view.status === "refused";
  const [head, note] =
    view.status === "allowed"
      ? [tr("ask.allowed_by", { name: view.decided_by ?? "" }), ""]
      : refused
        ? [tr("ask.refused_by", { name: view.decided_by ?? "" }), tr("ask.answer_at", { at: hhmm(view.decided_at ?? view.asked_at) })]
        : waiting
          ? [tr("ask.waiting"), tr("ask.sent_to", { at: hhmm(view.asked_at), names: view.to.join(", ") })]
          : [tr("ask.nobody"), tr("ask.waited")];
  return (
    <PosModal alone title={tr(refused ? "ask.refused" : "ask.title")} width={480} onClose={onClose}>
      <PosRow label={about.title} value={about.amount === null ? "" : formatMoney(about.amount)} strong />
      <div role="status">
        <PosNote>
          <b>{head}</b>
          {note && <br />}
          {note}
        </PosNote>
      </div>
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
      {view.status === "allowed" ? (
        error && (
          <PosButton kind="go" onClick={() => run(view.id)}>
            {tr("kit.retry")}
          </PosButton>
        )
      ) : (
        <>
          <PosButton kind="go" onClick={about.without?.run ?? onClose}>
            {about.without?.label ?? tr(waiting ? "ask.cancel" : "kit.close")}
          </PosButton>
          {waiting && about.without && (
            <PosButton kind="soft" onClick={onClose}>
              {tr("ask.cancel")}
            </PosButton>
          )}
          {!waiting && !refused && (
            <PosButton kind="soft" disabled={busy} onClick={again}>
              {tr("ask.again")}
            </PosButton>
          )}
        </>
      )}
    </PosModal>
  );
}
