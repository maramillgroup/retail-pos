import { useEffect, useId, useRef, useState } from "react";
import { Pill } from "./buttons";
import { Icon } from "./icons";
import { tr } from "./i18n";

/** Учётные даты — с 2000 года; дата рождения задаёт свой нижний год. */
const MIN_YEAR = 2000;

/** «дд.мм.гггг» → «гггг-мм-дд»; пусто — `""`; неверная дата (35.13.2026) — `null`. */
export function parseDmy(text: string, minYear = MIN_YEAR): string | null {
  const p = splitDate(text);
  if (p === "") return "";
  if (!p || dateProblem(p, minYear)) return null;
  const [d, mo, y] = p;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Дата, как её набирают (замечание 27 к b1.2): «1.12.26», «01/12/2026», «1-12-2026», «17122026», «171226».
 * Год из двух цифр — 20xx. Пусто — `""`, не похоже на дату — `null`.
 */
function splitDate(text: string): [number, number, number] | "" | null {
  const t = text.trim();
  if (!t) return "";
  const m = /^(\d{1,2})[./\-\s](\d{1,2})[./\-\s](\d{2}|\d{4})$/.exec(t) ?? /^(\d{2})(\d{2})(\d{4}|\d{2})$/.exec(t);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return [Number(m[1]), Number(m[2]), y];
}

function dateProblem([d, mo, y]: [number, number, number], minYear: number): string | null {
  if (y < minYear || y > 2100) return tr("kit.year_range", { from: minYear });
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return tr("kit.no_such_date");
  return null;
}

/** Текст ошибки даты для подписи у поля; верная дата или пусто — `null`. */
export function dateError(text: string, minYear = MIN_YEAR): string | null {
  const p = splitDate(text);
  if (p === "") return null;
  if (!p) return tr("kit.enter_date_example");
  return dateProblem(p, minYear);
}

/** Набранная дата → «дд.мм.гггг» (при уходе из поля); неверную оставляет как есть. */
export function normalizeDate(text: string, minYear = MIN_YEAR): string {
  const iso = parseDmy(text, minYear);
  return iso ? dmy(iso) : text;
}

/**
 * Маска даты при наборе: цифры сами раскладываются в «дд.мм.гггг», лишние не принимаются (замечание 365):
 * «32132026» → «32.13.2026» — и ошибка у поля, а не тихо принятый текст.
 */
export function maskDate(text: string): string {
  // Только цифры и точки маски (после дня и месяца); «1.12.26» с точками сотрудника — как набрано.
  if (!/^[\d.]*$/.test(text) || [...text].some((c, i) => c === "." && i !== 2 && i !== 5)) return text;
  const d = text.replace(/\D/g, "").slice(0, 8);
  if (d.length > 4) return `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4)}`;
  if (d.length > 2) return `${d.slice(0, 2)}.${d.slice(2)}`;
  return d;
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
    [tr("kit.today"), today, today],
    [tr("kit.yesterday"), add(today, -1), add(today, -1)],
    [tr("kit.week"), add(today, -6), today],
    [tr("kit.month"), monthStart, today],
    [tr("kit.last_month"), prevStart, prevEnd],
  ];
}

/** Ошибка периода для подписи у полей: неверная дата или «с» позже «по». */
export function periodError(from: string, to: string, today?: string): string | null {
  const f = parseDmy(from);
  const t = parseDmy(to);
  if (f === null || t === null) return dateError(f === null ? from : to);
  if (f && t && f > t) return tr("kit.from_after_to");
  // Учёт только за прошедшие дни: будущая дата — ошибка (замечание 167).
  if (today && ((f && f > today) || (t && t > today))) return tr("kit.date_future");
  return null;
}

