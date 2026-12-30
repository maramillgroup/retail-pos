/**
 * Документ проводят, отменяют или удаляют, а компьютер, где его меняли последним, пропал со связи и мог передать не всё
 * (ADR-0137): сервер отвечает вопросом `unsent`. Вопрос один на все экраны — его показывает оболочка (`UnsentAsk`).
 */
type Asker = (text: string) => Promise<boolean>;

let asker: Asker | null = null;

export function setUnsentAsker(a: Asker | null): void {
  asker = a;
}

/** Согласие помнится: подтверждение по Face ID одноразовое, и действие повторяют с новым — второй раз не спрашиваем. */
const agreed = new Map<string, number>();
const REMEMBER_MS = 5 * 60_000;

/** `null` — сотрудник отказался. `isQuestion` — ответ сервера с этим вопросом. */
export async function askingUnsent<T>(id: string, send: (query: string) => Promise<T>, isQuestion: (e: unknown) => string | null): Promise<T | null> {
  const anyway = () => send("?anyway=true");
  if (Date.now() - (agreed.get(id) ?? 0) < REMEMBER_MS) return anyway();
  try {
    return await send("");
  } catch (e) {
    const text = isQuestion(e);
    if (text === null || !asker) throw e;
    if (!(await asker(text))) return null;
    agreed.set(id, Date.now());
    return anyway();
  }
}
