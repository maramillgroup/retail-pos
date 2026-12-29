import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { tr, type KitKey } from "./i18n";
import { dmy } from "./period";
import { PickList } from "./picklist";

/**
 * Период фильтра (ADR-0102) — одна строка: `""` — всё время, код готового срока («month») или свои даты
 * «гггг-мм-дд..гггг-мм-дд», у отчётов по месяцам — ещё месяц «гггг-мм». Готовый срок хранится кодом: «Этот месяц» в январе — уже январь.
 */
export type PeriodValue = string;

const TERMS: [string, KitKey][] = [
  ["today", "kit.today"],
  ["yesterday", "kit.yesterday"],
  ["7", "kit.days_7"],
  ["30", "kit.days_30"],
  ["90", "kit.days_90"],
  ["month", "kit.this_month"],
  ["last_month", "kit.last_month"],
];

const pad = (n: number) => String(n).padStart(2, "0");
/** День «гггг-мм-дд» по году, месяцу (с нуля) и числу; лишние дни и месяцы переносятся, 0 — последний день прошлого. */
const day = (y: number, m: number, d: number) => {
  const x = new Date(Date.UTC(y, m, d));
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
};
const parts = (iso: string) => iso.split("-").map(Number) as [number, number, number];

/** Свои даты → значение фильтра; порядок дней не важен. */
export function periodOf(a: string, b: string): PeriodValue {
  return a <= b ? `${a}..${b}` : `${b}..${a}`;
}

/** Даты периода на сегодня; пусто — без границы. */
export function periodDates(value: PeriodValue, today: string): { from: string; to: string } {
  const [y, m, d] = parts(today);
  switch (value) {
    case "":
      return { from: "", to: "" };
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: day(y, m - 1, d - 1), to: day(y, m - 1, d - 1) };
    case "7":
    case "30":
    case "90":
      return { from: day(y, m - 1, d - Number(value) + 1), to: today };
    case "month":
      return { from: day(y, m - 1, 1), to: today };
    case "last_month":
      return { from: day(y, m - 2, 1), to: day(y, m - 1, 0) };
  }
  if (/^\d{4}-\d{2}$/.test(value)) return { from: `${value}-01`, to: day(Number(value.slice(0, 4)), Number(value.slice(5)), 0) };
  const [from = "", to = ""] = value.split("..");
  return { from, to };
}

const monthName = (m: number) => tr(`kit.month_${m + 1}_cap` as KitKey);

/** «Этот месяц», «Ноябрь 2026», «05.11 – 18.11.2026», «05.11.2026» или «Всё время». */
export function periodText(value: PeriodValue): string {
  if (!value) return tr("kit.all_time");
  const term = TERMS.find(([code]) => code === value);
  if (term) return tr(term[1]);
  const { from, to } = periodDates(value, "");
  if (from === to) return dmy(from);
  const [y, m, d] = parts(from);
  if (d === 1 && to === day(y, m, 0)) return `${monthName(m - 1)} ${y}`;
  return `${from.slice(0, 4) === to.slice(0, 4) ? dmy(from).slice(0, 5) : dmy(from)} – ${dmy(to)}`;
}

/** Свои даты, которые совпали с целым месяцем, — этим месяцем «гггг-мм»; остальное без изменений. */
export function monthOf(value: PeriodValue): PeriodValue {
  const month = value.slice(0, 7);
  const { from, to } = periodDates(month, "");
  return value === `${from}..${to}` ? month : value;
}

/** Пункты списка сроков; у отчёта, который без срока не считается, список свой. */
export function periodTerms(): [string, string][] {
  return [["", tr("kit.all_time")], ...TERMS.map(([code, key]): [string, string] => [code, tr(key)])];
}

/** Поле периода во всех списках: готовые сроки списком и календарь для своих дат. */
export function PeriodPick({
  id,
  label,
  value,
  today,
  onChange,
  future = false,
  terms = periodTerms(),
}: {
  id?: string;
  label: string;
  value: PeriodValue;
  /** Сегодня, «гггг-мм-дд». */
  today: string;
  onChange: (v: PeriodValue) => void;
  /** Можно выбрать будущие дни: сроки акций. */
  future?: boolean;
  /** Свои сроки вместо общих: у «Прибыли» — месяцы. */
  terms?: [string, string][];
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    // Только календарь: панель фильтров под ним остаётся открытой.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  const custom = value !== "" && !terms.some(([code]) => code === value);
  return (
    <div className="uk-ppick" ref={box}>
      <PickList id={id} label={label} value={value} options={custom ? [...terms, [value, periodText(value)]] : terms} search={false} onChange={onChange} />
      <button type="button" className="uk-ppick__cal" aria-label={tr("kit.pick_dates")} title={tr("kit.pick_dates")} aria-expanded={open} aria-pressed={custom} onClick={() => setOpen(!open)}>
        <Icon name="calendar" size={20} strokeWidth={1.8} />
      </button>
      {open && (
        <div className="uk-cal uk-ppick__pop" role="dialog" aria-label={tr("kit.pick_dates")}>
          <RangeCalendar
            value={value}
            today={today}
            future={future}
            onChange={(v, done) => {
              onChange(v);
              if (done) setOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Календарь своих дат: первое нажатие — начало, второе — конец; «Весь месяц» — показанный месяц целиком. */
export function RangeCalendar({
  value,
  today,
  future = false,
  onChange,
}: {
  value: PeriodValue;
  today: string;
  future?: boolean;
  /** `done` — период выбран целиком: второй день или весь месяц. */
  onChange: (v: PeriodValue, done: boolean) => void;
}) {
  const { from, to } = periodDates(value, today);
  const [month, setMonth] = useState(() => (to || today).slice(0, 7));
  // Первый день нового периода: ждём последний.
  const [start, setStart] = useState<string | null>(null);
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // понедельник — первый
  const last = future ? "9999-12-31" : today;
  const shift = (n: number) => setMonth(day(y, m - 1 + n, 1).slice(0, 7));
  const tap = (d: string) => {
    onChange(periodOf(start ?? d, d), start !== null);
    setStart(start === null ? d : null);
  };
  return (
    <>
      <div className="uk-cal__head">
        <button type="button" aria-label={tr("kit.prev_month")} onClick={() => shift(-1)}>
          ‹
        </button>
        <b>
          {monthName(m - 1)} {y}
        </b>
        <button type="button" aria-label={tr("kit.next_month")} disabled={!future && month >= today.slice(0, 7)} onClick={() => shift(1)}>
          ›
        </button>
      </div>
      <div className="uk-cal__grid uk-cal__grid--range">
        {(["kit.mon", "kit.tue", "kit.wed", "kit.thu", "kit.fri", "kit.sat", "kit.sun"] as const).map((d) => (
          <span key={d} className="uk-cal__dow">
            {tr(d)}
          </span>
        ))}
        {Array.from({ length: days }, (_, i) => {
          const d = day(y, m - 1, i + 1);
          return (
            <button
              key={d}
              type="button"
              className={from && d > from && d < to ? "uk-cal__day uk-cal__day--in" : "uk-cal__day"}
              style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}
              aria-label={dmy(d)}
              aria-pressed={d === from || d === to}
              aria-current={d === today ? "date" : undefined}
              disabled={d > last}
              onClick={() => tap(d)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <p className="uk-cal__hint" role="status">
        {tr(start === null ? "kit.range_first" : "kit.range_last")}
      </p>
      <button type="button" className="uk-cal__month" onClick={() => onChange(periodOf(day(y, m - 1, 1), day(y, m, 0)), true)}>
        {tr("kit.whole_month")}
      </button>
    </>
  );
}
