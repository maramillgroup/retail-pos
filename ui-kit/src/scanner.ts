import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { latinText } from "./i18n/layout";

/** Клавиша с цифрой или знаком → что она набирает в английской раскладке. */
const US_KEYS: Record<string, string> = { Minus: "-", Equal: "=", Period: ".", Comma: ",", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Backquote: "`" };

/**
 * Знак кода по нажатию сканера при любой раскладке (замечание 468): сканер — клавиатура, и в русской раскладке метка
 * «LA1-1» приходит как «ДФ1-1», а в казахской вместо цифр приходят буквы. Коды программы — латиница и цифры, поэтому
 * другой знак берётся по самой клавише, а если система её не сообщила — по русской раскладке.
 */
export function scanChar(e: { key: string; code?: string; shiftKey?: boolean }): string {
  const { key, code = "" } = e;
  if (key.length !== 1 || /[A-Za-z0-9-]/.test(key)) return key;
  if (/^Key[A-Z]$/.test(code)) return key === key.toLowerCase() ? code[3].toLowerCase() : code[3];
  if (!e.shiftKey) {
    if (/^Digit\d$/.test(code)) return code[5];
    if (US_KEYS[code]) return US_KEYS[code];
  }
  return latinText(key);
}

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

/** Экран, который сейчас ждёт код. `says` — что он ответил на последний: «+1 · 38». */
export interface ScanTarget {
  id: number;
  says: string | null;
}
interface Waiting extends ScanTarget {
  take: (code: string) => boolean;
}
let waiting: Waiting[] = [];
let lastId = 0;
const watchers = new Set<() => void>();
const changed = (next: Waiting[]) => {
  waiting = next;
  watchers.forEach((w) => w());
};
const watch = (w: () => void) => {
  watchers.add(w);
  return () => {
    watchers.delete(w);
  };
};

/** Кто ждёт код — для камеры телефона: она заменяет сканер на любом экране, который его слушает. */
export const useScanTarget = (): ScanTarget | null => useSyncExternalStore(watch, () => waiting[0] ?? null);

/** Код с камеры — тому же обработчику, что и код сканера. */
export const sendScan = (code: string): boolean => waiting.some((w) => w.take(code));

/** Код бейджа с камеры — окну, которое ждёт подтверждения: оно открыто последним, экран под ним кода не получает. */
export const sendBadge = (code: string): boolean => [...waiting].reverse().some((w) => w.take(code));

/** Экран закрыт блокировкой телефона, но не убран (ADR-0139): коды он не берёт — они достаются экрану входа. */
export const CoveredContext = createContext(false);

/**
 * Слушает сканер на всём окне; поля ввода не перехватываются. `accept` — берёт ли этот обработчик код: если нет, скан не перехватывается и достаётся другим (общий сканер окна
 * уступает сканерам документов, этикеток и окон подтверждения). `minLength` — самый короткий код: метка места «LA2» — 3 знака.
 * `says` — ответ экрана на код, его показывает камера телефона.
 */
export function useScanner(onScan: (code: string) => void, enabled = true, accept?: (code: string) => boolean, minLength = 3, says: string | null = null) {
  // Не `enabled`: снова подписавшись, экран встал бы впереди своего же окна подтверждения.
  const covered = useRef(false);
  covered.current = useContext(CoveredContext);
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
      if (covered.current) return;
      const t = e.target as HTMLElement | null;
      // Набор в поле (поиск, фильтры, панель правки) — не скан (ADR-0027 п. 6).
      // Поле PIN-кода — исключение: курсор в нём стоит сразу, а бейдж подтверждает сканом (ТЗ 4.3).
      const pin = t?.dataset?.scan === "badge";
      if (t && !pin && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const code = buf.push(scanChar(e), e.timeStamp || performance.now());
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
  const own = useRef(0);
  useEffect(() => {
    // Общий сканер окна (`accept`) — не экран, который ждёт код.
    if (!enabled || take.current) return;
    const id = (own.current = ++lastId);
    const deliver = (code: string) => {
      if (covered.current || code.length < minLength) return false;
      cb.current(code);
      return true;
    };
    changed([...waiting, { id, says: null, take: deliver }]);
    return () => changed(waiting.filter((w) => w.id !== id));
  }, [enabled, minLength]);
  useEffect(() => {
    if (enabled) changed(waiting.map((w) => (w.id === own.current ? { ...w, says } : w)));
  }, [enabled, says]);
}
