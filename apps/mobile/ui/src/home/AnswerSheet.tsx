import { useEffect, useState } from "react";
import { formatMoney } from "@retail/ui-kit";
import { api, type AskView } from "@desktop/api/client";
import { failText, useEnv } from "../app/env";
import { tr } from "../i18n";
import { PinSheet } from "../ui/Pin";
import { Btn, Failed, Loading, Sheet } from "../ui/parts";

const hhmm = (at: string) => new Date(at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

/** Почему ответить уже нельзя. */
function ended(v: AskView): string | null {
  switch (v.status) {
    case "waiting":
      return null;
    case "allowed":
      return tr("ask.allowed_by", { name: v.decided_by ?? "" });
    case "refused":
      return tr("ask.refused_by", { name: v.decided_by ?? "" });
    case "cancelled":
      return tr("m.ask_cancelled");
    default:
      return tr("m.ask_late");
  }
}

/** Просят разрешение: кто, что и на какую сумму. Разрешают со своим PIN-кодом, бейджем или Face ID (ADR-0121). */
export function AnswerSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const env = useEnv();
  const { session } = env;
  const [view, setView] = useState<AskView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState(false);
  const waiting = view === null || view.status === "waiting";
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const load = () =>
      api
        .askView(session, id)
        .then((v) => {
          if (!live) return;
          setView(v);
          setError(null);
        })
        .catch((e: unknown) => live && setError(failText(env, e, tr("kit.do_failed"))));
    void load();
    // Ответил другой или запрос отменили — кнопки больше не нужны.
    const t = window.setInterval(() => void load(), 5000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, session, waiting]);
  const answered = (allow: boolean) => {
    env.toast(tr(allow ? "m.ask_allowed" : "m.ask_refused"));
    onClose();
  };
  if (pin && view && waiting)
    return (
      <PinSheet
        title={tr("m.ask_title", { what: view.title })}
        right={view.permission}
        own
        onConfirm={async (by) => {
          await api.askAnswer(session, id, true, by);
          answered(true);
        }}
        onClose={() => setPin(false)}
      />
    );
  const over = view && ended(view);
  return (
    <Sheet title={view ? tr("m.ask_title", { what: view.title }) : tr("ask.title")} onClose={onClose}>
      {!view && !error && <Loading />}
      {view && (
        <dl className="m-ask">
          <div>
            <dt>
              {tr("m.ask_who", { name: view.asked_by })}
              <small>
                {view.device}, {hhmm(view.asked_at)}
              </small>
            </dt>
            <dd>{view.amount !== null && formatMoney(view.amount)}</dd>
          </div>
          {view.lines.map((l, i) => (
            <div key={i}>
              <dt>{l.label}</dt>
              <dd>{l.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {error && <Failed text={error} />}
      {over && <p className="m-note">{over}</p>}
      {view && !over && (
        <>
          <Btn kind="main" disabled={busy} onClick={() => setPin(true)}>
            {tr("m.ask_allow")}
          </Btn>
          <Btn
            kind="soft"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              api
                .askAnswer(session, id, false, null)
                .then(() => answered(false))
                .catch((e: unknown) => {
                  setError(failText(env, e, tr("kit.do_failed")));
                  setBusy(false);
                });
            }}
          >
            {tr("m.ask_refuse")}
          </Btn>
        </>
      )}
      {over && <Btn onClick={onClose}>{tr("kit.close")}</Btn>}
    </Sheet>
  );
}
