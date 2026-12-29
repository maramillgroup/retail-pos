import { dmy, formatDateTime, formatMoney, numberField, taxIdError, type NumberRules, type NumberSettings } from "@retail/ui-kit";
import type { Employee, EmployeeEvent, EmployeeList, EmployeeRight, Me } from "../../api/client";
import { valuesOf, type FilterDef } from "../../app/filters";
import { tr } from "../../i18n";

export interface StaffFilters {
  /** Роли (id) через «;» или пусто — все. */
  role: string;
  /** `on` — на смене, `off` — нет. */
  now: string;
  /** `open` — доступ открыт, `closed` — закрыт. */
  access: string;
}

export const NO_FILTERS: StaffFilters = { role: "", now: "", access: "" };

const NOW: [string, string][] = [
  ["on", tr("staff.on_shift")],
  ["off", tr("staff.off_shift")],
];
const ACCESS: [string, string][] = [
  ["open", tr("staff.access_open")],
  ["closed", tr("staff.access_shut")],
];

export const staffFilters = (roles: EmployeeList["roles"]): FilterDef<StaffFilters>[] => [
  { key: "now", label: tr("common.now"), at: "status", type: "one", options: NOW },
  { key: "access", label: tr("settings.access"), at: "status", type: "one", options: ACCESS, chip: (text) => tr("staff.access_named", { access: text.toLowerCase() }) },
  { key: "role", label: tr("common.role"), at: "who", type: "many", options: roles.map((r) => [r.id, r.name]) },
];

/** Причины закрытия доступа: код сервера и подпись; своя причина — «Другое». */
export const CLOSE_REASONS: [string, string][] = [
  ["fired", tr("staff.reason_fired")],
  ["leave", tr("staff.reason_leave")],
  ["violation", tr("staff.reason_violation")],
];

export const fullName = (e: Pick<Employee, "first_name" | "last_name">) => [e.first_name, e.last_name].filter(Boolean).join(" ");

/** «сегодня, 09:52», «вчера, 20:15», раньше — «23.11.2026, 17:05». */
export function loginTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const text = formatDateTime(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  const hm = text.split(", ")[1] ?? "";
  return days === 0 ? tr("staff.today_at", { hm }) : days === 1 ? tr("staff.yesterday_at", { hm }) : text;
}

/** Последний вход: время и компьютер. */
export const loginText = (e: Employee, now?: Date) => (e.login_at ? [loginTime(e.login_at, now), e.login_device].filter(Boolean).join(" · ") : "—");

export const nowText = (e: Employee) => (e.closed_at ? tr("staff.access_closed") : e.on_shift ? tr("staff.on_shift") : tr("staff.off_shift"));

/** Часы смен: «9,5». */
export const hoursText = (minutes: number) => String(Math.round(minutes / 6) / 10).replace(".", ",");

const digits = (s: string | null) => (s ?? "").replace(/\D/g, "");

/** Поиск по имени, фамилии и телефону (с пробелами и без) и фильтры. */
export function findStaff(rows: Employee[], q: string, f: StaffFilters): Employee[] {
  const text = q.trim().toLowerCase();
  const num = /^[\d\s()+-]+$/.test(text) ? digits(text) : "";
  // «8 701…» и «+7 701…» — один номер.
  const tail = num.length > 1 ? num.replace(/^[78]/, "") : num;
  return rows.filter(
    (e) =>
      (!text || fullName(e).toLowerCase().includes(text) || (tail !== "" && (digits(e.phone).includes(tail) || digits(e.whatsapp).includes(tail)))) &&
      (!f.role || valuesOf(f.role).includes(e.role_id)) &&
      (!f.now || e.on_shift === (f.now === "on")) &&
      (!f.access || (e.closed_at !== null) === (f.access === "closed")),
  );
}

/** ИИН: 12 цифр и контрольная цифра; пусто — без ошибки. */
export const iinError = (v: string) => (taxIdError(v) === null ? null : /^\d{12}$/.test(v.replace(/\s/g, "")) ? tr("staff.iin_wrong") : tr("staff.iin_length"));

