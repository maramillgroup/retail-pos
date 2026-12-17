import { useEffect, useId, useRef, useState } from "react";

/** «дд.мм.гггг» → «гггг-мм-дд»; пусто — `""`; неверная дата (35.13.2026) — `null`. */
export function parseDmy(text: string): string | null {
  const t = text.trim();
  if (!t) return "";
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** «гггг-мм-дд» → «дд.мм.гггг». */
export function dmy(iso: string): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

const iso = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
const at = (s: string) => new Date(`${s}T00:00:00Z`);
const add = (s: string, days: number) => {
  const d = at(s);
  d.setUTCDate(d.getUTCDate() + days);
  return iso(d);
};

/** Быстрые периоды (ADR-0031 п. 8) — одинаковые во всех списках. Неделя — 7 дней по сегодня. */
export function quickPeriods(today: string): [string, string, string][] {
  const t = at(today);
  const monthStart = iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1)));
  const prevStart = iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1)));
  const prevEnd = iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0)));
  return [
    ["Сегодня", today, today],
    ["Вчера", add(today, -1), add(today, -1)],
    ["Неделя", add(today, -6), today],
    ["Месяц", monthStart, today],
    ["Прошлый месяц", prevStart, prevEnd],
  ];
}

/** Ошибка периода для подписи у полей: неверная дата или «с» позже «по». */
export function periodError(from: string, to: string): string | null {
  const f = parseDmy(from);
  const t = parseDmy(to);
  if (f === null || t === null) return "Дата — в виде дд.мм.гггг, например 05.12.2026";
  if (f && t && f > t) return "Дата «с» позже даты «по»";
  return null;
}

const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];

/**
 * Период в панели фильтров (замечание 17 к сборке b1.1, ADR-0031 п. 8): поля «с» и «по» (дд.мм.гггг), календарь,
 * быстрые периоды; неверная дата и «с» позже «по» — красным у поля с подсказкой. Один компонент для всех списков.
 */
export function PeriodField({
  from,
  to,
  today,
  onChange,
}: {
  from: string;
  to: string;
  /** Сегодня, «гггг-мм-дд». */
  today: string;
  onChange: (p: { from: string; to: string }) => void;
}) {
  const id = useId();
  const [cal, setCal] = useState<"from" | "to" | null>(null);
  const error = periodError(from, to);
  const badFrom = parseDmy(from) === null || (error !== null && error.startsWith("Дата «с»"));
  const badTo = parseDmy(to) === null || (error !== null && error.startsWith("Дата «с»"));
  const field = (which: "from" | "to") => {
    const value = which === "from" ? from : to;
    const bad = which === "from" ? badFrom : badTo;
    return (
      <span className="uk-period__box">
        <input
          id={which === "from" ? id : undefined}
          className="uk-fp__input"
          inputMode="numeric"
          placeholder="дд.мм.гггг"
          aria-label={which === "from" ? "Период с" : "Период по"}
          aria-invalid={bad || undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          value={value}
          onChange={(e) => onChange(which === "from" ? { from: e.target.value, to } : { from, to: e.target.value })}
        />
        <button type="button" className="uk-period__cal" aria-label={which === "from" ? "Календарь: с" : "Календарь: по"} aria-expanded={cal === which} onClick={() => setCal(cal === which ? null : which)}>
          ▦
        </button>
        {cal === which && (
          <Calendar
            value={parseDmy(value) || today}
            today={today}
            onPick={(d) => {
              setCal(null);
              onChange(which === "from" ? { from: dmy(d), to } : { from, to: dmy(d) });
            }}
            onClose={() => setCal(null)}
          />
        )}
      </span>
    );
  };
  return (
    <div className="uk-period">
      <div className="uk-fp__pair">
        {field("from")}
        {field("to")}
      </div>
      {error && (
        <span className="uk-period__err" id={`${id}-err`} role="alert">
          {error}
        </span>
      )}
      <div className="uk-period__quick" role="group" aria-label="Быстрый период">
        {quickPeriods(today).map(([label, f, t]) => (
          <button key={label} type="button" className="uk-period__chip" aria-pressed={dmy(f) === from && dmy(t) === to} onClick={() => onChange({ from: dmy(f), to: dmy(t) })}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Calendar({ value, today, onPick, onClose }: { value: string; today: string; onPick: (iso: string) => void; onClose: () => void }) {
  const [month, setMonth] = useState(() => value.slice(0, 7));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (!box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".uk-period__cal")) onClose();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc, true);
    };
  }, [onClose]);
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // понедельник — первый
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => iso(new Date(Date.UTC(y, m - 1, i + 1))))];
  const shift = (n: number) => setMonth(iso(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7));
  return (
    <div ref={box} className="uk-cal" role="dialog" aria-label={`${MONTHS[m - 1]} ${y}`}>
      <div className="uk-cal__head">
        <button type="button" aria-label="Предыдущий месяц" onClick={() => shift(-1)}>
          ‹
        </button>
        <b>
          {MONTHS[m - 1]} {y}
        </b>
        <button type="button" aria-label="Следующий месяц" onClick={() => shift(1)}>
          ›
        </button>
      </div>
      <div className="uk-cal__grid">
        {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((d) => (
          <span key={d} className="uk-cal__dow">
            {d}
          </span>
        ))}
        {cells.map((d, i) =>
          d ? (
            <button key={d} type="button" className="uk-cal__day" aria-pressed={d === value} aria-current={d === today ? "date" : undefined} onClick={() => onPick(d)}>
              {Number(d.slice(8))}
            </button>
          ) : (
            <span key={`e${i}`} />
          ),
        )}
      </div>
    </div>
  );
}
