import { formatPhone, plural } from "@retail/ui-kit";
import type { OrderGoods, OrderLineView, OrderRow, OrderView } from "../../../api/client";
import { noText } from "../../../app/docNumber";
import { tr, trForms, type StringKey } from "../../../i18n";
import type { PrintForm } from "../../print/PrintExport";

/** Подписи заказов онлайн (ТЗ §6.6, §9.3; ADR-0072). Расчётов здесь нет: суммы, скидки и свободный остаток — с сервера. */

type Choice = [string, string];
const choices = (group: string, keys: string[]): Choice[] => keys.map((k) => [k, tr(`orders.${group}_${k}` as StringKey)]);

export const CHANNELS = choices("channel", ["phone", "whatsapp", "instagram", "kaspi", "other"]);
/** Откуда заказ — без подписи рядом: «Телефон» сам по себе похож на устройство (замечание 1129). */
const FROM = choices("from", ["phone", "whatsapp", "instagram", "kaspi", "other"]);
export const DELIVERIES = choices("delivery", ["pickup", "courier", "post"]);
export const STATUSES = choices("status", ["new", "assembling", "assembled", "issued", "cancelled"]);
/** Шаги заказа; отменённый заказ шагов не показывает. */
export const STEPS = ["new", "assembling", "assembled", "issued"];

const textOf = (list: Choice[], key: string) => list.find(([k]) => k === key)?.[1] ?? key;
export const channelText = (k: string) => textOf(CHANNELS, k);
export const orderFromText = (k: string) => textOf(FROM, k);
export const deliveryText = (k: string) => textOf(DELIVERIES, k);
export const statusText = (k: string) => textOf(STATUSES, k);
export const PAYMENTS = choices("payment", ["unpaid", "paid", "part_returned", "returned"]);
export const paymentText = (k: string) => textOf(PAYMENTS, k);

const TONES: Record<string, "info" | "warn" | "ok" | "mute"> = { new: "info", assembling: "warn", assembled: "ok" };
export const statusTone = (k: string) => TONES[k] ?? "mute";
export const isActive = (status: string) => status in TONES;

const ORDER_FORMS: [string, string, string] = trForms("orders.forms");
export const ordersCount = (n: number) => `${n} ${plural(n, ORDER_FORMS)}`;
export const orderNo = (n: number) => `№ ${noText(n)}`;
export const orderHref = (id: string) => `#/sales/orders/${id}`;

/** «Туфли, 37; Сандалии, 38 × 2». */
export const goodsText = (goods: OrderGoods[]) => goods.map((g) => [g.name, g.size].filter(Boolean).join(", ") + (g.qty > 1 ? ` × ${g.qty}` : "")).join("; ");

/** Контакты стёрты по сроку хранения или по просьбе покупателя. */
export const contactName = (o: Pick<OrderRow, "contact_name">) => o.contact_name ?? tr("customers.erased");
export const contactPhone = (o: Pick<OrderRow, "contact_phone">) => (o.contact_phone ? formatPhone(o.contact_phone) : "—");

/** «Собрано 1 из 3» — сколько коробок уже отложено. */
export const pickedText = (lines: OrderLineView[]) => tr("orders.picked_of", { picked: sum(lines, (l) => l.picked), qty: sum(lines, (l) => l.qty) });
const sum = (lines: OrderLineView[], f: (l: OrderLineView) => number) => lines.reduce((n, l) => n + f(l), 0);
export const allPicked = (lines: OrderLineView[]) => lines.every((l) => l.picked >= l.qty);

const EVENTS: Record<string, StringKey> = {
  create: "orders.event_create",
  edit: "orders.event_edit",
  assembling: "orders.event_assembling",
  assembled: "orders.event_assembled",
  paid: "orders.event_paid",
  unpaid: "orders.event_unpaid",
  issued: "orders.event_issued",
  cancel: "orders.event_cancel",
};
export const eventText = (event: string) => (EVENTS[event] ? tr(EVENTS[event]) : event);

/** Лист сборки — по порядку мест хранения, товар без места — в конце (ТЗ §10.2). */
export const byPlace = (lines: OrderLineView[]) =>
  [...lines].sort((a, b) => Number(!a.place) - Number(!b.place) || (a.place ?? "").localeCompare(b.place ?? "", undefined, { numeric: true }) || a.name.localeCompare(b.name));

/** Печатные формы заказа: «Заказ» — покупателю, «Лист сборки» — сотруднику у полок, без цен. */
export function orderForms(v: OrderView, at: string, money: (n: number) => string): PrintForm[] {
  const o = v.order;
  const no = orderNo(o.number);
  const heading = tr("orders.order_no", { no });
  const contacts = [contactName(o), contactPhone(o), deliveryText(o.delivery), v.address, o.comment].filter(Boolean).join(" · ");
  return [
    {
      key: "order",
      title: tr("orders.order"),
      desc: tr("orders.form_order_hint"),
      name: tr("orders.order"),
      heading,
      subtitle: `${at} · ${contacts} · ${paymentText(o.payment)}`,
      table: {
        head: [tr("kit.product"), tr("common.article"), tr("kit.size"), tr("kit.qty"), tr("kit.price"), tr("kit.discount"), tr("kit.sum")],
        rows: v.lines.map((l) => [l.name, l.article, l.size ?? "—", String(l.qty), money(l.price), l.discount ? money(l.discount) : "—", money(l.amount)]),
        total: [tr("kit.total"), "", "", String(o.qty), "", v.discount ? money(v.discount) : "", money(o.total)],
      },
      fileName: `${tr("orders.order")} ${noText(o.number)}`,
    },
    {
      key: "pick",
      title: tr("orders.pick_list"),
      desc: tr("orders.form_pick_hint"),
      name: tr("orders.pick_list"),
      heading: `${tr("orders.pick_list")}. ${heading}`,
      subtitle: `${at} · ${contactName(o)} · ${deliveryText(o.delivery)}${o.comment ? ` · ${o.comment}` : ""}`,
      table: {
        head: [tr("common.place"), tr("kit.product"), tr("common.article"), tr("kit.size"), tr("kit.qty"), tr("orders.picked")],
        rows: byPlace(v.lines).map((l) => [l.place ?? "—", l.name, l.article, l.size ?? "—", String(l.qty), "☐"]),
      },
      fileName: `${tr("orders.pick_list")} ${noText(o.number)}`,
    },
  ];
}