/** Наибольшая ручная скидка: больше 0 и до 100 %, знаков — по «Числам и округлению». */
export const discountRules = (n: NumberSettings): NumberRules => ({ decimals: n.percent_decimals, min: 10 ** -n.percent_decimals, max: 100, unit: "%" });

/** Сотые доли процента → текст поля: 1250 → «12,5». */
export const discountField = (bp: number | null) => (bp === null ? "" : numberField(bp / 100));

/** «до 10 %» или «выключена» (ADR-0055). */
export const discountText = (bp: number | null) => (bp === null ? tr("staff.discount_off") : tr("staff.discount_up_to", { percent: discountField(bp) }));

/** Действия в кассе (ADR-0119): порядок и названия — как в карточке. */
export const TILL_RIGHTS: Record<string, string> = {
  "pos.return": tr("common.return"),
  "pos.discount.manual": tr("pos.manual_discount"),
  "pos.cash_in_out": tr("staff.right_cash_in"),
  "pos.cash_out": tr("staff.right_cash_out"),
  "pos.sell.no_stock": tr("staff.right_no_stock"),
};
export type RightMode = "allow" | "ask" | "deny";
export const RIGHT_MODES: Record<RightMode, string> = { allow: tr("settings.right_on"), ask: tr("settings.right_ask"), deny: tr("settings.right_off") };

/** «Разрешено · до 10 %», «С разрешением». */
export function rightText(r: Pick<EmployeeRight, "code" | "mode" | "max">): string {
  const max = r.max === null ? null : r.code === "pos.discount.manual" ? discountText(r.max) : tr("staff.up_to_sum", { sum: formatMoney(r.max) });
  return [RIGHT_MODES[r.mode as RightMode] ?? r.mode, max].filter(Boolean).join(" · ");
}
/** Значение в истории: «allow 1000». */
const savedRight = (code: string, v: string | null) => {
  const [mode = "", max] = (v ?? "").split(" ");
  return mode ? rightText({ code, mode, max: max ? Number(max) : null }) : "—";
};

type Who = Pick<Me, "user_id" | "is_owner" | "permissions">;

/** PIN-код и бейдж: с правом, доступ открыт; владельцу — только сам владелец (ADR-0050). */
export const canIssue = (me: Who, e: Pick<Employee, "user_id" | "role_code" | "closed_at">) =>
  me.permissions.includes("staff.badges") && e.closed_at === null && (e.role_code !== "owner" || e.user_id === me.user_id);

/** Карточку владельца меняет только владелец. */
export const canEdit = (me: Who, e: Pick<Employee, "role_code">) => me.permissions.includes("staff.edit") && (e.role_code !== "owner" || me.is_owner);

/** Доступ закрывает и открывает только владелец, себе — нельзя; у того, кто зарегистрировал магазин, — только открыть (ADR-0115). */
export const canClose = (me: Who, e: Pick<Employee, "user_id" | "role_code" | "registered" | "closed_at">) =>
  me.is_owner && me.permissions.includes("staff.access.close") && e.user_id !== me.user_id && !(e.registered && e.role_code === "owner" && !e.closed_at);

const FIELDS: Record<string, [string, string]> = {
  first_name: [tr("staff.first_name"), tr("staff.changed_first_name")],
  last_name: [tr("staff.last_name"), tr("staff.changed_last_name")],
  position: [tr("staff.position"), tr("staff.changed_position")],
  role: [tr("common.role"), tr("staff.changed_role")],
  phone: [tr("suppliers.phone"), tr("staff.changed_phone")],
  whatsapp: ["WhatsApp", tr("staff.changed_whatsapp")],
  hired_at: [tr("staff.works_since"), tr("staff.changed_hired")],
  note: [tr("common.comment"), tr("staff.changed_note")],
  discount: [tr("pos.manual_discount"), tr("staff.changed_discount")],
  personal: [tr("staff.personal"), tr("staff.changed_personal")],
};

