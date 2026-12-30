import { prefs } from "@desktop/app/prefs";
import type { PrintTable } from "@desktop/modules/print/PrintExport";
import type { Env } from "../app/env";
import { tr } from "../i18n";
import type { RowView } from "../ui/Row";

/**
 * Сведения в строке списка — те же, что столбцы таблицы на компьютере (ADR-0127). Какие показывать, сотрудник выбирает
 * в «Настройки › Этот телефон › Вид списков»; выключенные на компьютере сначала выключены и здесь.
 */
export interface FieldDef<R> {
  key: string;
  label: string;
  /** Сумма справа вверху и отметка под ней: их текст даёт `view`. Остальное — строкой под названием. */
  at?: "value" | "tag";
  text?: (r: R, env: Env) => string | null | undefined | false;
  /** В таблице для печати — полностью: «29.12.2026» вместо «29.12». */
  long?: (r: R, env: Env) => string;
  off?: boolean;
  /** В строке — с названием: «Наценка: 100 %». Само по себе значение непонятно. */
  named?: boolean;
  /** Без права поля нет и в выборе. */
  right?: string;
  /** По столбцу можно упорядочить строки — как нажатием на его заголовок на компьютере. */
  sort?: (r: R) => string | number;
}

/** Порядок по столбцу: «f:qty», по убыванию — «f:qty:down». */
const BY = "f:";
const DOWN = ":down";

export const sortFields = <R>(def: Pick<Fielded<R>, "fields">, env: Pick<Env, "can">) => (def.fields ?? []).filter((f) => f.sort && (!f.right || env.can(f.right)));
export const fieldSort = (key: string): { value: string; down: boolean } | null => (key.startsWith(BY) ? { value: key.replace(DOWN, ""), down: key.endsWith(DOWN) } : null);
export const sortKey = (field: string, down = false) => `${field.startsWith(BY) ? field : BY + field}${down ? DOWN : ""}`;

export function sorterOf<R>(def: Pick<Fielded<R>, "fields">, key: string, env: Pick<Env, "can">): ((a: R, b: R) => number) | null {
  const at = fieldSort(key);
  const sort = at && sortFields(def, env).find((f) => sortKey(f.key) === at.value)?.sort;
  if (!sort) return null;
  const compare = (x: string | number, y: string | number) => (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "ru"));
  return (a, b) => compare(sort(a), sort(b)) * (at.down ? -1 : 1);
}

interface Fielded<R> {
  key: string;
  view: (r: R, env: Env) => RowView;
  fields?: FieldDef<R>[];
}

const KEY = "m.fields";
type Saved = Record<string, Record<string, boolean>>;
const saved = () => prefs.listState<Saved>(KEY) ?? {};

export const fieldOn = (list: string, f: Pick<FieldDef<never>, "key" | "off">): boolean => saved()[list]?.[f.key] ?? !f.off;
export const setField = (list: string, key: string, on: boolean) => prefs.saveListState(KEY, { ...saved(), [list]: { ...saved()[list], [key]: on } });
export const resetFields = (list: string) => prefs.saveListState(KEY, { ...saved(), [list]: {} });

const empty = (t: string | null | undefined | false) => !t || t === "—";
/** Номер телефона и «№ 5‑1» не переносятся посередине. */
const whole = (t: string) => t.replace(/\+\d[\d ]+\d/g, (n) => n.replace(/ /g, "\u00a0")).replace(/№ /g, "№\u00a0");
const allowed = <R>(def: Fielded<R>, env: Env) => (def.fields ?? []).filter((f) => !f.right || env.can(f.right));

/** Строка списка: только то, что сотрудник оставил в «Виде списков». */
export function rowOf<R>(def: Fielded<R>, r: R, env: Env): RowView {
  const v = def.view(r, env);
  if (!def.fields) return v;
  const on = allowed(def, env).filter((f) => fieldOn(def.key, f));
  const at = (place: "value" | "tag") => !def.fields?.some((f) => f.at === place) || on.some((f) => f.at === place);
  return {
    ...v,
    sub: on
      .map((f) => {
        const t = !f.at && f.text?.(r, env);
        return empty(t) ? "" : whole(f.named ? `${f.label}: ${t}` : String(t));
      })
      .filter(Boolean)
      .join("\u00a0· "),
    value: at("value") ? v.value : undefined,
    tag: at("tag") ? v.tag : undefined,
  };
}

/** «Итого» выбранных строк: по ключам полей; строка под таблицей; какие строки в него входят (черновики — нет). */
export interface Totals {
  total?: Record<string, string>;
  summary?: string;
  counted?: boolean[];
}

/** Таблица выбранных строк — столбцами, как на компьютере. */
export function tableOf<R>(def: Fielded<R>, rows: R[], env: Env, name: string, { total, summary, counted }: Totals = {}): PrintTable {
  const on = allowed(def, env).filter((f) => fieldOn(def.key, f));
  return {
    head: [name, ...on.map((f) => f.label)],
    rows: rows.map((r) => {
      const v = def.view(r, env);
      return [v.title, ...on.map((f) => (f.at === "value" ? v.value : f.at === "tag" ? v.tag?.text : (f.long ?? f.text)?.(r, env)) || "—")];
    }),
    total: total && [tr("kit.total"), ...on.map((f) => total[f.key] ?? "")],
    summary,
    counted,
  };
}

export const allowedFields = allowed;
