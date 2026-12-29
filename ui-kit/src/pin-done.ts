import { useEffect, useRef } from "react";
import { PIN_LENGTH } from "./pin";

/** Пауза после последней клавиши: сканер бейджа набирает быстрее, и его код за PIN-код не принимается. */
const SETTLE_MS = 80;

/**
 * Четвёртая цифра PIN-кода выполняет действие сама, без кнопки (ADR-0118). Скан бейджа при курсоре в поле PIN-кода тоже
 * печатает цифры: пока клавиши идут подряд, действие ждёт, а целый код забирает `useScanner` и очищает поле.
 */
export function usePinDone(pin: string, done: () => void, enabled = true) {
  const act = useRef(done);
  act.current = done;
  const full = enabled && pin.length === PIN_LENGTH;
  useEffect(() => {
    if (!full) return;
    let timer = window.setTimeout(() => act.current(), SETTLE_MS);
    const more = (e: KeyboardEvent) => {
      window.clearTimeout(timer);
      // Enter отправляет само поле.
      if (e.key !== "Enter") timer = window.setTimeout(() => act.current(), SETTLE_MS);
    };
    window.addEventListener("keydown", more, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", more, true);
    };
  }, [full, pin]);
}
