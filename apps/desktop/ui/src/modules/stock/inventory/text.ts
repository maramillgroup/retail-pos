import { useEffect, useState } from "react";
import { formatDateTime, formatMoney, localDay, plural, type ConfirmBy } from "@retail/ui-kit";
import { api, type InventoryDiff, type InventoryRow, type InventoryTurn, type InventoryView } from "../../../api/client";
import { tr, trForms } from "../../../i18n";
import { unitsText, type Units } from "../kinds";

/** Тексты инвентаризации (макеты Inventory, InventoryDoc, InventoryReport; ADR-0052). */

export const INVENTORY_FORMS: [string, string, string] = trForms("inventory.forms");
export const ROW_FORMS: [string, string, string] = trForms("inventory.row_forms");
const PLACE_FORMS: [string, string, string] = trForms("inventory.place_forms");

export const KIND_TEXT: Record<string, string> = { full: tr("inventory.full"), partial: tr("inventory.partial") };
export const DIFF_TEXT: Record<string, string> = { shortage: tr("inventory.shortage"), surplus: tr("inventory.surplus_one"), regrade: tr("inventory.regrade") };
export const DIFF_PILL: Record<string, "warn" | "info" | "mute"> = { shortage: "warn", surplus: "info", regrade: "mute" };
/** Итог строки: отклонённая остатка не изменила, вид расхождения в ней уже не нужен. */
export const diffText = (r: Pick<InventoryDiff, "kind" | "rejected">) => (r.rejected ? tr("inventory.row_rejected") : (DIFF_TEXT[r.kind] ?? r.kind));
export const STATUS_TEXT: Record<string, string> = {
  draft: tr("kit.draft"),
  counting: tr("stock.counting"),
  review: tr("inventory.review"),
  posted: tr("inventory.posted"),
};
export const STATUS_PILL: Record<string, "ok" | "warn" | "info"> = { draft: "warn", counting: "info", review: "info", posted: "ok" };

/** «Идёт счёт · 2 из 4»; у проведённой с нерешёнными расхождениями — «На проверке · 3»: суммы уже в списке. */
export function rowStatus(r: Pick<InventoryRow, "status" | "places_done" | "places_total" | "reviews_open">): string {
  if (r.reviews_open) return `${tr("inventory.reviews")} · ${r.reviews_open}`;
  const t = STATUS_TEXT[r.status] ?? r.status;
  return r.status === "counting" && r.places_total > 0 ? `${t} · ${tr("inventory.of", { done: r.places_done, total: r.places_total })}` : t;
}

/** «−10 500 ₸», «+9 500 ₸», «0 ₸»; без права на закупочную цену — «—». */
export function signedMoney(v: number | null): string {
  return v === null ? "—" : formatMoney(v, true);
}

export function signedQty(n: number): string {
  return n < 0 ? `−${-n}` : n > 0 ? `+${n}` : "0";
}

/** «37 ↔ 38» — размеры в зачёте. */
export function sizePair(size: string | null, pair: string | null): string {
  return pair ? `${size ?? "—"} ↔ ${pair}` : (size ?? "—");
}

/** «Ботильоны замша · 38». */
export function goodsName(l: { name: string; size_label: string | null }): string {
  return l.size_label ? `${l.name} · ${l.size_label}` : l.name;
}

export function placesCount(n: number): string {
  return `${n} ${plural(n, PLACE_FORMS)}`;
}

/** «43 минуты», «2 ч 5 мин» — сколько шёл счёт. */
export function countTime(from: string | null, to: string | null): string {
  if (!from || !to) return "";
  const min = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60000));
  if (Number.isNaN(min)) return "";
  if (min < 60) return `${min} ${plural(min, trForms("inventory.minute_forms"))}`;
  return tr("inventory.hours_minutes", { h: Math.floor(min / 60), m: min % 60 });
}

/** Конец промежутка: в тот же день — только время. */
function endTime(from: string, to: string): string {
  return localDay(from) === localDay(to) ? formatDateTime(to).slice(-5) : formatDateTime(to);
}

/** «Айгерим К.: с 24.12.2026, 10:05 по 10:20 · посчитано 4 пары · не вошло в итог, место освобождено: Дарья С.». */
export function turnText(units: Units, t: InventoryTurn): string {
  const from = formatDateTime(t.from);
  return [
    t.to ? tr("inventory.turn_done", { name: t.name, from, to: endTime(t.from, t.to) }) : tr("inventory.turn_now", { name: t.name, from }),
    t.to && t.qty ? tr("inventory.turn_qty", { qty: unitsText(units, t.qty) || "0" }) : "",
    t.released ? tr("inventory.turn_released", { name: t.released_by ?? "—" }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Строка под заголовком: «Частичная · места — по результатам подсчёта», у проведённой — места, время счёта и «только просмотр»; в печати (`print`) — без него. */
export function metaText(d: Pick<InventoryView, "kind" | "status" | "places_text" | "started_at" | "finished_at">, print = false): string {
  const kind = KIND_TEXT[d.kind] ?? d.kind;
  const whole = tr("inventory.whole_stock");
  if (d.status !== "posted") return `${kind} · ${d.kind === "full" ? whole : tr("inventory.places_by_count")}`;
  const time = d.started_at && d.finished_at ? `${formatDateTime(d.started_at)}–${endTime(d.started_at, d.finished_at)}` : "";
  return [kind, d.kind === "full" ? whole : tr("inventory.places_named", { places: d.places_text }), time, print ? "" : tr("inventory.view_only")].filter(Boolean).join(" · ");
}

/** Сообщение после шага счёта: что изменилось между прежним и новым видом документа. */
export function countNote(units: Units, old: InventoryView, next: InventoryView): string | null {
  const was = old.current;
  const now = next.current;
  if (now && now.location_id !== was?.location_id) {
    const again = old.places.some((p) => p.location_id === now.location_id && p.state === "done");
    return tr(again ? "inventory.note_place_again" : "inventory.note_place", { place: now.location_code });
  }
  if (was && !now && next.counter) {
    const all = next.kind === "full" && next.places_done >= next.places_total;
    const qty = unitsText(units, was.qty) || tr("inventory.empty_place");
    return tr(all ? "inventory.note_done_all" : "inventory.note_done", { place: was.location_code, qty });
  }
  if (!now && next.counter && next.counter.id !== old.counter?.id) return tr("inventory.note_counter", { name: next.counter.name });
  if (now && was) {
    const line = now.lines.find((l) => l.sku_id === now.last_sku);
    const plus = line ? line.qty - (was.lines.find((l) => l.sku_id === line.sku_id)?.qty ?? 0) : 0;
    if (line && plus > 0) return `+${plus} · ${goodsName(line)}`;
  }
  return null;
}

/** Ключ строки сверки: размер может быть и в зачёте, и в недостаче. */
export const diffKey = (r: Pick<InventoryDiff, "kind" | "sku_id" | "pair_sku_id">) => `${r.kind}-${r.sku_id}-${r.pair_sku_id ?? ""}`;

export const confirmation = (by: ConfirmBy) => (by.by === "pin" ? { by: "pin" as const, pin: by.pin, user_id: by.user_id } : { by: "badge" as const, code: by.code });

/** Единицы магазина — для «14 пар»; не загрузились — количество с кодом единицы. */
export function useUnits(session: string): Units {
  const [units, setUnits] = useState<Units>(new Map());
  useEffect(() => {
    let live = true;
    api
      .references(session)
      .then((r) => live && setUnits(new Map(r.units.map((u) => [u.code, u]))))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session]);
  return units;
}
