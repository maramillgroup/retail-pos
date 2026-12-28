import { prefs } from "../../app/prefs";
import { api, RequestError, type CheckInput } from "../../api/client";
import { afterPosted } from "./posted";

/**
 * Набранный чек сам уходит в «Отложенные», когда из кассы вышли, её заблокировали или сменили пользователя (замечания
 * 431, 432; ADR-0054) и когда программу закрыли (вопрос 118, ADR-0061). Отправляет сессия того, кто набрал. Нет связи —
 * чек ждёт следующего входа в кассу.
 *
 * Чек, который ещё набирают, и ждущие отправки хранятся на компьютере: закрытие окна, выход из программы и выключение
 * питания их не теряют. Сессия на диск не пишется — после запуска отправляет вошедший, имя и время остаются набравшего.
 */
type Waiting = { session: string | null; input: CheckInput; /** Номер чека с добавленным после оплаты — один при повторах. */ restId?: string };

let waiting: Waiting[] = restore();
let draft: CheckInput | null = null;
let sending: Promise<unknown> = Promise.resolve();
let refused: string | null = null;

function restore(): Waiting[] {
  try {
    const list = JSON.parse(prefs.posDraft() ?? "[]") as CheckInput[];
    return Array.isArray(list) ? list.filter((c) => c?.id && Array.isArray(c.lines)).map((input) => ({ session: null, input })) : [];
  } catch {
    return [];
  }
}

function save() {
  const list = [...waiting.map((w) => w.input), ...(draft ? [draft] : [])];
  prefs.savePosDraft(list.length ? JSON.stringify(list) : null);
}

const typed = (by: string, input: CheckInput): CheckInput => ({ ...input, typed_by: by, typed_at: new Date().toISOString() });

async function send(session: string | null) {
  for (const w of [...waiting]) {
    const first = w.session ?? session;
    // Чек прошлого запуска ждёт, пока кто-нибудь войдёт в кассу.
    if (!first) continue;
    const hold = async (s: string) => {
      try {
        await api.createCheck(s, w.input);
      } catch (e) {
        // Чек успели оплатить, а ответ потерялся: откладывается только добавленное после оплаты (замечание 1101).
        if (e instanceof RequestError && e.code === "already_posted") {
          const { rest } = afterPosted(w.input.lines, await api.posCheckNow(s, w.input.id));
          if (rest.length > 0) await api.createCheck(s, { ...w.input, id: (w.restId ??= crypto.randomUUID()), lines: rest, order_id: null });
          return;
        }
        // Количество уменьшили так, что скидка больше суммы строки, — чек важнее скидки.
        if (!(e instanceof RequestError && e.status === 422) || !w.input.lines.some((l) => l.discount > 0)) throw e;
        await api.createCheck(s, { ...w.input, lines: w.input.lines.map((l) => ({ ...l, discount: 0 })) });
      }
    };
    try {
      await hold(first).catch((e: unknown) => {
        if (session && session !== first && e instanceof RequestError && e.status === 401) return hold(session);
        throw e;
      });
    } catch (e) {
      // Нет связи, сессия закончилась или у вошедшего нет права продавать — чек ждёт следующего входа.
      if (!(e instanceof RequestError) || e.offline || e.status === 401 || e.status === 403 || e.status >= 500) continue;
      refused = e.message;
    }
    waiting = waiting.filter((x) => x !== w);
    save();
  }
}

/** Чек, который набирают сейчас (`null` — пустой): хранится на компьютере, пока его не оплатят или не отложат. */
export function keepDraft(by: string, input: CheckInput | null) {
  if (!draft && !input) return;
  draft = input && typed(by, input);
  save();
}

/** Есть ли чеки, которые ещё не в «Отложенных», или отказ сервера, о котором касса ещё не сказала. */
export function hasHeld(): boolean {
  return waiting.length > 0 || refused !== null;
}

/** Компьютер отвязали от магазина — чеки прежнего магазина больше некуда отложить. */
export function dropHeld() {
  waiting = [];
  draft = null;
  save();
}

/** Отложить чек после ухода из кассы; `after` — оплата этого чека, которая ещё идёт: прошла — откладывать нечего. */
export function holdLater(session: string, by: string, input: CheckInput, after: Promise<unknown> = Promise.resolve()) {
  waiting.push({ session, input: typed(by, input) });
  draft = null;
  save();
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
