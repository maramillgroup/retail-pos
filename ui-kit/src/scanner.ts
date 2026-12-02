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

/** Слушает сканер на всём окне; поля ввода не перехватываются. */
export function useScanner(onScan: (code: string) => void, enabled = true) {
  const cb = useRef(onScan);
  useEffect(() => {
    cb.current = onScan;
  }, [onScan]);
  useEffect(() => {
    if (!enabled) return;
    const buf = new ScanBuffer();
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const code = buf.push(e.key, e.timeStamp || performance.now());
      if (code) {
        // Enter сканера не должен дойти до других обработчиков (например, «Войти» на клавиатуре PIN).
        e.preventDefault();
        e.stopImmediatePropagation();
        cb.current(code);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled]);
}
