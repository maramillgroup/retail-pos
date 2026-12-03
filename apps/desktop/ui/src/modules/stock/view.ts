import { plural } from "@retail/ui-kit";
import type { QtyByUnit, References } from "../../api/client";

const NBSP = " ";
/** Формы единиц, если справочник ещё не загружен. */
const FALLBACK: Record<string, [string, string, string]> = {
  pair: ["пара", "пары", "пар"],
  pcs: ["шт", "шт", "шт"],
  set: ["комплект", "комплекта", "комплектов"],
};

export type UnitForms = Record<string, [string, string, string]>;

export function unitForms(refs: References | null): UnitForms {
  const out: UnitForms = { ...FALLBACK };
  for (const u of refs?.units ?? []) {
    if (u.plural_forms.length === 3) out[u.code] = [u.plural_forms[0], u.plural_forms[1], u.plural_forms[2]];
  }
  return out;
}

/** «6 пар» в единице товара. */
export function qtyUnit(qty: number, unit: string, forms: UnitForms): string {
  const f = forms[unit] ?? ["шт", "шт", "шт"];
  return `${qty}${NBSP}${plural(qty, f)}`;
}

/** «40 пар · 24 шт» — разные единицы раздельно (ТЗ 7.7). */
export function qtyUnits(units: QtyByUnit[], forms: UnitForms): string {
  return units.filter((u) => u.qty !== 0).map((u) => qtyUnit(u.qty, u.unit_code, forms)).join(" · ");
}

/** «20.11, 11:40» — год только если не текущий (макеты списков). */
export function shortDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (x: number) => String(x).padStart(2, "0");
  const year = d.getFullYear() === new Date().getFullYear() ? "" : `.${d.getFullYear()}`;
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}${year}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Первый и последний день текущего месяца — период по умолчанию. */
export function currentMonth(): { from: string; to: string; label: string } {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, "0");
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const months = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  return {
    from: `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`,
    to: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(last)}`,
    label: `${months[d.getMonth()]} ${d.getFullYear()}`,
  };
}

/** Статус по роду документа (макеты): приход — «Проведён», списание — «Проведено», переоценка — «Проведена». */
export function statusText(docType: string, status: string): string {
  if (status === "draft") return "Черновик";
  if (status === "counting") return "Идёт счёт";
  return docType === "writeoff" ? "Проведено" : docType === "revalue" ? "Проведена" : "Проведён";
}

export function statusKind(status: string): "ok" | "warn" | "mute" {
  return status === "draft" ? "warn" : status === "posted" ? "ok" : "mute";
}

/** «2 товара». */
export function productsCount(n: number): string {
  return `${n}${NBSP}${plural(n, ["товар", "товара", "товаров"])}`;
}

/** −2000 → «−20 %». */
export function percentBp(bp: number): string {
  const v = Math.round(bp / 100);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}${NBSP}%`;
}
