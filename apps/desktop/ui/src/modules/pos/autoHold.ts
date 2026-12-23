import { api, RequestError, type CheckInput } from "../../api/client";

/**
 * Набранный чек сам уходит в «Отложенные», когда из кассы вышли, её заблокировали или сменили пользователя (замечания
 * 431, 432; ADR-0054). Отправляет сессия того, кто набрал. Нет связи — чек ждёт в памяти до следующего входа в кассу.
 */
let waiting: { session: string; input: CheckInput }[] = [];
let sending: Promise<unknown> = Promise.resolve();
let refused: string | null = null;

async function send(session: string | null) {
  const list = waiting;
  waiting = [];
  for (const w of list) {
    const hold = async (s: string) => {
      try {
        await api.createCheck(s, w.input);
      } catch (e) {
        // Количество уменьшили так, что скидка больше суммы строки, — чек важнее скидки.
        if (!(e instanceof RequestError && e.status === 422) || !w.input.lines.some((l) => l.discount > 0)) throw e;
        await api.createCheck(s, { ...w.input, lines: w.input.lines.map((l) => ({ ...l, discount: 0 })) });
      }
    };
    try {
      await hold(w.session).catch((e: unknown) => {
        if (session && e instanceof RequestError && e.status === 401) return hold(session);
        throw e;
      });
    } catch (e) {
      if (e instanceof RequestError && !e.offline && e.status !== 401 && e.status < 500) refused = e.message;
      else waiting.push(w);
    }
  }
}

/** Отложить чек после ухода из кассы; `after` — оплата этого чека, которая ещё идёт: прошла — откладывать нечего. */
export function holdLater(session: string, input: CheckInput, after: Promise<unknown> = Promise.resolve()) {
  waiting.push({ session, input });
  sending = Promise.allSettled([sending, after]).then(() => send(null));
}

/** Перед загрузкой кассы: дождаться отложенных чеков. Возвращает, почему сервер не принял чек. */
export async function flushHeld(session: string): Promise<string | null> {
  sending = sending.then(() => send(session));
  await sending;
  const text = refused;
  refused = null;
  return text;
}