const EVENTS: Record<string, string> = {
  create: tr("staff.event_create"),
  pin_reset: tr("staff.event_pin_reset"),
  pin_change: tr("staff.event_pin_change"),
  badge: tr("staff.event_badge"),
  phone_code: tr("staff.event_phone_code"),
  phone_code_cancel: tr("staff.event_phone_code_cancel"),
  phone_connected: tr("staff.phone_connected"),
  close: tr("staff.event_close"),
  open: tr("staff.event_open"),
  scheme: tr("pay.event_scheme"),
  scheme_delete: tr("pay.scheme_deleted"),
  timesheet: tr("pay.event_timesheet"),
  advance: tr("pay.advance"),
  payout: tr("pay.payout"),
  bonus: tr("pay.bonus"),
  deduction: tr("pay.deduction"),
  pay_cancel: tr("pay.event_cancel"),
};

const CONFIRMED: Record<string, string> = { pin: tr("kit.pin"), badge: tr("receipt.badge"), face: "Face ID" };

const PAY_EVENTS = ["scheme", "scheme_delete", "timesheet", "advance", "payout", "bonus", "deduction", "pay_cancel"];

/** «03.12.2026: 10:00–19:30 → 10:00–21:00 · задержка на приёмке». */
function payNote(h: EmployeeEvent): string {
  const of = (field: string) => h.changes.find((c) => c.field === field);
  const either = (field: string) => of(field)?.new ?? of(field)?.old ?? null;
  const work = of("work");
  const shown = (v: string | null) => (v === null ? "—" : v === "sick" ? tr("pay.sick") : v === "off" ? tr("pay.off") : v);
  const from = either("valid_from");
  const day = either("day");
  const amount = either("amount");
  const what = from
    ? tr("pay.from_date", { date: dmy(from) })
    : day
      ? `${dmy(day)}: ${shown(work?.old ?? null)} → ${shown(work?.new ?? null)}`
      : amount
        ? formatMoney(Math.abs(Number(amount)))
        : "";
  return [what, h.reason].filter(Boolean).join(" · ") || "—";
}

/** Строка «Истории»: действие, подтверждение и комментарий; личные данные — без значений. */
export function eventText(h: EmployeeEvent): { action: string; confirmed: string; note: string } {
  const value = (field: string, v: string | null) =>
    field.startsWith("right.") ? savedRight(field.slice(6), v) : field === "discount" ? discountText(v ? Number(v) : null) : v === null || v === "" ? "—" : field === "hired_at" ? dmy(v) : v;
  const change = (c: EmployeeEvent["changes"][number]) => (c.field === "personal" ? "" : `${value(c.field, c.old)} → ${value(c.field, c.new)}`);
  const confirmed = CONFIRMED[h.confirmed_by] ?? "—";
  const [first] = h.changes;
  if (h.event === "update") {
    if (first?.field.startsWith("right.")) return { action: tr("staff.changed_right"), confirmed, note: `${TILL_RIGHTS[first.field.slice(6)] ?? first.field}: ${change(first)}` };
    if (h.changes.length === 1 && first) return { action: FIELDS[first.field]?.[1] ?? tr("staff.changed_card"), confirmed, note: change(first) || "—" };
    const note = h.changes.map((c) => [FIELDS[c.field]?.[0] ?? c.field, change(c)].filter(Boolean).join(": ")).join(" · ");
    return { action: tr("staff.changed_card"), confirmed, note: note || "—" };
  }
  if (PAY_EVENTS.includes(h.event)) return { action: EVENTS[h.event] ?? h.event, confirmed, note: payNote(h) };
  const note =
    h.event === "create" && first?.new
      ? tr("staff.with_role", { role: first.new })
      : h.event === "close"
        ? (CLOSE_REASONS.find(([k]) => k === h.reason)?.[1] ?? h.reason ?? "—")
        : "—";
  return { action: EVENTS[h.event] ?? h.event, confirmed, note };
}
