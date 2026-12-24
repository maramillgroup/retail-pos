import { useEffect, useRef } from "react";

/**
 * Сканер штрихкодов в режиме клавиатуры (ТЗ 3.5): символы приходят быстрее человека
 * (меньше `maxGapMs` между нажатиями) и заканчиваются Enter.
 */
export class ScanBuffer {
  private chars = "";
  private last = 0;
  constructor(
    private readonly maxGapMs = 50,
    private readonly minLength = 4,
  ) {}

  /** Возвращает код, если нажатие Enter завершило быстрый ввод, иначе null. */
  push(key: string, at: number): string | null {
    if (key === "Enter") {
      const code = this.chars;
      this.chars = "";
      return code.length >= this.minLength ? code : null;
    }
    if (key.length !== 1) return null;
    if (at - this.last > this.maxGapMs) this.chars = "";
    this.chars += key;
    this.last = at;
    return null;
  }
}

/**
 * Слушает сканер на всём окне; поля ввода не перехватываются. `accept` — берёт ли этот обработчик код: если нет, скан не перехватывается и достаётся другим (общий сканер окна
 * уступает сканерам документов, этикеток и окон подтверждения). `minLength` — самый короткий код: метка места «LA2» — 3 знака.
 */
export function useScanner(onScan: (code: string) => void, enabled = true, accept?: (code: string) => boolean, minLength = 4) {
  const take = useRef(accept);
  take.current = accept;
  const cb = useRef(onScan);
  useEffect(() => {
    cb.current = onScan;
  }, [onScan]);
  useEffect(() => {
    if (!enabled) return;
    const buf = new ScanBuffer(50, minLength);
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      // Набор в поле (поиск, фильтры, панель правки) — не скан (ADR-0027 п. 6).
      // Поле PIN-кода — исключение: курсор в нём стоит сразу, а бейдж подтверждает сканом (ТЗ 4.3).
      const pin = t?.dataset?.scan === "badge";
      if (t && !pin && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const code = buf.push(e.key, e.timeStamp || performance.now());
      // Четыре знака в поле PIN-кода — сам PIN-код, набранный быстро, а не бейдж.
      if (code && !(pin && code.length <= 4) && (!take.current || take.current(code))) {
        // Enter сканера не должен дойти до других обработчиков (например, «Войти» на клавиатуре PIN).
        e.preventDefault();
        e.stopImmediatePropagation();
        cb.current(code);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled, minLength]);
}