const MONTHS = [tr("kit.month_1_cap"), tr("kit.month_2_cap"), tr("kit.month_3_cap"), tr("kit.month_4_cap"), tr("kit.month_5_cap"), tr("kit.month_6_cap"), tr("kit.month_7_cap"), tr("kit.month_8_cap"), tr("kit.month_9_cap"), tr("kit.month_10_cap"), tr("kit.month_11_cap"), tr("kit.month_12_cap")];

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
  const error = periodError(from, to, today);
  const late = (v: string) => (parseDmy(v) ?? "") > today;
  const badFrom = parseDmy(from) === null || (error !== null && error.startsWith(tr("kit.date_from"))) || late(from);
  const badTo = parseDmy(to) === null || (error !== null && error.startsWith(tr("kit.date_from"))) || late(to);
  const field = (which: "from" | "to") => {
    const value = which === "from" ? from : to;
    const bad = which === "from" ? badFrom : badTo;
    return (
      <span className="uk-period__box">
        <input
          id={which === "from" ? id : undefined}
          className="uk-fp__input"
          inputMode="numeric"
          placeholder={tr("kit.date_mask")}
          aria-label={which === "from" ? tr("kit.period_from") : tr("kit.period_to")}
          aria-invalid={bad || undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          value={value}
          onChange={(e) => onChange(which === "from" ? { from: maskDate(e.target.value), to } : { from, to: maskDate(e.target.value) })}
        />
        <button type="button" className="uk-period__cal" aria-label={which === "from" ? tr("kit.calendar_from") : tr("kit.calendar_to")} aria-expanded={cal === which} onClick={() => setCal(cal === which ? null : which)}>
          <Icon name="calendar" size={18} strokeWidth={1.8} />
        </button>
        {cal === which && (
          <Calendar
            value={parseDmy(value) || today}
            today={today}
            max={today}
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
      <div className="uk-period__quick" role="group" aria-label={tr("kit.quick_period")}>
        {quickPeriods(today).map(([label, f, t]) => (
          <Pill key={label} selected={dmy(f) === from && dmy(t) === to} onClick={() => onChange({ from: dmy(f), to: dmy(t) })}>
            {label}
          </Pill>
        ))}
      </div>
    </div>
  );
}

/**
 * Одно поле даты на все формы (замечание 19 к b1.5): «дд.мм.гггг» с маской и значок календаря, как в фильтре
 * периода. Ошибка даты — у поля сразу при выходе (`PanelRow check` + `dateError`).
 */
export function DateField({
  id,
  value,
  onChange,
  label,
  invalid,
  max,
  minYear,
}: {
  /** Нижний год, если дата может быть раньше 2000 года: дата рождения. */
  minYear?: number;
  /** Последний разрешённый день «гггг-мм-дд»: позже — в календаре серым. */
  max?: string;
  id?: string;
  /** «дд.мм.гггг». */
  value: string;
  onChange: (v: string) => void;
  label?: string;
  invalid?: boolean;
}) {
  const [cal, setCal] = useState(false);
  const today = todayIsoLocal();
  return (
    <span className="uk-period__box uk-datef">
      <input
        id={id}
        className="uk-fp__input"
        inputMode="numeric"
        placeholder={tr("kit.date_mask")}
        aria-label={label}
        aria-invalid={invalid || undefined}
        value={value}
        onChange={(e) => onChange(maskDate(e.target.value))}
        onBlur={() => onChange(normalizeDate(value, minYear))}
      />
      <button type="button" className="uk-period__cal" aria-label={label ? tr("kit.calendar_named", { label }) : tr("kit.calendar")} aria-expanded={cal} onClick={() => setCal(!cal)}>
        <Icon name="calendar" size={18} strokeWidth={1.8} />
      </button>
      {cal && (
        <Calendar
          value={parseDmy(value, minYear) || today}
          today={today}
          max={max}
          onPick={(d) => {
            setCal(false);
            onChange(dmy(d));
          }}
          onClose={() => setCal(false)}
        />
      )}
    </span>
  );
}

function todayIsoLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function Calendar({ value, today, max, onPick, onClose }: { value: string; today: string; max?: string; onPick: (iso: string) => void; onClose: () => void }) {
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
        <button type="button" aria-label={tr("kit.prev_month")} onClick={() => shift(-1)}>
          ‹
        </button>
        <b>
          {MONTHS[m - 1]} {y}
        </b>
        <button type="button" aria-label={tr("kit.next_month")} onClick={() => shift(1)}>
          ›
        </button>
      </div>
      <div className="uk-cal__grid">
        {[tr("kit.mon"), tr("kit.tue"), tr("kit.wed"), tr("kit.thu"), tr("kit.fri"), tr("kit.sat"), tr("kit.sun")].map((d) => (
          <span key={d} className="uk-cal__dow">
            {d}
          </span>
        ))}
        {cells.map((d, i) =>
          d ? (
            // Запрещённые дни (позже `max`, например будущие для даты прихода) — серые, не выбираются (замечание 40 к b1.6).
            <button key={d} type="button" className="uk-cal__day" aria-pressed={d === value} aria-current={d === today ? "date" : undefined} disabled={max !== undefined && d > max} onClick={() => onPick(d)}>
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
